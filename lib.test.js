import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { authorsOf, checkAuthors, isSigned, SIGN_URL, Unavailable } from './lib.js';

/** A stand-in for titaniumsdk.com: `signed` is who has signed, `status` overrides the answer. */
function service({ signed = [], status, fail } = {}) {
	const asked = [];
	const fetch = async url => {
		const login = decodeURIComponent(String(url).split('/').at(-1));
		asked.push(login);
		if (fail) {
			throw new TypeError('fetch failed');
		}
		if (status) {
			return Response.json({ error: 'The CLA records could not be reached.' }, { status });
		}
		return Response.json({ signed: signed.includes(login) });
	};
	return { fetch, asked, retryDelay: 0 };
}

const commit = (sha, login, name = login) => ({
	sha,
	author: login ? { login } : null,
	commit: { author: { name } }
});

describe('isSigned', () => {
	test('asks titaniumsdk.com', async () => {
		const svc = service({ signed: ['m1ga'] });
		assert.equal(await isSigned('m1ga', svc), true);
		assert.equal(await isSigned('octocat', svc), false);
	});

	test('retries once, then reports an outage rather than "not signed"', async () => {
		const svc = service({ status: 503 });
		await assert.rejects(isSigned('m1ga', svc), Unavailable);
		assert.equal(svc.asked.length, 2);
	});

	test('reports an unreachable service as an outage', async () => {
		await assert.rejects(isSigned('m1ga', service({ fail: true })), Unavailable);
	});

	test('does not retry an answer that will not change', async () => {
		const svc = service({ status: 404 });
		await assert.rejects(isSigned('m1ga', svc), Unavailable);
		assert.equal(svc.asked.length, 1);
	});

	test('treats an answer without { signed } as an outage', async () => {
		const fetch = async () => Response.json({ ok: true });
		await assert.rejects(isSigned('m1ga', { fetch }), Unavailable);
	});
});

describe('authorsOf', () => {
	test('checks whoever pushed', () => {
		assert.deepEqual(authorsOf({ eventName: 'push', actor: 'M1ga', sha: 'abc' }), [
			{ login: 'M1ga', linked: true, shas: ['abc'] }
		]);
	});

	test('groups a pull request\'s commits by author, whatever the case', () => {
		const authors = authorsOf({
			eventName: 'pull_request',
			commits: [commit('a1', 'M1ga'), commit('b2', 'octocat'), commit('c3', 'm1ga')]
		});
		assert.deepEqual(authors, [
			{ login: 'M1ga', linked: true, shas: ['a1', 'c3'] },
			{ login: 'octocat', linked: true, shas: ['b2'] }
		]);
	});

	test('holds the pull request\'s author responsible for a coding agent\'s commits', () => {
		const authors = authorsOf({
			eventName: 'pull_request',
			commits: [commit('a1', 'Copilot'), commit('b2', null, 'Claude')],
			prAuthor: 'm1ga'
		});
		assert.deepEqual(authors, [{ login: 'm1ga', linked: true, shas: ['a1', 'b2'] }]);
	});

	test('keeps a commit with no GitHub account apart, under its author\'s name', () => {
		const authors = authorsOf({
			eventName: 'pull_request',
			commits: [commit('a1', null, 'Zoë Example'), commit('b2', null, 'Zoë Example')]
		});
		assert.deepEqual(authors, [{ login: 'Zoë Example', linked: false, shas: ['a1', 'b2'] }]);
	});
});

describe('checkAuthors', () => {
	const linked = (login, ...shas) => ({ login, linked: true, shas });

	test('passes when everyone has signed', async () => {
		const svc = service({ signed: ['m1ga', 'octocat'] });
		const { failure, summary } = await checkAuthors([linked('M1ga', 'a1'), linked('octocat', 'b2')], svc);
		assert.equal(failure, null);
		assert.match(summary, /Every author has signed the CLA/);
		assert.deepEqual(svc.asked, ['m1ga', 'octocat']);
	});

	test('lets the known bots through without asking', async () => {
		const svc = service();
		const { failure } = await checkAuthors([linked('dependabot[bot]', 'a1')], svc);
		assert.equal(failure, null);
		assert.deepEqual(svc.asked, []);
	});

	test('names who has not signed, links to the page, and says to re-run', async () => {
		const svc = service({ signed: ['m1ga'] });
		const { failure, summary } = await checkAuthors(
			[linked('m1ga', 'a1'), linked('octocat', 'b2'), linked('hubot', 'c3')],
			svc
		);
		assert.equal(
			failure,
			`@octocat and @hubot haven't signed the TiDev Contributor License Agreement. Sign it at ${SIGN_URL}, then re-run this check.`
		);
		assert.match(summary, /\| @octocat \| Not signed: \[sign the CLA\]\(https:\/\/titaniumsdk\.com\/contribute\/cla\) \| b2 \|/);
		assert.match(summary, /\| @m1ga \| Signed \| a1 \|/);
	});

	test('says when a commit is not linked to a GitHub account', async () => {
		const svc = service();
		const { failure, summary } = await checkAuthors(
			[{ login: 'Zoë Example', linked: false, shas: ['0123456789abcdef'] }],
			svc
		);
		assert.match(failure, /^Commit 0123456 isn't linked to a GitHub account/);
		assert.doesNotMatch(failure, /hasn't signed/);
		assert.deepEqual(svc.asked, [], 'a name that cannot be a login is not looked up');
		assert.match(summary, /Zoë Example \(no GitHub account\)/);
	});

	test('still accepts an unlinked commit whose author\'s name is a signer\'s login', async () => {
		const svc = service({ signed: ['m1ga'] });
		const { failure } = await checkAuthors([{ login: 'm1ga', linked: false, shas: ['a1'] }], svc);
		assert.equal(failure, null);
	});

	test('reports an outage, not "not signed", when titaniumsdk.com cannot answer', async () => {
		const { failure, summary } = await checkAuthors([linked('m1ga', 'a1')], service({ status: 503 }));
		assert.match(failure, /couldn't be reached, so @m1ga couldn't be checked/);
		assert.match(failure, /nothing to fix in this pull request/);
		assert.doesNotMatch(failure, /hasn't signed/);
		assert.match(summary, /CLA service unavailable/);
	});

	test('keeps commit authors\' names from becoming Markdown', async () => {
		const { summary } = await checkAuthors(
			[{ login: '<img src=x> | *x*', linked: false, shas: ['a1'] }],
			service()
		);
		assert.match(summary, /\\<img src=x\\> \\\| \\\*x\\\* \(no GitHub account\)/);
	});
});

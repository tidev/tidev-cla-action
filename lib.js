/**
 * The CLA check, apart from the GitHub Actions plumbing in `index.js`, so it
 * can be tested.
 *
 * Every author is looked up at titaniumsdk.com. When the check fails, the
 * message says who hasn't signed, where to sign, and to re-run the check,
 * because a first-time contributor otherwise sees only a red X. A lookup that
 * couldn't be answered is reported as an outage, which the contributor can do
 * nothing about, and never as "not signed".
 */

export const SIGN_URL = 'https://titaniumsdk.com/contribute/cla';
const CHECK_URL = 'https://titaniumsdk.com/contribute/cla/check/';

/** Signed by definition: bots that open pull requests on their own. */
const BOTS = new Set(['dependabot[bot]', 'github-actions[bot]']);

/** Commit authors that are coding agents. The pull request's author answers for them. */
const AI_AGENTS = new Set(['claude', 'copilot']);

/** What GitHub allows in a login. An author's name that doesn't fit isn't looked up. */
const LOGIN = /^[a-z\d][a-z\d-]{0,38}$/i;

/** The CLA service didn't give an answer. */
export class Unavailable extends Error {
	name = 'Unavailable';
}

/**
 * Whether `login` has signed. Throws `Unavailable` if titaniumsdk.com can't
 * say, after one retry for a network error, a timeout, a 429 or a 5xx.
 */
export async function isSigned(login, { fetch = globalThis.fetch, retryDelay = 2000 } = {}) {
	let problem;
	for (let attempt = 0; attempt < 2; attempt++) {
		if (attempt) {
			await new Promise(resolve => setTimeout(resolve, retryDelay));
		}
		let res;
		try {
			res = await fetch(`${CHECK_URL}${encodeURIComponent(login)}`, {
				signal: AbortSignal.timeout(10_000)
			});
		} catch (err) {
			problem = err.message;
			continue;
		}
		if (res.status === 200) {
			try {
				const { signed } = await res.json();
				if (typeof signed === 'boolean') {
					return signed;
				}
			} catch {
				// Reported below.
			}
			throw new Unavailable(`titaniumsdk.com gave an answer that isn't { signed } for ${login}`);
		}
		problem = `titaniumsdk.com answered ${res.status} for ${login}`;
		if (res.status !== 429 && res.status < 500) {
			break;
		}
	}
	throw new Unavailable(problem);
}

/**
 * Who has to have signed for this event: one entry per author, with their
 * commits.
 *
 * A commit whose email isn't linked to a GitHub account has no login. Its
 * author's name is tried as a login, as this action always has, and the
 * report says the commit isn't linked if that doesn't pass.
 */
export function authorsOf({ eventName, actor, sha, commits = [], prAuthor }) {
	const authors = new Map();
	const add = (login, sha, linked) => {
		const key = linked ? login.toLowerCase() : `\n${login}`;
		const author = authors.get(key) ?? { login, linked, shas: [] };
		author.shas.push(sha);
		authors.set(key, author);
	};

	if (eventName === 'push') {
		add(actor, sha, true);
	} else {
		for (const { author, commit, sha } of commits) {
			const login = author?.login;
			const name = commit?.author?.name ?? '';
			if (AI_AGENTS.has((login ?? name).toLowerCase()) && prAuthor) {
				add(prAuthor, sha, true);
			} else if (login) {
				add(login, sha, true);
			} else {
				add(name, sha, false);
			}
		}
	}
	return [...authors.values()];
}

/**
 * Looks every author up and works out what to say.
 *
 * Returns `failure`, the message to fail the check with, or `null` when
 * everybody has signed; and `summary`, Markdown for the job summary.
 */
export async function checkAuthors(authors, options) {
	const results = [];
	for (const author of authors) {
		let status;
		let detail;
		if (BOTS.has(author.login.toLowerCase())) {
			status = 'signed';
		} else if (!LOGIN.test(author.login)) {
			status = 'unlinked';
		} else {
			try {
				status = (await isSigned(author.login.toLowerCase(), options)) ? 'signed' : author.linked ? 'unsigned' : 'unlinked';
			} catch (err) {
				if (!(err instanceof Unavailable)) {
					throw err;
				}
				status = 'unavailable';
				detail = err.message;
			}
		}
		results.push({ ...author, status, detail });
	}
	return { results, ...report(results) };
}

function report(results) {
	const unsigned = results.filter(r => r.status === 'unsigned');
	const unlinked = results.filter(r => r.status === 'unlinked');
	const unavailable = results.filter(r => r.status === 'unavailable');

	const lines = [];
	if (unsigned.length) {
		lines.push(
			`${list(unsigned.map(r => `@${r.login}`))} ${unsigned.length === 1 ? 'hasn\'t' : 'haven\'t'} signed the TiDev Contributor License Agreement. Sign it at ${SIGN_URL}, then re-run this check.`
		);
	}
	if (unlinked.length) {
		const commits = unlinked.flatMap(r => r.shas.map(sha => sha.slice(0, 7)));
		lines.push(
			`${commits.length === 1 ? 'Commit' : 'Commits'} ${list(commits)} ${commits.length === 1 ? 'isn\'t' : 'aren\'t'} linked to a GitHub account, so the CLA can't be checked for ${commits.length === 1 ? 'it' : 'them'}. Add the commit's email address to the author's GitHub account, or re-commit with an address that's on it, and push again.`
		);
	}
	if (unavailable.length) {
		lines.push(
			`The CLA service at titaniumsdk.com couldn't be reached, so ${list(unavailable.map(r => `@${r.login}`))} couldn't be checked. This is an outage on TiDev's side, and there's nothing to fix in this pull request. Re-run this check later.`
		);
	}

	const failure = lines.length ? lines.join('\n\n') : null;
	return { failure, summary: summary(results, failure) };
}

function summary(results, failure) {
	const label = {
		signed: 'Signed',
		unsigned: `Not signed: [sign the CLA](${SIGN_URL})`,
		unlinked: 'Commit not linked to a GitHub account',
		unavailable: 'Couldn\'t check: CLA service unavailable'
	};
	const rows = results.map(r => {
		const who = r.linked ? `@${escape(r.login)}` : `${escape(r.login || 'Unknown author')} (no GitHub account)`;
		const shas = r.shas.map(sha => sha.slice(0, 7)).join(', ');
		return `| ${who} | ${label[r.status]} | ${shas} |`;
	});
	return [
		'## Contributor License Agreement',
		'',
		failure ? failure.replace(SIGN_URL, `[${SIGN_URL}](${SIGN_URL})`) : 'Every author has signed the CLA.',
		'',
		'| Author | CLA | Commits |',
		'| --- | --- | --- |',
		...rows,
		''
	].join('\n');
}

/** "a", "a and b", "a, b and c". */
function list(items) {
	return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** Commit author names are anybody's text. Keep them from becoming Markdown. */
function escape(text) {
	return text.replace(/[\\`*_[\]<>|#]/g, '\\$&');
}

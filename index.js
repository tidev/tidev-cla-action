import * as core from '@actions/core';
import { context, getOctokit } from '@actions/github';
import { authorsOf, checkAuthors } from './lib.js';

/**
 * Fails the job unless every author of the push or pull request has signed
 * the TiDev CLA. The reasons go in the failure message, which the pull
 * request's checks show, and in the job summary. See `lib.js`.
 *
 * Nothing is posted to the pull request itself: on a pull request from a
 * fork, GITHUB_TOKEN is read-only, so a comment would fail for exactly the
 * first-time contributors who need it.
 */

try {
	const { eventName } = context;
	if (eventName !== 'push' && eventName !== 'pull_request') {
		throw new Error(`This action checks pull_request and push events, not "${eventName}".`);
	}

	let commits = [];
	if (eventName === 'pull_request') {
		const gh = getOctokit(core.getInput('repo-token', { required: true }));
		commits = await gh.paginate(gh.rest.pulls.listCommits, {
			owner: context.repo.owner,
			repo: context.repo.repo,
			pull_number: context.payload.pull_request.number,
			per_page: 100
		});
	}

	const authors = authorsOf({
		eventName,
		actor: context.actor,
		sha: context.sha,
		commits,
		prAuthor: context.payload.pull_request?.user?.login
	});
	if (!authors.length) {
		throw new Error('Found no commits to check.');
	}

	const { results, failure, summary } = await checkAuthors(authors);
	for (const r of results) {
		const who = r.linked ? r.login : `"${r.login}" (not linked to a GitHub account)`;
		console.log(`${who}: ${r.status}${r.detail ? ` (${r.detail})` : ''}, commits ${r.shas.join(', ')}`);
	}

	try {
		await core.summary.addRaw(summary).write();
	} catch (err) {
		core.warning(`Could not write the job summary: ${err.message}`);
	}
	if (failure) {
		core.setFailed(failure);
	}
} catch (err) {
	core.setFailed(err.message);
}

# TiDev CLA GitHub Action

Checks that everyone who authored a pull request, or made a push, has signed
the [TiDev Contributor License Agreement](https://titaniumsdk.com/contribute/cla).
It asks titaniumsdk.com, which answers from the signed agreements on file.

When the check fails, the failure message and the job summary say why, so the
pull request's checks show it without anyone opening the logs:

- **Not signed.** Names each GitHub user who hasn't signed, links to the
  signing page, and says to re-run the check after signing.
- **Commit not linked to a GitHub account.** The commit's email address isn't
  on any GitHub account, so there's nobody to look up.
- **Outage.** titaniumsdk.com couldn't be reached. The contributor has nothing
  to fix; re-run the check later.

## Usage

In your project repo, create the file: `.github/workflows/cla.yml`

```yaml
name: Check CLA
on:
  - pull_request

jobs:
  check-cla:
    runs-on: ubuntu-latest
    name: Verify contributor

    steps:
    - uses: tidev/tidev-cla-action@v3
      with:
        repo-token: ${{ secrets.GITHUB_TOKEN }}
```

## Development

`index.js` is the Actions plumbing; the check itself is in `lib.js`. Run the
tests with `npm test`. `node_modules` is committed, because GitHub runs the
action straight from the repository.

## Releasing a new version

Create a release at https://github.com/tidev/tidev-cla-action/releases/new
with a full version tag such as `v3.1.0`, then move the major version tag that
workflows use to the same commit:

```sh
git tag -f v3 v3.1.0
git push -f origin v3
```

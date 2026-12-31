# Releasing

All publishing happens from GitHub Actions in
`.github/workflows/ci.yml`; no local npm login or token is needed.

## Release channels

- `latest` — stable releases, published automatically when a merge to `main`
  changes something the package ships.
- `beta` — preview builds, not a snapshot of `main`. The tag moves to whichever
  build ran last: a PR branch (each push to a non-draft PR, including the
  ready-for-review transition), a `v*-beta*` tag, or a manual run from `main`.
  Installing `@beta` gets you unmerged code that is currently under review.

Install a stable version unless you specifically want to try a branch:

```bash
npx -y google-services-mcp@latest --version   # stable
npx -y google-services-mcp@beta --version     # preview build
```

All publishes are signed with npm **provenance** through trusted publishing
over GitHub Actions OpenID Connect (OIDC); no npm token is stored in CI.

## Stable and preview builds

1. **Stable** — a merge to `main` that changes shipping files auto-publishes
   the next patch version to `latest` with provenance, then creates a `vX.Y.Z`
   tag and GitHub release. No manual steps. The next version is derived from
   the last published `latest` on npm, so repeated merges never collide; an
   intentional minor or major bump in `package.json` is honored.
2. **Preview** — the `beta` dist-tag points at the last preview build and is
   advanced by:
   - a push to a non-draft PR in this repository (including the
     ready-for-review transition), as `<version>-beta.<run_number>`
   - a `v*-beta*` tag push
   - a manual run: **Actions → CI → Run workflow**, which publishes a
     `0.x.x-beta.X` build of `main`

   `beta` therefore tracks whichever build ran last, not `main`. Use `latest`
   for anything you rely on.

Prerelease tags `v*-beta*` publish to `beta` with a prerelease GitHub release
(patch or minor builds for milestone testing). Publishing uses npm **trusted
publishing** (OIDC): configure it once per package at
`npmjs.com/package/google-services-mcp/access` with the GitHub repository
`singlebarrellabs/google-services-mcp` and workflow name `ci.yml`. npm allows
**one trusted publisher per package** and validates the calling workflow's
filename, so all channels run from the same `ci.yml` file. No `NPM_TOKEN`
secret is required.

Merges that touch only non-shipping paths (`.github/*`, `package-lock.json`,
`test/*`, `docs/*`, `AGENTS.md`, the version field, or an inert devDependency)
do not publish: those paths are not in the published package
(`files`: `dist/`, `README.md`, `LICENSE`).

## Validate a published package

After a version lands on npm, install it in a `mktemp -d` scratch directory and
connect a stdio MCP client to `npx google-services-mcp serve --services
<changed service>`. Check that `tools/list` includes the changed tools, run one
read-only call and check the returned content, and run one error path that
returns `Error: ...`. Do not run write tools against a real account as a release
check.

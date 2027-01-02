# Publishing Guide

This document describes how to publish `@wendoo/*` packages to npm.

## Package Dependency Order

Packages have internal `file:` dependencies that form a directed graph (the
`wendoo` package lives in `packages/cli`):

```
api-contract      (no local deps)
bridge-protocol   (no local deps)
core              (no local deps)
identity          (no local deps)
service-api       -> core
app-host          -> core, service-api
ts-compiler       -> core, service-api
bridge-client     -> bridge-protocol, core, service-api
assistant-bridge  -> app-host, core
assistant-harness -> assistant-bridge, core
assistant-providers -> assistant-harness, identity, assistant-bridge (dev)
bridge-app        -> app-host, bridge-client, bridge-protocol, core, ts-compiler
wendoo            -> app-host, assistant-bridge, service-api
```

Private packages (not published to npm):

```
join-codes        (no local deps)
bridge-session    -> bridge-protocol, join-codes
conformance       -> core
ui                -> core
docs              -> core, ui
assistant-panel   -> assistant-bridge, assistant-harness, assistant-providers, core, ui, identity (dev)
assistant-trials  -> assistant-bridge, assistant-harness, assistant-providers, core
```

Private apps (not published to npm):

```
ecosim            -> app-host, assistant-bridge, assistant-panel, assistant-providers, bridge-app, core, docs, identity, ts-compiler, ui, wendoo (dev), assistant-harness (dev), assistant-trials (dev)
ecosim-rbx        -> core
lamp              -> app-host, bridge-app, core, docs, ts-compiler, ui
vscode-bridge     -> bridge-protocol, bridge-session
vscode-extension  -> app-host, bridge-app, bridge-client, bridge-protocol, service-api (all dev)
```

The release scripts handle dependency ordering automatically -- see "Running a Release"
below.

## How Publishing Works

Each published package has `release:patch`, `release:minor`, and `release:major` npm
scripts that invoke `scripts/release.js`. The script automatically walks the `file:`
dependency tree, releasing upstream packages first in topological order. For each package
in the chain it:

1. Runs pre-release checks (build, lint) locally
2. Bumps the version in `package.json`
3. Commits `package.json` and `package-lock.json` with a message matching the git tag
4. Creates a git tag (e.g. `core-v0.2.0`)
5. Pushes the commit and tag to origin
6. Waits for the corresponding GitHub Actions publish workflow to succeed

Only after a dependency's CI workflow succeeds does the script proceed to the next package.
If any workflow fails, the script aborts immediately -- no downstream packages are bumped.

Private packages (`"private": true`) in the dependency chain are skipped.

Pushing a tag triggers the corresponding GitHub Actions workflow
(`.github/workflows/publish-*.yml` for npm packages, `deploy-vscode-bridge.yml` for
`vscode-bridge`), which runs its checks and then publishes or deploys.

An npm publish workflow:

1. Installs the package and every local package it depends on with `npm ci`, dependencies
   first
2. Lints the package, builds its siblings and then the package from source, and runs the
   package's tests, if it has any
3. Checks that the version in `package.json` matches the tag
4. Replaces the local dependencies in `package.json` with version ranges
5. Publishes to npm and creates a GitHub release

## npm Authentication

CI publishes with npm trusted publishing. A publish workflow has the `id-token: write`
permission, and npm exchanges the run's OIDC token for a credential that is valid for that
one publish. The repository holds no npm token. npm accepts the run only when the package
names this repository and this workflow file as its trusted publisher.

Set up a package once, from a terminal logged in to npm (`npm login`) with write access to
the package. This needs npm 11.15 or later and two-factor authentication on the npm
account.

1. If the package is not on npm yet, publish a placeholder, because npm registers a
   publisher only for a package that exists. From the repository root:

   ```sh
   node scripts/publish-placeholder.js packages/<name> --dry-run
   node scripts/publish-placeholder.js packages/<name>
   ```

   The script publishes an empty version `0.0.0`. It refuses a private package and a name
   that is already on npm.

2. Register the workflow:

   ```sh
   npm trust github @wendoo/<name> --repo wendoo-lang/wendoo-lang \
     --file publish-<name>.yml --allow-publish --yes
   ```

   For the `wendoo` package, the file is `publish-cli.yml`.

3. Release the package within 2 days. A registration expires if its first successful
   publish does not happen in that time.

npm does not check a registration when it is saved, so a wrong repository or file name
shows up only as a failed publish. The file name is case-sensitive.

A package has one registration at a time. To replace a wrong or expired one, delete it and
register again:

```sh
npm trust list @wendoo/<name>
npm trust revoke @wendoo/<name> --id <id>
```

## Local `file:` Dependencies

In source, `package.json` files use `file:` paths for sibling packages:

```json
"@wendoo/core": "file:../core"
```

This ensures `npm install` on a fresh clone always creates the correct local symlinks,
regardless of whether a `package-lock.json` is present. See the note in
`packages/package.json` for the install order.

`file:` references never reach npm. A publish workflow builds and tests the package against
its siblings' source at the tagged commit, through the `file:` links. Only then, just
before `npm publish`, two scripts edit `package.json` on the runner:

- `scripts/rewrite-local-deps.js` rewrites every `file:` specifier naming a public
  sibling -- in `dependencies` and in `devDependencies` -- to a version range (e.g.
  `^0.1.10`), and waits for the registry to resolve each range. npm can take several
  minutes to make a published version available, so the workflow of the next package
  waits up to 20 minutes for each range before it fails.
- `scripts/strip-private-local-deps.js` removes the `file:` entries naming a private
  sibling from `dependencies`.

The source files in the repository are never modified.

## Running a Release

From the package directory:

```sh
cd packages/bridge-client
npm run release:patch   # or release:minor / release:major
```

This will release `core`, `bridge-protocol`, and `service-api`, then `bridge-client` --
each bumped by `patch`, each waiting for CI before proceeding. For a leaf package like `core` with no
local deps, only `core` itself is released.

### Releasing Everything That Changed

`scripts/release-all.js` releases the packages a release needs to include, rather than
all of them. From `packages/`:

```sh
npm run release:all:patch   # or release:all:minor / release:all:major
```

Membership is derived from the repository. A package is released at a new version when:

- it has no release tag;
- its directory differs between its latest release tag and HEAD, in any file but its
  `package-lock.json`, which npm does not publish;
- the release leaves a dependency it declares at a version the caret range published for
  it does not admit. A bump that range does admit needs no release of the dependent,
  because npm resolves it at install time. Note that on a `0.x` version a caret range is
  pinned to the minor component, so a `minor` bump of a `0.x` dependency does cascade to
  its dependents.

Any other package is checked on npm. If its tagged version is missing because the publish
workflow failed or was cancelled, the script reruns that workflow, with no new version. If
the workflow is still running, the script waits for it.

The bump level applies to every package that gets a new version and is the one part of a
release that is chosen rather than derived.

Add `--dry-run` to print what happens to each package, the reason, and the release order,
and exit without changing anything:

```sh
npm run release:all:patch -- --dry-run
```

A release leaves the old sibling versions in the lockfiles of the packages and apps that
depend on a released package. Once the release is finished, run `npm run lockfiles:sync`
from the repository root and commit the result.

### Apps

Apps are `"private": true` and are not published to npm.

#### ecosim

`ecosim` is released by the `release-ecosim.yml` workflow, which runs only when it is
dispatched:

```sh
cd apps/ecosim
npm run release                     # patch
npm run release -- -f bump=minor    # or major
```

The command releases the current branch, which must be pushed to GitHub at the local HEAD
commit, and watches the run. To release another ref, add `--ref <ref>`.

The workflow builds ecosim and its local dependencies from source, runs the checks, bumps
the version in `apps/ecosim/wendoo.json` and pushes that commit. It then publishes the
target package to `wendoo-lang/trg-ecosim` as tag `v<version>` and deploys that version to
S3/CloudFront through `deploy-ecosim.yml`. To release without deploying, add
`-f deploy=false`.

#### vscode-bridge

`vscode-bridge` does NOT use `--skip-deps`, so releasing it also releases its upstream
dependencies first:

```sh
cd apps/vscode-bridge
npm run release:patch
```

The tag triggers `deploy-vscode-bridge`, which builds a Docker image, pushes it to GHCR,
and deploys to EC2 via SSH.

#### vscode-extension

`vscode-extension` is released by the `release-vscode-extension.yml` workflow, which runs
only when it is dispatched:

```sh
cd apps/vscode-extension
npm run release:patch   # or release:minor / release:major
```

The command releases the default branch as it is on GitHub, and returns without waiting
for the run. The workflow builds the extension and its local dependencies from source,
runs the checks, bumps the version, and publishes to the VS Code Marketplace. It then
pushes the version commit and the tag `wendoo-vscode-extension-v<version>`, and creates a
GitHub release.

The workflow publishes with Marketplace trusted publishing: `vsce publish --oidc` exchanges
the run's OIDC token for a short-lived Marketplace credential, and the repository holds no
Marketplace token. The Marketplace accepts the run only when a policy on the `wendoo`
publisher names:

- the repository `wendoo-lang/wendoo-lang`
- the workflow file `release-vscode-extension.yml`
- no environment

### Prerequisites

- **Clean working tree** -- the script aborts if there are uncommitted changes.
- **GitHub CLI (`gh`)** -- required to watch CI workflow runs. Install with
  `brew install gh` and authenticate with `gh auth login`.

### Failure Recovery

If a CI workflow fails mid-chain, the script stops. The packages before the failed one are
on npm with their new versions. The failed package usually is not, but its version commit
and tag are already pushed.

Fix the cause, then run `release-all.js` again with the same bump level. It reruns the
failed publish at its place in the order and continues with the packages that are left.
Use `--dry-run` first to see the plan.

Two cases need a step by hand before that:

- **The fix is outside the package's directory**, in a workflow, a script or another
  package. A rerun uses the commit the tag names, so it repeats the failure. Commit the
  fix, then release the package at a new version from its directory:

  ```sh
  npm run release:patch -- --skip-deps
  ```

  A fix inside the package's directory needs no such step: `release-all.js` sees the
  change and releases the package at a new version.

- **Only the GitHub release step failed.** The package is on npm, so `release-all.js`
  leaves it out. Create the release with
  `gh release create <tag> --title <tag> --generate-notes`.

Without `--skip-deps`, `release.js` releases the whole chain it is given and bumps
already-released packages again.

## Versioning Policy

This repo follows semantic versioning:

- `patch` -- bug fixes, no API changes
- `minor` -- new backwards-compatible features
- `major` -- breaking API changes

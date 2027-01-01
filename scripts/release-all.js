#!/usr/bin/env node

// Release the packages under packages/ that a release must include.
//
// Usage: node scripts/release-all.js <patch|minor|major> [--dry-run] [--skip-checks]
//
// Run from any directory (cwd is not significant; paths are derived from the
// script's own location). Discovers every publishable package in packages/,
// resolves their full topological order from file: dependencies, plans what the
// release does with each of them, then carries the plan out in that order.
//
// A package is bumped when:
//
//   - it has no release tag, having never been released;
//   - its directory differs between its latest release tag and HEAD, in any file
//     but its package-lock.json, which npm does not publish;
//   - the release leaves a dependency it declares at a version the caret range
//     published for it does not admit.
//
// Any other package is at its latest release tag. When npm does not have the
// tagged version, the publish workflow run of the tag decides:
//
//   - failed or cancelled: retried. The run is rerun, with no new version.
//   - queued or running: waited for.
//   - succeeded: held. npm is still processing the version.
//
// Everything else is held. The whole plan is made before anything is changed,
// so running the script again after a failure resumes the release. A tag with no
// workflow run, and a failed npm or GitHub lookup, stop the script.
//
// The bump level applies to every bumped package.
//
// Flags:
//   --dry-run      Print the plan, the reason for each package's part in it, and
//                  the release order, then exit without changing anything.
//   --skip-checks  Skip the pre-release build + lint step for each package.
//
// Steps for a bumped package (same as release.js):
//   1. Optionally runs build and check:only
//   2. Bumps the version in package.json
//   3. Commits package.json and package-lock.json with message "<prefix><version>"
//   4. Tags the commit carrying the bump as "<prefix><version>"
//   5. Pushes the commit and tag to origin
//   6. Waits for the GitHub Actions publish workflow to succeed

const { execFile, execSync } = require("node:child_process");
const { readFileSync, existsSync, readdirSync } = require("node:fs");
const { join, resolve, relative } = require("node:path");
const { isPublished } = require("./npm-registry.js");

const VALID_BUMPS = ["patch", "minor", "major"];
const SCOPE = "@wendoo/";

/** Prefix of a dependency specifier naming a package by its location on disk. */
const localSpecifier = "file:";

/** Fields of a GitHub Actions run the script reads. */
const runFields = "databaseId,attempt,status,conclusion";

/** Width the package-name column of the plan is padded to. */
const nameColumn = 34;

function readPkgAt(dir) {
  return JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
}

function run(cmd, cwd) {
  console.log(`> ${cmd}`);
  execSync(cmd, { stdio: "inherit", cwd });
}

function runQuiet(cmd, cwd) {
  return execSync(cmd, { encoding: "utf8", cwd }).trim();
}

function shortNameOf(pkg) {
  return pkg.name.startsWith(SCOPE) ? pkg.name.replace(SCOPE, "") : pkg.name;
}

function preReleaseChecks(pkgDir) {
  const pkg = readPkgAt(pkgDir);
  const scripts = pkg.scripts || {};
  if (scripts.build) {
    run("npm run build", pkgDir);
  }
  if (scripts["check:only"]) {
    run("npm run check:only", pkgDir);
  }
}

function waitForWorkflow(tag, repoDir) {
  try {
    runQuiet("which gh", repoDir);
  } catch {
    console.error(
      "Error: GitHub CLI (gh) is required to wait for CI workflows.\n" + "Install it with: brew install gh"
    );
    process.exit(1);
  }

  console.log(`[${tag}] Waiting for CI workflow...`);

  let runId;
  for (let poll = 0; poll < 30; poll++) {
    try {
      runId = runQuiet(`gh run list --branch "${tag}" --limit 1 --json databaseId --jq ".[0].databaseId"`, repoDir);
      if (runId && runId !== "null") break;
    } catch {
      // ignore
    }
    runId = undefined;
    execSync("sleep 5");
  }

  if (!runId) {
    console.error(`Error: could not find a workflow run for tag ${tag} after 150s.`);
    process.exit(1);
  }

  waitForRun(runId, 1, tag, repoDir);
}

/**
 * Wait for attempt `attempt` of the workflow run `runId`, or a later one, to
 * complete. Exits the process when it does not succeed. An earlier attempt's
 * result is never taken for it.
 */
function waitForRun(runId, attempt, tag, repoDir) {
  for (let poll = 0; poll < 30; ) {
    const current = JSON.parse(runQuiet(`gh run view ${runId} --json ${runFields}`, repoDir));
    if (current.attempt < attempt) {
      poll++;
    } else if (current.status !== "completed") {
      run(`gh run watch ${runId}`, repoDir);
    } else if (current.conclusion === "success") {
      console.log(`[${tag}] Workflow succeeded.`);
      return;
    } else {
      console.error(`Error: CI workflow for ${tag} ended as ${current.conclusion}. Aborting.`);
      process.exit(1);
    }
    execSync("sleep 5");
  }
  console.error(`Error: attempt ${attempt} of workflow run ${runId} for ${tag} did not start within 150s.`);
  process.exit(1);
}

/** Rerun the workflow run `planned` names, and wait for the new attempt. */
function retryPublish(planned, repoDir) {
  const { databaseId, attempt } = planned.run;
  run(`gh run rerun ${databaseId}`, repoDir);
  waitForRun(databaseId, attempt + 1, planned.tag, repoDir);
}

/**
 * The latest workflow run GitHub has for `tag`, or undefined when it has none.
 * Rejects when GitHub cannot be asked.
 */
function findRun(tag, repoDir) {
  const args = ["run", "list", "--branch", tag, "--limit", "1", "--json", runFields];
  return new Promise((resolve, reject) => {
    execFile("gh", args, { encoding: "utf8", cwd: repoDir }, (error, stdout) => {
      if (error) reject(new Error(`the GitHub lookup of the workflow run for ${tag} failed: ${error.message.trim()}`));
      else resolve(JSON.parse(stdout)[0]);
    });
  });
}

// Discover the publishable packages under packagesDir: every directory holding
// a package.json that names the package and is not private.
function discoverPackages(packagesDir) {
  const entries = readdirSync(packagesDir, { withFileTypes: true });
  const pkgDirs = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const pkgJsonPath = join(packagesDir, entry.name, "package.json");
    if (!existsSync(pkgJsonPath)) continue;
    const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
    if (pkg.private) continue;
    if (!pkg.name) continue;
    pkgDirs.push(resolve(packagesDir, entry.name));
  }
  return pkgDirs;
}

// The directories of the local packages `pkg` declares in `dependencies`,
// resolved from `dir`.
function localRuntimeDependencies(dir, pkg) {
  const found = [];
  for (const [name, specifier] of Object.entries(pkg.dependencies || {})) {
    if (typeof specifier !== "string" || !specifier.startsWith(localSpecifier)) continue;
    found.push({ name, dir: resolve(dir, specifier.slice(localSpecifier.length)) });
  }
  return found;
}

// Build a full topological release order for the given package directories.
// Packages with no dependencies come first; dependents come after their deps.
function topoSort(pkgDirs) {
  const dirSet = new Set(pkgDirs);
  const inDegree = new Map();
  const dependents = new Map();

  for (const dir of dirSet) {
    inDegree.set(dir, 0);
    dependents.set(dir, []);
  }

  for (const dir of dirSet) {
    const pkg = readPkgAt(dir);
    const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
    const seen = new Set();
    for (const val of Object.values(allDeps)) {
      if (!val.startsWith(localSpecifier)) continue;
      const depDir = resolve(dir, val.slice(localSpecifier.length));
      if (!dirSet.has(depDir)) continue;
      if (seen.has(depDir)) continue;
      seen.add(depDir);
      inDegree.set(dir, inDegree.get(dir) + 1);
      dependents.get(depDir).push(dir);
    }
  }

  const queue = [...dirSet].filter((d) => inDegree.get(d) === 0);
  const order = [];
  while (queue.length > 0) {
    const dir = queue.shift();
    order.push(dir);
    for (const dependent of dependents.get(dir)) {
      const deg = inDegree.get(dependent) - 1;
      inDegree.set(dependent, deg);
      if (deg === 0) queue.push(dependent);
    }
  }

  if (order.length !== dirSet.size) {
    console.error("Error: cycle detected in package dependency graph.");
    process.exit(1);
  }

  return order;
}

/** `text` as major, minor and patch numbers, or undefined when it is not `X.Y.Z`. */
function parseVersion(text) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (!match) return undefined;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

function formatVersion(version) {
  return `${version.major}.${version.minor}.${version.patch}`;
}

/** Negative when `a` precedes `b`, positive when it follows, zero when equal. */
function compareVersions(a, b) {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

/** The version `npm version <bump>` produces from `version`. */
function bumpedVersion(version, bump) {
  if (bump === "major") return { major: version.major + 1, minor: 0, patch: 0 };
  if (bump === "minor") return { major: version.major, minor: version.minor + 1, patch: 0 };
  return { major: version.major, minor: version.minor, patch: version.patch + 1 };
}

/**
 * Whether the range `^from` admits `to`. A caret range is bounded by the
 * leftmost non-zero component of `from`, so on a `0.x` version a minor bump
 * already leaves the range and on a `0.0.x` version so does a patch bump.
 */
function caretAdmits(from, to) {
  if (compareVersions(to, from) < 0) return false;
  if (from.major !== 0) return to.major === from.major;
  if (from.minor !== 0) return to.major === 0 && to.minor === from.minor;
  return to.major === 0 && to.minor === 0 && to.patch === from.patch;
}

/**
 * The release tags the repository holds for `pkg`, highest version first. A tag
 * whose suffix is not an `X.Y.Z` version is ignored.
 */
function releaseTags(pkg, repoDir) {
  const prefix = `${shortNameOf(pkg)}-v`;
  const found = [];
  for (const line of runQuiet(`git tag --list "${prefix}*"`, repoDir).split("\n")) {
    const name = line.trim();
    if (name.length === 0) continue;
    const version = parseVersion(name.slice(prefix.length));
    if (version) found.push({ name, version });
  }
  found.sort((a, b) => compareVersions(b.version, a.version));
  return found;
}

/**
 * Whether the tracked content of the package at `dir` differs between `tag` and
 * HEAD, in any file but its package-lock.json.
 */
function changedSinceTag(tag, dir, repoDir) {
  const path = relative(repoDir, dir);
  return (
    runQuiet(`git diff --name-only ${tag} HEAD -- "${path}" ":(exclude)${path}/package-lock.json"`, repoDir).length > 0
  );
}

/**
 * The version of the package at `depDir` recorded in the tree `tag` names.
 * Undefined when that version is not `X.Y.Z`.
 */
function versionPublishedAgainst(tag, depDir, repoDir) {
  const path = relative(repoDir, depDir);
  return parseVersion(JSON.parse(runQuiet(`git show ${tag}:${path}/package.json`, repoDir)).version);
}

/**
 * Why the package at `dir`, unchanged since `tag`, must be released anyway: the
 * release leaves a dependency at a version the range published for it does not
 * admit. Undefined when every dependency stays inside its range. `versions` maps
 * the directory of each package before it in the release order to the version
 * the release leaves it at.
 */
function escapingDependency(dir, pkg, tag, versions, repoDir) {
  for (const dependency of localRuntimeDependencies(dir, pkg)) {
    const version = versions.get(dependency.dir);
    if (!version) continue;
    const published = versionPublishedAgainst(tag, dependency.dir, repoDir);
    if (caretAdmits(published, version)) continue;
    return (
      `cascade-from ${dependency.name} ` +
      `(${formatVersion(version)} outside its published ^${formatVersion(published)})`
    );
  }
  return undefined;
}

/**
 * What the release does with the package `name`, which needs no new version.
 * `release` is its latest release tag, as `releaseTags` returns it.
 */
async function planTagged(name, release, lookups) {
  const tag = release.name;
  const spec = `${name}@${formatVersion(release.version)}`;
  if (await lookups.isPublished(spec)) {
    return { action: "hold", reason: `unchanged since ${tag}` };
  }
  const run = await lookups.findRun(tag);
  if (!run) {
    throw new Error(
      `${spec} is not on npm, and GitHub has no workflow run for its tag ${tag}. ` +
        "Release the package at a new version from its directory: npm run release:patch -- --skip-deps"
    );
  }
  if (run.status !== "completed") {
    return { action: "wait", reason: `publish of ${tag} is ${run.status} (run ${run.databaseId})`, tag, run };
  }
  if (run.conclusion === "success") {
    return { action: "hold", reason: `unchanged since ${tag}, which npm is still processing` };
  }
  return { action: "retry", reason: `publish of ${tag} ended as ${run.conclusion} (run ${run.databaseId})`, tag, run };
}

/**
 * Plan what the release does with each package of `order`, which must run
 * dependencies before dependents. Rejects when a lookup fails, and when a tagged
 * version is neither on npm nor has a workflow run.
 *
 * Resolves to a map from directory, in the order given, to `{ action, reason }`.
 * The action is `bump`, `retry`, `wait` or `hold`; `retry` and `wait` also carry
 * the `tag` and its workflow `run`.
 *
 * @param {string[]} order - Package directories
 * @param {string} bump - Bump level
 * @param {string} repoDir - Root of the repository
 * @param {object} lookups - `isPublished(spec)` and `findRun(tag)`, each returning a promise
 */
async function planRelease(order, bump, repoDir, lookups) {
  const versions = new Map();
  const planned = [];

  for (const dir of order) {
    const pkg = readPkgAt(dir);
    const current = parseVersion(pkg.version);
    const release = releaseTags(pkg, repoDir)[0];
    const tag = release?.name;

    let reason;
    if (!tag) reason = "never-released";
    else if (changedSinceTag(tag, dir, repoDir)) reason = `changed-since ${tag}`;
    else reason = escapingDependency(dir, pkg, tag, versions, repoDir);

    versions.set(dir, reason ? bumpedVersion(current, bump) : current);
    planned.push(reason ? { action: "bump", reason } : planTagged(pkg.name, release, lookups));
  }

  const settled = await Promise.all(planned);
  return new Map(order.map((dir, index) => [dir, settled[index]]));
}

/** Print what the release does with every package, and why. */
function printPlan(plan, bump) {
  console.log(`Bump: ${bump}`);
  console.log("Each package directory at its own latest release tag, compared with HEAD and with npm.\n");
  for (const [dir, { action, reason }] of plan) {
    console.log(`  ${action.padEnd(5)}  ${readPkgAt(dir).name.padEnd(nameColumn)}${reason}`);
  }
}

/** Bump, commit, tag and push the package at `dir`, and wait for its publish. Returns the tag. */
function releasePackage(dir, bump, skipChecks, repoDir) {
  if (!skipChecks) {
    preReleaseChecks(dir);
  }

  run(`npm version ${bump} --git-tag-version=false`, dir);

  const pkg = readPkgAt(dir);
  const tag = `${shortNameOf(pkg)}-v${pkg.version}`;

  run("git add package.json package-lock.json", dir);
  run(`git commit -m "${tag}"`, dir);
  run(`git tag ${tag}`, dir);
  run("git push", dir);
  run("git push --tags", dir);

  waitForWorkflow(tag, repoDir);
  return tag;
}

async function main(args) {
  const dryRun = args.includes("--dry-run");
  const skipChecks = args.includes("--skip-checks");
  const bump = args.find((a) => !a.startsWith("--"));

  if (!bump || !VALID_BUMPS.includes(bump)) {
    console.error(`Usage: node scripts/release-all.js <${VALID_BUMPS.join("|")}> [--dry-run] [--skip-checks]`);
    return 1;
  }

  const repoDir = resolve(__dirname, "..");

  // Check for uncommitted changes
  if (!dryRun) {
    try {
      execSync("git diff --quiet && git diff --cached --quiet", { cwd: repoDir });
    } catch {
      console.error("Error: working tree has uncommitted changes. Commit or stash them first.");
      return 1;
    }
  }

  const order = topoSort(discoverPackages(join(repoDir, "packages")));

  if (dryRun && runQuiet("git status --porcelain", repoDir).length > 0) {
    console.log("Note: the working tree has uncommitted changes. HEAD is the comparison point; they do not count.\n");
  }

  const plan = await planRelease(order, bump, repoDir, { isPublished, findRun: (tag) => findRun(tag, repoDir) });
  printPlan(plan, bump);

  const steps = [...plan].filter(([, { action }]) => action !== "hold");
  if (steps.length === 0) {
    console.log("\nNothing to release: every package matches its latest release tag.");
    return 0;
  }

  const names = steps.map(([dir, { action }]) => {
    const name = shortNameOf(readPkgAt(dir));
    return action === "bump" ? name : `${name} (${action})`;
  });
  console.log(`\nRelease order: ${names.join(" -> ")}`);

  if (dryRun) return 0;

  const tags = [];
  for (const [dir, planned] of steps) {
    console.log(`\n--- ${readPkgAt(dir).name} ---`);
    if (planned.action === "bump") {
      tags.push(releasePackage(dir, bump, skipChecks, repoDir));
      continue;
    }
    if (planned.action === "retry") retryPublish(planned, repoDir);
    else waitForRun(planned.run.databaseId, planned.run.attempt, planned.tag, repoDir);
    tags.push(planned.tag);
  }

  console.log(`\nReleased: ${tags.join(", ")}`);
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(`Error: ${error.message}`);
      process.exitCode = 1;
    }
  );
}

module.exports = { planRelease };

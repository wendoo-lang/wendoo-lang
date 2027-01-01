#!/usr/bin/env node

// Rewrite a package's public local `file:` dependencies to registry version
// ranges, in place, and check that the registry resolves each range.
//
// Usage: node scripts/rewrite-local-deps.js <dir>
//
// Run by the publish workflow of the package at <dir>, on the CI runner, after
// the build and tests and before `npm publish`. In both `dependencies` and
// `devDependencies`, every `file:` dependency naming a public sibling becomes
// `^<the sibling's version>`. A `file:` dependency naming a private sibling is
// left unchanged. Only package.json is written.
//
// npm can take several minutes to make a published version available. A range
// the registry does not resolve is looked up again at a fixed interval, for up
// to 20 minutes, before the script exits non-zero with npm's own error.

const { execSync, spawnSync } = require("node:child_process");
const { readFileSync, writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");

/** Prefix of a dependency specifier naming a package by its location on disk. */
const localSpecifier = "file:";

/** Manifest fields holding dependencies that are rewritten. */
const dependencyFields = ["dependencies", "devDependencies"];

/** Seconds between two lookups of a range. */
const lookupIntervalSeconds = 15;

/** Seconds a range is looked up for before the script gives up. */
const lookupLimitSeconds = 20 * 60;

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

/**
 * Rewrite the manifest of the package at `dir` in place. Returns the
 * dependencies that were rewritten, each as `<name>@<range>`, in declaration
 * order.
 *
 * @param {string} dir - Directory of the package being published
 */
function rewriteLocalDependencies(dir) {
  const pkg = readJson(join(dir, "package.json"));
  const rewritten = [];

  for (const field of dependencyFields) {
    for (const [name, specifier] of Object.entries(pkg[field] || {})) {
      if (!specifier.startsWith(localSpecifier)) continue;
      const sibling = readJson(join(dir, specifier.slice(localSpecifier.length), "package.json"));
      if (sibling.private) continue;
      pkg[field][name] = `^${sibling.version}`;
      rewritten.push(`${name}@${pkg[field][name]}`);
    }
  }

  writeJson(join(dir, "package.json"), pkg);
  return rewritten;
}

/**
 * Wait until the registry has a version for `spec`, looking it up every
 * `lookupIntervalSeconds`. Throws with the output of the last lookup when
 * `lookupLimitSeconds` pass without one.
 *
 * @param {string} spec - A dependency as `<name>@<range>`
 */
function waitUntilResolvable(spec) {
  const start = Date.now();
  for (;;) {
    const lookup = spawnSync("npm", ["view", spec, "version"], { encoding: "utf8" });
    const waited = Math.round((Date.now() - start) / 1000);
    if (lookup.status === 0) {
      console.log(`${spec} is available after ${waited}s.`);
      return;
    }
    const output = lookup.error?.message ?? lookup.stderr.trim();
    if (waited >= lookupLimitSeconds) {
      throw new Error(`the registry did not resolve ${spec} in ${waited}s; the last lookup failed with:\n${output}`);
    }
    const code = /^npm error code (\S+)/m.exec(output)?.[1] ?? "no error code";
    console.log(`${spec} is not available after ${waited}s (${code}); next lookup in ${lookupIntervalSeconds}s`);
    execSync(`sleep ${lookupIntervalSeconds}`);
  }
}

function main(argv) {
  if (argv.length !== 1) {
    console.error("Usage: node scripts/rewrite-local-deps.js <dir>");
    return 1;
  }

  const rewritten = rewriteLocalDependencies(resolve(process.cwd(), argv[0]));
  console.log(
    rewritten.length === 0
      ? "No public local file: dependencies to rewrite."
      : `Rewrote to version ranges: ${rewritten.join(", ")}`
  );
  for (const spec of rewritten) waitUntilResolvable(spec);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}

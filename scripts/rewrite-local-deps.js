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
// left unchanged. Only package.json is written. A range the registry does not
// resolve is looked up again with a linear backoff before the script exits
// non-zero.

const { execFileSync, execSync } = require("node:child_process");
const { readFileSync, writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");

/** Prefix of a dependency specifier naming a package by its location on disk. */
const localSpecifier = "file:";

/** Manifest fields holding dependencies that are rewritten. */
const dependencyFields = ["dependencies", "devDependencies"];

/** How many times a range is looked up before the script gives up. */
const lookupAttempts = 5;

/** Seconds waited after the Nth failed attempt, multiplied by N. */
const retryBackoffSeconds = 15;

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
 * Check that the registry has a version for `spec`, looking it up to
 * `lookupAttempts` times with a linear backoff. Throws when every attempt
 * fails.
 *
 * @param {string} spec - A dependency as `<name>@<range>`
 */
function assertResolvable(spec) {
  for (let attempt = 1; attempt <= lookupAttempts; attempt++) {
    try {
      execFileSync("npm", ["view", spec, "version"], { stdio: "inherit" });
      return;
    } catch {
      if (attempt === lookupAttempts) {
        throw new Error(`the registry did not resolve ${spec} in ${attempt} attempts`);
      }
      const wait = attempt * retryBackoffSeconds;
      console.error(
        `Attempt ${attempt} failed (a just-published dependency version may not be resolvable yet); ` +
          `retrying in ${wait}s...`
      );
      execSync(`sleep ${wait}`);
    }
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
  for (const spec of rewritten) assertResolvable(spec);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}

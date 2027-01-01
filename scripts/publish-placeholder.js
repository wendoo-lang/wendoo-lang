#!/usr/bin/env node

// Publish an empty placeholder of a package that is not on npm yet, so that a
// trusted publisher can be registered for its name.
//
// Usage: node scripts/publish-placeholder.js <package-dir> [--dry-run]
//
// The placeholder is version 0.0.0 and holds a manifest and a README, written
// to a temporary directory that is removed afterwards. The package directory is
// only read. Fails when the package is private, when its name is already on the
// registry, or when the registry cannot be asked. npm prompts in the terminal
// for two-factor authentication.
//
// Flags:
//   --dry-run  Run `npm publish --dry-run`, which uploads nothing.

const { spawnSync } = require("node:child_process");
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { isPublished } = require("./npm-registry.js");

/** Version a placeholder is published under, below every release. */
const placeholderVersion = "0.0.0";

/**
 * The manifest of the placeholder for the package `pkg` describes. Throws when
 * `pkg` is private or has no name.
 *
 * @param {object} pkg - Parsed package.json of the package
 */
function placeholderManifest(pkg) {
  if (!pkg.name) throw new Error("the package has no name");
  if (pkg.private) throw new Error(`${pkg.name} is private`);
  return {
    name: pkg.name,
    version: placeholderVersion,
    description: pkg.description,
    license: pkg.license,
    repository: pkg.repository,
    publishConfig: { access: "public" },
  };
}

function placeholderReadme(name) {
  return `# ${name}\n\nThis version is a placeholder that reserves the package name. It contains no code.\n`;
}

/**
 * Publish the placeholder for the package at `dir`. Resolves to the
 * exit code of `npm publish`.
 *
 * @param {string} dir - Directory of the package
 * @param {boolean} dryRun - Whether to run `npm publish --dry-run`
 */
async function publishPlaceholder(dir, dryRun) {
  const manifest = placeholderManifest(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")));

  if (await isPublished(manifest.name)) throw new Error(`${manifest.name} is already on the registry`);

  // Ctrl-C at an npm prompt ends npm; this process goes on to the cleanup.
  process.on("SIGINT", () => {});
  const tempDir = mkdtempSync(join(tmpdir(), "publish-placeholder-"));
  try {
    writeFileSync(join(tempDir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    writeFileSync(join(tempDir, "README.md"), placeholderReadme(manifest.name));
    const args = dryRun ? ["publish", "--dry-run"] : ["publish"];
    return spawnSync("npm", args, { cwd: tempDir, stdio: "inherit" }).status ?? 1;
  } finally {
    rmSync(tempDir, { recursive: true });
  }
}

async function main(argv) {
  const dirs = argv.filter((arg) => arg !== "--dry-run");
  if (dirs.length !== 1 || dirs[0].startsWith("-")) {
    console.error("Usage: node scripts/publish-placeholder.js <package-dir> [--dry-run]");
    return 1;
  }
  try {
    return await publishPlaceholder(resolve(dirs[0]), argv.includes("--dry-run"));
  } catch (error) {
    console.error(`Cannot publish a placeholder: ${error.message}`);
    return 1;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}

module.exports = { placeholderManifest };

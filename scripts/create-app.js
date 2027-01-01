#!/usr/bin/env node

// Create a host application from the sample in apps/lamp, for a project that
// holds this repository as a git submodule.
//
// Usage:
//   node scripts/create-app.js <dir>
//
// <dir> must be empty or absent, and lie outside this repository. This
// repository must not lie inside <dir>: npm would then manage the packages as
// part of the application and prune their dependencies.
//
// The sample refers to the repository by relative paths. Each one is rewritten
// to lead from <dir> to this repository. What serves the sample only as part of
// this repository is left out: its README, its lockfile and its Biome setup.

const { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } = require("node:fs");
const { basename, isAbsolute, join, relative, resolve, sep } = require("node:path");

const repoRoot = resolve(__dirname, "..");
const sampleDir = join(repoRoot, "apps", "lamp");

/** Entries of the sample's own directory that are not copied. */
const omitted = new Set(["node_modules", "dist", "README.md", "biome.json", "package-lock.json"]);

/** Files of the sample that hold paths into the repository. */
const filesWithRepoPaths = ["package.json", "tsconfig.json", "vite.config.ts", "src/globals.css"];

/** A path into the repository as the sample writes it, from `apps/lamp`. */
const repoPath = /\.\.\/\.\.\/(packages|scripts)\//g;

/** Whether `path` is `dir` or lies inside it. */
function isWithin(path, dir) {
  const fromDir = relative(dir, path);
  return fromDir === "" || (!isAbsolute(fromDir) && fromDir !== ".." && !fromDir.startsWith(`..${sep}`));
}

/** Throws when an application cannot be created at `appDir`. */
function checkTarget(appDir) {
  if (isWithin(appDir, repoRoot)) {
    throw new Error(`${appDir} is inside the Wendoo repository; choose a directory outside ${repoRoot}`);
  }
  if (isWithin(repoRoot, appDir)) {
    throw new Error(
      `the Wendoo repository is inside ${appDir}, where npm would prune its packages; choose a directory beside it`
    );
  }
  if (existsSync(appDir) && readdirSync(appDir).length > 0) {
    throw new Error(`${appDir} is not empty`);
  }
}

/** The npm package name for an application in a directory called `dirName`. */
function packageName(dirName) {
  return (
    dirName
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^[._-]+/, "") || "wendoo-app"
  );
}

/** The application's package.json: the sample's `manifest` without what belongs to this repository. */
function appManifest(manifest, name) {
  const { "check:only": _checkOnly, check: _check, ...scripts } = manifest.scripts;
  const { "@biomejs/biome": _biome, ...devDependencies } = manifest.devDependencies;
  return {
    name,
    version: "0.0.0",
    private: true,
    type: manifest.type,
    scripts,
    dependencies: manifest.dependencies,
    devDependencies,
  };
}

/**
 * Creates an application at `dir` from the sample. Throws, having written
 * nothing, when `dir` is not empty, lies inside this repository or contains it.
 *
 * @param {string} dir - Directory of the application, created if absent
 * @returns {string} Absolute path of the application
 */
function createApp(dir) {
  const appDir = resolve(dir);
  checkTarget(appDir);

  cpSync(sampleDir, appDir, {
    recursive: true,
    filter: (source) => !omitted.has(relative(sampleDir, source)),
  });

  const toRepo = relative(appDir, repoRoot).split(sep).join("/");
  for (const file of filesWithRepoPaths) {
    const path = join(appDir, file);
    writeFileSync(path, readFileSync(path, "utf8").replace(repoPath, `${toRepo}/$1/`));
  }

  const manifestPath = join(appDir, "package.json");
  const manifest = appManifest(JSON.parse(readFileSync(manifestPath, "utf8")), packageName(basename(appDir)));
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(join(appDir, ".gitignore"), "node_modules/\ndist/\n");
  return appDir;
}

function main() {
  const [dir, ...rest] = process.argv.slice(2);
  if (dir === undefined || dir.startsWith("-") || rest.length > 0) {
    console.error("Usage: node scripts/create-app.js <dir>");
    process.exit(1);
  }
  try {
    createApp(dir);
  } catch (error) {
    console.error(`Cannot create the application: ${error.message}`);
    process.exit(1);
  }
  console.log(`Created ${dir}. Next:\n\n  cd ${dir}\n  npm install\n  npm run dev`);
}

if (require.main === module) main();

module.exports = { createApp, packageName };

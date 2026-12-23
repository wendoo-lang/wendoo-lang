import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { RowOutcome } from "./outcome.js";
import type { ProgramListings } from "./program-identity.js";
import type { Row } from "./row.js";

const PACKAGE_DIR = fileURLToPath(new URL("../../../", import.meta.url));
const PACKAGES_DIR = resolve(PACKAGE_DIR, "..");
const REPOSITORY_DIR = resolve(PACKAGES_DIR, "..");

/** Every file the comparison writes is under this folder, which git ignores. */
export const OUTPUT_DIR = join(PACKAGE_DIR, "tmp", "compare");
const SIDES_DIR = join(OUTPUT_DIR, "sides");

/** Where the package's source is, below the root of a repository or of a built side. */
const SOURCE = join("packages", "ts-compiler", "src");
/** The part of the source that is the working tree's on every side. */
const HARNESS = "testsupport";

/** The packages the compiler loads. A commit side has its own of each that differs from the working tree's. */
const DEPENDENCIES = [
  { name: "core", buildScript: "build:node" },
  { name: "service-api", buildScript: "build" },
] as const;

/** One build of the compiler that a set can be run on. */
export interface Side {
  /** What the side is, for a report. */
  label: string;
  /** The `src` folder of the package on this side. */
  sourceDir: string;
}

/** The outcomes of a set on one side. */
export interface SideRun {
  side: Side;
  /** Whose build of `@wendoo/core` the side loaded, and from where. */
  core: string;
  outcomes: RowOutcome[];
  /** The listings of the programs the outcomes name. */
  listings: ProgramListings;
}

/** What `run-set.ts` writes. */
export interface RunSetResult {
  /** The real path of the module `@wendoo/core` resolves to. */
  corePath: string;
  outcomes: RowOutcome[];
  /** The listings of the programs the outcomes name. */
  listings: ProgramListings;
}

function git(...args: string[]): Buffer {
  return execFileSync("git", ["--no-optional-locks", "-C", REPOSITORY_DIR, ...args], {
    maxBuffer: Number.POSITIVE_INFINITY,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function commitOf(revision: string): string {
  try {
    return git("rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{commit}`).toString().trim();
  } catch {
    throw new Error(`"${revision}" names no commit`);
  }
}

function differsFromWorkingTree(commit: string, path: string): boolean {
  try {
    git("diff", "--quiet", commit, "--", path);
    return false;
  } catch (e) {
    if ((e as { status?: number }).status === 1) return true;
    throw e;
  }
}

/** Write `path` as it is at `commit` below `dir`. */
function extract(commit: string, path: string, dir: string): void {
  execFileSync("tar", ["-x", "-C", dir], { input: git("archive", commit, path) });
}

/**
 * Put `dependency` of `commit` beside the compiler in `dir` and build it. Its
 * `node_modules` holds the installed packages of the working tree's, and the
 * `@wendoo/core` of the side when the side has its own.
 */
function buildDependency(
  commit: string,
  { name, buildScript }: (typeof DEPENDENCIES)[number],
  dir: string,
  ownCore: boolean
): void {
  extract(commit, `packages/${name}`, dir);
  const packageDir = join(dir, "packages", name);
  const installed = join(PACKAGES_DIR, name, "node_modules");
  const modules = join(packageDir, "node_modules");
  if (name === "core") {
    symlinkSync(installed, modules);
  } else {
    mkdirSync(join(modules, "@wendoo"), { recursive: true });
    for (const entry of readdirSync(installed)) {
      if (entry !== "@wendoo") symlinkSync(join(installed, entry), join(modules, entry));
    }
    symlinkSync(ownCore ? "../../../core" : join(PACKAGES_DIR, "core"), join(modules, "@wendoo", "core"));
  }
  try {
    execFileSync("npm", ["run", buildScript], { cwd: packageDir, stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    const { stdout, stderr } = e as { stdout?: Buffer; stderr?: Buffer };
    throw new Error(`packages/${name} of ${commit} does not build:\n${stdout ?? ""}${stderr ?? e}`);
  }
  const link = join(dir, "packages", "ts-compiler", "node_modules", "@wendoo");
  mkdirSync(link, { recursive: true });
  symlinkSync(`../../../${name}`, join(link, name));
}

/** The files below `dir`, as paths relative to it, in a fixed order. */
function filesBelow(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .sort();
}

/** Copy the harness of the working tree into `sourceDir`, writing the files that differ, each at once. */
function overlayHarness(sourceDir: string): void {
  const from = join(PACKAGE_DIR, "src", HARNESS);
  for (const file of filesBelow(from)) {
    const target = join(sourceDir, HARNESS, file);
    const content = readFileSync(join(from, file));
    if (existsSync(target) && readFileSync(target).equals(content)) continue;
    mkdirSync(dirname(target), { recursive: true });
    const written = `${target}.${process.pid}`;
    writeFileSync(written, content);
    renameSync(written, target);
  }
}

/**
 * The side kept under `name`, built by `build` in an empty folder when there is
 * none. The folder gets its name once it is complete, so two processes can ask
 * for one side at a time.
 */
function keptSide(name: string, label: string, build: (dir: string) => void): Side {
  const dir = join(SIDES_DIR, name);
  if (!existsSync(dir)) {
    const building = join(SIDES_DIR, `building-${process.pid}-${name}`);
    mkdirSync(building, { recursive: true });
    build(building);
    try {
      renameSync(building, dir);
    } catch (e) {
      if (!existsSync(dir)) throw e;
      rmSync(building, { recursive: true });
    }
  }
  const sourceDir = join(dir, SOURCE);
  overlayHarness(sourceDir);
  return { label, sourceDir };
}

function commitSide(revision: string): Side {
  const commit = commitOf(revision);
  const own = DEPENDENCIES.filter(({ name }) => differsFromWorkingTree(commit, `packages/${name}`));
  const ownCore = own.some(({ name }) => name === "core");
  const label = commit.startsWith(revision) ? `commit ${commit}` : `commit ${commit} (${revision})`;
  return keptSide([commit, ...own.map(({ name }) => name)].join("+"), label, (dir) => {
    extract(commit, SOURCE, dir);
    for (const dependency of own) {
      buildDependency(commit, dependency, dir, ownCore);
    }
  });
}

/** The working tree with `file` in place of its `lowering.ts`. */
function loweringSide(file: string): Side {
  const from = join(PACKAGE_DIR, "src");
  const lowering = join("compiler", "lowering.ts");
  const kept = readFileSync(file);
  const hash = createHash("sha256");
  const files = filesBelow(from).filter((path) => !path.startsWith(HARNESS));
  for (const path of files) {
    hash.update(`${path}\n`).update(path === lowering ? kept : readFileSync(join(from, path)));
  }
  return keptSide(`lowering-${hash.digest("hex")}`, `working tree with the lowering.ts of ${file}`, (dir) => {
    const to = join(dir, SOURCE);
    for (const path of files) {
      cpSync(join(from, path), join(to, path));
    }
    writeFileSync(join(to, lowering), kept);
  });
}

const LOWERING_PREFIX = "lowering:";

/**
 * The side `name` stands for, built when it is not there yet: `tree` is the
 * working tree, `lowering:<file>` the working tree with `<file>` as its
 * `lowering.ts`, and anything else a commit. A relative file is taken from
 * `from`. Runs no git command that writes.
 */
export function sideOf(name: string, from: string): Side {
  if (name === "tree") return { label: "working tree", sourceDir: join(PACKAGE_DIR, "src") };
  if (name.startsWith(LOWERING_PREFIX)) return loweringSide(resolve(from, name.slice(LOWERING_PREFIX.length)));
  return commitSide(name);
}

/**
 * Run `rows` on `side` in a process of its own and return how each ends.
 * `workDir` holds the two files the processes exchange, whose names start with
 * `name`. Throws, naming the side, when its compiler does not fit the harness.
 */
export function runSetOnSide(side: Side, rows: readonly Row[], workDir: string, name: string): SideRun {
  const rowsFile = join(workDir, `${name}.rows.json`);
  const resultFile = join(workDir, `${name}.json`);
  writeFileSync(rowsFile, JSON.stringify(rows));
  const tsx = createRequire(import.meta.url).resolve("tsx/cli");
  const script = join(side.sourceDir, HARNESS, "compare", "run-set.ts");
  try {
    execFileSync(
      process.execPath,
      [tsx, "--tsconfig", join(PACKAGE_DIR, "tsconfig.spec.json"), script, rowsFile, resultFile],
      { cwd: PACKAGE_DIR, stdio: ["ignore", "inherit", "pipe"] }
    );
  } catch (e) {
    throw new Error(`the harness does not run on ${side.label}:\n${(e as { stderr?: Buffer }).stderr ?? e}`);
  }
  const { corePath, outcomes, listings } = JSON.parse(readFileSync(resultFile, "utf8")) as RunSetResult;
  const whose = corePath.startsWith(join(PACKAGES_DIR, "core")) ? "the working tree's" : "the side's own";
  return { side, core: `${whose} (${relative(REPOSITORY_DIR, corePath)})`, outcomes, listings };
}

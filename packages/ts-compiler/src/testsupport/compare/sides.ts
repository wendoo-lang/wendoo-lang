import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  cpSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { RowOutcome } from "./outcome.js";
import type { ProgramListings } from "./program-identity.js";
import type { Row } from "./row.js";

const PACKAGE_DIR = fileURLToPath(new URL("../../../", import.meta.url));
const PACKAGES_DIR = resolve(PACKAGE_DIR, "..");
const REPOSITORY_DIR = resolve(PACKAGES_DIR, "..");

/** Every file the comparison writes is under this folder, which git ignores. */
export const OUTPUT_DIR = join(PACKAGE_DIR, "tmp", "compare");
const SIDES_DIR = join(OUTPUT_DIR, "sides");
/** The kept results of sets on sides that have an identity, a file for each. */
const RESULTS_DIR = join(OUTPUT_DIR, "results");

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
  /**
   * The name of the build: two sides with one identity give every row the same
   * outcome under the same harness. A side without one has its results computed
   * by every run.
   */
  identity?: string;
}

/** The outcomes of a set on one side. */
export interface SideRun {
  side: Side;
  /** Whose build of `@wendoo/core` the side loaded, and from where. */
  core: string;
  /** Whether the stack verifier checked the functions the side compiled; a build without the slot for it is not checked. */
  verified: boolean;
  outcomes: RowOutcome[];
  /** The listings of the programs the outcomes name. */
  listings: ProgramListings;
  /** Whether the results are the kept ones of an earlier run, and no process ran for this one. */
  fromEarlierRun: boolean;
}

/** The part of a `SideRun` that is kept. */
type SideResults = Omit<SideRun, "side" | "fromEarlierRun">;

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

/** A digest of `files` by their paths and what `contentOf` gives for each. */
function digestOfFiles(files: readonly string[], contentOf: (file: string) => Buffer): string {
  const hash = createHash("sha256");
  for (const file of files) hash.update(`${file}\n`).update(contentOf(file));
  return hash.digest("hex");
}

/**
 * A digest of the harness a worker runs with: the versions of Node and of the
 * installed TypeScript, and the working tree's harness files, without those no
 * worker loads: the spec files, and the sets, whose rows reach a worker as JSON.
 */
function harnessDigest(): string {
  const dir = join(PACKAGE_DIR, "src", HARNESS);
  const sets = join("compare", "sets") + sep;
  const files = filesBelow(dir).filter((file) => !file.endsWith(".spec.ts") && !file.startsWith(sets));
  const digest = digestOfFiles(files, (file) => readFileSync(join(dir, file)));
  const typescript = createRequire(import.meta.url)("typescript/package.json") as { version: string };
  return [digest, `typescript ${typescript.version}`, `node ${process.version}`].join("\n");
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
  const identity = [commit, ...own.map(({ name }) => name)].join("+");
  const side = keptSide(identity, label, (dir) => {
    extract(commit, SOURCE, dir);
    for (const dependency of own) {
      buildDependency(commit, dependency, dir, ownCore);
    }
  });
  return { ...side, identity };
}

/** The working tree with `file` in place of its `lowering.ts`. */
function loweringSide(file: string): Side {
  const from = join(PACKAGE_DIR, "src");
  const lowering = join("compiler", "lowering.ts");
  const kept = readFileSync(file);
  const files = filesBelow(from).filter((path) => !path.startsWith(HARNESS));
  const digest = digestOfFiles(files, (path) => (path === lowering ? kept : readFileSync(join(from, path))));
  return keptSide(`lowering-${digest}`, `working tree with the lowering.ts of ${file}`, (dir) => {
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

/** How `runSetOnSide` runs the rows of a set. */
export interface RunOptions {
  /** Seconds a row may take; a row that takes longer is ended and its outcome is `stopped`. */
  limitSeconds: number;
  /** Whether each row runs in a process of its own. Otherwise a process runs rows one after the other. */
  fresh: boolean;
  /** How many processes run at a time. */
  jobs: number;
}

/** One line of the file a process of `run-set.ts` writes. */
export type WorkerLine =
  | { build: { corePath: string; verified: boolean } }
  | { started: number }
  | { ended: number; outcome: RowOutcome; listings: ProgramListings };

/** Rows `start` up to `end` of a set. */
interface Chunk {
  start: number;
  end: number;
}

/** Milliseconds between two looks at the files the processes write. */
const POLL_INTERVAL = 100;

/** Seconds a process may take before it starts its first row, where the limit of a row is shorter. */
const STARTUP_SECONDS = 60;

/** Reads the lines a process appends to `file`, each once it is complete. */
class LineReader {
  private offset = 0;
  private partial = "";
  private readonly decoder = new StringDecoder("utf8");

  constructor(private readonly file: string) {}

  /** The lines completed since the last call. */
  next(): WorkerLine[] {
    if (!existsSync(this.file)) return [];
    const descriptor = openSync(this.file, "r");
    try {
      const added = Buffer.alloc(fstatSync(descriptor).size - this.offset);
      readSync(descriptor, added, 0, added.length, this.offset);
      this.offset += added.length;
      this.partial += this.decoder.write(added);
    } finally {
      closeSync(descriptor);
    }
    const lines = this.partial.split("\n");
    this.partial = lines.pop() ?? "";
    return lines.map((line) => JSON.parse(line) as WorkerLine);
  }
}

/**
 * Run `rows` on `side` and return how each ends. The rows run in processes of
 * `run-set.ts`, `options.jobs` at a time: each row in its own with
 * `options.fresh`, otherwise each process a share of the rows, one after the
 * other. A row that does not end within the limit has its process ended and is
 * `stopped`; a row whose process ends by itself before the row does is `died`;
 * either way another process runs the rows after it. `workDir` holds the files
 * the processes exchange, whose names start with `name`; the file a process
 * writes is removed once it is read. Throws, naming the side, when its compiler
 * does not fit the harness or a process ends outside a row.
 */
export async function runSetOnSide(
  side: Side,
  rows: readonly Row[],
  workDir: string,
  name: string,
  options: RunOptions,
  script = join(side.sourceDir, HARNESS, "compare", "run-set.ts")
): Promise<SideRun> {
  const rowsFile = join(workDir, `${name}.rows.json`);
  writeFileSync(rowsFile, JSON.stringify(rows));
  const loader = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
  const env = { ...process.env, TSX_TSCONFIG_PATH: join(PACKAGE_DIR, "tsconfig.spec.json") };

  const outcomes: RowOutcome[] = new Array(rows.length);
  const listings: ProgramListings = {};
  let build: { corePath: string; verified: boolean } | undefined;
  /** The processes that are running, and whether a failure has ended the run. */
  const live = new Set<ChildProcess>();
  let aborted = false;

  const size = options.fresh ? 1 : Math.ceil(rows.length / options.jobs);
  const waiting: Chunk[] = [];
  for (let start = 0; start < rows.length; start += size) {
    waiting.push({ start, end: Math.min(start + size, rows.length) });
  }

  /** Run `chunk` in one process. Resolves when the process has ended, with the rows it left to run. */
  const runChunk = (chunk: Chunk, fit: boolean, onFirstRow: () => void): Promise<Chunk | undefined> =>
    new Promise((done, failed) => {
      const resultFile = join(workDir, `${name}.${chunk.start}.jsonl`);
      rmSync(resultFile, { force: true });
      const child = spawn(
        process.execPath,
        [
          "--import",
          loader,
          script,
          rowsFile,
          resultFile,
          String(chunk.start),
          String(chunk.end),
          ...(fit ? ["fit"] : []),
        ],
        { cwd: PACKAGE_DIR, env, stdio: ["ignore", "inherit", "pipe"] }
      );
      live.add(child);
      let stderr = "";
      child.stderr.on("data", (data: Buffer) => {
        stderr = `${stderr}${data}`.slice(-4000);
      });

      const reader = new LineReader(resultFile);
      let running: number | undefined;
      let since = performance.now();
      let stopped = false;
      /** Take in the lines the process has written since the last look. */
      const look = (): void => {
        for (const line of reader.next()) {
          since = performance.now();
          if ("build" in line) {
            build ??= line.build;
          } else if ("started" in line) {
            running = line.started;
            onFirstRow();
          } else {
            outcomes[line.ended] = line.outcome;
            Object.assign(listings, line.listings);
            running = undefined;
          }
        }
      };
      const timer = setInterval(() => {
        look();
        const allowed = running === undefined ? Math.max(options.limitSeconds, STARTUP_SECONDS) : options.limitSeconds;
        if (!stopped && performance.now() - since > allowed * 1000) {
          stopped = true;
          child.kill("SIGKILL");
        }
      }, POLL_INTERVAL);

      child.on("error", (e) => {
        clearInterval(timer);
        live.delete(child);
        failed(e);
      });
      child.on("close", (code, signal) => {
        clearInterval(timer);
        live.delete(child);
        look();
        rmSync(resultFile, { force: true });
        onFirstRow();
        if (running === undefined) {
          if (code === 0 && !stopped) done(undefined);
          else failed(new Error(stopped ? "a process started no row in time" : stderr || `exit code ${code}`));
          return;
        }
        const how = signal === null ? `exit code ${code}` : `signal ${signal}`;
        const lastLine = stderr.trim().split("\n").pop();
        outcomes[running] = stopped
          ? { end: { kind: "stopped", seconds: options.limitSeconds } }
          : { end: { kind: "died", message: lastLine ? `${how}: ${lastLine}` : how } };
        done(running + 1 < chunk.end ? { start: running + 1, end: chunk.end } : undefined);
      });
    });

  try {
    // The first process checks that the compiler fits the harness; the others start once it runs rows.
    let fitted: () => void = () => {};
    const fits = new Promise<void>((resolveFits) => {
      fitted = resolveFits;
    });
    let first = true;
    const worker = async (): Promise<void> => {
      for (let chunk = waiting.shift(); chunk !== undefined; chunk = waiting.shift()) {
        const fit = first;
        first = false;
        if (!fit) await fits;
        if (aborted) return;
        const left = await runChunk(chunk, fit, fitted);
        if (left) waiting.unshift(left);
      }
    };
    await Promise.all(Array.from({ length: Math.min(options.jobs, waiting.length) }, worker));
  } catch (e) {
    aborted = true;
    for (const child of live) child.kill("SIGKILL");
    throw new Error(`the harness does not run on ${side.label}:\n${e instanceof Error ? e.message : String(e)}`);
  }
  if (build === undefined) throw new Error(`the harness does not run on ${side.label}: it reports no build`);
  const { corePath, verified } = build;
  const whose = corePath.startsWith(join(PACKAGES_DIR, "core")) ? "the working tree's" : "the side's own";
  const core = `${whose} (${relative(REPOSITORY_DIR, corePath)})`;
  return { side, core, verified, outcomes, listings, fromEarlierRun: false };
}

/** The results kept in `file` for a set of `rowCount` rows, or undefined when it holds no such results. */
function readResults(file: string, rowCount: number): SideResults | undefined {
  let kept: Partial<SideResults> | null;
  try {
    kept = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
  const { core, verified, outcomes, listings } = kept ?? {};
  if (typeof core !== "string" || typeof verified !== "boolean") return undefined;
  if (typeof listings !== "object" || listings === null) return undefined;
  if (!Array.isArray(outcomes) || outcomes.length !== rowCount) return undefined;
  if (!outcomes.every((outcome) => typeof outcome?.end?.kind === "string")) return undefined;
  return { core, verified, outcomes, listings };
}

/** What `sideRunOf` uses in place of the harness and the folder of the working tree. */
interface ResultSources {
  /** The script the processes run in place of the side's `run-set.ts`. */
  script?: string;
  /** The digest of the harness. */
  harness?: string;
  /** The folder of the kept results. */
  resultsDir?: string;
}

/**
 * The results of `rows` on `side`: the kept ones where an earlier run had the
 * same side identity, harness, rows, `limitSeconds` and `fresh`, and otherwise
 * those of `runSetOnSide`, which takes the same arguments and throws the same
 * errors. New results are kept when the side has an identity and no row is
 * `stopped` or `died`.
 */
export async function sideRunOf(
  side: Side,
  rows: readonly Row[],
  workDir: string,
  name: string,
  options: RunOptions,
  { script, harness = harnessDigest(), resultsDir = RESULTS_DIR }: ResultSources = {}
): Promise<SideRun> {
  if (side.identity === undefined) return runSetOnSide(side, rows, workDir, name, options, script);
  const key = JSON.stringify([side.identity, harness, options.limitSeconds, options.fresh, rows]);
  const file = join(resultsDir, `${createHash("sha256").update(key).digest("hex")}.json`);
  const kept = readResults(file, rows.length);
  if (kept) return { side, ...kept, fromEarlierRun: true };

  const run = await runSetOnSide(side, rows, workDir, name, options, script);
  if (run.outcomes.every(({ end }) => end.kind !== "stopped" && end.kind !== "died")) {
    const { core, verified, outcomes, listings } = run;
    const results: SideResults = { core, verified, outcomes, listings };
    mkdirSync(resultsDir, { recursive: true });
    const written = `${file}.${process.pid}`;
    writeFileSync(written, JSON.stringify(results));
    renameSync(written, file);
  }
  return run;
}

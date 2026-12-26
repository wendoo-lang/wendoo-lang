/**
 * The command behind `npm run compare` and `npm run compare:list`; see
 * `docs/devs/lowering-comparison.md`.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { type ComparedRow, compareOutcomes, reportText, selectionText } from "./comparison.js";
import { askOracle } from "./oracle.js";
import type { OracleOutcome } from "./outcome.js";
import { checkRow, type Row } from "./row.js";
import { OUTPUT_DIR, type SideRun, sideOf, sideRunOf } from "./sides.js";

const USAGE = `npm run compare -- <set> [--first <side>] [--second <side>] [--name <run>]
                       [--limit <seconds>] [--fresh] [--jobs <n>]
  <set>     a module that exports \`rows\`, or a JSON file of rows
  <side>    a commit, \`tree\`, or \`lowering:<file>\`; the first is HEAD and the second is tree by default
  <run>     the name the results are kept under
  --limit   seconds a row may take before it is stopped; 30 by default
  --fresh   run each row in a process of its own
  --jobs    processes at a time; 1 by default, and with --fresh all processors but two
npm run compare:list -- <run> <selector>
  <selector>  worse, changed, <class>, first:<class>, "<class>-><class>",
              bytecode, bytecode-only, surface, stack, slow
`;

/** Rows of each section the console shows; the report file has them all. */
const SHOWN_ROWS = 10;

/** The folder relative paths are taken from: the one npm was called in. */
const CALLED_FROM = process.env.INIT_CWD ?? process.cwd();

/** The two sides of a run and the oracle, as kept beside its report. */
interface KeptRun {
  header: string;
  rows: Row[];
  first: SideRun;
  second: SideRun;
  oracle: OracleOutcome[];
}

function runDir(name: string): string {
  if (!/^[\w.-]+$/.test(name) || /^\.+$/.test(name)) throw new Error(`"${name}" is no name for a run`);
  return join(OUTPUT_DIR, "runs", name);
}

async function loadRows(path: string): Promise<Row[]> {
  const exported: unknown =
    extname(path) === ".json"
      ? JSON.parse(readFileSync(path, "utf8"))
      : ((await import(pathToFileURL(path).href)) as { rows?: unknown }).rows;
  if (!Array.isArray(exported) || exported.length === 0) throw new Error(`${path} gives no list of rows`);
  exported.forEach(checkRow);
  return exported as Row[];
}

function comparedRows({ rows, first, second, oracle }: KeptRun): ComparedRow[] {
  return compareOutcomes(rows, first.outcomes, second.outcomes, oracle);
}

async function compare(args: string[]): Promise<void> {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      first: { type: "string", default: "HEAD" },
      second: { type: "string", default: "tree" },
      name: { type: "string" },
      limit: { type: "string", default: "30" },
      fresh: { type: "boolean", default: false },
      jobs: { type: "string" },
    },
  });
  if (positionals.length !== 1) throw new Error(USAGE);
  const limitSeconds = Number(values.limit);
  const jobs = Number(values.jobs ?? (values.fresh ? Math.max(1, availableParallelism() - 2) : 1));
  if (!(limitSeconds > 0) || !Number.isInteger(jobs) || jobs < 1) throw new Error(USAGE);
  const options = { limitSeconds, fresh: values.fresh, jobs };
  const setPath = resolve(CALLED_FROM, positionals[0]);
  const name = values.name ?? basename(setPath, extname(setPath));
  const dir = runDir(name);
  const rows = await loadRows(setPath);
  mkdirSync(dir, { recursive: true });

  const first = await sideRunOf(sideOf(values.first, CALLED_FROM), rows, dir, "first", options);
  const second = await sideRunOf(sideOf(values.second, CALLED_FROM), rows, dir, "second", options);
  const verifier = (run: SideRun): string => (run.verified ? "checks every function" : "not on this build");
  const origin = (run: SideRun): string => (run.fromEarlierRun ? "\n        results: from an earlier run" : "");
  const processes = values.fresh
    ? `a process for each row, up to ${jobs} at a time`
    : jobs === 1
      ? "one process at a time for the rows of a side"
      : `up to ${jobs} processes at a time share the rows of a side`;
  const header = `set:    ${setPath} (${rows.length} rows)
run:    ${processes}; a row is stopped after ${limitSeconds} s
first:  ${first.side.label}
        core: ${first.core}
        stack verifier: ${verifier(first)}${origin(first)}
second: ${second.side.label}
        core: ${second.core}
        stack verifier: ${verifier(second)}${origin(second)}`;
  const kept: KeptRun = { header, rows, first, second, oracle: rows.map(askOracle) };
  writeFileSync(join(dir, "run.json"), JSON.stringify(kept));

  const compared = comparedRows(kept);
  const reportFile = join(dir, "report.txt");
  writeFileSync(reportFile, reportText(header, compared));
  process.stdout.write(`${reportText(header, compared, SHOWN_ROWS)}
the whole report: ${reportFile}
list rows:        npm run compare:list -- ${name} <selector>\n`);
  if (compared.some(({ worse }) => worse)) process.exitCode = 1;
}

function list(args: string[]): void {
  if (args.length !== 2) throw new Error(USAGE);
  const [name, selector] = args;
  const kept = JSON.parse(readFileSync(join(runDir(name), "run.json"), "utf8")) as KeptRun;
  const listings = { first: kept.first.listings, second: kept.second.listings };
  process.stdout.write(`${kept.header}\n\n${selectionText(comparedRows(kept), selector, listings)}`);
}

// A row whose code leaves a promise rejected and unread is judged by what its entry gives.
process.on("unhandledRejection", () => {});

// A reader of the output, such as `head`, can close it before the end.
process.stdout.on("error", (e: NodeJS.ErrnoException) => {
  if (e.code !== "EPIPE") throw e;
});

const [command, ...args] = process.argv.slice(2);
try {
  if (command === "run") await compare(args);
  else if (command === "list") list(args);
  else throw new Error(USAGE);
} catch (e) {
  process.stderr.write(`compare: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 2;
}

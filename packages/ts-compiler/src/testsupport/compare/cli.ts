/**
 * The command behind `npm run compare` and `npm run compare:list`; see
 * `docs/devs/lowering-comparison.md`.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { type ComparedRow, compareOutcomes, reportText, selectionText } from "./comparison.js";
import { askOracle } from "./oracle.js";
import type { OracleOutcome } from "./outcome.js";
import { checkRow, type Row } from "./row.js";
import { OUTPUT_DIR, runSetOnSide, type SideRun, sideOf } from "./sides.js";

const USAGE = `npm run compare -- <set> [--first <side>] [--second <side>] [--name <run>]
  <set>     a module that exports \`rows\`, or a JSON file of rows
  <side>    a commit, \`tree\`, or \`lowering:<file>\`; the first is HEAD and the second is tree by default
  <run>     the name the results are kept under
npm run compare:list -- <run> <selector>
  <selector>  worse, changed, <class>, first:<class>, "<class>-><class>",
              bytecode, bytecode-only, surface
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
    },
  });
  if (positionals.length !== 1) throw new Error(USAGE);
  const setPath = resolve(CALLED_FROM, positionals[0]);
  const name = values.name ?? basename(setPath, extname(setPath));
  const dir = runDir(name);
  const rows = await loadRows(setPath);
  mkdirSync(dir, { recursive: true });

  const first = runSetOnSide(sideOf(values.first, CALLED_FROM), rows, dir, "first");
  const second = runSetOnSide(sideOf(values.second, CALLED_FROM), rows, dir, "second");
  const header = `set:    ${setPath} (${rows.length} rows)
first:  ${first.side.label}
        core: ${first.core}
second: ${second.side.label}
        core: ${second.core}`;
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

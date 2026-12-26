/**
 * Runs rows of a set on the compiler beside this file, in the process
 * `runSetOnSide` starts: `run-set.ts <rows.json> <result.jsonl> <start> <end> [fit]`
 * runs the rows from `start` up to `end`. It appends lines of JSON to the
 * result file as it goes, each a `WorkerLine`: first what the build is, then
 * for each row that it starts and, when the row ends, its outcome. With `fit`
 * it first runs `FIT`, rows every build that fits the harness runs right, and
 * ends with an error when one of them does not.
 */
import { appendFileSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { LoweredFunctionCheck } from "../../compiler/emit.js";
import type { ProgramListings } from "./program-identity.js";
import type { Row } from "./row.js";
import { runRow } from "./run-row.js";
import type { WorkerLine } from "./sides.js";

const FIT: readonly { row: Row; text: string }[] = [
  { row: { title: "a body", body: "return 1 + 1;" }, text: "2" },
  { row: { title: "a host value", hostValues: { m: "HostMover" }, body: "return args.m!.pos.y;" }, text: "2" },
  { row: { title: "a brain", body: "return 2;", run: { thinks: 1 } }, text: "o = 2" },
];

const [rowsFile, resultFile, start, end, fit] = process.argv.slice(2);
const write = (line: WorkerLine): void => appendFileSync(resultFile, `${JSON.stringify(line)}\n`);

if (fit === "fit") {
  for (const { row, text } of FIT) {
    const { end: rowEnd } = runRow(row);
    if (rowEnd.kind !== "value" || rowEnd.text !== text) {
      throw new Error(
        `the compiler does not fit the harness: ${row.title} gives ${JSON.stringify(rowEnd)}, not ${text}`
      );
    }
  }
}

// A build has the stack verifier when its emit.ts has the slot for a check of lowered functions.
const stackProblems: string[] = [];
const emit = (await import("../../compiler/emit.js")) as {
  setLoweredFunctionCheck?: (check: LoweredFunctionCheck) => unknown;
};
const verified = typeof emit.setLoweredFunctionCheck === "function";
if (verified) {
  const { describeProblem, verifyStack } = await import("../stack-verifier.js");
  emit.setLoweredFunctionCheck?.((ir, name) => {
    for (const problem of verifyStack(ir)) stackProblems.push(`${name}: ${describeProblem(problem)}`);
  });
}

write({ build: { corePath: realpathSync(fileURLToPath(import.meta.resolve("@wendoo/core"))), verified } });
const rows = JSON.parse(readFileSync(rowsFile, "utf8")) as Row[];
const listings: ProgramListings = {};
const written = new Set<string>();
for (let index = Number(start); index < Number(end); index++) {
  write({ started: index });
  stackProblems.length = 0;
  const before = performance.now();
  const outcome = runRow(rows[index], listings);
  outcome.ms = Math.round(performance.now() - before);
  if (stackProblems.length > 0) outcome.stackProblems = [...stackProblems];
  const added: ProgramListings = {};
  for (const digest of Object.keys(listings)) {
    if (written.has(digest)) continue;
    written.add(digest);
    added[digest] = listings[digest];
  }
  write({ ended: index, outcome, listings: added });
}

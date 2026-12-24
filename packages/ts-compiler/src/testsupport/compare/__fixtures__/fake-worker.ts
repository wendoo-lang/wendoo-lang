/**
 * A stand-in for `run-set.ts` that `sides.spec.ts` gives `runSetOnSide`. It
 * takes the same arguments and writes the same lines, and compiles nothing:
 * the title of a row, one of `FAKE_ROWS`, says what becomes of the process
 * that runs it.
 */
import { appendFileSync, readFileSync } from "node:fs";
import type { Row } from "../row.js";
import type { WorkerLine } from "../sides.js";
import { FAKE_CORE_PATH, FAKE_EXIT_CODE, FAKE_ROWS, FAKE_SIGNAL } from "./fake-rows.js";

const [rowsFile, resultFile, start, end] = process.argv.slice(2);
const write = (line: WorkerLine): void => appendFileSync(resultFile, `${JSON.stringify(line)}\n`);
const rows = JSON.parse(readFileSync(rowsFile, "utf8")) as Row[];

if (rows[Number(start)].title === FAKE_ROWS.failsBefore) throw new Error("the fake worker fails before its first row");

write({ build: { corePath: FAKE_CORE_PATH, verified: true } });
for (let index = Number(start); index < Number(end); index++) {
  write({ started: index });
  const { title } = rows[index];
  if (title === FAKE_ROWS.exits) process.exit(FAKE_EXIT_CODE);
  if (title === FAKE_ROWS.isKilled) process.kill(process.pid, FAKE_SIGNAL);
  // The loop also holds the process until the signal above arrives.
  while (title !== FAKE_ROWS.ends) {}
  // The value names the row and the process, so a test sees which rows shared one.
  write({ ended: index, outcome: { end: { kind: "value", text: `${index} ${process.pid}` } }, listings: {} });
}

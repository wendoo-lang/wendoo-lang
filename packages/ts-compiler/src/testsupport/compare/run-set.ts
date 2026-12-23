/**
 * Runs a set on the compiler beside this file: `run-set.ts <rows.json> <result.json>`.
 * Before the set it runs `FIT`, rows every build that fits the harness runs
 * right, and ends with an error when one of them does not.
 */
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ProgramListings } from "./program-identity.js";
import type { Row } from "./row.js";
import { runRow } from "./run-row.js";
import type { RunSetResult } from "./sides.js";

const FIT: readonly { row: Row; text: string }[] = [
  { row: { title: "a body", body: "return 1 + 1;" }, text: "2" },
  { row: { title: "a host value", hostValues: { m: "HostMover" }, body: "return args.m.pos.y;" }, text: "2" },
  { row: { title: "a brain", body: "return 2;", run: { thinks: 1 } }, text: "o = 2" },
];

const [rowsFile, resultFile] = process.argv.slice(2);
for (const { row, text } of FIT) {
  const { end } = runRow(row);
  if (end.kind !== "value" || end.text !== text) {
    throw new Error(`the compiler does not fit the harness: ${row.title} gives ${JSON.stringify(end)}, not ${text}`);
  }
}
const rows = JSON.parse(readFileSync(rowsFile, "utf8")) as Row[];
const listings: ProgramListings = {};
const result: RunSetResult = {
  corePath: realpathSync(fileURLToPath(import.meta.resolve("@wendoo/core"))),
  outcomes: rows.map((row) => runRow(row, listings)),
  listings,
};
writeFileSync(resultFile, JSON.stringify(result));

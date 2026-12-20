/**
 * Pins the expected columns of the Luau rounding table to the Node
 * implementation.
 *
 * `test-luau/suites/core-math.luau` checks core's Roblox `MathOps.floor`,
 * `MathOps.ceil` and `MathOps.round` against a fixed table whose expected
 * columns are Node's results. This spec reads that table and runs Node's
 * `MathOps` on every input, so the table cannot drift from the reference: a
 * row the Luau suite holds is a row Node produces, the sign of a zero
 * included. It runs only the Node code; the Luau harness runs the Roblox code.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { MathOps } from "@wendoo/core/app";

const TABLE_PATH = path.resolve(__dirname, "../test-luau/suites/core-math.luau");

/** Luau spellings the table uses for numbers that have no numeric literal. */
const NAMED_NUMBERS: Record<string, number> = {
  NAN: Number.NaN,
  INF: Number.POSITIVE_INFINITY,
  "-INF": Number.NEGATIVE_INFINITY,
};

function parseNumber(token: string): number {
  if (token in NAMED_NUMBERS) return NAMED_NUMBERS[token];
  const value = Number(token);
  assert.ok(!Number.isNaN(value), `unreadable table entry: ${token}`);
  return value;
}

/** The rows of the `CASES` table: input, floor, ceil, round. */
function readCases(): number[][] {
  const lines = readFileSync(TABLE_PATH, "utf8").split("\n");
  const start = lines.indexOf("local CASES = {");
  assert.ok(start >= 0, "core-math.luau holds no CASES table");
  const rows: number[][] = [];
  for (let i = start + 1; i < lines.length && lines[i] !== "}"; i++) {
    const match = /^\s*\{(.*)\},\s*$/.exec(lines[i]);
    assert.ok(match, `unreadable CASES row: ${lines[i]}`);
    const row = match[1].split(",").map((token) => parseNumber(token.trim()));
    assert.equal(row.length, 4, `CASES row without four columns: ${lines[i]}`);
    rows.push(row);
  }
  assert.ok(rows.length > 0, "the CASES table is empty");
  return rows;
}

describe("Luau rounding table", () => {
  it("holds the Node results of floor, ceil and round for every input", () => {
    for (const [input, floor, ceil, round] of readCases()) {
      assert.ok(Object.is(MathOps.floor(input), floor), `floor(${input}) is ${MathOps.floor(input)}, table ${floor}`);
      assert.ok(Object.is(MathOps.ceil(input), ceil), `ceil(${input}) is ${MathOps.ceil(input)}, table ${ceil}`);
      assert.ok(Object.is(MathOps.round(input), round), `round(${input}) is ${MathOps.round(input)}, table ${round}`);
    }
  });
});

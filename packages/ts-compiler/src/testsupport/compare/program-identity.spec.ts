/**
 * Which programs count as the same, and what is reported of two that differ.
 * Each case compiles its rows on fresh services, as the two sides of a
 * comparison do.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { compareOutcomes, selectRows } from "./comparison.js";
import type { RowOutcome } from "./outcome.js";
import { functionChanges, type ProgramChange, programChange, programDifferences } from "./program-difference.js";
import type { ProgramIdentity, ProgramListings } from "./program-identity.js";
import type { Row } from "./row.js";
import { runRow } from "./run-row.js";

const FUNCTIONS = `function minus(a: number, b: number): number { return a - b; }
function twice(a: number): number { return a * 2; }`;
const BASE: Row = { title: "base", above: FUNCTIONS, body: "return minus(twice(3), 1);" };

function programOf(row: Row, listings: ProgramListings = {}): ProgramIdentity {
  const { end, program } = runRow(row, listings);
  assert.ok(program, JSON.stringify(end));
  return program;
}

describe("comparison: the identity of a program", () => {
  test("one source compiled twice", () => {
    assert.deepEqual(programOf(BASE), programOf(BASE));
  });

  test("two sources that differ in a comment and blank lines", () => {
    const above = `// What the tile computes.\n\n${FUNCTIONS.replace("\n", "\n\n\n")}`;
    assert.deepEqual(programOf({ ...BASE, above }), programOf(BASE));
  });

  test("another body of one function changes that function alone", () => {
    const listings: ProgramListings = {};
    const base = programOf(BASE, listings);
    // The operands change places, so no constant, type or function is added.
    const other = programOf({ ...BASE, above: FUNCTIONS.replace("a - b", "b - a") }, listings);
    assert.equal(programChange(base, other), "bytecode");
    assert.deepEqual(
      functionChanges(base, other).map(({ name }) => name),
      ["minus"]
    );
    const differences = programDifferences(base, other, listings, listings);
    assert.equal(differences.length, 1);
    assert.deepEqual(
      differences[0].details.filter((line) => /^(first|second) /.test(line)).map((line) => line.split(/\s+/).join(" ")),
      ["first 0 LOAD_LOCAL 0", "first 1 LOAD_LOCAL 1", "second 0 LOAD_LOCAL 1", "second 1 LOAD_LOCAL 0"]
    );
  });

  test("a function one program lacks", () => {
    const base = programOf(BASE);
    const other = programOf({
      ...BASE,
      above: `${FUNCTIONS}\nfunction half(a: number): number { return a / 2; }`,
      body: "return minus(twice(3), half(1));",
    });
    const change = (a: ProgramIdentity, b: ProgramIdentity) =>
      functionChanges(a, b).find(({ name }) => name === "half");
    assert.equal(change(base, other)?.first, undefined);
    assert.ok(change(base, other)?.second);
    assert.ok(change(other, base)?.first);
    assert.equal(change(other, base)?.second, undefined);
  });

  test("another declared return type changes the surface", () => {
    const base = programOf(BASE);
    const other = programOf({ ...BASE, returns: "number | undefined" });
    assert.notEqual(other.surface, base.surface);
    assert.equal(programChange(base, other), "surface");
  });
});

describe("comparison: the program selectors", () => {
  const value = (text: string, code?: string, surface = "s"): RowOutcome => ({
    end: { kind: "value", text },
    ...(code !== undefined && {
      program: { code, functions: [], constants: "c", types: "t", frame: "f", surface },
    }),
  });
  const cases: [string, RowOutcome, RowOutcome, ProgramChange | undefined, string[]][] = [
    ["one program", value("1", "a"), value("1", "a"), "same", []],
    ["other bytecode, one value", value("1", "a"), value("1", "b"), "bytecode", ["bytecode", "bytecode-only"]],
    ["other bytecode, two values", value("1", "a"), value("2", "b"), "bytecode", ["bytecode"]],
    ["another surface", value("1", "a"), value("1", "a", "z"), "surface", ["surface"]],
    ["other bytecode, another surface", value("1", "a"), value("2", "b", "z"), "bytecode", ["bytecode"]],
    ["a program on one side", value("1", "a"), value("1"), undefined, []],
  ];
  for (const [title, first, second, programs, selectors] of cases) {
    test(title, () => {
      const compared = compareOutcomes([{ title }], [first], [second], [{ kind: "none", reason: "" }]);
      assert.equal(compared[0].programs, programs);
      const selecting = ["bytecode", "bytecode-only", "surface"].filter((s) => selectRows(compared, s).length > 0);
      assert.deepEqual(selecting, selectors);
    });
  }
});

/**
 * How core's value shapers `count`, `threshold`, `mapped` and `changed` run on
 * the VM, in rules built with the pipeline.
 *
 * - `count` reads the bit of its operand and gives the number of rising edges
 *   it has sampled since its page was entered; a bit already true on its first
 *   sample counts 1. Its number gates a WHEN side by truthiness, so a count of
 *   0 does not fire.
 * - `threshold` reads a number and gives true from its `above` bound up until
 *   the number falls to its `below` bound; it is not called while its operand
 *   is nothing, and keeps its side.
 * - `count` and `threshold` each keep their state per call site, start it
 *   again when their page is entered from another page, and keep it over a
 *   page restart. Each samples only when the expression holding it evaluates,
 *   so on a DO side only when the rule fires.
 * - `mapped` reads a number and remaps it linearly from its input range
 *   (`from`, 0 left out, to `inTo`) onto its output range (`as`, 0 left out,
 *   to `outTo`, 1 left out), an input past either end reading as that end. It
 *   keeps no state, is not called while its operand or an argument is
 *   nothing, and its number passes a presence-gated sensor's presence on.
 * - `changed` reads a number, a Boolean, a string or an enum value and gives
 *   true on a sample that differs from the one before, the first sample after
 *   its page is entered false; with `by` over a number, true once the number
 *   has moved the amount from where it last gave true. Its Boolean gates a
 *   WHEN side as `threshold`'s does, and the DO side reads it. It is not
 *   called while its operand or its `by` value is nothing, and keeps its
 *   value per call site over a page restart.
 * - With the f32 numerics profile, the `below` bound `threshold` derives is
 *   the one a 32-bit target computes.
 *
 * Each test builds a brain of the shaper-chain fixture (`__fixtures__/shaper-chain.ts`,
 * whose header lists its tiles) and runs it one think per staged input. A
 * think's observation is what the actuators logged, written `.` when nothing
 * did; `rec` and `child` log the WHEN result.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { type IBrainTileDef, mkOperatorTileId } from "@wendoo/core/brain";
import { BrainTileLiteralDef } from "@wendoo/core/brain/tiles";
import {
  CoreOpId,
  CoreTypeIds,
  createF32ProfileNumerics,
  createF64ProfileNumerics,
  type ProfileNumerics,
} from "@wendoo/core/runtime";
import {
  createShaperChainFixture,
  type RuleSpec,
  type RunStaging,
  type ShaperChainFixture,
} from "./__fixtures__/shaper-chain";

/** A fixture with its tiles named for sides spelled as space-separated names; numbers are literals. */
function setup(numerics?: ProfileNumerics): {
  fixture: ShaperChainFixture;
  tiles: (side: string) => IBrainTileDef[];
} {
  const fixture = createShaperChainFixture(numerics);
  const { services } = fixture;
  const named: Record<string, IBrainTileDef> = {
    ...fixture.tiles,
    ">=": services.edit.tiles.get(mkOperatorTileId(CoreOpId.GreaterThanOrEqualTo))!,
    "+": services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!,
    "<": services.edit.tiles.get(mkOperatorTileId(CoreOpId.LessThan))!,
    ">": services.edit.tiles.get(mkOperatorTileId(CoreOpId.GreaterThan))!,
  };
  const tiles = (side: string): IBrainTileDef[] =>
    side === ""
      ? []
      : side.split(" ").map((name) => {
          if (/^-?[0-9.]+$/.test(name)) return new BrainTileLiteralDef(CoreTypeIds.Number, Number(name), {}, services);
          const tile = named[name];
          assert.ok(tile, `tile ${name}`);
          return tile;
        });
  return { fixture, tiles };
}

let fixture: ShaperChainFixture;
let tiles: (side: string) => IBrainTileDef[];

before(() => {
  ({ fixture, tiles } = setup());
});

/** A rule spelled as its WHEN and DO sides. */
function rule(when: string, doSide: string): RuleSpec {
  return { when: tiles(when), do: tiles(doSide) };
}

/** What each think of the run of `pages` logged, `.` for a think that logged nothing. */
function logs(pages: readonly (readonly RuleSpec[])[], staging: RunStaging): string[] {
  return fixture.run(pages, staging).map((think) => think.log.join(",") || ".");
}

/** What each think of the one-rule brain WHEN `when` DO `doSide` logged. */
function runRule(when: string, doSide: string, input: (number | null)[]): string[] {
  return logs([[rule(when, doSide)]], { input });
}

describe("count", () => {
  test("it counts each change to true of its operand's bit, and a count of 0 does not fire", () => {
    assert.deepEqual(runRule("src count", "rec", [0, 1, 1, 0, 1, 0, 0]), [
      ".",
      "rec=1",
      "rec=1",
      "rec=1",
      "rec=2",
      "rec=2",
      "rec=2",
    ]);
  });

  test("over a presence-gated sensor it counts arrivals: a 0 is present, nothing is not", () => {
    assert.deepEqual(runRule("srcP count", "rec", [null, 0, 0, null, 5]), [".", "rec=1", "rec=1", "rec=1", "rec=2"]);
  });

  test("compared and before `once`, the rule fires once, when the count reaches 2", () => {
    assert.deepEqual(runRule("src count >= 2 once", "rec", [1, 0, 1, 1, 0, 1]), [".", ".", "rec=true", ".", ".", "."]);
  });

  test("on a DO side it samples only when the rule fires, so a fall between firings goes unseen", () => {
    assert.deepEqual(runRule("src", "set src count", [1, 0, 1, 0, 1]), ["set=1", ".", "set=1", ".", "set=1"]);
    assert.deepEqual(runRule("", "set src count", [1, 0, 1]), ["set=1", "set=1", "set=2"]);
  });

  test("each count is separate", () => {
    // `par` reads 77 on every think: if the two shared a state, the second
    // would leave the bit read last true, and the first would miss the rise.
    const pages = [[rule("src count", "rec"), rule("par count", "child")]];
    assert.deepEqual(logs(pages, { input: [1, 0, 1] }), ["rec=1,child=1", "rec=1,child=1", "rec=2,child=1"]);
  });

  test("arriving from another page starts it at 0 again", () => {
    const pages = [[rule("src count", "rec")], [rule("", "")]];
    assert.deepEqual(logs(pages, { input: [1, 0, 1, 1, 1], pageAt: { 3: 1, 4: 0 } }), [
      "rec=1",
      "rec=1",
      "rec=2",
      ".",
      "rec=1",
    ]);
  });

  test("a page restart keeps the count", () => {
    assert.deepEqual(logs([[rule("src count", "rec")]], { input: [1, 0, 1], restartAt: [2] }), [
      "rec=1",
      "rec=1",
      "rec=2",
    ]);
  });
});

describe("threshold", () => {
  test("it goes true at `above` and stays true until the number falls to `below`", () => {
    assert.deepEqual(runRule("src threshold above 60 below 40", "rec", [50, 60, 50, 41, 40, 50, 70]), [
      ".",
      "rec=true",
      "rec=true",
      "rec=true",
      ".",
      ".",
      "rec=true",
    ]);
    assert.deepEqual(
      runRule("src threshold below 40 above 60", "rec", [50, 60, 50, 41, 40, 50, 70]),
      runRule("src threshold above 60 below 40", "rec", [50, 60, 50, 41, 40, 50, 70])
    );
  });

  test("with `below` left out it turns off a tenth of `above`'s magnitude under `above`; with both left out it turns on at 0.5 and off at 0.45", () => {
    assert.deepEqual(runRule("src threshold above 60", "rec", [59, 60, 55, 54, 59]), [
      ".",
      "rec=true",
      "rec=true",
      ".",
      ".",
    ]);
    assert.deepEqual(runRule("src threshold", "rec", [0.4, 0.5, 0.46, 0.45, 0.49]), [
      ".",
      "rec=true",
      "rec=true",
      ".",
      ".",
    ]);
  });

  test("while its operand is nothing it is not called, and keeps its side", () => {
    assert.deepEqual(runRule("src threshold above 60", "rec", [60, null, 55, 54]), ["rec=true", ".", "rec=true", "."]);
  });

  test("before `once`, the rule fires on each rise", () => {
    assert.deepEqual(runRule("src threshold above 60 once", "rec", [60, 60, 50, 60]), [
      "rec=true",
      ".",
      ".",
      "rec=true",
    ]);
  });

  test("its bounds may be sums, and on a DO side it gives its side to the actuator", () => {
    assert.deepEqual(runRule("", "set src threshold above 1 + 1 below 1", [2, 1.5, 1]), ["set=1", "set=1", "set=0"]);
  });

  test("arriving from another page holds the false side again; a page restart keeps the side", () => {
    const pages = [[rule("src threshold above 60", "rec")], [rule("", "")]];
    assert.deepEqual(logs(pages, { input: [60, 57, 57, 57], pageAt: { 2: 1, 3: 0 } }), [
      "rec=true",
      "rec=true",
      ".",
      ".",
    ]);
    assert.deepEqual(logs([[rule("src threshold above 60", "rec")]], { input: [60, 57], restartAt: [1] }), [
      "rec=true",
      "rec=true",
    ]);
  });

  test("with the f32 profile the derived `below` is the one a 32-bit target computes", () => {
    // The f32 profile's `below` for fround(0.1) is fround(0.09) itself, which the input
    // meets; the f64 profile's lies a little under fround(0.09), so the side holds.
    const [rise, input] = [Math.fround(0.1), Math.fround(0.09)];
    for (const [numerics, expected] of [
      [createF32ProfileNumerics(), ["rec=true", "."]],
      [createF64ProfileNumerics(), ["rec=true", "rec=true"]],
    ] as const) {
      const run = setup(numerics);
      const pages = [[{ when: run.tiles(`src threshold above ${rise}`), do: run.tiles("rec") }]];
      const observed = run.fixture.run(pages, { input: [rise, input] }).map((think) => think.log.join(",") || ".");
      assert.deepEqual(observed, expected);
    }
  });
});

describe("mapped", () => {
  test("on a DO side it gives the remapped number to the actuator, an input past either end reading as that end", () => {
    assert.deepEqual(runRule("", "set src mapped from 0 inTo 100 as 0 outTo 9", [-10, 0, 20, 50, 100, 150]), [
      "set=0",
      "set=0",
      "set=1.8",
      "set=4.5",
      "set=9",
      "set=9",
    ]);
  });

  test("its parameters go in any order once the input `to` is placed", () => {
    const input = [-10, 20, 50, 150];
    const expected = runRule("", "set src mapped from 0 inTo 100 as 0 outTo 9", input);
    for (const side of [
      "set src mapped inTo 100 as 0 from 0 outTo 9",
      "set src mapped inTo 100 outTo 9 as 0 from 0",
      "set src mapped from 0 inTo 100 outTo 9 as 0",
    ]) {
      assert.deepEqual(runRule("", side, input), expected, side);
    }
  });

  test("on a WHEN side it reads as a number: compared, and the WHEN result the DO side reads", () => {
    // 0 to 100 onto 0 to 9 reads 2.97 at 33 and 3.06 at 34.
    assert.deepEqual(runRule("src mapped from 0 inTo 100 as 0 outTo 9 < 3", "rec", [33, 34]), ["rec=true", "."]);
    assert.deepEqual(runRule("src mapped from 0 inTo 100 < 0.5", "rec", [49, 50]), ["rec=true", "."]);
    assert.deepEqual(runRule("src mapped inTo 50 > 0.5", "rec", [25, 26]), [".", "rec=true"]);
    assert.deepEqual(runRule("src mapped inTo 50 from 10 > 0.5", "rec", [30, 31]), [".", "rec=true"]);
    assert.deepEqual(runRule("src mapped inTo 50", "rec", [10, 25, 100]), ["rec=0.2", "rec=0.5", "rec=1"]);
  });

  test("alone on a WHEN side its number gates by truthiness, and over a presence-gated sensor by presence", () => {
    assert.deepEqual(runRule("src mapped inTo 10", "rec", [0, 5, null]), [".", "rec=0.5", "."]);
    assert.deepEqual(runRule("srcP mapped inTo 10", "rec", [0, 5, null]), ["rec=0", "rec=0.5", "."]);
  });

  test("while its operand or an argument value is nothing it is not called, and gives nothing", () => {
    assert.deepEqual(runRule("", "set src mapped inTo 10", [5, null, 10]), ["set=0.5", ".", "set=1"]);
    assert.deepEqual(runRule("", "set src mapped inTo none", [5]), ["."]);
    assert.deepEqual(runRule("", "set src mapped inTo 10 outTo none", [5]), ["."]);
  });

  test("with its input `to` not placed it gives nothing", () => {
    assert.deepEqual(runRule("", "set src mapped", [5]), ["."]);
    assert.deepEqual(runRule("", "set src mapped from 0", [5]), ["."]);
  });

  test("in a chain: `threshold` reads its number, and `once` the bit after it", () => {
    // 0 to 100 onto 0 to 1 gives 0.4, 0.5, 0.47, 0.44, 0.6; `threshold` rises
    // at 0.5 and falls at 0.45.
    const input = [40, 50, 47, 44, 60];
    assert.deepEqual(runRule("src mapped inTo 100 threshold", "rec", input), [
      ".",
      "rec=true",
      "rec=true",
      ".",
      "rec=true",
    ]);
    assert.deepEqual(runRule("src mapped inTo 100 threshold once", "rec", input), [
      ".",
      "rec=true",
      ".",
      ".",
      "rec=true",
    ]);
    assert.deepEqual(runRule("src mapped inTo 100 > 0.45 once", "rec", input), [".", "rec=true", ".", ".", "rec=true"]);
  });

  test("it reads `count`'s number, and a second `mapped` reads the first", () => {
    assert.deepEqual(runRule("", "set src count mapped inTo 4 as 0 outTo 8", [1, 0, 1, 1]), [
      "set=2",
      "set=2",
      "set=4",
      "set=4",
    ]);
    assert.deepEqual(runRule("", "set src mapped inTo 10 mapped inTo 1 as 0 outTo 100", [5, 20]), [
      "set=50",
      "set=100",
    ]);
  });
});

describe("changed", () => {
  test("over a Boolean the rule fires one think on each press and each release, and DO reads true", () => {
    assert.deepEqual(runRule("flag changed", "rec", [0, 1, 1, 0, 0, 1]), [
      ".",
      "rec=true",
      ".",
      "rec=true",
      ".",
      "rec=true",
    ]);
  });

  test("with `by` the rule fires once per amount of movement either way, from where it last fired", () => {
    // From 0: 10 fires; from 10: 25 fires; from 25: 0 fires; from 0: -9 does not.
    assert.deepEqual(runRule("src changed byAmount 10", "rec", [0, 5, 10, 19, 25, 0, -9]), [
      ".",
      ".",
      "rec=true",
      ".",
      "rec=true",
      "rec=true",
      ".",
    ]);
  });

  test("its amount may be a sum", () => {
    const input = [0, 5, 10, 19, 25];
    assert.deepEqual(
      runRule("src changed byAmount 5 + 5", "rec", input),
      runRule("src changed byAmount 10", "rec", input)
    );
  });

  test("over a string and over an enum value it compares exactly", () => {
    assert.deepEqual(runRule("word changed", "rec", [1, 1, 2, 2, 1]), [".", ".", "rec=true", ".", "rec=true"]);
    // 1 and 2 both read `cross`.
    assert.deepEqual(runRule("mood changed", "rec", [0, 0, 1, 2, 0]), [".", ".", "rec=true", ".", "rec=true"]);
  });

  test("`by` after a value that is not a number is ignored", () => {
    assert.deepEqual(runRule("word changed byAmount 100", "rec", [1, 1, 2]), [".", ".", "rec=true"]);
  });

  test("on a DO side it gives its Boolean to the actuator", () => {
    assert.deepEqual(runRule("", "set src changed", [1, 1, 2]), ["set=0", "set=0", "set=1"]);
  });

  test("while its operand is nothing it is not called and keeps its value; over a presence-gated sensor it gates on its Boolean", () => {
    assert.deepEqual(runRule("src changed", "rec", [1, null, 1, 2]), [".", ".", ".", "rec=true"]);
    assert.deepEqual(runRule("srcP changed", "rec", [0, null, 0, 1]), [".", ".", ".", "rec=true"]);
  });

  test("while its `by` value is nothing it is not called, and gives nothing", () => {
    assert.deepEqual(runRule("src changed byAmount none", "rec", [1, 50]), [".", "."]);
    assert.deepEqual(runRule("", "set src changed byAmount none", [1, 50]), [".", "."]);
  });

  test("arriving from another page starts it again; a page restart keeps its value", () => {
    const pages = [[rule("src changed", "rec")], [rule("", "")]];
    assert.deepEqual(logs(pages, { input: [1, 2, 2, 3, 3], pageAt: { 2: 1, 3: 0 } }), [".", "rec=true", ".", ".", "."]);
    assert.deepEqual(logs([[rule("src changed", "rec")]], { input: [1, 2], restartAt: [1] }), [".", "rec=true"]);
  });

  test("before `once` the rule fires on a change that follows no change; before `linger` it fires on for a while, reading nothing once its Boolean is false", () => {
    assert.deepEqual(runRule("flag changed once", "rec", [0, 1, 0, 0, 1]), [".", "rec=true", ".", ".", "rec=true"]);
    assert.deepEqual(
      logs([[rule("flag changed linger", "rec")]], { input: [0, 1, 1, 1], times: [0, 100, 200, 1500] }),
      [".", "rec=true", "rec=nil", "."]
    );
  });

  test("it reads the number of a value shaper before it", () => {
    // 0 to 100 onto 0 to 1 gives 0.1, 0.15, 0.2, 0.25: `changed by 0.1` fires at 0.2.
    assert.deepEqual(runRule("src mapped inTo 100 changed byAmount 0.1", "rec", [10, 15, 20, 25]), [
      ".",
      ".",
      "rec=true",
      ".",
    ]);
  });
});

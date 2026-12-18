/**
 * How core's timing shapers `sustained`, `linger` and `cooldown` run on the
 * VM, in rules built with the pipeline. Each reads its signal's bit and an
 * optional number of seconds, 1 when none is placed, and runs on the think
 * time, so each test stages the time of every think.
 *
 * - `sustained` fires on the thinks its signal's bit has been true without a
 *   break for the duration or more, DO reading the signal's value.
 * - `linger` fires while the bit is true and for less than the duration after
 *   the last think it was true; after the bit fell DO reads nothing, since the
 *   signal's bit was false.
 * - `cooldown` fires on a think the bit is true when it has not fired since the
 *   page was entered or the duration or more has gone by since it last fired.
 * - Each keeps its state per call site, starts it again when its page is
 *   entered from another page, and keeps it over a page restart. It samples
 *   only when the chain is read, and moves by the whole time gone by since its
 *   last sample: in a child rule the clock runs while the parent is quiet.
 *
 * Each test builds a brain of the shaper-chain fixture
 * (`__fixtures__/shaper-chain.ts`, whose header lists its tiles) and runs it
 * one think per staged input, at the staged times. A think's observation is
 * what the actuators logged, written `.` when nothing did; `rec` and `child`
 * log the WHEN result.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { type IBrainTileDef, mkOperatorTileId } from "@wendoo/core/brain";
import { BrainTileLiteralDef } from "@wendoo/core/brain/tiles";
import { CoreFuncId, CoreHostActions, CoreOpId, CoreTypeIds, mkShaperTileId } from "@wendoo/core/runtime";
import {
  createShaperChainFixture,
  type RuleSpec,
  type RunStaging,
  type ShaperChainFixture,
} from "./__fixtures__/shaper-chain";

let fixture: ShaperChainFixture;

before(() => {
  fixture = createShaperChainFixture();
});

/** The tiles of a side spelled as space-separated names; numbers are literals. */
function tiles(side: string): IBrainTileDef[] {
  if (side === "") return [];
  const plus = fixture.services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add));
  assert.ok(plus);
  const named: Record<string, IBrainTileDef> = { ...fixture.tiles, "+": plus };
  return side.split(" ").map((name) => {
    if (/^-?[0-9.]+$/.test(name)) {
      return new BrainTileLiteralDef(CoreTypeIds.Number, Number(name), {}, fixture.services);
    }
    const tile = named[name];
    assert.ok(tile, `tile ${name}`);
    return tile;
  });
}

/** A rule spelled as its WHEN and DO sides. */
function rule(when: string, doSide: string): RuleSpec {
  return { when: tiles(when), do: tiles(doSide) };
}

/** What each think of the run of `pages` logged, `.` for a think that logged nothing. */
function logs(pages: readonly (readonly RuleSpec[])[], staging: RunStaging): string[] {
  return fixture.run(pages, staging).map((think) => think.log.join(",") || ".");
}

/** What each think of the one-rule brain WHEN `when` DO `rec` logged, with `input` staged at `times` (ms). */
function runRule(when: string, input: (number | null)[], times: number[]): string[] {
  assert.equal(input.length, times.length);
  return logs([[rule(when, "rec")]], { input, times });
}

describe("sustained", () => {
  test("it fires once the signal has been true for a second without a break, and DO reads the value", () => {
    assert.deepEqual(runRule("src sustained", [1, 2, 3, 4, 0, 5], [0, 500, 1000, 1500, 2000, 2500]), [
      ".",
      ".",
      "rec=3",
      "rec=4",
      ".",
      ".",
    ]);
  });

  test("a number placed, or an expression, is the seconds", () => {
    assert.deepEqual(runRule("src sustained 2", [1, 1, 1], [0, 1500, 2100]), [".", ".", "rec=1"]);
    assert.deepEqual(runRule("src sustained 1 + 1", [1, 1, 1], [0, 1500, 2100]), [".", ".", "rec=1"]);
  });

  test("before `once`, one firing per long hold, on the first think a second or more into it", () => {
    const input = [1, 1, 1, 1, 0, 2, 2, 2];
    const times = [0, 600, 1200, 1800, 2400, 3000, 3600, 4200];
    assert.deepEqual(runRule("src sustained once", input, times), [".", ".", "rec=1", ".", ".", ".", ".", "rec=2"]);
  });

  test("after `once` it never fires: `once` is true for one think at a time", () => {
    assert.deepEqual(runRule("src once sustained", [1, 1, 0, 1, 1, 1], [0, 1000, 2000, 3000, 4000, 5000]), [
      ".",
      ".",
      ".",
      ".",
      ".",
      ".",
    ]);
  });

  test("over a presence-gated sensor it times how long the thing has been found; a found 0 is found", () => {
    assert.deepEqual(runRule("srcP sustained", [0, 0, null, 0, 0], [0, 1100, 1500, 2000, 3100]), [
      ".",
      "rec=0",
      ".",
      ".",
      "rec=0",
    ]);
  });

  test("in a child rule the clock runs while the parent is quiet: two samples two and a half seconds apart", () => {
    // `par` reads 77 on every think, so the child's signal is true whenever it
    // samples, which is only on the thinks `src` fires: at 0 and at 2500.
    const pages: RuleSpec[][] = [[{ when: tiles("src"), children: [rule("par sustained 2", "child")] }]];
    assert.deepEqual(logs(pages, { input: [1, 0, 0, 1], times: [0, 1000, 2000, 2500] }), [".", ".", ".", "child=77"]);
  });

  test("arriving from another page ends the run; a page restart keeps it", () => {
    const pages = [[rule("src sustained", "rec")], [rule("", "")]];
    assert.deepEqual(logs(pages, { input: [1, 1, 1, 1], times: [0, 1100, 2200, 3300], pageAt: { 1: 1, 2: 0 } }), [
      ".",
      ".",
      ".",
      "rec=1",
    ]);
    assert.deepEqual(
      logs([[rule("src sustained", "rec")]], { input: [1, 1, 1], times: [0, 600, 1100], restartAt: [1] }),
      [".", ".", "rec=1"]
    );
  });
});

describe("linger", () => {
  test("it fires while the signal is true and for a second after; DO reads nothing once the signal fell", () => {
    assert.deepEqual(runRule("src linger", [5, 0, 0, 0], [0, 500, 900, 1100]), ["rec=5", "rec=nil", "rec=nil", "."]);
  });

  test("each think the signal is true starts the second again; a number placed is the seconds", () => {
    assert.deepEqual(runRule("src linger", [5, 0, 6, 0, 0], [0, 800, 900, 1800, 2000]), [
      "rec=5",
      "rec=nil",
      "rec=6",
      "rec=nil",
      ".",
    ]);
    assert.deepEqual(runRule("src linger 3", [5, 0, 0], [0, 2900, 3100]), ["rec=5", "rec=nil", "."]);
  });

  test("over a presence-gated sensor it keeps firing for a second after the thing is lost", () => {
    assert.deepEqual(runRule("srcP linger", [0, null, null], [0, 700, 1200]), ["rec=0", "rec=nil", "."]);
  });

  test("arriving from another page forgets the signal; a page restart keeps the window", () => {
    const pages = [[rule("src linger", "rec")], [rule("", "")]];
    assert.deepEqual(logs(pages, { input: [5, 0, 0, 0], times: [0, 100, 200, 300], pageAt: { 1: 1, 2: 0 } }), [
      "rec=5",
      ".",
      ".",
      ".",
    ]);
    assert.deepEqual(logs([[rule("src linger", "rec")]], { input: [5, 0, 0], times: [0, 100, 200], restartAt: [1] }), [
      "rec=5",
      "rec=nil",
      "rec=nil",
    ]);
  });
});

describe("cooldown", () => {
  test("a signal held true fires once a second, and DO reads the value", () => {
    assert.deepEqual(runRule("src cooldown", [1, 2, 3, 4, 5], [0, 400, 800, 1200, 1600]), [
      "rec=1",
      ".",
      ".",
      "rec=4",
      ".",
    ]);
  });

  test("a number placed is the seconds", () => {
    assert.deepEqual(runRule("src cooldown 2", [1, 2, 3], [0, 1500, 2100]), ["rec=1", ".", "rec=3"]);
  });

  test("after `once`, one firing per press, and a press within the duration of a fired one is dropped", () => {
    const input = [1, 0, 2, 0, 3, 3, 0, 4];
    const times = [0, 100, 200, 300, 1100, 1200, 1300, 1400];
    assert.deepEqual(runRule("src once cooldown", input, times), ["rec=1", ".", ".", ".", "rec=3", ".", ".", "."]);
  });

  test("in a child rule the clock runs while the parent is quiet: the first sample a second or more after a firing fires", () => {
    const pages: RuleSpec[][] = [[{ when: tiles("src"), children: [rule("par cooldown", "child")] }]];
    assert.deepEqual(logs(pages, { input: [1, 1, 0, 0, 1], times: [0, 300, 600, 900, 1200] }), [
      "child=77",
      ".",
      ".",
      ".",
      "child=77",
    ]);
  });

  test("arriving from another page lets the next think through; a page restart keeps the wait", () => {
    const pages = [[rule("src cooldown", "rec")], [rule("", "")]];
    assert.deepEqual(logs(pages, { input: [1, 1, 1, 1], times: [0, 100, 200, 300], pageAt: { 1: 1, 2: 0 } }), [
      "rec=1",
      ".",
      "rec=1",
      ".",
    ]);
    assert.deepEqual(
      logs([[rule("src cooldown", "rec")]], { input: [1, 1, 1], times: [0, 100, 200], restartAt: [1] }),
      ["rec=1", ".", "."]
    );
  });
});

describe("their ids", () => {
  test("actions 17 to 19 and host functions 116 to 118, keyed `sustained`, `linger` and `cooldown`", () => {
    const { services } = fixture;
    for (const [ids, key, actionId, fnId] of [
      [CoreHostActions.Sustained, "sustained", 17, CoreFuncId.ShaperSustained],
      [CoreHostActions.Linger, "linger", 18, CoreFuncId.ShaperLinger],
      [CoreHostActions.Cooldown, "cooldown", 19, CoreFuncId.ShaperCooldown],
    ] as const) {
      assert.deepEqual(ids, { key, actionId, fnId });
      assert.equal(services.edit.tiles.get(mkShaperTileId(key))?.kind, "shaper");
      assert.equal(services.runtime.actions.getById(actionId)?.descriptor.key, key);
      assert.equal(services.runtime.functions.getSyncById(fnId)?.name, key);
    }
  });

  test("none can repeat, and none declares that it inverts", () => {
    const { sustained, linger, cooldown } = fixture.tiles;
    for (const tile of [sustained, linger, cooldown]) {
      assert.equal(tile.canRepeat, false, tile.tileId);
      assert.equal(tile.signature.produces === "bit" && tile.signature.inverts === true, false, tile.tileId);
    }
  });
});

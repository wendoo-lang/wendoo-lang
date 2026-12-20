/**
 * How core's bit-to-bit shapers `invert`, `latch`, `toggle` and `nth` run on
 * the VM, in rules built with the pipeline.
 *
 * - `invert` fires on every think its signal's bit is false; DO then reads
 *   nothing, since the signal's bit was false, a tile that needs the WHEN
 *   result included.
 * - `latch` fires from the first think the bit is true on; DO reads the
 *   signal's value on thinks the bit is true and nothing on those it holds
 *   after the bit fell.
 * - `toggle` fires on every think while the bit it flips on each rise is on.
 * - `nth` fires on the think of every n-th rise, DO reading the value then.
 * - Each stateful one keeps its state per call site, starts it again when its
 *   page is entered from another page, and keeps it over a page restart. It
 *   samples only when the chain is read: in a child rule only on the thinks
 *   its parent fires, under `otherwise` only while the rule is armed.
 *
 * Each test builds a brain of the shaper-chain fixture (`__fixtures__/shaper-chain.ts`,
 * whose header lists its tiles) and runs it one think per staged input. A
 * think's observation is what the actuators logged, written `.` when nothing
 * did; `rec` and `child` log the WHEN result.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { type IBrainTileDef, mkOperatorTileId, RuleTriggerMode } from "@wendoo/core/brain";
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

/** What each think of the one-rule brain WHEN `when` DO `doSide` logged. */
function runRule(when: string, doSide: string, input: (number | null)[]): string[] {
  return logs([[rule(when, doSide)]], { input });
}

describe("invert", () => {
  test("it fires on every think the signal's bit is false, and DO reads nothing", () => {
    assert.deepEqual(runRule("src invert", "rec", [0, 4, 4, 0, null]), ["rec=nil", ".", ".", "rec=nil", "rec=nil"]);
  });

  test("over a presence-gated sensor it fires while nothing is found; a found 0 is found", () => {
    assert.deepEqual(runRule("srcP invert", "rec", [null, 0, 3, null]), ["rec=nil", ".", ".", "rec=nil"]);
  });

  test("before `once`, the falling edge: it fires once when the signal ends, and on the first think if it is false then", () => {
    assert.deepEqual(runRule("src invert once", "rec", [5, 5, 0, 0, 5, 0]), [".", ".", "rec=nil", ".", ".", "rec=nil"]);
    assert.deepEqual(runRule("src invert once", "rec", [0, 0, 5, 0]), ["rec=nil", ".", ".", "rec=nil"]);
  });

  test("alone, a DO tile that needs the WHEN result builds under it and reads nothing on every firing", () => {
    // The WHEN result is typed from the signal, a Number, so `needNum` builds;
    // `invert` alone fires only on thinks the signal's bit is false, so the
    // value it reads is always nil.
    assert.deepEqual(runRule("src invert", "needNum", [0, 4, null, 0]), [
      "needNum=nil",
      ".",
      "needNum=nil",
      "needNum=nil",
    ]);
  });

  test("before `latch`, DO reads the signal's value on a think the signal's bit is true", () => {
    // `latch` holds from the first think the signal is false on, so the rule
    // fires on later thinks where the signal's bit is true and DO reads it.
    assert.deepEqual(runRule("src invert latch", "needNum", [5, 0, 4, 0, 6]), [
      ".",
      "needNum=nil",
      "needNum=4",
      "needNum=nil",
      "needNum=6",
    ]);
  });

  test("after `once`, DO reads the signal's value on the thinks the signal stays true", () => {
    // `once` is true only on the rising think, so `invert` is true on every
    // other think, the held ones included, where the signal's bit is true.
    assert.deepEqual(runRule("src once invert", "needNum", [5, 5, 0, 5]), [".", "needNum=5", "needNum=nil", "."]);
  });
});

describe("latch", () => {
  test("it fires from the first think the bit is true on; DO reads the value while it is true, then nothing", () => {
    assert.deepEqual(runRule("src latch", "rec", [0, 0, 7, 0, 8, 0]), [
      ".",
      ".",
      "rec=7",
      "rec=nil",
      "rec=8",
      "rec=nil",
    ]);
  });

  test("a signal true on the first think holds at once", () => {
    assert.deepEqual(runRule("src latch", "rec", [3, 0]), ["rec=3", "rec=nil"]);
  });

  test("before `invert`, until: it fires on every think before the signal is first true, and never after", () => {
    assert.deepEqual(runRule("src latch invert", "rec", [0, 0, 2, 0, 0]), ["rec=nil", "rec=nil", ".", ".", "."]);
  });

  test("over a presence-gated sensor it holds from the first find", () => {
    assert.deepEqual(runRule("srcP latch", "rec", [null, 0, null]), [".", "rec=0", "rec=nil"]);
  });

  test("arriving from another page lets go; a page restart keeps the hold", () => {
    const pages = [[rule("src latch", "rec")], [rule("", "")]];
    assert.deepEqual(logs(pages, { input: [6, 0, 0, 0], pageAt: { 2: 1, 3: 0 } }), ["rec=6", "rec=nil", ".", "."]);
    assert.deepEqual(logs([[rule("src latch", "rec")]], { input: [6, 0, 0], restartAt: [1] }), [
      "rec=6",
      "rec=nil",
      "rec=nil",
    ]);
  });
});

describe("toggle", () => {
  test("each rise flips it, and the rule fires on every think while it is on", () => {
    assert.deepEqual(runRule("src toggle", "rec", [0, 1, 1, 0, 0, 2, 0, 3]), [
      ".",
      "rec=1",
      "rec=1",
      "rec=nil",
      "rec=nil",
      ".",
      ".",
      "rec=3",
    ]);
  });

  test("a signal true on the first think switches it on", () => {
    assert.deepEqual(runRule("src toggle", "rec", [4, 4, 0]), ["rec=4", "rec=4", "rec=nil"]);
  });

  test("under `otherwise`, a light switch: the rule below fires on every think it is off", () => {
    const pages = [[rule("src toggle", "rec"), { when: [], do: tiles("child"), trigger: RuleTriggerMode.Otherwise }]];
    assert.deepEqual(logs(pages, { input: [0, 1, 0, 1, 0] }), [
      "child=true",
      "rec=1",
      "rec=nil",
      "child=true",
      "child=true",
    ]);
  });

  test("arriving from another page switches it off; a page restart keeps it on", () => {
    const pages = [[rule("src toggle", "rec")], [rule("", "")]];
    assert.deepEqual(logs(pages, { input: [1, 0, 0, 0], pageAt: { 2: 1, 3: 0 } }), ["rec=1", "rec=nil", ".", "."]);
    assert.deepEqual(logs([[rule("src toggle", "rec")]], { input: [1, 0, 0], restartAt: [1] }), [
      "rec=1",
      "rec=nil",
      "rec=nil",
    ]);
  });
});

describe("nth", () => {
  test("left out, n is 2: it fires on the think of every other rise, and DO reads the value", () => {
    assert.deepEqual(runRule("src nth", "rec", [1, 1, 0, 2, 0, 3, 0, 4]), [
      ".",
      ".",
      ".",
      "rec=2",
      ".",
      ".",
      ".",
      "rec=4",
    ]);
  });

  test("with n placed it fires on every n-th rise; at 1 on every rise", () => {
    assert.deepEqual(runRule("src nth 3", "rec", [1, 0, 2, 0, 3, 3, 0, 4]), [
      ".",
      ".",
      ".",
      ".",
      "rec=3",
      ".",
      ".",
      ".",
    ]);
    assert.deepEqual(runRule("src nth 1", "rec", [1, 1, 0, 2]), ["rec=1", ".", ".", "rec=2"]);
  });

  test("n may be an expression, read on every think", () => {
    assert.deepEqual(runRule("src nth 1 + 1", "rec", [1, 0, 2]), [".", ".", "rec=2"]);
  });

  test("over a presence-gated sensor it counts finds", () => {
    assert.deepEqual(runRule("srcP nth", "rec", [0, null, 0]), [".", ".", "rec=0"]);
  });

  test("in a child rule it samples only on the thinks its parent fires", () => {
    // Under `par`, which reads 77 on every think, the child samples every
    // think and sees two rises. Under `src` it takes no sample on the think
    // `src` is 0, so it sees no fall and one rise.
    const under = (parent: string): RuleSpec[][] => [[{ when: tiles(parent), children: [rule("src nth", "rec")] }]];
    assert.deepEqual(logs(under("par"), { input: [1, 0, 1] }), [".", ".", "rec=1"]);
    assert.deepEqual(logs(under("src"), { input: [1, 0, 1] }), [".", ".", "."]);
  });

  test("arriving from another page starts the count again; a page restart keeps it", () => {
    const pages = [[rule("src nth", "rec")], [rule("", "")]];
    assert.deepEqual(logs(pages, { input: [1, 0, 0, 1], pageAt: { 2: 1, 3: 0 } }), [".", ".", ".", "."]);
    assert.deepEqual(logs([[rule("src nth", "rec")]], { input: [1, 0, 1], restartAt: [2] }), [".", ".", "rec=1"]);
  });

  test("`once` before or after it adds nothing", () => {
    const input = [1, 1, 0, 2, 2, 0, 3, 0, 4];
    const plain = runRule("src nth", "rec", input);
    assert.deepEqual(runRule("src once nth", "rec", input), plain);
    assert.deepEqual(runRule("src nth once", "rec", input), plain);
  });
});

describe("each keeps its own state", () => {
  test("two of a kind in two rules, and one beside another in one chain", () => {
    // `par` reads 77 on every think: had the two shared a state, the second
    // would leave the bit read last true and the first would miss each rise.
    const pages = [[rule("src toggle", "rec"), rule("par toggle", "child")]];
    assert.deepEqual(logs(pages, { input: [1, 0, 1] }), ["rec=1,child=77", "rec=nil,child=77", "child=77"]);
    assert.deepEqual(runRule("src toggle latch", "rec", [0, 1, 0, 1, 0]), [
      ".",
      "rec=1",
      "rec=nil",
      "rec=1",
      "rec=nil",
    ]);
  });
});

describe("their ids", () => {
  test("actions 13 to 16 and host functions 112 to 115, keyed `invert`, `latch`, `toggle` and `nth`", () => {
    const { services } = fixture;
    for (const [ids, key, actionId, fnId] of [
      [CoreHostActions.Invert, "invert", 13, CoreFuncId.ShaperInvert],
      [CoreHostActions.Latch, "latch", 14, CoreFuncId.ShaperLatch],
      [CoreHostActions.Toggle, "toggle", 15, CoreFuncId.ShaperToggle],
      [CoreHostActions.Nth, "nth", 16, CoreFuncId.ShaperNth],
    ] as const) {
      assert.deepEqual(ids, { key, actionId, fnId });
      assert.equal(services.edit.tiles.get(mkShaperTileId(key))?.kind, "shaper");
      assert.equal(services.runtime.actions.getById(actionId)?.descriptor.key, key);
      assert.equal(services.runtime.functions.getSyncById(fnId)?.name, key);
    }
  });

  test("none can repeat", () => {
    const { invert, latch, toggle, nth } = fixture.tiles;
    for (const tile of [invert, latch, toggle, nth]) assert.equal(tile.canRepeat, false, tile.tileId);
  });
});

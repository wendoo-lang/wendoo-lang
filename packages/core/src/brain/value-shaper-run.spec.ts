/**
 * How a value-producing shaper runs on the VM, wherever it stands. A value
 * reader is called with its operand's value, converted as type inference
 * says; an operand that evaluates to nothing skips the call as an argument
 * that is nothing does: its result is nothing, its arguments do not evaluate,
 * its state stays and an asynchronous one does not park. A bit reader is
 * always called, with the operand's bit. Every shaper goes through the one
 * action dispatch, so asynchronous and bytecode shapers work in an expression,
 * under an operator and in a DO argument. At the WHEN gate, presence passes
 * through a value reader whose output is not Boolean; a Boolean output, and
 * a bit reader's number, gate on truthiness.
 *
 * Each test builds a brain of the shaper-chain fixture (`__fixtures__/shaper-chain.ts`,
 * whose header lists its tiles) with the pipeline and runs it one think per
 * staged input. A think's observation is what the actuators and the logging
 * shapers logged, written `.` when nothing did.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import {
  CoreControlFlowId,
  type IBrainTileDef,
  mkControlFlowTileId,
  mkOperatorTileId,
  RuleTriggerMode,
} from "@wendoo/core/brain";
import { BrainTileLiteralDef } from "@wendoo/core/brain/tiles";
import { CoreOpId, CoreTypeIds, Op } from "@wendoo/core/runtime";
import {
  createShaperChainFixture,
  type RuleSpec,
  type RunStaging,
  type ShaperChainFixture,
} from "./__fixtures__/shaper-chain";

let fixture: ShaperChainFixture;
let named: Record<string, IBrainTileDef>;

before(() => {
  fixture = createShaperChainFixture();
  const { services } = fixture;
  const core = (tileId: string): IBrainTileDef => {
    const tile = services.edit.tiles.get(tileId);
    assert.ok(tile, `core tile ${tileId}`);
    return tile;
  };
  const number = (value: number) => new BrainTileLiteralDef(CoreTypeIds.Number, value, {}, services);
  named = {
    ...fixture.tiles,
    "1": number(1),
    "2": number(2),
    "3": number(3),
    "5": number(5),
    nil: new BrainTileLiteralDef(CoreTypeIds.Nil, undefined, {}, services),
    "+": core(mkOperatorTileId(CoreOpId.Add)),
    "(": core(mkControlFlowTileId(CoreControlFlowId.OpenParen)),
    ")": core(mkControlFlowTileId(CoreControlFlowId.CloseParen)),
  };
});

/** The tiles a side spelled as space-separated tile names reads as. */
function tiles(side: string): IBrainTileDef[] {
  if (side === "") return [];
  return side.split(" ").map((name) => {
    const tile = named[name];
    assert.ok(tile, `tile ${name}`);
    return tile;
  });
}

/** A rule spelled as its WHEN and DO sides, with its trigger and children. */
function rule(when: string, doSide: string, more: { trigger?: RuleTriggerMode; children?: RuleSpec[] } = {}): RuleSpec {
  return { when: tiles(when), do: tiles(doSide), ...more };
}

/** What each think of the run of `pages` logged, `.` for a think that logged nothing. */
function logs(pages: readonly (readonly RuleSpec[])[], staging: RunStaging): string[] {
  return fixture.run(pages, staging).map((think) => think.log.join(",") || ".");
}

/** What each think of the one-rule brain WHEN `when` DO `doSide` logged. */
function runRule(when: string, doSide: string, input: (number | null)[]): string[] {
  return logs([[rule(when, doSide)]], { input });
}

describe("an operand that is nothing skips a value reader's call", () => {
  test("its result is nothing and its state stays as it was", () => {
    // `sum` totals what it is handed: a nothing handed to it would spoil the total.
    assert.deepEqual(runRule("src sum", "rec", [1, null, 2]), ["rec=1", ".", "rec=3"]);
    assert.deepEqual(runRule("", "set src sum", [1, null, 2]), ["set=1", ".", "set=3"]);
  });

  test("its arguments do not evaluate", () => {
    // The inner `plus` logs when it is called; it is `src plus`'s argument.
    assert.deepEqual(runRule("src plus ( par plus )", "rec", [null, 1]), [
      ".",
      "plus(77,nil,nil),plus(1,78,nil),rec=79",
    ]);
  });

  test("an asynchronous one is not dispatched and does not park", () => {
    // `slowV` settles after each think. Over nothing the rule finishes its
    // think, so the next think samples 5 afresh.
    assert.deepEqual(runRule("src slowV", "rec", [null, 5, 6, 7]), [".", "slowV(5)", "rec=5", "slowV(7)"]);
  });

  test("the nil literal is nothing; a fixed literal of another type is handed on", () => {
    assert.deepEqual(runRule("", "set nil plus", [1]), ["."]);
    assert.deepEqual(runRule("", "set 5 plus", [1]), ["plus(5,nil,nil),set=6"]);
  });

  test("a value reader of the failed type yields nothing", () => {
    assert.deepEqual(runRule("pos smooth", "rec", [5]), ["."]);
    assert.deepEqual(runRule("", "set pos smooth", [5]), ["."]);
  });
});

describe("a bit reader is always called, with its operand's bit", () => {
  test("nothing reads as false, and a presence-gated sensor's 0 as true", () => {
    assert.deepEqual(runRule("", "set src bitNumber", [1, null, 0]), ["set=1", "set=0", "set=0"]);
    assert.deepEqual(runRule("", "set srcP bitNumber", [0]), ["set=1"]);
  });
});

describe("a value shaper's arguments", () => {
  test("its bare value and parameter fill the slots after its operand", () => {
    assert.deepEqual(runRule("src plus 2 by 3", "rec", [1]), ["plus(1,2,3),rec=6"]);
  });

  test("an argument that is nothing skips the call, and its result is nothing", () => {
    assert.deepEqual(runRule("src plus none", "rec", [6]), ["."]);
    assert.deepEqual(runRule("", "set src plus none", [6]), ["."]);
  });

  test("an argument reads an output its operand provided", () => {
    // `prov` reads true, which `plus` takes as 1, and writes `level`.
    assert.deepEqual(runRule("prov plus level", "rec", [6]), ["plus(1,6,nil),rec=7"]);
  });
});

describe("every shaper goes through the one action dispatch", () => {
  test("an asynchronous one under an operator keeps the operand below it across the park", () => {
    assert.deepEqual(runRule("par + src slowV", "rec", [3, 4, 5]), ["slowV(3)", "rec=80", "slowV(5)"]);
  });

  test("an asynchronous one in a DO argument", () => {
    assert.deepEqual(runRule("", "set src slowV", [4, 5, 6]), ["slowV(4)", "set=4", "slowV(6)"]);
  });

  test("an asynchronous one before a chain shaper, and an asynchronous chain shaper after a value shaper", () => {
    assert.deepEqual(runRule("src slowV once", "rec", [5, 5, 0, 0, 7, 7]), [
      "slowV(5)",
      "rec=5",
      "slowV(0)",
      ".",
      "slowV(7)",
      "rec=7",
    ]);
    const input = [5, 6, 7, 8, 0, 0, 0];
    assert.deepEqual(runRule("src smooth slow", "rec", input), runRule("src slow", "rec", input));
  });

  test("a bytecode-backed one", () => {
    const linked = fixture.build([[rule("src passV", "rec")]]).built.program;
    assert.ok(linked, "the brain builds");
    const ops = linked.program.functions
      .get(0)
      .code.toArray()
      .map((ins) => ins.op);
    assert.ok(ops.includes(Op.ACTION_CALL), "the shaper dispatches by its action slot");
    assert.deepEqual(runRule("src passV", "rec", [3, null]), ["rec=3", "."]);
  });
});

describe("the WHEN gate", () => {
  test("presence passes through a value reader whose output is not Boolean: a 0 fires", () => {
    assert.deepEqual(runRule("srcP smooth", "rec", [null, 0, 5]), [".", "rec=0", "rec=5"]);
    assert.deepEqual(runRule("src smooth", "rec", [null, 0, 5]), [".", ".", "rec=5"]);
  });

  test("a Boolean output is a condition, and what follows it gates on truthiness", () => {
    assert.deepEqual(runRule("srcP big", "rec", [0, 4]), [".", "rec=true"]);
    assert.deepEqual(runRule("srcP big smooth", "rec", [0, 4]), [".", "rec=1"]);
  });

  test("a nullable Boolean output is a Boolean output", () => {
    assert.deepEqual(runRule("srcP bigN", "rec", [0, 4]), [".", "rec=true"]);
    assert.deepEqual(runRule("", "set srcP bigN bitNumber", [0, 4]), ["set=0", "set=1"]);
  });

  test("a bit reader makes its bit of the presence, and its number gates on truthiness", () => {
    // Over a presence-gated sensor `bitNumber` gives 1 for a present value, a 0
    // included, and 0 for nothing, which does not fire; over `src` a 0 is false.
    assert.deepEqual(runRule("srcP bitNumber", "rec", [null, 0]), [".", "rec=1"]);
    assert.deepEqual(runRule("", "set srcP smooth bitNumber", [0, null]), ["set=1", "set=0"]);
    assert.deepEqual(runRule("", "set src smooth bitNumber", [0]), ["set=0"]);
  });

  test("a chain after a value reader reads the presence the reader passes on", () => {
    assert.deepEqual(runRule("srcP smooth once", "rec", [0, 0, null, 3]), ["rec=0", ".", ".", "rec=3"]);
  });
});

describe("the WHEN result is the value shaper's output", () => {
  test("DO reads it, under a chain after the shaper too", () => {
    assert.deepEqual(runRule("src plus 1", "rec", [2]), ["plus(2,1,nil),rec=3"]);
    assert.deepEqual(runRule("src plus 1 once", "rec", [1, 1, null, 2]), [
      "plus(1,1,nil),rec=2",
      "plus(1,1,nil)",
      ".",
      "plus(2,1,nil),rec=3",
    ]);
  });

  test("a child rule with no WHEN of its own reads it", () => {
    const pages = [[rule("src plus 1", "rec", { children: [rule("", "child")] })]];
    assert.deepEqual(logs(pages, { input: [2] }), ["plus(2,1,nil),rec=3,child=3"]);
  });

  test("under otherwise and then the shaper samples only when the rule is armed", () => {
    const otherwise = [[rule("src", ""), rule("par plus 1", "rec", { trigger: RuleTriggerMode.Otherwise })]];
    assert.deepEqual(logs(otherwise, { input: [1, 0] }), [".", "plus(77,1,nil),rec=78"]);
    const then = [[rule("src", ""), rule("par plus 1", "rec", { trigger: RuleTriggerMode.Then })]];
    assert.deepEqual(logs(then, { input: [1, 0] }), ["plus(77,1,nil),rec=78", "."]);
  });
});

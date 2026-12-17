/**
 * How a rule whose WHEN side ends in a trailing chain runs on the VM. The
 * signal's bit is decided by the test the rule's gate would use without the
 * chain: presence for a bare presence-gated sensor, truthiness for anything
 * else. Each shaper reads and hands on `true` or `false`; the rule fires on
 * the last bit; and when it fires, DO reads the signal's value if the signal's
 * bit was true, else nothing.
 *
 * Each test builds a brain of the shaper-chain fixture (`__fixtures__/shaper-chain.ts`,
 * whose header lists its tiles) with the pipeline and runs it one think per
 * staged input. A think's observation is what the recording actuators logged,
 * written `.` when nothing ran.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { mkOperatorTileId, RuleTriggerMode } from "@wendoo/core/brain";
import { BrainTileLiteralDef } from "@wendoo/core/brain/tiles";
import { CoreFuncId, CoreHostActions, CoreOpId, CoreTypeIds, mkShaperTileId, Op } from "@wendoo/core/runtime";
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

/** What each think of the run logged, `.` for a think that logged nothing. */
function logs(pages: readonly (readonly RuleSpec[])[], staging: RunStaging): string[] {
  return fixture.run(pages, staging).map((think) => think.log.join(",") || ".");
}

/** The one-page brain whose one rule is `spec`. */
function rule(spec: RuleSpec): RuleSpec[][] {
  return [[spec]];
}

describe("the signal's bit and the last bit", () => {
  test("truthiness decides the bit of a plain signal; the rule fires on the last bit", () => {
    const { src, once, rec } = fixture.tiles;
    assert.deepEqual(logs(rule({ when: [src, once], do: [rec] }), { input: [0, 12, 13, 0, 5] }), [
      ".",
      "rec=12",
      ".",
      ".",
      "rec=5",
    ]);
  });

  test("presence decides the bit of a bare presence-gated sensor, so 0 counts", () => {
    const { srcP, once, inv, rec } = fixture.tiles;
    assert.deepEqual(logs(rule({ when: [srcP, once], do: [rec] }), { input: [null, 0, 0, null, 5] }), [
      ".",
      "rec=0",
      ".",
      ".",
      "rec=5",
    ]);
    assert.deepEqual(logs(rule({ when: [srcP, inv], do: [rec] }), { input: [null, 0, 5] }), ["rec=nil", ".", "."]);
  });

  test("shapers chain left to right, each reading the bit before it", () => {
    const { src, inv, once, rec } = fixture.tiles;
    assert.deepEqual(logs(rule({ when: [src, inv, once], do: [rec] }), { input: [0, 0, 1, 0] }), [
      "rec=nil",
      ".",
      ".",
      "rec=nil",
    ]);
  });

  test("the gate reads the last bit, a Boolean", () => {
    const { src, once, rec } = fixture.tiles;
    const gates = fixture
      .run([[{ when: [src, once], do: [rec], studied: true }]], { input: [0, 7] })
      .map((t) => t.gates);
    assert.deepEqual(gates, [["-false"], ["Ftrue"]]);
  });
});

describe("the WHEN result DO reads", () => {
  test("the signal's value when its bit was true, else nothing", () => {
    // At 0 the bit is false and `inv` fires: DO reads nothing, not 0 or the bit.
    const { src, inv, rec } = fixture.tiles;
    assert.deepEqual(logs(rule({ when: [src, inv], do: [rec] }), { input: [0, 12, null, 3] }), [
      "rec=nil",
      ".",
      "rec=nil",
      ".",
    ]);
  });

  test("a child rule with no WHEN of its own reads the same", () => {
    const { src, once, rec, child } = fixture.tiles;
    const pages = rule({ when: [src, once], do: [rec], children: [{ when: [], do: [child] }] });
    assert.deepEqual(logs(pages, { input: [4, 4, 0, 9] }), ["rec=4,child=4", ".", ".", "rec=9,child=9"]);
  });

  test("nothing of an enclosing rule's result shows through", () => {
    // The enclosing rule's WHEN result is 77; the chain's nothing stands over it.
    const { par, src, inv, rec, child } = fixture.tiles;
    const pages = rule({
      when: [par],
      children: [{ when: [src, inv], do: [rec], children: [{ when: [], do: [child] }] }],
    });
    assert.deepEqual(logs(pages, { input: [0, 1, 0] }), ["rec=nil,child=nil", ".", "rec=nil,child=nil"]);
  });

  test("a struct signal reaches a DO-side consumer of its type", () => {
    const { pos, once, needPoint } = fixture.tiles;
    assert.deepEqual(logs(rule({ when: [pos, once], do: [needPoint] }), { input: [6, 6] }), [
      "needPoint=point(6)",
      ".",
    ]);
  });

  test("a head-only sensor as the signal runs as at the head", () => {
    const { head, once, rec } = fixture.tiles;
    assert.deepEqual(logs(rule({ when: [head, once], do: [rec] }), { input: [6, 6] }), ["rec=6", "."]);
  });
});

describe("asynchronous shapers", () => {
  test("the value DO reads is the one sampled before the rule parked", () => {
    // `slow` settles after each think, so the rule resumes on the next one.
    const { src, slow, rec } = fixture.tiles;
    assert.deepEqual(logs(rule({ when: [src, slow], do: [rec] }), { input: [5, 6, 7, 8, 0, 0, 0] }), [
      ".",
      "rec=5",
      ".",
      "rec=7",
      ".",
      ".",
      ".",
    ]);
  });

  test("a synchronous shaper before an asynchronous one: DO reads the value of the think the chain sampled", () => {
    const { src, once, slow, rec } = fixture.tiles;
    assert.deepEqual(logs(rule({ when: [src, once, slow], do: [rec] }), { input: [5, 6, 0, 0, 9, 9, 9] }), [
      ".",
      "rec=5",
      ".",
      ".",
      ".",
      "rec=9",
      ".",
    ]);
  });
});

describe("shaper arguments", () => {
  test("a bare value, a parameter and a modifier fill the slots after the signal", () => {
    const { src, gate, par, by, strict, rec } = fixture.tiles;
    // Slots: the signal's bit, the bare number, `by`'s value, the `strict` count.
    assert.deepEqual(logs(rule({ when: [src, gate, par, by, par, strict], do: [rec] }), { input: [3] }), [
      "gate(true,77,77,1),rec=3",
    ]);
  });

  test("a call skipped because an argument is nothing hands on false", () => {
    const { src, gate, none, inv, rec } = fixture.tiles;
    assert.deepEqual(logs(rule({ when: [src, gate, none], do: [rec] }), { input: [3] }), ["."]);
    // `inv` reads the skipped call's false and fires; the signal's bit was true, so DO reads 3.
    assert.deepEqual(logs(rule({ when: [src, gate, none, inv], do: [rec] }), { input: [3] }), ["rec=3"]);
  });

  test("a shaper is handed false, never nothing", () => {
    // `gate` logs the bit it is handed as it is: after a skipped call, and for a
    // signal that is nothing, it is false, not nil.
    const { src, once, gate, none, rec } = fixture.tiles;
    assert.deepEqual(logs(rule({ when: [src, once, gate, none, gate], do: [rec] }), { input: [3] }), [
      "gate(false,nil,nil,nil)",
    ]);
    assert.deepEqual(logs(rule({ when: [none, gate], do: [rec] }), { input: [3] }), ["gate(false,nil,nil,nil)"]);
  });

  test("an output tile in an argument reads what the signal wrote", () => {
    const { prov, gate, level, rec } = fixture.tiles;
    assert.deepEqual(logs(rule({ when: [prov, gate, level], do: [rec] }), { input: [6] }), [
      "gate(true,6,nil,nil),rec=true",
    ]);
  });
});

describe("trigger modes and the page lifecycle", () => {
  test("under otherwise the chain's gate writes the ladder's record", () => {
    // A rung that does not fire records its subject's outcome, so the rung
    // below it stays quiet while the rule at the top fires: on the first think
    // the top fires; on the second the chain fires; on the third neither does,
    // and the bottom rung fires.
    const { src, par, once, rec, child } = fixture.tiles;
    const pages = [
      [
        { when: [src] },
        { when: [par, once], do: [rec], trigger: RuleTriggerMode.Otherwise },
        { when: [], do: [child], trigger: RuleTriggerMode.Otherwise },
      ],
    ];
    assert.deepEqual(logs(pages, { input: [1, 0, 0] }), [".", "rec=77", "child=true"]);
  });

  test("under otherwise the chain samples only when the rule is armed", () => {
    // The rule above fires on 1, leaving this one unarmed: `once` takes no
    // sample there, so its last sample is the level of the think before.
    // Under `when` it samples the false of that think and rises again.
    const { src, inv, once, rec } = fixture.tiles;
    const chained = { when: [src, inv, once], do: [rec] };
    const otherwise = [[{ when: [src] }, { ...chained, trigger: RuleTriggerMode.Otherwise }]];
    assert.deepEqual(logs(otherwise, { input: [0, 1, 0] }), ["rec=nil", ".", "."]);
    assert.deepEqual(logs([[{ when: [src] }, chained]], { input: [0, 1, 0] }), ["rec=nil", ".", "rec=nil"]);
  });

  test("under then the chain samples only when the rule is armed", () => {
    // The rule above does not fire on 0, leaving this one unarmed there, so
    // `once` sees no fall between the 3s; under `when` it rises again.
    const { src, once, rec } = fixture.tiles;
    const chained = { when: [src, once], do: [rec] };
    const then = [[{ when: [src] }, { ...chained, trigger: RuleTriggerMode.Then }]];
    assert.deepEqual(logs(then, { input: [3, 3, 0, 3, 3] }), ["rec=3", ".", ".", ".", "."]);
    assert.deepEqual(logs([[{ when: [src] }, chained]], { input: [3, 3, 0, 3, 3] }), ["rec=3", ".", ".", "rec=3", "."]);
  });

  test("a page activation resets the shapers' state", () => {
    const { src, once, rec } = fixture.tiles;
    const pages = [[{ when: [src, once], do: [rec] }], [{ when: [] }]];
    assert.deepEqual(logs(pages, { input: [4, 4, 4, 4], pageAt: { 1: 1, 2: 0 } }), ["rec=4", ".", "rec=4", "."]);
  });

  test("a page restart keeps the shapers' state", () => {
    const { src, once, rec } = fixture.tiles;
    assert.deepEqual(logs(rule({ when: [src, once], do: [rec] }), { input: [4, 4, 4], restartAt: [1] }), [
      "rec=4",
      ".",
      ".",
    ]);
  });
});

describe("what is left of a rule runs", () => {
  test("a chain over a signal of the failed type evaluates to nothing and never fires", () => {
    // Over nothing `inv` would fire on every think; the signal is evaluated
    // and no shaper is called.
    const { pos, inv, rec } = fixture.tiles;
    const plus = fixture.services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add));
    assert.ok(plus);
    const one = new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, fixture.services);
    assert.deepEqual(logs(rule({ when: [pos, plus, one, inv], do: [rec] }), { input: [5, null] }), [".", "."]);
    assert.deepEqual(logs(rule({ when: [plus, inv], do: [rec] }), { input: [5, null] }), [".", "."]);
  });

  test("a shaper the chain does not take is dropped and the chain runs", () => {
    const { src, once, ramp, rec } = fixture.tiles;
    assert.deepEqual(logs(rule({ when: [src, once, ramp], do: [rec] }), { input: [4, 4, 0, 5] }), [
      "rec=4",
      ".",
      ".",
      "rec=5",
    ]);
  });
});

describe("core's `once`", () => {
  test("fires on each rise of its signal: not while it holds, again after it falls", () => {
    const { src, once, rec } = fixture.tiles;
    assert.deepEqual(logs(rule({ when: [src, once], do: [rec] }), { input: [0, 3, 3, 3, 0, 0, 4, 4] }), [
      ".",
      "rec=3",
      ".",
      ".",
      ".",
      ".",
      "rec=4",
      ".",
    ]);
  });

  test("a signal true on the first sample fires, as one rising from false", () => {
    const { src, once, rec } = fixture.tiles;
    assert.deepEqual(logs(rule({ when: [src, once], do: [rec] }), { input: [6, 6, 0, 6] }), [
      "rec=6",
      ".",
      ".",
      "rec=6",
    ]);
  });

  test("leaving the page and coming back starts it over; a restart of the page does not", () => {
    const { src, once, rec } = fixture.tiles;
    const pages = [[{ when: [src, once], do: [rec] }], [{ when: [] }]];
    // The signal holds through the visit to page 1, and `once` fires again on the return.
    assert.deepEqual(logs(pages, { input: [5, 5, 5, 5, 5], pageAt: { 2: 1, 3: 0 } }), [
      "rec=5",
      ".",
      ".",
      "rec=5",
      ".",
    ]);
    assert.deepEqual(logs(pages, { input: [5, 5, 5, 5], restartAt: [2] }), ["rec=5", ".", ".", "."]);
  });

  test("two in one chain and two in two rules each keep their own state", () => {
    const { src, inv, once, rec, child } = fixture.tiles;
    // The second `once` reads the first's one-think pulses, each a rise, so the
    // chain fires as one `once` does.
    assert.deepEqual(logs(rule({ when: [src, once, once], do: [rec] }), { input: [2, 2, 0, 2] }), [
      "rec=2",
      ".",
      ".",
      "rec=2",
    ]);
    const twoRules = [
      [
        { when: [src, once], do: [rec] },
        { when: [src, inv, once], do: [child] },
      ],
    ];
    assert.deepEqual(logs(twoRules, { input: [2, 2, 0, 0, 2] }), ["rec=2", ".", "child=nil", ".", "rec=2"]);
  });

  test("a child rule's `once` samples only on the thinks its parent fires", () => {
    // The parent fires while `src` holds, so on the think the signal falls the
    // child takes no sample and sees no fall between the 3s; a rule of its own
    // fires again on the last think.
    const { src, once, rec } = fixture.tiles;
    const pages = rule({ when: [src], children: [{ when: [src, once], do: [rec] }] });
    assert.deepEqual(logs(pages, { input: [3, 3, 0, 3] }), ["rec=3", ".", ".", "."]);
    assert.deepEqual(logs(rule({ when: [src, once], do: [rec] }), { input: [3, 3, 0, 3] }), [
      "rec=3",
      ".",
      ".",
      "rec=3",
    ]);
  });

  test("its ids are action 10 and host function 108, its key `once`", () => {
    assert.deepEqual(CoreHostActions.Once, { key: "once", actionId: 10, fnId: 108 });
    assert.equal(CoreFuncId.ShaperOnce, 108);
    const { services } = fixture;
    assert.equal(fixture.tiles.once.tileId, mkShaperTileId("once"));
    assert.equal(services.runtime.actions.getById(10)?.descriptor.key, "once");
    assert.equal(services.runtime.functions.getSyncById(108)?.name, "once");
  });
});

describe("every shaper goes through the one action dispatch", () => {
  /** The opcodes of the first rule function of the built `pages`. */
  function opcodes(pages: readonly (readonly RuleSpec[])[]): Op[] {
    const program = fixture.build(pages).built.program;
    assert.ok(program, "the brain builds");
    return program.program.functions
      .get(0)
      .code.toArray()
      .map((ins) => ins.op);
  }

  test("a host-backed synchronous and asynchronous shaper, and a bytecode-backed one", () => {
    const { src, once, slow, pass, rec } = fixture.tiles;
    assert.ok(opcodes(rule({ when: [src, once], do: [rec] })).filter((op) => op === Op.HOST_ACTION_CALL).length >= 3);
    const asyncOps = opcodes(rule({ when: [src, slow], do: [rec] }));
    assert.equal(asyncOps[asyncOps.indexOf(Op.HOST_ACTION_CALL_ASYNC) + 1], Op.AWAIT);
    assert.ok(opcodes(rule({ when: [src, pass], do: [rec] })).includes(Op.ACTION_CALL));
    assert.deepEqual(logs(rule({ when: [src, pass], do: [rec] }), { input: [6, 0] }), ["rec=6", "."]);
  });

  test("a rule with a chain declares the local that holds its signal's value", () => {
    const { src, once, rec } = fixture.tiles;
    const program = fixture.build(rule({ when: [src, once], do: [rec] })).built.program;
    assert.equal(program?.program.functions.get(0).numLocals, 1);
    const plain = fixture.build(rule({ when: [src], do: [rec] })).built.program;
    assert.equal(plain?.program.functions.get(0).numLocals, undefined);
  });
});

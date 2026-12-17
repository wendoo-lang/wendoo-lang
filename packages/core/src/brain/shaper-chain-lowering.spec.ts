/**
 * What a rule whose WHEN side ends in a trailing chain compiles to. The
 * signal's value waits on the operand stack below the chain's bit; the gate
 * pops the bit, and the head of DO hands the value to the core host function
 * `CoreFuncId.ContextSetWhenResult`, which sets the running rule's WHEN result
 * wherever the VM keeps it. Pinned here: the opcodes such a rule carries, a
 * stated set the corpus VM with the smallest opcode set executes; no local;
 * one call of the setter at the head of DO and no WHEN-result variable named
 * in the program; how an unarmed rule's gate reads; and what the setter sets.
 * A rule holding value-producing shapers carries no opcode beyond that set
 * but the presence test's `TYPE_CHECK`.
 *
 * Every rule here is built from the shaper-chain fixture
 * (`__fixtures__/shaper-chain.ts`, whose header lists its tiles).
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { mkOperatorTileId, RuleTriggerMode } from "@wendoo/core/brain";
import {
  ContextTypeIds,
  CoreFuncId,
  CoreOpId,
  type FunctionBytecode,
  Op,
  type StructTypeDef,
} from "@wendoo/core/runtime";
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

/**
 * The opcodes a chain's rule carries, in the cases of this file, every one of
 * which the corpus VM with the smallest opcode set executes (`EXCLUDED_OPS` in
 * `packages/conformance/src/mint.ts` lists the opcodes it does not, but for
 * `TYPE_CHECK`). Beside them a rule may carry `TYPE_CHECK` only as the
 * presence test of a signal that is a bare presence-gated sensor; that VM
 * does not implement it, so such a rule does not run there. A lowering that
 * takes another opcode fails here, and whether that VM executes it is decided
 * before the set grows.
 */
const kChainRuleOpsSmallestVmExecutes: ReadonlySet<Op> = new Set([
  Op.PUSH_CONST_VAL,
  Op.PUSH_CONST_NUM,
  Op.POP,
  Op.DUP,
  Op.STACK_SET_REL,
  Op.JMP,
  Op.JMP_IF_FALSE,
  Op.JMP_IF_TRUE,
  Op.RET,
  Op.SPAWN_RULE,
  Op.HOST_CALL,
  Op.HOST_ACTION_CALL,
  Op.HOST_ACTION_CALL_ASYNC,
  Op.AWAIT,
  Op.WHEN_START,
  Op.WHEN_END,
  Op.WHEN_END_CHAIN,
  Op.DO_START,
  Op.DO_END,
]);

/** A brain to build; `path` names the rule under study, and `presence` marks its signal a bare presence-gated sensor. */
interface Case {
  readonly name: string;
  readonly pages: readonly (readonly RuleSpec[])[];
  readonly path: string;
  readonly presence?: true;
}

/** The rule functions of the built `pages`, keyed by rule path, and the program's string constants. */
function ruleFunctions(pages: readonly (readonly RuleSpec[])[]): {
  functions: Map<string, FunctionBytecode>;
  strings: readonly string[];
} {
  const linked = fixture.build(pages).built.program;
  assert.ok(linked, "the brain builds");
  const functions = new Map<string, FunctionBytecode>();
  linked.ruleIndex.forEach((funcId, path) => {
    functions.set(path, linked.program.functions.get(funcId));
  });
  return { functions, strings: linked.program.constantPools.strings.toArray() };
}

describe("what a chain's rule carries", () => {
  let cases: Case[];

  before(() => {
    const { src, srcP, pos, par, once, inv, slow, gate, by, strict, none, rec, child, needPoint } = fixture.tiles;
    cases = [
      { name: "a plain signal", pages: [[{ when: [src, once], do: [rec] }]], path: "0/0" },
      {
        name: "a presence-gated signal",
        pages: [[{ when: [srcP, inv, once], do: [rec] }]],
        path: "0/0",
        presence: true,
      },
      { name: "a struct signal", pages: [[{ when: [pos, once], do: [needPoint] }]], path: "0/0" },
      { name: "an asynchronous shaper", pages: [[{ when: [src, once, slow], do: [rec] }]], path: "0/0" },
      {
        name: "shaper arguments",
        pages: [[{ when: [src, gate, par, by, par, strict, gate, none], do: [rec] }]],
        path: "0/0",
      },
      {
        name: "a child rule",
        pages: [[{ when: [par], children: [{ when: [src, once], do: [rec], children: [{ when: [], do: [child] }] }] }]],
        path: "0/0/0",
      },
      {
        name: "otherwise",
        pages: [[{ when: [src] }, { when: [srcP, once], do: [rec], trigger: RuleTriggerMode.Otherwise }]],
        path: "0/1",
        presence: true,
      },
      {
        name: "then",
        pages: [[{ when: [src] }, { when: [src, slow], do: [rec], trigger: RuleTriggerMode.Then }]],
        path: "0/1",
      },
    ];
  });

  test("its program carries only the stated opcodes, TYPE_CHECK only as a presence test, and no local", () => {
    const carried = new Set<Op>();
    for (const { name, pages, path, presence } of cases) {
      const fn = ruleFunctions(pages).functions.get(path);
      assert.ok(fn, `${name}: the rule is compiled`);
      const code = fn.code.toArray();
      for (let i = 0; i < code.length; i++) {
        const op = code[i].op;
        if (op === Op.TYPE_CHECK) {
          // The presence test of the signal's bit: DUP ; TYPE_CHECK Nil ; JMP_IF_TRUE.
          assert.ok(presence, `${name}: TYPE_CHECK at ${i}`);
          assert.equal(code[i - 1].op, Op.DUP, `${name}: TYPE_CHECK at ${i} tests the signal's value`);
          assert.equal(code[i + 1].op, Op.JMP_IF_TRUE, `${name}: TYPE_CHECK at ${i} decides the bit`);
          continue;
        }
        assert.ok(kChainRuleOpsSmallestVmExecutes.has(op), `${name}: ${Op[op]} at ${i}`);
        carried.add(op);
      }
      assert.equal(fn.numLocals ?? 0, 0, `${name}: the rule declares no local`);
    }
    // The set is exactly what the cases carry, so it holds nothing no lowering produces.
    const names = (ops: Iterable<Op>) => [...ops].map((op) => Op[op]).sort();
    assert.deepEqual(names(carried), names(kChainRuleOpsSmallestVmExecutes));
  });

  test("its WHEN result is set by the host function at the head of DO, under no variable name", () => {
    for (const { name, pages, path } of cases) {
      const { functions, strings } = ruleFunctions(pages);
      const code = functions.get(path)?.code.toArray() ?? [];
      const sets = code.filter((ins) => ins.op === Op.HOST_CALL && ins.a === CoreFuncId.ContextSetWhenResult);
      assert.equal(sets.length, 1, `${name}: one call of the setter`);
      assert.equal(sets[0].b, 1, `${name}: the setter takes one argument`);
      assert.equal(code[code.indexOf(sets[0]) - 1].op, Op.DO_START, `${name}: the setter heads DO`);
      for (const fn of functions.values()) {
        const byName = fn.code
          .toArray()
          .filter((ins) => ins.op === Op.HOST_CALL && ins.a === CoreFuncId.RuleContextSetVariable);
        assert.deepEqual(byName, [], `${name}: no rule variable is written by name`);
      }
      assert.ok(!strings.includes("__whenResult"), `${name}: the program names no WHEN-result variable`);
    }
  });
});

describe("what a rule holding value shapers carries", () => {
  test("only the stated opcodes, TYPE_CHECK only as a presence test, and no local", () => {
    // A value reader's operand test, its conversion and the skipped call's
    // tail, a bit reader's bit, and an asynchronous value reader under an
    // operator, on either side, a chain after one included.
    const { src, srcP, par, plus, big, smooth, ramp, slowV, once, none, set, rec } = fixture.tiles;
    const add = fixture.services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add));
    assert.ok(add);
    const cases: { name: string; rule: RuleSpec; presence?: true }[] = [
      { name: "a value reader with arguments", rule: { when: [src, plus, par, once], do: [rec] } },
      { name: "an argument that is nothing", rule: { when: [src, plus, none], do: [set, src, big, smooth] } },
      { name: "a bit reader", rule: { when: [src, ramp], do: [set, src, ramp] } },
      { name: "an asynchronous value reader under an operator", rule: { when: [par, add, src, slowV], do: [rec] } },
      {
        name: "presence through a value reader",
        rule: { when: [srcP, smooth, once], do: [set, srcP, ramp] },
        presence: true,
      },
    ];
    for (const { name, rule, presence } of cases) {
      const fn = ruleFunctions([[rule]]).functions.get("0/0");
      assert.ok(fn, `${name}: the rule is compiled`);
      const code = fn.code.toArray();
      for (let i = 0; i < code.length; i++) {
        const op = code[i].op;
        if (op === Op.TYPE_CHECK) {
          assert.ok(presence, `${name}: TYPE_CHECK at ${i}`);
          assert.equal(code[i + 1].op, Op.JMP_IF_TRUE, `${name}: TYPE_CHECK at ${i} decides a bit`);
          continue;
        }
        assert.ok(kChainRuleOpsSmallestVmExecutes.has(op), `${name}: ${Op[op]} at ${i}`);
      }
      assert.equal(fn.numLocals ?? 0, 0, `${name}: the rule declares no local`);
    }
  });
});

describe("an unarmed rule under an asynchronous shaper", () => {
  /** What each think of the run logged (`.` for nothing), and the gates of the rule marked `studied`. */
  function observe(
    pages: readonly (readonly RuleSpec[])[],
    staging: RunStaging
  ): { logs: string[]; gates: string[][] } {
    const run = fixture.run(pages, staging);
    return { logs: run.map((t) => t.log.join(",") || "."), gates: run.map((t) => t.gates) };
  }

  // `slow` settles after each think: the rule parks on one think and its gate
  // runs on the next. An unarmed rule's gate reads nil and does not fire.

  test("under otherwise", () => {
    // The rule above fires on a null input, leaving the rule under study unarmed.
    const { src, srcP, inv, slow, rec } = fixture.tiles;
    const pages: RuleSpec[][] = [
      [{ when: [srcP, inv] }, { when: [src, slow], do: [rec], trigger: RuleTriggerMode.Otherwise, studied: true }],
    ];
    assert.deepEqual(observe(pages, { input: [3, 0, 0, 0, null] }), {
      logs: [".", "rec=3", ".", ".", "."],
      gates: [[], ["Ftrue"], [], ["-false"], ["-nil"]],
    });
  });

  test("under then", () => {
    // The rule above fires on any input but null, arming the rule under study.
    const { src, srcP, slow, rec } = fixture.tiles;
    const pages: RuleSpec[][] = [
      [{ when: [srcP] }, { when: [src, slow], do: [rec], trigger: RuleTriggerMode.Then, studied: true }],
    ];
    assert.deepEqual(observe(pages, { input: [3, 0, 0, 0, null, 0] }), {
      logs: [".", "rec=3", ".", ".", ".", "."],
      gates: [[], ["Ftrue"], [], ["-false"], ["-nil"], []],
    });
  });
});

describe("the WHEN-result setter", () => {
  test("sets the rule's own result, which a child rule with no WHEN reads; an enclosing rule's stays", () => {
    // The parent's WHEN result is 77. The chained rule sets its own to 4, and
    // its child reads 4; then the parent's second child, with no WHEN, reads
    // the parent's 77.
    const { par, src, once, rec, child, needNum } = fixture.tiles;
    const pages: RuleSpec[][] = [
      [
        {
          when: [par],
          children: [
            { when: [src, once], do: [rec], children: [{ when: [], do: [child] }] },
            { when: [], do: [needNum] },
          ],
        },
      ],
    ];
    const run = fixture.run(pages, { input: [4] });
    assert.deepEqual(run[0].log, ["rec=4", "child=4", "needNum=77"]);
  });

  test("is core host function 109, which the Context type does not declare as a method", () => {
    assert.equal(CoreFuncId.ContextSetWhenResult, 109);
    const { services } = fixture;
    assert.ok(services.runtime.functions.getSyncById(109), "a synchronous host function");
    const context = services.runtime.types.get(ContextTypeIds.Context) as StructTypeDef;
    const methods = (context.methods?.toArray() ?? []).map((m) => m.name);
    assert.ok(methods.includes("getWhenResult"));
    assert.ok(!methods.some((m) => m.startsWith("set")), "no setter is a method of Context");
  });
});

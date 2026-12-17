/**
 * How a rule whose WHEN side ends in a trailing chain delivers its WHEN
 * result. The signal's value waits on the operand stack below the chain's
 * bit; the gate pops the bit, and the head of DO hands the value to the core
 * host function `CoreFuncId.ContextSetWhenResult`, which sets the running
 * rule's WHEN result. Pinned here: one call of the setter, with one argument,
 * at the head of DO; how an unarmed rule's gate reads; and what the setter
 * sets.
 *
 * Every rule here is built from the shaper-chain fixture
 * (`__fixtures__/shaper-chain.ts`, whose header lists its tiles).
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { RuleTriggerMode } from "@wendoo/core/brain";
import { ContextTypeIds, CoreFuncId, type FunctionBytecode, Op, type StructTypeDef } from "@wendoo/core/runtime";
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

/** A brain to build; `path` names the rule under study. */
interface Case {
  readonly name: string;
  readonly pages: readonly (readonly RuleSpec[])[];
  readonly path: string;
}

/** The rule functions of the built `pages`, keyed by rule path. */
function ruleFunctions(pages: readonly (readonly RuleSpec[])[]): Map<string, FunctionBytecode> {
  const linked = fixture.build(pages).built.program;
  assert.ok(linked, "the brain builds");
  const functions = new Map<string, FunctionBytecode>();
  linked.ruleIndex.forEach((funcId, path) => {
    functions.set(path, linked.program.functions.get(funcId));
  });
  return functions;
}

describe("where a chain's rule sets its WHEN result", () => {
  let cases: Case[];

  before(() => {
    const { src, srcP, pos, par, once, inv, slow, gate, by, strict, none, rec, child, needPoint } = fixture.tiles;
    cases = [
      { name: "a plain signal", pages: [[{ when: [src, once], do: [rec] }]], path: "0/0" },
      { name: "a presence-gated signal", pages: [[{ when: [srcP, inv, once], do: [rec] }]], path: "0/0" },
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
      },
      {
        name: "then",
        pages: [[{ when: [src] }, { when: [src, slow], do: [rec], trigger: RuleTriggerMode.Then }]],
        path: "0/1",
      },
    ];
  });

  test("one call of the setter, with one argument, heads DO", () => {
    for (const { name, pages, path } of cases) {
      const fn = ruleFunctions(pages).get(path);
      assert.ok(fn, `${name}: the rule is compiled`);
      const code = fn.code.toArray();
      const sets = code.filter((ins) => ins.op === Op.HOST_CALL && ins.a === CoreFuncId.ContextSetWhenResult);
      assert.equal(sets.length, 1, `${name}: one call of the setter`);
      assert.equal(sets[0].b, 1, `${name}: the setter takes one argument`);
      assert.equal(code[code.indexOf(sets[0]) - 1].op, Op.DO_START, `${name}: the setter heads DO`);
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

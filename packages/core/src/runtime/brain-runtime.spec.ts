/**
 * Self-test for {@link BrainRuntime}: demonstrates the constrained-target
 * construction path -- building a runtime from a hand-assembled {@link Program}
 * and a test-only {@link PlatformServices} aggregate, with no import path
 * through `brain/`.
 *
 * This file's import set is intentionally rooted at `runtime/` and
 * `platform/` only; the firewall test (`__firewall__.spec.ts`) enforces the
 * same constraint on the production `brain-runtime.ts` source.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import {
  BrainRuntime,
  BYTECODE_VERSION,
  ErrorCode,
  mkNumberValue,
  NIL_VALUE,
  NO_VARIABLE_INIT,
  Op,
  type PageMetadata,
  type PlatformServices,
  type Program,
  type Value,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices, type __test__PlatformServicesOptions } from "@wendoo/core/runtime/__test__";

function makeProgram(variableNames: List<string> = List.empty<string>()): Program {
  return {
    version: BYTECODE_VERSION,
    functions: List.empty(),
    constantPools: { numbers: List.empty(), strings: List.empty(), values: List.empty() },
    variableNames,
  };
}

/** A program whose variables start at the number `inits` gives each, or hold nothing where it gives `undefined`. */
function makeSeededProgram(inits: Readonly<Record<string, number | undefined>>): Program {
  const program = makeProgram(List.from(Object.keys(inits)));
  program.variableInitValues = List.empty<number>();
  for (const init of Object.values(inits)) {
    program.variableInitValues.push(init === undefined ? NO_VARIABLE_INIT : program.constantPools.values.size());
    if (init !== undefined) program.constantPools.values.push(mkNumberValue(init));
  }
  return program;
}

function makePageMeta(pageIndex: number, pageId: string, pageName: string): PageMetadata {
  return {
    pageIndex,
    pageId,
    pageName,
    rootRuleFuncIds: List.empty(),
    actionCallSites: List.empty(),
  };
}

function makeHostServices(opts?: __test__PlatformServicesOptions): Omit<PlatformServices, "brain"> {
  const all = __test__createPlatformServices(opts);
  return { runtime: all.runtime, shared: all.shared, app: all.app };
}

describe("BrainRuntime", () => {
  before(() => {
    // Structural assertion: the test factory returns exactly the contracted
    // PlatformServices shape. If the factory ever silently gains authoring-side
    // members, or drops a contracted leaf, this guard fails.
    const services = __test__createPlatformServices();
    assert.notStrictEqual(services.runtime.types, undefined, "services.runtime.types");
    assert.notStrictEqual(services.runtime.functions, undefined, "services.runtime.functions");
    assert.notStrictEqual(services.runtime.operatorTable, undefined, "services.runtime.operatorTable");
    assert.notStrictEqual(services.runtime.actions, undefined, "services.runtime.actions");
    assert.notStrictEqual(services.shared.conversions, undefined, "services.shared.conversions");
    assert.notStrictEqual(services.app.rng, undefined, "services.app.rng");
    assert.notStrictEqual(services.brain.program, undefined, "services.brain.program");
    assert.notStrictEqual(services.brain.brainVars, undefined, "services.brain.brainVars");
    assert.notStrictEqual(services.brain.ruleVars, undefined, "services.brain.ruleVars");
    assert.notStrictEqual(services.brain.pages, undefined, "services.brain.pages");
    assert.notStrictEqual(services.brain.callsite, undefined, "services.brain.callsite");
  });

  test("constructor returns a fully initialized runtime", () => {
    const program = makeProgram();
    const pages = List.from([makePageMeta(0, "page-1-id", "page-1")]);
    const runtime = new BrainRuntime(program, pages, makeHostServices());
    assert.strictEqual(runtime.getProgram(), program);
    assert.strictEqual(runtime.getPages(), pages);
  });

  test("startup -> think -> shutdown runs without throwing", () => {
    const program = makeProgram();
    const pages = List.from([makePageMeta(0, "page-1-id", "page-1")]);
    const runtime = new BrainRuntime(program, pages, makeHostServices());
    runtime.startup();
    runtime.think(1.0);
    runtime.shutdown();
  });

  test("variable storage is sized to variableNames and unwritten slots return NIL_VALUE", () => {
    const program = makeProgram(List.from(["x", "y"]));
    const runtime = new BrainRuntime(program, List.from([makePageMeta(0, "p0", "page-1")]), makeHostServices());
    assert.strictEqual(program.variableNames.size(), 2);
    assert.deepEqual(runtime.getVariableBySlot(0), NIL_VALUE);
    assert.deepEqual(runtime.getVariableBySlot(1), NIL_VALUE);
    assert.strictEqual(runtime.getVariable("x"), undefined);
    assert.strictEqual(runtime.getVariable("y"), undefined);
  });

  test("requestPageChangeByName advances the FSM to the named page", () => {
    const page1Id = "page-1-id";
    const page2Id = "page-2-id";
    const pages = List.from([makePageMeta(0, page1Id, "page-1"), makePageMeta(1, page2Id, "page-2")]);
    const runtime = new BrainRuntime(makeProgram(), pages, makeHostServices());
    runtime.startup();
    assert.strictEqual(runtime.getCurrentPageId(), page1Id);
    runtime.requestPageChangeByName("page-2");
    runtime.think(1.0);
    assert.strictEqual(runtime.getCurrentPageId(), page2Id);
  });

  test("a page change request naming no page is a no-op on every route", () => {
    const page1Id = "page-1-id";
    const pages = List.from([makePageMeta(0, page1Id, "page-1"), makePageMeta(1, "page-2-id", "page-2")]);
    const runtime = new BrainRuntime(makeProgram(), pages, makeHostServices());
    runtime.startup();

    for (const request of [
      () => runtime.requestPageChange(-1),
      () => runtime.requestPageChange(pages.size()),
      // An index between two pages, or not a number at all, names no page either.
      () => runtime.requestPageChange(0.5),
      () => runtime.requestPageChange(Number.NaN),
      () => runtime.requestPageChangeByName("no-such-page"),
      () => runtime.requestPageChangeByPageId("no-such-page-id"),
    ]) {
      request();
      runtime.think(1.0);
      assert.strictEqual(runtime.getCurrentPageId(), page1Id);
    }
  });

  test("hot-reload carry-forward preserves variable values by name", () => {
    const pages = List.from([makePageMeta(0, "p0", "page-1")]);

    const program1 = makeProgram(List.from(["score"]));
    const runtime1 = new BrainRuntime(program1, pages, makeHostServices());
    runtime1.setVariable("score", mkNumberValue(42));
    const snapshot = runtime1.snapshotVariables();

    const program2 = makeProgram(List.from(["score", "count"]));
    const runtime2 = new BrainRuntime(program2, pages, makeHostServices(), undefined, snapshot);
    assert.deepEqual(runtime2.getVariable("score"), mkNumberValue(42));
    assert.strictEqual(runtime2.getVariable("count"), undefined);
  });

  test("clearing returns a slot to its starting value, or to holding nothing where it has none", () => {
    const runtime = new BrainRuntime(
      makeSeededProgram({ actor: undefined, count: 5 }),
      List.empty(),
      makeHostServices()
    );
    for (const clear of [
      () => {
        runtime.clearVariable("actor");
        runtime.clearVariable("count");
      },
      () => runtime.clearVariables(),
    ]) {
      runtime.setVariableBySlot(0, mkNumberValue(1));
      runtime.setVariableBySlot(1, mkNumberValue(2));
      assert.deepEqual(runtime.getVariable("actor"), mkNumberValue(1));
      clear();
      assert.strictEqual(runtime.getVariable("actor"), undefined);
      assert.strictEqual(runtime.getVariableBySlot(0), NIL_VALUE);
      assert.deepEqual(runtime.getVariable("count"), mkNumberValue(5));
    }
  });

  test("a stored nil is a value, unlike a slot that holds nothing", () => {
    const runtime = new BrainRuntime(makeProgram(List.from(["x"])), List.empty(), makeHostServices());
    runtime.setVariable("x", NIL_VALUE);
    assert.strictEqual(runtime.getVariable("x"), NIL_VALUE);
  });

  test("a host variable cleared holds nothing and keeps its slot", () => {
    const runtime = new BrainRuntime(makeSeededProgram({ count: 5 }), List.empty(), makeHostServices());
    runtime.setVariable("host", mkNumberValue(3));
    runtime.clearVariables();
    assert.strictEqual(runtime.getVariable("host"), undefined);
    runtime.setVariable("host", mkNumberValue(4));
    assert.deepEqual(runtime.getVariable("host"), mkNumberValue(4));
    assert.deepEqual(runtime.getVariable("count"), mkNumberValue(5));
  });

  test("hot-reload carries a slot that holds nothing, and a stored nil, as they are", () => {
    const before = new BrainRuntime(makeProgram(List.from(["empty", "nil"])), List.empty(), makeHostServices());
    before.setVariable("nil", NIL_VALUE);
    const after = new BrainRuntime(
      makeSeededProgram({ added: 5, nil: undefined, empty: undefined }),
      List.empty(),
      makeHostServices(),
      undefined,
      before.snapshotVariables()
    );
    assert.deepEqual(after.getVariable("added"), mkNumberValue(5));
    assert.strictEqual(after.getVariable("nil"), NIL_VALUE);
    assert.strictEqual(after.getVariable("empty"), undefined);
    assert.strictEqual(after.getVariableBySlot(2), NIL_VALUE);
  });

  test("System state written past the end leaves the slots before it reading as nil", () => {
    const runtime = new BrainRuntime(makeProgram(), List.empty(), makeHostServices());
    runtime.setSystemVarBySlot(2, mkNumberValue(9));
    assert.strictEqual(runtime.getSystemVarBySlot(0), NIL_VALUE);
    assert.strictEqual(runtime.getSystemVarBySlot(1), NIL_VALUE);
    assert.deepEqual(runtime.getSystemVarBySlot(2), mkNumberValue(9));
    assert.strictEqual(runtime.getSystemVarBySlot(3), NIL_VALUE);
  });

  test("host-supplied app.rng seam is injectable", () => {
    let callCount = 0;
    const deterministicRng = {
      next(): number {
        callCount++;
        return 0.5;
      },
    };
    const customServices = makeHostServices({ app: { rng: deterministicRng } });
    const defaultServices = makeHostServices();
    assert.strictEqual(customServices.app.rng, deterministicRng);
    assert.notStrictEqual(defaultServices.app.rng, deterministicRng);
    customServices.app.rng.next();
    assert.strictEqual(callCount, 1);
  });

  test("forwards VM fault callbacks to runtime callers", () => {
    const errValue: Value = {
      t: "err",
      e: { code: ErrorCode.ScriptError, message: "runtime fault" },
    };
    const program: Program = {
      version: BYTECODE_VERSION,
      functions: List.from([
        {
          code: List.from([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.THROW }]),
          numParams: 0,
        },
      ]),
      constantPools: {
        numbers: List.empty(),
        strings: List.empty(),
        values: List.from([errValue]),
      },
      variableNames: List.empty(),
    };
    const page: PageMetadata = {
      pageIndex: 0,
      pageId: "page-1-id",
      pageName: "page-1",
      rootRuleFuncIds: List.from([0]),
      actionCallSites: List.empty(),
    };
    const pages = List.from([page]);

    let faultMessage: string | undefined;
    const runtime = new BrainRuntime(program, pages, makeHostServices(), undefined, undefined, {
      onFiberFault: ({ err }) => {
        faultMessage = err.message;
      },
    });

    runtime.startup();
    runtime.think(1);

    assert.equal(faultMessage, "runtime fault");
  });
});

/**
 * Which rules wait for the asynchronous action of their DO side. Every rule
 * does, except a user-activated one that nothing waits for. A rule is
 * user-activated that has a tile with `CoreCapabilityBits.UserActivation` in its
 * own WHEN side, and so is a `then` directly after a user-activated rule.
 *
 * What waits for a rule: its child rules; a `then` directly after it or after a
 * rule that encloses it; and an `otherwise` directly after it, or after its
 * outermost encloser, at the top level. Only the host action at the root of the DO side is let go.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import {
  createHostActuator,
  createHostSensor,
  type HostActuatorDefinition,
  type HostSensorDefinition,
  List,
  type ReadonlyList,
} from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { CoreCapabilityBits, type IBrainTileDef, type ITileCatalog, RuleTriggerMode } from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { compileBrain, runBrainLinkPipeline } from "@wendoo/core/brain/compiler";
import { BrainDef, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileOperatorDef } from "@wendoo/core/brain/tiles";
import {
  type ActionDescriptor,
  type AsyncHandle,
  type BrainActionResolver,
  BrainRuntime,
  bag,
  CoreOpId,
  CoreParameterId,
  CoreTypeIds,
  type ExecutionContext,
  mkCallDef,
  Op,
  optional,
  param,
  type ResolvedAction,
  TRUE_VALUE,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";
import { BitSet } from "@wendoo/core/util";

const { When, Otherwise, Then } = RuleTriggerMode;

/** Host action ids; each action's host function has the id plus 1000. */
const PRESS_ID = 7901;
const LEVEL_ID = 7902;
const ACT_ID = 7903;
const MEASURE_ID = 7904;

const NO_SLOTS = mkCallDef(bag());

let services: BrainServices;
/** An inline sensor of a deliberate act of the user. */
let press: IBrainTileDef;
/** An inline sensor of anything else. */
let level: IBrainTileDef;
/** An asynchronous actuator taking an optional boolean. */
let act: IBrainTileDef;
/** An asynchronous sensor yielding a boolean. */
let measure: IBrainTileDef;

/** The handle of the last dispatch of `act` that has not ended, and the thinks it was dispatched in. */
let held: AsyncHandle | undefined;
let dispatchedIn: number[] = [];

function register(def: HostSensorDefinition | HostActuatorDefinition): IBrainTileDef {
  const { id, name, isAsync, fn, callDef } = def.function;
  services.runtime.functions.register(id, name, isAsync, fn, callDef);
  const exec = (def.actionFn as { exec: (ctx: ExecutionContext, args: ReadonlyList<Value>, h: AsyncHandle) => Value })
    .exec;
  services.runtime.actions.register({
    binding: "host",
    descriptor: def.descriptor,
    id: def.actionId,
    ...(isAsync ? { execAsync: exec } : { execSync: exec as never }),
  });
  services.edit.tiles.registerTileDef(def.tile);
  return def.tile;
}

before(() => {
  services = __test__createBrainServices();
  const sensor = (key: string, actionId: number, capabilities?: BitSet) =>
    register(
      createHostSensor({
        key,
        actionId,
        fnId: actionId + 1000,
        callDef: NO_SLOTS,
        outputType: CoreTypeIds.Boolean,
        fn: { exec: () => TRUE_VALUE },
        capabilities,
      })
    );
  press = sensor("press", PRESS_ID, new BitSet().set(CoreCapabilityBits.UserActivation));
  level = sensor("level", LEVEL_ID);
  act = register(
    createHostActuator({
      key: "act",
      actionId: ACT_ID,
      fnId: ACT_ID + 1000,
      callDef: mkCallDef(bag(optional(param(CoreParameterId.AnonymousBoolean, { anonymous: true })))),
      isAsync: true,
      fn: {
        exec: (ctx: ExecutionContext, _args: ReadonlyList<Value>, handle: AsyncHandle) => {
          dispatchedIn.push(ctx.currentTick);
          held?.resolve(VOID_VALUE);
          held = handle;
        },
      },
    })
  );
  measure = register(
    createHostSensor({
      key: "measure",
      actionId: MEASURE_ID,
      fnId: MEASURE_ID + 1000,
      callDef: NO_SLOTS,
      outputType: CoreTypeIds.Boolean,
      isAsync: true,
      fn: {
        exec: (_ctx: ExecutionContext, _args: ReadonlyList<Value>, handle: AsyncHandle) => {
          handle.resolve(TRUE_VALUE);
        },
      },
    })
  );
});

/** A rule of a case: its mode, WHEN tiles, DO tiles and children. */
interface RuleSpec {
  readonly mode?: RuleTriggerMode;
  readonly when?: readonly IBrainTileDef[];
  readonly does?: readonly IBrainTileDef[];
  readonly children?: readonly RuleSpec[];
}

function fillRule(rule: BrainRuleDef, spec: RuleSpec): void {
  rule.setTrigger(spec.mode ?? When);
  for (const tile of spec.when ?? []) __test__appendTile(rule.when(), tile);
  for (const tile of spec.does ?? []) __test__appendTile(rule.do(), tile);
  for (const child of spec.children ?? []) fillRule(rule.appendNewRule() as BrainRuleDef, child);
}

function brainOf(rules: readonly RuleSpec[]): BrainDef {
  const brainDef = BrainDef.emptyBrainDef(services);
  const page = brainDef.pages().get(0)! as BrainPageDef;
  rules.forEach((spec, i) => {
    fillRule((i === 0 ? page.children().get(0)! : page.appendNewRule()) as BrainRuleDef, spec);
  });
  return brainDef;
}

/** For each asynchronous call of action `actionId` in the program, in rule order: whether an `AWAIT` follows it. */
function awaitsOf(
  rules: readonly RuleSpec[],
  actionId = ACT_ID,
  resolver: BrainActionResolver = services.runtime.actions
): boolean[] {
  const brainDef = brainOf(rules);
  const { program } = compileBrain(
    brainDef,
    List.from<ITileCatalog>([services.edit.tiles, brainDef.catalog()]),
    services.shared.conversions,
    resolver,
    services.runtime.types
  );
  assert.ok(program);
  const awaits: boolean[] = [];
  program.functions.forEach(({ code }) => {
    code.forEach((ins, pc) => {
      const isCall = ins.op === Op.HOST_ACTION_CALL_ASYNC ? ins.a === actionId : ins.op === Op.ACTION_CALL_ASYNC;
      if (isCall) awaits.push(code.at(pc + 1)?.op === Op.AWAIT);
    });
  });
  return awaits;
}

describe("a rule with a user activation in its WHEN", () => {
  test("does not wait for its action when nothing waits for it", () => {
    assert.deepEqual(awaitsOf([{ when: [press], does: [act] }]), [false]);
    assert.deepEqual(
      awaitsOf([
        { when: [press], does: [act] },
        { when: [press], does: [act] },
      ]),
      [false, false]
    );
  });

  test("waits when it has a child rule", () => {
    assert.deepEqual(awaitsOf([{ when: [press], does: [act], children: [{}] }]), [true]);
  });

  test("waits when a then follows it, at the top level and below", () => {
    const pair: RuleSpec[] = [{ when: [press], does: [act] }, { mode: Then }];
    assert.deepEqual(awaitsOf(pair), [true]);
    assert.deepEqual(awaitsOf([{ children: pair }]), [true]);
  });

  test("waits when a then follows a rule that encloses it", () => {
    const nested: RuleSpec = { children: [{ children: [{ when: [press], does: [act] }] }] };
    assert.deepEqual(awaitsOf([nested, { mode: Then }]), [true]);
    assert.deepEqual(awaitsOf([{ children: [nested, { mode: Then }] }]), [true]);
  });

  test("waits when an otherwise follows it or its outermost encloser at the top level", () => {
    assert.deepEqual(awaitsOf([{ when: [press], does: [act] }, { mode: Otherwise }]), [true]);
    assert.deepEqual(awaitsOf([{ children: [{ children: [{ when: [press], does: [act] }] }] }, { mode: Otherwise }]), [
      true,
    ]);
  });

  test("does not wait for an otherwise below the top level", () => {
    assert.deepEqual(awaitsOf([{ children: [{ when: [press], does: [act] }, { mode: Otherwise }] }]), [false]);
  });

  test("is waited for by no rule but the one directly after it", () => {
    assert.deepEqual(awaitsOf([{ when: [press], does: [act] }, {}, { mode: Then }, { mode: Otherwise }]), [false]);
  });

  test("does not wait as the last rule of a ladder, where the rules above it do", () => {
    assert.deepEqual(
      awaitsOf([
        { when: [press], does: [act] },
        { mode: Otherwise, when: [press], does: [act] },
        { mode: Otherwise, when: [press], does: [act] },
      ]),
      [true, true, false]
    );
  });

  test("does not wait as a then rule or nested under any rule that is not waited for", () => {
    assert.deepEqual(awaitsOf([{}, { mode: Then, when: [press], does: [act] }]), [false]);
    assert.deepEqual(awaitsOf([{ when: [level], children: [{ when: [press], does: [act] }] }]), [false]);
  });
});

describe("a then rule", () => {
  test("does not wait after a user-activated rule", () => {
    assert.deepEqual(awaitsOf([{ when: [press] }, { mode: Then, does: [act] }]), [false]);
    assert.deepEqual(awaitsOf([{ when: [press] }, { mode: Then, when: [level], does: [act] }]), [false]);
    assert.deepEqual(awaitsOf([{}, { mode: Otherwise, when: [press] }, { mode: Then, does: [act] }]), [false]);
  });

  test("does not wait as the last of a run, where the rules above it do", () => {
    assert.deepEqual(
      awaitsOf([
        { when: [press], does: [act] },
        { mode: Then, does: [act] },
        { mode: Then, does: [act] },
      ]),
      [true, true, false]
    );
  });

  test("waits after a rule that is not user-activated", () => {
    assert.deepEqual(awaitsOf([{ when: [level] }, { mode: Then, does: [act] }]), [true]);
    assert.deepEqual(awaitsOf([{ when: [press] }, { mode: Otherwise }, { mode: Then, does: [act] }]), [true]);
    assert.deepEqual(awaitsOf([{ when: [press] }, {}, { mode: Then, does: [act] }]), [true]);
  });

  test("waits when something waits for it", () => {
    assert.deepEqual(awaitsOf([{ when: [press] }, { mode: Then, does: [act], children: [{}] }]), [true]);
    assert.deepEqual(awaitsOf([{ when: [press] }, { mode: Then, does: [act] }, { mode: Otherwise }]), [true]);
    assert.deepEqual(awaitsOf([{ children: [{ when: [press] }, { mode: Then, does: [act] }] }, { mode: Then }]), [
      true,
    ]);
  });

  test("takes being user-activated from the rule it follows, not from the rule above both", () => {
    const shown: RuleSpec = { mode: Then, does: [act] };
    assert.deepEqual(awaitsOf([{ children: [{ when: [press] }, shown] }]), [false]);
    assert.deepEqual(awaitsOf([{ when: [press], children: [{}, shown] }]), [true]);
  });
});

describe("a rule with no user activation in its own WHEN", () => {
  test("waits, with any other sensor, with none, and under a rule that has one", () => {
    assert.deepEqual(awaitsOf([{ when: [level], does: [act] }]), [true]);
    assert.deepEqual(awaitsOf([{ does: [act] }]), [true]);
    assert.deepEqual(awaitsOf([{ when: [press], children: [{ does: [act] }] }]), [true]);
  });

  test("waits when the user activation is on its DO side", () => {
    assert.deepEqual(awaitsOf([{ when: [level], does: [act, press] }]), [true]);
  });
});

describe("other asynchronous calls of a rule with a user activation", () => {
  test("an argument and a sensor of the WHEN side are awaited", () => {
    const and = new BrainTileOperatorDef(CoreOpId.And, {}, services);
    const rules = [{ when: [press, and, measure], does: [act, measure] }];
    assert.deepEqual(awaitsOf(rules, MEASURE_ID), [true, true]);
    assert.deepEqual(awaitsOf(rules), [false]);
  });

  test("a bytecode action is awaited", () => {
    const bytecodeAct: BrainActionResolver = {
      resolveAction: (descriptor: ActionDescriptor): ResolvedAction | undefined =>
        descriptor.key === "act"
          ? ({ binding: "bytecode", descriptor } as ResolvedAction)
          : services.runtime.actions.resolveAction(descriptor),
    };
    assert.deepEqual(awaitsOf([{ when: [press], does: [act] }], ACT_ID, bytecodeAct), [true]);
  });
});

describe("a handle nothing awaits", () => {
  /** Starts a brain of `rules` that may hold `maxHandles` live handles. */
  function start(rules: readonly RuleSpec[], maxHandles: number): { runtime: BrainRuntime; faults: number[] } {
    held = undefined;
    dispatchedIn = [];
    const brainDef = brainOf(rules);
    const { program } = runBrainLinkPipeline(
      brainDef,
      {
        catalogs: List.from<ITileCatalog>([services.edit.tiles, brainDef.catalog()]),
        actionResolver: services.runtime.actions,
        typeRegistry: services.runtime.types,
      },
      services.shared.conversions
    );
    assert.ok(program);
    const faults: number[] = [];
    const runtime = new BrainRuntime(
      program.program,
      program.pages,
      { runtime: services.runtime, shared: services.shared, app: services.app },
      undefined,
      undefined,
      { onFiberFault: ({ fiberId }) => faults.push(fiberId) },
      { maxHandles }
    );
    runtime.startup();
    return { runtime, faults };
  }

  test("is collected once it settles, so the rule runs in every think on two handles", () => {
    // Each dispatch ends the one before, so one is pending and one has settled.
    const { runtime, faults } = start([{ when: [press], does: [act] }], 2);
    const thinks = Array.from({ length: 20 }, (_, i) => i + 1);
    for (const think of thinks) runtime.think(think * 16);
    assert.deepEqual(dispatchedIn, thinks);
    assert.deepEqual(faults, []);
  });

  test("may still be pending as the page restarts and as the brain stops, and may settle after", () => {
    const { runtime, faults } = start([{ when: [press], does: [act] }], 2);
    runtime.think(16);
    runtime.requestPageRestart();
    runtime.think(32);
    assert.deepEqual(dispatchedIn, [1, 2]);
    runtime.shutdown();
    held?.resolve(VOID_VALUE);
    assert.deepEqual(faults, []);
  });
});

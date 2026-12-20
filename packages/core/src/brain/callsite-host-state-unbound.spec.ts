/**
 * Host code reaching call-site host state with an undefined call-site id. The
 * rule fibers of a page share one execution context, so a context a host body
 * keeps past its call holds the bindings the fiber that ran last left. In the
 * brains of the first two tests every rule fiber runs to completion and no host
 * body raises, so after a think the kept context has no call site bound. The
 * call-site store refuses an access with no call site: `getCallSiteState`,
 * `setCallSiteState` and `clearCallSiteState` raise, and read or change no call
 * site's state. A raise made during a host function call or a host action call
 * faults the calling fiber with `ScriptError`, as any raise from a host body
 * does.
 *
 * Each brain here is one page whose rules assign a synthetic host sensor's
 * number to a variable: `DO [v = sensor]`.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { Brain, type BrainServices, mkVariableTileId } from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileOperatorDef, BrainTileSensorDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  type ActionDescriptor,
  CoreTypeIds,
  clearCallSiteState,
  ErrorCode,
  type ExecutionContext,
  extractNumberValue,
  getCallSiteState,
  mkCallDef,
  mkNumberValue,
  setCallSiteState,
  type Value,
} from "@wendoo/core/runtime";

let services: BrainServices;
let opAssign: BrainTileOperatorDef;
let nextActionId = 3101;

before(() => {
  services = __test__createBrainServices();
  opAssign = new BrainTileOperatorDef("assign", {}, services);
});

/** Registers a synchronous host sensor producing a number and returns its tile. */
function mkSensor(key: string, exec: (ctx: ExecutionContext) => Value): BrainTileSensorDef {
  const descriptor: ActionDescriptor = {
    key,
    kind: "sensor",
    callDef: mkCallDef({ type: "bag", items: [] }),
    isAsync: false,
    outputType: CoreTypeIds.Number,
  };
  services.runtime.actions.register({ binding: "host", id: nextActionId++, descriptor, execSync: exec });
  return new BrainTileSensorDef(descriptor.key, descriptor);
}

/** Builds a one-page brain with one rule `DO [<var> = <sensor>]` per entry, in order. */
function mkBrainDef(rules: { varName: string; sensor: BrainTileSensorDef }[]): {
  brainDef: BrainDef;
  varNames: string[];
} {
  const brainDef = new BrainDef(services);
  const appended = brainDef.appendNewPage();
  assert.ok(appended.success);
  const page = appended.value!.page;
  const varNames: string[] = [];
  rules.forEach(({ varName, sensor }, i) => {
    const rule = i === 0 ? page.children().get(0)! : page.appendNewRule()!;
    const uniqueId = `unbound-${varName}`;
    const v = new BrainTileVariableDef(mkVariableTileId(uniqueId), varName, CoreTypeIds.Number, uniqueId);
    __test__appendTile(rule.do(), v as never);
    __test__appendTile(rule.do(), opAssign as never);
    __test__appendTile(rule.do(), sensor as never);
    varNames.push(v.varName);
  });
  return { brainDef, varNames };
}

/**
 * Builds and starts a brain of one rule whose sensor counts its own thinks in
 * call-site state and keeps the context it was called with.
 */
function startCountingBrain(key: string) {
  let kept: ExecutionContext | undefined;
  const sensor = mkSensor(key, (ctx) => {
    kept = ctx;
    const count = (getCallSiteState<number>(ctx) ?? 0) + 1;
    setCallSiteState(ctx, count);
    return mkNumberValue(count);
  });
  const { brainDef, varNames } = mkBrainDef([{ varName: `${key}-v`, sensor }]);
  const brain = brainDef.compile();
  brain.initialize();
  brain.startup();
  return {
    brain,
    varName: varNames[0]!,
    keptContext: (): ExecutionContext => {
      assert.ok(kept, "the sensor ran and kept its context");
      return kept;
    },
  };
}

describe("call-site host state with no call site bound", () => {
  test("a context kept past its call raises on each helper after think returns", () => {
    const { brain, varName, keptContext } = startCountingBrain("unbound-kept");
    brain.think(16);
    assert.equal(extractNumberValue(brain.getVariable(varName)), 1);

    const ctx = keptContext();
    assert.equal(ctx.currentCallSiteId, undefined, "no call site is bound between thinks");
    assert.throws(() => getCallSiteState(ctx), "a read with no call site raises");
    assert.throws(() => setCallSiteState(ctx, 99), "a write with no call site raises");
    assert.throws(() => clearCallSiteState(ctx), "a clear with no call site raises");
  });

  // The sensor counts 1 on the first think. Had the late write of 99 landed in
  // its cell the next count would be 100; had the late clear landed there it
  // would be 1. The next think counting 2 shows neither touched the sensor's
  // cell; the two `throws` hold the refusal.
  test("a refused late write and clear leave the sensor's own state as it was", () => {
    const { brain, varName, keptContext } = startCountingBrain("unbound-own");
    brain.think(16);
    assert.equal(extractNumberValue(brain.getVariable(varName)), 1);

    const ctx = keptContext();
    assert.throws(() => setCallSiteState(ctx, 99), "a write with no call site raises");
    assert.throws(() => clearCallSiteState(ctx), "a clear with no call site raises");

    brain.think(32);
    assert.equal(extractNumberValue(brain.getVariable(varName)), 2, "the next think reads what the sensor left");
  });

  // The raise happens inside the host body, which the VM runs inside the
  // HOST_ACTION_CALL dispatch: the calling fiber faults before the call returns,
  // so its assignment never runs. The fault ends that rule's fiber, not the
  // page: the other rule's fiber runs on, and the faulting rule respawns and
  // faults again on every think.
  test("a host body reaching host state with an undefined id faults its fiber with ScriptError", () => {
    const faulting = mkSensor("unbound-direct", (ctx) => {
      ctx.services.brain.callsite.getHostState(undefined);
      return mkNumberValue(7);
    });
    let heartbeats = 0;
    const heartbeat = mkSensor("unbound-heartbeat", () => {
      heartbeats += 1;
      return mkNumberValue(heartbeats);
    });
    const { brainDef, varNames } = mkBrainDef([
      { varName: "unbound-direct-v", sensor: faulting },
      { varName: "unbound-heartbeat-v", sensor: heartbeat },
    ]);
    const faultCodes: ErrorCode[] = [];
    const brain = new Brain(brainDef, services);
    brain.initialize(undefined, {
      onFiberFault: ({ err }) => {
        faultCodes.push(err.code);
      },
    });
    brain.startup();
    brain.think(16);
    brain.think(32);

    assert.deepEqual(faultCodes, [ErrorCode.ScriptError, ErrorCode.ScriptError]);
    assert.equal(extractNumberValue(brain.getVariable(varNames[0]!)), 0, "the faulted rule assigned nothing");
    assert.equal(extractNumberValue(brain.getVariable(varNames[1]!)), 2, "the other rule ran on both thinks");
  });
});

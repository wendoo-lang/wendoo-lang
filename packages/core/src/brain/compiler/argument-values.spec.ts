/**
 * The argument values a host sensor receives when operators follow them: an
 * arithmetic expression after the sensor's tile or after a parameter word
 * reaches the sensor as one value, and under a prefix operator a comparison
 * after the value compares the sensor's result, leaving the value as placed.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  coreModule,
  createHostActuator,
  createHostSensor,
  createWendooEnvironment,
  type ReadonlyList,
  type WendooModule,
} from "@wendoo/core";
import { type IBrainTileDef, mkOperatorTileId } from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef, BrainTileParameterDef } from "@wendoo/core/brain/tiles";
import {
  bag,
  CoreOpId,
  CoreParameterId,
  CoreTypeIds,
  FALSE_VALUE,
  getSlotId,
  mkCallDef,
  mkNumberValue,
  mkParameterTileId,
  NIL_VALUE,
  optional,
  param,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  TRUE_VALUE,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";

const kProbeKey = "argvalspec.probe";
const kMarkKey = "argvalspec.mark";
const kSpeedParameterId = "argvalspec-speed";

/** One tile of the WHEN side: the sensor, its `speed` word, an operator by id, or a literal. */
type WhenTile = "probe" | "speed" | { op: string } | number | boolean;

/** What one think of a rule calling the probe sensor on its WHEN side observed. */
interface ProbeOutcome {
  /** The bare value the sensor received in each call. */
  readonly bareValues: Value[];
  /** The value of `speed` the sensor received in each call. */
  readonly speedValues: Value[];
  /** How many times the rule's DO side ran. */
  readonly doRuns: number;
  /** The code of every diagnostic the build reported. */
  readonly diagnosticCodes: number[];
}

/**
 * Builds and runs one think of a brain whose rule holds `when` on its WHEN
 * side and an argument-less actuator on its DO side. The probe sensor takes an
 * optional bare Number and an optional Number `speed`, and returns `result`.
 */
function runProbe(when: WhenTile[], result: Value): ProbeOutcome {
  const speedTile = new BrainTileParameterDef(kSpeedParameterId, CoreTypeIds.Number);
  const callDef = mkCallDef(
    bag(optional(param(CoreParameterId.AnonymousNumber, { anonymous: true })), optional(param(kSpeedParameterId)))
  );
  const bareSlot = getSlotId(callDef, mkParameterTileId(CoreParameterId.AnonymousNumber));
  const speedSlot = getSlotId(callDef, mkParameterTileId(kSpeedParameterId));
  const bareValues: Value[] = [];
  const speedValues: Value[] = [];
  let doRuns = 0;
  const probe = createHostSensor({
    key: kProbeKey,
    actionId: TARGET_ACTION_ID_BASE,
    fnId: TARGET_FUNC_ID_BASE,
    callDef,
    outputType: CoreTypeIds.Boolean,
    fn: {
      exec: (_ctx: unknown, buffer: ReadonlyList<Value>): Value => {
        bareValues.push(buffer.get(bareSlot));
        speedValues.push(buffer.get(speedSlot));
        return result;
      },
    },
  });
  const mark = createHostActuator({
    key: kMarkKey,
    actionId: TARGET_ACTION_ID_BASE + 1,
    fnId: TARGET_FUNC_ID_BASE + 1,
    callDef: mkCallDef(bag()),
    fn: {
      exec: (): Value => {
        doRuns++;
        return VOID_VALUE;
      },
    },
  });
  const module: WendooModule = {
    id: "argument-values-spec-host",
    install(api): void {
      api.registerHostSensor(probe);
      api.registerHostActuator(mark);
      api.registerTile(speedTile);
    },
  };

  const environment = createWendooEnvironment({ modules: [coreModule(), module] });
  const services = environment.brainServices;
  const brainDef = BrainDef.emptyBrainDef(services, "Argument Values Brain");
  const page = brainDef.pages().get(0) as BrainPageDef;
  const rule = page.children().get(0) as BrainRuleDef;
  for (const tile of when) {
    let tileDef: IBrainTileDef;
    if (tile === "probe") tileDef = probe.tile;
    else if (tile === "speed") tileDef = speedTile;
    else if (typeof tile === "number") tileDef = new BrainTileLiteralDef(CoreTypeIds.Number, tile, {}, services);
    else if (typeof tile === "boolean") tileDef = new BrainTileLiteralDef(CoreTypeIds.Boolean, tile, {}, services);
    else tileDef = services.edit.tiles.get(mkOperatorTileId(tile.op))!;
    __test__appendTile(rule.when(), tileDef);
  }
  __test__appendTile(rule.do(), mark.tile);

  const build = environment.linkBrain(brainDef);
  const brain = environment.createBrain(brainDef);
  brain.startup();
  brain.think(16);

  return {
    bareValues,
    speedValues,
    doRuns,
    diagnosticCodes: build.diagnostics.toArray().map((diag) => diag.code as number),
  };
}

describe("a host sensor's argument values", () => {
  test("an arithmetic expression after the sensor's tile arrives as one bare value", () => {
    const outcome = runProbe(["probe", 3, { op: CoreOpId.Multiply }, 2, { op: CoreOpId.Add }, 1], TRUE_VALUE);
    assert.deepEqual(outcome.diagnosticCodes, []);
    assert.deepEqual(outcome.bareValues, [mkNumberValue(7)]);
    assert.deepEqual(outcome.speedValues, [NIL_VALUE]);
    assert.equal(outcome.doRuns, 1);
  });

  test("an arithmetic expression after a parameter word arrives as that parameter's one value", () => {
    const outcome = runProbe(["probe", "speed", 9, { op: CoreOpId.Subtract }, 4], TRUE_VALUE);
    assert.deepEqual(outcome.diagnosticCodes, []);
    assert.deepEqual(outcome.speedValues, [mkNumberValue(5)]);
    assert.deepEqual(outcome.bareValues, [NIL_VALUE]);
  });

  for (const sensed of [false, true]) {
    test(`under a prefix operator a comparison after the value compares the sensor's ${sensed} result`, () => {
      const outcome = runProbe(
        [{ op: CoreOpId.Not }, "probe", 7, { op: CoreOpId.EqualTo }, true],
        sensed ? TRUE_VALUE : FALSE_VALUE
      );
      assert.deepEqual(outcome.diagnosticCodes, []);
      assert.deepEqual(outcome.bareValues, [mkNumberValue(7)], "the sensor receives the value as placed");
      assert.equal(outcome.doRuns, sensed ? 0 : 1, "the rule runs when NOT of the result equals true");
    });
  }
});

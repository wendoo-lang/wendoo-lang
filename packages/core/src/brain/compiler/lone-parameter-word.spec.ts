/**
 * The three states a host action sees for one of its parameters -- the word
 * not placed, the word alone, and the word with a value -- for a host sensor
 * and a host actuator, read from the argument buffer the action receives and
 * from the dispatch event reporting the call. A parameter declaring
 * `optionalValue` is read through its value slot and its presence slot; a
 * parameter not declaring it has its value slot alone, and a repeated
 * parameter gathers only the values its words carry. Each presence slot is set
 * by its own word alone, and a declared `default` is never applied.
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
import type { IBrainTileDef } from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import { type BrainBuildDiagnostic, ParseDiagCode } from "@wendoo/core/brain/compiler";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef, BrainTileModifierDef, BrainTileParameterDef } from "@wendoo/core/brain/tiles";
import {
  type BrainActionCallDef,
  type BrainActionCallSpec,
  bag,
  CoreParameterId,
  CoreTypeIds,
  getPresenceSlotId,
  getSlotId,
  type ListValue,
  mkCallDef,
  mkNumberValue,
  mkParameterTileId,
  mod,
  NIL_VALUE,
  optional,
  param,
  repeated,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  TRUE_VALUE,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";

const kProbeKey = "lonespec.probe";
const kMarkKey = "lonespec.mark";
const kSpeedParameterId = "lonespec-speed";
const kSpeedTileId = mkParameterTileId(kSpeedParameterId);
const kPaceParameterId = "lonespec-pace";
const kPaceTileId = mkParameterTileId(kPaceParameterId);
const kFastModifierId = "lonespec-fast";

/** Kind of the host action under test. */
type ProbeKind = "actuator" | "sensor";

/** One argument tile the rule places after the action: the `speed` or `pace` word, or a number literal. */
type ProbeArg = "speed" | "pace" | number;

/** The arguments leaving `speed` not placed. */
const kNotPlaced: ProbeArg[] = [];
/** The arguments placing `speed` alone. */
const kAlone: ProbeArg[] = ["speed"];
/** The arguments placing `speed` with a value. */
const kWithValue: ProbeArg[] = ["speed", 5];

/** What a build-and-run of a rule calling the action under test observed. */
interface ProbeOutcome {
  /** The action's call definition. */
  readonly callDef: BrainActionCallDef;
  /** The argument buffer of each call, as the action's implementation received it. */
  readonly received: Value[][];
  /** The argument buffer of each call, as the dispatch event reported it. */
  readonly reported: Value[][];
  /** Every diagnostic the build reported. */
  readonly diagnostics: BrainBuildDiagnostic[];
}

/**
 * Builds and runs one think of a brain whose rule calls a host action of
 * `kind` taking the bag items `argSpecs`, specs over the parameters `speed`
 * and `pace`, and the modifier `fast`, with `args` placed after the action. An
 * actuator stands on the DO side; a sensor stands on the WHEN side, gating an
 * argument-less actuator.
 */
function runProbe(kind: ProbeKind, argSpecs: BrainActionCallSpec[], args: ProbeArg[]): ProbeOutcome {
  const speedTile = new BrainTileParameterDef(kSpeedParameterId, CoreTypeIds.Number);
  const paceTile = new BrainTileParameterDef(kPaceParameterId, CoreTypeIds.Number);
  const fastTile = new BrainTileModifierDef(kFastModifierId);
  const callDef = mkCallDef(bag(...argSpecs, optional(mod(kFastModifierId))));
  const received: Value[][] = [];
  const exec = (_ctx: unknown, buffer: ReadonlyList<Value>): Value => {
    received.push(buffer.toArray());
    return kind === "sensor" ? TRUE_VALUE : VOID_VALUE;
  };
  const probeIds = { key: kProbeKey, actionId: TARGET_ACTION_ID_BASE, fnId: TARGET_FUNC_ID_BASE, callDef };
  const actuator = kind === "actuator" ? createHostActuator({ ...probeIds, fn: { exec } }) : undefined;
  const sensor =
    kind === "sensor" ? createHostSensor({ ...probeIds, outputType: CoreTypeIds.Boolean, fn: { exec } }) : undefined;
  const mark = createHostActuator({
    key: kMarkKey,
    actionId: TARGET_ACTION_ID_BASE + 1,
    fnId: TARGET_FUNC_ID_BASE + 1,
    callDef: mkCallDef(bag()),
    fn: { exec: (): Value => VOID_VALUE },
  });
  const module: WendooModule = {
    id: "lone-parameter-word-spec-host",
    install(api): void {
      if (actuator) api.registerHostActuator(actuator);
      if (sensor) api.registerHostSensor(sensor);
      api.registerHostActuator(mark);
      api.registerTile(speedTile);
      api.registerTile(paceTile);
      api.registerTile(fastTile);
    },
  };

  const environment = createWendooEnvironment({ modules: [coreModule(), module] });
  const brainDef = BrainDef.emptyBrainDef(environment.brainServices, "Lone Parameter Word Brain");
  const page = brainDef.pages().get(0) as BrainPageDef;
  const rule = page.children().get(0) as BrainRuleDef;
  const callTiles: IBrainTileDef[] = [(actuator ?? sensor)!.tile];
  for (const arg of args) {
    if (arg === "speed") callTiles.push(speedTile);
    else if (arg === "pace") callTiles.push(paceTile);
    else callTiles.push(new BrainTileLiteralDef(CoreTypeIds.Number, arg, {}, environment.brainServices));
  }
  const side = kind === "actuator" ? rule.do() : rule.when();
  for (const tile of callTiles) __test__appendTile(side, tile);
  if (kind === "sensor") __test__appendTile(rule.do(), mark.tile);

  const build = environment.linkBrain(brainDef);
  const reported: Value[][] = [];
  const brain = environment.createBrain(brainDef, {
    vmEvents: {
      onHostActionDispatch: (payload) => {
        if (payload.descriptor.key === kProbeKey) reported.push(payload.args.toArray());
      },
    },
  });
  brain.startup();
  brain.think(16);

  return { callDef, received, reported, diagnostics: build.diagnostics.toArray() };
}

/** Asserts `outcome` holds one call, reported by the dispatch event exactly as the action received it, and returns its buffer. */
function onlyCall(outcome: ProbeOutcome): Value[] {
  assert.equal(outcome.received.length, 1, "the action is called once");
  assert.deepEqual(outcome.reported, outcome.received, "the dispatch event reports the buffer the action received");
  return outcome.received[0]!;
}

/** Codes of the diagnostics `outcome` reports. */
function diagCodes(outcome: ProbeOutcome): number[] {
  return outcome.diagnostics.map((diag) => diag.code);
}

for (const kind of ["sensor", "actuator"] as const) {
  describe(`a host ${kind} whose parameter declares optionalValue`, () => {
    test("receives a nil presence and a nil value when the word is not placed", () => {
      const outcome = runProbe(kind, [optional(param(kSpeedParameterId, { optionalValue: true }))], kNotPlaced);
      const args = onlyCall(outcome);
      assert.equal(args.length, 3, "the buffer holds the two declared slots and one presence slot");
      assert.deepEqual(args[getPresenceSlotId(outcome.callDef, kSpeedTileId)], NIL_VALUE);
      assert.deepEqual(args[getSlotId(outcome.callDef, kSpeedTileId)], NIL_VALUE);
      assert.deepEqual(diagCodes(outcome), []);
    });

    test("receives a true presence and a nil value when the word stands alone, which reports nothing", () => {
      const outcome = runProbe(kind, [optional(param(kSpeedParameterId, { optionalValue: true }))], kAlone);
      const args = onlyCall(outcome);
      assert.equal(args.length, 3);
      assert.deepEqual(args[getPresenceSlotId(outcome.callDef, kSpeedTileId)], TRUE_VALUE);
      assert.deepEqual(args[getSlotId(outcome.callDef, kSpeedTileId)], NIL_VALUE);
      assert.deepEqual(diagCodes(outcome), []);
    });

    test("receives a true presence and the placed value when the word has a value", () => {
      const outcome = runProbe(kind, [optional(param(kSpeedParameterId, { optionalValue: true }))], kWithValue);
      const args = onlyCall(outcome);
      assert.equal(args.length, 3);
      assert.deepEqual(args[getPresenceSlotId(outcome.callDef, kSpeedTileId)], TRUE_VALUE);
      assert.deepEqual(args[getSlotId(outcome.callDef, kSpeedTileId)], mkNumberValue(5));
      assert.deepEqual(diagCodes(outcome), []);
    });
  });

  describe(`a host ${kind} whose parameter does not declare optionalValue`, () => {
    test("has no presence slot, so its buffer is its declared slots alone", () => {
      const outcome = runProbe(kind, [optional(param(kSpeedParameterId))], kNotPlaced);
      assert.throws(() => getPresenceSlotId(outcome.callDef, kSpeedTileId));
      assert.equal(outcome.callDef.argSlots.size(), 2);
      const args = onlyCall(outcome);
      assert.deepEqual(args, [NIL_VALUE, NIL_VALUE]);
    });

    test("receives a nil value when the word stands alone, which reports the missing value and still runs", () => {
      const outcome = runProbe(kind, [optional(param(kSpeedParameterId))], kAlone);
      const args = onlyCall(outcome);
      assert.equal(args.length, 2);
      assert.deepEqual(args[getSlotId(outcome.callDef, kSpeedTileId)], NIL_VALUE);
      assert.deepEqual(diagCodes(outcome), [ParseDiagCode.ExpectedExpressionInSubExpr]);
      assert.equal(outcome.diagnostics[0]!.severity, "warning");
    });

    test("receives the placed value when the word has a value", () => {
      const outcome = runProbe(kind, [optional(param(kSpeedParameterId))], kWithValue);
      const args = onlyCall(outcome);
      assert.equal(args.length, 2);
      assert.deepEqual(args[getSlotId(outcome.callDef, kSpeedTileId)], mkNumberValue(5));
      assert.deepEqual(diagCodes(outcome), []);
    });
  });

  describe(`a host ${kind} whose parameter repeats`, () => {
    const repeatedSpeed = repeated(param(kSpeedParameterId));

    test("gathers the values of the words that have one, leaving the lone word out", () => {
      const outcome = runProbe(kind, [repeatedSpeed], ["speed", "speed", 5]);
      const args = onlyCall(outcome);
      const values = args[getSlotId(outcome.callDef, kSpeedTileId)] as ListValue;
      assert.deepEqual(values.v.toArray(), [mkNumberValue(5)]);
      assert.deepEqual(diagCodes(outcome), [ParseDiagCode.ExpectedExpressionInSubExpr]);
    });

    test("receives a nil slot when every word stands alone", () => {
      const outcome = runProbe(kind, [repeatedSpeed], ["speed", "speed"]);
      const args = onlyCall(outcome);
      assert.deepEqual(args[getSlotId(outcome.callDef, kSpeedTileId)], NIL_VALUE);
    });
  });

  describe(`a host ${kind} with two parameters declaring optionalValue`, () => {
    const twoSpecs = [
      optional(param(kSpeedParameterId, { optionalValue: true })),
      optional(param(kPaceParameterId, { optionalValue: true })),
    ];

    /** The presence and value slots of `speed` and `pace` in the one call `outcome` holds. */
    function slotsOf(outcome: ProbeOutcome) {
      const args = onlyCall(outcome);
      assert.equal(args.length, 5, "the buffer holds three declared slots and two presence slots");
      return {
        speedPresence: args[getPresenceSlotId(outcome.callDef, kSpeedTileId)],
        speedValue: args[getSlotId(outcome.callDef, kSpeedTileId)],
        pacePresence: args[getPresenceSlotId(outcome.callDef, kPaceTileId)],
        paceValue: args[getSlotId(outcome.callDef, kPaceTileId)],
      };
    }

    test("receives both presences nil when neither word is placed", () => {
      assert.deepEqual(slotsOf(runProbe(kind, twoSpecs, [])), {
        speedPresence: NIL_VALUE,
        speedValue: NIL_VALUE,
        pacePresence: NIL_VALUE,
        paceValue: NIL_VALUE,
      });
    });

    test("receives only the first presence true when only the first word is placed", () => {
      assert.deepEqual(slotsOf(runProbe(kind, twoSpecs, ["speed"])), {
        speedPresence: TRUE_VALUE,
        speedValue: NIL_VALUE,
        pacePresence: NIL_VALUE,
        paceValue: NIL_VALUE,
      });
    });

    test("receives only the second presence true when only the second word is placed", () => {
      assert.deepEqual(slotsOf(runProbe(kind, twoSpecs, ["pace"])), {
        speedPresence: NIL_VALUE,
        speedValue: NIL_VALUE,
        pacePresence: TRUE_VALUE,
        paceValue: NIL_VALUE,
      });
    });

    test("receives both presences true when one word stands alone and the other has a value", () => {
      assert.deepEqual(slotsOf(runProbe(kind, twoSpecs, ["speed", "pace", 5])), {
        speedPresence: TRUE_VALUE,
        speedValue: NIL_VALUE,
        pacePresence: TRUE_VALUE,
        paceValue: mkNumberValue(5),
      });
    });
  });

  describe(`a host ${kind} whose lone word shares the call with other arguments`, () => {
    test("receives the bare value beside the lone word's true presence", () => {
      const outcome = runProbe(
        kind,
        [
          optional(param(CoreParameterId.AnonymousNumber, { anonymous: true })),
          optional(param(kSpeedParameterId, { optionalValue: true })),
        ],
        [7, "speed"]
      );
      const args = onlyCall(outcome);
      assert.deepEqual(
        args[getSlotId(outcome.callDef, mkParameterTileId(CoreParameterId.AnonymousNumber))],
        mkNumberValue(7)
      );
      assert.deepEqual(args[getPresenceSlotId(outcome.callDef, kSpeedTileId)], TRUE_VALUE);
      assert.deepEqual(args[getSlotId(outcome.callDef, kSpeedTileId)], NIL_VALUE);
      assert.deepEqual(diagCodes(outcome), []);
    });

    test("receives a nil value for a lone word whose parameter declares a default", () => {
      const outcome = runProbe(
        kind,
        [optional(param(kSpeedParameterId, { optionalValue: true, default: mkNumberValue(3) }))],
        kAlone
      );
      const args = onlyCall(outcome);
      assert.deepEqual(args[getPresenceSlotId(outcome.callDef, kSpeedTileId)], TRUE_VALUE);
      assert.deepEqual(args[getSlotId(outcome.callDef, kSpeedTileId)], NIL_VALUE, "the platform applies no default");
    });
  });
}

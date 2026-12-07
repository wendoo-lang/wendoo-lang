/**
 * Suggestion-compiler consistency audit.
 *
 * A two-sided oracle over the tile picker: for an enumerated set of insertion
 * positions across a corpus of small real brains, and every tile in the
 * catalog, both directions are checked against the brain compiler:
 *
 * - Under-offer: a tile the compiler accepts at a position (clean compile, or
 *   a completable incomplete expression) must be offered by suggestTiles.
 * - Over-offer: every offered tile must, when actually inserted, be accepted
 *   by the compiler (or be a completable incomplete step).
 *
 * Expectations are derived by performing the insertion and running the real
 * pipeline (parseRule for parse + type diagnostics, runBrainLinkPipeline for
 * codegen and link diagnostics); nothing is hand-authored per position.
 *
 * Legitimate asymmetries between the two sides are encoded as the named
 * normalization rules below, each with a one-line justification. Anything not
 * covered by a rule is a discrepancy: its class (position, direction, tile
 * kind) must appear in the shrink-only KNOWN_DISCREPANCIES allowlist, with the
 * tiles it reproduces for, or the audit fails. An allowlisted class that stops
 * reproducing, or reproduces for other tiles than listed, also fails, so a fix
 * must update its entry.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List, type ReadonlyList, UniqueSet } from "@wendoo/core";
import {
  type BrainServices,
  type BrainTileKind,
  CoreControlFlowId,
  type IBrainRuleDef,
  type IBrainTileDef,
  type IBrainTileSet,
  type ITileCatalog,
  isActionTileDef,
  mkControlFlowTileId,
  mkLiteralTileId,
  mkOperatorTileId,
  RuleSide,
  RuleTriggerMode,
  TilePlacement,
} from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { Expr, ParseDiag } from "@wendoo/core/brain/compiler";
import {
  type BrainBuildDiagnostic,
  collectProvidedCapabilities,
  collectProvidedOutputKeys,
  ParseDiagCode,
  parseRule,
  runBrainLinkPipeline,
  TypeDiagCode,
} from "@wendoo/core/brain/compiler";
import {
  availableTriggerModes,
  availableWhenResultType,
  buildInsertionContext,
  collectRuleHierarchyCapabilities,
  collectRuleHierarchyOutputKeys,
  countUnclosedParens,
  getRuleWhenResultType,
  getTileOutputType,
  type InsertionContext,
  suggestTiles,
} from "@wendoo/core/brain/language-service";
import { BrainDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import {
  BrainTileAccessorDef,
  BrainTileActuatorDef,
  BrainTileLiteralDef,
  BrainTileMissingDef,
  BrainTileModifierDef,
  BrainTileOutputDef,
  BrainTileParameterDef,
  BrainTileSensorDef,
  BrainTileVariableDef,
} from "@wendoo/core/brain/tiles";
import {
  type BrainActionCallSpec,
  bag,
  CoreHostActions,
  CoreOpId,
  CoreParameterId,
  CoreTypeIds,
  choice,
  conditional,
  type IConversionRegistry,
  isDeclaredArgSlot,
  mkActionDescriptor,
  mkCallDef,
  mkSensorTileId,
  mod,
  NIL_VALUE,
  optional,
  param,
  repeated,
  seq,
  TARGET_ACTION_ID_BASE,
  type TypeId,
  VOID_VALUE,
} from "@wendoo/core/runtime";
import { BitSet } from "@wendoo/core/util";

// ---- Services and probe tiles ----

let services: BrainServices;

/** Struct type with Number and String fields, with accessors. */
let vecTypeId: TypeId;
/** Struct type with a single Number field. */
let rawTypeId: TypeId;
/** Struct type with a Number field and a registered conversion to Buffer. */
let sigTypeId: TypeId;
/** Struct type whose only field is a struct: no primitive option reaches it. */
let opaqueTypeId: TypeId;

const probeTiles = {} as {
  numVar: BrainTileVariableDef;
  strVar: BrainTileVariableDef;
  vecVar: BrainTileVariableDef;
  rawVar: BrainTileVariableDef;
  accX: BrainTileAccessorDef;
  accLabel: BrainTileAccessorDef;
  accRawX: BrainTileAccessorDef;
  numLit: BrainTileLiteralDef;
  strLit: BrainTileLiteralDef;
  boolLit: BrainTileLiteralDef;
  /** Inline no-arg value sensor returning the struct type. */
  vecSensor: BrainTileSensorDef;
  /** Inline no-arg value sensor returning Number. */
  numSensor: BrainTileSensorDef;
  /** Non-inline WHEN-side Boolean sensor with an optional modifier. */
  seesSensor: BrainTileSensorDef;
  seesMod: BrainTileModifierDef;
  /** WHEN-side Number event sensor providing a named output and a capability. */
  beaconSensor: BrainTileSensorDef;
  beaconOutput: BrainTileOutputDef;
  /** Literal gated on the capability the beacon sensor provides. */
  gatedLit: BrainTileLiteralDef;
  /** DO-side actuator consuming a Number WHEN result. */
  replyActuator: BrainTileActuatorDef;
  /** DO-side actuator consuming a struct WHEN result (never satisfiable in corpus). */
  vecReplyActuator: BrainTileActuatorDef;
  /** Inline either-side Boolean sensor consuming a Number WHEN result. */
  echoSensor: BrainTileSensorDef;
  /** DO-side actuator: anonymous Number slot, optional named param, optional modifier. */
  driveActuator: BrainTileActuatorDef;
  drivePower: BrainTileParameterDef;
  driveMod: BrainTileModifierDef;
  /** DO-side actuator with no arguments. */
  beepActuator: BrainTileActuatorDef;
  /** Variable of the Buffer-convertible struct type. */
  sigVar: BrainTileVariableDef;
  /** Accessor for the Buffer-convertible struct's Number field. */
  accSigX: BrainTileAccessorDef;
  /** Inline no-arg value sensor returning the Buffer-convertible struct type. */
  sigSensor: BrainTileSensorDef;
  /** Variable of the struct type no choice option reaches. */
  opaqueVar: BrainTileVariableDef;
  /** DO-side actuator with one optional anonymous choice slot (Number, String, Boolean, or Buffer). */
  sendActuator: BrainTileActuatorDef;
  /** DO-side actuator with two anonymous Number slots sharing the anon Number arg tile. */
  steerActuator: BrainTileActuatorDef;
  /** Number parameter; every probe call taking it declares `optionalValue` on it. */
  paceParam: BrainTileParameterDef;
  /** Number parameter; no probe call taking it declares `optionalValue` on it. */
  reachParam: BrainTileParameterDef;
  softMod: BrainTileModifierDef;
  /** DO-side actuator taking optional `pace`, `reach`, and `soft`. */
  glideActuator: BrainTileActuatorDef;
  /**
   * Non-inline WHEN-side sensor taking optional `pace`, `reach`, and `soft`.
   * Its struct result converts to no type a WHEN-result consumer probe takes.
   */
  scanSensor: BrainTileSensorDef;
  /** DO-side actuator taking an optional bare Number and optional `pace`, `reach`, and `soft`. */
  towActuator: BrainTileActuatorDef;
  /** Non-inline WHEN-side sensor with a Number result, taking optional `pace`, `reach`, and `soft`. */
  pingSensor: BrainTileSensorDef;
  /** Number parameter the `haul` actuator requires. */
  loadParam: BrainTileParameterDef;
  /** DO-side actuator taking an optional bare Number and requiring `load`. */
  haulActuator: BrainTileActuatorDef;
  /** Non-inline WHEN-side Boolean sensor taking an optional bare Number and optional `pace`, `reach`, and `soft`. */
  sweepSensor: BrainTileSensorDef;
  /**
   * Non-inline WHEN-side sensor taking an optional bare Number and optional
   * `pace`, `reach`, and `soft`. Its result is the struct type with accessors.
   */
  gaugeSensor: BrainTileSensorDef;
  /**
   * Number parameter taken by `wave`, `wave ov`, `crest`, `move` and `move ov`;
   * `wave ov` and `move ov` declare `optionalValue` on it, and `crest` requires it.
   */
  periodParam: BrainTileParameterDef;
  /** Number parameter taken by `move` and `move ov`; `move ov` declares `optionalValue` on it. */
  velocityParam: BrainTileParameterDef;
  forwardMod: BrainTileModifierDef;
  leftMod: BrainTileModifierDef;
  /** Inline Number sensor taking an optional `period`. */
  waveSensor: BrainTileSensorDef;
  /** Inline Number sensor taking an optional `period` that declares `optionalValue`. */
  waveOvSensor: BrainTileSensorDef;
  /** Inline Number sensor taking an optional bare Number. */
  jitterSensor: BrainTileSensorDef;
  /** Inline Number sensor requiring `period`. */
  crestSensor: BrainTileSensorDef;
  /** Inline sensor taking an optional bare Number; its result is the struct type with accessors. */
  locateSensor: BrainTileSensorDef;
  /** Non-inline WHEN-side Number sensor taking an optional bare Number and optional `pace`, `reach`, and `left`. */
  tallySensor: BrainTileSensorDef;
  /** DO-side actuator requiring a bare Number speed, taking an optional bare Number of seconds and an optional `left`. */
  spinActuator: BrainTileActuatorDef;
  /** DO-side actuator taking optional `velocity`, `forward`, and `period`. */
  moveActuator: BrainTileActuatorDef;
  /** DO-side actuator taking optional `velocity`, `forward`, and `period`, both parameters declaring `optionalValue`. */
  moveOvActuator: BrainTileActuatorDef;
  /** Inline Number sensor taking an optional bare Buffer and an optional `left`. */
  relaySensor: BrainTileSensorDef;
  /** Inline Number sensor requiring one bare value, a Number or a String (a `choice`). */
  pickSensor: BrainTileSensorDef;
  /** Inline Number sensor taking, in a `seq`, a bare Number, an optional `period`, and an optional `left`. */
  chainSensor: BrainTileSensorDef;
  /** Inline Number sensor taking one or two bare Numbers (a `repeat` with `min` 1 and `max` 2). */
  tickSensor: BrainTileSensorDef;
  /** Inline Number sensor taking an optional `left` named `lft`, and requiring `period` once `lft` is placed. */
  cueSensor: BrainTileSensorDef;
};

const PROBE_CAPABILITY_BIT = 8;

function registerProbeTiles(): void {
  const tiles = services.edit.tiles;
  const types = services.runtime.types;
  const fns = services.runtime.functions;

  vecTypeId = types.addStructType("ProbeVec", {
    atomId: 20001,
    fields: List.from([
      { name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 },
      { name: "label", typeId: CoreTypeIds.String, fieldIndex: 1 },
    ]),
  });
  rawTypeId = types.addStructType("ProbeRaw", {
    atomId: 20002,
    fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
  });
  probeTiles.accX = new BrainTileAccessorDef(vecTypeId, "x", CoreTypeIds.Number, { metadata: { label: "x" } });
  probeTiles.accLabel = new BrainTileAccessorDef(vecTypeId, "label", CoreTypeIds.String, {
    metadata: { label: "label" },
  });
  probeTiles.accRawX = new BrainTileAccessorDef(rawTypeId, "x", CoreTypeIds.Number, { metadata: { label: "raw x" } });

  probeTiles.numVar = new BrainTileVariableDef("probe.numVar", "score", CoreTypeIds.Number, "probe-var-num");
  probeTiles.strVar = new BrainTileVariableDef("probe.strVar", "name", CoreTypeIds.String, "probe-var-str");
  probeTiles.vecVar = new BrainTileVariableDef("probe.vecVar", "vec", vecTypeId, "probe-var-vec");
  probeTiles.rawVar = new BrainTileVariableDef("probe.rawVar", "raw", rawTypeId, "probe-var-raw");

  probeTiles.numLit = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, services);
  probeTiles.strLit = new BrainTileLiteralDef(CoreTypeIds.String, "probe", {}, services);
  probeTiles.boolLit = new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, services);

  const vecSensorFn = fns.register(4101, "probe-vec-read", false, { exec: () => NIL_VALUE }, mkCallDef(bag()));
  probeTiles.vecSensor = new BrainTileSensorDef(
    "probe-vec-read",
    mkActionDescriptor("sensor", vecSensorFn, vecTypeId),
    {
      placement: TilePlacement.EitherSide | TilePlacement.Inline,
      metadata: { label: "vec reading" },
    }
  );

  const numSensorFn = fns.register(4102, "probe-num-read", false, { exec: () => NIL_VALUE }, mkCallDef(bag()));
  probeTiles.numSensor = new BrainTileSensorDef(
    "probe-num-read",
    mkActionDescriptor("sensor", numSensorFn, CoreTypeIds.Number),
    {
      placement: TilePlacement.EitherSide | TilePlacement.Inline,
      metadata: { label: "num reading" },
    }
  );

  probeTiles.seesMod = new BrainTileModifierDef("probe.seesNear", { metadata: { label: "near" } });
  const seesFn = fns.register(
    4103,
    "probe-sees",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(optional(mod("probe.seesNear")))
  );
  probeTiles.seesSensor = new BrainTileSensorDef(
    "probe-sees",
    mkActionDescriptor("sensor", seesFn, CoreTypeIds.Boolean),
    {
      metadata: { label: "sees" },
    }
  );

  probeTiles.beaconOutput = new BrainTileOutputDef(CoreTypeIds.Number, "signal", { metadata: { label: "signal" } });
  const beaconFn = fns.register(4104, "probe-beacon", false, { exec: () => NIL_VALUE }, mkCallDef(bag()));
  probeTiles.beaconSensor = new BrainTileSensorDef(
    "probe-beacon",
    mkActionDescriptor("sensor", beaconFn, CoreTypeIds.Number),
    {
      metadata: { label: "beacon" },
      capabilities: new BitSet().set(PROBE_CAPABILITY_BIT),
      providedOutputs: List.from([probeTiles.beaconOutput.outputKey]),
    }
  );

  probeTiles.gatedLit = new BrainTileLiteralDef(
    CoreTypeIds.Number,
    42,
    {
      metadata: { label: "gated 42" },
      requirements: new BitSet().set(PROBE_CAPABILITY_BIT),
    },
    services
  );

  const replyFn = fns.register(4105, "probe-reply", false, { exec: () => VOID_VALUE }, mkCallDef(bag()));
  probeTiles.replyActuator = new BrainTileActuatorDef("probe-reply", mkActionDescriptor("actuator", replyFn), {
    metadata: { label: "reply" },
    consumesWhenResult: CoreTypeIds.Number,
  });

  const vecReplyFn = fns.register(4106, "probe-vec-reply", false, { exec: () => VOID_VALUE }, mkCallDef(bag()));
  probeTiles.vecReplyActuator = new BrainTileActuatorDef(
    "probe-vec-reply",
    mkActionDescriptor("actuator", vecReplyFn),
    {
      metadata: { label: "vec reply" },
      consumesWhenResult: vecTypeId,
    }
  );

  const echoFn = fns.register(4109, "probe-echo", false, { exec: () => NIL_VALUE }, mkCallDef(bag()));
  probeTiles.echoSensor = new BrainTileSensorDef(
    "probe-echo",
    mkActionDescriptor("sensor", echoFn, CoreTypeIds.Boolean),
    {
      placement: TilePlacement.EitherSide | TilePlacement.Inline,
      metadata: { label: "echo" },
      consumesWhenResult: CoreTypeIds.Number,
    }
  );

  probeTiles.drivePower = new BrainTileParameterDef("probe.power", CoreTypeIds.Number, {
    metadata: { label: "power" },
  });
  probeTiles.driveMod = new BrainTileModifierDef("probe.driveFast", { metadata: { label: "fast" } });
  const speedParam = new BrainTileParameterDef("probe.speed", CoreTypeIds.Number, { metadata: { label: "speed" } });
  const driveFn = fns.register(
    4107,
    "probe-drive",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(
      seq(
        param("probe.speed", { name: "speed", required: true, anonymous: true }),
        bag(optional(param("probe.power")), optional(mod("probe.driveFast")))
      )
    )
  );
  probeTiles.driveActuator = new BrainTileActuatorDef("probe-drive", mkActionDescriptor("actuator", driveFn), {
    metadata: { label: "drive" },
  });

  const beepFn = fns.register(4108, "probe-beep", false, { exec: () => VOID_VALUE }, mkCallDef(bag()));
  probeTiles.beepActuator = new BrainTileActuatorDef("probe-beep", mkActionDescriptor("actuator", beepFn), {
    metadata: { label: "beep" },
  });

  sigTypeId = types.addStructType("ProbeSig", {
    atomId: 20003,
    fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
  });
  opaqueTypeId = types.addStructType("ProbeOpaque", {
    atomId: 20004,
    fields: List.from([{ name: "raw", typeId: rawTypeId, fieldIndex: 0 }]),
  });
  probeTiles.accSigX = new BrainTileAccessorDef(sigTypeId, "x", CoreTypeIds.Number, { metadata: { label: "sig x" } });
  probeTiles.sigVar = new BrainTileVariableDef("probe.sigVar", "sig", sigTypeId, "probe-var-sig");
  probeTiles.opaqueVar = new BrainTileVariableDef("probe.opaqueVar", "opaque", opaqueTypeId, "probe-var-opaque");

  const sigSensorFn = fns.register(4110, "probe-sig-read", false, { exec: () => NIL_VALUE }, mkCallDef(bag()));
  probeTiles.sigSensor = new BrainTileSensorDef(
    "probe-sig-read",
    mkActionDescriptor("sensor", sigSensorFn, sigTypeId),
    {
      placement: TilePlacement.EitherSide | TilePlacement.Inline,
      metadata: { label: "sig reading" },
    }
  );

  // Host-fn struct -> Buffer conversion, so choice fills of the sig type link
  // through the real pipeline.
  services.shared.conversions.register({
    id: 4210,
    fromType: sigTypeId,
    toType: CoreTypeIds.Buffer,
    cost: 2,
    fn: { exec: () => NIL_VALUE },
  });

  // The radio-send shape: one optional anonymous value slot over a choice of
  // Number, String, Boolean, and Buffer options.
  const bufferParam = new BrainTileParameterDef("probe.buffer", CoreTypeIds.Buffer, { hidden: true });
  tiles.registerTileDef(bufferParam);
  const sendFn = fns.register(
    4111,
    "probe-send",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(
      bag(
        optional(
          choice(
            param(CoreParameterId.AnonymousNumber, { anonymous: true }),
            param(CoreParameterId.AnonymousString, { anonymous: true }),
            param(CoreParameterId.AnonymousBoolean, { anonymous: true }),
            param("probe.buffer", { anonymous: true })
          )
        )
      )
    )
  );
  probeTiles.sendActuator = new BrainTileActuatorDef("probe-send", mkActionDescriptor("actuator", sendFn), {
    metadata: { label: "send" },
  });

  // Two required anonymous Number slots: both arg nodes reference the same
  // anon Number parameter tile, so the slots are distinguishable only by
  // their spec-node identity.
  const steerFn = fns.register(
    4112,
    "probe-steer",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(
      bag(
        param(CoreParameterId.AnonymousNumber, { name: "x", required: true, anonymous: true }),
        param(CoreParameterId.AnonymousNumber, { name: "y", required: true, anonymous: true })
      )
    )
  );
  probeTiles.steerActuator = new BrainTileActuatorDef("probe-steer", mkActionDescriptor("actuator", steerFn), {
    metadata: { label: "steer" },
  });

  // The lone-word probes: a parameter declaring optionalValue, one not
  // declaring it, and a modifier, on an actuator and a statement-level sensor
  // without a bare value slot and on an actuator with one.
  probeTiles.paceParam = new BrainTileParameterDef("probe.pace", CoreTypeIds.Number, { metadata: { label: "pace" } });
  probeTiles.reachParam = new BrainTileParameterDef("probe.reach", CoreTypeIds.Number, {
    metadata: { label: "reach" },
  });
  probeTiles.softMod = new BrainTileModifierDef("probe.soft", { metadata: { label: "soft" } });
  const loneWordArgs = () => [
    optional(param("probe.pace", { optionalValue: true })),
    optional(param("probe.reach")),
    optional(mod("probe.soft")),
  ];
  const glideFn = fns.register(
    4113,
    "probe-glide",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(bag(...loneWordArgs()))
  );
  probeTiles.glideActuator = new BrainTileActuatorDef("probe-glide", mkActionDescriptor("actuator", glideFn), {
    metadata: { label: "glide" },
  });
  const scanFn = fns.register(4114, "probe-scan", false, { exec: () => NIL_VALUE }, mkCallDef(bag(...loneWordArgs())));
  probeTiles.scanSensor = new BrainTileSensorDef("probe-scan", mkActionDescriptor("sensor", scanFn, rawTypeId), {
    metadata: { label: "scan" },
  });
  const towFn = fns.register(
    4115,
    "probe-tow",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(bag(optional(param(CoreParameterId.AnonymousNumber, { anonymous: true })), ...loneWordArgs()))
  );
  probeTiles.towActuator = new BrainTileActuatorDef("probe-tow", mkActionDescriptor("actuator", towFn), {
    metadata: { label: "tow" },
  });

  // A statement-level sensor with a Number result taking the lone-word
  // arguments, and an actuator with an optional bare value slot and a required
  // named parameter.
  const pingFn = fns.register(4116, "probe-ping", false, { exec: () => NIL_VALUE }, mkCallDef(bag(...loneWordArgs())));
  probeTiles.pingSensor = new BrainTileSensorDef(
    "probe-ping",
    mkActionDescriptor("sensor", pingFn, CoreTypeIds.Number),
    {
      metadata: { label: "ping" },
    }
  );

  probeTiles.loadParam = new BrainTileParameterDef("probe.load", CoreTypeIds.Number, { metadata: { label: "load" } });
  const haulFn = fns.register(
    4117,
    "probe-haul",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(
      bag(
        optional(param(CoreParameterId.AnonymousNumber, { anonymous: true })),
        param("probe.load", { required: true })
      )
    )
  );
  probeTiles.haulActuator = new BrainTileActuatorDef("probe-haul", mkActionDescriptor("actuator", haulFn), {
    metadata: { label: "haul" },
  });

  // Statement-level sensors with a bare value slot beside the lone-word
  // arguments: one whose Boolean result differs from its Number argument
  // values, and one whose struct result an accessor reads.
  const bareSlotSensorArgs = () =>
    bag(optional(param(CoreParameterId.AnonymousNumber, { anonymous: true })), ...loneWordArgs());
  const sweepFn = fns.register(4118, "probe-sweep", false, { exec: () => NIL_VALUE }, mkCallDef(bareSlotSensorArgs()));
  probeTiles.sweepSensor = new BrainTileSensorDef(
    "probe-sweep",
    mkActionDescriptor("sensor", sweepFn, CoreTypeIds.Boolean),
    {
      metadata: { label: "sweep" },
    }
  );
  const gaugeFn = fns.register(4119, "probe-gauge", false, { exec: () => NIL_VALUE }, mkCallDef(bareSlotSensorArgs()));
  probeTiles.gaugeSensor = new BrainTileSensorDef("probe-gauge", mkActionDescriptor("sensor", gaugeFn, vecTypeId), {
    metadata: { label: "gauge" },
  });

  // The open-call probes: inline sensors taking arguments, a statement-level
  // Number sensor with a bare value slot, and actuators that hold them.
  probeTiles.periodParam = new BrainTileParameterDef("probe.period", CoreTypeIds.Number, {
    metadata: { label: "period" },
  });
  probeTiles.velocityParam = new BrainTileParameterDef("probe.velocity", CoreTypeIds.Number, {
    metadata: { label: "velocity" },
  });
  probeTiles.forwardMod = new BrainTileModifierDef("probe.forward", { metadata: { label: "forward" } });
  probeTiles.leftMod = new BrainTileModifierDef("probe.left", { metadata: { label: "left" } });
  const bareNumber = () => optional(param(CoreParameterId.AnonymousNumber, { anonymous: true }));
  const inlineSensor = (fnId: number, name: string, label: string, spec: BrainActionCallSpec, outType: TypeId) =>
    new BrainTileSensorDef(
      name,
      mkActionDescriptor(
        "sensor",
        fns.register(fnId, name, false, { exec: () => NIL_VALUE }, mkCallDef(spec)),
        outType
      ),
      { placement: TilePlacement.EitherSide | TilePlacement.Inline, metadata: { label } }
    );
  probeTiles.waveSensor = inlineSensor(
    4120,
    "probe-wave",
    "wave",
    bag(optional(param("probe.period"))),
    CoreTypeIds.Number
  );
  probeTiles.waveOvSensor = inlineSensor(
    4121,
    "probe-wave-ov",
    "wave ov",
    bag(optional(param("probe.period", { optionalValue: true }))),
    CoreTypeIds.Number
  );
  probeTiles.jitterSensor = inlineSensor(4122, "probe-jitter", "jitter", bag(bareNumber()), CoreTypeIds.Number);
  probeTiles.crestSensor = inlineSensor(
    4123,
    "probe-crest",
    "crest",
    bag(param("probe.period", { required: true })),
    CoreTypeIds.Number
  );
  probeTiles.locateSensor = inlineSensor(4124, "probe-locate", "locate", bag(bareNumber()), vecTypeId);
  const tallyFn = fns.register(
    4125,
    "probe-tally",
    false,
    { exec: () => NIL_VALUE },
    mkCallDef(
      bag(
        bareNumber(),
        optional(param("probe.pace", { optionalValue: true })),
        optional(param("probe.reach")),
        optional(mod("probe.left"))
      )
    )
  );
  probeTiles.tallySensor = new BrainTileSensorDef(
    "probe-tally",
    mkActionDescriptor("sensor", tallyFn, CoreTypeIds.Number),
    {
      metadata: { label: "tally" },
    }
  );
  const spinFn = fns.register(
    4126,
    "probe-spin",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(
      bag(
        param(CoreParameterId.AnonymousNumber, { name: "speed", required: true, anonymous: true }),
        optional(param(CoreParameterId.AnonymousNumber, { name: "seconds", anonymous: true })),
        optional(mod("probe.left"))
      )
    )
  );
  probeTiles.spinActuator = new BrainTileActuatorDef("probe-spin", mkActionDescriptor("actuator", spinFn), {
    metadata: { label: "spin" },
  });
  const moveArgs = (optionalValue: boolean) =>
    bag(
      optional(param("probe.velocity", optionalValue ? { optionalValue } : undefined)),
      optional(mod("probe.forward")),
      optional(param("probe.period", optionalValue ? { optionalValue } : undefined))
    );
  const moveFn = fns.register(4127, "probe-move", false, { exec: () => VOID_VALUE }, mkCallDef(moveArgs(false)));
  probeTiles.moveActuator = new BrainTileActuatorDef("probe-move", mkActionDescriptor("actuator", moveFn), {
    metadata: { label: "move" },
  });
  const moveOvFn = fns.register(4128, "probe-move-ov", false, { exec: () => VOID_VALUE }, mkCallDef(moveArgs(true)));
  probeTiles.moveOvActuator = new BrainTileActuatorDef("probe-move-ov", mkActionDescriptor("actuator", moveOvFn), {
    metadata: { label: "move ov" },
  });
  probeTiles.relaySensor = inlineSensor(
    4129,
    "probe-relay",
    "relay",
    bag(optional(param("probe.buffer", { anonymous: true })), optional(mod("probe.left"))),
    CoreTypeIds.Number
  );

  // The spec-grammar probes: inline sensors whose specs are a choice of two bare
  // types, a sequence, a bounded repeat, and a conditional on a named modifier.
  const bareOf = (paramId: string) => param(paramId, { anonymous: true });
  probeTiles.pickSensor = inlineSensor(
    4130,
    "probe-pick",
    "pick",
    bag(choice(bareOf(CoreParameterId.AnonymousNumber), bareOf(CoreParameterId.AnonymousString))),
    CoreTypeIds.Number
  );
  probeTiles.chainSensor = inlineSensor(
    4131,
    "probe-chain",
    "chain",
    seq(bareOf(CoreParameterId.AnonymousNumber), optional(param("probe.period")), optional(mod("probe.left"))),
    CoreTypeIds.Number
  );
  probeTiles.tickSensor = inlineSensor(
    4132,
    "probe-tick",
    "tick",
    bag(repeated(bareOf(CoreParameterId.AnonymousNumber), { min: 1, max: 2 })),
    CoreTypeIds.Number
  );
  probeTiles.cueSensor = inlineSensor(
    4133,
    "probe-cue",
    "cue",
    bag(optional({ ...mod("probe.left"), name: "lft" }), conditional("lft", param("probe.period", { required: true }))),
    CoreTypeIds.Number
  );

  tiles.registerTileDef(speedParam);
  // Every probe tile joins the catalog; one carrying an action also gets a
  // host binding, so its action resolves and links through the real pipeline.
  let nextActionId = TARGET_ACTION_ID_BASE + 900;
  for (const def of Object.values(probeTiles)) {
    tiles.registerTileDef(def);
    if (isActionTileDef(def)) {
      services.runtime.actions.register({
        binding: "host",
        id: nextActionId++,
        descriptor: def.action,
        execSync: () => NIL_VALUE,
      });
    }
  }
}

/** Ids of the catalog's action tiles whose action has no binding in the runtime's action registry. */
function unboundActionTileIds(): string[] {
  const unbound: string[] = [];
  const all = services.edit.tiles.getAll();
  for (let i = 0; i < all.size(); i++) {
    const tile = all.get(i);
    if (isActionTileDef(tile) && services.runtime.actions.resolveAction(tile.action) === undefined) {
      unbound.push(tile.tileId);
    }
  }
  return unbound;
}

// ---- Corpus ----

/**
 * One corpus brain: a named builder producing a BrainDef whose rules supply
 * the audited insertion positions. Builders use only probe and core tiles.
 */
interface CorpusEntry {
  name: string;
  build(): BrainDef;
  /**
   * True when the entry is audited at append positions only: each rule side
   * yields its append position and no replace position. Absent or false, each
   * side also yields a replace position for every tile.
   */
  appendOnly?: boolean;
}

function newBrain(name: string): { brain: BrainDef; rule: BrainRuleDef } {
  const brain = BrainDef.emptyBrainDef(services, name);
  const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
  return { brain, rule };
}

function fill(rule: IBrainRuleDef, when: IBrainTileDef[], doTiles: IBrainTileDef[]): void {
  for (const t of when) __test__appendTile(rule.when(), t);
  for (const t of doTiles) __test__appendTile(rule.do(), t);
}

/** Appends a rule at the end of the brain's first page, at root level. */
function appendRootRule(brain: BrainDef): IBrainRuleDef {
  return brain.pages().get(0).appendNewRule()!;
}

/** A corpus brain of one root rule: `tiles` on `side` and `otherSide` on the opposite side. */
function sideEntry(name: string, side: RuleSide, tiles: IBrainTileDef[], otherSide: IBrainTileDef[] = []): CorpusEntry {
  return {
    name,
    build: () => {
      const { brain, rule } = newBrain(name);
      if (side === RuleSide.When) fill(rule, tiles, otherSide);
      else fill(rule, otherSide, tiles);
      return brain;
    },
  };
}

function corpus(): CorpusEntry[] {
  const t = probeTiles;
  const entries: CorpusEntry[] = [
    {
      name: "empty-rule",
      build: () => newBrain("empty-rule").brain,
    },
    sideEntry("bare-do-literal", RuleSide.Do, [t.numLit]),
    sideEntry("when-bool-sensor", RuleSide.When, [t.seesSensor], [t.beepActuator]),
    {
      name: "assignment-num",
      build: () => {
        const { brain, rule } = newBrain("assignment-num");
        const assign = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign))!;
        fill(rule, [], [t.numVar, assign, t.numLit]);
        return brain;
      },
    },
    {
      name: "assignment-struct-field",
      build: () => {
        const { brain, rule } = newBrain("assignment-struct-field");
        const assign = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign))!;
        fill(rule, [], [t.vecVar, t.accX, assign, t.numSensor]);
        return brain;
      },
    },
    {
      name: "binary-op-operands",
      build: () => {
        const { brain, rule } = newBrain("binary-op-operands");
        const add = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!;
        fill(rule, [t.numSensor, add, t.numLit], [t.beepActuator]);
        return brain;
      },
    },
    {
      name: "unary-not",
      build: () => {
        const { brain, rule } = newBrain("unary-not");
        const not = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Not))!;
        fill(rule, [not, t.seesSensor], [t.beepActuator]);
        return brain;
      },
    },
    sideEntry("action-anon-slot", RuleSide.Do, [t.driveActuator, t.numLit]),
    sideEntry("action-named-param", RuleSide.Do, [t.driveActuator, t.numLit, t.drivePower, t.numLit]),
    sideEntry("action-slot-open", RuleSide.Do, [t.driveActuator]),
    sideEntry("field-access-chain", RuleSide.Do, [t.driveActuator, t.vecVar, t.accX]),
    sideEntry("inline-struct-sensor", RuleSide.When, [t.vecSensor], [t.beepActuator]),
    {
      name: "unclosed-paren",
      build: () => {
        const { brain, rule } = newBrain("unclosed-paren");
        const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
        const add = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!;
        fill(rule, [], [t.driveActuator, open, t.numLit, add, t.numLit]);
        return brain;
      },
    },
    {
      name: "output-provider-child",
      build: () => {
        const { brain, rule } = newBrain("output-provider-child");
        fill(rule, [t.beaconSensor], []);
        const child = rule.appendNewRule();
        fill(child, [], [t.driveActuator, t.beaconOutput]);
        return brain;
      },
    },
    {
      name: "capability-provider-child",
      build: () => {
        const { brain, rule } = newBrain("capability-provider-child");
        fill(rule, [t.beaconSensor], []);
        const child = rule.appendNewRule();
        fill(child, [], [t.driveActuator, t.gatedLit]);
        return brain;
      },
    },
    sideEntry("when-result-number", RuleSide.When, [t.numSensor], [t.replyActuator]),
    {
      name: "when-result-child",
      build: () => {
        const { brain, rule } = newBrain("when-result-child");
        fill(rule, [t.numSensor], []);
        const child = rule.appendNewRule();
        fill(child, [t.seesSensor], [t.beepActuator]);
        return brain;
      },
    },
    {
      // A child with an empty WHEN: its DO consumer reads the ancestor's WHEN
      // result through the empty-WHEN fall-through.
      name: "when-result-empty-child",
      build: () => {
        const { brain, rule } = newBrain("when-result-empty-child");
        fill(rule, [t.numSensor], []);
        const child = rule.appendNewRule();
        fill(child, [], [t.replyActuator]);
        return brain;
      },
    },
    {
      // A child whose WHEN-side consumer reads the ancestor's WHEN result.
      name: "when-result-echo-child",
      build: () => {
        const { brain, rule } = newBrain("when-result-echo-child");
        fill(rule, [t.numSensor], []);
        const child = rule.appendNewRule();
        fill(child, [t.echoSensor], [t.beepActuator]);
        return brain;
      },
    },
    {
      name: "struct-var-do",
      build: () => {
        const { brain, rule } = newBrain("struct-var-do");
        const assign = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign))!;
        fill(rule, [], [t.vecVar, assign, t.vecSensor]);
        return brain;
      },
    },
    sideEntry("raw-struct-var-do", RuleSide.Do, [t.rawVar]),
    sideEntry("choice-slot-open", RuleSide.Do, [t.sendActuator]),
    // A struct value in the choice slot, taken by the Buffer option through
    // the registered conversion.
    sideEntry("choice-slot-convertible", RuleSide.Do, [t.sendActuator, t.sigVar]),
    // The same convertible struct produced by an inline sensor.
    sideEntry("choice-slot-convertible-sensor", RuleSide.Do, [t.sendActuator, t.sigSensor]),
    // An exact option match in the choice slot.
    sideEntry("choice-slot-exact", RuleSide.Do, [t.sendActuator, t.strLit]),
    // Two anonymous Number slots with a literal in the first: the second
    // slot's value tiles and the infix continuation are both legal.
    sideEntry("two-anon-first-literal", RuleSide.Do, [t.steerActuator, t.numLit]),
    // The first anonymous slot holds an accessor-refined inline-sensor
    // value ([vec reading][x] -> Number).
    sideEntry("two-anon-first-accessor", RuleSide.Do, [t.steerActuator, t.vecSensor, t.accX]),
    // Both anonymous slots filled: only the infix continuation remains.
    sideEntry("two-anon-complete", RuleSide.Do, [t.steerActuator, t.numLit, t.numLit]),
    {
      // Two root rules: the second has a rule above it, so a tile requiring a
      // preceding sibling is valid on its WHEN side and invalid on the first
      // rule's.
      name: "root-siblings-open-when",
      build: () => {
        const { brain, rule } = newBrain("root-siblings-open-when");
        fill(rule, [t.seesSensor], [t.beepActuator]);
        fill(appendRootRule(brain), [], [t.beepActuator]);
        return brain;
      },
    },
    {
      // Both root rules hold a boolean conjunction on WHEN, so each operand is
      // a composed expression position -- audited once without a preceding
      // sibling and once with one.
      name: "root-siblings-when-conjunction",
      build: () => {
        const { brain, rule } = newBrain("root-siblings-when-conjunction");
        const and = services.edit.tiles.get(mkOperatorTileId(CoreOpId.And))!;
        fill(rule, [t.boolLit, and, t.boolLit], [t.beepActuator]);
        fill(appendRootRule(brain), [t.boolLit, and, t.boolLit], [t.beepActuator]);
        return brain;
      },
    },
    {
      // A flat ladder in the `otherwise` trigger mode: the middle rule filters,
      // the last is the bare else branch.
      name: "root-siblings-otherwise-ladder",
      build: () => {
        const { brain, rule } = newBrain("root-siblings-otherwise-ladder");
        fill(rule, [t.seesSensor], [t.beepActuator]);
        const middle = appendRootRule(brain);
        middle.setTrigger(RuleTriggerMode.Otherwise);
        fill(middle, [t.boolLit], [t.beepActuator]);
        const tail = appendRootRule(brain);
        tail.setTrigger(RuleTriggerMode.Otherwise);
        fill(tail, [], [t.beepActuator]);
        return brain;
      },
    },
    {
      // A `then` chain: the middle rule filters at its wake think, the last is
      // bare, so its WHEN side is empty and still compiles boundaries.
      name: "root-siblings-then-chain",
      build: () => {
        const { brain, rule } = newBrain("root-siblings-then-chain");
        fill(rule, [t.seesSensor], [t.beepActuator]);
        const middle = appendRootRule(brain);
        middle.setTrigger(RuleTriggerMode.Then);
        fill(middle, [t.boolLit], [t.beepActuator]);
        const tail = appendRootRule(brain);
        tail.setTrigger(RuleTriggerMode.Then);
        fill(tail, [], [t.beepActuator]);
        return brain;
      },
    },
    {
      // An `otherwise` chain headed by a `then` rule, both with empty WHEN
      // sides: the else branch catches the thinks the `then` did not fire.
      name: "then-headed-otherwise-chain",
      build: () => {
        const { brain, rule } = newBrain("then-headed-otherwise-chain");
        fill(rule, [t.numSensor], [t.beepActuator]);
        const head = appendRootRule(brain);
        head.setTrigger(RuleTriggerMode.Then);
        fill(head, [], [t.beepActuator]);
        const branch = appendRootRule(brain);
        branch.setTrigger(RuleTriggerMode.Otherwise);
        fill(branch, [], [t.beepActuator]);
        return brain;
      },
    },
    {
      // Two child rules under one parent: the preceding-sibling relation is
      // read at the children's own nesting level, not the root's.
      name: "child-siblings-open-when",
      build: () => {
        const { brain, rule } = newBrain("child-siblings-open-when");
        fill(rule, [t.seesSensor], []);
        fill(rule.appendNewRule(), [t.seesSensor], [t.beepActuator]);
        fill(rule.appendNewRule(), [], [t.beepActuator]);
        return brain;
      },
    },
    {
      // A parenthesis pair the side balances, around a call's bare value.
      name: "balanced-paren-bare-value",
      build: () => {
        const { brain, rule } = newBrain("balanced-paren-bare-value");
        const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
        const close = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
        fill(rule, [], [t.driveActuator, open, t.numLit, close]);
        return brain;
      },
    },
    {
      // A parenthesis pair the side balances, around the whole WHEN condition.
      name: "balanced-paren-condition",
      build: () => {
        const { brain, rule } = newBrain("balanced-paren-condition");
        const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
        const close = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
        fill(rule, [open, t.boolLit, close], [t.beepActuator]);
        return brain;
      },
    },
    {
      // A call without a `seq` in its spec, holding a bare value no argument
      // word may follow yet: an unclosed group, a dangling operator, and a
      // struct awaiting its accessor.
      name: "bare-slot-unclosed-paren",
      build: () => {
        const { brain, rule } = newBrain("bare-slot-unclosed-paren");
        const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
        fill(rule, [], [t.towActuator, open, t.numLit]);
        return brain;
      },
    },
    {
      name: "bare-slot-dangling-operator",
      build: () => {
        const { brain, rule } = newBrain("bare-slot-dangling-operator");
        const add = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!;
        fill(rule, [], [t.towActuator, t.numLit, add]);
        return brain;
      },
    },
    sideEntry("bare-slot-struct-pending-accessor", RuleSide.Do, [t.towActuator, t.vecVar]),
    // A call missing its required named parameter, which a completion supplies
    // at the end of the side as the parameter word and its value.
    sideEntry("required-parameter-open", RuleSide.Do, [t.haulActuator]),
    // An unfinished WHEN side with a Number result, read by WHEN-result
    // consumers inserted on the DO side.
    sideEntry("when-result-unfinished-when", RuleSide.When, [t.pingSensor, t.reachParam], [t.beepActuator]),
    {
      // A call holding an argument, standing as the operand of a prefix operator.
      name: "call-under-prefix-operator",
      build: () => {
        const { brain, rule } = newBrain("call-under-prefix-operator");
        const not = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Not))!;
        fill(rule, [not, t.seesSensor, t.seesMod], [t.beepActuator]);
        return brain;
      },
    },
    {
      // A call holding an argument, standing as the right operand of an infix operator.
      name: "call-under-infix-operator",
      build: () => {
        const { brain, rule } = newBrain("call-under-infix-operator");
        const and = services.edit.tiles.get(mkOperatorTileId(CoreOpId.And))!;
        fill(rule, [t.boolLit, and, t.seesSensor, t.seesMod], [t.beepActuator]);
        return brain;
      },
    },
  ];
  return entries.concat(
    loneWordCorpus(),
    argumentValueCorpus(),
    openRightOperandCorpus(),
    groupedArgumentValueCorpus(),
    openCallCorpus()
  );
}

/**
 * Corpus brains holding a lone parameter word: a word declaring
 * `optionalValue` and one not declaring it, each on an actuator and on a
 * statement-level sensor, at the end of the side and before an argument word.
 * Beside them stand a word with a value, for the position that replaces the
 * value, and the same words on an actuator with a bare value slot.
 */
function loneWordCorpus(): CorpusEntry[] {
  const t = probeTiles;
  const entries: CorpusEntry[] = [];
  const add = (name: string, side: RuleSide, tiles: IBrainTileDef[]) => {
    entries.push(sideEntry(`lone-word-${name}`, side, tiles, side === RuleSide.When ? [t.beepActuator] : []));
  };
  const flavors: { flavor: string; word: BrainTileParameterDef; other: BrainTileParameterDef }[] = [
    { flavor: "optional-value", word: t.paceParam, other: t.reachParam },
    { flavor: "required-value", word: t.reachParam, other: t.paceParam },
  ];
  const calls: { kind: string; side: RuleSide; call: IBrainTileDef }[] = [
    { kind: "actuator", side: RuleSide.Do, call: t.glideActuator },
    { kind: "sensor", side: RuleSide.When, call: t.scanSensor },
  ];
  for (const { flavor, word, other } of flavors) {
    for (const { kind, side, call } of calls) {
      add(`${kind}-${flavor}-end`, side, [call, word]);
      add(`${kind}-${flavor}-before-modifier`, side, [call, word, t.softMod]);
      add(`${kind}-${flavor}-before-parameter`, side, [call, word, other, t.numLit]);
      add(`${kind}-${flavor}-before-lone-parameter`, side, [call, word, other]);
      add(`${kind}-${flavor}-with-value`, side, [call, word, t.numLit]);
      add(`${kind}-${flavor}-with-value-before-modifier`, side, [call, word, t.numLit, t.softMod]);
    }
    add(`bare-slot-${flavor}-end`, RuleSide.Do, [t.towActuator, word]);
    add(`bare-slot-${flavor}-before-modifier`, RuleSide.Do, [t.towActuator, word, t.softMod]);
    add(`bare-slot-${flavor}-before-parameter`, RuleSide.Do, [t.towActuator, word, other, t.numLit]);
    add(`bare-value-${flavor}-before-modifier`, RuleSide.Do, [t.towActuator, t.numLit, word, t.softMod]);
  }
  // A bare value before a word that ends the side: one declaring
  // optionalValue, and one that still needs its value there.
  add("bare-value-optional-value-end", RuleSide.Do, [t.towActuator, t.numLit, t.paceParam]);
  add("bare-value-required-value-end", RuleSide.Do, [t.towActuator, t.numLit, t.reachParam]);
  return entries;
}

/**
 * Corpus brains for argument values and for the tiles that start no bare
 * value.
 *
 * Argument values: a statement-level sensor's bare value and parameter value
 * followed by an arithmetic operator at the root of the WHEN side; a bare
 * value followed by an arithmetic operator and by a comparison, and a
 * parameter value followed by a comparison, under a prefix operator; a bare
 * value followed by an arithmetic and by a logical operator under an infix
 * operator; a bare value and a parameter value followed by a modifier under a
 * prefix operator, and a bare value followed by a modifier under an infix
 * operator; a parameter value on an actuator with an open bare value slot; and
 * an actuator's bare value followed by a logical operator. The append position
 * of each side audits every operator behind the value.
 *
 * No value open: a call with an open bare value slot whose last tile is the
 * call's own tile, a modifier or a lone parameter word. On a sensor under a
 * prefix operator each is followed by an infix operator and by an accessor; on
 * an actuator each is followed by a prefix operator. A side the parser rejects
 * is left out: the append position of the side before it audits the rejected
 * tile, at the root of the WHEN side and on the DO side.
 *
 * A statement-level sensor standing as another sensor's bare value: alone,
 * before a modifier both calls declare, and with a bare value of its own.
 */
function argumentValueCorpus(): CorpusEntry[] {
  const t = probeTiles;
  const op = (id: string) => services.edit.tiles.get(mkOperatorTileId(id))!;
  const not = op(CoreOpId.Not);
  const negate = op(CoreOpId.Negate);
  const and = op(CoreOpId.And);
  const or = op(CoreOpId.Or);
  const plus = op(CoreOpId.Add);
  const equalTo = op(CoreOpId.EqualTo);
  const greaterThan = op(CoreOpId.GreaterThan);
  const timer = services.edit.tiles.get(mkSensorTileId(CoreHostActions.Timeout.key))!;

  const entries: CorpusEntry[] = [];
  const when = (name: string, tiles: IBrainTileDef[]) => {
    entries.push(sideEntry(name, RuleSide.When, tiles, [t.beepActuator]));
  };
  const onDo = (name: string, tiles: IBrainTileDef[]) => {
    entries.push(sideEntry(name, RuleSide.Do, tiles));
  };

  // A Boolean sensor's Number bare value, and a Number sensor's Number parameter value.
  const bareValue = [t.sweepSensor, t.numLit];
  const parameterValue = [t.pingSensor, t.reachParam, t.numLit];
  when("argument-value-root-bare-value-arithmetic", [...bareValue, plus, t.numLit]);
  when("argument-value-root-parameter-value-arithmetic", [...parameterValue, plus, t.numLit]);
  when("argument-value-under-prefix-bare-value-arithmetic", [not, ...bareValue, plus, t.numLit]);
  when("argument-value-under-prefix-bare-value-comparison", [not, ...bareValue, equalTo, t.boolLit]);
  when("argument-value-under-prefix-parameter-value-comparison", [negate, ...parameterValue, greaterThan, t.numLit]);
  when("argument-value-under-infix-bare-value-arithmetic", [t.boolLit, and, ...bareValue, plus, t.numLit]);
  when("argument-value-under-infix-bare-value-logical", [t.boolLit, and, ...bareValue, or, t.boolLit]);
  when("argument-value-under-prefix-bare-value-modifier", [not, ...bareValue, t.softMod]);
  when("argument-value-under-prefix-parameter-value-modifier", [not, t.sweepSensor, t.paceParam, t.numLit, t.softMod]);
  when("argument-value-under-infix-bare-value-modifier", [t.boolLit, and, ...bareValue, t.softMod]);
  onDo("argument-value-actuator-parameter-value", [t.towActuator, t.reachParam, t.numLit]);
  onDo("argument-value-actuator-bare-value-logical", [t.sendActuator, t.boolLit, and, t.boolLit]);

  // The last tile of a call whose bare value slot is open.
  const lastTiles: { last: string; tiles: IBrainTileDef[] }[] = [
    { last: "call-tile", tiles: [] },
    { last: "modifier", tiles: [t.softMod] },
    { last: "lone-word", tiles: [t.paceParam] },
  ];
  for (const { last, tiles } of lastTiles) {
    when(`no-value-open-root-${last}`, [t.gaugeSensor, ...tiles]);
    when(`no-value-open-under-prefix-${last}-infix-operator`, [not, t.sweepSensor, ...tiles, or, t.boolLit]);
    when(`no-value-open-under-prefix-${last}-accessor`, [negate, t.gaugeSensor, ...tiles, t.accX]);
    onDo(`no-value-open-actuator-${last}-prefix-operator`, [t.towActuator, ...tiles, negate, t.numLit]);
  }
  // The lone-word corpus holds the actuator's lone word at the end of the side.
  onDo("no-value-open-actuator-call-tile", [t.towActuator]);
  onDo("no-value-open-actuator-modifier", [t.towActuator, t.softMod]);

  when("statement-sensor-bare-value", [t.sweepSensor, t.pingSensor]);
  when("statement-sensor-bare-value-before-modifier", [t.sweepSensor, t.pingSensor, t.softMod]);
  when("statement-sensor-bare-value-own-value", [timer, timer, t.numLit, plus, t.numLit]);
  return entries;
}

/**
 * Corpus brains for an infix operator whose right operand is open on the WHEN
 * side, after a Number operand: equal-to, not-equal-to, a comparison and an
 * arithmetic operator; and for the assignment operator on the DO side, after a
 * Number variable with its value open, and after a String variable with its
 * value in place.
 */
function openRightOperandCorpus(): CorpusEntry[] {
  const t = probeTiles;
  const op = (id: string) => services.edit.tiles.get(mkOperatorTileId(id))!;
  const entries: CorpusEntry[] = [];
  for (const [name, id] of [
    ["equal-to", CoreOpId.EqualTo],
    ["not-equal-to", CoreOpId.NotEqualTo],
    ["less-than", CoreOpId.LessThan],
    ["plus", CoreOpId.Add],
  ] as const) {
    entries.push(sideEntry(`open-right-operand-${name}`, RuleSide.When, [t.numSensor, op(id)], [t.beepActuator]));
  }
  const assign = op(CoreOpId.Assign);
  entries.push(sideEntry("open-right-operand-assignment", RuleSide.Do, [t.numVar, assign]));
  entries.push(sideEntry("assigned-value-in-place", RuleSide.Do, [t.strVar, assign, t.strLit]));
  return entries;
}

/**
 * Corpus brains for a parenthesized group that is an argument's whole value:
 * on the DO side, an open group as a bare value, an open group after a
 * parameter word, and a closed group holding a Number after a parameter word;
 * on the WHEN side, an open group as a bare value holding a Number and an
 * equal-to operator with its right operand open.
 */
function groupedArgumentValueCorpus(): CorpusEntry[] {
  const t = probeTiles;
  const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  const close = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
  const equalTo = services.edit.tiles.get(mkOperatorTileId(CoreOpId.EqualTo))!;
  return [
    sideEntry("grouped-argument-value-open-bare", RuleSide.Do, [t.towActuator, open]),
    sideEntry("grouped-argument-value-open-parameter", RuleSide.Do, [t.towActuator, t.reachParam, open]),
    sideEntry("grouped-argument-value-closed-parameter", RuleSide.Do, [
      t.towActuator,
      t.reachParam,
      open,
      t.numLit,
      close,
    ]),
    sideEntry(
      "grouped-argument-value-open-equality",
      RuleSide.When,
      [t.sweepSensor, open, t.numLit, equalTo],
      [t.beepActuator]
    ),
  ];
}

/**
 * Corpus brains for calls open inside other calls and expressions, audited at
 * append positions only (see `CorpusEntry.appendOnly`): one entry for each
 * distinct prefix of each side in `sides`, named by its side and tiles, so
 * every append position along a side is audited once. A WHEN side has `beep`
 * on DO.
 */
function openCallCorpus(): CorpusEntry[] {
  const t = probeTiles;
  const op = (id: string) => services.edit.tiles.get(mkOperatorTileId(id))!;
  const not = op(CoreOpId.Not);
  const plus = op(CoreOpId.Add);
  const greaterThan = op(CoreOpId.GreaterThan);
  const and = op(CoreOpId.And);
  const or = op(CoreOpId.Or);
  const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  const close = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
  const W = RuleSide.When;
  const D = RuleSide.Do;
  const [wave, waveOv, jitter, crest, locate, tally] = [
    t.waveSensor,
    t.waveOvSensor,
    t.jitterSensor,
    t.crestSensor,
    t.locateSensor,
    t.tallySensor,
  ];
  const [spin, move, moveOv, period, velocity, forward, left] = [
    t.spinActuator,
    t.moveActuator,
    t.moveOvActuator,
    t.periodParam,
    t.velocityParam,
    t.forwardMod,
    t.leftMod,
  ];
  const seven = t.numLit;
  const sides: [RuleSide, IBrainTileDef[]][] = [
    // The inline-call grammar samples of docs/specs/inline-action-arguments.md.
    [W, [wave, period, seven, plus, seven]],
    [W, [wave, period, seven, greaterThan, seven]],
    [W, [seven, plus, wave, period, seven]],
    [W, [open, wave, period, seven, close, plus, seven]],
    [D, [move, velocity, open, wave, close, period, seven]],
    [D, [move, velocity, wave, period, seven, forward]],
    [D, [move, velocity, wave, forward, period, seven]],
    [W, [jitter, plus, seven, greaterThan, seven]],
    [W, [jitter, seven, greaterThan, seven]],
    [D, [move, velocity, jitter, seven]],
    [D, [spin, jitter, seven]],
    [D, [spin, jitter, seven, seven]],
    [D, [spin, jitter, left, seven]],
    [D, [spin, open, jitter, close, seven]],
    // The samples with a parameter that declares optionalValue; the first holds an
    // actuator after the first expression, which the parser rejects as a second expression.
    [D, [moveOv, velocity, spin, seven]],
    [D, [moveOv, velocity, jitter]],
    [W, [waveOv, period, greaterThan, seven]],
    [D, [moveOv, velocity, waveOv, period, forward]],
    [D, [spin, waveOv, period, seven]],
    // Lone words on an inline sensor, with and without optionalValue: before an
    // infix operator, a closing parenthesis, an enclosing call's modifier, a
    // parameter word and an actuator.
    [W, [wave, period, greaterThan, seven]],
    [W, [open, wave, period, close, plus, seven]],
    [W, [open, waveOv, period, close, plus, seven]],
    [D, [move, velocity, wave, period, forward]],
    [D, [move, velocity, waveOv, period, period, seven]],
    [D, [move, velocity, waveOv, period, spin, seven]],
    [D, [spin, wave, period, left]],
    [D, [spin, waveOv, period, left]],
    [W, [t.sweepSensor, wave, period, t.softMod]],
    [W, [t.sweepSensor, waveOv, period, t.softMod]],
    [W, [not, t.sweepSensor, wave, period, or, t.boolLit]],
    [W, [not, t.sweepSensor, waveOv, period, or, t.boolLit]],
    // Lone words on a statement-level sensor and on an actuator.
    [W, [open, tally, t.paceParam, greaterThan, seven, close]],
    [W, [open, tally, t.paceParam, close, greaterThan, seven]],
    [W, [t.sweepSensor, tally, t.reachParam, t.softMod]],
    [W, [t.sweepSensor, tally, t.paceParam, t.softMod]],
    [D, [move, velocity, forward]],
    [D, [moveOv, velocity, forward]],
    [D, [move, velocity, period, seven]],
    [D, [moveOv, velocity, period, seven]],
    // An inline sensor requiring a parameter, with and without it: at the head,
    // nested in an actuator and in a statement-level sensor, and as a right operand.
    [W, [crest, period, seven, greaterThan, seven]],
    [D, [move, velocity, crest, period, seven, forward]],
    [D, [move, velocity, crest, forward]],
    [W, [seven, greaterThan, crest, period, seven]],
    [W, [t.sweepSensor, crest, period, seven]],
    // Nested statement-level sensors: an inner sensor with its own modifier,
    // parameter and bare value, three calls deep, under one and two prefix
    // operators, inside a group, and as the right operand in a bare value.
    [W, [t.sweepSensor, tally, left, t.reachParam, seven, seven]],
    [W, [t.sweepSensor, tally, tally, seven, t.softMod]],
    [W, [not, t.sweepSensor, tally, seven, t.softMod]],
    [W, [not, not, t.sweepSensor, tally, seven]],
    [W, [open, t.sweepSensor, tally, seven, t.softMod, close]],
    [W, [t.sweepSensor, open, tally, seven, close]],
    [W, [t.sweepSensor, seven, plus, tally, seven]],
    // An inner and an enclosing call declaring the same word.
    [D, [move, velocity, wave, period, seven, period, seven]],
    [W, [t.sweepSensor, tally, t.reachParam, seven, t.reachParam, seven]],
    // A struct value of a parameter.
    [D, [t.glideActuator, t.reachParam, t.vecVar, t.accX]],
    [D, [t.driveActuator, seven, t.drivePower, t.vecVar, t.accX]],
    [D, [t.towActuator, t.reachParam, t.vecVar, t.accX]],
    // A complete inline call with an argument slot at the head of a WHEN side.
    [W, [locate, seven]],
    [W, [open, locate, seven, close, t.accX]],
    // Statement-level sensors, struct values, and calls standing as operands and
    // bare values: a right operand of a logical operator that does not take the
    // sensor's result, a bare value under two prefix operators, a struct bare value
    // under a prefix operator, a bare value directly and inside a group, a lone
    // word, an actuator's bare value, and an inline sensor as one.
    [W, [t.boolLit, and, t.gaugeSensor, seven]],
    [W, [not, not, t.sweepSensor, seven]],
    [W, [not, t.sweepSensor, t.vecVar]],
    [W, [t.sweepSensor, t.gaugeSensor]],
    [W, [t.sweepSensor, open, t.gaugeSensor]],
    [W, [t.gaugeSensor, t.paceParam]],
    [D, [spin, seven]],
    [D, [t.towActuator, jitter]],
    // A struct value converting to its slot's type, as a nested call's bare value.
    [W, [seven, plus, t.relaySensor, t.sigVar, greaterThan, seven]],
    [W, [seven, plus, t.relaySensor, t.sigVar, left]],
    [W, [open, t.relaySensor, t.sigVar, close]],
    [W, [t.sweepSensor, t.relaySensor, t.sigVar, left]],
    [D, [spin, t.relaySensor, t.sigVar, left]],
    // A struct-valued call taking an argument before the accessor that reads its
    // result: a bare value inside a group the accessor reads, standing as a bare
    // value, a right operand and an assigned value; a modifier; a lone word of a
    // parameter that declares optionalValue; and a struct variable inside a group.
    [W, [t.sweepSensor, open, locate, seven, close, t.accX]],
    [W, [seven, plus, open, locate, seven, close, t.accX]],
    [D, [t.numVar, op(CoreOpId.Assign), open, locate, seven, close, t.accX]],
    [W, [t.sweepSensor, t.gaugeSensor, t.softMod, t.accX]],
    [W, [t.sweepSensor, t.gaugeSensor, t.paceParam, t.accX]],
    [W, [t.sweepSensor, open, t.vecVar, close, t.accX]],
    // Nested calls whose specs are a choice of two bare types, a sequence, a
    // bounded repeat, and a conditional on a named modifier, nested in a
    // statement-level sensor's or an actuator's argument, or standing as an operand.
    [W, [t.sweepSensor, t.pickSensor, t.strLit]],
    [W, [seven, plus, t.chainSensor, seven, left]],
    [W, [t.sweepSensor, t.tickSensor, seven, seven]],
    [D, [move, velocity, t.cueSensor, left, period]],
    // An assignment whose value holds a nested call.
    [D, [t.numVar, op(CoreOpId.Assign), jitter, wave]],
    // A group inside an argument value inside a group.
    [W, [open, t.sweepSensor, jitter, open, seven, close]],
  ];
  const slug = (tile: IBrainTileDef) =>
    tile === open
      ? "open"
      : tile === close
        ? "close"
        : tileName(tile)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-");
  const entries: CorpusEntry[] = [];
  const named = new Set<string>();
  for (const [side, tiles] of sides) {
    for (let k = 1; k <= tiles.length; k++) {
      const prefix = tiles.slice(0, k);
      const name = `open-call-${sideName(side)}-${prefix.map(slug).join("-")}`;
      if (named.has(name)) continue;
      named.add(name);
      entries.push({ ...sideEntry(name, side, prefix, side === W ? [t.beepActuator] : []), appendOnly: true });
    }
  }
  return entries;
}

// ---- Positions ----

interface Position {
  key: string;
  /** Stable identity of the enclosing (brain, rule) pair, for memoization. */
  ruleKey: string;
  brain: BrainDef;
  rule: IBrainRuleDef;
  side: RuleSide;
  /** Tile index being replaced, or undefined for append-at-tail. */
  replaceIndex?: number;
}

function sideName(side: RuleSide): string {
  return side === RuleSide.When ? "when" : "do";
}

function enumeratePositions(entry: CorpusEntry): Position[] {
  const brain = entry.build();
  const positions: Position[] = [];
  const walkRule = (rule: IBrainRuleDef, path: string) => {
    const ruleKey = `${entry.name}/${path}`;
    for (const side of [RuleSide.When, RuleSide.Do]) {
      const tiles = rule.side(side).tiles();
      positions.push({ key: `${ruleKey}/${sideName(side)}/append`, ruleKey, brain, rule, side });
      if (entry.appendOnly === true) continue;
      for (let i = 0; i < tiles.size(); i++) {
        positions.push({
          key: `${ruleKey}/${sideName(side)}/replace@${i}`,
          ruleKey,
          brain,
          rule,
          side,
          replaceIndex: i,
        });
      }
    }
    const children = rule.children();
    for (let i = 0; i < children.size(); i++) {
      walkRule(children.get(i), `${path}/${i}`);
    }
  };
  const pages = brain.pages();
  for (let p = 0; p < pages.size(); p++) {
    const rules = pages.get(p).children();
    for (let r = 0; r < rules.size(); r++) {
      walkRule(rules.get(r), `${p}-${r}`);
    }
  }
  return positions;
}

/**
 * The position `slot` names in the first rule of `entry`'s first page, such as
 * `do/append` or `when/replace@1`. Fails the test when the rule has no such
 * position.
 */
function positionAt(entry: CorpusEntry, slot: string): Position {
  const key = `${entry.name}/0-0/${slot}`;
  const pos = enumeratePositions(entry).find((p) => p.key === key);
  assert.ok(pos !== undefined, `${entry.name} has the position ${slot}`);
  return pos;
}

// ---- InsertionContext derivation ----

/**
 * The picker's context for the position, built as the editor builds it: by
 * `buildInsertionContext` over the side's tiles, with the capabilities and
 * output keys of the whole rule hierarchy.
 */
function deriveContext(pos: Position): InsertionContext {
  return buildInsertionContext({
    side: pos.side,
    ruleDef: pos.rule,
    replaceTileIndex: pos.replaceIndex,
    availableCapabilities: collectRuleHierarchyCapabilities(pos.rule),
    availableOutputKeys: collectRuleHierarchyOutputKeys(pos.rule),
    existingTiles: pos.rule.side(pos.side).tiles(),
  });
}

// ---- Compiler oracle ----

type Verdict = "complete" | "incomplete" | "invalid";

/** Parse diagnostics that mean "the expression is unfinished", not "wrong". */
const INCOMPLETENESS_CODES = new Set<number>([
  ParseDiagCode.ExpectedExpressionFoundEOF,
  ParseDiagCode.ExpectedExpressionInSubExpr,
  ParseDiagCode.ActionCallParseFailure,
  ParseDiagCode.ExpectedClosingParen,
]);

function catalogList(): List<ITileCatalog> {
  return List.from([services.edit.tiles]);
}

interface SideVerdict {
  verdict: Verdict;
  /** True when the parse carried no conversion diagnostics. */
  conversionFree: boolean;
  /** True when the parse carried no diagnostic and type checking rejected the side. */
  typeRejected: boolean;
}

const verdictMemo = new Map<string, SideVerdict>();

function tileListKey(tiles: ReadonlyList<IBrainTileDef>): string {
  let key = "";
  for (let i = 0; i < tiles.size(); i++) {
    key += `${tiles.get(i).tileId};`;
  }
  return key;
}

/**
 * Output identity keys visible to one side of a rule from the rest of the
 * hierarchy: the rule's other side plus every ancestor rule's WHEN and DO
 * sides. The judged side's own providers are collected by parseRule from the
 * tile list itself.
 */
function hierarchyProvidedKeysFor(rule: IBrainRuleDef, judgedSide: RuleSide): UniqueSet<string> {
  const keys = new UniqueSet<string>();
  const otherSide = judgedSide === RuleSide.When ? RuleSide.Do : RuleSide.When;
  collectProvidedOutputKeys(rule.side(otherSide).tiles(), keys);
  let ancestor = rule.ancestor();
  while (ancestor) {
    collectProvidedOutputKeys(ancestor.when().tiles(), keys);
    collectProvidedOutputKeys(ancestor.do().tiles(), keys);
    ancestor = ancestor.ancestor();
  }
  return keys;
}

/**
 * Capability bits visible to one side of a rule from the rest of the
 * hierarchy: the rule's other side plus every ancestor rule's WHEN and DO
 * sides. The judged side's own providers are collected by parseRule from the
 * tile list itself.
 */
function hierarchyCapabilitiesFor(rule: IBrainRuleDef, judgedSide: RuleSide): BitSet {
  let caps = new BitSet();
  const otherSide = judgedSide === RuleSide.When ? RuleSide.Do : RuleSide.When;
  caps = collectProvidedCapabilities(rule.side(otherSide).tiles(), caps);
  let ancestor = rule.ancestor();
  while (ancestor) {
    caps = collectProvidedCapabilities(ancestor.when().tiles(), caps);
    caps = collectProvidedCapabilities(ancestor.do().tiles(), caps);
    ancestor = ancestor.ancestor();
  }
  return caps;
}

/**
 * The WHEN-result type available to tiles on one side of a rule, derived from
 * the live rule tree the same way the picker and the compiler derive it.
 */
function whenResultAvailableFor(rule: IBrainRuleDef, side: RuleSide): TypeId | undefined {
  return availableWhenResultType(rule, side, services.edit.operatorOverloads, services.shared.conversions);
}

/** Stable memo-key text for a capability set: its set bit indices. */
function bitSetKey(bits: BitSet): string {
  if (bits.isEmpty()) return "";
  let key = "";
  const msb = bits.msb();
  for (let b = 0; b <= msb; b++) {
    if (bits.get(b) === 1) key += `${b},`;
  }
  return key;
}

/**
 * What the rest of the rule hierarchy supplies to one judged side of a rule:
 * the provided output keys, capability bits, and available WHEN-result type
 * the output-provider, capability-requirement, and WHEN-result checks read.
 */
interface SideScope {
  providedKeys: UniqueSet<string>;
  hierarchyCaps: BitSet;
  whenResult: TypeId | undefined;
  /** Memo-key text identifying the three values. */
  key: string;
}

/** The scope of `side` of `rule`, read from the rule tree as it stands. */
function sideScope(rule: IBrainRuleDef, side: RuleSide): SideScope {
  const providedKeys = hierarchyProvidedKeysFor(rule, side);
  const hierarchyCaps = hierarchyCapabilitiesFor(rule, side);
  const whenResult = whenResultAvailableFor(rule, side);
  const key = `${providedKeys.toArray().sort().join(",")}|${bitSetKey(hierarchyCaps)}|wr:${whenResult ?? ""}`;
  return { providedKeys, hierarchyCaps, whenResult, key };
}

const positionScopes = new WeakMap<Position, SideScope>();

/** The scope of the position's side, read on first use from the corpus brain as built. */
function positionScope(pos: Position): SideScope {
  let scope = positionScopes.get(pos);
  if (scope === undefined) {
    scope = sideScope(pos.rule, pos.side);
    positionScopes.set(pos, scope);
  }
  return scope;
}

/**
 * Parse + type-check verdict for one side's tile list, judged in isolation
 * (the other side does not constrain what the inserted tile may be) under the
 * scope the rest of the hierarchy supplies.
 * "complete" means no diagnostics beyond informational conversions;
 * "incomplete" means only unfinished-expression diagnostics were produced
 * (type diagnostics are ignored: the unfinished tail cannot type-check, so
 * acceptance is decided by the completion search instead);
 * "invalid" means a structural or type error was reported.
 */
function sideVerdict(tiles: ReadonlyList<IBrainTileDef>, side: RuleSide, scope: SideScope): SideVerdict {
  const { providedKeys, hierarchyCaps, whenResult } = scope;
  const key = `${side}|${scope.key}|${tileListKey(tiles)}`;
  const memoized = verdictMemo.get(key);
  if (memoized !== undefined) return memoized;

  const empty = List.empty<IBrainTileDef>();
  const result =
    side === RuleSide.When
      ? parseRule(
          tiles,
          empty,
          catalogList(),
          services.shared.conversions,
          services.runtime.types,
          services.app.localizer,
          providedKeys,
          hierarchyCaps,
          whenResult,
          services.edit.operatorOverloads
        )
      : parseRule(
          empty,
          tiles,
          catalogList(),
          services.shared.conversions,
          services.runtime.types,
          services.app.localizer,
          providedKeys,
          hierarchyCaps,
          whenResult,
          services.edit.operatorOverloads
        );
  let verdict: Verdict = "complete";
  for (let i = 0; i < result.parseResult.diags.size(); i++) {
    const code = result.parseResult.diags.get(i).code as number;
    if (INCOMPLETENESS_CODES.has(code)) {
      if (verdict === "complete") verdict = "incomplete";
    } else {
      verdict = "invalid";
      break;
    }
  }
  let conversionFree = true;
  const parseClean = verdict === "complete";
  if (verdict === "complete") {
    for (let i = 0; i < result.typeInfo.diags.size(); i++) {
      const code = result.typeInfo.diags.get(i).code as number;
      if (code === TypeDiagCode.DataTypeConverted) {
        conversionFree = false;
      } else {
        verdict = "invalid";
        break;
      }
    }
  }
  const sv: SideVerdict = {
    verdict,
    conversionFree: verdict === "complete" && conversionFree,
    typeRejected: parseClean && verdict === "invalid",
  };
  verdictMemo.set(key, sv);
  return sv;
}

/**
 * Terminal tiles used to extend an unfinished insertion: one value of each
 * primitive type, the nil literal, the struct variables, the probe accessors
 * (a struct value may await its accessor), and the close paren. An accessor is
 * tried only where `completionStepAllowed` lets it follow.
 */
function completionKit(): IBrainTileDef[] {
  const closeParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
  const nilLit = services.edit.tiles.get(mkLiteralTileId(CoreTypeIds.Nil, "nil"))!;
  return [
    probeTiles.numLit,
    probeTiles.strLit,
    probeTiles.boolLit,
    nilLit,
    probeTiles.vecVar,
    probeTiles.rawVar,
    probeTiles.sigVar,
    probeTiles.accX,
    probeTiles.accLabel,
    probeTiles.accRawX,
    probeTiles.accSigX,
    closeParen,
  ];
}

/**
 * Whether `tile` can end a group or a call, so that an accessor directly after
 * it can read that group or call: a closing parenthesis, a modifier, or a
 * parameter word.
 */
function endsGroupOrCall(tile: IBrainTileDef): boolean {
  return (
    tile.kind === "modifier" ||
    tile.kind === "parameter" ||
    tile.tileId === mkControlFlowTileId(CoreControlFlowId.CloseParen)
  );
}

/**
 * Whether `next` may follow `prev` in a completion: an accessor follows only a
 * tile producing its own struct type or a tile that can end a group or a call
 * (see `endsGroupOrCall`); any other tile follows anything.
 */
function completionStepAllowed(prev: IBrainTileDef | undefined, next: IBrainTileDef): boolean {
  if (next.kind !== "accessor") return true;
  if (prev === undefined) return false;
  return endsGroupOrCall(prev) || getTileOutputType(prev) === (next as BrainTileAccessorDef).structTypeId;
}

const pipelineMemo = new Map<string, boolean>();

/** Visit every rule side in the brain, walking pages and child rules. */
function forEachRuleSide(brain: BrainDef, visit: (rule: IBrainRuleDef, side: RuleSide) => void): void {
  const walkRule = (rule: IBrainRuleDef) => {
    visit(rule, RuleSide.When);
    visit(rule, RuleSide.Do);
    const children = rule.children();
    for (let i = 0; i < children.size(); i++) walkRule(children.get(i));
  };
  const pages = brain.pages();
  for (let p = 0; p < pages.size(); p++) {
    const rules = pages.get(p).children();
    for (let r = 0; r < rules.size(); r++) walkRule(rules.get(r));
  }
}

/**
 * A complete WHEN side whose WHEN result has type `resultType`: one value tile
 * of the completion kit, judged complete as the WHEN side of `rule`.
 */
function standInWhenSide(rule: IBrainRuleDef, resultType: TypeId): List<IBrainTileDef> {
  for (const tile of completionKit()) {
    if (tile.kind === "accessor" || getTileOutputType(tile) !== resultType) continue;
    const standIn = List.from([tile]);
    if (sideVerdict(standIn, RuleSide.When, sideScope(rule, RuleSide.When)).verdict === "complete") return standIn;
  }
  return assert.fail(`no completion-kit value of type ${resultType} makes a complete WHEN side`);
}

/**
 * Full compile + link + treeshake acceptance for the position's brain with
 * the mutated side applied, catching codegen- and link-level rejections.
 * Every other rule side that does not parse complete -- captured mid-edit, or
 * with its output provider removed by the probe -- is temporarily replaced:
 * its diagnostic belongs to that side, not to the inserted tile, so it must
 * not veto the probe. A WHEN side producing a WHEN result is replaced by a
 * complete side producing the same WHEN-result type (see `standInWhenSide`);
 * the stand-in provides none of the replaced side's output keys or
 * capabilities. Any other side is cleared. Replacing repeats until stable,
 * since a replaced side also stops providing output keys.
 */
function pipelineAccepts(pos: Position, mutated: ReadonlyList<IBrainTileDef>): boolean {
  const key = `${pos.ruleKey}|${sideName(pos.side)}|${tileListKey(mutated)}`;
  const memoized = pipelineMemo.get(key);
  if (memoized !== undefined) return memoized;

  const tileSet = pos.rule.side(pos.side);
  const original = copyTiles(tileSet.tiles());
  setSideTiles(tileSet, mutated);

  const replacedSides: Array<{ set: IBrainTileSet; original: List<IBrainTileDef> }> = [];
  let changed = true;
  while (changed) {
    changed = false;
    forEachRuleSide(pos.brain, (rule, side) => {
      if (rule === pos.rule && side === pos.side) return;
      const set = rule.side(side);
      if (set.tiles().size() === 0) return;
      if (sideVerdict(set.tiles(), side, sideScope(rule, side)).verdict !== "complete") {
        replacedSides.push({ set, original: copyTiles(set.tiles()) });
        const whenResult =
          side === RuleSide.When
            ? getRuleWhenResultType(rule, services.edit.operatorOverloads, services.shared.conversions)
            : undefined;
        setSideTiles(set, whenResult === undefined ? List.empty<IBrainTileDef>() : standInWhenSide(rule, whenResult));
        changed = true;
      }
    });
  }

  const result = runBrainLinkPipeline(
    pos.brain,
    {
      catalogs: catalogList(),
      actionResolver: services.runtime.actions,
      typeRegistry: services.runtime.types,
    },
    services.shared.conversions
  );
  let accepted = result.program !== undefined;
  if (accepted) {
    for (let i = 0; i < result.diagnostics.size(); i++) {
      const diag: BrainBuildDiagnostic = result.diagnostics.get(i);
      if (diag.severity === "error") {
        accepted = false;
        break;
      }
    }
  }

  setSideTiles(tileSet, original);
  for (let i = replacedSides.length - 1; i >= 0; i--) setSideTiles(replacedSides[i].set, replacedSides[i].original);

  pipelineMemo.set(key, accepted);
  return accepted;
}

function setSideTiles(tileSet: IBrainTileSet, tiles: ReadonlyList<IBrainTileDef>): void {
  while (tileSet.tiles().size() > 0) tileSet.removeTileAtIndex(0);
  for (let i = 0; i < tiles.size(); i++) __test__appendTile(tileSet, tiles.get(i));
}

function copyTiles(tiles: ReadonlyList<IBrainTileDef>): List<IBrainTileDef> {
  const copy = List.empty<IBrainTileDef>();
  for (let i = 0; i < tiles.size(); i++) copy.push(tiles.get(i));
  return copy;
}

/** Builds the mutated tile list for inserting `tile` at the position. */
function mutatedSide(pos: Position, tile: IBrainTileDef): List<IBrainTileDef> {
  const tiles = pos.rule.side(pos.side).tiles();
  const mutated = List.empty<IBrainTileDef>();
  for (let i = 0; i < tiles.size(); i++) {
    mutated.push(pos.replaceIndex === i ? tile : tiles.get(i));
  }
  if (pos.replaceIndex === undefined) mutated.push(tile);
  return mutated;
}

interface Acceptance {
  status: "complete" | "incomplete" | "rejected";
  /** True when some accepted parse of the insertion carries no conversion diagnostic. */
  conversionFree: boolean;
}

/** What `listAccepted` finds for one side tile list. */
interface ListJudgement {
  /** True when the list, or the list with its unclosed parens drained, is accepted. */
  ok: boolean;
  /** True when the accepted parse carried no conversion diagnostic. */
  conversionFree: boolean;
  /** True when the list as it stands parses with unfinished-expression diagnostics only. */
  unfinished: boolean;
  /**
   * True when the list as it stands parses with no diagnostic and type
   * checking rejects it, as a struct value awaiting its accessor at the end.
   */
  typeRejected: boolean;
}

/**
 * Whether the side tile list, possibly after draining any unclosed parens
 * with close-paren tiles, parses complete; the pipeline then confirms it.
 * Also reports whether the list as it stands parses unfinished.
 */
function listAccepted(pos: Position, list: List<IBrainTileDef>): ListJudgement {
  const scope = positionScope(pos);
  let v = sideVerdict(list, pos.side, scope);
  const unfinished = v.verdict === "incomplete";
  const typeRejected = v.typeRejected;
  if (unfinished) {
    const depth = countUnclosedParens(list);
    if (depth > 0) {
      const closeParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
      const drained = copyTiles(list);
      for (let i = 0; i < depth; i++) drained.push(closeParen);
      v = sideVerdict(drained, pos.side, scope);
      if (v.verdict === "complete" && pipelineAccepts(pos, drained)) {
        return { ok: true, conversionFree: v.conversionFree, unfinished, typeRejected };
      }
      return { ok: false, conversionFree: false, unfinished, typeRejected };
    }
  }
  if (v.verdict === "complete" && pipelineAccepts(pos, list)) {
    return { ok: true, conversionFree: v.conversionFree, unfinished, typeRejected };
  }
  return { ok: false, conversionFree: false, unfinished, typeRejected };
}

/** Whether a tile of `list` produces `type`. */
function producesType(list: ReadonlyList<IBrainTileDef>, type: TypeId): boolean {
  for (let i = 0; i < list.size(); i++) {
    if (getTileOutputType(list.get(i)) === type) return true;
  }
  return false;
}

/** Whether a tile of `list` produces a struct type that an accessor of the completion kit reads. */
function producesAccessorStruct(list: ReadonlyList<IBrainTileDef>): boolean {
  return completionKit().some(
    (tile) => tile.kind === "accessor" && producesType(list, (tile as BrainTileAccessorDef).structTypeId)
  );
}

/**
 * The named parameter and modifier tiles declared by the action calls standing
 * in `tiles`, each once.
 */
function argumentWordsOf(tiles: ReadonlyList<IBrainTileDef>): IBrainTileDef[] {
  const words = new Map<string, IBrainTileDef>();
  for (let i = 0; i < tiles.size(); i++) {
    const tile = tiles.get(i);
    if (!isActionTileDef(tile)) continue;
    const argSlots = tile.action.callDef.argSlots;
    for (let s = 0; s < argSlots.size(); s++) {
      const slot = argSlots.get(s);
      if (!isDeclaredArgSlot(slot) || slot.argSpec.anonymous) continue;
      words.set(slot.argSpec.tileId, services.edit.tiles.get(slot.argSpec.tileId)!);
    }
  }
  return [...words.values()];
}

/**
 * Adds to `ids` the tile id of each named argument `spec` requires: an `arg`
 * that is not anonymous and not declared `required: false`, outside every
 * `optional` and every `repeat` without a positive `min`, in any option of a
 * `choice` and either branch of a `conditional`.
 */
function collectRequiredWordIds(spec: BrainActionCallSpec, ids: Set<string>): void {
  switch (spec.type) {
    case "arg":
      if (spec.anonymous !== true && spec.required !== false) ids.add(spec.tileId);
      return;
    case "seq":
    case "bag":
      for (const item of spec.items) collectRequiredWordIds(item, ids);
      return;
    case "choice":
      for (const option of spec.options) collectRequiredWordIds(option, ids);
      return;
    case "repeat":
      if ((spec.min ?? 0) > 0) collectRequiredWordIds(spec.item, ids);
      return;
    case "conditional":
      collectRequiredWordIds(spec.then, ids);
      if (spec.else !== undefined) collectRequiredWordIds(spec.else, ids);
      return;
    case "optional":
      return;
  }
}

/**
 * The tile runs that give the action call `tile` one of its required argument
 * words: a required modifier alone, and a required parameter word followed by
 * each value tile of the completion kit as its value. Empty for a tile that is
 * not an action call.
 */
function requiredArgumentRuns(tile: IBrainTileDef): IBrainTileDef[][] {
  if (!isActionTileDef(tile)) return [];
  const ids = new Set<string>();
  collectRequiredWordIds(tile.action.callDef.callSpec, ids);
  const values = completionKit().filter((kitTile) => kitTile.kind !== "accessor" && kitTile.kind !== "controlFlow");
  const runs: IBrainTileDef[][] = [];
  for (const id of ids) {
    const word = services.edit.tiles.get(id)!;
    if (word.kind === "parameter") {
      for (const value of values) runs.push([word, value]);
    } else {
      runs.push([word]);
    }
  }
  return runs;
}

/** Running result of a completion search. */
interface CompletionSearch {
  /** True when some witness was accepted. */
  accepted: boolean;
  /** True when some accepted witness carried no conversion diagnostic. */
  conversionFree: boolean;
}

/**
 * Calls `visit` on `list` with one tile of `kit` placed at index `at`, and
 * with a second kit tile behind the first where `visit` reports the list with
 * the first as unfinished. Where the first ends a group or a call (see
 * `endsGroupOrCall`) and `visit` reports the list as failing type checking
 * only, an accessor reading a struct a tile of the list produces is tried
 * behind it. `at` of undefined places the tiles at the end of the list. Only
 * a kit tile `completionStepAllowed` lets follow the tile before it is placed.
 * Stops once `search` holds an accepted conversion-free witness. `list` is
 * restored before returning.
 */
function withCompletions(
  list: List<IBrainTileDef>,
  at: number | undefined,
  kit: readonly IBrainTileDef[],
  search: CompletionSearch,
  visit: (list: List<IBrainTileDef>) => ListJudgement
): void {
  const index = at ?? list.size();
  const preceding = index > 0 ? list.get(index - 1) : undefined;
  for (const first of kit) {
    if (search.accepted && search.conversionFree) return;
    if (!completionStepAllowed(preceding, first)) continue;
    list.insert(index, first);
    const { unfinished, typeRejected } = visit(list);
    if (unfinished || (typeRejected && endsGroupOrCall(first))) {
      for (const second of kit) {
        if (search.accepted && search.conversionFree) break;
        const readsGroupOrCall =
          second.kind === "accessor" && producesType(list, (second as BrainTileAccessorDef).structTypeId);
        if (!unfinished && !readsGroupOrCall) continue;
        if (!completionStepAllowed(first, second)) continue;
        list.insert(index + 1, second);
        visit(list);
        list.remove(index + 1);
      }
    }
    list.remove(index);
  }
}

/**
 * Compiler-side acceptance of the side tile list `mutated`: "complete" when it
 * is accepted as it stands, "incomplete" when some completion tried is
 * accepted, "rejected" otherwise. A completion places at index `afterAt` up to
 * two completion-kit tiles or one run of `requiredArgumentRuns` for the tile
 * before `afterAt`, and up to two end tiles drawn from the kit and the argument
 * words of the calls on the side (see `withCompletions` for which second tiles
 * and accessors are tried). End tiles follow tiles placed at `afterAt` where
 * the list so far parses unfinished, or fails type checking alone while a tile
 * of it produces a struct a kit accessor reads.
 */
function listAcceptance(pos: Position, mutated: List<IBrainTileDef>, afterAt: number): Acceptance {
  const direct = sideVerdict(mutated, pos.side, positionScope(pos));
  if (direct.verdict === "complete") {
    return pipelineAccepts(pos, mutated)
      ? { status: "complete", conversionFree: direct.conversionFree }
      : { status: "rejected", conversionFree: false };
  }

  const search: CompletionSearch = { accepted: false, conversionFree: false };
  const judgement = (list: List<IBrainTileDef>): ListJudgement => {
    const judged = listAccepted(pos, list);
    if (judged.ok) {
      search.accepted = true;
      search.conversionFree = search.conversionFree || judged.conversionFree;
    }
    return judged;
  };
  const afterKit = completionKit();
  const endKit = afterKit.concat(argumentWordsOf(mutated));
  const continueAtEnd = (list: List<IBrainTileDef>): ListJudgement => {
    const judged = judgement(list);
    if (judged.unfinished || (judged.typeRejected && producesAccessorStruct(list))) {
      withCompletions(list, undefined, endKit, search, judgement);
    }
    return judged;
  };

  // The list with its unclosed groups closed, end tiles alone, kit tiles at
  // `afterAt` with end tiles behind them, and each required argument run with end tiles behind it.
  judgement(mutated);
  withCompletions(mutated, undefined, endKit, search, judgement);
  withCompletions(mutated, afterAt, afterKit, search, continueAtEnd);
  for (const run of requiredArgumentRuns(mutated.get(afterAt - 1))) {
    if (search.accepted && search.conversionFree) break;
    for (let i = 0; i < run.length; i++) mutated.insert(afterAt + i, run[i]);
    continueAtEnd(mutated);
    for (let i = 0; i < run.length; i++) mutated.remove(afterAt);
  }
  return search.accepted
    ? { status: "incomplete", conversionFree: search.conversionFree }
    : { status: "rejected", conversionFree: false };
}

/**
 * Compiler-side acceptance of inserting `tile` at the position, with
 * completions tried directly after the inserted tile (a prefix operator or a
 * struct value needs its continuation there, and an inserted call its
 * required argument words) and at the end of the side (an
 * open group, a trailing operator, or a call missing a required argument is
 * finished there).
 *
 * An inserted open paren gets a second witness with its group seeded closed
 * (`( 7 )`): the group alone consumes the two tiles tried after the insertion.
 */
function insertionAcceptance(pos: Position, tile: IBrainTileDef): Acceptance {
  const mutated = mutatedSide(pos, tile);
  const afterTile = (pos.replaceIndex ?? mutated.size() - 1) + 1;
  const direct = listAcceptance(pos, mutated, afterTile);
  if (direct.status !== "rejected") return direct;
  if (tile.tileId === mkControlFlowTileId(CoreControlFlowId.OpenParen)) {
    const closeParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
    const seeded = mutatedSide(pos, tile);
    seeded.insert(afterTile, probeTiles.numLit);
    seeded.insert(afterTile + 1, closeParen);
    return listAcceptance(pos, seeded, afterTile + 2);
  }
  return direct;
}

// ---- Normalization rules ----
//
// Each rule names a legitimate asymmetry between the picker's offer set and
// raw compiler acceptance, with a one-line justification tied to the picker's
// documented model. A rule returning true means "this non-offer / offer needs
// no finding". Anything not covered by a rule is a discrepancy.

/** Hidden and deprecated tiles are excluded from every offer set by contract. */
function hiddenFiltered(tile: IBrainTileDef): boolean {
  return tile.hidden === true || tile.deprecated === true;
}

/** Factory tiles never land in a tile list: picking one instantiates a concrete variable/literal tile in the editor. */
function factoryInstantiatesOnInsert(tile: IBrainTileDef): boolean {
  return tile.kind === "factory";
}

/**
 * Whether `tile` is the nil literal and, in the parse of the side with it
 * placed at `pos`, it is not the whole value of an argument of an action call
 * (a bare value's expression, or a parameter's value), not the right operand
 * of an equal-to or not-equal-to operation, and not the whole value of an
 * assignment.
 */
function nilOutsideArgumentEqualityAndAssignmentValues(tile: IBrainTileDef, pos: Position): boolean {
  if (tile.kind !== "literal" || (tile as BrainTileLiteralDef).valueType !== CoreTypeIds.Nil) return false;
  const index = pos.replaceIndex ?? pos.rule.side(pos.side).tiles().size();
  const isPlacedNil = (expr: Expr | undefined) => expr?.kind === "literal" && expr.span.from === index;
  const exprs = parsedExprs(pos.side, mutatedSide(pos, tile));
  for (let i = 0; i < exprs.size(); i++) {
    const expr = exprs.get(i);
    if (expr.kind === "actuator" || expr.kind === "sensor") {
      for (let a = 0; a < expr.anons.size(); a++) {
        if (isPlacedNil(expr.anons.get(a).expr)) return false;
      }
      for (let p = 0; p < expr.parameters.size(); p++) {
        const word = expr.parameters.get(p).expr;
        if (word.kind === "parameter" && isPlacedNil(word.value)) return false;
      }
    }
    if (
      expr.kind === "binaryOp" &&
      (expr.operator.op.id === CoreOpId.EqualTo || expr.operator.op.id === CoreOpId.NotEqualTo) &&
      isPlacedNil(expr.right)
    ) {
      return false;
    }
    if (expr.kind === "assignment" && isPlacedNil(expr.value)) return false;
  }
  return true;
}

/** Every expression the parser builds for `tiles` standing alone on `side`, nested expressions included. */
function parsedExprs(side: RuleSide, tiles: ReadonlyList<IBrainTileDef>): ReadonlyList<Expr> {
  const empty = List.empty<IBrainTileDef>();
  const result =
    side === RuleSide.When
      ? parseRule(
          tiles,
          empty,
          catalogList(),
          services.shared.conversions,
          services.runtime.types,
          services.app.localizer
        )
      : parseRule(
          empty,
          tiles,
          catalogList(),
          services.shared.conversions,
          services.runtime.types,
          services.app.localizer
        );
  return result.parseResult.nodes.values();
}

/**
 * Replacing the head tile of an action call that holds arguments treats the
 * position as an expression start by design; the stale call args left behind
 * re-parse as recovery for the user to fix. The call may stand anywhere in the
 * side's expression: at its root, under an operator, or in an argument.
 */
function isCallHeadReplacement(pos: Position): boolean {
  if (pos.replaceIndex === undefined) return false;
  const exprs = parsedExprs(pos.side, pos.rule.side(pos.side).tiles());
  for (let i = 0; i < exprs.size(); i++) {
    const expr = exprs.get(i);
    if (expr.kind !== "actuator" && expr.kind !== "sensor") continue;
    if (expr.span.from === pos.replaceIndex && expr.span.to > expr.span.from + 1) return true;
  }
  return false;
}

/** Replacing a paren rewrites expression structure; the suffix re-parses as recovery by design (the picker's transparent-token fallthrough). */
function isParenReplacement(pos: Position): boolean {
  if (pos.replaceIndex === undefined) return false;
  const tile = pos.rule.side(pos.side).tiles().get(pos.replaceIndex);
  return tile.kind === "controlFlow";
}

/** Replacing the base of a field access is an expression start by design: the picker offers value tiles unrestricted there, and the stale accessor suffix re-parses as recovery for the user to fix. */
function isAccessorBaseReplacement(pos: Position): boolean {
  if (pos.replaceIndex === undefined) return false;
  const tiles = pos.rule.side(pos.side).tiles();
  return pos.replaceIndex + 1 < tiles.size() && tiles.get(pos.replaceIndex + 1).kind === "accessor";
}

/** True for tiles the picker offers as value-expression starts: value tiles and the open paren (a grouped value start). */
function isValueStartTile(tile: IBrainTileDef): boolean {
  return (
    tile.kind === "literal" ||
    tile.kind === "variable" ||
    tile.kind === "output" ||
    tile.kind === "sensor" ||
    tile.tileId === mkControlFlowTileId(CoreControlFlowId.OpenParen)
  );
}

/** Acceptance of the insertion judged on the prefix through the inserted tile only, for replacement shapes whose suffix legitimately breaks. */
function prefixAcceptance(pos: Position, tile: IBrainTileDef): Acceptance {
  const tiles = pos.rule.side(pos.side).tiles();
  const truncated = List.empty<IBrainTileDef>();
  const end = pos.replaceIndex ?? tiles.size();
  for (let i = 0; i < end; i++) truncated.push(tiles.get(i));
  truncated.push(tile);
  return listAcceptance(pos, truncated, truncated.size());
}

/** Actuators are excluded from value positions by design (they return Void); an actuator replacement accepted only by re-parsing the suffix into its call args is not an under-offer. */
function actuatorRescuedByReparse(tile: IBrainTileDef, pos: Position, acceptance: Acceptance): boolean {
  return tile.kind === "actuator" && pos.replaceIndex !== undefined && acceptance.status === "incomplete";
}

/**
 * Whether `spec` holds the argument whose tile id is `tileId` under a `seq`.
 * `underSeq` is true when `spec` itself stands under a `seq` of an enclosing
 * spec, and false for a call's top spec.
 */
function specPlacesUnderSeq(spec: BrainActionCallSpec, tileId: string, underSeq: boolean): boolean {
  switch (spec.type) {
    case "arg":
      return underSeq && spec.tileId === tileId;
    case "seq":
      return spec.items.some((item) => specPlacesUnderSeq(item, tileId, true));
    case "bag":
      return spec.items.some((item) => specPlacesUnderSeq(item, tileId, underSeq));
    case "choice":
      return spec.options.some((option) => specPlacesUnderSeq(option, tileId, underSeq));
    case "optional":
    case "repeat":
      return specPlacesUnderSeq(spec.item, tileId, underSeq);
    case "conditional":
      return (
        specPlacesUnderSeq(spec.then, tileId, underSeq) ||
        (spec.else !== undefined && specPlacesUnderSeq(spec.else, tileId, underSeq))
      );
  }
}

/** Whether a call in the parse of `tiles` on `side` records a bare argument whose first tile stands at `index`. */
function bareArgumentStartsAt(side: RuleSide, tiles: ReadonlyList<IBrainTileDef>, index: number): boolean {
  const exprs = parsedExprs(side, tiles);
  for (let i = 0; i < exprs.size(); i++) {
    const expr = exprs.get(i);
    if (expr.kind !== "actuator" && expr.kind !== "sensor") continue;
    for (let a = 0; a < expr.anons.size(); a++) {
      if (expr.anons.get(a).at === index) return true;
    }
  }
  return false;
}

/**
 * Named call-spec arg tiles under a `seq` are all offered whatever the
 * sequence's order (documented picker leniency); the parser enforces the
 * order. True when a call on the position's side places the named arg `tile`
 * under a `seq` and the compiler accepts the insertion once a bare argument
 * stands before the tile: one completion-kit tile placed directly before it
 * that the parser reads as a new bare argument, or the bare argument that
 * starts directly behind the tile, with the tile moved to a later index.
 *
 * The rule covers order between a bare argument and a named word only. It
 * does not cover order between two named words of a sequence, or a word
 * offered on a side whose named words already stand out of order; such an
 * offer is reported.
 */
function offeredOutOfSequenceOrder(tile: IBrainTileDef, pos: Position): boolean {
  if (tile.kind !== "modifier" && tile.kind !== "parameter") return false;
  const sideTiles = pos.rule.side(pos.side).tiles();
  let underSeq = false;
  for (let i = 0; i < sideTiles.size(); i++) {
    const sideTile = sideTiles.get(i);
    if (isActionTileDef(sideTile) && specPlacesUnderSeq(sideTile.action.callDef.callSpec, tile.tileId, false)) {
      underSeq = true;
    }
  }
  if (!underSeq) return false;

  const mutated = mutatedSide(pos, tile);
  const at = pos.replaceIndex ?? mutated.size() - 1;
  const preceding = at > 0 ? mutated.get(at - 1) : undefined;
  for (const earlier of completionKit()) {
    if (!completionStepAllowed(preceding, earlier)) continue;
    const led = copyTiles(mutated);
    led.insert(at, earlier);
    if (!bareArgumentStartsAt(pos.side, led, at)) continue;
    if (listAcceptance(pos, led, at + 2).status !== "rejected") return true;
  }
  for (let to = at + 1; to < mutated.size(); to++) {
    const moved = copyTiles(mutated);
    moved.remove(at);
    moved.insert(to, tile);
    if (!bareArgumentStartsAt(pos.side, moved, at)) continue;
    if (listAcceptance(pos, moved, to + 1).status !== "rejected") return true;
  }
  return false;
}

/** Operators are offered only with a direct (conversion-free) operand overload by design; the compiler converts operands. */
function operatorNeedsConversion(tile: IBrainTileDef, acceptance: Acceptance): boolean {
  return tile.kind === "operator" && !acceptance.conversionFree;
}

/**
 * Compiler acceptance of an accessor insertion: the compiler validates the
 * accessor/base pairing, so acceptance is the gate in both directions. An
 * accessor at a replacement position binds tighter than what it replaces and
 * legitimately re-parses the suffix, so prefix acceptance also counts there.
 */
function accessorInsertionAccepted(tile: IBrainTileDef, pos: Position): boolean {
  return (
    insertionAcceptance(pos, tile).status !== "rejected" ||
    (pos.replaceIndex !== undefined && prefixAcceptance(pos, tile).status !== "rejected")
  );
}

// ---- Discrepancy collection ----

interface Discrepancy {
  /** Position key: corpus entry, rule path, side, and `append` or `replace@<index>`. */
  position: string;
  direction: "under-offer" | "over-offer";
  /** Kind of the offered or missing tile. */
  tileKind: BrainTileKind;
  /** Short readable name of the offered or missing tile. */
  tileName: string;
  /** The audited side's tiles and slot in readable form. */
  where: string;
  detail: string;
}

/**
 * Short readable name of a tile, for allowlist entries and the failure
 * report: its label, or its id from after the last `->`.
 */
function tileName(tile: IBrainTileDef): string {
  const idSegments = tile.tileId.split("->");
  return tile.metadata?.label ?? idSegments[idSegments.length - 1];
}

/**
 * Short names shared by two or more of `tiles` of one kind, each as
 * `kind "name": tile ids`. Such a name does not identify a tile within a class.
 */
function ambiguousTileNames(tiles: ReadonlyList<IBrainTileDef>): string[] {
  const idsByName = new Map<string, string[]>();
  for (let i = 0; i < tiles.size(); i++) {
    const tile = tiles.get(i);
    const name = `${tile.kind} ${JSON.stringify(tileName(tile))}`;
    const ids = idsByName.get(name) ?? [];
    ids.push(tile.tileId);
    idsByName.set(name, ids);
  }
  const ambiguous: string[] = [];
  for (const [name, ids] of idsByName) {
    if (ids.length > 1) ambiguous.push(`${name}: ${ids.join(", ")}`);
  }
  return ambiguous;
}

/**
 * The position in readable form: the side's name, its tiles by short name
 * (`(empty)` for a side with no tiles), then `append` or the replaced index.
 */
function describeSlot(pos: Position): string {
  const tiles = pos.rule.side(pos.side).tiles();
  let names = "";
  for (let i = 0; i < tiles.size(); i++) names += ` [${tileName(tiles.get(i))}]`;
  const slot = pos.replaceIndex === undefined ? "append" : `replace index ${pos.replaceIndex}`;
  return `${sideName(pos.side)}:${names === "" ? " (empty)" : names}, ${slot}`;
}

function offeredTileIds(ctx: InsertionContext): UniqueSet<string> {
  const result = suggestTiles(ctx, catalogList(), services);
  const offered = new UniqueSet<string>();
  for (let i = 0; i < result.exact.size(); i++) offered.add(result.exact.get(i).tileDef.tileId);
  for (let i = 0; i < result.withConversion.size(); i++) offered.add(result.withConversion.get(i).tileDef.tileId);
  return offered;
}

/**
 * Audits every catalog tile at the position and appends a finding for each
 * disagreement between the offer set and compiler acceptance that no
 * normalization rule covers. An error-recovery position yields no finding.
 * The offer set is the picker's unless `offeredOverride` supplies one.
 */
function auditPosition(pos: Position, discrepancies: Discrepancy[], offeredOverride?: UniqueSet<string>): void {
  const ctx = deriveContext(pos);
  const offered = offeredOverride ?? offeredTileIds(ctx);
  const allTiles = services.edit.tiles.getAll();

  // Error-recovery positions offer everything by contract; the compiler
  // cannot meaningfully accept or reject additions to an already-broken
  // expression, so both directions are skipped.
  const expr = ctx.expr;
  if (expr !== undefined && expr.kind === "errorExpr") return;

  const report = (tile: IBrainTileDef, direction: "under-offer" | "over-offer", detail: string) => {
    discrepancies.push({
      position: pos.key,
      direction,
      tileKind: tile.kind,
      tileName: tileName(tile),
      where: describeSlot(pos),
      detail,
    });
  };

  for (let ti = 0; ti < allTiles.size(); ti++) {
    const tile = allTiles.get(ti);
    const isOffered = offered.has(tile.tileId);

    if (isOffered) {
      // Gate self-consistency: an offered tile must satisfy the picker's own
      // gate contract regardless of compiler acceptance.
      if (hiddenFiltered(tile)) {
        report(tile, "over-offer", "hidden or deprecated tile offered");
        continue;
      }
      if (factoryInstantiatesOnInsert(tile)) continue;
      if (tile.kind === "accessor") {
        if (!accessorInsertionAccepted(tile, pos)) {
          report(tile, "over-offer", "offered accessor is rejected by the compiler when inserted");
        }
        continue;
      }
      if (insertionAcceptance(pos, tile).status !== "rejected") continue;
      if (offeredOutOfSequenceOrder(tile, pos)) continue;
      const suffixReparses =
        isCallHeadReplacement(pos) ||
        isParenReplacement(pos) ||
        (isAccessorBaseReplacement(pos) && isValueStartTile(tile));
      if (suffixReparses && prefixAcceptance(pos, tile).status !== "rejected") continue;
      report(tile, "over-offer", "offered tile is rejected by the compiler when inserted");
    } else {
      if (hiddenFiltered(tile)) continue;
      if (factoryInstantiatesOnInsert(tile)) continue;
      if (nilOutsideArgumentEqualityAndAssignmentValues(tile, pos)) continue;
      if (tile.kind === "accessor") {
        if (accessorInsertionAccepted(tile, pos)) {
          report(tile, "under-offer", "compiler accepts the accessor insertion but it is not offered");
        }
        continue;
      }
      const acceptance = insertionAcceptance(pos, tile);
      if (acceptance.status === "rejected") continue;
      if (operatorNeedsConversion(tile, acceptance)) continue;
      if (actuatorRescuedByReparse(tile, pos, acceptance)) continue;
      report(tile, "under-offer", `compiler accepts insertion (${acceptance.status}) but tile is not offered`);
    }
  }
}

// ---- Allowlist ----

/**
 * One allowlisted class of findings: the tiles of one kind that reproduce at
 * one position in one direction. `classKey` is "position|direction|tileKind";
 * `tiles` holds the short name of each reproducing tile, in any order.
 */
type AllowlistEntry = readonly [classKey: string, tiles: readonly string[]];

interface AllowlistGroup {
  /** One-line classification of the finding group. */
  why: string;
  entries: readonly AllowlistEntry[];
}

/**
 * Known discrepancies, shrink-only. The audit fails on a finding whose class
 * no entry lists, on an entry whose class no longer reproduces (a fix deletes
 * the entry), on an entry whose class reproduces for other tiles than it
 * lists (the audit prints the replacement entry), and on a class listed by
 * more than one entry.
 */
const KNOWN_DISCREPANCIES: readonly AllowlistGroup[] = [
  {
    why: "A modifier is offered in place of a parameter word whose value stays behind it; the parser has no slot for that value.",
    entries: [
      // do: [drive] [7] [power] [7], replace index 2
      //   offered tile is rejected by the compiler when inserted
      ["action-named-param/0-0/do/replace@2|over-offer|modifier", ["fast"]],
      // do: [glide] [pace] [7], replace index 1
      //   offered tile is rejected by the compiler when inserted
      ["lone-word-actuator-optional-value-with-value/0-0/do/replace@1|over-offer|modifier", ["soft"]],
      // when: [scan] [pace] [7], replace index 1
      //   offered tile is rejected by the compiler when inserted
      ["lone-word-sensor-optional-value-with-value/0-0/when/replace@1|over-offer|modifier", ["soft"]],
      // do: [glide] [reach] [7], replace index 1
      //   offered tile is rejected by the compiler when inserted
      ["lone-word-actuator-required-value-with-value/0-0/do/replace@1|over-offer|modifier", ["soft"]],
      // when: [scan] [reach] [7], replace index 1
      //   offered tile is rejected by the compiler when inserted
      ["lone-word-sensor-required-value-with-value/0-0/when/replace@1|over-offer|modifier", ["soft"]],
      // when: [ping] [reach] [7] [plus] [7], replace index 1
      //   offered tile is rejected by the compiler when inserted
      ["argument-value-root-parameter-value-arithmetic/0-0/when/replace@1|over-offer|modifier", ["soft"]],
      // when: [negative] [ping] [reach] [7] [greater than] [7], replace index 2
      //   offered tile is rejected by the compiler when inserted
      ["argument-value-under-prefix-parameter-value-comparison/0-0/when/replace@2|over-offer|modifier", ["soft"]],
    ],
  },
  {
    why: "A parameter or modifier is offered in place of the value inside a parenthesis group, balanced or unclosed; an argument word no call inside the group claims ends the group, which is reported unclosed (ExpectedClosingParen), and the word binds to the enclosing call outside it.",
    entries: [
      // do: [drive] [(] [7] [)], replace index 2
      //   offered tile is rejected by the compiler when inserted
      ["balanced-paren-bare-value/0-0/do/replace@2|over-offer|parameter", ["power"]],
      // do: [drive] [(] [7] [)], replace index 2
      //   offered tile is rejected by the compiler when inserted
      ["balanced-paren-bare-value/0-0/do/replace@2|over-offer|modifier", ["fast"]],
      // do: [tow] [(] [7], replace index 2
      //   offered tile is rejected by the compiler when inserted
      ["bare-slot-unclosed-paren/0-0/do/replace@2|over-offer|parameter", ["pace", "reach"]],
      // do: [tow] [(] [7], replace index 2
      //   offered tile is rejected by the compiler when inserted
      ["bare-slot-unclosed-paren/0-0/do/replace@2|over-offer|modifier", ["soft"]],
    ],
  },
  {
    why: "In place of the last argument of a sensor standing as an operand, an operand of another call's argument value included, or of a parameter word whose value can stand as a right operand, no infix operator and no accessor is offered; the parser lets either take the sensor's result there.",
    entries: [
      // when: [sweep] [ping] [soft], replace index 2
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "statement-sensor-bare-value-before-modifier/0-0/when/replace@2|under-offer|operator",
        ["plus", "minus", "multiplied by", "divided by", "modulo"],
      ],
      // when: [NOT] [sees] [near], replace index 2
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["call-under-prefix-operator/0-0/when/replace@2|under-offer|operator", ["AND", "OR", "equal to", "not equal to"]],
      // when: [true] [AND] [sees] [near], replace index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["call-under-infix-operator/0-0/when/replace@3|under-offer|operator", ["AND", "OR", "equal to", "not equal to"]],
      // when: [NOT] [sweep] [7] [equal to] [true], replace index 2
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "argument-value-under-prefix-bare-value-comparison/0-0/when/replace@2|under-offer|operator",
        ["AND", "OR", "equal to", "not equal to"],
      ],
      // when: [negative] [ping] [reach] [7] [greater than] [7], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered
      [
        "argument-value-under-prefix-parameter-value-comparison/0-0/when/replace@2|under-offer|operator",
        ["plus", "minus", "multiplied by", "divided by", "modulo"],
      ],
      // when: [true] [AND] [sweep] [7] [OR] [true], replace index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "argument-value-under-infix-bare-value-logical/0-0/when/replace@3|under-offer|operator",
        ["AND", "OR", "equal to", "not equal to"],
      ],
      // when: [NOT] [sweep] [soft] [OR] [true], replace index 2
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "no-value-open-under-prefix-modifier-infix-operator/0-0/when/replace@2|under-offer|operator",
        ["AND", "OR", "equal to", "not equal to"],
      ],
      // when: [negative] [gauge] [soft] [x], replace index 2
      //   compiler accepts the accessor insertion but it is not offered
      ["no-value-open-under-prefix-modifier-accessor/0-0/when/replace@2|under-offer|accessor", ["x", "label"]],
      // when: [NOT] [sweep] [pace] [OR] [true], replace index 2
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "no-value-open-under-prefix-lone-word-infix-operator/0-0/when/replace@2|under-offer|operator",
        ["AND", "OR", "equal to", "not equal to"],
      ],
      // when: [negative] [gauge] [pace] [x], replace index 2
      //   compiler accepts the accessor insertion but it is not offered
      ["no-value-open-under-prefix-lone-word-accessor/0-0/when/replace@2|under-offer|accessor", ["x", "label"]],
    ],
  },
  {
    why: "In place of an operator or an operand of a call's argument value, or of an operator that takes the call's result, no argument word of the call is offered; the parser accepts one there, in place of an operand once a new operand follows the word.",
    entries: [
      // do: [tow] [7] [plus], replace index 1
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["bare-slot-dangling-operator/0-0/do/replace@1|under-offer|parameter", ["pace", "reach"]],
      // do: [tow] [7] [plus], replace index 1
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["bare-slot-dangling-operator/0-0/do/replace@1|under-offer|modifier", ["soft"]],
      // do: [tow] [7] [plus], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered: [pace]
      //   compiler accepts insertion (incomplete) but tile is not offered: [reach]
      ["bare-slot-dangling-operator/0-0/do/replace@2|under-offer|parameter", ["pace", "reach"]],
      // do: [tow] [7] [plus], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered
      ["bare-slot-dangling-operator/0-0/do/replace@2|under-offer|modifier", ["soft"]],
      // when: [sweep] [7] [plus] [7], replace index 1
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["argument-value-root-bare-value-arithmetic/0-0/when/replace@1|under-offer|parameter", ["pace", "reach"]],
      // when: [sweep] [7] [plus] [7], replace index 1
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["argument-value-root-bare-value-arithmetic/0-0/when/replace@1|under-offer|modifier", ["soft"]],
      // when: [sweep] [7] [plus] [7], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered
      ["argument-value-root-bare-value-arithmetic/0-0/when/replace@2|under-offer|parameter", ["pace", "reach"]],
      // when: [ping] [reach] [7] [plus] [7], replace index 3
      //   compiler accepts insertion (complete) but tile is not offered
      ["argument-value-root-parameter-value-arithmetic/0-0/when/replace@3|under-offer|parameter", ["pace"]],
      // when: [NOT] [sweep] [7] [plus] [7], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered: [pace]
      //   compiler accepts insertion (incomplete) but tile is not offered: [reach]
      ["argument-value-under-prefix-bare-value-arithmetic/0-0/when/replace@2|under-offer|parameter", ["pace", "reach"]],
      // when: [NOT] [sweep] [7] [plus] [7], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered
      ["argument-value-under-prefix-bare-value-arithmetic/0-0/when/replace@2|under-offer|modifier", ["soft"]],
      // when: [NOT] [sweep] [7] [plus] [7], replace index 3
      //   compiler accepts insertion (complete) but tile is not offered
      ["argument-value-under-prefix-bare-value-arithmetic/0-0/when/replace@3|under-offer|parameter", ["pace", "reach"]],
      // when: [NOT] [sweep] [7] [equal to] [true], replace index 3
      //   compiler accepts insertion (complete) but tile is not offered
      ["argument-value-under-prefix-bare-value-comparison/0-0/when/replace@3|under-offer|parameter", ["pace", "reach"]],
      // when: [negative] [ping] [reach] [7] [greater than] [7], replace index 4
      //   compiler accepts insertion (complete) but tile is not offered
      ["argument-value-under-prefix-parameter-value-comparison/0-0/when/replace@4|under-offer|parameter", ["pace"]],
      // when: [true] [AND] [sweep] [7] [plus] [7], replace index 3
      //   compiler accepts insertion (complete) but tile is not offered: [pace]
      //   compiler accepts insertion (incomplete) but tile is not offered: [reach]
      ["argument-value-under-infix-bare-value-arithmetic/0-0/when/replace@3|under-offer|parameter", ["pace", "reach"]],
      // when: [true] [AND] [sweep] [7] [plus] [7], replace index 3
      //   compiler accepts insertion (complete) but tile is not offered
      ["argument-value-under-infix-bare-value-arithmetic/0-0/when/replace@3|under-offer|modifier", ["soft"]],
      // when: [true] [AND] [sweep] [7] [plus] [7], replace index 4
      //   compiler accepts insertion (complete) but tile is not offered
      ["argument-value-under-infix-bare-value-arithmetic/0-0/when/replace@4|under-offer|parameter", ["pace", "reach"]],
      // when: [true] [AND] [sweep] [7] [OR] [true], replace index 4
      //   compiler accepts insertion (complete) but tile is not offered
      ["argument-value-under-infix-bare-value-logical/0-0/when/replace@4|under-offer|parameter", ["pace", "reach"]],
      // when: [NOT] [sweep] [OR] [true], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered
      [
        "no-value-open-under-prefix-call-tile-infix-operator/0-0/when/replace@2|under-offer|parameter",
        ["pace", "reach"],
      ],
      // when: [NOT] [sweep] [OR] [true], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered
      ["no-value-open-under-prefix-call-tile-infix-operator/0-0/when/replace@2|under-offer|modifier", ["soft"]],
      // do: [tow] [negative] [7], replace index 1
      //   compiler accepts insertion (complete) but tile is not offered
      ["no-value-open-actuator-call-tile-prefix-operator/0-0/do/replace@1|under-offer|parameter", ["pace", "reach"]],
      // do: [tow] [negative] [7], replace index 1
      //   compiler accepts insertion (complete) but tile is not offered
      ["no-value-open-actuator-call-tile-prefix-operator/0-0/do/replace@1|under-offer|modifier", ["soft"]],
      // when: [NOT] [sweep] [soft] [OR] [true], replace index 3
      //   compiler accepts insertion (complete) but tile is not offered
      [
        "no-value-open-under-prefix-modifier-infix-operator/0-0/when/replace@3|under-offer|parameter",
        ["pace", "reach"],
      ],
      // do: [tow] [soft] [negative] [7], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered
      ["no-value-open-actuator-modifier-prefix-operator/0-0/do/replace@2|under-offer|parameter", ["pace", "reach"]],
      // do: [tow] [pace] [negative] [7], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered
      ["no-value-open-actuator-lone-word-prefix-operator/0-0/do/replace@2|under-offer|parameter", ["reach"]],
      // do: [tow] [pace] [negative] [7], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered
      ["no-value-open-actuator-lone-word-prefix-operator/0-0/do/replace@2|under-offer|modifier", ["soft"]],
    ],
  },
  {
    why: "In place of the base of a field access, a struct variable no accessor reads is offered; the compiler rejects it, with or without the accessor behind it.",
    entries: [
      // do: [drive] [probe.vecVar] [x], replace index 1
      //   offered tile is rejected by the compiler when inserted
      ["field-access-chain/0-0/do/replace@1|over-offer|variable", ["probe.opaqueVar"]],
      // do: [steer] [vec reading] [x], replace index 1
      //   offered tile is rejected by the compiler when inserted
      ["two-anon-first-accessor/0-0/do/replace@1|over-offer|variable", ["probe.opaqueVar"]],
      // when: [negative] [gauge] [x], replace index 1
      //   offered tile is rejected by the compiler when inserted
      ["no-value-open-under-prefix-call-tile-accessor/0-0/when/replace@1|over-offer|variable", ["probe.opaqueVar"]],
      // when: [negative] [gauge] [soft] [x], replace index 1
      //   offered tile is rejected by the compiler when inserted
      ["no-value-open-under-prefix-modifier-accessor/0-0/when/replace@1|over-offer|variable", ["probe.opaqueVar"]],
      // when: [negative] [gauge] [pace] [x], replace index 1
      //   offered tile is rejected by the compiler when inserted
      ["no-value-open-under-prefix-lone-word-accessor/0-0/when/replace@1|over-offer|variable", ["probe.opaqueVar"]],
    ],
  },
  {
    why: "A tile that needs a provider in the rule hierarchy is offered in place of its only provider: the tile being replaced still counts as providing, and the compiler rejects the side once it is gone.",
    entries: [
      // when: [beacon], replace index 0
      //   offered tile is rejected by the compiler when inserted
      ["output-provider-child/0-0/when/replace@0|over-offer|output", ["signal"]],
      // when: [beacon], replace index 0
      //   offered tile is rejected by the compiler when inserted
      ["output-provider-child/0-0/when/replace@0|over-offer|literal", ["gated 42"]],
      // when: [beacon], replace index 0
      //   offered tile is rejected by the compiler when inserted
      ["capability-provider-child/0-0/when/replace@0|over-offer|output", ["signal"]],
      // when: [beacon], replace index 0
      //   offered tile is rejected by the compiler when inserted
      ["capability-provider-child/0-0/when/replace@0|over-offer|literal", ["gated 42"]],
    ],
  },
  {
    why: "In place of a closing parenthesis the side balances, only that parenthesis is offered; the parser also accepts an infix operator there.",
    entries: [
      // do: [drive] [(] [7] [)], replace index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "balanced-paren-bare-value/0-0/do/replace@3|under-offer|operator",
        ["plus", "minus", "multiplied by", "divided by", "modulo"],
      ],
      // when: [(] [true] [)], replace index 2
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["balanced-paren-condition/0-0/when/replace@2|under-offer|operator", ["AND", "OR", "equal to", "not equal to"]],
      // do: [tow] [reach] [(] [7] [)], replace index 4
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "grouped-argument-value-closed-parameter/0-0/do/replace@4|under-offer|operator",
        ["plus", "minus", "multiplied by", "divided by", "modulo"],
      ],
    ],
  },
  {
    why: "Value tiles are offered in place of a parameter word of a call with an open bare value slot; the word's value stays behind the placed tile, and the parser has no slot for a second value there.",
    entries: [
      // do: [tow] [reach] [7], replace index 1
      //   offered tile is rejected by the compiler when inserted
      [
        "argument-value-actuator-parameter-value/0-0/do/replace@1|over-offer|literal",
        ["true", "false", "nil", "7", "probe"],
      ],
      // do: [tow] [reach] [7], replace index 1
      //   offered tile is rejected by the compiler when inserted
      [
        "argument-value-actuator-parameter-value/0-0/do/replace@1|over-offer|sensor",
        [
          "random number",
          "current page",
          "previous page",
          "vec reading",
          "num reading",
          "sig reading",
          "wave",
          "wave ov",
          "crest",
          "locate",
          "relay",
          "cue",
        ],
      ],
      // do: [tow] [reach] [7], replace index 1
      //   offered tile is rejected by the compiler when inserted
      [
        "argument-value-actuator-parameter-value/0-0/do/replace@1|over-offer|variable",
        ["probe.numVar", "probe.strVar", "probe.vecVar", "probe.rawVar", "probe.sigVar"],
      ],
      // do: [tow] [pace] [negative] [7], replace index 1
      //   offered tile is rejected by the compiler when inserted
      [
        "no-value-open-actuator-lone-word-prefix-operator/0-0/do/replace@1|over-offer|literal",
        ["true", "false", "nil", "7", "probe"],
      ],
      // do: [tow] [pace] [negative] [7], replace index 1
      //   offered tile is rejected by the compiler when inserted
      [
        "no-value-open-actuator-lone-word-prefix-operator/0-0/do/replace@1|over-offer|sensor",
        [
          "random number",
          "current page",
          "previous page",
          "vec reading",
          "num reading",
          "sig reading",
          "wave",
          "wave ov",
          "crest",
          "locate",
          "relay",
          "cue",
        ],
      ],
      // do: [tow] [pace] [negative] [7], replace index 1
      //   offered tile is rejected by the compiler when inserted
      [
        "no-value-open-actuator-lone-word-prefix-operator/0-0/do/replace@1|over-offer|variable",
        ["probe.numVar", "probe.strVar", "probe.vecVar", "probe.rawVar", "probe.sigVar"],
      ],
      // when: [NOT] [sweep] [pace] [7] [soft], replace index 2
      //   offered tile is rejected by the compiler when inserted
      [
        "argument-value-under-prefix-parameter-value-modifier/0-0/when/replace@2|over-offer|literal",
        ["true", "false", "nil", "7", "probe"],
      ],
      // when: [NOT] [sweep] [pace] [7] [soft], replace index 2
      //   offered tile is rejected by the compiler when inserted
      [
        "argument-value-under-prefix-parameter-value-modifier/0-0/when/replace@2|over-offer|sensor",
        [
          "random number",
          "current page",
          "previous page",
          "vec reading",
          "num reading",
          "sig reading",
          "wave",
          "wave ov",
          "crest",
          "locate",
          "relay",
          "cue",
        ],
      ],
      // when: [NOT] [sweep] [pace] [7] [soft], replace index 2
      //   offered tile is rejected by the compiler when inserted
      [
        "argument-value-under-prefix-parameter-value-modifier/0-0/when/replace@2|over-offer|variable",
        ["probe.numVar", "probe.strVar", "probe.vecVar", "probe.rawVar", "probe.sigVar"],
      ],
      // do: [tow] [reach] [(], replace index 1
      //   offered tile is rejected by the compiler when inserted
      [
        "grouped-argument-value-open-parameter/0-0/do/replace@1|over-offer|literal",
        ["true", "false", "nil", "7", "probe"],
      ],
      // do: [tow] [reach] [(], replace index 1
      //   offered tile is rejected by the compiler when inserted
      [
        "grouped-argument-value-open-parameter/0-0/do/replace@1|over-offer|sensor",
        [
          "random number",
          "current page",
          "previous page",
          "vec reading",
          "num reading",
          "sig reading",
          "wave",
          "wave ov",
          "crest",
          "locate",
          "cue",
        ],
      ],
      // do: [tow] [reach] [(], replace index 1
      //   offered tile is rejected by the compiler when inserted
      [
        "grouped-argument-value-open-parameter/0-0/do/replace@1|over-offer|variable",
        ["probe.numVar", "probe.strVar", "probe.vecVar", "probe.rawVar", "probe.sigVar"],
      ],
      // do: [tow] [reach] [(] [7] [)], replace index 1
      //   offered tile is rejected by the compiler when inserted
      [
        "grouped-argument-value-closed-parameter/0-0/do/replace@1|over-offer|literal",
        ["true", "false", "nil", "7", "probe"],
      ],
      // do: [tow] [reach] [(] [7] [)], replace index 1
      //   offered tile is rejected by the compiler when inserted
      [
        "grouped-argument-value-closed-parameter/0-0/do/replace@1|over-offer|sensor",
        [
          "random number",
          "current page",
          "previous page",
          "vec reading",
          "num reading",
          "sig reading",
          "wave",
          "wave ov",
          "crest",
          "locate",
          "relay",
          "cue",
        ],
      ],
      // do: [tow] [reach] [(] [7] [)], replace index 1
      //   offered tile is rejected by the compiler when inserted
      [
        "grouped-argument-value-closed-parameter/0-0/do/replace@1|over-offer|variable",
        ["probe.numVar", "probe.strVar", "probe.vecVar", "probe.rawVar", "probe.sigVar"],
      ],
    ],
  },
  {
    why: "In place of a modifier or an operator that stands before a value, no tile that starts a value is offered: an opening parenthesis, a prefix operator, or a value tile; the parser accepts each there, with the tiles behind it as part of that value or as the call's bare value.",
    entries: [
      // when: [NOT] [sweep] [OR] [true], replace index 2
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["no-value-open-under-prefix-call-tile-infix-operator/0-0/when/replace@2|under-offer|controlFlow", ["("]],
      // when: [NOT] [sweep] [soft] [OR] [true], replace index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["no-value-open-under-prefix-modifier-infix-operator/0-0/when/replace@3|under-offer|controlFlow", ["("]],
      // do: [tow] [soft] [negative] [7], replace index 1
      //   compiler accepts insertion (complete) but tile is not offered
      ["no-value-open-actuator-modifier-prefix-operator/0-0/do/replace@1|under-offer|operator", ["negative"]],
      // do: [tow] [soft] [negative] [7], replace index 1
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["no-value-open-actuator-modifier-prefix-operator/0-0/do/replace@1|under-offer|controlFlow", ["("]],
      // do: [tow] [pace] [negative] [7], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered
      [
        "no-value-open-actuator-lone-word-prefix-operator/0-0/do/replace@2|under-offer|literal",
        ["true", "false", "nil", "7", "probe"],
      ],
      // do: [tow] [pace] [negative] [7], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered: [random number] [current page] [previous page] [num reading] [wave] [wave ov]
      //   compiler accepts insertion (incomplete) but tile is not offered: [vec reading] [sig reading] [crest] [relay]
      [
        "no-value-open-actuator-lone-word-prefix-operator/0-0/do/replace@2|under-offer|sensor",
        [
          "random number",
          "current page",
          "previous page",
          "vec reading",
          "num reading",
          "sig reading",
          "wave",
          "wave ov",
          "crest",
          "relay",
          "cue",
        ],
      ],
      // do: [tow] [pace] [negative] [7], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered: [probe.numVar] [probe.strVar]
      //   compiler accepts insertion (incomplete) but tile is not offered: [probe.vecVar] [probe.rawVar] [probe.sigVar]
      [
        "no-value-open-actuator-lone-word-prefix-operator/0-0/do/replace@2|under-offer|variable",
        ["probe.numVar", "probe.strVar", "probe.vecVar", "probe.rawVar", "probe.sigVar"],
      ],
      // do: [tow] [soft] [negative] [7], replace index 1
      //   compiler accepts insertion (complete) but tile is not offered
      [
        "no-value-open-actuator-modifier-prefix-operator/0-0/do/replace@1|under-offer|sensor",
        ["jitter", "pick", "chain", "tick"],
      ],
    ],
  },
  {
    why: "A statement-level sensor is not offered where a call's bare value starts; the parser starts a bare value at a statement-level sensor tile, although the tile begins no operand, unless it stands directly after a parameter word.",
    entries: [
      // when: [NOT] [sweep] [7] [equal to] [true], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "argument-value-under-prefix-bare-value-comparison/0-0/when/replace@2|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [true] [AND] [sweep] [7] [OR] [true], replace index 3
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "argument-value-under-infix-bare-value-logical/0-0/when/replace@3|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [sweep] [7] [soft], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "argument-value-under-prefix-bare-value-modifier/0-0/when/replace@2|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [sweep] [pace] [7] [soft], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "argument-value-under-prefix-parameter-value-modifier/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [sweep] [pace] [7] [soft], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered: [timer] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [gauge]
      [
        "argument-value-under-prefix-parameter-value-modifier/0-0/when/replace@2|under-offer|sensor",
        ["timer", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [sweep] [pace] [7] [soft], replace index 4
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "argument-value-under-prefix-parameter-value-modifier/0-0/when/replace@4|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [true] [AND] [sweep] [7] [soft], replace index 3
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "argument-value-under-infix-bare-value-modifier/0-0/when/replace@3|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [gauge], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "no-value-open-root-call-tile/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [sweep] [OR] [true], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered: [timer] [sweep] [jitter] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [gauge]
      [
        "no-value-open-under-prefix-call-tile-infix-operator/0-0/when/replace@2|under-offer|sensor",
        ["timer", "sweep", "gauge", "jitter", "tally", "pick", "chain", "tick"],
      ],
      // when: [gauge] [soft], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "no-value-open-root-modifier/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [gauge] [soft], replace index 1
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "no-value-open-root-modifier/0-0/when/replace@1|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [sweep] [soft] [OR] [true], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "no-value-open-under-prefix-modifier-infix-operator/0-0/when/replace@2|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [sweep] [soft] [OR] [true], replace index 3
      //   compiler accepts insertion (complete) but tile is not offered: [timer] [sweep] [jitter] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [gauge]
      [
        "no-value-open-under-prefix-modifier-infix-operator/0-0/when/replace@3|under-offer|sensor",
        ["timer", "sweep", "gauge", "jitter", "tally", "pick", "chain", "tick"],
      ],
      // when: [gauge] [pace], replace index 1
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "no-value-open-root-lone-word/0-0/when/replace@1|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [sweep] [pace] [OR] [true], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "no-value-open-under-prefix-lone-word-infix-operator/0-0/when/replace@2|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [sweep] [ping], replace index 1
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "statement-sensor-bare-value/0-0/when/replace@1|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [sweep] [ping] [soft], replace index 1
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "statement-sensor-bare-value-before-modifier/0-0/when/replace@1|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [timer] [timer] [7] [plus] [7], replace index 1
      //   compiler accepts insertion (complete) but tile is not offered: [timer] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [gauge]
      [
        "statement-sensor-bare-value-own-value/0-0/when/replace@1|under-offer|sensor",
        ["timer", "sweep", "gauge", "tally"],
      ],
      // when: [jitter], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-jitter/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [sweep], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-sweep/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [sweep], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-not-sweep/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [(] [tally], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "open-call-when-open-tally/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [sweep] [tally], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-sweep-tally/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [sweep] [tally] [left], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-sweep-tally-left/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [sweep] [tally] [left] [reach] [7], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-sweep-tally-left-reach-7/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [sweep] [tally] [tally], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-sweep-tally-tally/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [sweep] [tally], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-not-sweep-tally/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [NOT] [sweep], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-not-not-sweep/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [NOT] [sweep] [tally], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-not-not-sweep-tally/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [(] [sweep], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "open-call-when-open-sweep/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [(] [sweep] [tally], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "open-call-when-open-sweep-tally/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [sweep] [(] [tally], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "open-call-when-sweep-open-tally/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [sweep] [7] [plus] [tally], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-sweep-7-plus-tally/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [sweep] [tally] [reach] [7], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-sweep-tally-reach-7/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [locate], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-locate/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [(] [locate], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "open-call-when-open-locate/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [gauge], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-gauge/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [negative] [gauge] [soft] [x], replace index 2
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "no-value-open-under-prefix-modifier-accessor/0-0/when/replace@2|under-offer|sensor",
        ["timer", "gauge", "tally"],
      ],
      // when: [negative] [gauge] [pace] [x], replace index 2
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "no-value-open-under-prefix-lone-word-accessor/0-0/when/replace@2|under-offer|sensor",
        ["timer", "gauge", "tally"],
      ],
      // when: [true] [AND] [gauge], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "open-call-when-true-and-gauge/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "gauge", "tally"],
      ],
      // when: [sweep] [gauge], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "open-call-when-sweep-gauge/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "gauge", "tally"],
      ],
      // when: [sweep] [(] [gauge], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "open-call-when-sweep-open-gauge/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [sweep] [(] [locate], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "open-call-when-sweep-open-locate/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [7] [plus] [(] [locate], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "open-call-when-7-plus-open-locate/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [sweep] [gauge] [soft], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "open-call-when-sweep-gauge-soft/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "gauge"],
      ],
      // when: [sweep] [pick], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-sweep-pick/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [7] [plus] [chain], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-7-plus-chain/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [sweep] [tick], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-sweep-tick/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [sweep] [tick] [7], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-sweep-tick-7/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [(] [sweep] [jitter], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "open-call-when-open-sweep-jitter/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
    ],
  },
  {
    why: "In place of a statement-level sensor whose result an accessor reads under an operator, no statement-level sensor is offered; the parser accepts one as that operand.",
    entries: [
      // when: [negative] [gauge] [x], replace index 1
      //   compiler accepts insertion (incomplete) but tile is not offered: [timer] [sweep] [tally]
      //   compiler accepts insertion (complete) but tile is not offered: [gauge]
      [
        "no-value-open-under-prefix-call-tile-accessor/0-0/when/replace@1|under-offer|sensor",
        ["timer", "sweep", "gauge", "tally"],
      ],
      // when: [negative] [gauge] [soft] [x], replace index 1
      //   compiler accepts insertion (complete) but tile is not offered
      ["no-value-open-under-prefix-modifier-accessor/0-0/when/replace@1|under-offer|sensor", ["gauge"]],
      // when: [negative] [gauge] [pace] [x], replace index 1
      //   compiler accepts insertion (complete) but tile is not offered
      ["no-value-open-under-prefix-lone-word-accessor/0-0/when/replace@1|under-offer|sensor", ["gauge"]],
    ],
  },
  {
    why: "In place of the first operand of a parameter value that an operator extends, a statement-level sensor is offered; the parser starts no parameter value at a statement-level sensor tile.",
    entries: [
      // when: [ping] [reach] [7] [plus] [7], replace index 2
      //   offered tile is rejected by the compiler when inserted
      [
        "argument-value-root-parameter-value-arithmetic/0-0/when/replace@2|over-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
    ],
  },
  {
    why: "An opening parenthesis is offered in place of a parameter word that has its value and a further argument word behind it; the group then encloses the value and the argument word; an argument word no call inside the group claims ends the group, which is reported unclosed (ExpectedClosingParen), and the word binds to the enclosing call outside it.",
    entries: [
      // when: [NOT] [sweep] [pace] [7] [soft], replace index 2
      //   offered tile is rejected by the compiler when inserted
      ["argument-value-under-prefix-parameter-value-modifier/0-0/when/replace@2|over-offer|controlFlow", ["("]],
    ],
  },
  {
    why: "A statement-level sensor is not offered as the open right operand of an infix operator, or directly inside an opening parenthesis in a call's bare value; the parser accepts one there.",
    entries: [
      // when: [num reading] [equal to], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-right-operand-equal-to/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [num reading] [not equal to], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-right-operand-not-equal-to/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [num reading] [less than], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-right-operand-less-than/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [num reading] [plus], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-right-operand-plus/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [sweep] [(] [7] [equal to], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "grouped-argument-value-open-equality/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [wave] [period] [7] [plus], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-wave-period-7-plus/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [wave] [period] [7] [greater than], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-wave-period-7-greater-than/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [7] [plus], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-7-plus/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [(] [wave] [period] [7] [)] [plus], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-open-wave-period-7-close-plus/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [jitter] [plus], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-jitter-plus/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [jitter] [plus] [7] [greater than], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-jitter-plus-7-greater-than/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [jitter] [7] [greater than], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-jitter-7-greater-than/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [wave ov] [period] [greater than], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-wave-ov-period-greater-than/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [(] [wave ov] [period] [)] [plus], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-open-wave-ov-period-close-plus/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [sweep] [wave ov] [period] [OR], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-not-sweep-wave-ov-period-or/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [(] [tally] [pace] [greater than], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "open-call-when-open-tally-pace-greater-than/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [(] [tally] [pace] [)] [greater than], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-open-tally-pace-close-greater-than/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [crest] [period] [7] [greater than], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-crest-period-7-greater-than/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [7] [greater than], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-7-greater-than/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [sweep] [(], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "open-call-when-sweep-open/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [sweep] [7] [plus], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-sweep-7-plus/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [true] [AND], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-true-and/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [7] [plus] [relay] [probe.sigVar] [greater than], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-7-plus-relay-probe-sigvar-greater-than/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [7] [plus] [(], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "open-call-when-7-plus-open/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [(] [sweep] [jitter] [(], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "open-call-when-open-sweep-jitter-open/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
    ],
  },
  {
    why: "A struct variable is not offered in place of an assignment's target when the assigned value reaches its field's type only through a conversion or an accessor of its own; the compiler accepts the variable followed by that field's accessor, with the value converted or read by an accessor placed after it.",
    entries: [
      // do: [probe.strVar] [gets] [probe], replace index 0
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["assigned-value-in-place/0-0/do/replace@0|under-offer|variable", ["probe.rawVar", "probe.sigVar"]],
      // do: [probe.vecVar] [gets] [vec reading], replace index 0
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["struct-var-do/0-0/do/replace@0|under-offer|variable", ["probe.rawVar", "probe.sigVar"]],
    ],
  },
  {
    why: "On a side whose logical operator already has an operand of a type it does not take, a further logical operator after the operand call's value is offered; it ends the call, and the compiler rejects the side.",
    entries: [
      // when: [true] [AND] [gauge] [7], append
      //   offered tile is rejected by the compiler when inserted
      ["open-call-when-true-and-gauge-7/0-0/when/append|over-offer|operator", ["AND", "OR"]],
    ],
  },
  {
    why: "Directly under one or two prefix operators at the start of the side, a struct variable of a type no accessor reads is offered as the operand; no overload of the operator takes it, and no accessor can follow it.",
    entries: [
      // when: [NOT], append
      //   offered tile is rejected by the compiler when inserted
      ["open-call-when-not/0-0/when/append|over-offer|variable", ["probe.opaqueVar"]],
      // when: [NOT] [NOT], append
      //   offered tile is rejected by the compiler when inserted
      ["open-call-when-not-not/0-0/when/append|over-offer|variable", ["probe.opaqueVar"]],
    ],
  },
  {
    why: "In place of a parameter word whose value stays behind it, after a lone word of the same call, no inline sensor with a bare value slot is offered; the parser reads the placed sensor as the lone word's value and the value behind as the sensor's bare value.",
    entries: [
      // do: [glide] [pace] [reach] [7], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered
      [
        "lone-word-actuator-optional-value-before-parameter/0-0/do/replace@2|under-offer|sensor",
        ["jitter", "pick", "chain", "tick"],
      ],
      // when: [scan] [pace] [reach] [7], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered
      [
        "lone-word-sensor-optional-value-before-parameter/0-0/when/replace@2|under-offer|sensor",
        ["jitter", "pick", "chain", "tick"],
      ],
      // do: [glide] [reach] [pace] [7], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered
      [
        "lone-word-actuator-required-value-before-parameter/0-0/do/replace@2|under-offer|sensor",
        ["jitter", "pick", "chain", "tick"],
      ],
      // when: [scan] [reach] [pace] [7], replace index 2
      //   compiler accepts insertion (complete) but tile is not offered
      [
        "lone-word-sensor-required-value-before-parameter/0-0/when/replace@2|under-offer|sensor",
        ["jitter", "pick", "chain", "tick"],
      ],
    ],
  },
  {
    why: "In place of a prefix operator at the head of the side, before an operand that a comparison or a logical operator extends, no inline sensor with a bare value slot is offered; the parser reads the operand as the sensor's bare value, and the operator takes the sensor's result.",
    entries: [
      // when: [NOT] [sweep] [7] [equal to] [true], replace index 0
      //   compiler accepts insertion (complete) but tile is not offered
      [
        "argument-value-under-prefix-bare-value-comparison/0-0/when/replace@0|under-offer|sensor",
        ["jitter", "pick", "chain", "tick"],
      ],
      // when: [negative] [ping] [reach] [7] [greater than] [7], replace index 0
      //   compiler accepts insertion (complete) but tile is not offered
      [
        "argument-value-under-prefix-parameter-value-comparison/0-0/when/replace@0|under-offer|sensor",
        ["jitter", "pick", "chain", "tick"],
      ],
      // when: [NOT] [sweep] [OR] [true], replace index 0
      //   compiler accepts insertion (complete) but tile is not offered
      [
        "no-value-open-under-prefix-call-tile-infix-operator/0-0/when/replace@0|under-offer|sensor",
        ["jitter", "pick", "chain", "tick"],
      ],
      // when: [NOT] [sweep] [soft] [OR] [true], replace index 0
      //   compiler accepts insertion (complete) but tile is not offered
      [
        "no-value-open-under-prefix-modifier-infix-operator/0-0/when/replace@0|under-offer|sensor",
        ["jitter", "pick", "chain", "tick"],
      ],
      // when: [NOT] [sweep] [pace] [OR] [true], replace index 0
      //   compiler accepts insertion (complete) but tile is not offered
      [
        "no-value-open-under-prefix-lone-word-infix-operator/0-0/when/replace@0|under-offer|sensor",
        ["jitter", "pick", "chain", "tick"],
      ],
    ],
  },
  {
    why: "In place of a prefix operator in an actuator's bare value, an inline sensor whose bare value slot takes the operand is offered although the actuator's slot does not take the sensor's struct result; no accessor can follow the sensor's value there.",
    entries: [
      // do: [tow] [negative] [7], replace index 1
      //   offered tile is rejected by the compiler when inserted
      ["no-value-open-actuator-call-tile-prefix-operator/0-0/do/replace@1|over-offer|sensor", ["locate"]],
      // do: [tow] [soft] [negative] [7], replace index 2
      //   offered tile is rejected by the compiler when inserted
      ["no-value-open-actuator-modifier-prefix-operator/0-0/do/replace@2|over-offer|sensor", ["locate"]],
    ],
  },
  {
    why: "In place of the accessor that reads a struct-valued call's result, no argument word of the call and no tile that starts its bare value or a word's value is offered; the parser accepts each, and a word the call ends with, followed by an accessor, then completes the side.",
    entries: [
      // when: [negative] [gauge] [x], replace index 2
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["no-value-open-under-prefix-call-tile-accessor/0-0/when/replace@2|under-offer|operator", ["negative"]],
      // when: [negative] [gauge] [x], replace index 2
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["no-value-open-under-prefix-call-tile-accessor/0-0/when/replace@2|under-offer|controlFlow", ["("]],
      // when: [negative] [gauge] [x], replace index 2
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "no-value-open-under-prefix-call-tile-accessor/0-0/when/replace@2|under-offer|literal",
        ["true", "false", "nil", "7", "probe"],
      ],
      // when: [negative] [gauge] [x], replace index 2
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "no-value-open-under-prefix-call-tile-accessor/0-0/when/replace@2|under-offer|sensor",
        [
          "random number",
          "this page starts",
          "timer",
          "current page",
          "previous page",
          "vec reading",
          "num reading",
          "sees",
          "beacon",
          "sig reading",
          "scan",
          "gauge",
          "wave",
          "wave ov",
          "jitter",
          "crest",
          "locate",
          "tally",
          "relay",
          "pick",
          "chain",
          "tick",
          "cue",
        ],
      ],
      // when: [negative] [gauge] [x], replace index 2
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "no-value-open-under-prefix-call-tile-accessor/0-0/when/replace@2|under-offer|variable",
        ["probe.numVar", "probe.strVar", "probe.vecVar", "probe.rawVar", "probe.sigVar"],
      ],
      // when: [negative] [gauge] [x], replace index 2
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["no-value-open-under-prefix-call-tile-accessor/0-0/when/replace@2|under-offer|parameter", ["pace", "reach"]],
      // when: [negative] [gauge] [x], replace index 2
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["no-value-open-under-prefix-call-tile-accessor/0-0/when/replace@2|under-offer|modifier", ["soft"]],
      // when: [negative] [gauge] [soft] [x], replace index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["no-value-open-under-prefix-modifier-accessor/0-0/when/replace@3|under-offer|operator", ["negative"]],
      // when: [negative] [gauge] [soft] [x], replace index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["no-value-open-under-prefix-modifier-accessor/0-0/when/replace@3|under-offer|controlFlow", ["("]],
      // when: [negative] [gauge] [soft] [x], replace index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "no-value-open-under-prefix-modifier-accessor/0-0/when/replace@3|under-offer|literal",
        ["true", "false", "nil", "7", "probe"],
      ],
      // when: [negative] [gauge] [soft] [x], replace index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "no-value-open-under-prefix-modifier-accessor/0-0/when/replace@3|under-offer|sensor",
        [
          "random number",
          "this page starts",
          "timer",
          "current page",
          "previous page",
          "vec reading",
          "num reading",
          "sees",
          "beacon",
          "sig reading",
          "scan",
          "gauge",
          "wave",
          "wave ov",
          "jitter",
          "crest",
          "locate",
          "relay",
          "pick",
          "chain",
          "tick",
          "cue",
        ],
      ],
      // when: [negative] [gauge] [soft] [x], replace index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "no-value-open-under-prefix-modifier-accessor/0-0/when/replace@3|under-offer|variable",
        ["probe.numVar", "probe.strVar", "probe.vecVar", "probe.rawVar", "probe.sigVar"],
      ],
      // when: [negative] [gauge] [soft] [x], replace index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["no-value-open-under-prefix-modifier-accessor/0-0/when/replace@3|under-offer|parameter", ["pace", "reach"]],
      // when: [negative] [gauge] [pace] [x], replace index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["no-value-open-under-prefix-lone-word-accessor/0-0/when/replace@3|under-offer|operator", ["negative"]],
      // when: [negative] [gauge] [pace] [x], replace index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["no-value-open-under-prefix-lone-word-accessor/0-0/when/replace@3|under-offer|controlFlow", ["("]],
      // when: [negative] [gauge] [pace] [x], replace index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "no-value-open-under-prefix-lone-word-accessor/0-0/when/replace@3|under-offer|literal",
        ["true", "false", "nil", "7", "probe"],
      ],
      // when: [negative] [gauge] [pace] [x], replace index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "no-value-open-under-prefix-lone-word-accessor/0-0/when/replace@3|under-offer|sensor",
        [
          "random number",
          "current page",
          "previous page",
          "vec reading",
          "num reading",
          "sig reading",
          "wave",
          "wave ov",
          "jitter",
          "crest",
          "locate",
          "relay",
          "pick",
          "chain",
          "tick",
          "cue",
        ],
      ],
      // when: [negative] [gauge] [pace] [x], replace index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "no-value-open-under-prefix-lone-word-accessor/0-0/when/replace@3|under-offer|variable",
        ["probe.numVar", "probe.strVar", "probe.vecVar", "probe.rawVar", "probe.sigVar"],
      ],
      // when: [negative] [gauge] [pace] [x], replace index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["no-value-open-under-prefix-lone-word-accessor/0-0/when/replace@3|under-offer|parameter", ["reach"]],
      // when: [negative] [gauge] [pace] [x], replace index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["no-value-open-under-prefix-lone-word-accessor/0-0/when/replace@3|under-offer|modifier", ["soft"]],
    ],
  },
  {
    why: "After a later item of a call's sequence, the word of an earlier optional item is offered; the parser reads a sequence in order, so the word finds no slot behind the later item, and the compiler rejects it.",
    entries: [
      // when: [7] [plus] [chain] [7] [left], append
      //   offered tile is rejected by the compiler when inserted
      ["open-call-when-7-plus-chain-7-left/0-0/when/append|over-offer|parameter", ["period"]],
    ],
  },
  {
    why: "The parser fills a repeated bare value past its `max`: after a call holds `max` bare values, no tile that starts a value is offered although the parser gives that call a further value; and the call is offered as an enclosing call's first bare value although it also takes every bare value placed after it, so the enclosing call's next required bare value stays unplaced and the compiler rejects the side.",
    entries: [
      // do: [steer] [7], replace index 1
      //   offered tile is rejected by the compiler when inserted
      ["two-anon-first-literal/0-0/do/replace@1|over-offer|sensor", ["tick"]],
      // do: [steer] [vec reading] [x], replace index 1
      //   offered tile is rejected by the compiler when inserted
      ["two-anon-first-accessor/0-0/do/replace@1|over-offer|sensor", ["tick"]],
      // do: [steer] [7] [7], replace index 1
      //   offered tile is rejected by the compiler when inserted
      ["two-anon-complete/0-0/do/replace@1|over-offer|sensor", ["tick"]],
      // when: [sweep] [tick] [7] [7], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["open-call-when-sweep-tick-7-7/0-0/when/append|under-offer|operator", ["negative"]],
      // when: [sweep] [tick] [7] [7], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      ["open-call-when-sweep-tick-7-7/0-0/when/append|under-offer|controlFlow", ["("]],
      // when: [sweep] [tick] [7] [7], append
      //   compiler accepts insertion (complete) but tile is not offered
      ["open-call-when-sweep-tick-7-7/0-0/when/append|under-offer|literal", ["true", "false", "nil", "7", "probe"]],
      // when: [sweep] [tick] [7] [7], append
      //   compiler accepts insertion (complete) but tile is not offered: [random number] [this page starts] [timer] [current page] [previous page] [num reading] [sees] [beacon] [ping] [sweep] [wave] [wave ov] [jitter] [tally] [relay] [cue]
      //   compiler accepts insertion (incomplete) but tile is not offered: [vec reading] [sig reading] [scan] [gauge] [crest] [locate] [pick] [chain] [tick]
      [
        "open-call-when-sweep-tick-7-7/0-0/when/append|under-offer|sensor",
        [
          "random number",
          "this page starts",
          "timer",
          "current page",
          "previous page",
          "vec reading",
          "num reading",
          "sees",
          "beacon",
          "sig reading",
          "scan",
          "ping",
          "sweep",
          "gauge",
          "wave",
          "wave ov",
          "jitter",
          "crest",
          "locate",
          "tally",
          "relay",
          "pick",
          "chain",
          "tick",
          "cue",
        ],
      ],
      // when: [sweep] [tick] [7] [7], append
      //   compiler accepts insertion (complete) but tile is not offered: [probe.numVar] [probe.strVar]
      //   compiler accepts insertion (incomplete) but tile is not offered: [probe.vecVar] [probe.rawVar] [probe.sigVar]
      [
        "open-call-when-sweep-tick-7-7/0-0/when/append|under-offer|variable",
        ["probe.numVar", "probe.strVar", "probe.vecVar", "probe.rawVar", "probe.sigVar"],
      ],
    ],
  },
  {
    why: "After the modifier that a `conditional` item of a call's bag names, only the branch's required word is offered; the parser reads a conditional standing in a bag as optional, so it also takes an infix operator on the call's result there and an enclosing call's argument word, which end the call.",
    entries: [
      // do: [move] [velocity] [cue] [left], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "open-call-do-move-velocity-cue-left/0-0/do/append|under-offer|operator",
        ["plus", "minus", "multiplied by", "divided by", "modulo"],
      ],
      // do: [move] [velocity] [cue] [left], append
      //   compiler accepts insertion (complete) but tile is not offered
      ["open-call-do-move-velocity-cue-left/0-0/do/append|under-offer|modifier", ["forward"]],
    ],
  },
];

/** The reproducing findings of one class. */
interface FindingClass {
  /** "position|direction|tileKind". */
  key: string;
  findings: Discrepancy[];
}

interface AllowlistComparison {
  /** Reproducing classes no entry lists. */
  unlisted: FindingClass[];
  /**
   * Listed classes reproducing for other tiles than their entry lists: `left`
   * names the listed tiles that do not reproduce, `joined` the reproducing
   * tiles the entry does not list.
   */
  changed: { cls: FindingClass; left: string[]; joined: string[] }[];
  /** Listed class keys with no reproducing finding. */
  stale: string[];
  /** Class keys listed by more than one entry. */
  duplicated: string[];
}

/** Groups the findings into classes and compares the classes with the entries of `known`. */
function compareWithAllowlist(findings: readonly Discrepancy[], known: readonly AllowlistGroup[]): AllowlistComparison {
  const classes = new Map<string, FindingClass>();
  for (const finding of findings) {
    const key = `${finding.position}|${finding.direction}|${finding.tileKind}`;
    let cls = classes.get(key);
    if (cls === undefined) {
      cls = { key, findings: [] };
      classes.set(key, cls);
    }
    cls.findings.push(finding);
  }

  const comparison: AllowlistComparison = { unlisted: [], changed: [], stale: [], duplicated: [] };
  const listed = new Map<string, readonly string[]>();
  for (const group of known) {
    for (const [key, tiles] of group.entries) {
      if (listed.has(key)) comparison.duplicated.push(key);
      listed.set(key, tiles);
    }
  }
  for (const cls of classes.values()) {
    const tiles = listed.get(cls.key);
    if (tiles === undefined) {
      comparison.unlisted.push(cls);
      continue;
    }
    const reproducing = cls.findings.map((finding) => finding.tileName);
    const left = tiles.filter((name) => !reproducing.includes(name));
    const joined = reproducing.filter((name) => !tiles.includes(name));
    if (left.length > 0 || joined.length > 0) comparison.changed.push({ cls, left, joined });
  }
  for (const key of listed.keys()) {
    if (!classes.has(key)) comparison.stale.push(key);
  }
  return comparison;
}

/**
 * One class as text that pastes into an allowlist group's `entries`: comment
 * lines naming the side, the slot, and each finding detail, then the entry
 * line listing every tile of the class. A class with several details names
 * the tiles under each.
 */
function renderClass(cls: FindingClass): string {
  const namesByDetail = new Map<string, string[]>();
  for (const finding of cls.findings) {
    const names = namesByDetail.get(finding.detail) ?? [];
    names.push(`[${finding.tileName}]`);
    namesByDetail.set(finding.detail, names);
  }
  const lines = [`// ${cls.findings[0].where}`];
  for (const [detail, names] of namesByDetail) {
    lines.push(namesByDetail.size > 1 ? `//   ${detail}: ${names.join(" ")}` : `//   ${detail}`);
  }
  const tiles = cls.findings.map((finding) => JSON.stringify(finding.tileName));
  lines.push(`[${JSON.stringify(cls.key)}, [${tiles.join(", ")}]],`);
  return lines.join("\n");
}

/** The audit's failure text for a comparison, or undefined when the allowlist matches the findings. */
function renderAllowlistFailure(comparison: AllowlistComparison): string | undefined {
  const sections: string[] = [];
  if (comparison.unlisted.length > 0) {
    let findingCount = 0;
    for (const cls of comparison.unlisted) findingCount += cls.findings.length;
    sections.push(
      `Unlisted picker/compiler discrepancies (findings: ${findingCount}, classes: ${comparison.unlisted.length}), ` +
        `each class printed as its KNOWN_DISCREPANCIES entry:\n${comparison.unlisted.map(renderClass).join("\n")}`
    );
  }
  if (comparison.changed.length > 0) {
    const bracketed = (names: string[]) => names.map((name) => `[${name}]`).join(" ");
    const classes = comparison.changed.map(({ cls, left, joined }) => {
      const lines: string[] = [];
      if (left.length > 0) lines.push(`// listed, no longer reproducing: ${bracketed(left)}`);
      if (joined.length > 0) lines.push(`// reproducing, not listed: ${bracketed(joined)}`);
      lines.push(renderClass(cls));
      return lines.join("\n");
    });
    sections.push(
      "Allowlisted classes reproduce for other tiles than listed. A tile no longer reproducing was fixed or left " +
        "the catalog; a tile not listed joined the catalog or is a regression. Each class is printed as its " +
        `replacement entry:\n${classes.join("\n")}`
    );
  }
  if (comparison.stale.length > 0) {
    sections.push(`Allowlisted classes no longer reproduce (remove their entries):\n${comparison.stale.join("\n")}`);
  }
  if (comparison.duplicated.length > 0) {
    sections.push(`Classes listed by more than one entry (keep one):\n${comparison.duplicated.join("\n")}`);
  }
  return sections.length > 0 ? sections.join("\n\n") : undefined;
}

// ---- The audit ----

describe("suggestion-compiler consistency", () => {
  before(() => {
    services = __test__createBrainServices();
    registerProbeTiles();
  });

  test("picker offer set agrees with compiler acceptance across the corpus", () => {
    const unbound = unboundActionTileIds();
    assert.ok(
      unbound.length === 0,
      `action tiles with no runtime binding, so every side holding one fails to link: ${unbound.join(", ")}`
    );

    const ambiguous = ambiguousTileNames(services.edit.tiles.getAll());
    assert.ok(
      ambiguous.length === 0,
      `tiles of one kind sharing a short name, which an allowlist entry cannot tell apart: ${ambiguous.join("; ")}`
    );

    const discrepancies: Discrepancy[] = [];
    let positionCount = 0;
    const entries = corpus();
    const names = entries.map((entry) => entry.name);
    const repeated = names.filter((name, index) => names.indexOf(name) !== index);
    assert.ok(
      repeated.length === 0,
      `corpus entries sharing a name, which the verdict memos key on: ${repeated.join(", ")}`
    );
    for (const entry of entries) {
      for (const pos of enumeratePositions(entry)) {
        positionCount++;
        auditPosition(pos, discrepancies);
      }
    }

    // Coverage floors: a corpus or catalog that silently shrinks would make
    // the audit pass vacuously.
    assert.ok(entries.length >= 375, `corpus shrank to ${entries.length} brains`);
    assert.ok(positionCount >= 1193, `position enumeration shrank to ${positionCount}`);
    assert.ok(loneWordCorpus().length >= 34, "the lone parameter word corpus shrank");
    assert.ok(openCallCorpus().length >= 259, "the open-call corpus shrank");
    assert.ok(services.edit.tiles.getAll().size() >= 96, "tile catalog shrank");

    const failure = renderAllowlistFailure(compareWithAllowlist(discrepancies, KNOWN_DISCREPANCIES));
    if (failure !== undefined) assert.fail(failure);
  });

  test("a tile is named by its label, or by the last segment of its id", () => {
    const t = probeTiles;
    assert.equal(tileName(t.driveActuator), "drive");
    assert.equal(tileName(t.numLit), "7");
    assert.equal(tileName(t.numVar), "probe.numVar");
  });

  test("two tiles of one kind sharing a short name are reported with their ids", () => {
    const t = probeTiles;
    const textSeven = new BrainTileLiteralDef(CoreTypeIds.String, "7", {}, services);
    assert.deepEqual(ambiguousTileNames(List.from<IBrainTileDef>([t.numLit, t.strLit, t.numVar])), []);
    assert.deepEqual(ambiguousTileNames(List.from<IBrainTileDef>([t.numLit, t.strLit, textSeven])), [
      `literal "7": ${t.numLit.tileId}, ${textSeven.tileId}`,
    ]);
  });

  test("a position is described by its side's tiles and its slot", () => {
    const t = probeTiles;
    const positions = enumeratePositions(sideEntry("described", RuleSide.Do, [t.driveActuator, t.numLit]));
    const described = new Map(positions.map((pos) => [pos.key, describeSlot(pos)]));
    const side = `[${tileName(t.driveActuator)}] [${tileName(t.numLit)}]`;
    assert.equal(described.get("described/0-0/do/append"), `do: ${side}, append`);
    assert.equal(described.get("described/0-0/do/replace@1"), `do: ${side}, replace index 1`);
    assert.equal(described.get("described/0-0/when/append"), "when: (empty), append");
  });

  test("a tile missing from or added to the offer set is reported with its class, side, and name", () => {
    const t = probeTiles;
    const positions = enumeratePositions(sideEntry("seeded", RuleSide.Do, [t.driveActuator]));
    const pos = positions.find((p) => p.key === "seeded/0-0/do/append");
    assert.ok(pos !== undefined, "the seeded side has an append position on DO");

    const agreed: Discrepancy[] = [];
    auditPosition(pos, agreed);
    assert.deepEqual(agreed, [], "the picker's own offer set agrees with the compiler at the seeded position");

    const offered = offeredTileIds(deriveContext(pos));
    assert.ok(offered.delete(t.numLit.tileId), "the picker offers the Number literal in the open Number slot");
    assert.ok(!offered.has(t.softMod.tileId), "the picker does not offer a modifier the call does not declare");
    offered.add(t.softMod.tileId);

    const findings: Discrepancy[] = [];
    auditPosition(pos, findings, offered);
    assert.deepEqual(
      findings.map(({ position, direction, tileKind, tileName, where }) => ({
        position,
        direction,
        tileKind,
        tileName,
        where,
      })),
      [
        {
          position: pos.key,
          direction: "under-offer",
          tileKind: "literal",
          tileName: tileName(t.numLit),
          where: describeSlot(pos),
        },
        {
          position: pos.key,
          direction: "over-offer",
          tileKind: "modifier",
          tileName: tileName(t.softMod),
          where: describeSlot(pos),
        },
      ]
    );
  });

  test("the picker's context carries the balanced parenthesis at the position and the whole hierarchy's gates", () => {
    const t = probeTiles;
    const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const close = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
    const balanced = sideEntry("context-balanced", RuleSide.Do, [t.driveActuator, open, t.numLit, close]);
    assert.equal(deriveContext(positionAt(balanced, "do/replace@1")).matchedParen, open);
    assert.equal(deriveContext(positionAt(balanced, "do/replace@3")).matchedParen, close);
    assert.equal(deriveContext(positionAt(balanced, "do/replace@2")).matchedParen, undefined);
    assert.equal(deriveContext(positionAt(balanced, "do/append")).matchedParen, undefined);

    const unclosed = sideEntry("context-unclosed", RuleSide.Do, [t.driveActuator, open, t.numLit]);
    assert.equal(deriveContext(positionAt(unclosed, "do/replace@1")).matchedParen, undefined);

    const provider = positionAt(sideEntry("context-provider", RuleSide.When, [t.beaconSensor]), "when/replace@0");
    const ctx = deriveContext(provider);
    assert.deepEqual(ctx.availableOutputKeys?.toArray(), collectRuleHierarchyOutputKeys(provider.rule).toArray());
    assert.ok(
      ctx.availableOutputKeys?.has(t.beaconOutput.outputKey),
      "the provider being replaced counts among the hierarchy's output providers"
    );
    assert.ok(
      ctx.availableCapabilities?.get(PROBE_CAPABILITY_BIT) === 1,
      "the provider being replaced counts among the hierarchy's capability providers"
    );
  });

  test("an offered argument word is excused only where it parses once a bare argument stands before it", () => {
    const t = probeTiles;
    const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const add = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!;
    const negate = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Negate))!;

    const beforeFirstItem = positionAt(sideEntry("order-open", RuleSide.Do, [t.driveActuator]), "do/append");
    assert.ok(
      offeredOutOfSequenceOrder(t.driveMod, beforeFirstItem),
      "a modifier placed before the sequence's first item parses once that item stands before it"
    );
    const beforeValue = positionAt(
      sideEntry("order-before-value", RuleSide.Do, [t.driveActuator, open, t.numLit, add, t.numLit]),
      "do/replace@1"
    );
    assert.ok(
      offeredOutOfSequenceOrder(t.driveMod, beforeValue),
      "a modifier placed before the first item's value parses once moved behind that value"
    );

    const notExcused: [reason: string, name: string, tiles: IBrainTileDef[], slot: string][] = [
      [
        "a value is left behind it",
        "order-stale-value",
        [t.driveActuator, t.numLit, t.drivePower, t.numLit],
        "do/replace@2",
      ],
      ["a group stands unclosed before it", "order-unclosed-group", [t.driveActuator, open, t.numLit], "do/append"],
      [
        "a parameter before it lacks its value",
        "order-lone-word",
        [t.driveActuator, t.numLit, t.drivePower],
        "do/append",
      ],
      [
        "an operator before it lacks its operand",
        "order-dangling-operator",
        [t.driveActuator, t.numLit, add],
        "do/append",
      ],
      ["a struct before it lacks its accessor", "order-pending-accessor", [t.driveActuator, t.vecVar], "do/append"],
      [
        "it stands between a parameter and that parameter's value",
        "order-inside-parameter-value",
        [t.driveActuator, t.numLit, t.drivePower, negate, t.numLit],
        "do/replace@3",
      ],
    ];
    for (const [reason, name, tiles, slot] of notExcused) {
      const pos = positionAt(sideEntry(name, RuleSide.Do, tiles), slot);
      assert.equal(
        insertionAcceptance(pos, t.driveMod).status,
        "rejected",
        `the modifier does not parse where ${reason}`
      );
      assert.ok(
        !offeredOutOfSequenceOrder(t.driveMod, pos),
        `a modifier in sequence order, rejected because ${reason}, is not excused`
      );
    }

    const noSequence = positionAt(
      sideEntry("order-no-sequence", RuleSide.Do, [t.glideActuator, t.paceParam, t.numLit]),
      "do/replace@1"
    );
    assert.ok(
      !offeredOutOfSequenceOrder(t.softMod, noSequence),
      "a modifier of a call whose spec holds no sequence is not excused"
    );
    assert.ok(
      !offeredOutOfSequenceOrder(t.softMod, beforeFirstItem),
      "a modifier the sequence does not hold is not excused"
    );
  });

  test("an offered argument word the compiler rejects is reported unless sequence order excuses it", () => {
    const t = probeTiles;
    const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const overOffered = (pos: Position, offered: IBrainTileDef[]) => {
      const findings: Discrepancy[] = [];
      auditPosition(pos, findings, new UniqueSet<string>(offered.map((tile) => tile.tileId)));
      return findings.filter((finding) => finding.direction === "over-offer").map((finding) => finding.tileName);
    };

    const noSequence = positionAt(
      sideEntry("word-no-sequence", RuleSide.Do, [t.towActuator, open, t.numLit]),
      "do/append"
    );
    assert.deepEqual(
      overOffered(noSequence, [t.paceParam, t.softMod]),
      [tileName(t.paceParam), tileName(t.softMod)],
      "words the call declares, offered behind an unclosed group, are reported"
    );

    const outOfOrder = positionAt(sideEntry("word-out-of-order", RuleSide.Do, [t.driveActuator]), "do/append");
    assert.deepEqual(
      overOffered(outOfOrder, [t.driveMod, t.softMod]),
      [tileName(t.softMod)],
      "the sequence's own word is excused before the first item; a word the call does not declare is reported"
    );
  });

  test("a completion places tiles after the insertion and at the end of the side in one witness", () => {
    const t = probeTiles;
    const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const not = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Not))!;

    const beforeLoneWord = positionAt(
      sideEntry("completion-lone-word", RuleSide.Do, [t.towActuator, t.numLit, t.reachParam]),
      "do/replace@1"
    );
    for (const tile of [open, not, t.vecVar]) {
      assert.equal(
        insertionAcceptance(beforeLoneWord, tile).status,
        "incomplete",
        `[${tileName(tile)}] is finished by its own continuation and by the value of the word ending the side`
      );
    }

    const missingRequired = positionAt(sideEntry("completion-required", RuleSide.Do, [t.haulActuator]), "do/append");
    for (const tile of [t.numLit, open, t.vecVar]) {
      assert.equal(
        insertionAcceptance(missingRequired, tile).status,
        "incomplete",
        `[${tileName(tile)}] is finished by the call's required parameter word and its value`
      );
    }
    assert.equal(insertionAcceptance(missingRequired, t.softMod).status, "rejected");
  });

  test("a completion gives an inserted call a required argument word with a value of its own after it", () => {
    const t = probeTiles;
    const overOffered = (pos: Position, tile: IBrainTileDef) => {
      const findings: Discrepancy[] = [];
      auditPosition(pos, findings, new UniqueSet<string>([tile.tileId]));
      return findings.filter((finding) => finding.direction === "over-offer").map((finding) => finding.tileName);
    };

    const beforeArgument = positionAt(
      sideEntry("required-word-before-argument", RuleSide.Do, [t.driveActuator, t.numLit, t.drivePower, t.numLit]),
      "do/replace@1"
    );
    assert.equal(
      insertionAcceptance(beforeArgument, t.crestSensor).status,
      "incomplete",
      "the inserted call's required word and its value stand between the call and the enclosing call's word"
    );
    assert.deepEqual(overOffered(beforeArgument, t.crestSensor), []);

    const bothRequired = positionAt(sideEntry("required-word-both-calls", RuleSide.Do, [t.haulActuator]), "do/append");
    assert.equal(
      insertionAcceptance(bothRequired, t.crestSensor).status,
      "incomplete",
      "the inserted call's required word follows it, and the enclosing call's required word ends the side"
    );
    assert.deepEqual(overOffered(bothRequired, t.crestSensor), []);

    const valueLeftBehind = positionAt(
      sideEntry("required-word-value-left-behind", RuleSide.Do, [t.towActuator, t.reachParam, t.numLit]),
      "do/replace@1"
    );
    for (const tile of [t.crestSensor, t.waveSensor]) {
      assert.equal(
        insertionAcceptance(valueLeftBehind, tile).status,
        "rejected",
        `[${tileName(tile)}] in place of the word leaves its value with no slot; no placed word takes that value`
      );
      assert.deepEqual(overOffered(valueLeftBehind, tile), [tileName(tile)]);
    }
  });

  test("a completion reads a closed group, or a call a word ends, with an accessor", () => {
    const t = probeTiles;
    const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const close = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
    const appendAt = (name: string, tiles: IBrainTileDef[]) =>
      positionAt(sideEntry(name, RuleSide.When, tiles, [t.beepActuator]), "when/append");
    const overOffered = (pos: Position, tile: IBrainTileDef) => {
      const findings: Discrepancy[] = [];
      auditPosition(pos, findings, new UniqueSet<string>([tile.tileId]));
      return findings.filter((finding) => finding.direction === "over-offer").map((finding) => finding.tileName);
    };

    const groupedCall = appendAt("accessor-after-group", [t.sweepSensor, open, t.locateSensor, t.numLit]);
    for (const tile of [close, services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!]) {
      assert.equal(
        insertionAcceptance(groupedCall, tile).status,
        "incomplete",
        `[${tileName(tile)}] is finished by the group closing and an accessor reading it`
      );
      assert.deepEqual(overOffered(groupedCall, tile), []);
    }
    const callStart = appendAt("accessor-after-group-call-start", [t.sweepSensor, open, t.locateSensor]);
    assert.equal(insertionAcceptance(callStart, t.numLit).status, "incomplete", "the call's bare value, then [)] [x]");

    const endedByWord = appendAt("accessor-after-word", [t.sweepSensor, t.gaugeSensor]);
    for (const tile of [t.softMod, t.paceParam, t.numLit, t.reachParam]) {
      assert.equal(
        insertionAcceptance(endedByWord, tile).status,
        "incomplete",
        `[${tileName(tile)}] is finished by a word ending gauge and an accessor reading its result`
      );
    }

    const unreadable = appendAt("accessor-after-group-unreadable", [t.sweepSensor, open, t.opaqueVar]);
    assert.equal(insertionAcceptance(unreadable, close).status, "rejected", "no accessor reads the opaque struct");
    assert.deepEqual(overOffered(unreadable, close), [")"]);
  });

  test("a DO-side insertion is judged under the WHEN result of an unfinished WHEN side", () => {
    const t = probeTiles;
    const pos = positionAt(
      sideEntry("when-result-probe", RuleSide.When, [t.pingSensor, t.reachParam], [t.beepActuator]),
      "do/replace@0"
    );
    assert.equal(insertionAcceptance(pos, t.replyActuator).status, "complete");
    assert.equal(insertionAcceptance(pos, t.echoSensor).status, "complete");
    assert.equal(insertionAcceptance(pos, t.vecReplyActuator).status, "rejected");
  });

  test("the head of a call holding arguments is recognized anywhere in the side's expression", () => {
    const t = probeTiles;
    const not = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Not))!;
    const and = services.edit.tiles.get(mkOperatorTileId(CoreOpId.And))!;

    const underPrefix = sideEntry("head-under-prefix", RuleSide.When, [not, t.seesSensor, t.seesMod]);
    assert.ok(isCallHeadReplacement(positionAt(underPrefix, "when/replace@1")), "the operand call's head");
    assert.ok(!isCallHeadReplacement(positionAt(underPrefix, "when/replace@0")), "the prefix operator");
    assert.ok(!isCallHeadReplacement(positionAt(underPrefix, "when/replace@2")), "the call's argument");
    assert.ok(!isCallHeadReplacement(positionAt(underPrefix, "when/append")), "the append position");

    const underInfix = sideEntry("head-under-infix", RuleSide.When, [t.boolLit, and, t.seesSensor, t.seesMod]);
    assert.ok(isCallHeadReplacement(positionAt(underInfix, "when/replace@2")), "the right operand call's head");

    const atRoot = sideEntry("head-at-root", RuleSide.Do, [t.driveActuator, t.numLit]);
    assert.ok(isCallHeadReplacement(positionAt(atRoot, "do/replace@0")), "the root call's head");

    const timer = services.edit.tiles.get(mkSensorTileId(CoreHostActions.Timeout.key))!;
    const inArgument = sideEntry("head-in-argument", RuleSide.When, [timer, timer, t.numLit]);
    assert.ok(isCallHeadReplacement(positionAt(inArgument, "when/replace@1")), "the head of a call in an argument");
    assert.ok(
      !isCallHeadReplacement(positionAt(inArgument, "when/replace@2")),
      "the argument of a call in an argument"
    );

    const withoutArguments = sideEntry("head-without-arguments", RuleSide.When, [not, t.seesSensor]);
    assert.ok(
      !isCallHeadReplacement(positionAt(withoutArguments, "when/replace@1")),
      "a call holding no argument leaves no stale argument behind"
    );
  });

  test("a value offered at the base of a field access is judged on the prefix through it", () => {
    const t = probeTiles;
    const pos = positionAt(
      sideEntry("accessor-base", RuleSide.Do, [t.driveActuator, t.vecVar, t.accX]),
      "do/replace@1"
    );
    assert.equal(insertionAcceptance(pos, t.rawVar).status, "rejected");
    assert.equal(insertionAcceptance(pos, t.opaqueVar).status, "rejected");

    const findings: Discrepancy[] = [];
    auditPosition(pos, findings, new UniqueSet<string>([t.rawVar.tileId, t.opaqueVar.tileId]));
    assert.deepEqual(
      findings.filter((finding) => finding.direction === "over-offer").map((finding) => finding.tileName),
      [tileName(t.opaqueVar)],
      "the struct its own accessor completes is excused; the struct no accessor reads is reported"
    );
  });

  test("the offered trigger modes agree with compiler acceptance across the corpus", () => {
    const allModes = [RuleTriggerMode.When, RuleTriggerMode.Otherwise, RuleTriggerMode.Then];
    let ruleCount = 0;
    let firstAtLevelCount = 0;
    let laterAtLevelCount = 0;

    for (const entry of corpus()) {
      const brain = entry.build();
      forEachRule(brain, (rule, path) => {
        ruleCount++;
        const offered = availableTriggerModes(rule).toArray();
        const accepted = allModes.filter((mode) => compilerAcceptsTriggerMode(brain, rule, mode));
        assert.deepEqual(offered, accepted, `${entry.name}/${path}: offered modes disagree with compiler acceptance`);
        if (offered.length === 1) firstAtLevelCount++;
        else laterAtLevelCount++;
      });
    }

    assert.ok(ruleCount >= 373, `rule enumeration shrank to ${ruleCount}`);
    assert.ok(firstAtLevelCount > 0, "the corpus must hold rules that are first at their level");
    assert.ok(laterAtLevelCount > 0, "the corpus must hold rules with a preceding sibling");
  });
});

describe("allowlist comparison", () => {
  const finding = (
    position: string,
    direction: Discrepancy["direction"],
    tileKind: BrainTileKind,
    tileName: string
  ): Discrepancy => ({ position, direction, tileKind, tileName, where: `side of ${position}`, detail: "synthetic" });
  const listing = (...entries: AllowlistEntry[]): AllowlistGroup[] => [{ why: "synthetic", entries }];
  const literalsAtP = [
    finding("p/append", "over-offer", "literal", "one"),
    finding("p/append", "over-offer", "literal", "two"),
    finding("p/append", "over-offer", "literal", "three"),
  ];
  const literalClass = "p/append|over-offer|literal";
  const clean: AllowlistComparison = { unlisted: [], changed: [], stale: [], duplicated: [] };

  test("a finding whose class no entry lists is reported", () => {
    const comparison = compareWithAllowlist(literalsAtP, []);
    assert.deepEqual(
      comparison.unlisted.map((cls) => [cls.key, cls.findings]),
      [[literalClass, literalsAtP]]
    );
    assert.notEqual(renderAllowlistFailure(comparison), undefined);
  });

  test("a listed class covers the tiles it lists, in any order", () => {
    const comparison = compareWithAllowlist(literalsAtP, listing([literalClass, ["three", "one", "two"]]));
    assert.deepEqual(comparison, clean);
    assert.equal(renderAllowlistFailure(comparison), undefined);
  });

  test("a listed class covers no other direction, kind, or position", () => {
    const others = [
      finding("p/append", "under-offer", "literal", "one"),
      finding("p/append", "over-offer", "variable", "one"),
      finding("q/append", "over-offer", "literal", "one"),
    ];
    const comparison = compareWithAllowlist(
      [...literalsAtP, ...others],
      listing([literalClass, ["one", "two", "three"]])
    );
    assert.deepEqual(
      comparison.unlisted.map((cls) => cls.key),
      ["p/append|under-offer|literal", "p/append|over-offer|variable", "q/append|over-offer|literal"]
    );
    assert.deepEqual(comparison.stale, []);
    assert.deepEqual(comparison.changed, []);
  });

  test("a listed class with no reproducing finding is stale", () => {
    const comparison = compareWithAllowlist(
      [finding("p/append", "under-offer", "literal", "one")],
      listing([literalClass, ["one", "two", "three"]], ["p/append|under-offer|literal", ["one"]])
    );
    assert.deepEqual(comparison, { ...clean, stale: [literalClass] });
    assert.notEqual(renderAllowlistFailure(comparison), undefined);
  });

  test("a listed tile that no longer reproduces is reported as having left its class", () => {
    const remaining = literalsAtP.slice(0, 2);
    const comparison = compareWithAllowlist(remaining, listing([literalClass, ["one", "two", "three"]]));
    assert.deepEqual(comparison, {
      ...clean,
      changed: [{ cls: { key: literalClass, findings: remaining }, left: ["three"], joined: [] }],
    });
    assert.notEqual(renderAllowlistFailure(comparison), undefined);
  });

  test("a reproducing tile its class does not list is reported as having joined it", () => {
    const comparison = compareWithAllowlist(literalsAtP, listing([literalClass, ["one", "two"]]));
    assert.deepEqual(comparison, {
      ...clean,
      changed: [{ cls: { key: literalClass, findings: literalsAtP }, left: [], joined: ["three"] }],
    });
    assert.notEqual(renderAllowlistFailure(comparison), undefined);
  });

  test("a class reproducing for as many tiles as listed, one of them different, is reported", () => {
    const comparison = compareWithAllowlist(literalsAtP, listing([literalClass, ["one", "two", "four"]]));
    assert.deepEqual(comparison, {
      ...clean,
      changed: [{ cls: { key: literalClass, findings: literalsAtP }, left: ["four"], joined: ["three"] }],
    });
    assert.notEqual(renderAllowlistFailure(comparison), undefined);
  });

  test("a class listed by two entries is reported", () => {
    const known: AllowlistGroup[] = [
      { why: "first", entries: [[literalClass, ["one", "two", "three"]]] },
      { why: "second", entries: [[literalClass, ["one", "two", "three"]]] },
    ];
    const comparison = compareWithAllowlist(literalsAtP, known);
    assert.deepEqual(comparison, { ...clean, duplicated: [literalClass] });
    assert.notEqual(renderAllowlistFailure(comparison), undefined);
  });

  test("the text printed for unlisted and changed classes pastes into the allowlist and names each side and tile", () => {
    const findings = [...literalsAtP, finding("q/replace@1", "under-offer", "sensor", "four")];
    const failure = renderAllowlistFailure(
      compareWithAllowlist(findings, listing([literalClass, ["one", "two", "gone"]]))
    );
    assert.ok(failure !== undefined, "an unlisted class and a changed class fail the audit");

    for (const { where, tileName } of findings) {
      assert.ok(failure.includes(`// ${where}`), `the text names the side of ${tileName}`);
    }
    const commentLines = failure.split("\n").filter((line) => line.startsWith("//"));
    assert.ok(
      commentLines.some((line) => line.includes("[gone]") && !line.includes("[three]")),
      "one comment line names the tile that left the class"
    );
    assert.ok(
      commentLines.some((line) => line.includes("[three]") && !line.includes("[gone]")),
      "another comment line names the tile that joined the class"
    );

    // Under the unlisted and changed headings every line is a comment or an
    // entry, so a section body pastes into an `entries` array as it stands.
    const printed: AllowlistEntry[] = [];
    for (const section of failure.split("\n\n")) {
      for (const line of section.split("\n").slice(1)) {
        if (line.startsWith("//")) continue;
        assert.ok(line.startsWith("[") && line.endsWith("],"), `"${line}" is an entry line`);
        printed.push(JSON.parse(line.slice(0, -1)));
      }
    }
    assert.deepEqual(printed, [
      ["q/replace@1|under-offer|sensor", ["four"]],
      [literalClass, ["one", "two", "three"]],
    ]);
    assert.equal(renderAllowlistFailure(compareWithAllowlist(findings, listing(...printed))), undefined);
  });

  test("a class with several finding details names the tiles under each detail", () => {
    const mixed = [
      { ...literalsAtP[0], detail: "first detail" },
      { ...literalsAtP[1], detail: "second detail" },
      { ...literalsAtP[2], detail: "second detail" },
    ];
    const failure = renderAllowlistFailure(compareWithAllowlist(mixed, []));
    assert.ok(failure !== undefined, "an unlisted class fails the audit");
    const lines = failure.split("\n");
    assert.ok(
      lines.some((line) => line.startsWith("//") && line.includes("first detail") && line.endsWith("[one]")),
      "the first detail's line names its one tile"
    );
    assert.ok(
      lines.some((line) => line.startsWith("//") && line.includes("second detail") && line.endsWith("[two] [three]")),
      "the second detail's line names its two tiles"
    );
  });
});

/** Visit every rule in the brain, walking pages and child rules, with its document path. */
function forEachRule(brain: BrainDef, visit: (rule: IBrainRuleDef, path: string) => void): void {
  const walkRule = (rule: IBrainRuleDef, path: string) => {
    visit(rule, path);
    const children = rule.children();
    for (let i = 0; i < children.size(); i++) walkRule(children.get(i), `${path}/${i}`);
  };
  const pages = brain.pages();
  for (let p = 0; p < pages.size(); p++) {
    const rules = pages.get(p).children();
    for (let r = 0; r < rules.size(); r++) walkRule(rules.get(r), `${p}-${r}`);
  }
}

/** The count of trigger-mode rejections the whole brain currently compiles with. */
function triggerModeRejections(brain: BrainDef): number {
  const result = runBrainLinkPipeline(
    brain,
    { catalogs: catalogList(), actionResolver: services.runtime.actions, typeRegistry: services.runtime.types },
    services.shared.conversions
  );
  let count = 0;
  for (let i = 0; i < result.diagnostics.size(); i++) {
    const code = result.diagnostics.get(i).code as number;
    if (
      code === ParseDiagCode.OtherwiseTriggerNoPrecedingSiblingRule ||
      code === ParseDiagCode.ThenTriggerNoPrecedingSiblingRule
    ) {
      count++;
    }
  }
  return count;
}

/**
 * Whether the compiler accepts `mode` on `rule`: giving the rule that mode adds
 * no trigger-mode rejection to the brain's build. The rule's own mode is
 * restored before returning.
 */
function compilerAcceptsTriggerMode(brain: BrainDef, rule: IBrainRuleDef, mode: RuleTriggerMode): boolean {
  const original = rule.trigger();
  rule.setTrigger(RuleTriggerMode.When);
  const baseline = triggerModeRejections(brain);
  rule.setTrigger(mode);
  const probed = triggerModeRejections(brain);
  rule.setTrigger(original);
  return probed === baseline;
}

// ---- Rule build outcome (shared by the pins and the validation tests) ----

interface RuleBuildOutcome {
  /** True when the link pipeline produced a program with no error diagnostics. */
  pipelineClean: boolean;
  /** Diagnostic codes of error-severity pipeline diagnostics. */
  pipelineErrorCodes: number[];
  /** Parse diagnostic codes reported by parseRule. */
  parseCodes: number[];
  /** Parse diagnostics reported by parseRule, in report order. */
  parseDiags: ParseDiag[];
  /** Type diagnostic codes reported by parseRule. */
  typeCodes: number[];
  /** Every diagnostic message from both surfaces. */
  messages: string[];
}

function buildRule(when: IBrainTileDef[], doTiles: IBrainTileDef[]): RuleBuildOutcome {
  const { brain, rule } = newBrain("validation-probe");
  fill(rule, when, doTiles);
  const result = runBrainLinkPipeline(
    brain,
    { catalogs: catalogList(), actionResolver: services.runtime.actions, typeRegistry: services.runtime.types },
    services.shared.conversions
  );
  const outcome: RuleBuildOutcome = {
    pipelineClean: result.program !== undefined,
    pipelineErrorCodes: [],
    parseCodes: [],
    parseDiags: [],
    typeCodes: [],
    messages: [],
  };
  for (let i = 0; i < result.diagnostics.size(); i++) {
    const diag = result.diagnostics.get(i);
    outcome.messages.push(diag.message);
    if (diag.severity === "error") {
      outcome.pipelineClean = false;
      outcome.pipelineErrorCodes.push(diag.code as number);
    }
  }
  const parsed = parseRule(
    List.from(when),
    List.from(doTiles),
    catalogList(),
    services.shared.conversions,
    services.runtime.types,
    services.app.localizer,
    undefined,
    undefined,
    undefined,
    services.edit.operatorOverloads
  );
  for (let i = 0; i < parsed.parseResult.diags.size(); i++) {
    const diag = parsed.parseResult.diags.get(i);
    outcome.parseCodes.push(diag.code as number);
    outcome.parseDiags.push(diag);
    outcome.messages.push(diag.message);
  }
  for (let i = 0; i < parsed.typeInfo.diags.size(); i++) {
    const diag = parsed.typeInfo.diags.get(i);
    outcome.typeCodes.push(diag.code as number);
    outcome.messages.push(diag.message);
  }
  return outcome;
}

function compilesClean(when: IBrainTileDef[], doTiles: IBrainTileDef[]): boolean {
  const outcome = buildRule(when, doTiles);
  if (!outcome.pipelineClean) return false;
  if (outcome.parseCodes.length > 0) return false;
  for (const code of outcome.typeCodes) {
    if (code !== TypeDiagCode.DataTypeConverted) return false;
  }
  return true;
}

// ---- Compiler-validated gate dimensions ----
//
// Accessor/base pairing, rule-side placement, output providers, capability
// requirements, and WHEN-result consumption are validated by the compiler on
// both surfaces: parseRule reports the diagnostic, and the link pipeline
// rejects the brain with an error-severity diagnostic. The audit above relies
// on this: every gate dimension is judged by compiler acceptance, not by
// re-deriving the picker's contract.

describe("compiler validation of accessor pairing, placement, output providers, capability requirements, and WHEN-result consumers", () => {
  test("accessor on a base of a non-struct type is rejected", () => {
    const outcome = buildRule([], [probeTiles.numLit, probeTiles.accX]);
    assert.ok(
      outcome.typeCodes.includes(TypeDiagCode.AccessorBaseTypeMismatch),
      "parseRule reports AccessorBaseTypeMismatch"
    );
    assert.ok(
      outcome.pipelineErrorCodes.includes(TypeDiagCode.AccessorBaseTypeMismatch),
      "pipeline rejects with AccessorBaseTypeMismatch"
    );
    assert.ok(
      outcome.messages.some((m) => m.includes(`Field "x"`) && m.includes("ProbeVec") && m.includes("number")),
      "message names the field, its struct type, and the actual base type"
    );
  });

  test("accessor of a different struct type is rejected", () => {
    const outcome = buildRule([probeTiles.vecSensor, probeTiles.accRawX], []);
    assert.ok(
      outcome.typeCodes.includes(TypeDiagCode.AccessorBaseTypeMismatch),
      "parseRule reports AccessorBaseTypeMismatch"
    );
    assert.ok(
      outcome.pipelineErrorCodes.includes(TypeDiagCode.AccessorBaseTypeMismatch),
      "pipeline rejects with AccessorBaseTypeMismatch"
    );
    assert.ok(
      outcome.messages.some((m) => m.includes("ProbeRaw") && m.includes("ProbeVec")),
      "message names both struct types"
    );
  });

  test("tile placed on a rule side its placement excludes is rejected", () => {
    const doSideOnWhen = buildRule([probeTiles.beepActuator], []);
    assert.ok(
      doSideOnWhen.parseCodes.includes(ParseDiagCode.TilePlacementSideMismatch),
      "parseRule reports TilePlacementSideMismatch for a DO-side actuator on WHEN"
    );
    assert.ok(
      doSideOnWhen.pipelineErrorCodes.includes(ParseDiagCode.TilePlacementSideMismatch),
      "pipeline rejects a DO-side actuator on WHEN"
    );
    assert.ok(
      doSideOnWhen.messages.some((m) => m.includes(`"beep"`) && m.includes("WHEN")),
      "message names the tile and the side it appears on"
    );

    const whenSideOnDo = buildRule([], [probeTiles.seesSensor]);
    assert.ok(
      whenSideOnDo.parseCodes.includes(ParseDiagCode.TilePlacementSideMismatch),
      "parseRule reports TilePlacementSideMismatch for a WHEN-side sensor on DO"
    );
    assert.ok(
      whenSideOnDo.pipelineErrorCodes.includes(ParseDiagCode.TilePlacementSideMismatch),
      "pipeline rejects a WHEN-side sensor on DO"
    );
  });

  test("output tile with no providing sensor in scope is rejected", () => {
    const outcome = buildRule([], [probeTiles.driveActuator, probeTiles.beaconOutput]);
    assert.ok(
      outcome.parseCodes.includes(ParseDiagCode.OutputTileMissingProvider),
      "parseRule reports OutputTileMissingProvider"
    );
    assert.ok(
      outcome.pipelineErrorCodes.includes(ParseDiagCode.OutputTileMissingProvider),
      "pipeline rejects with OutputTileMissingProvider"
    );
    assert.ok(
      outcome.messages.some((m) => m.includes(`"signal"`) && m.includes("no providing action")),
      "message names the output tile and the missing provider"
    );
  });

  test("output tile with its providing sensor in the same rule compiles", () => {
    assert.ok(
      compilesClean([probeTiles.beaconSensor], [probeTiles.driveActuator, probeTiles.beaconOutput]),
      "an output paired with its declaring sensor compiles clean"
    );
  });

  test("output tile with its providing sensor in an ancestor rule compiles", () => {
    const { brain, rule } = newBrain("ancestor-provider");
    fill(rule, [probeTiles.beaconSensor], []);
    const child = rule.appendNewRule();
    fill(child, [], [probeTiles.driveActuator, probeTiles.beaconOutput]);
    const result = runBrainLinkPipeline(
      brain,
      { catalogs: catalogList(), actionResolver: services.runtime.actions, typeRegistry: services.runtime.types },
      services.shared.conversions
    );
    assert.ok(result.program !== undefined, "the pipeline produces a program");
    for (let i = 0; i < result.diagnostics.size(); i++) {
      assert.notEqual(result.diagnostics.get(i).severity, "error", result.diagnostics.get(i).message);
    }
  });

  test("capability-gated tile with no provider in scope is rejected", () => {
    const outcome = buildRule([], [probeTiles.driveActuator, probeTiles.gatedLit]);
    assert.ok(
      outcome.parseCodes.includes(ParseDiagCode.TileRequirementsNotProvided),
      "parseRule reports TileRequirementsNotProvided"
    );
    assert.ok(
      outcome.pipelineErrorCodes.includes(ParseDiagCode.TileRequirementsNotProvided),
      "pipeline rejects with TileRequirementsNotProvided"
    );
    const gated = outcome.parseDiags.find((d) => d.code === ParseDiagCode.TileRequirementsNotProvided);
    assert.equal(gated?.params?.tileId, probeTiles.gatedLit.tileId, "the diagnostic names the gated tile");
    assert.ok(
      gated?.params?.providerTileIds?.toArray().includes(probeTiles.beaconSensor.tileId),
      "the diagnostic suggests the providing sensor"
    );
  });

  test("capability-gated tile with its provider in the same rule compiles", () => {
    assert.ok(
      compilesClean([probeTiles.beaconSensor], [probeTiles.driveActuator, probeTiles.gatedLit]),
      "a gated tile paired with its capability provider compiles clean"
    );
  });

  test("capability-gated tile with its provider in an ancestor rule compiles", () => {
    const { brain, rule } = newBrain("ancestor-capability-provider");
    fill(rule, [probeTiles.beaconSensor], []);
    const child = rule.appendNewRule();
    fill(child, [], [probeTiles.driveActuator, probeTiles.gatedLit]);
    const result = runBrainLinkPipeline(
      brain,
      { catalogs: catalogList(), actionResolver: services.runtime.actions, typeRegistry: services.runtime.types },
      services.shared.conversions
    );
    assert.ok(result.program !== undefined, "the pipeline produces a program");
    for (let i = 0; i < result.diagnostics.size(); i++) {
      assert.notEqual(result.diagnostics.get(i).severity, "error", result.diagnostics.get(i).message);
    }
  });

  test("WHEN-result consumer with no WHEN result available is rejected", () => {
    const outcome = buildRule([], [probeTiles.replyActuator]);
    assert.ok(
      outcome.parseCodes.includes(ParseDiagCode.TileWhenResultUnavailable),
      "parseRule reports TileWhenResultUnavailable"
    );
    assert.ok(
      outcome.pipelineErrorCodes.includes(ParseDiagCode.TileWhenResultUnavailable),
      "pipeline rejects with TileWhenResultUnavailable"
    );
    assert.ok(
      outcome.messages.some((m) => m.includes(`"reply"`) && m.includes("WHEN")),
      "message names the consumer tile and the WHEN result it needs"
    );
  });

  test("WHEN-result consumer under an incompatible WHEN result is rejected", () => {
    const outcome = buildRule([probeTiles.numSensor], [probeTiles.vecReplyActuator]);
    assert.ok(
      outcome.parseCodes.includes(ParseDiagCode.TileWhenResultUnavailable),
      "parseRule reports TileWhenResultUnavailable"
    );
    assert.ok(
      outcome.pipelineErrorCodes.includes(ParseDiagCode.TileWhenResultUnavailable),
      "pipeline rejects with TileWhenResultUnavailable"
    );
    assert.ok(
      outcome.messages.some((m) => m.includes(`"vec reply"`) && m.includes("ProbeVec")),
      "message names the consumer tile and the required result type"
    );
  });

  test("WHEN-result consumer on a root rule's WHEN side is rejected", () => {
    const outcome = buildRule([probeTiles.echoSensor], [probeTiles.beepActuator]);
    assert.ok(
      outcome.parseCodes.includes(ParseDiagCode.TileWhenResultUnavailable),
      "parseRule reports TileWhenResultUnavailable for a WHEN-side consumer with no enclosing rule"
    );
    assert.ok(
      outcome.pipelineErrorCodes.includes(ParseDiagCode.TileWhenResultUnavailable),
      "pipeline rejects a WHEN-side consumer with no enclosing rule"
    );
  });

  test("WHEN-result consumer with its own compatible WHEN result compiles", () => {
    assert.ok(
      compilesClean([probeTiles.numSensor], [probeTiles.replyActuator]),
      "a DO-side consumer under its own compatible WHEN compiles clean"
    );
  });

  test("WHEN-result consumer under a WHEN result converting to its type compiles", () => {
    assert.ok(
      compilesClean([probeTiles.seesSensor], [probeTiles.replyActuator]),
      "a Number consumer under a Boolean WHEN compiles through the Boolean -> Number conversion"
    );
  });

  test("an ancestor's WHEN result satisfies a child rule's consumers on both sides", () => {
    const { brain, rule } = newBrain("ancestor-when-result");
    fill(rule, [probeTiles.numSensor], []);
    const whenChild = rule.appendNewRule();
    fill(whenChild, [probeTiles.echoSensor], [probeTiles.beepActuator]);
    const doChild = rule.appendNewRule();
    fill(doChild, [], [probeTiles.replyActuator]);
    const result = runBrainLinkPipeline(
      brain,
      { catalogs: catalogList(), actionResolver: services.runtime.actions, typeRegistry: services.runtime.types },
      services.shared.conversions
    );
    assert.ok(result.program !== undefined, "the pipeline produces a program");
    for (let i = 0; i < result.diagnostics.size(); i++) {
      assert.notEqual(result.diagnostics.get(i).severity, "error", result.diagnostics.get(i).message);
    }
  });

  test("placeholder degradation still compiles: missing tiles trip no validation", () => {
    const missing = new BrainTileMissingDef("probe.gone", "sensor", "gone");
    const missingOutput = new BrainTileMissingDef("tile.out->number:<number>.gone", "out", "gone output");
    const outcome = buildRule([missing], [missing, probeTiles.accX, missingOutput]);
    assert.ok(outcome.pipelineClean, "a degraded rule still links to a program");
    const validationCodes = [
      TypeDiagCode.AccessorBaseTypeMismatch as number,
      ParseDiagCode.TilePlacementSideMismatch,
      ParseDiagCode.OutputTileMissingProvider,
      ParseDiagCode.TileRequirementsNotProvided,
      ParseDiagCode.TileWhenResultUnavailable,
    ];
    for (const code of validationCodes) {
      assert.ok(!outcome.pipelineErrorCodes.includes(code), `pipeline does not emit ${code} for placeholders`);
      assert.ok(!outcome.parseCodes.includes(code), `parseRule does not emit ${code} for placeholders`);
      assert.ok(!outcome.typeCodes.includes(code), `parseRule does not emit ${code} for placeholders`);
    }
  });
});

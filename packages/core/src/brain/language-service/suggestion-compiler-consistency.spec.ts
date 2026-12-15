/**
 * Suggestion-compiler consistency audit.
 *
 * A two-sided oracle over the tile picker: for an enumerated set of insertion
 * positions across a corpus of small real brains, and every tile in the
 * catalog, both directions are checked against the brain compiler:
 *
 * - Under-offer: a tile the compiler accepts at a position (clean compile, or
 *   a completable incomplete expression) must be offered by suggestTiles.
 * - Over-offer: every offered tile must, when placed at the position, be
 *   accepted by the compiler (or be a completable incomplete step).
 *
 * A step is completable when a completion witness the search tries makes the
 * side accepted (see `listAcceptance`): completion-kit tiles, a required
 * argument run, an infix operator reading a value a tile of the side
 * produces, or, after an l-value whose type takes every value, an assignment.
 *
 * A position is the end of a side (`append`) or the index of a tile inside it
 * (`prefix@i`). A position inside a side is judged as an append after the
 * side's first `i` tiles: the picker's context is built over those tiles, and
 * the compiler judges them followed by the placed tile. Nothing at or behind
 * the position is read. A `prefix@i` position whose question an earlier
 * position asks is not audited (see `forEachAuditedPosition`).
 *
 * Expectations are derived by placing the tile and running the real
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
import { List, LogLevel, logger, type ReadonlyBitSet, type ReadonlyList, UniqueSet } from "@wendoo/core";
import {
  type BrainServices,
  type BrainTileKind,
  CoreControlFlowId,
  childRulePath,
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
  rootRulePath,
  TilePlacement,
} from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { Expr, ParseDiag, TypeInfoDiag } from "@wendoo/core/brain/compiler";
import {
  ancestorProviderScope,
  availableWhenResultType,
  type BrainBuildDiagnostic,
  getRuleWhenResultType,
  ParseDiagCode,
  type ProviderScope,
  parseBrainTiles,
  parseBrainTilesOpenEnd,
  parseRule,
  ruleSideSurroundings,
  runBrainLinkPipeline,
  TypeDiagCode,
  takesEveryValue,
} from "@wendoo/core/brain/compiler";
import { __test__grammar as grammar } from "@wendoo/core/brain/compiler/__test__";
import {
  availableTriggerModes,
  buildInsertionContext,
  countUnclosedParens,
  getTileOutputType,
  type InsertionContext,
  showsUnmendableProblem,
  suggestTiles,
} from "@wendoo/core/brain/language-service";
import { BrainDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import {
  BrainTileAccessorDef,
  BrainTileActuatorDef,
  BrainTileLiteralDef,
  BrainTileMissingDef,
  BrainTileModifierDef,
  type BrainTileOperatorDef,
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
  NativeType,
  NIL_VALUE,
  optional,
  param,
  repeated,
  seq,
  TARGET_ACTION_ID_BASE,
  TRUE_VALUE,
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
/** Struct type with no fields, which equal-to compares with itself and with nil. */
let markTypeId: TypeId;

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
  /**
   * DO-side actuator taking, in its bag, an optional choice of up to three
   * `forward` or up to three `left` (a `choice` of two repeats), and an optional `period`.
   */
  dashActuator: BrainTileActuatorDef;
  /** DO-side actuator taking, in its bag, up to three words each `forward` or `left` (a `repeat` of a `choice`), and an optional `period`. */
  hopActuator: BrainTileActuatorDef;
  /**
   * Inline Number sensor taking, in its bag, an optional `reach` named `rch`
   * and a `conditional` on it with a required branch each way: `soft` once
   * `rch` is placed, `left` otherwise.
   */
  ringSensor: BrainTileSensorDef;
  /** DO-side actuator taking, in a `seq`, a `forward` declared `required: false` and then a required `soft`. */
  nudgeActuator: BrainTileActuatorDef;
  /** Variable of the `any` type. */
  anyVar: BrainTileVariableDef;
  /** Inline no-arg value sensor whose output type is the `any` type. */
  anySensor: BrainTileSensorDef;
  /** Variable of the struct type with no fields, which equal-to compares with itself and with nil. */
  markVar: BrainTileVariableDef;
  /** Inline sensor taking an optional bare Number; its result is the struct type equal-to compares. */
  markSensor: BrainTileSensorDef;
  keepA: BrainTileModifierDef;
  keepB: BrainTileModifierDef;
  keepC: BrainTileModifierDef;
  keepD: BrainTileModifierDef;
  optSeqSensor: BrainTileSensorDef;
  longShortSensor: BrainTileSensorDef;
  minRepeatSensor: BrainTileSensorDef;
  bagSeqSensor: BrainTileSensorDef;
  optSeqActuator: BrainTileActuatorDef;
  longShortActuator: BrainTileActuatorDef;
  sharedOuterActuator: BrainTileActuatorDef;
  apartOuterActuator: BrainTileActuatorDef;
  chsSensor: BrainTileSensorDef;
  reqSensor: BrainTileSensorDef;
  pairVar: BrainTileVariableDef;
  /**
   * Variable of the struct type whose field `vec` is the struct type with
   * accessors, beside a Number and a String field: every type one of `vec`'s
   * fields has, it has itself. Its field `hold` reaches the struct no accessor
   * reads, which `stamp` takes, only through a second accessor, `token`.
   */
  nestVar: BrainTileVariableDef;
  /** Accessor for that struct's `vec` field. */
  accNestVec: BrainTileAccessorDef;
  /** Accessor for that struct's Number field. */
  accNestX: BrainTileAccessorDef;
  /** Accessor for that struct's String field. */
  accNestLabel: BrainTileAccessorDef;
  /** Accessor for that struct's `hold` field, a struct whose one field `token` is the struct no accessor reads. */
  accNestHold: BrainTileAccessorDef;
  /** Accessor for the `token` field of the struct `hold` gives. */
  accHoldToken: BrainTileAccessorDef;
  /** Actuator taking the struct with accessors or the single-field struct in one choice, and a number. */
  tierActuator: BrainTileActuatorDef;
  /** Inline sensor of the same spec as `tierActuator`; its result is a Number. */
  tierSensor: BrainTileSensorDef;
  /** Actuator taking a number and the struct with accessors, told apart by type. */
  tallyActuator: BrainTileActuatorDef;
  /** Inline sensor taking a number, the struct with accessors and the single-field struct, told apart by type. */
  outerSensor: BrainTileSensorDef;
  /**
   * Inline sensor taking a number, the struct with accessors and the
   * Buffer-convertible struct, told apart by type; its result is the
   * single-field struct.
   */
  innerSensor: BrainTileSensorDef;
  /** Inline sensor of the same spec as `tallyActuator`; its result is a Number. */
  holderSensor: BrainTileSensorDef;
  /** Inline sensor taking `reach` and the struct with accessors or the single-field struct in one choice. */
  readerSensor: BrainTileSensorDef;
  /**
   * Inline Boolean sensor taking an optional bare value of a struct no
   * accessor reads, which a registered conversion reaches from a Boolean and
   * from nothing else.
   */
  stampSensor: BrainTileSensorDef;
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

  // The bag-continuation probes: a choice of two repeated modifiers and a
  // repeated choice of two modifiers, each beside an optional parameter.
  const dashFn = fns.register(
    4134,
    "probe-dash",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(
      bag(
        optional(choice(repeated(mod("probe.forward"), { max: 3 }), repeated(mod("probe.left"), { max: 3 }))),
        optional(param("probe.period"))
      )
    )
  );
  probeTiles.dashActuator = new BrainTileActuatorDef("probe-dash", mkActionDescriptor("actuator", dashFn), {
    metadata: { label: "dash" },
  });
  const hopFn = fns.register(
    4135,
    "probe-hop",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(
      bag(repeated(choice(mod("probe.forward"), mod("probe.left")), { max: 3 }), optional(param("probe.period")))
    )
  );
  probeTiles.hopActuator = new BrainTileActuatorDef("probe-hop", mkActionDescriptor("actuator", hopFn), {
    metadata: { label: "hop" },
  });

  // A conditional standing in a bag with a required word in each branch, and
  // an argument declared `required: false` before a required one in a seq.
  probeTiles.ringSensor = inlineSensor(
    4136,
    "probe-ring",
    "ring",
    bag(optional({ ...param("probe.reach"), name: "rch" }), conditional("rch", mod("probe.soft"), mod("probe.left"))),
    CoreTypeIds.Number
  );
  const nudgeFn = fns.register(
    4137,
    "probe-nudge",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(seq({ ...mod("probe.forward"), required: false }, mod("probe.soft")))
  );
  probeTiles.nudgeActuator = new BrainTileActuatorDef("probe-nudge", mkActionDescriptor("actuator", nudgeFn), {
    metadata: { label: "nudge" },
  });

  // A variable and an inline sensor of the `any` type.
  probeTiles.anyVar = new BrainTileVariableDef("probe.anyVar", "anything", CoreTypeIds.Any, "probe-var-any");
  probeTiles.anySensor = inlineSensor(4138, "probe-any-read", "any reading", bag(), CoreTypeIds.Any);

  // Struct type with no fields, which equal-to compares with itself and with
  // nil: equal-to takes it on the left, so only that operator reads it.
  markTypeId = types.addStructType("ProbeMark", { atomId: 20005, fields: List.empty() });
  for (const [fnId, rightType] of [
    [4139, markTypeId],
    [4140, CoreTypeIds.Nil],
  ] as const) {
    services.edit.operatorOverloads.binary(
      CoreOpId.EqualTo,
      markTypeId,
      rightType,
      CoreTypeIds.Boolean,
      fnId,
      { exec: () => TRUE_VALUE },
      false
    );
  }
  probeTiles.markVar = new BrainTileVariableDef("probe.markVar", "mark", markTypeId, "probe-var-mark");
  probeTiles.markSensor = inlineSensor(4141, "probe-mark-read", "mark reading", bag(bareNumber()), markTypeId);

  // The keeping shapes: calls whose match the open end keeps waiting for a
  // word, each complete with no argument, as inline sensors and actuators, and
  // two actuators around them: one
  // whose optional sequence starts with the inner calls' first word, one whose
  // word no inner call declares.
  probeTiles.keepA = new BrainTileModifierDef("probe.keepA", { metadata: { label: "keep a" } });
  probeTiles.keepB = new BrainTileModifierDef("probe.keepB", { metadata: { label: "keep b" } });
  probeTiles.keepC = new BrainTileModifierDef("probe.keepC", { metadata: { label: "keep c" } });
  probeTiles.keepD = new BrainTileModifierDef("probe.keepD", { metadata: { label: "keep d" } });
  const keepA = () => mod("probe.keepA");
  const keepB = () => mod("probe.keepB");
  const keepC = () => mod("probe.keepC");
  const keepD = () => mod("probe.keepD");
  const keepNumber = () => param(CoreParameterId.AnonymousNumber, { anonymous: true });
  const keepActuator = (fnId: number, name: string, label: string, spec: BrainActionCallSpec) =>
    new BrainTileActuatorDef(
      name,
      mkActionDescriptor("actuator", fns.register(fnId, name, false, { exec: () => VOID_VALUE }, mkCallDef(spec))),
      { metadata: { label } }
    );
  probeTiles.optSeqSensor = inlineSensor(
    4142,
    "probe-opt-seq",
    "opt seq",
    optional(seq(keepA(), keepB())),
    CoreTypeIds.Number
  );
  probeTiles.longShortSensor = inlineSensor(
    4143,
    "probe-long-short",
    "long short",
    choice(seq(keepA(), keepB()), keepA()),
    CoreTypeIds.Number
  );
  probeTiles.minRepeatSensor = inlineSensor(
    4144,
    "probe-min-repeat",
    "min repeat",
    optional(repeated(keepA(), { min: 2 })),
    CoreTypeIds.Number
  );
  probeTiles.bagSeqSensor = inlineSensor(
    4145,
    "probe-bag-seq",
    "bag seq",
    optional(bag(seq(keepA(), keepB()))),
    CoreTypeIds.Number
  );
  probeTiles.optSeqActuator = keepActuator(4146, "probe-opt-seq-do", "opt seq do", optional(seq(keepA(), keepB())));
  probeTiles.longShortActuator = keepActuator(
    4147,
    "probe-long-short-do",
    "long short do",
    choice(seq(keepA(), keepB()), keepA())
  );
  probeTiles.sharedOuterActuator = keepActuator(
    4148,
    "probe-shared-outer",
    "shared outer",
    seq(keepNumber(), optional(seq(keepA(), keepD())))
  );
  probeTiles.apartOuterActuator = keepActuator(
    4149,
    "probe-apart-outer",
    "apart outer",
    seq(keepNumber(), optional(keepC()))
  );
  // Struct-valued calls whose result an accessor reads only where a later
  // tile ends them: one taking a modifier or a bare number in one choice, one
  // taking a parameter that requires its value.
  probeTiles.chsSensor = inlineSensor(
    4150,
    "probe-chs",
    "chs",
    bag(optional(choice(mod("probe.soft"), keepNumber()))),
    vecTypeId
  );
  probeTiles.reqSensor = inlineSensor(4151, "probe-req", "req", bag(param("probe.reach")), vecTypeId);
  // A struct whose only equal-to overload takes nil on the right.
  const pairTypeId = types.addStructType("ProbePair", { atomId: 20006, fields: List.empty() });
  services.edit.operatorOverloads.binary(
    CoreOpId.EqualTo,
    pairTypeId,
    CoreTypeIds.Nil,
    CoreTypeIds.Boolean,
    4152,
    { exec: () => TRUE_VALUE },
    false
  );
  probeTiles.pairVar = new BrainTileVariableDef("probe.pairVar", "pair", pairTypeId, "probe-var-pair");
  // A struct no accessor reads, reached by a conversion from a Boolean alone.
  const tokenTypeId = types.addStructType("ProbeToken", { atomId: 20008, fields: List.empty() });
  // A struct holding it, which `ProbeNest` below holds as its field `hold`.
  const holdTypeId = types.addStructType("ProbeHold", {
    atomId: 20009,
    fields: List.from([{ name: "token", typeId: tokenTypeId, fieldIndex: 0 }]),
  });
  // Calls whose bare values are told apart by type, among the options of a
  // one-option choice, so a value whose argument is filled is turned away
  // ("Typed Bare Values"), and a struct holding a struct.
  const nestTypeId = types.addStructType("ProbeNest", {
    atomId: 20007,
    fields: List.from([
      { name: "vec", typeId: vecTypeId, fieldIndex: 0 },
      { name: "x", typeId: CoreTypeIds.Number, fieldIndex: 1 },
      { name: "label", typeId: CoreTypeIds.String, fieldIndex: 2 },
      { name: "hold", typeId: holdTypeId, fieldIndex: 3 },
    ]),
  });
  probeTiles.nestVar = new BrainTileVariableDef("probe.nestVar", "nest", nestTypeId, "probe-var-nest");
  probeTiles.accNestVec = new BrainTileAccessorDef(nestTypeId, "vec", vecTypeId, { metadata: { label: "nest vec" } });
  probeTiles.accNestX = new BrainTileAccessorDef(nestTypeId, "x", CoreTypeIds.Number, {
    metadata: { label: "nest x" },
  });
  probeTiles.accNestLabel = new BrainTileAccessorDef(nestTypeId, "label", CoreTypeIds.String, {
    metadata: { label: "nest label" },
  });
  probeTiles.accNestHold = new BrainTileAccessorDef(nestTypeId, "hold", holdTypeId, {
    metadata: { label: "nest hold" },
  });
  probeTiles.accHoldToken = new BrainTileAccessorDef(holdTypeId, "token", tokenTypeId, {
    metadata: { label: "hold token" },
  });
  tiles.registerTileDef(new BrainTileParameterDef("anon.ProbeVec", vecTypeId, { hidden: true }));
  tiles.registerTileDef(new BrainTileParameterDef("anon.ProbeRaw", rawTypeId, { hidden: true }));
  tiles.registerTileDef(new BrainTileParameterDef("anon.ProbeSig", sigTypeId, { hidden: true }));
  const typed = (name: string) => param(`anon.${name}`, { anonymous: true });
  const tierSpec = () =>
    bag(optional(choice(bag(optional(choice(typed("ProbeVec"), typed("ProbeRaw"))), optional(keepNumber())))));
  const tallySpec = () => bag(optional(choice(bag(optional(keepNumber()), optional(typed("ProbeVec"))))));
  probeTiles.tierActuator = keepActuator(4153, "probe-tier", "tier", tierSpec());
  probeTiles.tierSensor = inlineSensor(4154, "probe-tier-read", "tier reading", tierSpec(), CoreTypeIds.Number);
  probeTiles.tallyActuator = keepActuator(4155, "probe-tally-up", "tally up", tallySpec());
  probeTiles.outerSensor = inlineSensor(
    4156,
    "probe-outer",
    "outer",
    choice(bag(optional(keepNumber()), optional(typed("ProbeVec")), optional(typed("ProbeRaw")))),
    CoreTypeIds.Number
  );
  probeTiles.innerSensor = inlineSensor(
    4157,
    "probe-inner",
    "inner",
    choice(bag(optional(keepNumber()), optional(typed("ProbeVec")), optional(typed("ProbeSig")))),
    rawTypeId
  );
  probeTiles.holderSensor = inlineSensor(4158, "probe-holder", "holder", tallySpec(), CoreTypeIds.Number);
  probeTiles.readerSensor = inlineSensor(
    4159,
    "probe-reader",
    "reader",
    bag(optional(param("probe.reach")), optional(choice(typed("ProbeVec"), typed("ProbeRaw")))),
    CoreTypeIds.Number
  );

  // The conversion from a Boolean to the struct no accessor reads, and a
  // sensor taking it: a number there waits for a reader, and only a
  // comparison inside a group around the number reads it to a Boolean.
  services.shared.conversions.register({
    id: 4211,
    fromType: CoreTypeIds.Boolean,
    toType: tokenTypeId,
    cost: 1,
    fn: { exec: () => NIL_VALUE },
  });
  tiles.registerTileDef(new BrainTileParameterDef("anon.ProbeToken", tokenTypeId, { hidden: true }));
  probeTiles.stampSensor = inlineSensor(
    4160,
    "probe-stamp",
    "stamp",
    bag(optional(typed("ProbeToken"))),
    CoreTypeIds.Boolean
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
   * yields its append position and no position inside it. Absent or false, each
   * side also yields a prefix position before every tile (see `Position`).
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
    // A struct whose field reaches the type `stamp` takes only through a
    // second accessor, at the start of `stamp`'s bare value inside `send`'s
    // and after each accessor of the path.
    sideEntry("bare-slot-struct-two-accessors-deep", RuleSide.Do, [
      t.sendActuator,
      t.stampSensor,
      t.nestVar,
      t.accNestHold,
      t.accHoldToken,
    ]),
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
    unsharedRightOperandCorpus(),
    groupedArgumentValueCorpus(),
    openCallCorpus(),
    unmendableDiagCorpus(),
    anyValueCorpus(),
    openingParenthesisCorpus(),
    unfinishedOtherSideCorpus(),
    statementSensorWordCorpus(),
    typingRuleProblemCorpus(),
    keepingCorpus(),
    turnedAwayValueCorpus(),
    heldAssignedPlacedCorpus(),
    waitingValueCorpus(),
    operatorReachCorpus()
  );
}

/**
 * Corpus brains where an infix operator carries a value on to a type its
 * place takes, audited at append positions only, one entry for each prefix
 * length given. On WHEN, with `beep` on DO, in the group of `stamp`'s
 * argument, which takes a struct a Boolean converts to: a sum, which the
 * arithmetic and comparison operators carry on and the closing parenthesis
 * does not end; the comparison of the sum, which the group closes; the struct
 * with accessors, whose Number field a comparison carries on. After AND, the
 * nil literal, which only a comparison with nil makes a Boolean. On DO, the
 * nil literal filling the group of `tier`'s argument, which no Boolean
 * reaches: no comparison follows it, and the group closes. The empty group of
 * `stamp`'s argument is not audited here: directly inside an opening
 * parenthesis, the statement-level sensors the parser accepts are the limit
 * `KNOWN_DISCREPANCIES` lists for that position kind.
 */
function operatorReachCorpus(): CorpusEntry[] {
  const t = probeTiles;
  const op = (id: string) => services.edit.tiles.get(mkOperatorTileId(id))!;
  const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  const close = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
  const nil = services.edit.tiles.get(mkLiteralTileId(CoreTypeIds.Nil, "nil"))!;
  const [plus, lt, eq, and] = [CoreOpId.Add, CoreOpId.LessThan, CoreOpId.EqualTo, CoreOpId.And].map(op);
  const W = RuleSide.When;
  const D = RuleSide.Do;
  const sides: [string, RuleSide, IBrainTileDef[], number[]][] = [
    ["stamp-group-sum", W, [t.stampSensor, open, t.numLit, plus, t.numLit, lt, t.numLit, close], [5, 7, 8]],
    ["stamp-group-struct", W, [t.stampSensor, open, t.vecVar, t.accX, lt, t.numLit, close], [3, 4, 6, 7]],
    ["and-nil", W, [t.boolLit, and, nil, eq, nil], [3, 5]],
    ["tier-group-nil", D, [t.tierActuator, open, nil, close], [3, 4]],
  ];
  const entries: CorpusEntry[] = [];
  for (const [name, side, tiles, lengths] of sides) {
    for (const k of lengths) {
      const entry = sideEntry(
        `operator-reach-${name}-${k}`,
        side,
        tiles.slice(0, k),
        side === W ? [t.beepActuator] : []
      );
      entries.push({ ...entry, appendOnly: true });
    }
  }
  return entries;
}

/**
 * Corpus brains where an open value its argument does not take waits for a
 * reader, audited at append positions only, one entry for each prefix length
 * given, from the one that ends the waiting value (the positions before, and
 * the operand after a comparison, are asked by the other corpora): on WHEN, a
 * number in `relay`'s Buffer argument, bare, in a group of its own, and with
 * the call in a group, which no reader reads; on DO, a value of the `any` type as
 * `reach`'s value, and one in `tier`'s struct argument before a struct its
 * tier then turns away; on WHEN, a number in `stamp`'s argument read by a
 * comparison inside a group of its own, which gets no closing parenthesis
 * before the comparison; and a struct in a group in
 * `sweep`'s Number argument whose only reader, equal-to, reads it inside the
 * group and not after it. A WHEN side has `beep` on DO.
 */
function waitingValueCorpus(): CorpusEntry[] {
  const t = probeTiles;
  const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  const close = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
  const eq = services.edit.tiles.get(mkOperatorTileId(CoreOpId.EqualTo))!;
  const nil = services.edit.tiles.get(mkLiteralTileId(CoreTypeIds.Nil, "nil"))!;
  const W = RuleSide.When;
  const D = RuleSide.Do;
  const sides: [string, RuleSide, IBrainTileDef[], number[]][] = [
    ["bare-number-in-buffer", W, [t.relaySensor, t.numLit], [2]],
    ["grouped-number-in-buffer", W, [t.relaySensor, open, t.numLit], [3]],
    ["side-group-number-in-buffer", W, [open, t.relaySensor, t.numLit], [3]],
    ["any-as-parameter-value", D, [t.towActuator, t.reachParam, t.anyVar], [3]],
    ["any-before-turned-away-struct", D, [t.tierActuator, t.anyVar, t.vecVar], [2, 3]],
    ["number-read-in-group", W, [t.stampSensor, open, t.numLit, eq, t.numLit, close], [3, 5, 6]],
    ["struct-read-in-group", W, [t.sweepSensor, open, t.markVar, eq, nil, close], [3, 5, 6]],
  ];
  const entries: CorpusEntry[] = [];
  for (const [name, side, tiles, lengths] of sides) {
    for (const k of lengths) {
      const entry = sideEntry(
        `waiting-value-${name}-${k}`,
        side,
        tiles.slice(0, k),
        side === W ? [t.beepActuator] : []
      );
      entries.push({ ...entry, appendOnly: true });
    }
  }
  return entries;
}

/**
 * Corpus brains where a bare value is turned away by its tier, audited at
 * append positions only, one entry for each prefix of each side from the
 * prefix given (the positions before are asked by the other corpora): on DO,
 * a struct whose argument is filled and a reader of it, and a value after a
 * closed value its argument rejects; on WHEN in a group, a struct whose
 * argument is filled; on DO, a value two readers deep; on WHEN, a value two
 * calls turn away whose reader the outer call takes, and a struct standing in
 * an inner call's argument whose reader the outer call takes. A WHEN side has
 * `beep` on DO.
 */
function turnedAwayValueCorpus(): CorpusEntry[] {
  const t = probeTiles;
  const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  const W = RuleSide.When;
  const D = RuleSide.Do;
  const sides: [RuleSide, IBrainTileDef[], number][] = [
    [D, [t.tierActuator, t.rawVar, t.vecVar, t.accX], 2],
    [D, [t.tierActuator, t.strVar, t.vecVar, t.accX], 2],
    [W, [open, t.tierSensor, t.rawVar, t.vecVar, t.accX], 4],
    [D, [t.tallyActuator, t.vecVar, t.nestVar, t.accNestVec, t.accX], 2],
    [W, [open, t.outerSensor, t.vecVar, t.innerSensor, t.numLit, t.vecVar, t.vecVar, t.accX], 7],
    [W, [open, t.readerSensor, t.reachParam, t.holderSensor, t.vecVar, t.nestVar, t.accNestVec], 6],
  ];
  const entries: CorpusEntry[] = [];
  const named = new Set<string>();
  for (const [side, tiles, from] of sides) {
    for (let k = from; k <= tiles.length; k++) {
      const prefix = tiles.slice(0, k);
      const slug = prefix.map((tile) =>
        tile === open
          ? "open"
          : tileName(tile)
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
      );
      const name = `turned-away-${sideName(side)}-${slug.join("-")}`;
      if (named.has(name)) continue;
      named.add(name);
      entries.push({ ...sideEntry(name, side, prefix, side === W ? [t.beepActuator] : []), appendOnly: true });
    }
  }
  return entries;
}

/**
 * Corpus brains of the five rules that judge a value by everything that
 * decides it ("Held, assigned and placed values" of
 * `docs/devs/call-spec-matching.md`), each audited at its end and at every
 * position inside it, but the chain whose stored type cannot settle, audited
 * at its end only. A held call: after `tally up $vec`, `chs`, a `vec` sensor,
 * there is a second `vec`, which the tier turns away and the surplus holds;
 * its word `soft` ends it and `x` reads it to the number `tally up` takes;
 * `locate`, whose required number no word follows, is read in a group;
 * `drive` around a held value takes none of its words. A held number sensor
 * no reader reaches, by editing (`tally up 1 ring reach 1`): a word ends it,
 * and nothing reads its number once ended. Assigned values: a target of the
 * `any` type inside an assignment to a number, an assignment in a group as an
 * operand and as a struct an accessor reads, a field target, and, by editing,
 * a chain whose stored type cannot settle. A value offered for a reader inside
 * a group: `holder` (the spec of `tally up`, a number result) takes `vec` in
 * `drive`, which takes no `vec`, so a second `vec` is held; in `tally up`,
 * which takes it, the side written with the reader's value first; and the
 * limit: after `tally up ( holder $vec`, a second `vec` is not offered. A
 * variable of the `any` type offered for the assignment that reads it: after
 * an assignment operator, in a group there and under `neg` there, and in a
 * group that is an operand; its prefixes ask where it is not offered, after
 * `add` and after `neg`.
 */
function heldAssignedPlacedCorpus(): CorpusEntry[] {
  const t = probeTiles;
  const op = (id: string) => services.edit.tiles.get(mkOperatorTileId(id))!;
  const assign = op(CoreOpId.Assign);
  const plus = op(CoreOpId.Add);
  const neg = op(CoreOpId.Negate);
  const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  const close = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
  const onDo = (name: string, tiles: IBrainTileDef[]) => sideEntry(`held-assigned-placed-${name}`, RuleSide.Do, tiles);
  return [
    onDo("read-by-assignment", [t.numVar, assign, t.anyVar, assign, t.numLit]),
    onDo("read-by-assignment-in-group", [t.numVar, assign, open, t.anyVar, assign, t.numLit, close]),
    onDo("read-by-assignment-in-operand-group", [t.numVar, plus, open, t.anyVar, assign, t.numLit, close]),
    onDo("read-by-assignment-under-prefix", [t.numVar, assign, neg, open, t.anyVar, assign, t.numLit, close]),
    onDo("held-call-word", [t.tallyActuator, t.vecVar, t.chsSensor, t.softMod, t.accX]),
    onDo("held-call-in-group", [t.tallyActuator, t.vecVar, open, t.locateSensor, t.numLit, close, t.accX]),
    onDo("held-around-call", [t.driveActuator, t.holderSensor, t.vecVar, t.vecVar, t.accX, t.driveMod]),
    onDo("held-unread-once-ended", [t.tallyActuator, t.numLit, t.ringSensor, t.reachParam, t.numLit]),
    onDo("assigned-through-any", [t.numVar, assign, t.anyVar, assign, t.vecVar, t.accX]),
    onDo("assigned-in-operand-group", [t.numVar, plus, open, t.numVar, assign, t.numLit, close]),
    onDo("assigned-group-read", [t.numVar, assign, open, t.anyVar, assign, t.vecVar, close, t.accX]),
    onDo("assigned-field", [t.vecVar, t.accX, assign, t.numLit]),
    { ...onDo("assigned-unsettled", [t.numVar, assign, t.vecVar, assign]), appendOnly: true },
    onDo("placed-held-in-group", [t.driveActuator, open, t.holderSensor, t.vecVar, t.vecVar, t.accX, close]),
    onDo("placed-reader-first", [t.tallyActuator, open, t.holderSensor, t.vecVar, t.accX, t.vecVar, close]),
    onDo("placed-limit", [t.tallyActuator, open, t.holderSensor, t.vecVar]),
  ];
}

/**
 * The sides where the open end keeps a match waiting for a word, audited at
 * the end of every prefix from the probed call on: an optional of a sequence, a choice of a longer
 * and a shorter option, a repeat with a `min`, and a bag item that is a
 * sequence, alone, under an operator, in a group and as an argument value of
 * an actuator around them; an actuator around a waiting call that continues
 * with the inner call's first word, and one whose word the inner call does not
 * declare (a call takes no word of its own while a call inside it waits for
 * a word); struct-valued calls whose result only a later tile can make readable
 * (`7 equal to chs`, `7 equal to req`); and the right operand after a struct
 * whose only equal-to overload takes nil, and a complete number there.
 */
function keepingCorpus(): CorpusEntry[] {
  const t = probeTiles;
  const op = (id: string) => services.edit.tiles.get(mkOperatorTileId(id))!;
  const plus = op(CoreOpId.Add);
  const eq = op(CoreOpId.EqualTo);
  const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  const close = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
  const W = RuleSide.When;
  const D = RuleSide.Do;
  const [a, b, c, d, seven] = [t.keepA, t.keepB, t.keepC, t.keepD, t.numLit];
  // Each side with the length of its first prefix audited: the prefixes
  // before the probed call or value are asked by the other corpora.
  const sides: [RuleSide, IBrainTileDef[], number][] = [
    [W, [t.optSeqSensor, a, b], 1],
    [W, [t.longShortSensor, a, b], 1],
    [W, [t.minRepeatSensor, a, a, a], 1],
    [W, [t.bagSeqSensor, a, b], 1],
    [D, [t.optSeqActuator, a, b], 1],
    [D, [t.longShortActuator, a, b], 1],
    [W, [seven, plus, t.optSeqSensor, a, b], 3],
    [W, [seven, plus, t.longShortSensor, a, b], 3],
    [W, [open, t.longShortSensor, a, close], 2],
    [W, [open, t.minRepeatSensor, a, a], 2],
    [D, [t.sharedOuterActuator, t.optSeqSensor, a, d], 1],
    [D, [t.sharedOuterActuator, t.longShortSensor, a, d], 2],
    [D, [t.sharedOuterActuator, t.minRepeatSensor, a, a, d], 2],
    [D, [t.apartOuterActuator, t.optSeqSensor, a, b, c], 1],
    [D, [t.apartOuterActuator, t.bagSeqSensor, a, b, c], 2],
    [W, [seven, eq, t.chsSensor, seven], 3],
    [W, [seven, eq, t.reqSensor, t.reachParam, seven], 3],
    [W, [t.pairVar, eq, seven], 1],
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
  for (const [side, tiles, from] of sides) {
    for (let k = from; k <= tiles.length; k++) {
      const prefix = tiles.slice(0, k);
      const name = `keeping-${sideName(side)}-${prefix.map(slug).join("-")}`;
      if (named.has(name)) continue;
      named.add(name);
      entries.push({ ...sideEntry(name, side, prefix, side === W ? [t.beepActuator] : []), appendOnly: true });
    }
  }
  return entries;
}

/**
 * Corpus brains whose tiles before a position are opening parentheses alone,
 * besides WHEN `(` (in the open-call corpus) and an opening parenthesis at the
 * start of a bare value (in the grouped-argument-value and open-call corpora):
 * one on DO, and two on WHEN.
 */
function openingParenthesisCorpus(): CorpusEntry[] {
  const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  return [
    sideEntry("opening-parenthesis-do", RuleSide.Do, [open]),
    sideEntry("opening-parentheses-when", RuleSide.When, [open, open], [probeTiles.beepActuator]),
  ];
}

/**
 * Corpus brains whose WHEN side is unfinished while a DO side is judged: an
 * unclosed group around `beacon`, which gives the DO side its output key and
 * capability, and a Boolean statement-level sensor's parameter word awaiting
 * its value, under a WHEN-result consumer. Judging a DO-side tile finishes the
 * WHEN side, so it keeps what its tiles give the DO side (see
 * `pipelineAccepts`).
 */
function unfinishedOtherSideCorpus(): CorpusEntry[] {
  const t = probeTiles;
  const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  return [
    sideEntry("unfinished-when-provider", RuleSide.When, [open, t.beaconSensor], [t.beepActuator]),
    sideEntry("unfinished-when-boolean-result", RuleSide.When, [t.sweepSensor, t.reachParam], [t.replyActuator]),
  ];
}

/**
 * Corpus brains for a statement-level sensor's words inside a group and under
 * operators, and an actuator's bare value after a parameter's value, audited at
 * their end: `sweep` in an unclosed group after its modifier; `sweep` with a
 * parameter's value as the right operand of `and`; `sees` alone and `sweep`
 * with a parameter word awaiting its value, each under two prefix operators;
 * `gauge` with a lone parameter word in an unclosed group, where an accessor or
 * the closing parenthesis may follow; and `tow` with a parameter's value and a
 * bare value holding an open operator. A WHEN side has `beep` on DO.
 */
function statementSensorWordCorpus(): CorpusEntry[] {
  const t = probeTiles;
  const op = (id: string) => services.edit.tiles.get(mkOperatorTileId(id))!;
  const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  const not = op(CoreOpId.Not);
  const entries: CorpusEntry[] = [];
  const add = (name: string, side: RuleSide, tiles: IBrainTileDef[]) => {
    const other = side === RuleSide.When ? [t.beepActuator] : [];
    entries.push({ ...sideEntry(`statement-sensor-word-${name}`, side, tiles, other), appendOnly: true });
  };
  add("group-after-modifier", RuleSide.When, [open, t.sweepSensor, t.softMod]);
  add("right-operand-parameter-value", RuleSide.When, [
    t.boolLit,
    op(CoreOpId.And),
    t.sweepSensor,
    t.paceParam,
    t.numLit,
  ]);
  add("under-two-prefix-operators-own-word", RuleSide.When, [not, not, t.seesSensor]);
  add("under-two-prefix-operators-lone-word", RuleSide.When, [not, not, t.sweepSensor, t.reachParam]);
  add("group-lone-word", RuleSide.When, [open, t.gaugeSensor, t.paceParam]);
  add("actuator-parameter-value-then-bare-value-operator", RuleSide.Do, [
    t.towActuator,
    t.paceParam,
    t.numLit,
    t.numLit,
    op(CoreOpId.Add),
  ]);
  return entries;
}

/**
 * Corpus brains whose tiles hold a problem the typing rule shows, audited at
 * every position. A call's struct result waits for an accessor where it
 * stands, as the right operand of equal-to after a number and as the value
 * assigned to a Number variable: `locate`, whose bare value leaves no word
 * that can end the call, and `gauge`, whose `soft` and lone `pace` can end it.
 * An infix operator's left operand has a type over which no right operand
 * makes it resolve: a struct before `and`, `or`, `plus` and `equal to`, also
 * inside a group as a bare value, with the right operand open, complete or
 * under `not`, and as the left operand of a later operator; a value of the
 * `any` type, a variable and a call, before `and`, `plus`, `equal to` and `or`.
 * An operator expression off the append spine, which no placed tile changes,
 * does not resolve over its operands' types: a sum of a number and a struct
 * and the negation of a struct, in a closed group or as the left operand of
 * `and` or `or`; a comparison of a number with a struct call's result before
 * `and`; and on DO a sum as an actuator's bare value or parameter value that a
 * later word ends. Beside them stands the same sum on the spine, which an
 * accessor mends. A closed argument value that fits its argument by no
 * conversion: a struct as an actuator's parameter value and bare value, a
 * later parameter word or modifier ending it, and as a statement-level
 * sensor's parameter value a modifier ends. A struct no accessor reads but
 * that equal-to compares, as the right operand of `and`, where only equal-to
 * reads it: the `mark` variable, and the `mark reading` sensor's result before
 * and after its bare value; and that sensor's result as the right operand of
 * equal-to after a number, where an appended equal-to takes the comparison
 * instead. That sensor's result, its bare value placed, as the parameter value
 * and as the bare value of the statement-level `sweep`: a tile of `sweep` would
 * end the call unread, and equal-to, which does not extend a sensor's argument
 * value outside a group, cannot read it there.
 * A WHEN side has `beep` on DO.
 */
function typingRuleProblemCorpus(): CorpusEntry[] {
  const t = probeTiles;
  const op = (id: string) => services.edit.tiles.get(mkOperatorTileId(id))!;
  const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  const close = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
  const [eq, and, plus, not] = [op(CoreOpId.EqualTo), op(CoreOpId.And), op(CoreOpId.Add), op(CoreOpId.Not)];
  const onWhen = (name: string, tiles: IBrainTileDef[]) =>
    sideEntry(`typing-rule-${name}`, RuleSide.When, tiles, [t.beepActuator]);
  return [
    onWhen("unreadable-call-result-right-operand", [t.numLit, eq, t.locateSensor, t.numLit]),
    sideEntry("typing-rule-unreadable-call-result-assigned-value", RuleSide.Do, [
      t.numVar,
      op(CoreOpId.Assign),
      t.locateSensor,
      t.numLit,
    ]),
    onWhen("readable-call-result-bare-value", [t.numLit, eq, t.gaugeSensor, t.numLit]),
    onWhen("readable-call-result-modifier", [t.numLit, eq, t.gaugeSensor, t.softMod]),
    onWhen("unresolvable-and", [t.vecVar, and]),
    onWhen("unresolvable-or", [t.vecVar, op(CoreOpId.Or)]),
    onWhen("unresolvable-plus", [t.vecVar, plus]),
    onWhen("unresolvable-equal-to", [t.vecVar, eq]),
    onWhen("unresolvable-and-in-group-bare-value", [t.sweepSensor, open, t.vecVar, and]),
    onWhen("failed-left-operand-and", [t.numLit, plus, t.vecVar, and]),
    onWhen("unresolvable-and-right-operand-complete", [t.vecVar, and, t.numLit]),
    onWhen("unresolvable-and-right-operand-under-prefix", [t.vecVar, and, not]),
    onWhen("unresolvable-plus-right-operand-complete", [t.vecVar, plus, t.numLit]),
    onWhen("unresolvable-sum-left-operand-and", [t.vecVar, plus, t.numLit, and]),
    onWhen("unresolvable-sum-left-operand-plus", [t.vecVar, plus, t.numLit, plus]),
    onWhen("any-left-operand-and", [t.anyVar, and]),
    onWhen("any-left-operand-plus", [t.anyVar, plus]),
    onWhen("any-left-operand-equal-to", [t.anyVar, eq]),
    onWhen("any-call-left-operand-or", [t.anySensor, op(CoreOpId.Or)]),
    onWhen("unresolved-sum-on-spine", [t.numLit, plus, t.vecVar]),
    onWhen("unresolved-sum-closed-group", [open, t.numLit, plus, t.vecVar, close]),
    onWhen("unresolved-sum-closed-group-left-operand-and", [open, t.numLit, plus, t.vecVar, close, and]),
    onWhen("unresolved-negation-left-operand-and", [not, t.vecVar, and]),
    onWhen("unresolved-negation-closed-group-left-operand-or", [open, not, t.vecVar, close, op(CoreOpId.Or)]),
    onWhen("unresolved-comparison-left-operand-and", [t.numLit, eq, t.locateSensor, t.numLit, and]),
    sideEntry("typing-rule-unresolved-sum-bare-value-then-word", RuleSide.Do, [
      t.towActuator,
      t.numLit,
      plus,
      t.vecVar,
      t.reachParam,
    ]),
    sideEntry("typing-rule-unresolved-sum-parameter-value-then-word", RuleSide.Do, [
      t.towActuator,
      t.reachParam,
      t.numLit,
      plus,
      t.vecVar,
      t.softMod,
    ]),
    sideEntry("typing-rule-unfitting-parameter-value-then-word", RuleSide.Do, [
      t.towActuator,
      t.reachParam,
      t.vecVar,
      t.paceParam,
    ]),
    sideEntry("typing-rule-unfitting-bare-value-then-word", RuleSide.Do, [t.towActuator, t.vecVar, t.reachParam]),
    sideEntry("typing-rule-unfitting-parameter-value-then-modifier", RuleSide.Do, [
      t.towActuator,
      t.reachParam,
      t.vecVar,
      t.softMod,
    ]),
    sideEntry("typing-rule-unfitting-bare-value-then-modifier", RuleSide.Do, [t.towActuator, t.vecVar, t.softMod]),
    onWhen("unfitting-sensor-parameter-value-then-modifier", [t.sweepSensor, t.reachParam, t.vecVar, t.softMod]),
    onWhen("operator-reads-call-result", [t.boolLit, and, t.markSensor]),
    onWhen("operator-reads-variable", [t.boolLit, and, t.markVar]),
    onWhen("operator-reads-call-result-bare-value", [t.boolLit, and, t.markSensor, t.numLit]),
    onWhen("operator-takes-larger-left-operand", [t.numLit, eq, t.markSensor]),
    onWhen("call-result-waits-in-parameter-value", [t.sweepSensor, t.reachParam, t.markSensor, t.numLit]),
    onWhen("call-result-waits-in-bare-value", [t.sweepSensor, t.markSensor, t.numLit]),
  ];
}

/**
 * Corpus brains for the `any` type on the value side. On the DO side: a value
 * assigned to the `any` variable, whose open value takes every value, a struct
 * there, which needs no accessor, and a sum there, whose open right operand
 * the operator types. On the WHEN side: the `any` variable and the `any`
 * sensor alone, after which no operator is offered, since no operator takes a
 * value of the `any` type. Each side is audited at every position. A value of
 * the `any` type fits no typed target, so a side holding one there is not in
 * the corpus: every position of the catalog's typed targets audits the two
 * tiles of the `any` type, which the picker withholds and the compiler
 * rejects there.
 */
function anyValueCorpus(): CorpusEntry[] {
  const t = probeTiles;
  const op = (id: string) => services.edit.tiles.get(mkOperatorTileId(id))!;
  const assign = op(CoreOpId.Assign);
  const plus = op(CoreOpId.Add);
  const onDo = (name: string, tiles: IBrainTileDef[]) => sideEntry(`any-value-${name}`, RuleSide.Do, tiles);
  const onWhen = (name: string, tiles: IBrainTileDef[]) =>
    sideEntry(`any-value-${name}`, RuleSide.When, tiles, [t.beepActuator]);
  return [
    onDo("assigned-to-any-number", [t.anyVar, assign, t.numLit]),
    onDo("assigned-to-any-struct", [t.anyVar, assign, t.vecVar]),
    onDo("assigned-to-any-sum", [t.anyVar, assign, t.numLit, plus, t.numLit]),
    onWhen("variable-alone", [t.anyVar]),
    onWhen("sensor-alone", [t.anySensor]),
  ];
}

/**
 * Corpus brains holding a lone parameter word: a word declaring
 * `optionalValue` and one not declaring it, each on an actuator and on a
 * statement-level sensor, at the end of the side and before an argument word.
 * Beside them stand a word with a value, for the position before the value,
 * and the same words on an actuator with a bare value slot.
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
 * value in place. Two more stand a struct as the right operand of equal-to
 * after a Number operand, a variable and a statement-level sensor's result
 * with its bare value, where the overloads taking a Number on the left include
 * one taking nil on the right; they are audited at their end
 * (`CorpusEntry.appendOnly`).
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
  const equalTo = op(CoreOpId.EqualTo);
  for (const [name, tiles] of [
    ["struct-variable", [t.numSensor, equalTo, t.vecVar]],
    ["struct-call", [t.numSensor, equalTo, t.gaugeSensor, t.numLit]],
  ] as const) {
    entries.push({
      ...sideEntry(`right-operand-equal-to-${name}`, RuleSide.When, [...tiles], [t.beepActuator]),
      appendOnly: true,
    });
  }
  return entries;
}

/**
 * Corpus brains, on the WHEN side with `beep` on DO, for the right operand of
 * an infix operator whose overloads share no right type over its left
 * operand's type: equal-to and not-equal-to after the nil literal, whose
 * overloads take nil, a Number, a Boolean and a String on the right and no
 * probe struct. Each is audited at append positions only, one entry for each
 * prefix length given, from the one that ends a struct standing as the right
 * operand: the struct before and after its accessor, in a group (open, closed,
 * read after it closes), under a prefix operator, two accessors from a Number
 * (`nest`'s `vec`, then `x`), and the same inside the group of `stamp`'s
 * argument, which takes a struct a Boolean converts to. The operand's start
 * is audited under `negative` outside a group alone: right after the operator
 * and inside a group, a statement-level sensor the parser accepts is not
 * offered, the limit `KNOWN_DISCREPANCIES` lists for the open right operands
 * of the corpus above.
 */
function unsharedRightOperandCorpus(): CorpusEntry[] {
  const t = probeTiles;
  const op = (id: string) => services.edit.tiles.get(mkOperatorTileId(id))!;
  const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  const close = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
  const nil = services.edit.tiles.get(mkLiteralTileId(CoreTypeIds.Nil, "nil"))!;
  const eq = op(CoreOpId.EqualTo);
  const neg = op(CoreOpId.Negate);
  const sides: [string, IBrainTileDef[], number[]][] = [
    ["equal-to-struct", [nil, eq, t.vecVar, t.accX], [3, 4]],
    ["not-equal-to-struct", [nil, op(CoreOpId.NotEqualTo), t.vecVar, t.accLabel], [3, 4]],
    ["equal-to-struct-in-group", [nil, eq, open, t.vecVar, t.accX, close], [4, 5, 6]],
    ["equal-to-closed-group", [nil, eq, open, t.vecVar, close, t.accX], [5, 6]],
    ["equal-to-struct-under-prefix", [nil, eq, neg, t.vecVar, t.accX], [3, 4, 5]],
    ["equal-to-struct-two-accessors", [nil, eq, t.nestVar, t.accNestVec, t.accX], [3, 4, 5]],
    ["argument-group-equal-to-struct", [t.stampSensor, open, nil, eq, t.vecVar, t.accX, close], [5, 6, 7]],
    ["argument-group-under-prefix", [t.stampSensor, open, nil, eq, neg, t.vecVar, t.accX, close], [6, 7, 8]],
  ];
  const entries: CorpusEntry[] = [];
  for (const [name, tiles, lengths] of sides) {
    for (const k of lengths) {
      const entry = sideEntry(`unshared-right-operand-${name}-${k}`, RuleSide.When, tiles.slice(0, k), [
        t.beepActuator,
      ]);
      entries.push({ ...entry, appendOnly: true });
    }
  }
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
 * Corpus brains whose tiles hold a problem no appended tile mends, audited at
 * append positions only. No tile placed after them makes the side compile.
 * Where the parse tree shows the problem -- an error node other than the
 * missing operand where the next tile goes, or an assignment node inside an
 * argument value -- nothing is offered. The error node is the empty or unfinished
 * expression of a closed group (alone; after an infix operator; under a prefix
 * operator; nested in a group; as a sensor's bare value and parameter's value
 * on WHEN; on DO as a bare value, a parameter's value, an assigned value, and
 * before the word a call requires), and such a group followed by an operator,
 * an accessor, a later bare value or a later word of its call; a stray tile,
 * alone, as an operand, and followed by further tiles; an assignment to a
 * target that takes none, at the root, as a bare value and as a parameter's
 * value; and the side's first expression as an error node, alone and followed
 * by tiles. The assignment node stands in a bare value, open or complete, a
 * parameter's value, a group as a bare value on DO and on WHEN, a later bare
 * value, and a group under an operator. An unclosed group that a further
 * argument of its call follows (a bare value, an opening parenthesis, a word)
 * is such a problem too: the open-end parse marks the group's expression
 * `unclosedAtTile`. A WHEN side has `beep` on DO.
 */
function unmendableDiagCorpus(): CorpusEntry[] {
  const t = probeTiles;
  const op = (id: string) => services.edit.tiles.get(mkOperatorTileId(id))!;
  const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  const close = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
  const plus = op(CoreOpId.Add);
  const not = op(CoreOpId.Not);
  const and = op(CoreOpId.And);
  const assign = op(CoreOpId.Assign);
  const empty = [open, close];
  const dangling = [open, t.numLit, plus, close];
  const entries: CorpusEntry[] = [];
  const add = (name: string, side: RuleSide, tiles: IBrainTileDef[]) => {
    const other = side === RuleSide.When ? [t.beepActuator] : [];
    entries.push({ ...sideEntry(`unmendable-diag-${name}`, side, tiles, other), appendOnly: true });
  };
  // A closed group holding a problem, last on the side.
  add("group-alone-empty", RuleSide.When, empty);
  add("group-alone-dangling-operator", RuleSide.When, dangling);
  add("group-alone-prefix-operator", RuleSide.When, [open, not, close]);
  add("group-alone-assignment-to-literal", RuleSide.When, [open, t.numLit, assign, t.numLit, close]);
  add("group-after-infix-empty", RuleSide.When, [t.numLit, plus, ...empty]);
  add("group-after-infix-dangling-operator", RuleSide.When, [t.numLit, plus, ...dangling]);
  add("group-under-prefix-empty", RuleSide.When, [not, ...empty]);
  add("group-under-prefix-dangling-operator", RuleSide.When, [not, open, t.boolLit, and, close]);
  add("group-nested-in-group", RuleSide.When, [open, ...dangling, close]);
  add("group-nested-in-unclosed-group", RuleSide.When, [open, t.numLit, plus, ...empty]);
  add("group-in-unclosed-group", RuleSide.When, [open, ...empty]);
  add("group-when-bare-value", RuleSide.When, [t.sweepSensor, ...empty]);
  add("group-when-parameter-value", RuleSide.When, [t.pingSensor, t.reachParam, ...dangling]);
  add("group-bare-value-empty", RuleSide.Do, [t.towActuator, ...empty]);
  add("group-bare-value-dangling-operator", RuleSide.Do, [t.towActuator, ...dangling]);
  add("group-bare-value-assignment-to-literal", RuleSide.Do, [t.towActuator, open, t.numLit, assign, t.numLit, close]);
  add("group-parameter-value", RuleSide.Do, [t.towActuator, t.reachParam, ...empty]);
  add("group-assigned-value-empty", RuleSide.Do, [t.numVar, assign, ...empty]);
  add("group-assigned-value-dangling-operator", RuleSide.Do, [t.numVar, assign, ...dangling]);
  add("group-before-required-word", RuleSide.Do, [t.haulActuator, ...empty]);
  // A closed group holding a problem, with tiles after it.
  add("group-then-operator", RuleSide.When, [...empty, plus]);
  add("group-then-operator-operand", RuleSide.When, [t.numLit, plus, ...empty, plus, t.numLit]);
  add("group-then-dangling-operator", RuleSide.When, [t.numLit, plus, ...empty, plus]);
  add("dangling-group-then-operator-operand", RuleSide.When, [...dangling, plus, t.numLit]);
  add("group-in-unclosed-group-then-operator-operand", RuleSide.When, [open, ...empty, plus, t.numLit]);
  add("group-then-accessor", RuleSide.When, [...empty, t.accX]);
  add("group-after-infix-then-accessor", RuleSide.When, [t.numLit, plus, ...empty, t.accX]);
  add("group-bare-value-then-operator-operand", RuleSide.When, [t.jitterSensor, ...empty, plus, t.numLit]);
  add("group-when-bare-value-then-operator-operand", RuleSide.When, [t.sweepSensor, ...empty, plus, t.numLit]);
  add("group-when-bare-value-then-word", RuleSide.When, [t.sweepSensor, ...empty, t.softMod]);
  add("group-bare-value-then-word", RuleSide.Do, [t.towActuator, ...empty, t.softMod]);
  add("group-parameter-value-then-word", RuleSide.Do, [t.towActuator, t.reachParam, ...empty, t.softMod]);
  add("group-bare-value-then-bare-value", RuleSide.Do, [t.steerActuator, ...empty, t.numLit]);
  add("assignment-group-then-operator-operand", RuleSide.Do, [
    t.towActuator,
    open,
    t.numLit,
    assign,
    t.numLit,
    close,
    plus,
    t.numLit,
  ]);
  add("group-then-stray-close", RuleSide.Do, [...empty, close]);
  // A stray tile.
  add("stray-close-alone", RuleSide.When, [close]);
  add("stray-close-under-prefix", RuleSide.When, [not, close]);
  add("stray-close-after-infix", RuleSide.When, [t.numLit, plus, close]);
  add("stray-close-under-prefix-then-operator-operand", RuleSide.When, [not, close, plus, t.numLit]);
  add("stray-close-then-operator-operand", RuleSide.When, [t.numLit, close, plus, t.numLit]);
  add("stray-close-then-value", RuleSide.When, [close, t.numLit]);
  // An assignment to a target that takes none.
  add("assignment-to-literal", RuleSide.When, [t.numLit, assign, t.numLit]);
  add("assignment-to-literal-then-operator-operand", RuleSide.When, [t.numLit, assign, t.numLit, plus, t.numLit]);
  add("assignment-to-literal-bare-value", RuleSide.Do, [t.towActuator, t.numLit, assign, t.numLit]);
  add("assignment-to-literal-bare-value-group", RuleSide.Do, [t.towActuator, t.numLit, assign, ...empty]);
  add("assignment-to-literal-parameter-value", RuleSide.Do, [t.towActuator, t.reachParam, t.numLit, assign, t.numLit]);
  // An assignment node inside an argument value.
  add("assignment-bare-value-open", RuleSide.Do, [t.towActuator, t.numVar, assign]);
  add("assignment-bare-value", RuleSide.Do, [t.towActuator, t.numVar, assign, t.numLit]);
  add("assignment-parameter-value", RuleSide.Do, [t.towActuator, t.reachParam, t.numVar, assign, t.numLit]);
  add("assignment-bare-value-group", RuleSide.Do, [t.towActuator, open, t.numVar, assign, t.numLit, close]);
  add("assignment-later-bare-value", RuleSide.Do, [t.steerActuator, t.numLit, t.numVar, assign, t.numLit]);
  add("assignment-group-under-operator", RuleSide.Do, [
    t.towActuator,
    t.numLit,
    plus,
    open,
    t.numVar,
    assign,
    t.numLit,
    close,
  ]);
  add("assignment-when-bare-value-group", RuleSide.When, [t.sweepSensor, open, t.numVar, assign, t.numLit, close]);
  // An unclosed group that a further argument of its call follows.
  add("unclosed-group-then-bare-value", RuleSide.Do, [t.steerActuator, open, t.numLit, t.numLit]);
  add("unclosed-group-then-open-group", RuleSide.Do, [t.steerActuator, open, t.numLit, open]);
  add("unclosed-group-around-closed-group-then-bare-value", RuleSide.Do, [
    t.steerActuator,
    open,
    open,
    t.numLit,
    close,
    t.numLit,
  ]);
  add("unclosed-group-parameter-value-then-word", RuleSide.Do, [
    t.towActuator,
    t.reachParam,
    open,
    t.numLit,
    t.softMod,
  ]);
  add("unclosed-group-when-bare-value-then-word", RuleSide.When, [t.sweepSensor, open, t.numLit, t.softMod]);
  return entries;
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
    // A bag item continuing its first match: a choice of two repeats keeps its
    // option and its repeat's max over the parameter between; a repeat of a
    // choice chooses anew at every repetition up to its max.
    [D, [t.dashActuator, forward, period, seven, forward, forward]],
    [D, [t.dashActuator, forward, left]],
    [D, [t.dashActuator, left, period, seven, forward]],
    [D, [t.hopActuator, forward, period, seven, left, forward]],
    [D, [t.hopActuator, left, left, left]],
    // A conditional in a bag whose branches each require a word: no word, the
    // else branch's word, the condition's word with the then branch's word after
    // it, and the else branch's word matched before the condition's word, which
    // keeps the else branch. A comparison closes the call after the else
    // branch's word and the condition's word, in both orders.
    [W, [t.ringSensor, plus, seven]],
    [W, [t.ringSensor, left, plus, seven]],
    [W, [t.ringSensor, t.reachParam, seven, t.softMod, plus, seven]],
    [W, [t.ringSensor, left, t.reachParam, seven, plus, seven]],
    [W, [t.ringSensor, left, t.reachParam, seven, greaterThan, seven]],
    [W, [t.ringSensor, t.reachParam, seven, left, greaterThan, seven]],
    // An argument declared `required: false` before a required one in a seq.
    [D, [t.nudgeActuator, t.softMod]],
    [D, [t.nudgeActuator, forward, t.softMod]],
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
  /**
   * For a position inside the side, the number of tiles before it: the index of
   * the tile a placed tile would replace or go before. The position is judged
   * as an append after the side's first `prefixLength` tiles; nothing at or
   * behind it is read. Undefined for the end of the side.
   */
  prefixLength?: number;
}

function sideName(side: RuleSide): string {
  return side === RuleSide.When ? "when" : "do";
}

/**
 * Every position of `entry`'s brain: each rule side's end, and unless the entry
 * is `appendOnly`, each index inside the side. The audit asks only the
 * positions `forEachAuditedPosition` selects from these, each question once.
 */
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
          key: `${ruleKey}/${sideName(side)}/prefix@${i}`,
          ruleKey,
          brain,
          rule,
          side,
          prefixLength: i,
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
 * The question a position asks: its side, the scope its rule hierarchy
 * supplies to the side, and the tiles before it. The picker and the compiler
 * read nothing else of a position, so two positions with one question get one
 * answer.
 */
function questionKey(pos: Position): string {
  return `${sideName(pos.side)}|${positionScope(pos).key}|${tileListKey(tilesBefore(pos))}`;
}

/**
 * Calls `visit` on the positions the audit asks about, each question once:
 * every append position of `entries`, then, in corpus order, each `prefix@i`
 * position whose question (see `questionKey`) no position before it asks. A
 * skipped `prefix@i` position is answered by the earlier position asking its
 * question. Each pass builds one corpus brain at a time. Returns the number of
 * distinct questions asked.
 */
function forEachAuditedPosition(entries: readonly CorpusEntry[], visit: (pos: Position) => void): number {
  const asked = new Set<string>();
  for (const entry of entries) {
    for (const pos of enumeratePositions(entry)) {
      if (pos.prefixLength !== undefined) continue;
      asked.add(questionKey(pos));
      visit(pos);
    }
  }
  for (const entry of entries) {
    for (const pos of enumeratePositions(entry)) {
      if (pos.prefixLength === undefined) continue;
      const question = questionKey(pos);
      if (asked.has(question)) continue;
      asked.add(question);
      visit(pos);
    }
  }
  return asked.size;
}

/**
 * The position `slot` names in the first rule of `entry`'s first page, such as
 * `do/append` or `when/prefix@1`. Fails the test when the rule has no such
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
 * `buildInsertionContext` over the side's tiles, the position's index and the
 * rule.
 */
function deriveContext(pos: Position): InsertionContext {
  return buildInsertionContext({
    side: pos.side,
    ruleDef: pos.rule,
    positionIndex: pos.prefixLength,
    existingTiles: pos.rule.side(pos.side).tiles(),
  });
}

// ---- Compiler oracle ----

type Verdict = "complete" | "incomplete" | "invalid";

/**
 * Parse diagnostics that mean "the expression is unfinished", not "wrong". A
 * missing operand, value or closing parenthesis counts only where an appended
 * tile can supply it: at the end of the side (see `isIncompleteness`).
 */
const INCOMPLETENESS_CODES = new Set<number>([
  ParseDiagCode.ExpectedExpressionInSubExpr,
  ParseDiagCode.ActionCallParseFailure,
  ParseDiagCode.ExpectedClosingParen,
]);

/**
 * Whether `diag`, a parse diagnostic of a side of `length` tiles, means the side
 * is unfinished. `ExpectedExpressionInSubExpr` and `ExpectedClosingParen` do
 * only when their span ends at the end of the side: a missing operand before an
 * argument word, a lone word that does not end the side, and a group that ends
 * at a tile it does not take are mended by no appended tile.
 */
function isIncompleteness(diag: { code: number; span: { to: number } }, length: number): boolean {
  if (!INCOMPLETENESS_CODES.has(diag.code)) return false;
  const byPosition =
    diag.code === ParseDiagCode.ExpectedExpressionInSubExpr || diag.code === ParseDiagCode.ExpectedClosingParen;
  return !byPosition || diag.span.to === length;
}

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
 * The WHEN-result type available to tiles on one side of a rule, derived from
 * the live rule tree the same way the picker and the compiler derive it.
 */
function whenResultAvailableFor(rule: IBrainRuleDef, side: RuleSide): TypeId | undefined {
  return availableWhenResultType(rule, side, services.shared.conversions, services.runtime.types);
}

/** Stable memo-key text for a capability set: its set bit indices. */
function bitSetKey(bits: ReadonlyBitSet): string {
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
 * the side's surroundings, which the output-provider and
 * capability-requirement checks read, and the available WHEN-result type the
 * WHEN-result check reads.
 */
interface SideScope {
  /** The side's surroundings, read through production (`ruleSideSurroundings`). */
  surroundings: ProviderScope;
  whenResult: TypeId | undefined;
  /** Memo-key text identifying the values. */
  key: string;
}

/** The scope of `side` of `rule`, read from the rule tree as it stands. */
function sideScope(rule: IBrainRuleDef, side: RuleSide): SideScope {
  const surroundings = ruleSideSurroundings(rule, side);
  const whenResult = whenResultAvailableFor(rule, side);
  const key = `${surroundings.outputKeys.toArray().sort().join(",")}|${bitSetKey(surroundings.capabilities)}|wr:${whenResult ?? ""}`;
  return { surroundings, whenResult, key };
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
 * scope the rest of the hierarchy supplies: the side's surroundings are handed
 * to `parseRule` as what the ancestors provide, the other side left empty, so
 * `parseRule` judges the side by exactly those surroundings.
 * "complete" means no diagnostics beyond informational conversions;
 * "incomplete" means only unfinished-expression diagnostics were produced, or
 * the open-end parse shows no problem a later tile cannot mend (a match kept
 * waiting for a tile) (type diagnostics are ignored: the unfinished tail cannot
 * type-check, so acceptance is decided by the completion search instead);
 * "invalid" means a structural or type error was reported.
 */
function sideVerdict(tiles: ReadonlyList<IBrainTileDef>, side: RuleSide, scope: SideScope): SideVerdict {
  const { surroundings, whenResult } = scope;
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
          surroundings.outputKeys,
          surroundings.capabilities,
          whenResult
        )
      : parseRule(
          empty,
          tiles,
          catalogList(),
          services.shared.conversions,
          services.runtime.types,
          services.app.localizer,
          surroundings.outputKeys,
          surroundings.capabilities,
          whenResult
        );
  let verdict: Verdict = "complete";
  for (let i = 0; i < result.parseResult.diags.size(); i++) {
    if (isIncompleteness(result.parseResult.diags.get(i), tiles.size())) {
      if (verdict === "complete") verdict = "incomplete";
    } else {
      verdict = "invalid";
      break;
    }
  }
  // A match the open end keeps waiting for a tile leaves the list unfinished,
  // where the parse with its end closed turns the waiting tiles away; so does
  // a value its tier turned away (the open end's surplus holds it), which a
  // reader placed after it can make a value an argument takes.
  if (verdict === "invalid") {
    const { conversions } = services.shared;
    const opened = parseBrainTilesOpenEnd(tiles, conversions, services.runtime.types, services.app.localizer);
    const surplus = opened.exprs.size() > 1 ? opened.exprs.get(1) : undefined;
    const heldTurnedAway = surplus?.kind === "errorExpr" && surplus.turnedAway === true;
    if (!showsUnmendableProblem(opened.exprs, tiles.size()) || heldTurnedAway) verdict = "incomplete";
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
 * (a struct value may await its accessor, or a struct field its own), and the
 * close paren. An accessor is tried only where `completionStepAllowed` lets it
 * follow.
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
    probeTiles.accNestVec,
    probeTiles.accNestX,
    probeTiles.accNestLabel,
    probeTiles.accNestHold,
    probeTiles.accHoldToken,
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
 * The tiles that finish `side` of `rule`, which parses unfinished: its own
 * tiles followed by up to two tiles drawn from the completion kit and the
 * argument words of the calls on it (each one `completionStepAllowed` lets
 * follow the tile before it), with its unclosed groups closed, such that the
 * side parses complete under its scope and, for a WHEN side, gives the rule
 * the WHEN result it gives as it stands. The shortest such list, in kit order,
 * is returned; undefined when the side does not parse unfinished or no such
 * list exists. The side is left as it was.
 */
function finishedSide(rule: IBrainRuleDef, side: RuleSide): List<IBrainTileDef> | undefined {
  const set = rule.side(side);
  const own = copyTiles(set.tiles());
  const tiles = copyTiles(own);
  const scope = sideScope(rule, side);
  if (sideVerdict(tiles, side, scope).verdict !== "incomplete") return undefined;
  const whenResultOf = () => getRuleWhenResultType(rule, services.shared.conversions, services.runtime.types);
  const whenResult = side === RuleSide.When ? whenResultOf() : undefined;
  const closeParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
  const finishing = (list: List<IBrainTileDef>): List<IBrainTileDef> | undefined => {
    const closed = copyTiles(list);
    for (let depth = countUnclosedParens(list); depth > 0; depth--) closed.push(closeParen);
    if (sideVerdict(closed, side, scope).verdict !== "complete") return undefined;
    if (side !== RuleSide.When) return closed;
    setSideTiles(set, closed);
    const sameWhenResult = whenResultOf() === whenResult;
    setSideTiles(set, own);
    return sameWhenResult ? closed : undefined;
  };
  const kit = completionKit().concat(argumentWordsOf(tiles));
  const last = tiles.size() > 0 ? tiles.get(tiles.size() - 1) : undefined;
  let finished = finishing(tiles);
  for (let i = 0; finished === undefined && i < kit.length; i++) {
    if (!completionStepAllowed(last, kit[i])) continue;
    tiles.push(kit[i]);
    finished = finishing(tiles);
    tiles.pop();
  }
  for (let i = 0; finished === undefined && i < kit.length; i++) {
    if (!completionStepAllowed(last, kit[i])) continue;
    tiles.push(kit[i]);
    for (let j = 0; finished === undefined && j < kit.length; j++) {
      if (!completionStepAllowed(kit[i], kit[j])) continue;
      tiles.push(kit[j]);
      finished = finishing(tiles);
      tiles.pop();
    }
    tiles.pop();
  }
  return finished;
}

/**
 * What changed from the scope `before` to the scope `after` of one side: the
 * output keys and capability bits one holds and the other does not, each named
 * as lost (held by `before` only) or gained (held by `after` only), and the
 * WHEN result when it differs. Undefined when the two scopes are equal.
 */
function scopeChange(before: SideScope, after: SideScope): string | undefined {
  if (before.key === after.key) return undefined;
  const changes: string[] = [];
  const keysOnlyIn = (from: SideScope, other: SideScope) => {
    const otherKeys = other.surroundings.outputKeys.toArray();
    return from.surroundings.outputKeys.toArray().filter((outputKey) => !otherKeys.includes(outputKey));
  };
  const bitsOnlyIn = (from: SideScope, other: SideScope) => {
    const only: number[] = [];
    const bits = from.surroundings.capabilities;
    for (let b = 0; !bits.isEmpty() && b <= bits.msb(); b++) {
      if (bits.get(b) === 1 && other.surroundings.capabilities.get(b) !== 1) only.push(b);
    }
    return only;
  };
  for (const [change, keys, bits] of [
    ["lost", keysOnlyIn(before, after), bitsOnlyIn(before, after)],
    ["gained", keysOnlyIn(after, before), bitsOnlyIn(after, before)],
  ] as const) {
    if (keys.length > 0) changes.push(`output keys ${change}: ${keys.join(", ")}`);
    if (bits.length > 0) changes.push(`capability bits ${change}: ${bits.join(", ")}`);
  }
  if (before.whenResult !== after.whenResult) {
    changes.push(`WHEN result ${before.whenResult ?? "none"} became ${after.whenResult ?? "none"}`);
  }
  return changes.join("; ");
}

/**
 * Full compile + link + treeshake acceptance for the position's brain with
 * the mutated side applied, catching codegen- and link-level rejections.
 * Every other rule side that does not parse complete -- captured mid-edit, or
 * with its output provider removed -- has a diagnostic that belongs to that
 * side, not to the inserted tile, so it must not veto the probe. Such a side
 * is finished where a completion exists (see `finishedSide`): it keeps its
 * own tiles, and with them the output keys and capabilities they provide.
 * Where none exists, a WHEN side producing a WHEN result is replaced by a
 * complete side producing the same WHEN-result type (see `standInWhenSide`),
 * and any other side is cleared. This repeats until stable, since a replaced
 * side stops providing what its tiles provided. Every side is restored
 * before the function returns or throws, whether the throw comes from a
 * stand-in, the scope check or the build.
 *
 * The judgement keeps what the other sides give the judged side: when the
 * scope of the judged side (`sideScope`, read with the mutated side applied)
 * differs after the other sides are finished or replaced from what it was
 * before, the test fails with a message naming the position and what changed.
 */
function pipelineAccepts(pos: Position, mutated: ReadonlyList<IBrainTileDef>): boolean {
  const key = `${pos.ruleKey}|${sideName(pos.side)}|${tileListKey(mutated)}`;
  const memoized = pipelineMemo.get(key);
  if (memoized !== undefined) return memoized;

  const tileSet = pos.rule.side(pos.side);
  const original = copyTiles(tileSet.tiles());
  const replacedSides: Array<{ set: IBrainTileSet; original: List<IBrainTileDef> }> = [];
  let accepted: boolean;
  setSideTiles(tileSet, mutated);
  try {
    const scopeBefore = sideScope(pos.rule, pos.side);
    let changed = true;
    while (changed) {
      changed = false;
      forEachRuleSide(pos.brain, (rule, side) => {
        if (rule === pos.rule && side === pos.side) return;
        const set = rule.side(side);
        if (set.tiles().size() === 0) return;
        if (sideVerdict(set.tiles(), side, sideScope(rule, side)).verdict === "complete") return;
        const finished = finishedSide(rule, side);
        replacedSides.push({ set, original: copyTiles(set.tiles()) });
        if (finished !== undefined) {
          setSideTiles(set, finished);
        } else {
          const whenResult =
            side === RuleSide.When
              ? getRuleWhenResultType(rule, services.shared.conversions, services.runtime.types)
              : undefined;
          setSideTiles(set, whenResult === undefined ? List.empty<IBrainTileDef>() : standInWhenSide(rule, whenResult));
        }
        changed = true;
      });
    }

    const lost = scopeChange(scopeBefore, sideScope(pos.rule, pos.side));
    if (lost !== undefined) {
      assert.fail(
        `${pos.key}: finishing or replacing the other rule sides changed the scope of the judged side: ${lost}`
      );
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
    accepted = result.program !== undefined;
    if (accepted) {
      for (let i = 0; i < result.diagnostics.size(); i++) {
        const diag: BrainBuildDiagnostic = result.diagnostics.get(i);
        if (diag.severity === "error") {
          accepted = false;
          break;
        }
      }
    }
  } finally {
    setSideTiles(tileSet, original);
    for (let i = replacedSides.length - 1; i >= 0; i--) setSideTiles(replacedSides[i].set, replacedSides[i].original);
  }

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

/** The tiles before the position: the whole side at its end, the first `prefixLength` tiles inside it. */
function tilesBefore(pos: Position): List<IBrainTileDef> {
  const tiles = pos.rule.side(pos.side).tiles();
  const end = pos.prefixLength ?? tiles.size();
  const before = List.empty<IBrainTileDef>();
  for (let i = 0; i < end; i++) before.push(tiles.get(i));
  return before;
}

/** Builds the tile list the compiler judges for placing `tile` at the position: the tiles before it, then `tile`. */
function mutatedSide(pos: Position, tile: IBrainTileDef): List<IBrainTileDef> {
  const mutated = tilesBefore(pos);
  mutated.push(tile);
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
 * The right operands an operator witness draws from (see `operatorReadings`):
 * the value tiles of the completion kit, the nil literal among them, and the
 * variable of the probe struct type equal-to compares, which the kit lacks.
 */
function operatorOperands(): IBrainTileDef[] {
  const values = completionKit().filter((tile) => tile.kind !== "accessor" && tile.kind !== "controlFlow");
  return [...values, probeTiles.markVar];
}

/**
 * The operator witnesses for `list`, each an infix operator that reads a value
 * a tile of `list` produces, followed by its right operand (the first tile of
 * `operatorOperands` whose output type is the overload's right operand type),
 * over every overload of an infix operator of the catalog other than
 * assignment that takes such a type exactly as its first operand:
 *
 * - for a struct type, one witness per operator and right operand;
 * - for any other type, the nil type's included, one witness per pair of
 *   that type and the overload's result type, where the result is of another
 *   type. An operator that keeps the type cannot mend a type problem the
 *   side holds.
 *
 * Empty where no tile of `list` produces a value of a type, so the search
 * pays for them only on a side where one stands.
 */
function operatorReadings(list: ReadonlyList<IBrainTileDef>): IBrainTileDef[][] {
  const types = services.runtime.types;
  const structs = new Set<TypeId>();
  const values = new Set<TypeId>();
  for (let i = 0; i < list.size(); i++) {
    const type = getTileOutputType(list.get(i));
    if (type === undefined) continue;
    if (types.get(type)?.coreType === NativeType.Struct) structs.add(type);
    else values.add(type);
  }
  if (structs.size === 0 && values.size === 0) return [];
  const operands = operatorOperands();
  const readings = new Map<string, IBrainTileDef[]>();
  const valuePairs = new Map<string, IBrainTileDef[]>();
  const all = services.edit.tiles.getAll();
  for (let i = 0; i < all.size(); i++) {
    const tile = all.get(i);
    if (tile.kind !== "operator") continue;
    const op = (tile as BrainTileOperatorDef).op;
    if (op.parse.fixity !== "infix" || op.id === CoreOpId.Assign) continue;
    const overloads = op.overloads();
    for (let k = 0; k < overloads.size(); k++) {
      const overload = overloads.get(k);
      const [left, right] = overload.argTypes;
      if (left === undefined || right === undefined) continue;
      if (structs.has(left)) {
        const operand = operands.find((candidate) => getTileOutputType(candidate) === right);
        if (operand !== undefined) readings.set(`${tile.tileId} ${operand.tileId}`, [tile, operand]);
        continue;
      }
      if (!values.has(left) || overload.resultType === left) continue;
      const pair = `${left} ${overload.resultType}`;
      if (valuePairs.has(pair)) continue;
      const operand = operands.find((candidate) => getTileOutputType(candidate) === right);
      if (operand !== undefined) valuePairs.set(pair, [tile, operand]);
    }
  }
  return [...readings.values(), ...valuePairs.values()];
}

/**
 * The assignment witnesses for `list`: where its last tile ends an l-value
 * whose type takes every value (`takesEveryValue`) -- a variable of such a
 * type, or the closing parenthesis of groups holding only one -- the
 * assignment operator followed by each right operand of `operatorOperands`
 * whose type no earlier one has. Empty elsewhere: a typed target stores its
 * own type, so an assignment to it mends no type problem the side holds.
 */
function assignmentReadings(list: ReadonlyList<IBrainTileDef>): IBrainTileDef[][] {
  const closeId = mkControlFlowTileId(CoreControlFlowId.CloseParen);
  const openId = mkControlFlowTileId(CoreControlFlowId.OpenParen);
  let at = list.size() - 1;
  let closes = 0;
  while (at >= 0 && list.get(at).tileId === closeId) {
    closes++;
    at--;
  }
  const lvalue = at >= 0 ? list.get(at) : undefined;
  if (lvalue === undefined || lvalue.kind !== "variable") return [];
  const lvalueType = getTileOutputType(lvalue);
  if (lvalueType === undefined || !takesEveryValue(lvalueType)) return [];
  for (let i = 1; i <= closes; i++) {
    if (at - i < 0 || list.get(at - i).tileId !== openId) return [];
  }
  const assign = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign))!;
  const types = new Set<TypeId | undefined>();
  const readings: IBrainTileDef[][] = [];
  for (const operand of operatorOperands()) {
    const type = getTileOutputType(operand);
    if (types.has(type)) continue;
    types.add(type);
    readings.push([assign, operand]);
  }
  return readings;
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
 * Calls `visit` on `list` with one tile of `kit` placed at its end, and with a
 * second kit tile behind the first where `visit` reports the list with the
 * first as unfinished. Where the first ends a group or a call (see
 * `endsGroupOrCall`) and `visit` reports the list as failing type checking
 * only, an accessor reading a struct a tile of the list produces is tried
 * behind it. Only a kit tile `completionStepAllowed` lets follow the tile
 * before it is placed. Stops once `search` holds an accepted conversion-free
 * witness. `list` is restored before returning.
 */
function withCompletions(
  list: List<IBrainTileDef>,
  kit: readonly IBrainTileDef[],
  search: CompletionSearch,
  visit: (list: List<IBrainTileDef>) => ListJudgement
): void {
  const index = list.size();
  const preceding = index > 0 ? list.get(index - 1) : undefined;
  for (const first of kit) {
    if (search.accepted && search.conversionFree) return;
    if (!completionStepAllowed(preceding, first)) continue;
    list.push(first);
    const { unfinished, typeRejected } = visit(list);
    if (unfinished || (typeRejected && endsGroupOrCall(first))) {
      for (const second of kit) {
        if (search.accepted && search.conversionFree) break;
        const readsGroupOrCall =
          second.kind === "accessor" && producesType(list, (second as BrainTileAccessorDef).structTypeId);
        if (!unfinished && !readsGroupOrCall) continue;
        if (!completionStepAllowed(first, second)) continue;
        list.push(second);
        visit(list);
        list.pop();
      }
    }
    list.pop();
  }
}

/**
 * Whether `direct`, the verdict of a side tile list, is a structural parse
 * error. Every completion witness of the list holds the whole list followed
 * by completion tiles, and the parser reads left to right, so no completion
 * cures such an error; the list is rejected without a search.
 */
function sharedTilesParseInvalid(direct: SideVerdict): boolean {
  return direct.verdict === "invalid" && !direct.typeRejected;
}

/**
 * Compiler-side acceptance of the side tile list `mutated`: "complete" when it
 * is accepted as it stands, "incomplete" when some completion tried is
 * accepted, "rejected" otherwise, and without a search where
 * `sharedTilesParseInvalid` holds. A completion places after the list up to
 * two completion-kit tiles or one run of `requiredArgumentRuns` for its last
 * tile, and behind them up to two end tiles drawn from the kit and the
 * argument words of the calls on the side (see `withCompletions` for which
 * second tiles and accessors are tried). End tiles follow where the list so
 * far parses unfinished, or fails type checking alone while a tile of it
 * produces a struct a kit accessor reads; they are also tried alone. Every
 * list the search judges that fails type checking alone, or parses unfinished,
 * is also judged with each operator witness behind it (`operatorReadings`): an
 * infix operator that reads a value a tile of the list produces, then its
 * right operand; and with each assignment witness (`assignmentReadings`): after
 * an l-value whose type takes every value, the assignment operator and a right
 * operand. Unclosed groups are then closed as `listAccepted` closes them:
 * `sweep ( $mark` is finished by `equal to nil )`.
 */
function listAcceptance(pos: Position, mutated: List<IBrainTileDef>): Acceptance {
  const direct = sideVerdict(mutated, pos.side, positionScope(pos));
  if (direct.verdict === "complete") {
    return pipelineAccepts(pos, mutated)
      ? { status: "complete", conversionFree: direct.conversionFree }
      : { status: "rejected", conversionFree: false };
  }
  if (sharedTilesParseInvalid(direct)) return { status: "rejected", conversionFree: false };

  const search: CompletionSearch = { accepted: false, conversionFree: false };
  const record = (judged: ListJudgement): void => {
    if (!judged.ok) return;
    search.accepted = true;
    search.conversionFree = search.conversionFree || judged.conversionFree;
  };
  // A list that fails type checking alone or parses unfinished is also tried
  // with each operator witness and each assignment witness behind it (see
  // `operatorReadings`, `assignmentReadings`); the search goes on from the list.
  const judgement = (list: List<IBrainTileDef>): ListJudgement => {
    const judged = listAccepted(pos, list);
    record(judged);
    if (!judged.ok && (judged.typeRejected || judged.unfinished)) {
      for (const reading of [...operatorReadings(list), ...assignmentReadings(list)]) {
        if (search.accepted && search.conversionFree) break;
        for (const tile of reading) list.push(tile);
        record(listAccepted(pos, list));
        for (let i = 0; i < reading.length; i++) list.pop();
      }
    }
    return judged;
  };
  const afterKit = completionKit();
  const endKit = afterKit.concat(argumentWordsOf(mutated));
  const continueAtEnd = (list: List<IBrainTileDef>): ListJudgement => {
    const judged = judgement(list);
    if (judged.unfinished || (judged.typeRejected && producesAccessorStruct(list))) {
      withCompletions(list, endKit, search, judgement);
    }
    return judged;
  };

  // The list with its unclosed groups closed, end tiles alone, kit tiles with
  // end tiles behind them, and each required argument run with end tiles behind it.
  judgement(mutated);
  withCompletions(mutated, endKit, search, judgement);
  withCompletions(mutated, afterKit, search, continueAtEnd);
  for (const run of requiredArgumentRuns(mutated.get(mutated.size() - 1))) {
    if (search.accepted && search.conversionFree) break;
    for (const tile of run) mutated.push(tile);
    continueAtEnd(mutated);
    for (let i = 0; i < run.length; i++) mutated.pop();
  }
  return search.accepted
    ? { status: "incomplete", conversionFree: search.conversionFree }
    : { status: "rejected", conversionFree: false };
}

/**
 * Compiler-side acceptance of placing `tile` at the position: the tiles before
 * the position followed by `tile` (see `mutatedSide`), as they stand or
 * finished by a completion. Completion-kit tiles are tried directly after
 * `tile` (a prefix operator or a struct value needs its continuation there,
 * and a placed call its required argument words), and end tiles after them
 * (an open group, a trailing operator, or a call missing a required argument
 * is finished there).
 *
 * An inserted open paren gets a second witness with its group seeded closed
 * (`( 7 )`): the group alone consumes the two tiles tried after the insertion.
 */
function insertionAcceptance(pos: Position, tile: IBrainTileDef): Acceptance {
  const direct = listAcceptance(pos, mutatedSide(pos, tile));
  if (direct.status !== "rejected") return direct;
  if (tile.tileId === mkControlFlowTileId(CoreControlFlowId.OpenParen)) {
    const closeParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
    const seeded = mutatedSide(pos, tile);
    seeded.push(probeTiles.numLit);
    seeded.push(closeParen);
    return listAcceptance(pos, seeded);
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
 * of an infix operation, and not the whole value of an assignment.
 */
function nilOutsideArgumentRightOperandAndAssignmentValues(tile: IBrainTileDef, pos: Position): boolean {
  if (tile.kind !== "literal" || (tile as BrainTileLiteralDef).valueType !== CoreTypeIds.Nil) return false;
  const index = pos.prefixLength ?? pos.rule.side(pos.side).tiles().size();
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
    if (expr.kind === "binaryOp" && isPlacedNil(expr.right)) return false;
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

/** Operators are offered only with a direct (conversion-free) operand overload by design; the compiler converts operands. */
function operatorNeedsConversion(tile: IBrainTileDef, acceptance: Acceptance): boolean {
  return tile.kind === "operator" && !acceptance.conversionFree;
}

// ---- Discrepancy collection ----

interface Discrepancy {
  /** Position key: corpus entry, rule path, side, and `append` or `prefix@<index>`. */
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
 * (`(empty)` for a side with no tiles), then `append` or the position's index.
 */
function describeSlot(pos: Position): string {
  const tiles = pos.rule.side(pos.side).tiles();
  let names = "";
  for (let i = 0; i < tiles.size(); i++) names += ` [${tileName(tiles.get(i))}]`;
  const slot = pos.prefixLength === undefined ? "append" : `at index ${pos.prefixLength}`;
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
 * normalization rule covers. Every position is audited, the position after
 * opening parentheses alone included; where the tiles before it hold a problem
 * no placed tile mends, the picker offers nothing and the under-offer
 * direction checks every tile and its completions against that. The offer set
 * is the picker's unless `offeredOverride` supplies one.
 */
function auditPosition(pos: Position, discrepancies: Discrepancy[], offeredOverride?: UniqueSet<string>): void {
  // The search's memos hold the sides of one position: the witnesses grow them past what memory holds across a run.
  verdictMemo.clear();
  pipelineMemo.clear();
  const ctx = deriveContext(pos);
  const offered = offeredOverride ?? offeredTileIds(ctx);
  const allTiles = services.edit.tiles.getAll();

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
        // The compiler validates the accessor/base pairing, so acceptance is
        // the gate for an accessor in both directions.
        if (insertionAcceptance(pos, tile).status === "rejected") {
          report(tile, "over-offer", "offered accessor is rejected by the compiler when inserted");
        }
        continue;
      }
      if (insertionAcceptance(pos, tile).status !== "rejected") continue;
      report(tile, "over-offer", "offered tile is rejected by the compiler when inserted");
    } else {
      if (hiddenFiltered(tile)) continue;
      if (factoryInstantiatesOnInsert(tile)) continue;
      if (nilOutsideArgumentRightOperandAndAssignmentValues(tile, pos)) continue;
      if (tile.kind === "accessor") {
        if (insertionAcceptance(pos, tile).status !== "rejected") {
          report(tile, "under-offer", "compiler accepts the accessor insertion but it is not offered");
        }
        continue;
      }
      const acceptance = insertionAcceptance(pos, tile);
      if (acceptance.status === "rejected") continue;
      if (operatorNeedsConversion(tile, acceptance)) continue;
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
    why: "A statement-level sensor is not offered where a call's bare value starts; the parser starts a bare value at a statement-level sensor tile, although the tile begins no operand, unless it stands directly after a parameter word.",
    entries: [
      // when: [true] [AND] [mark reading], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "typing-rule-operator-reads-call-result/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [sweep] [pace] [7] [soft], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "argument-value-under-prefix-parameter-value-modifier/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [gauge], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "no-value-open-root-call-tile/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [gauge] [soft], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "no-value-open-root-modifier/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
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
      // when: [true] [AND] [sweep] [7] [plus] [7], at index 3
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "argument-value-under-infix-bare-value-arithmetic/0-0/when/prefix@3|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [sweep] [pace] [7] [soft], at index 4
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "argument-value-under-prefix-parameter-value-modifier/0-0/when/prefix@4|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [negative] [gauge] [x], at index 2
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "no-value-open-under-prefix-call-tile-accessor/0-0/when/prefix@2|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "gauge", "tally"],
      ],
      // when: [NOT] [sweep] [soft] [OR] [true], at index 3
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "no-value-open-under-prefix-modifier-infix-operator/0-0/when/prefix@3|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [negative] [gauge] [soft] [x], at index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "no-value-open-under-prefix-modifier-accessor/0-0/when/prefix@3|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "gauge"],
      ],
      // when: [timer] [timer] [7] [plus] [7], at index 1
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "statement-sensor-bare-value-own-value/0-0/when/prefix@1|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [timer] [timer] [7] [plus] [7], at index 2
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "statement-sensor-bare-value-own-value/0-0/when/prefix@2|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [(] [sweep] [soft], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "statement-sensor-word-group-after-modifier/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [true] [AND] [sweep] [pace] [7], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "statement-sensor-word-right-operand-parameter-value/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [7] [equal to] [gauge] [soft], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "typing-rule-readable-call-result-modifier/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "gauge"],
      ],
      // when: [7] [equal to] [gauge] [7], at index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "typing-rule-readable-call-result-bare-value/0-0/when/prefix@3|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "gauge", "tally"],
      ],
    ],
  },
  {
    why: "A statement-level sensor is not offered as the open right operand of an infix operator, directly inside an opening parenthesis, at the start of the side or of a call's bare value, or as the operand of a prefix operator inside a group; the parser accepts one there.",
    entries: [
      // when: [(], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "open-call-when-open/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [(] [(], append
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "opening-parentheses-when/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [7] [equal to] [locate] [7], at index 2
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "typing-rule-unreadable-call-result-right-operand/0-0/when/prefix@2|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [(] [7] [plus] [probe.vecVar] [)], at index 3
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "typing-rule-unresolved-sum-closed-group/0-0/when/prefix@3|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [(] [NOT] [probe.vecVar] [)] [OR], at index 2
      //   compiler accepts insertion (incomplete) but tile is not offered
      [
        "typing-rule-unresolved-negation-closed-group-left-operand-or/0-0/when/prefix@2|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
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
      // when: [ping] [reach] [7] [plus] [7], at index 4
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "argument-value-root-parameter-value-arithmetic/0-0/when/prefix@4|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [sweep] [7] [plus] [7], at index 4
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "argument-value-under-prefix-bare-value-arithmetic/0-0/when/prefix@4|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [sweep] [7] [equal to] [true], at index 4
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "argument-value-under-prefix-bare-value-comparison/0-0/when/prefix@4|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [negative] [ping] [reach] [7] [greater than] [7], at index 5
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "argument-value-under-prefix-parameter-value-comparison/0-0/when/prefix@5|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [true] [AND] [sweep] [7] [plus] [7], at index 5
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "argument-value-under-infix-bare-value-arithmetic/0-0/when/prefix@5|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [true] [AND] [sweep] [7] [OR] [true], at index 5
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "argument-value-under-infix-bare-value-logical/0-0/when/prefix@5|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [sweep] [OR] [true], at index 3
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "no-value-open-under-prefix-call-tile-infix-operator/0-0/when/prefix@3|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [sweep] [soft] [OR] [true], at index 4
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "no-value-open-under-prefix-modifier-infix-operator/0-0/when/prefix@4|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [NOT] [sweep] [pace] [OR] [true], at index 4
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "no-value-open-under-prefix-lone-word-infix-operator/0-0/when/prefix@4|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [timer] [timer] [7] [plus] [7], at index 4
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "statement-sensor-bare-value-own-value/0-0/when/prefix@4|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [ring] [left] [plus], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-ring-left-plus/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [ring] [reach] [7] [soft] [plus], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-ring-reach-7-soft-plus/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [ring] [left] [reach] [7] [plus], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-ring-left-reach-7-plus/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
      // when: [ring] [left] [reach] [7] [greater than], append
      //   compiler accepts insertion (complete) but tile is not offered: [this page starts] [timer] [sees] [beacon] [ping] [sweep] [tally]
      //   compiler accepts insertion (incomplete) but tile is not offered: [scan] [gauge]
      [
        "open-call-when-ring-left-reach-7-greater-than/0-0/when/append|under-offer|sensor",
        ["this page starts", "timer", "sees", "beacon", "scan", "ping", "sweep", "gauge", "tally"],
      ],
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
    const entries = corpus();
    const names = entries.map((entry) => entry.name);
    const repeated = names.filter((name, index) => names.indexOf(name) !== index);
    assert.ok(
      repeated.length === 0,
      `corpus entries sharing a name, which the verdict memos key on: ${repeated.join(", ")}`
    );
    const questionCount = forEachAuditedPosition(entries, (pos) => auditPosition(pos, discrepancies));

    // Coverage floors: a corpus or catalog that silently shrinks would make
    // the audit pass vacuously.
    assert.ok(entries.length >= 532, `corpus shrank to ${entries.length} brains`);
    assert.ok(questionCount >= 614, `the distinct questions asked shrank to ${questionCount}`);
    assert.ok(loneWordCorpus().length >= 34, "the lone parameter word corpus shrank");
    assert.ok(openCallCorpus().length >= 303, "the open-call corpus shrank");
    assert.ok(unmendableDiagCorpus().length >= 58, "the corpus of problems no appended tile mends shrank");
    assert.ok(anyValueCorpus().length >= 5, "the corpus of values of the any type shrank");
    assert.ok(openingParenthesisCorpus().length >= 2, "the corpus of opening parentheses alone shrank");
    assert.ok(unfinishedOtherSideCorpus().length >= 2, "the corpus of unfinished other sides shrank");
    assert.ok(statementSensorWordCorpus().length >= 6, "the corpus of statement-level sensor words shrank");
    assert.ok(typingRuleProblemCorpus().length >= 38, "the corpus of problems the typing rule shows shrank");
    assert.ok(keepingCorpus().length >= 50, "the corpus of matches the open end keeps shrank");
    assert.ok(turnedAwayValueCorpus().length >= 16, "the corpus of values turned away by their tier shrank");
    assert.ok(waitingValueCorpus().length >= 12, "the corpus of values waiting for a reader shrank");
    assert.ok(operatorReachCorpus().length >= 11, "the corpus of values an operator carries on shrank");
    assert.ok(
      unsharedRightOperandCorpus().length >= 21,
      "the corpus of right operands whose operator's overloads share no type shrank"
    );
    assert.ok(services.edit.tiles.getAll().size() >= 104, "tile catalog shrank");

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
    assert.equal(described.get("described/0-0/do/prefix@1"), `do: ${side}, at index 1`);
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

  test("every argument tile the picker offers at an audited position is one the parse takes where it is placed", (t) => {
    // `grammar.judgeArgumentOffers`: a word's own trial names a call and
    // shows no problem; any other tile's trial shows none, or the side with
    // it placed holds the value it makes as turned away by its tier and the
    // picker offers a tile after it; or the side holds a value open at its
    // end, vouched by a reader over its type after a value standing for it
    // (`heldOpen`, counted and pinned: whether such an offer leads to an
    // accepted side is the corpus audit's question).
    const untaken: string[] = [];
    let offered = 0;
    let turnedAway = 0;
    let heldOpen = 0;
    forEachAuditedPosition(corpus(), (pos) => {
      const context = deriveContext(pos);
      const offer = suggestTiles(context, catalogList(), services);
      const tiles = [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef);
      offered += tiles.length;
      const judged = grammar.judgeArgumentOffers(context, tiles, catalogList(), services);
      for (const tile of judged.untaken) untaken.push(`${pos.key} | ${tileName(tile)}`);
      turnedAway += judged.turnedAway.length;
      heldOpen += judged.heldOpen.length;
    });
    t.diagnostic(JSON.stringify({ offered, turnedAway, heldOpen }));
    assert.deepEqual(untaken.slice(0, 40), []);
    assert.equal(untaken.length, 0);
    assert.equal(heldOpen, EXPECTED_HELD_OPEN_OFFERS, "the offers taken as a held value open at its end");
    assert.ok(offered >= 20000, `the offers checked shrank to ${offered}`);
  });

  test("the picker's context at a position inside a side reads the tiles before it; a provider at the position is not seen, one on the rule's WHEN side is seen from DO", () => {
    const t = probeTiles;
    const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const close = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
    const balanced = sideEntry("context-balanced", RuleSide.Do, [t.driveActuator, open, t.numLit, close]);
    const depthOf = (context: InsertionContext): number => countUnclosedParens(context.tilesBefore ?? List.empty());
    const beforeClose = deriveContext(positionAt(balanced, "do/prefix@3"));
    assert.equal(depthOf(beforeClose), 1, "the close paren at the position is not read");
    const parsedBefore = parseBrainTiles(
      beforeClose.tilesBefore!,
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    ).exprs.get(0);
    assert.equal(parsedBefore.kind === "actuator" ? parsedBefore.span.to : undefined, 3);
    assert.deepEqual(beforeClose.tilesBefore?.toArray(), [t.driveActuator, open, t.numLit]);
    assert.equal(depthOf(deriveContext(positionAt(balanced, "do/prefix@1"))), 0);
    assert.equal(depthOf(deriveContext(positionAt(balanced, "do/append"))), 0);

    const provider = positionAt(sideEntry("context-provider", RuleSide.When, [t.beaconSensor]), "when/prefix@0");
    const ctx = deriveContext(provider);
    assert.deepEqual(ctx.tilesBefore?.toArray(), []);
    const atProvider = offeredTileIds(ctx);
    assert.ok(!atProvider.has(t.beaconOutput.tileId), "the provider standing at the position gives no output key");
    assert.ok(!atProvider.has(t.gatedLit.tileId), "the provider standing at the position gives no capability");

    const fromWhen = positionAt(
      sideEntry("context-provider-when", RuleSide.Do, [t.driveActuator], [t.beaconSensor]),
      "do/append"
    );
    const afterWhen = offeredTileIds(deriveContext(fromWhen));
    assert.ok(afterWhen.has(t.beaconOutput.tileId), "the rule's WHEN-side provider gives its output key to DO");
    assert.ok(afterWhen.has(t.gatedLit.tileId), "the rule's WHEN-side provider gives its capability to DO");
  });

  test("an offered argument word the compiler rejects is reported", () => {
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
      [tileName(t.driveMod), tileName(t.softMod)],
      "a word of the sequence before its first item, and a word the call does not declare, are reported"
    );
  });

  test("a completion ends the side with the required parameter word and value a call on it lacks", () => {
    const t = probeTiles;
    const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;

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

    const driveSide = positionAt(
      sideEntry("required-word-before-argument", RuleSide.Do, [t.driveActuator]),
      "do/append"
    );
    assert.deepEqual(overOffered(driveSide, t.crestSensor), []);

    const bothRequired = positionAt(sideEntry("required-word-both-calls", RuleSide.Do, [t.haulActuator]), "do/append");
    assert.equal(
      insertionAcceptance(bothRequired, t.crestSensor).status,
      "incomplete",
      "the inserted call's required word follows it, and the enclosing call's required word ends the side"
    );
    assert.deepEqual(overOffered(bothRequired, t.crestSensor), []);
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

  test("a completion reads a struct no accessor reads with an infix operator and its right operand", () => {
    // `mark` has no field; equal-to compares it with itself and with nil, so only equal-to followed by a right
    // operand reads it: `true AND mark reading 7 equal to nil`. No operator takes the opaque struct first, and
    // after `7 equal to mark reading` an appended equal-to takes the comparison, not the call, as its left operand.
    // Inside an unclosed group the list parses unfinished: `sweep ( $mark` is accepted only as `sweep ( $mark equal
    // to nil )`, the witness followed by the closing parenthesis; `sweep ( 7 equal to $mark` is rejected, since
    // an equal-to after it takes the comparison.
    const t = probeTiles;
    const [and, eq] = [CoreOpId.And, CoreOpId.EqualTo].map((id) => services.edit.tiles.get(mkOperatorTileId(id))!);
    const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const appendAt = (name: string, tiles: IBrainTileDef[]) =>
      positionAt(sideEntry(name, RuleSide.When, tiles, [t.beepActuator]), "when/append");

    const afterCall = appendAt("operator-after-call", [t.boolLit, and, t.markSensor]);
    assert.equal(
      insertionAcceptance(afterCall, t.numLit).status,
      "incomplete",
      "the call's bare value, then equal to nil"
    );
    const afterAnd = appendAt("operator-after-and", [t.boolLit, and]);
    assert.equal(insertionAcceptance(afterAnd, t.markVar).status, "incomplete", "$mark, then equal to nil");
    assert.deepEqual(
      operatorReadings(List.from<IBrainTileDef>([t.boolLit, and, t.markVar])).map((reading) =>
        reading.map((tile) => tile.tileId)
      ),
      [
        [eq.tileId, t.markVar.tileId],
        [eq.tileId, mkLiteralTileId(CoreTypeIds.Nil, "nil")],
      ]
    );

    assert.deepEqual(operatorReadings(List.from<IBrainTileDef>([t.boolLit, and, t.opaqueVar])), []);
    assert.equal(insertionAcceptance(afterAnd, t.opaqueVar).status, "rejected", "no operator reads the opaque struct");
    const insideGroup = appendAt("operator-inside-group", [t.sweepSensor, open]);
    assert.equal(insertionAcceptance(insideGroup, t.markVar).status, "incomplete", "$mark, then equal to nil )");
    const groupedComparison = appendAt("operator-inside-group-comparison", [t.sweepSensor, open, t.numLit, eq]);
    assert.equal(
      insertionAcceptance(groupedComparison, t.markVar).status,
      "rejected",
      "equal to after $mark reads the comparison, not $mark"
    );
    const insideComparison = appendAt("operator-inside-comparison", [t.numLit, eq, t.markSensor]);
    assert.equal(
      insertionAcceptance(insideComparison, t.numLit).status,
      "rejected",
      "equal to after the bare value reads the comparison, not the call"
    );
  });

  test("a completion assigns to an l-value whose type takes every value, and to no typed one", () => {
    // `$num = $any` and `$num = ( $any )` fail type checking alone; an assignment after the variable of the
    // `any` type stores the number its value gives, so `$num = $any = 1` and `$num = ( $any ) = 1` are
    // accepted. A typed target stores its own type, so no assignment witness follows `$num` or `$vec`.
    const t = probeTiles;
    const assign = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign))!;
    const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const close = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
    const appendAt = (name: string, tiles: IBrainTileDef[]) =>
      positionAt(sideEntry(name, RuleSide.Do, tiles), "do/append");

    const witnesses = assignmentReadings(List.from<IBrainTileDef>([t.numVar, assign, t.anyVar]));
    assert.ok(witnesses.length > 0, "an assignment follows the variable of the any type");
    assert.ok(witnesses.every((reading) => reading[0] === assign && reading.length === 2));
    assert.ok(
      witnesses.some((reading) => reading[1] === t.numLit),
      "one right operand is a number"
    );
    assert.ok(assignmentReadings(List.from<IBrainTileDef>([t.numVar, assign, open, t.anyVar, close])).length > 0);
    assert.deepEqual(assignmentReadings(List.from<IBrainTileDef>([t.numVar, assign, t.anyVar, close])), []);
    assert.deepEqual(assignmentReadings(List.from<IBrainTileDef>([t.numVar, assign, t.numVar])), []);
    assert.deepEqual(assignmentReadings(List.from<IBrainTileDef>([t.numVar, assign, t.vecVar])), []);

    const afterAssign = appendAt("assignment-witness-after-assign", [t.numVar, assign]);
    assert.equal(insertionAcceptance(afterAssign, t.anyVar).status, "incomplete", "$any, then = 1");
    const inGroup = appendAt("assignment-witness-in-group", [t.numVar, assign, open, t.anyVar]);
    assert.equal(insertionAcceptance(inGroup, close).status, "incomplete", "), then = 1");
  });

  test("a DO-side insertion is judged under the WHEN result of an unfinished WHEN side", () => {
    const t = probeTiles;
    const pos = positionAt(
      sideEntry("when-result-probe", RuleSide.When, [t.pingSensor, t.reachParam], [t.beepActuator]),
      "do/prefix@0"
    );
    assert.equal(insertionAcceptance(pos, t.replyActuator).status, "complete");
    assert.equal(insertionAcceptance(pos, t.echoSensor).status, "complete");
    assert.equal(insertionAcceptance(pos, t.vecReplyActuator).status, "rejected");
  });

  test("an unfinished WHEN side is finished, not replaced, so it keeps the providers its tiles give a DO-side tile", () => {
    // `( beacon` closes to `( beacon )`, which keeps beacon's output key and
    // capability and its Number WHEN result; a stand-in of the same WHEN-result
    // type would provide neither, and the build would reject both DO-side tiles.
    const t = probeTiles;
    const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const close = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
    const pos = positionAt(
      sideEntry("finished-when-provider", RuleSide.When, [open, t.beaconSensor], [t.beepActuator]),
      "do/prefix@0"
    );
    assert.deepEqual(finishedSide(pos.rule, RuleSide.When)?.toArray(), [open, t.beaconSensor, close]);
    for (const tile of [t.beaconOutput, t.gatedLit]) {
      assert.equal(insertionAcceptance(pos, tile).status, "complete", `[${tileName(tile)}] sees beacon on WHEN`);
    }
    assert.deepEqual(pos.rule.when().tiles().toArray(), [open, t.beaconSensor], "the WHEN side is restored");
  });

  test("a judgement whose replacement of another side would change the judged side's scope fails, naming what changed", () => {
    // A statement-level sensor takes no infix operator, so `beacon plus` holds
    // the side's surplus: no completion finishes it, and its stand-in drops
    // beacon's output key and capability from the DO side's scope.
    const t = probeTiles;
    const plus = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!;
    const pos = positionAt(
      sideEntry("replaced-when-provider", RuleSide.When, [t.beaconSensor, plus], [t.beepActuator]),
      "do/prefix@0"
    );
    assert.equal(finishedSide(pos.rule, RuleSide.When), undefined, "no completion finishes the WHEN side");
    assert.throws(
      () => pipelineAccepts(pos, List.from<IBrainTileDef>([t.gatedLit])),
      (error: Error) =>
        error instanceof assert.AssertionError &&
        error.message.includes(pos.key) &&
        error.message.includes(t.beaconOutput.outputKey)
    );
    assert.deepEqual(pos.rule.when().tiles().toArray(), [t.beaconSensor, plus], "the WHEN side is restored");
  });

  test("a scope change names the output keys and capabilities the judged side gained as well as those it lost", () => {
    // `ping` and `beacon` both give a Number WHEN result; only `beacon` provides an output key and a capability.
    const t = probeTiles;
    const doScope = (name: string, when: IBrainTileDef) => {
      const pos = positionAt(sideEntry(name, RuleSide.When, [when], [t.beepActuator]), "do/append");
      return sideScope(pos.rule, RuleSide.Do);
    };
    const withBeacon = doScope("scope-with-beacon", t.beaconSensor);
    const withPing = doScope("scope-with-ping", t.pingSensor);
    for (const [what, change] of [
      ["lost", scopeChange(withBeacon, withPing)],
      ["gained", scopeChange(withPing, withBeacon)],
    ] as const) {
      assert.ok(
        change?.includes(t.beaconOutput.outputKey) && change.includes(String(PROBE_CAPABILITY_BIT)),
        `the ${what} output key and capability are named: ${change}`
      );
    }
  });

  test("a list that fails to parse is rejected without a completion search", () => {
    const t = probeTiles;
    const add = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!;
    const and = services.edit.tiles.get(mkOperatorTileId(CoreOpId.And))!;
    const close = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
    const entry = sideEntry("shared-tiles-parse-error", RuleSide.When, [t.numSensor, add], [t.beepActuator]);
    const atEnd = positionAt(entry, "when/append");
    const sharedInvalid = (tiles: IBrainTileDef[]) =>
      sharedTilesParseInvalid(sideVerdict(List.from<IBrainTileDef>(tiles), RuleSide.When, positionScope(atEnd)));

    assert.ok(sharedInvalid([and]), "[AND] with no left operand fails to parse");
    assert.equal(insertionAcceptance(positionAt(entry, "when/prefix@0"), and).status, "rejected");

    assert.ok(
      sharedInvalid([t.numSensor, add, close]),
      "a close paren with no group fails to parse, and every completion follows it"
    );
    assert.equal(insertionAcceptance(atEnd, close).status, "rejected");
  });

  test("a missing operand before an argument word is invalid, and at the end of the side incomplete", () => {
    // The word after the dangling operator is drive's modifier: the operand is
    // missing at the word, where no appended tile can supply it.
    const t = probeTiles;
    const add = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!;
    const tiles = [t.driveActuator, t.numLit, add, t.driveMod];
    const entry = sideEntry("missing-operand-before-word", RuleSide.Do, tiles);
    const scope = positionScope(positionAt(entry, "do/append"));
    assert.equal(sideVerdict(List.from<IBrainTileDef>(tiles), RuleSide.Do, scope).verdict, "invalid");
    assert.equal(sideVerdict(List.from<IBrainTileDef>(tiles.slice(0, 3)), RuleSide.Do, scope).verdict, "incomplete");
  });

  test("a group with no closing parenthesis that ends before the end of the side is invalid, and at the end incomplete", () => {
    // `steer ( 7 7`: the group ends at the second value, which is steer's;
    // no appended tile closes the group there.
    const t = probeTiles;
    const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const tiles = [t.steerActuator, open, t.numLit, t.numLit];
    const entry = sideEntry("unclosed-group-before-value", RuleSide.Do, tiles);
    const scope = positionScope(positionAt(entry, "do/append"));
    assert.equal(sideVerdict(List.from<IBrainTileDef>(tiles), RuleSide.Do, scope).verdict, "invalid");
    assert.equal(sideVerdict(List.from<IBrainTileDef>(tiles.slice(0, 3)), RuleSide.Do, scope).verdict, "incomplete");
  });

  test("the offered trigger modes agree with compiler acceptance across the corpus", () => {
    const allModes = [RuleTriggerMode.When, RuleTriggerMode.Otherwise, RuleTriggerMode.Then];
    let ruleCount = 0;
    let firstAtLevelCount = 0;
    let laterAtLevelCount = 0;

    // The build logs a warning for every expression it drops; the corpus holds unfinished sides.
    const logLevel = logger.level;
    logger.level = LogLevel.ERROR;
    try {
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
    } finally {
      logger.level = logLevel;
    }

    assert.ok(ruleCount >= 538, `rule enumeration shrank to ${ruleCount}`);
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
    const findings = [...literalsAtP, finding("q/prefix@1", "under-offer", "sensor", "four")];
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
      ["q/prefix@1|under-offer|sensor", ["four"]],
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
  /** Type diagnostics reported by parseRule, in report order. */
  typeDiags: TypeInfoDiag[];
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
    typeDiags: [],
  };
  for (let i = 0; i < result.diagnostics.size(); i++) {
    const diag = result.diagnostics.get(i);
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
    services.app.localizer
  );
  for (let i = 0; i < parsed.parseResult.diags.size(); i++) {
    const diag = parsed.parseResult.diags.get(i);
    outcome.parseCodes.push(diag.code as number);
    outcome.parseDiags.push(diag);
  }
  for (let i = 0; i < parsed.typeInfo.diags.size(); i++) {
    const diag = parsed.typeInfo.diags.get(i);
    outcome.typeCodes.push(diag.code as number);
    outcome.typeDiags.push(diag);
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
    const mismatch = outcome.typeDiags.find((d) => d.code === TypeDiagCode.AccessorBaseTypeMismatch);
    assert.equal(mismatch?.params?.fieldName, "x", "the diagnostic names the field");
    assert.deepEqual(mismatch?.params?.expectedTypeIds?.toArray(), [vecTypeId], "the diagnostic names its struct type");
    assert.deepEqual(
      mismatch?.params?.actualTypeIds?.toArray(),
      [CoreTypeIds.Number],
      "the diagnostic names the actual base type"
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
    const mismatch = outcome.typeDiags.find((d) => d.code === TypeDiagCode.AccessorBaseTypeMismatch);
    assert.equal(mismatch?.params?.fieldName, "x", "the diagnostic names the field");
    assert.deepEqual(
      mismatch?.params?.expectedTypeIds?.toArray(),
      [rawTypeId],
      "the diagnostic names the accessor's struct type"
    );
    assert.deepEqual(
      mismatch?.params?.actualTypeIds?.toArray(),
      [vecTypeId],
      "the diagnostic names the base's struct type"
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
    const misplaced = doSideOnWhen.parseDiags.find((d) => d.code === ParseDiagCode.TilePlacementSideMismatch);
    assert.equal(misplaced?.params?.tileId, probeTiles.beepActuator.tileId, "the diagnostic names the tile");
    assert.equal(misplaced?.params?.side, RuleSide.When, "the diagnostic names the side it appears on");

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
    const missing = outcome.parseDiags.find((d) => d.code === ParseDiagCode.OutputTileMissingProvider);
    assert.equal(missing?.params?.tileId, probeTiles.beaconOutput.tileId, "the diagnostic names the output tile");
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

  /**
   * Provider order. A gated tile sees a provider in a rule around it, on the
   * WHEN side of its own rule when it stands on DO, or earlier on its own side
   * once the provider's call has ended (`providersSeenAt`). Each row is a rule,
   * with an optional child rule, judged twice: by `parseRule`, handed what the
   * ancestors provide through `ancestorProviderScope`, and by the build
   * pipeline. Both must report the provider codes on the same tiles of the
   * same rules, and those must be the row's expected ones.
   *
   * A call's placed values evaluate in placement order, except that every
   * value of a repeated argument evaluates where the first of them stands
   * (`argumentEvaluationOrder`); a tile in a value of a call does not see a
   * provider in another value of that call that evaluates after the tile's.
   *
   * `relay` is an inline Number sensor taking an optional bare Number and an
   * optional `gain` word, giving the beacon's output key and capability bit;
   * `carry` is an actuator taking an optional bare Number and an optional
   * `load` word, and `carryAll` one taking any number of bare Numbers (a
   * repeated argument) and an optional `load` word. They are built here,
   * outside the audited catalog.
   */
  test("provider order: parseRule and the build pipeline report the provider codes on the same tiles", () => {
    const t = probeTiles;
    const fns = services.runtime.functions;
    const gain = new BrainTileParameterDef("probe.orderGain", CoreTypeIds.Number, { metadata: { label: "gain" } });
    const relayFn = fns.register(
      4960,
      "probe-order-relay",
      false,
      { exec: () => NIL_VALUE },
      mkCallDef(
        bag(
          optional(param(CoreParameterId.AnonymousNumber, { name: "input", anonymous: true })),
          optional(param("probe.orderGain"))
        )
      )
    );
    const relay = new BrainTileSensorDef(
      "probe-order-relay",
      mkActionDescriptor("sensor", relayFn, CoreTypeIds.Number),
      {
        metadata: { label: "relay" },
        placement: TilePlacement.EitherSide | TilePlacement.Inline,
        capabilities: new BitSet().set(PROBE_CAPABILITY_BIT),
        providedOutputs: List.from([t.beaconOutput.outputKey]),
      }
    );
    const load = new BrainTileParameterDef("probe.orderLoad", CoreTypeIds.Number, { metadata: { label: "load" } });
    const carryFn = fns.register(
      4961,
      "probe-order-carry",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(
        bag(
          optional(param(CoreParameterId.AnonymousNumber, { name: "amount", anonymous: true })),
          optional(param("probe.orderLoad"))
        )
      )
    );
    const carry = new BrainTileActuatorDef("probe-order-carry", mkActionDescriptor("actuator", carryFn), {
      metadata: { label: "carry" },
    });
    const carryAllFn = fns.register(
      4962,
      "probe-order-carry-all",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(
        bag(
          repeated(param(CoreParameterId.AnonymousNumber, { name: "amounts", anonymous: true }), { min: 0 }),
          optional(param("probe.orderLoad"))
        )
      )
    );
    const carryAll = new BrainTileActuatorDef("probe-order-carry-all", mkActionDescriptor("actuator", carryAllFn), {
      metadata: { label: "carry all" },
    });
    const gt = services.edit.tiles.get(mkOperatorTileId(CoreOpId.GreaterThan))!;
    const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const close = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
    const out = t.beaconOutput;
    const gated = t.gatedLit;
    const seven = t.numLit;
    const missingOut = ParseDiagCode.OutputTileMissingProvider;
    const missingCap = ParseDiagCode.TileRequirementsNotProvided;

    interface Row {
      name: string;
      when: IBrainTileDef[];
      do: IBrainTileDef[];
      childWhen?: IBrainTileDef[];
      childDo?: IBrainTileDef[];
      /** The provider codes expected, each as `rule|side|index|code`, `rule` being `root` or `child`. */
      expected: string[];
    }
    const rows: Row[] = [
      { name: "earlier on WHEN, call ended", when: [relay, gt, out], do: [], expected: [] },
      { name: "earlier on WHEN, capability", when: [relay, gt, gated], do: [], expected: [] },
      {
        name: "later on WHEN",
        when: [out, gt, relay, gt, gated],
        do: [],
        expected: [`root|when|0|${missingOut}`],
      },
      { name: "WHEN provider seen from DO", when: [relay], do: [carry, out], expected: [] },
      {
        name: "DO provider not seen from WHEN",
        when: [out, gt, seven],
        do: [carry, relay],
        expected: [`root|when|0|${missingOut}`],
      },
      {
        name: "own bare value",
        when: [],
        do: [carry, relay, out],
        expected: [`root|do|2|${missingOut}`],
      },
      {
        name: "own parameter value",
        when: [],
        do: [carry, relay, gain, gated],
        expected: [`root|do|3|${missingCap}`],
      },
      {
        name: "group inside own argument",
        when: [],
        do: [carry, relay, open, out, close],
        expected: [`root|do|3|${missingOut}`],
      },
      { name: "closed group before", when: [open, relay, close, gt, out], do: [], expected: [] },
      { name: "outer argument after nested provider", when: [], do: [carry, load, relay, seven, gated], expected: [] },
      {
        // `relay` takes the second 7; `out` is carryAll's second bare value,
        // which evaluates with the first, before load's value.
        name: "later value of a repeated argument, provider between",
        when: [],
        do: [carryAll, seven, load, relay, seven, out],
        expected: [`root|do|5|${missingOut}`],
      },
      {
        name: "later value of a repeated argument, provider between, capability, inside a group",
        when: [],
        do: [carryAll, seven, load, relay, seven, open, gated, close],
        expected: [`root|do|6|${missingCap}`],
      },
      {
        name: "later value of a repeated argument, provider before the first",
        when: [],
        do: [carryAll, load, relay, seven, seven, out],
        expected: [],
      },
      {
        name: "ancestor WHEN side",
        when: [relay],
        do: [],
        childWhen: [out, gt, seven],
        childDo: [carry, gated],
        expected: [],
      },
      {
        name: "ancestor DO side",
        when: [],
        do: [carry, relay],
        childWhen: [gated, gt, seven],
        childDo: [carry, out],
        expected: [],
      },
      {
        name: "child DO provider not seen from child WHEN",
        when: [],
        do: [],
        childWhen: [out, gt, seven],
        childDo: [carry, relay],
        expected: [`child|when|0|${missingOut}`],
      },
    ];

    const providerCodes = new Set<number>([missingOut, missingCap]);
    const rootPath = rootRulePath(0, 0);
    const childPath = childRulePath(rootPath, 0);
    for (const row of rows) {
      const { brain, rule } = newBrain(`provider-order-${row.name}`);
      fill(rule, row.when, row.do);
      const child = rule.appendNewRule();
      fill(child, row.childWhen ?? [], row.childDo ?? []);

      const byParseRule: string[] = [];
      const byPipeline: string[] = [];
      const parsedAt: string[] = [];
      for (const [label, path, judged] of [
        ["root", rootPath, rule],
        ["child", childPath, child],
      ] as const) {
        const ancestors = ancestorProviderScope(judged);
        const parsed = parseRule(
          judged.when().tiles(),
          judged.do().tiles(),
          catalogList(),
          services.shared.conversions,
          services.runtime.types,
          services.app.localizer,
          ancestors.outputKeys,
          ancestors.capabilities
        );
        for (const [side, sideResult] of [
          ["when", parsed.whenParseResult],
          ["do", parsed.doParseResult],
        ] as const) {
          for (let i = 0; i < sideResult.diags.size(); i++) {
            const diag = sideResult.diags.get(i);
            if (!providerCodes.has(diag.code as number)) continue;
            byParseRule.push(`${path}|${diag.code}|${diag.params?.tileId}`);
            parsedAt.push(`${label}|${side}|${diag.span.from}|${diag.code}`);
          }
        }
      }
      const result = runBrainLinkPipeline(
        brain,
        { catalogs: catalogList(), actionResolver: services.runtime.actions, typeRegistry: services.runtime.types },
        services.shared.conversions
      );
      for (let i = 0; i < result.diagnostics.size(); i++) {
        const diag = result.diagnostics.get(i);
        if (!providerCodes.has(diag.code as number)) continue;
        assert.equal(diag.severity, "error", `${row.name}: a provider code stops the build`);
        byPipeline.push(`${diag.params?.rulePath}|${diag.code}|${diag.params?.tileId}`);
      }
      assert.deepEqual(byPipeline.sort(), [...byParseRule].sort(), `${row.name}: the pipeline agrees with parseRule`);
      assert.deepEqual(parsedAt.sort(), [...row.expected].sort(), `${row.name}: the codes the rule gives`);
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
    const unavailable = outcome.parseDiags.find((d) => d.code === ParseDiagCode.TileWhenResultUnavailable);
    assert.equal(
      unavailable?.params?.tileId,
      probeTiles.replyActuator.tileId,
      "the diagnostic names the consumer tile"
    );
    assert.deepEqual(
      unavailable?.params?.expectedTypeIds?.toArray(),
      [CoreTypeIds.Number],
      "the diagnostic names the WHEN result it needs"
    );
    assert.equal(unavailable?.params?.actualTypeIds, undefined, "the diagnostic names no WHEN result available");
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
    const unavailable = outcome.parseDiags.find((d) => d.code === ParseDiagCode.TileWhenResultUnavailable);
    assert.equal(
      unavailable?.params?.tileId,
      probeTiles.vecReplyActuator.tileId,
      "the diagnostic names the consumer tile"
    );
    assert.deepEqual(
      unavailable?.params?.expectedTypeIds?.toArray(),
      [vecTypeId],
      "the diagnostic names the required result type"
    );
    assert.deepEqual(
      unavailable?.params?.actualTypeIds?.toArray(),
      [CoreTypeIds.Number],
      "the diagnostic names the WHEN result available"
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
    // The build logs a warning for every expression it drops, and it drops each placeholder.
    const logLevel = logger.level;
    logger.level = LogLevel.ERROR;
    let outcome: RuleBuildOutcome;
    try {
      outcome = buildRule([missing], [missing, probeTiles.accX, missingOutput]);
    } finally {
      logger.level = logLevel;
    }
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

/** The audited offers the judge takes as a held value open at its end; a change to the corpus or the picker moves it. */
const EXPECTED_HELD_OPEN_OFFERS = 53;

import type { IBrainTileDef, WendooEnvironment } from "@wendoo/core/app";
import {
  BrainTileLiteralDef,
  CoreControlFlowId,
  CoreHostActions,
  CoreParameterId,
  CoreTypeIds,
  mkAccessorTileId,
  mkActuatorTileId,
  mkControlFlowTileId,
  mkLiteralTileId,
  mkOperatorTileId,
  mkOutputTileId,
  mkParameterTileId,
  mkSensorTileId,
  mkShaperTileId,
} from "@wendoo/core/app";
import { BrainDef, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileAccessorDef, BrainTileOperatorDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import type { TypeCodec, TypeId } from "@wendoo/core/runtime";
import {
  CONFORMANCE_ANCHOR_TYPE_ID,
  CONFORMANCE_GAUGE_LITERAL_LABEL,
  CONFORMANCE_GAUGE_TYPE_ID,
  CONFORMANCE_MARKER_TYPE_ID,
  CONFORMANCE_MODE_LITERAL_KEY,
  CONFORMANCE_MODE_TYPE_ID,
  CONFORMANCE_POINT_LITERAL_LABEL,
  CONFORMANCE_POINT_TYPE_ID,
  CONFORMANCE_RIG_LITERAL_LABEL,
  CONFORMANCE_RIG_TYPE_ID,
  CONFORMANCE_RING_TYPE_ID,
  CONFORMANCE_SPOT_LITERAL_LABEL,
  CONFORMANCE_SPOT_TYPE_ID,
  CONFORMANCE_TARGET_TYPE_ID,
  ConformanceActionKeys,
  ConformanceHostActions,
  ConformanceOperators,
  ConformanceParameterId,
  ConformancePointOutputName,
} from "./profile";

/** The tiles a conformance case authors its rules from. */
export interface ConformanceTiles {
  /** Inline sensor tile of `echo(value)`. */
  readonly echo: IBrainTileDef;
  /** DO-side actuator tile of `emit(value)`. */
  readonly emit: IBrainTileDef;
  /** DO-side actuator tile of `defer echo(value, ticks)`. */
  readonly deferEcho: IBrainTileDef;
  /** DO-side actuator tile of `defer fail(ticks)`. */
  readonly deferFail: IBrainTileDef;
  /** DO-side actuator tile of `fault()`. */
  readonly fault: IBrainTileDef;
  /** Inline presence-gated sensor tile of `signal(period)`. */
  readonly signal: IBrainTileDef;
  /** Inline sensor tile of `counter()`. */
  readonly counter: IBrainTileDef;
  /** DO-side actuator tile of `defer cancel(ticks)`. */
  readonly deferCancel: IBrainTileDef;
  /** Inline asynchronous sensor tile of `defer read(value, ticks)`. */
  readonly deferRead: IBrainTileDef;
  /** DO-side actuator tile of `emit text(value)`, whose argument slot is String-typed. */
  readonly emitText: IBrainTileDef;
  /** DO-side actuator tile of `emit flag(value)`, whose argument slot is Boolean-typed. */
  readonly emitFlag: IBrainTileDef;
  /** DO-side actuator tile of `emit when()`, returning the WHEN result its rule reads. */
  readonly emitWhen: IBrainTileDef;
  /** DO-side actuator tile of `emit all(value...)`, whose repeated value slot gathers its arguments into one list. */
  readonly emitAll: IBrainTileDef;
  /** DO-side actuator tile of `destroy anchor()`, destroying the world's one anchor host object. */
  readonly destroyAnchor: IBrainTileDef;
  /** Operator tile of the asynchronous infix `lhs defer plus rhs`. */
  readonly deferAdd: IBrainTileDef;
  /** Operator tile of the synchronous infix `lhs point plus rhs`, over two `Point` operands. */
  readonly pointAdd: IBrainTileDef;
  /** Operator tile of the asynchronous infix `lhs defer fault rhs`, whose host function raises on every dispatch. */
  readonly deferFault: IBrainTileDef;
  /** Inline asynchronous sensor tile of `defer point()`, returning a `Point` struct reading. */
  readonly deferPoint: IBrainTileDef;
  /** Inline asynchronous sensor tile of `defer anchor()`, returning an `Anchor` native struct value. */
  readonly deferAnchor: IBrainTileDef;
  /** Inline asynchronous sensor tile of `defer target()`, returning a `Target` native struct value. */
  readonly deferTarget: IBrainTileDef;
  /** Inline synchronous sensor tile of `not a number()`, returning the number not-a-number. */
  readonly notANumber: IBrainTileDef;
  /** Inline synchronous sensor tile of `marker()`, returning a `Marker` native struct value over the world's anchor. */
  readonly marker: IBrainTileDef;
  /** Inline synchronous sensor tile of `ring()`, returning a `Ring` struct value that reaches itself. */
  readonly ring: IBrainTileDef;
  /** Inline sensor tile of `replace next(ring)`, whose bytecode body changes the `Ring` in its argument and reads a number. */
  readonly replaceNext: IBrainTileDef;
  /** Inline synchronous sensor tile of `any zero()`, declared to read `Any`, returning the number `0`. */
  readonly anyZero: IBrainTileDef;
  /** Inline synchronous sensor tile of `any not a number()`, declared to read `Any`, returning not-a-number. */
  readonly anyNotANumber: IBrainTileDef;
  /** Inline synchronous sensor tile of `any false()`, declared to read `Any`, returning `false`. */
  readonly anyFalse: IBrainTileDef;
  /** Inline synchronous sensor tile of `any empty text()`, declared to read `Any`, returning the empty string. */
  readonly anyEmptyText: IBrainTileDef;
  /** Inline synchronous sensor tile of `empty list()`, declared to read a list of numbers, returning an empty list. */
  readonly emptyList: IBrainTileDef;
  /** Asynchronous bit-to-bit shaper tile of `defer invert`, placed in the trailing chain of a WHEN side. */
  readonly deferInvert: IBrainTileDef;
  /** Asynchronous number-to-number shaper tile of `defer double`, binding to the operand directly before it. */
  readonly deferDouble: IBrainTileDef;
  /** Inline synchronous sensor tile of `read when()`, returning the WHEN result a read at its position gets. */
  readonly readWhen: IBrainTileDef;
  /** Inline sensor tile of `hook clock()`, returning the clock its call site's page hooks last read. */
  readonly hookClock: IBrainTileDef;
  /** DO-side asynchronous actuator tile of `async fault()`, whose `execAsync` raises on every dispatch. */
  readonly asyncFault: IBrainTileDef;
  /** DO-side asynchronous actuator tile of `slow tile`, whose body is a bytecode artifact linked into the program. */
  readonly slowTile: IBrainTileDef;
  /** DO-side synchronous actuator tile of `tally tile`, whose body is a bytecode artifact linked into the program. */
  readonly tallyTile: IBrainTileDef;
  /** DO-side synchronous actuator tile of `receiver tile`, whose body is a bytecode artifact linked into the program. */
  readonly receiverTile: IBrainTileDef;
  /** DO-side synchronous actuator tile of `store back hooked`, whose body is a bytecode artifact linked into the program. */
  readonly storeBackHooked: IBrainTileDef;
  /** DO-side synchronous actuator tile of `store back unhooked`, whose body is a bytecode artifact linked into the program. */
  readonly storeBackUnhooked: IBrainTileDef;
  /** DO-side synchronous actuator tile of `store back read-only`, whose body is a bytecode artifact linked into the program. */
  readonly storeBackReadOnly: IBrainTileDef;
  /** DO-side synchronous actuator tile of `store back rejected`, whose body is a bytecode artifact linked into the program. */
  readonly storeBackRejected: IBrainTileDef;
  /** DO-side synchronous actuator tile of `store back read-only rejected`, whose body is a bytecode artifact linked into the program. */
  readonly storeBackReadOnlyRejected: IBrainTileDef;
  /** DO-side synchronous actuator tile of `store back number name`, whose body is a bytecode artifact linked into the program. */
  readonly storeBackNumberName: IBrainTileDef;
  /** DO-side synchronous actuator tile of `enum values`, whose body is a bytecode artifact linked into the program. */
  readonly enumValues: IBrainTileDef;
  /** Head-only sensor tile of `point outputs()`, writing a fresh `Point` to each of its two outputs. */
  readonly pointOutputs: IBrainTileDef;
  /** Output tile reading the `open` `Point` output of `point outputs`, a value a field write may go through. */
  readonly pointOpen: IBrainTileDef;
  /** Output tile reading the `sealed` `Point` output of `point outputs`, a read-only value. */
  readonly pointSealed: IBrainTileDef;
  /** Accessor tile reading the `x` field of a `Point` struct value. */
  readonly pointX: IBrainTileDef;
  /** Accessor tile reading the `y` field of a `Point` struct value. */
  readonly pointY: IBrainTileDef;
  /** Accessor tile on the `x` field of an `Anchor` value, dispatching the type's field hooks. */
  readonly anchorX: IBrainTileDef;
  /** Accessor tile on the `y` field of an `Anchor` value, dispatching the type's field hooks. */
  readonly anchorY: IBrainTileDef;
  /** Accessor tile on the `at` field of an `Anchor` value: a `Point` snapshot its field getter hands out. */
  readonly anchorAt: IBrainTileDef;
  /** Accessor tile on the `x` field of a `Ring` struct value. */
  readonly ringX: IBrainTileDef;
  /** Accessor tile on the `next` field of a `Ring` struct value. */
  readonly ringNext: IBrainTileDef;
  /** Accessor tile on the `anchor` field of a `Rig` value. */
  readonly rigAnchor: IBrainTileDef;
  /** Accessor tile on the `x` field of a `Spot` struct value. */
  readonly spotX: IBrainTileDef;
  /** Accessor tile on the `y` field of a `Spot` struct value. */
  readonly spotY: IBrainTileDef;
  /** Accessor tile on the routed `level` field of a `Gauge` value. */
  readonly gaugeLevel: IBrainTileDef;
  /** Accessor tile reading the `value` field of a `Target` value through the type's field getter. */
  readonly targetValue: IBrainTileDef;
  /** Accessor tile reading the `x` field of a `Marker` value through the type's field getter. */
  readonly markerX: IBrainTileDef;
  /** Literal tile carrying the `Mode` enum constant `seek`. */
  readonly modeSeek: IBrainTileDef;
  /** Literal tile carrying the closed `Point` struct constant `waypoint`. */
  readonly pointWaypoint: IBrainTileDef;
  /** Literal tile carrying the `Rig` struct constant `bare rig`, holding no anchor. */
  readonly rigBare: IBrainTileDef;
  /** Literal tile carrying the `Spot` struct constant `home`, equal to the type's starting value. */
  readonly spotHome: IBrainTileDef;
  /** Literal tile carrying the `Gauge` struct constant `gauge one`. */
  readonly gaugeOne: IBrainTileDef;
  /** Parameter tile naming the `ticks` argument of a deferred call. */
  readonly ticks: IBrainTileDef;
  /** Parameter tile naming the `period` argument of `signal`. */
  readonly period: IBrainTileDef;
}

/** The core page tiles a conformance case authors its page lifecycle from. */
export interface CorePageTiles {
  /** DO-side actuator tile of `switch page <number>`, taking the 1-based page ordinal. */
  readonly switchPage: IBrainTileDef;
  /** DO-side actuator tile of `restart page`. */
  readonly restartPage: IBrainTileDef;
  /** Inline sensor tile of `current page`, reading the active page's stable id. */
  readonly currentPage: IBrainTileDef;
  /** Inline sensor tile of `previous page`, reading the most recently deactivated page's stable id. */
  readonly previousPage: IBrainTileDef;
  /** Inline sensor tile of `on page entered`, true on the first read after each activation. */
  readonly onPageEntered: IBrainTileDef;
}

function requireTile(environment: WendooEnvironment, tileId: string): IBrainTileDef {
  const tile = environment.brainServices.edit.tiles.get(tileId);
  if (!tile) {
    throw new Error(`conformance profile did not register tile '${tileId}'`);
  }
  return tile;
}

/**
 * Looks up the conformance profile's tiles in `environment`.
 *
 * @param environment - Environment the conformance module is installed in.
 */
export function conformanceTiles(environment: WendooEnvironment): ConformanceTiles {
  return {
    echo: requireTile(environment, mkSensorTileId(ConformanceHostActions.Echo.key)),
    emit: requireTile(environment, mkActuatorTileId(ConformanceHostActions.Emit.key)),
    deferEcho: requireTile(environment, mkActuatorTileId(ConformanceHostActions.DeferEcho.key)),
    deferFail: requireTile(environment, mkActuatorTileId(ConformanceHostActions.DeferFail.key)),
    fault: requireTile(environment, mkActuatorTileId(ConformanceHostActions.Fault.key)),
    signal: requireTile(environment, mkSensorTileId(ConformanceHostActions.Signal.key)),
    counter: requireTile(environment, mkSensorTileId(ConformanceHostActions.Counter.key)),
    deferCancel: requireTile(environment, mkActuatorTileId(ConformanceHostActions.DeferCancel.key)),
    deferRead: requireTile(environment, mkSensorTileId(ConformanceHostActions.DeferRead.key)),
    emitText: requireTile(environment, mkActuatorTileId(ConformanceHostActions.EmitText.key)),
    emitFlag: requireTile(environment, mkActuatorTileId(ConformanceHostActions.EmitFlag.key)),
    emitWhen: requireTile(environment, mkActuatorTileId(ConformanceHostActions.EmitWhen.key)),
    emitAll: requireTile(environment, mkActuatorTileId(ConformanceHostActions.EmitAll.key)),
    destroyAnchor: requireTile(environment, mkActuatorTileId(ConformanceHostActions.DestroyAnchor.key)),
    deferAdd: requireTile(environment, mkOperatorTileId(ConformanceOperators.DeferAdd.opId)),
    pointAdd: requireTile(environment, mkOperatorTileId(ConformanceOperators.PointAdd.opId)),
    deferFault: requireTile(environment, mkOperatorTileId(ConformanceOperators.DeferFault.opId)),
    deferPoint: requireTile(environment, mkSensorTileId(ConformanceHostActions.DeferPoint.key)),
    deferAnchor: requireTile(environment, mkSensorTileId(ConformanceHostActions.DeferAnchor.key)),
    deferTarget: requireTile(environment, mkSensorTileId(ConformanceHostActions.DeferTarget.key)),
    notANumber: requireTile(environment, mkSensorTileId(ConformanceHostActions.NotANumber.key)),
    marker: requireTile(environment, mkSensorTileId(ConformanceHostActions.Marker.key)),
    ring: requireTile(environment, mkSensorTileId(ConformanceHostActions.Ring.key)),
    replaceNext: requireTile(environment, mkSensorTileId(ConformanceActionKeys.ReplaceNext)),
    anyZero: requireTile(environment, mkSensorTileId(ConformanceHostActions.AnyZero.key)),
    anyNotANumber: requireTile(environment, mkSensorTileId(ConformanceHostActions.AnyNotANumber.key)),
    anyFalse: requireTile(environment, mkSensorTileId(ConformanceHostActions.AnyFalse.key)),
    anyEmptyText: requireTile(environment, mkSensorTileId(ConformanceHostActions.AnyEmptyText.key)),
    emptyList: requireTile(environment, mkSensorTileId(ConformanceHostActions.EmptyList.key)),
    deferInvert: requireTile(environment, mkShaperTileId(ConformanceHostActions.DeferInvert.key)),
    deferDouble: requireTile(environment, mkShaperTileId(ConformanceHostActions.DeferDouble.key)),
    readWhen: requireTile(environment, mkSensorTileId(ConformanceHostActions.ReadWhen.key)),
    hookClock: requireTile(environment, mkSensorTileId(ConformanceHostActions.HookClock.key)),
    asyncFault: requireTile(environment, mkActuatorTileId(ConformanceHostActions.AsyncFault.key)),
    slowTile: requireTile(environment, mkActuatorTileId(ConformanceActionKeys.SlowTile)),
    tallyTile: requireTile(environment, mkActuatorTileId(ConformanceActionKeys.TallyTile)),
    receiverTile: requireTile(environment, mkActuatorTileId(ConformanceActionKeys.ReceiverTile)),
    storeBackHooked: requireTile(environment, mkActuatorTileId(ConformanceActionKeys.StoreBackHooked)),
    storeBackUnhooked: requireTile(environment, mkActuatorTileId(ConformanceActionKeys.StoreBackUnhooked)),
    storeBackReadOnly: requireTile(environment, mkActuatorTileId(ConformanceActionKeys.StoreBackReadOnly)),
    storeBackRejected: requireTile(environment, mkActuatorTileId(ConformanceActionKeys.StoreBackRejected)),
    storeBackReadOnlyRejected: requireTile(
      environment,
      mkActuatorTileId(ConformanceActionKeys.StoreBackReadOnlyRejected)
    ),
    storeBackNumberName: requireTile(environment, mkActuatorTileId(ConformanceActionKeys.StoreBackNumberName)),
    enumValues: requireTile(environment, mkActuatorTileId(ConformanceActionKeys.EnumValues)),
    pointOutputs: requireTile(environment, mkSensorTileId(ConformanceHostActions.PointOutputs.key)),
    pointOpen: requireTile(environment, mkOutputTileId(CONFORMANCE_POINT_TYPE_ID, ConformancePointOutputName.Open)),
    pointSealed: requireTile(environment, mkOutputTileId(CONFORMANCE_POINT_TYPE_ID, ConformancePointOutputName.Sealed)),
    pointX: requireTile(environment, mkAccessorTileId(CONFORMANCE_POINT_TYPE_ID, "x")),
    pointY: requireTile(environment, mkAccessorTileId(CONFORMANCE_POINT_TYPE_ID, "y")),
    anchorX: requireTile(environment, mkAccessorTileId(CONFORMANCE_ANCHOR_TYPE_ID, "x")),
    anchorY: requireTile(environment, mkAccessorTileId(CONFORMANCE_ANCHOR_TYPE_ID, "y")),
    anchorAt: requireTile(environment, mkAccessorTileId(CONFORMANCE_ANCHOR_TYPE_ID, "at")),
    ringX: requireTile(environment, mkAccessorTileId(CONFORMANCE_RING_TYPE_ID, "x")),
    ringNext: requireTile(environment, mkAccessorTileId(CONFORMANCE_RING_TYPE_ID, "next")),
    rigAnchor: requireTile(environment, mkAccessorTileId(CONFORMANCE_RIG_TYPE_ID, "anchor")),
    spotX: requireTile(environment, mkAccessorTileId(CONFORMANCE_SPOT_TYPE_ID, "x")),
    spotY: requireTile(environment, mkAccessorTileId(CONFORMANCE_SPOT_TYPE_ID, "y")),
    gaugeLevel: requireTile(environment, mkAccessorTileId(CONFORMANCE_GAUGE_TYPE_ID, "level")),
    targetValue: requireTile(environment, mkAccessorTileId(CONFORMANCE_TARGET_TYPE_ID, "value")),
    markerX: requireTile(environment, mkAccessorTileId(CONFORMANCE_MARKER_TYPE_ID, "x")),
    modeSeek: requireTile(environment, mkLiteralTileId(CONFORMANCE_MODE_TYPE_ID, CONFORMANCE_MODE_LITERAL_KEY)),
    pointWaypoint: requireTile(
      environment,
      mkLiteralTileId(CONFORMANCE_POINT_TYPE_ID, CONFORMANCE_POINT_LITERAL_LABEL)
    ),
    rigBare: requireTile(environment, mkLiteralTileId(CONFORMANCE_RIG_TYPE_ID, CONFORMANCE_RIG_LITERAL_LABEL)),
    spotHome: requireTile(environment, mkLiteralTileId(CONFORMANCE_SPOT_TYPE_ID, CONFORMANCE_SPOT_LITERAL_LABEL)),
    gaugeOne: requireTile(environment, mkLiteralTileId(CONFORMANCE_GAUGE_TYPE_ID, CONFORMANCE_GAUGE_LITERAL_LABEL)),
    ticks: requireTile(environment, mkParameterTileId(ConformanceParameterId.Ticks)),
    period: requireTile(environment, mkParameterTileId(ConformanceParameterId.Period)),
  };
}

/**
 * Looks up the core module's page-lifecycle tiles in `environment`.
 *
 * @param environment - Environment the core module is installed in.
 */
export function corePageTiles(environment: WendooEnvironment): CorePageTiles {
  return {
    switchPage: requireTile(environment, mkActuatorTileId(CoreHostActions.SwitchPage.key)),
    restartPage: requireTile(environment, mkActuatorTileId(CoreHostActions.RestartPage.key)),
    currentPage: requireTile(environment, mkSensorTileId(CoreHostActions.CurrentPage.key)),
    previousPage: requireTile(environment, mkSensorTileId(CoreHostActions.PreviousPage.key)),
    onPageEntered: requireTile(environment, mkSensorTileId(CoreHostActions.OnPageEntered.key)),
  };
}

/**
 * Looks up the core module's `timeout` sensor tile in `environment`: an
 * inline sensor taking an optional anonymous number of seconds.
 *
 * @param environment - Environment the core module is installed in.
 */
export function coreTimeoutTile(environment: WendooEnvironment): IBrainTileDef {
  return requireTile(environment, mkSensorTileId(CoreHostActions.Timeout.key));
}

/**
 * Looks up the core module's `once` shaper tile in `environment`: a shaper
 * that reads a bit and produces a bit, placed in the trailing chain of a WHEN
 * side.
 *
 * @param environment - Environment the core module is installed in.
 */
export function coreOnceTile(environment: WendooEnvironment): IBrainTileDef {
  return requireTile(environment, mkShaperTileId(CoreHostActions.Once.key));
}

/**
 * The core bit-to-bit shaper tiles besides `once`, each placed in the trailing
 * chain of a WHEN side.
 */
export interface CoreBitShaperTiles {
  /** Shaper tile of `invert`, true on a sample whose bit is false. */
  readonly invert: IBrainTileDef;
  /** Shaper tile of `latch`, true from the first sample whose bit is true. */
  readonly latch: IBrainTileDef;
  /** Shaper tile of `toggle`, flipping a held bit on each rise. */
  readonly toggle: IBrainTileDef;
  /** Shaper tile of `nth [<n>]`, true on every `n`th rise. */
  readonly nth: IBrainTileDef;
  /** Shaper tile of `sustained [<seconds>]`, true once a run of true samples has lasted the duration. */
  readonly sustained: IBrainTileDef;
  /** Shaper tile of `linger [<seconds>]`, true on a true sample and for the duration after the last one. */
  readonly linger: IBrainTileDef;
  /** Shaper tile of `cooldown [<seconds>]`, passing a true sample at most once per duration. */
  readonly cooldown: IBrainTileDef;
}

/**
 * Looks up the core module's bit-to-bit shaper tiles other than `once` in
 * `environment`.
 *
 * @param environment - Environment the core module is installed in.
 */
export function coreBitShaperTiles(environment: WendooEnvironment): CoreBitShaperTiles {
  const shaper = (key: string) => requireTile(environment, mkShaperTileId(key));
  return {
    invert: shaper(CoreHostActions.Invert.key),
    latch: shaper(CoreHostActions.Latch.key),
    toggle: shaper(CoreHostActions.Toggle.key),
    nth: shaper(CoreHostActions.Nth.key),
    sustained: shaper(CoreHostActions.Sustained.key),
    linger: shaper(CoreHostActions.Linger.key),
    cooldown: shaper(CoreHostActions.Cooldown.key),
  };
}

/** The core `threshold` shaper tile and the parameter tiles of its two bounds. */
export interface CoreThresholdTiles {
  /** Value shaper tile of `threshold [above <rise>] [below <fall>]`, reading a number and producing a Boolean. */
  readonly threshold: IBrainTileDef;
  /** Parameter tile naming the rise bound of `threshold`. */
  readonly above: IBrainTileDef;
  /** Parameter tile naming the fall bound of `threshold`. */
  readonly below: IBrainTileDef;
}

/**
 * Looks up the core module's `threshold` shaper tile and its bound parameter
 * tiles in `environment`. The shaper binds to the operand directly before it.
 *
 * @param environment - Environment the core module is installed in.
 */
export function coreThresholdTiles(environment: WendooEnvironment): CoreThresholdTiles {
  return {
    threshold: requireTile(environment, mkShaperTileId(CoreHostActions.Threshold.key)),
    above: requireTile(environment, mkParameterTileId(CoreParameterId.Above)),
    below: requireTile(environment, mkParameterTileId(CoreParameterId.Below)),
  };
}

/** The core `mapped` shaper tile and the parameter tiles of its two ranges. */
export interface CoreMappedTiles {
  /** Value shaper tile of `mapped [from <inLow>] to <inHigh> [as <outLow>] [to <outHigh>]`, reading and producing a number. */
  readonly mapped: IBrainTileDef;
  /** Parameter tile naming the low end of the input range. */
  readonly from: IBrainTileDef;
  /** Parameter tile naming the high end of the input range, the `to` placed first. */
  readonly inputTo: IBrainTileDef;
  /** Parameter tile naming the low end of the output range, valid once the input `to` is placed. */
  readonly as: IBrainTileDef;
  /** Parameter tile naming the high end of the output range, the second `to`, valid once the input `to` is placed. */
  readonly outputTo: IBrainTileDef;
}

/**
 * Looks up the core module's `mapped` shaper tile and its range parameter
 * tiles in `environment`. The shaper binds to the operand directly before it.
 *
 * @param environment - Environment the core module is installed in.
 */
export function coreMappedTiles(environment: WendooEnvironment): CoreMappedTiles {
  const parameter = (id: CoreParameterId) => requireTile(environment, mkParameterTileId(id));
  return {
    mapped: requireTile(environment, mkShaperTileId(CoreHostActions.Mapped.key)),
    from: parameter(CoreParameterId.From),
    inputTo: parameter(CoreParameterId.InputTo),
    as: parameter(CoreParameterId.As),
    outputTo: parameter(CoreParameterId.OutputTo),
  };
}

/** The core `changed` shaper tile and the parameter tile of its amount. */
export interface CoreChangedTiles {
  /** Value shaper tile of `changed [by <amount>]`, reading a number, Boolean, string or enum value and producing a Boolean. */
  readonly changed: IBrainTileDef;
  /** Parameter tile naming the amount a number must move from the reference. */
  readonly by: IBrainTileDef;
}

/**
 * Looks up the core module's `changed` shaper tile and its `by` parameter tile
 * in `environment`. The shaper binds to the operand directly before it.
 *
 * @param environment - Environment the core module is installed in.
 */
export function coreChangedTiles(environment: WendooEnvironment): CoreChangedTiles {
  return {
    changed: requireTile(environment, mkShaperTileId(CoreHostActions.Changed.key)),
    by: requireTile(environment, mkParameterTileId(CoreParameterId.By)),
  };
}

/**
 * Looks up the core module's `count` shaper tile in `environment`: a value
 * shaper that reads the bit of the operand directly before it and produces a
 * number.
 *
 * @param environment - Environment the core module is installed in.
 */
export function coreCountTile(environment: WendooEnvironment): IBrainTileDef {
  return requireTile(environment, mkShaperTileId(CoreHostActions.Count.key));
}

/** The core value shapers that run on the clock, each taking an optional number of seconds. */
export interface CoreClockValueShaperTiles {
  /** Value shaper tile of `smoothed [<seconds>]`, reading and producing a number. */
  readonly smoothed: IBrainTileDef;
  /** Value shaper tile of `ramp [<seconds>]`, reading the bit of its operand and producing a number. */
  readonly ramp: IBrainTileDef;
}

/**
 * Looks up the core module's `smoothed` and `ramp` shaper tiles in
 * `environment`. Each binds to the operand directly before it.
 *
 * @param environment - Environment the core module is installed in.
 */
export function coreClockValueShaperTiles(environment: WendooEnvironment): CoreClockValueShaperTiles {
  return {
    smoothed: requireTile(environment, mkShaperTileId(CoreHostActions.Smoothed.key)),
    ramp: requireTile(environment, mkShaperTileId(CoreHostActions.Ramp.key)),
  };
}

/**
 * Looks up the core module's `random number` sensor tile in `environment`: a
 * sensor taking no arguments, placeable on either side and inline.
 *
 * @param environment - Environment the core module is installed in.
 */
export function coreRandomTile(environment: WendooEnvironment): IBrainTileDef {
  return requireTile(environment, mkSensorTileId(CoreHostActions.Random.key));
}

/** A freshly created one-page brain and the page its rules are authored on. */
export interface AuthoredBrain {
  /** The brain document. */
  readonly brainDef: BrainDef;
  /** Page 0 of the brain, carrying one empty rule. */
  readonly page: BrainPageDef;
  /** Page 0's first rule, created with the page. */
  readonly firstRule: BrainRuleDef;
}

/**
 * Creates the empty one-page brain a case authors into.
 *
 * @param environment - Environment the brain's services and id stream come from.
 * @param name - Document name of the brain.
 */
export function newBrain(environment: WendooEnvironment, name: string): AuthoredBrain {
  const brainDef = BrainDef.emptyBrainDef(environment.brainServices, name);
  const page = brainDef.pages().get(0)! as BrainPageDef;
  return { brainDef, page, firstRule: page.children().get(0)! as BrainRuleDef };
}

/** A page appended to an existing brain and the empty rule created with it. */
export interface AuthoredPage {
  /** The appended page. */
  readonly page: BrainPageDef;
  /** The page's first rule, created with the page. */
  readonly firstRule: BrainRuleDef;
}

/**
 * Appends a page to `brainDef`. The `switch page` ordinal of the new page is
 * one more than the number of pages the brain held before the call.
 *
 * @param brainDef - Brain to append the page to.
 * @throws When the brain is already at its page limit.
 */
export function appendPage(brainDef: BrainDef): AuthoredPage {
  const appended = brainDef.appendNewPage();
  if (!appended.success) {
    throw new Error(`brain '${brainDef.name()}' refused another page: ${appended.error.message}`);
  }
  const page = appended.value.page;
  return { page, firstRule: page.children().get(0)! as BrainRuleDef };
}

/**
 * Mints a Number literal tile and registers it in `brainDef`'s catalog, as a
 * document-scoped tile must be to survive serialization.
 *
 * @param environment - Environment supplying the brain services and id stream.
 * @param brainDef - Document the literal belongs to.
 * @param value - Numeric value the literal carries.
 */
export function numberLiteral(environment: WendooEnvironment, brainDef: BrainDef, value: number): IBrainTileDef {
  const literal = new BrainTileLiteralDef(CoreTypeIds.Number, value, {}, environment.brainServices);
  brainDef.catalog().registerTileDef(literal);
  return literal;
}

/**
 * Mints a String literal tile and registers it in `brainDef`'s catalog, as a
 * document-scoped tile must be to survive serialization.
 *
 * @param environment - Environment supplying the brain services and id stream.
 * @param brainDef - Document the literal belongs to.
 * @param value - Text the literal carries.
 */
export function stringLiteral(environment: WendooEnvironment, brainDef: BrainDef, value: string): IBrainTileDef {
  const literal = new BrainTileLiteralDef(CoreTypeIds.String, value, {}, environment.brainServices);
  brainDef.catalog().registerTileDef(literal);
  return literal;
}

/** The core-registered literal tile of `value` at `valueType`. Throws when the catalog holds none. */
function wellKnownLiteral(environment: WendooEnvironment, valueType: TypeId, value: unknown): IBrainTileDef {
  const typeDef = environment.brainServices.runtime.types.get(valueType);
  if (!typeDef) {
    throw new Error(`core registered no type '${valueType}'`);
  }
  return requireTile(environment, mkLiteralTileId(valueType, (typeDef.codec as TypeCodec).stringify(value)));
}

/**
 * The core-registered `true` or `false` literal tile. Throws when the core
 * module registered no Boolean literal for `value`.
 *
 * @param environment - Environment the core module is installed in.
 * @param value - Which of the two tiles to take.
 */
export function booleanLiteral(environment: WendooEnvironment, value: boolean): IBrainTileDef {
  return wellKnownLiteral(environment, CoreTypeIds.Boolean, value);
}

/**
 * The core-registered `nil` literal tile, the one authored operand whose
 * static type is Nil.
 *
 * @param environment - Environment the core module is installed in.
 */
export function nilLiteral(environment: WendooEnvironment): IBrainTileDef {
  return wellKnownLiteral(environment, CoreTypeIds.Nil, undefined);
}

/**
 * `tiles` wrapped in the core parenthesis tiles, so the sequence binds as one
 * operand of the surrounding expression.
 *
 * @param environment - Environment the core module is installed in.
 * @param tiles - Tiles to group, in order.
 */
export function grouped(environment: WendooEnvironment, ...tiles: IBrainTileDef[]): IBrainTileDef[] {
  return [
    requireTile(environment, mkControlFlowTileId(CoreControlFlowId.OpenParen)),
    ...tiles,
    requireTile(environment, mkControlFlowTileId(CoreControlFlowId.CloseParen)),
  ];
}

/**
 * Mints a brain-scoped Number variable tile and registers it in `brainDef`'s
 * catalog. The tile id and the variable's unique id are derived from `name`, so
 * one authored case always names one variable slot.
 *
 * @param brainDef - Document the variable belongs to.
 * @param name - Variable name, as authored and as compiled into the slot pool.
 */
export function numberVariable(brainDef: BrainDef, name: string): IBrainTileDef {
  const variable = new BrainTileVariableDef(`variable:conformance.${name}`, name, CoreTypeIds.Number, name);
  brainDef.catalog().registerTileDef(variable);
  return variable;
}

/**
 * Mints a brain-scoped Boolean variable tile and registers it in `brainDef`'s
 * catalog. The tile id and the variable's unique id are derived from `name`, so
 * one authored case always names one variable slot.
 *
 * @param brainDef - Document the variable belongs to.
 * @param name - Variable name, as authored and as compiled into the slot pool.
 */
export function booleanVariable(brainDef: BrainDef, name: string): IBrainTileDef {
  const variable = new BrainTileVariableDef(`variable:conformance.${name}`, name, CoreTypeIds.Boolean, name);
  brainDef.catalog().registerTileDef(variable);
  return variable;
}

/**
 * Mints a brain-scoped String variable tile and registers it in `brainDef`'s
 * catalog. The tile id and the variable's unique id are derived from `name`, so
 * one authored case always names one variable slot.
 *
 * @param brainDef - Document the variable belongs to.
 * @param name - Variable name, as authored and as compiled into the slot pool.
 */
export function stringVariable(brainDef: BrainDef, name: string): IBrainTileDef {
  const variable = new BrainTileVariableDef(`variable:conformance.${name}`, name, CoreTypeIds.String, name);
  brainDef.catalog().registerTileDef(variable);
  return variable;
}

/**
 * Mints a brain-scoped `Mode`-typed variable tile and registers it in
 * `brainDef`'s catalog. The variable holds nothing until a rule writes it. The
 * tile id and the variable's unique id are derived from `name`, so one
 * authored case always names one variable slot.
 *
 * @param brainDef - Document the variable belongs to.
 * @param name - Variable name, as authored and as compiled into the slot pool.
 */
export function modeVariable(brainDef: BrainDef, name: string): IBrainTileDef {
  const variable = new BrainTileVariableDef(`variable:conformance.${name}`, name, CONFORMANCE_MODE_TYPE_ID, name);
  brainDef.catalog().registerTileDef(variable);
  return variable;
}

/**
 * Mints a brain-scoped `Ring`-typed variable tile and registers it in
 * `brainDef`'s catalog. The variable holds nothing until a rule writes it. The
 * tile id and the variable's unique id are derived from `name`, so one
 * authored case always names one variable slot.
 *
 * @param brainDef - Document the variable belongs to.
 * @param name - Variable name, as authored and as compiled into the slot pool.
 */
export function ringVariable(brainDef: BrainDef, name: string): IBrainTileDef {
  const variable = new BrainTileVariableDef(`variable:conformance.${name}`, name, CONFORMANCE_RING_TYPE_ID, name);
  brainDef.catalog().registerTileDef(variable);
  return variable;
}

/**
 * Mints a brain-scoped `Point`-typed variable tile and registers it in
 * `brainDef`'s catalog. The tile id and the variable's unique id are derived
 * from `name`, so one authored case always names one variable slot.
 *
 * @param brainDef - Document the variable belongs to.
 * @param name - Variable name, as authored and as compiled into the slot pool.
 */
export function pointVariable(brainDef: BrainDef, name: string): IBrainTileDef {
  const variable = new BrainTileVariableDef(`variable:conformance.${name}`, name, CONFORMANCE_POINT_TYPE_ID, name);
  brainDef.catalog().registerTileDef(variable);
  return variable;
}

/**
 * Mints a brain-scoped `Anchor`-typed variable tile and registers it in
 * `brainDef`'s catalog. The tile id and the variable's unique id are derived
 * from `name`, so one authored case always names one variable slot.
 *
 * @param brainDef - Document the variable belongs to.
 * @param name - Variable name, as authored and as compiled into the slot pool.
 */
export function anchorVariable(brainDef: BrainDef, name: string): IBrainTileDef {
  const variable = new BrainTileVariableDef(`variable:conformance.${name}`, name, CONFORMANCE_ANCHOR_TYPE_ID, name);
  brainDef.catalog().registerTileDef(variable);
  return variable;
}

/**
 * Mints a brain-scoped `Rig`-typed variable tile and registers it in
 * `brainDef`'s catalog. The tile id and the variable's unique id are derived
 * from `name`, so one authored case always names one variable slot.
 *
 * @param brainDef - Document the variable belongs to.
 * @param name - Variable name, as authored and as compiled into the slot pool.
 */
export function rigVariable(brainDef: BrainDef, name: string): IBrainTileDef {
  const variable = new BrainTileVariableDef(`variable:conformance.${name}`, name, CONFORMANCE_RIG_TYPE_ID, name);
  brainDef.catalog().registerTileDef(variable);
  return variable;
}

/**
 * Mints a brain-scoped `Spot`-typed variable tile and registers it in
 * `brainDef`'s catalog. The tile id and the variable's unique id are derived
 * from `name`, so one authored case always names one variable slot.
 *
 * @param brainDef - Document the variable belongs to.
 * @param name - Variable name, as authored and as compiled into the slot pool.
 */
export function spotVariable(brainDef: BrainDef, name: string): IBrainTileDef {
  const variable = new BrainTileVariableDef(`variable:conformance.${name}`, name, CONFORMANCE_SPOT_TYPE_ID, name);
  brainDef.catalog().registerTileDef(variable);
  return variable;
}

/**
 * Mints a brain-scoped `Marker`-typed variable tile and registers it in
 * `brainDef`'s catalog. The tile id and the variable's unique id are derived
 * from `name`, so one authored case always names one variable slot.
 *
 * @param brainDef - Document the variable belongs to.
 * @param name - Variable name, as authored and as compiled into the slot pool.
 */
export function markerVariable(brainDef: BrainDef, name: string): IBrainTileDef {
  const variable = new BrainTileVariableDef(`variable:conformance.${name}`, name, CONFORMANCE_MARKER_TYPE_ID, name);
  brainDef.catalog().registerTileDef(variable);
  return variable;
}

/**
 * Mints a brain-scoped `Target`-typed variable tile and registers it in
 * `brainDef`'s catalog. The tile id and the variable's unique id are derived
 * from `name`, so one authored case always names one variable slot.
 *
 * @param brainDef - Document the variable belongs to.
 * @param name - Variable name, as authored and as compiled into the slot pool.
 */
export function targetVariable(brainDef: BrainDef, name: string): IBrainTileDef {
  const variable = new BrainTileVariableDef(`variable:conformance.${name}`, name, CONFORMANCE_TARGET_TYPE_ID, name);
  brainDef.catalog().registerTileDef(variable);
  return variable;
}

/**
 * Mints an accessor tile on `structTypeId` for a field name the type does not
 * declare, and registers it in `brainDef`'s catalog. Placed after a value of
 * the type it compiles to a field access by name, which stores or reads the
 * value's added field of that name.
 *
 * @param brainDef - Document the accessor belongs to.
 * @param structTypeId - Type of the values the accessor is placed after.
 * @param fieldName - Name of the field; no field of `structTypeId` has it.
 * @param fieldTypeId - Type the field is written and read as.
 */
export function addedFieldAccessor(
  brainDef: BrainDef,
  structTypeId: TypeId,
  fieldName: string,
  fieldTypeId: TypeId
): IBrainTileDef {
  const accessor = new BrainTileAccessorDef(structTypeId, fieldName, fieldTypeId);
  brainDef.catalog().registerTileDef(accessor);
  return accessor;
}

/**
 * Builds an operator tile for `opId` (a {@link CoreOpId} value).
 *
 * @param environment - Environment supplying the brain services.
 * @param opId - Identifier of the operator, e.g. `CoreOpId.Add`.
 */
export function operatorTile(environment: WendooEnvironment, opId: string): BrainTileOperatorDef {
  return new BrainTileOperatorDef(opId, {}, environment.brainServices);
}

/**
 * Appends `tiles` to `rule`'s DO side, in order.
 *
 * @param rule - Rule to author.
 * @param tiles - Tiles to append.
 */
export function appendDo(rule: BrainRuleDef, ...tiles: IBrainTileDef[]): void {
  for (const tile of tiles) {
    rule.do().appendTile(tile);
  }
}

/**
 * Appends `tiles` to `rule`'s WHEN side, in order.
 *
 * @param rule - Rule to author.
 * @param tiles - Tiles to append.
 */
export function appendWhen(rule: BrainRuleDef, ...tiles: IBrainTileDef[]): void {
  for (const tile of tiles) {
    rule.when().appendTile(tile);
  }
}

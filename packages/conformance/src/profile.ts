import type {
  AsyncHandle,
  CreateHostActuatorOptions,
  CreateHostSensorOptions,
  CreateHostShaperOptions,
  ExecutionContext,
  IRngServices,
  ReadonlyList,
  Value,
  WendooModule,
  WendooModuleApi,
} from "@wendoo/core/app";
import {
  BitSet,
  BrainTileActuatorDef,
  BrainTileLiteralDef,
  bag,
  buildDescriptorOutputTiles,
  CoreCapabilityBits,
  CoreFuncId,
  CoreParameterId,
  CoreTypeIds,
  createHostActuator,
  createHostSensor,
  createHostShaper,
  Dict,
  getCallSiteState,
  getSlotId,
  getWhenResult,
  isBooleanValue,
  isNumberValue,
  isStructValue,
  List,
  mkCallDef,
  mkClosedStructValue,
  mkClosedStructValueByName,
  mkListValue,
  mkNativeStructValue,
  mkNumberValue,
  mkShaperCallDef,
  mkStringValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  param,
  repeated,
  type StructTypeDef,
  type StructValue,
  setCallSiteState,
  setSensorOutput,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  TilePlacement,
  TRUE_VALUE,
  TypeUtils,
  VOID_VALUE,
} from "@wendoo/core/app";
import { BrainTileAccessorDef, BrainTileOperatorDef, BrainTileSensorDef } from "@wendoo/core/brain/tiles";
import {
  type ActionDescriptor,
  type BrainActionCallDef,
  BYTECODE_VERSION,
  CoreOpId,
  ErrorCode,
  FALSE_VALUE,
  type FunctionBytecode,
  type Instr,
  mkBooleanValue,
  mkConstructedTypeName,
  mkFunctionValue,
  Op,
  type ProgramArtifact,
  type ProgramTypeEntry,
  safeNumBinary,
  setAddedField,
  TARGET_TYPE_ATOM_BASE,
} from "@wendoo/core/runtime";

/**
 * Numeric device-profile id written into the binary program envelope of every
 * corpus artifact, and into the `profile` line of every rendered trace.
 */
export const CONFORMANCE_PROFILE_ID = 1000;

/** Module id the conformance host profile installs under. */
export const CONFORMANCE_MODULE_ID = "wendoo.conformance";

/**
 * Per-fiber instruction budget and fiber cap the corpus is minted under. Every
 * VM replaying the corpus schedules with these values.
 */
export const CONFORMANCE_SCHEDULER_CONFIG = {
  defaultBudget: 1000,
  hookBudget: 10000,
  maxFibers: 100,
  maxStackSize: 256,
  maxLocalsSize: 256,
  maxFrameDepth: 64,
  maxHandlers: 16,
  maxHandles: 8,
} as const;

/** Type name of the conformance profile's struct type; its typeId derives from it. */
const POINT_TYPE_NAME = "Point";

/**
 * TypeId of the conformance `Point` struct type: a closed struct type (atom
 * id 1024, fields `x` and `y`, accessor tiles registered).
 */
export const CONFORMANCE_POINT_TYPE_ID = mkTypeId(NativeType.Struct, POINT_TYPE_NAME);

/** Type name of the profile's aliasing-pinned native struct type. */
const ANCHOR_TYPE_NAME = "Anchor";

/**
 * TypeId of the conformance `Anchor` struct type (atom id 1025, fields `x`, `y`
 * and `at`). It is native-backed: its registered field getter and setter read
 * and write the host object behind the value, and a deep copy shares that
 * object by reference, so every copy aliases one anchor. `at` reads a fresh
 * `Point` snapshot of the object's `x` and `y`, and a `Point` written to it
 * sets both, so a field write through the snapshot reaches the object only by
 * being written back.
 */
export const CONFORMANCE_ANCHOR_TYPE_ID = mkTypeId(NativeType.Struct, ANCHOR_TYPE_NAME);

/** Type name of the profile's snapshot-pinned native struct type. */
const TARGET_TYPE_NAME = "Target";

/**
 * TypeId of the conformance `Target` native-backed struct type (atom id 1026,
 * field `value`). Its native handle is a lazy resolver until `snapshotNative`
 * runs: an assignment materializes the resolver to the concrete host object it
 * resolves to, while the field getter resolves on every read of an unassigned
 * value.
 */
export const CONFORMANCE_TARGET_TYPE_ID = mkTypeId(NativeType.Struct, TARGET_TYPE_NAME);

/** Type name of the profile's existence-hooked native struct type. */
const MARKER_TYPE_NAME = "Marker";

/**
 * TypeId of the conformance `Marker` struct type (atom id 1027, field `x`,
 * read-only): a second native-backed view of the anchor host object, and the
 * profile's one type declaring an existence hook. The hook reports whether the
 * world has destroyed the object, so after `destroy anchor` every `Marker`
 * value is falsy. Its field getter reads `x` off the object whether or not it
 * was destroyed, so a nil read of a `Marker` field can only come from the hook.
 */
export const CONFORMANCE_MARKER_TYPE_ID = mkTypeId(NativeType.Struct, MARKER_TYPE_NAME);

/** Type name of the profile's program-local container struct type. */
const RIG_TYPE_NAME = "Rig";

/**
 * TypeId of the conformance `Rig` struct type (field `anchor`, an `Anchor`):
 * the profile's program-local plain container struct type, registered under the
 * dynamic owner like `Mode`.
 */
export const CONFORMANCE_RIG_TYPE_ID = mkTypeId(NativeType.Struct, RIG_TYPE_NAME);

/** Type name of the profile's storage-backed struct type whose writable field routes through its field setter. */
const GAUGE_TYPE_NAME = "Gauge";

/**
 * TypeId of the conformance `Gauge` struct type (atom id 1028, fields `index`,
 * read-only, and `level`). It keeps `index` in the value's own storage, and its
 * field getter and setter route `level` to the world's level of the gauge the
 * value names, so a write to `level` changes world state and never the value's
 * storage.
 */
export const CONFORMANCE_GAUGE_TYPE_ID = mkTypeId(NativeType.Struct, GAUGE_TYPE_NAME);

/** Type name of the profile's struct type whose values reach themselves. */
const RING_TYPE_NAME = "Ring";

/**
 * TypeId of the conformance `Ring` struct type: a closed struct type (atom id
 * 1029, fields `x`, a number, and `next`, a `Ring`), whose values can hold
 * themselves.
 */
export const CONFORMANCE_RING_TYPE_ID = mkTypeId(NativeType.Struct, RING_TYPE_NAME);

/** Type name of the profile's program-local struct type declaring a starting value. */
const SPOT_TYPE_NAME = "Spot";

/**
 * TypeId of the conformance `Spot` struct type (fields `x` and `y`, accessor
 * tiles registered): the profile's program-local struct type declaring a
 * starting value, {@link CONFORMANCE_SPOT_ZERO}, which every `Spot` variable
 * holds a fresh copy of from program load. It is registered under the dynamic
 * owner like `Mode`.
 */
export const CONFORMANCE_SPOT_TYPE_ID = mkTypeId(NativeType.Struct, SPOT_TYPE_NAME);

/** Type name of the profile's program-local enum type whose values are its keys; its typeId derives from it. */
const MODE_TYPE_NAME = "Mode";

/**
 * TypeId of the conformance `Mode` enum type: a program-local enum type
 * (symbols `idle`, `seek`, `flee`, each valued by its own key), registered
 * under the dynamic owner so its symbols embed in each program's type table
 * instead of referencing a type atom.
 */
export const CONFORMANCE_MODE_TYPE_ID = mkTypeId(NativeType.Enum, MODE_TYPE_NAME);

/** Type name of the profile's struct type holding a host object in a read-only field. */
const MOUNT_TYPE_NAME = "Mount";

/**
 * TypeId of the conformance `Mount` struct type (atom id 1030, fields `anchor`,
 * an `Anchor`, and `stores`, a number, both read-only). Its field getter reads
 * `anchor` as a fresh `Anchor` value over the world's one anchor host object,
 * and `stores` as the number of times the world has seen the type's field
 * setter called. The setter counts the call and rejects every store.
 */
export const CONFORMANCE_MOUNT_TYPE_ID = mkTypeId(NativeType.Struct, MOUNT_TYPE_NAME);

/** Type name of the profile's struct type with a field setter and no field getter. */
const TRAY_TYPE_NAME = "Tray";

/**
 * TypeId of the conformance `Tray` struct type (atom id 1031, field `x`, a
 * number). It registers a field setter and no field getter: a number written to
 * `x` goes through the setter into the value's own storage, and a read takes it
 * from there.
 */
export const CONFORMANCE_TRAY_TYPE_ID = mkTypeId(NativeType.Struct, TRAY_TYPE_NAME);

/** Type name of the profile's number-valued enum type. */
const GRADE_TYPE_NAME = "Grade";

/**
 * TypeId of the conformance `Grade` enum type: a number-valued enum type
 * (symbols {@link CONFORMANCE_GRADE_SYMBOLS}), registered under the dynamic
 * owner like `Mode`.
 */
export const CONFORMANCE_GRADE_TYPE_ID = mkTypeId(NativeType.Enum, GRADE_TYPE_NAME);

/** Type name of the profile's string-valued enum type whose values are not its keys. */
const TONE_TYPE_NAME = "Tone";

/**
 * TypeId of the conformance `Tone` enum type: a string-valued enum type whose
 * values are not its keys (symbols {@link CONFORMANCE_TONE_SYMBOLS}),
 * registered under the dynamic owner like `Mode`.
 */
export const CONFORMANCE_TONE_TYPE_ID = mkTypeId(NativeType.Enum, TONE_TYPE_NAME);

/** TypeId of the list-of-numbers type `empty list` is declared to read, instantiated from core's `List` constructor. */
const NUMBER_LIST_TYPE_ID = mkTypeId(NativeType.List, mkConstructedTypeName("List", List.from([CoreTypeIds.Number])));

/**
 * Symbol keys of the `Mode` enum, in ordinal order. Enum constants serialize
 * as ordinals into this list, so it is append-only: never reorder or remove a
 * key. Every symbol's value is its own key, so the enum is string-valued.
 */
export const CONFORMANCE_MODE_SYMBOL_KEYS = ["idle", "seek", "flee"] as const;

/**
 * Symbols of the `Grade` enum, in ordinal order; append-only. Every value is
 * exactly representable at f32, and none is its symbol's ordinal.
 */
export const CONFORMANCE_GRADE_SYMBOLS = [
  { key: "low", value: 12 },
  { key: "high", value: -2.5 },
] as const;

/** Symbols of the `Tone` enum, in ordinal order; append-only. No value is its symbol's key. */
export const CONFORMANCE_TONE_SYMBOLS = [
  { key: "calm", value: "soft blue" },
  { key: "alarm", value: "bright red" },
] as const;

/** Symbol key carried by the `Mode` literal tile the profile registers. */
export const CONFORMANCE_MODE_LITERAL_KEY = "seek";

/**
 * Field values of the `waypoint` Point literal tile the profile registers.
 * Both are exactly representable at f32, and distinct from every reading the
 * profile's sensors produce.
 */
export const CONFORMANCE_POINT_CONSTANT = { x: 3.5, y: -4.25 } as const;

/** Value label (and tile-id basis) of the `waypoint` Point literal tile. */
export const CONFORMANCE_POINT_LITERAL_LABEL = "waypoint";

/** Value label (and tile-id basis) of the `bare rig` Rig literal tile, whose `anchor` field holds nil. */
export const CONFORMANCE_RIG_LITERAL_LABEL = "bare rig";

/** Value label (and tile-id basis) of the `gauge one` Gauge literal tile, naming the gauge of index 1. */
export const CONFORMANCE_GAUGE_LITERAL_LABEL = "gauge one";

/**
 * Field values of the `Spot` type's starting value, which every `Spot`
 * variable holds a fresh copy of until a rule writes it. Both are exactly
 * representable at f32.
 */
export const CONFORMANCE_SPOT_ZERO = { x: 0, y: -2.5 } as const;

/**
 * Value label (and tile-id basis) of the `home` Spot literal tile, holding
 * the same field values as the type's starting value.
 */
export const CONFORMANCE_SPOT_LITERAL_LABEL = "home";

/** Index the `gauge one` literal names; exactly representable at f32. */
export const CONFORMANCE_GAUGE_ONE_INDEX = 1;

/** Level every gauge of a world holds until a write sets it; exactly representable at f32. */
export const CONFORMANCE_GAUGE_START_LEVEL = 0;

/**
 * Stable type-atom ids of the conformance profile's nominal types, dense from
 * core's `TARGET_TYPE_ATOM_BASE`. Serialized programs record these verbatim:
 * append new records at the next free id and never renumber or reuse one.
 */
export const ConformanceTypeAtomIds = {
  Point: TARGET_TYPE_ATOM_BASE,
  Anchor: TARGET_TYPE_ATOM_BASE + 1,
  Target: TARGET_TYPE_ATOM_BASE + 2,
  Marker: TARGET_TYPE_ATOM_BASE + 3,
  Gauge: TARGET_TYPE_ATOM_BASE + 4,
  Ring: TARGET_TYPE_ATOM_BASE + 5,
  Mount: TARGET_TYPE_ATOM_BASE + 6,
  Tray: TARGET_TYPE_ATOM_BASE + 7,
} as const;

/** Field ids (also storage slots) of the `Point` struct. Wire-stable; never renumber. */
export const ConformancePointField = {
  X: 0,
  Y: 1,
} as const;

/** Field ids of the `Anchor` native struct type. Wire-stable; never renumber. */
export const ConformanceAnchorField = {
  X: 0,
  Y: 1,
  At: 2,
} as const;

/** Field ids of the `Target` native struct type. Wire-stable; never renumber. */
export const ConformanceTargetField = {
  Value: 0,
} as const;

/** Field ids of the `Marker` native struct type. Wire-stable; never renumber. */
export const ConformanceMarkerField = {
  X: 0,
} as const;

/** Field ids (also storage slots) of the program-local `Rig` struct. Wire-stable; never renumber. */
export const ConformanceRigField = {
  Anchor: 0,
} as const;

/** Field ids (also storage slots) of the program-local `Spot` struct. Wire-stable; never renumber. */
export const ConformanceSpotField = {
  X: 0,
  Y: 1,
} as const;

/** Field ids (also storage slots) of the `Gauge` struct. Wire-stable; never renumber. */
export const ConformanceGaugeField = {
  Index: 0,
  Level: 1,
} as const;

/** Field ids (also storage slots) of the `Ring` struct. Wire-stable; never renumber. */
export const ConformanceRingField = {
  X: 0,
  Next: 1,
} as const;

/** Field ids of the `Mount` struct type. Wire-stable; never renumber. */
export const ConformanceMountField = {
  Anchor: 0,
  Stores: 1,
} as const;

/** Field ids (also storage slots) of the `Tray` struct. Wire-stable; never renumber. */
export const ConformanceTrayField = {
  X: 0,
} as const;

/** Names of the two added fields of every `ring` reading, in their order; both hold its second `Ring` value. */
export const ConformanceRingAddedName = {
  Held: "held",
  Again: "again",
} as const;

/**
 * `x` fields of the two `Ring` values of every `ring` reading: `outer` of the
 * value read, `held` of the one in its added fields. Both are exactly
 * representable at f32.
 */
export const CONFORMANCE_RING_READING = { outer: 1.5, held: 2.25 } as const;

/**
 * Numbers of the `replace next` sensor: `x` is the `x` field of the `Ring` it
 * puts into its argument's `next`, `result` the number it reads. Both are
 * exactly representable at f32.
 */
export const CONFORMANCE_REPLACE_NEXT = { x: 9.5, result: 4.75 } as const;

/**
 * Field values of every settled `defer point` reading. Both are exactly
 * representable at f32, so the reading's fields render identically-valued bit
 * patterns at either precision.
 */
export const CONFORMANCE_POINT_READING = { x: 1.5, y: 2.25 } as const;

/**
 * Starting field values of the world's one `Anchor` host object. Both are
 * exactly representable at f32.
 */
export const CONFORMANCE_ANCHOR_READING = { x: 1.5, y: 2.25 } as const;

/**
 * `value` fields of the world's two `Target` host objects: `first` is the
 * object the first resolution returns, `second` the object every later
 * resolution returns. Both are exactly representable at f32.
 */
export const CONFORMANCE_TARGET_READING = { first: 1.5, second: 8.5 } as const;

/**
 * The numbers a conformance run's random stream yields, in order, starting
 * over from the first once the last has been drawn. Every draw lies in
 * `[0, 1)`. All but the last are exactly representable at f32, so they read
 * as the same number at either precision; the last, `1 - 2^-26`, rounds to 1
 * at f32, where the random sensor reads it as the largest f32 number below 1.
 */
export const CONFORMANCE_RANDOM_DRAWS = [0.25, 0.875, 0, 0.5, 0.0625, 1 - 2 ** -26] as const;

/**
 * Names of the two `Point` outputs `point outputs` declares: `open`, declared
 * `writableResult`, and `sealed`, not. Each name, with the `Point` type,
 * forms the output's identity.
 */
export const ConformancePointOutputName = {
  Open: "open",
  Sealed: "sealed",
} as const;

/**
 * Field values of the fresh `Point` structs `point outputs` writes to its
 * outputs on every run. Every value is exactly representable at f32, and
 * distinct from every other reading the profile produces.
 */
export const CONFORMANCE_POINT_OUTPUTS_READING = {
  open: { x: 5.5, y: -1.5 },
  sealed: { x: 6.25, y: 0.75 },
} as const;

/**
 * The random stream every random read of a conformance run draws from: the
 * {@link CONFORMANCE_RANDOM_DRAWS} in order, cycling. A fresh instance starts
 * at the first draw, so give each run its own.
 */
export class ConformanceRandomStream implements IRngServices {
  private nextIndex = 0;

  /** Returns the next declared draw and advances the stream, wrapping after the last. */
  next(): number {
    const draw = CONFORMANCE_RANDOM_DRAWS[this.nextIndex];
    this.nextIndex = (this.nextIndex + 1) % CONFORMANCE_RANDOM_DRAWS.length;
    return draw;
  }
}

/** The mutable host object behind every `Anchor` value of one world. */
export interface ConformanceAnchorObject {
  x: number;
  y: number;
  /** True once the world has destroyed the object; a destroyed anchor designates nothing. */
  destroyed: boolean;
}

/** One host object a `Target` resolution returns. */
export interface ConformanceTargetObject {
  readonly value: number;
}

/**
 * Lazy `native` handle of an unassigned `Target` value: resolves to the host
 * object the value currently designates. `snapshotNative` materializes it to
 * a concrete {@link ConformanceTargetObject} at assignment.
 */
export type ConformanceTargetResolver = (ctx: ExecutionContext) => ConformanceTargetObject | undefined;

/** Parameter tile ids the conformance host actions address their named arguments by. */
export const ConformanceParameterId = {
  /** Number of whole ticks a deferred call settles after. */
  Ticks: "conformance.ticks",
  /** Whole-tick interval between two deliveries of a value-bearing sensor. */
  Period: "conformance.period",
  /** One value of any kind filling `emit all`'s repeated value slot. */
  Value: "conformance.value",
} as const;

/**
 * Action keys of the conformance host profile. The key is the authoring
 * identity: registry key, host-function name, and tile-id basis.
 */
export const ConformanceActionKeys = {
  Echo: "sensor.conformance.echo",
  Emit: "actuator.conformance.emit",
  DeferEcho: "actuator.conformance.defer-echo",
  DeferFail: "actuator.conformance.defer-fail",
  Fault: "actuator.conformance.fault",
  Signal: "sensor.conformance.signal",
  Counter: "sensor.conformance.counter",
  DeferCancel: "actuator.conformance.defer-cancel",
  DeferRead: "sensor.conformance.defer-read",
  EmitText: "actuator.conformance.emit-text",
  EmitFlag: "actuator.conformance.emit-flag",
  DeferPoint: "sensor.conformance.defer-point",
  DeferAnchor: "sensor.conformance.defer-anchor",
  DeferTarget: "sensor.conformance.defer-target",
  EmitAll: "actuator.conformance.emit-all",
  DestroyAnchor: "actuator.conformance.destroy-anchor",
  NotANumber: "sensor.conformance.not-a-number",
  PointOutputs: "sensor.conformance.point-outputs",
  Marker: "sensor.conformance.marker",
  AnyZero: "sensor.conformance.any-zero",
  AnyNotANumber: "sensor.conformance.any-not-a-number",
  AnyFalse: "sensor.conformance.any-false",
  AnyEmptyText: "sensor.conformance.any-empty-text",
  EmptyList: "sensor.conformance.empty-list",
  EmitWhen: "actuator.conformance.emit-when",
  DeferInvert: "shaper.conformance.defer-invert",
  DeferDouble: "shaper.conformance.defer-double",
  ReadWhen: "sensor.conformance.read-when",
  HookClock: "sensor.conformance.hook-clock",
  SlowTile: "actuator.conformance.slow-tile",
  AsyncFault: "actuator.conformance.async-fault",
  TallyTile: "actuator.conformance.tally-tile",
  ReceiverTile: "actuator.conformance.receiver-tile",
  Ring: "sensor.conformance.ring",
  ReplaceNext: "sensor.conformance.replace-next",
  StoreBackHooked: "actuator.conformance.store-back-hooked",
  StoreBackUnhooked: "actuator.conformance.store-back-unhooked",
  StoreBackReadOnly: "actuator.conformance.store-back-read-only",
  StoreBackRejected: "actuator.conformance.store-back-rejected",
  StoreBackReadOnlyRejected: "actuator.conformance.store-back-read-only-rejected",
  StoreBackNumberName: "actuator.conformance.store-back-number-name",
  EnumValues: "actuator.conformance.enum-values",
} as const;

/**
 * Stable ids of the conformance host actions, allocated from the target
 * partitions core reserves (`TARGET_ACTION_ID_BASE` / `TARGET_FUNC_ID_BASE`).
 * Serialized programs record these verbatim: append new records at the next
 * free offset and never renumber or reuse one.
 */
export const ConformanceHostActions = {
  Echo: { key: ConformanceActionKeys.Echo, actionId: TARGET_ACTION_ID_BASE, fnId: TARGET_FUNC_ID_BASE },
  Emit: { key: ConformanceActionKeys.Emit, actionId: TARGET_ACTION_ID_BASE + 1, fnId: TARGET_FUNC_ID_BASE + 1 },
  DeferEcho: {
    key: ConformanceActionKeys.DeferEcho,
    actionId: TARGET_ACTION_ID_BASE + 2,
    fnId: TARGET_FUNC_ID_BASE + 2,
  },
  DeferFail: {
    key: ConformanceActionKeys.DeferFail,
    actionId: TARGET_ACTION_ID_BASE + 3,
    fnId: TARGET_FUNC_ID_BASE + 3,
  },
  Fault: { key: ConformanceActionKeys.Fault, actionId: TARGET_ACTION_ID_BASE + 4, fnId: TARGET_FUNC_ID_BASE + 4 },
  Signal: { key: ConformanceActionKeys.Signal, actionId: TARGET_ACTION_ID_BASE + 5, fnId: TARGET_FUNC_ID_BASE + 5 },
  Counter: {
    key: ConformanceActionKeys.Counter,
    actionId: TARGET_ACTION_ID_BASE + 6,
    fnId: TARGET_FUNC_ID_BASE + 6,
  },
  DeferCancel: {
    key: ConformanceActionKeys.DeferCancel,
    actionId: TARGET_ACTION_ID_BASE + 7,
    fnId: TARGET_FUNC_ID_BASE + 7,
  },
  DeferRead: {
    key: ConformanceActionKeys.DeferRead,
    actionId: TARGET_ACTION_ID_BASE + 8,
    fnId: TARGET_FUNC_ID_BASE + 8,
  },
  EmitText: {
    key: ConformanceActionKeys.EmitText,
    actionId: TARGET_ACTION_ID_BASE + 9,
    fnId: TARGET_FUNC_ID_BASE + 10,
  },
  EmitFlag: {
    key: ConformanceActionKeys.EmitFlag,
    actionId: TARGET_ACTION_ID_BASE + 10,
    fnId: TARGET_FUNC_ID_BASE + 11,
  },
  DeferPoint: {
    key: ConformanceActionKeys.DeferPoint,
    actionId: TARGET_ACTION_ID_BASE + 11,
    fnId: TARGET_FUNC_ID_BASE + 12,
  },
  DeferAnchor: {
    key: ConformanceActionKeys.DeferAnchor,
    actionId: TARGET_ACTION_ID_BASE + 12,
    fnId: TARGET_FUNC_ID_BASE + 13,
  },
  DeferTarget: {
    key: ConformanceActionKeys.DeferTarget,
    actionId: TARGET_ACTION_ID_BASE + 13,
    fnId: TARGET_FUNC_ID_BASE + 14,
  },
  EmitAll: {
    key: ConformanceActionKeys.EmitAll,
    actionId: TARGET_ACTION_ID_BASE + 14,
    fnId: TARGET_FUNC_ID_BASE + 15,
  },
  DestroyAnchor: {
    key: ConformanceActionKeys.DestroyAnchor,
    actionId: TARGET_ACTION_ID_BASE + 15,
    fnId: TARGET_FUNC_ID_BASE + 16,
  },
  NotANumber: {
    key: ConformanceActionKeys.NotANumber,
    actionId: TARGET_ACTION_ID_BASE + 16,
    fnId: TARGET_FUNC_ID_BASE + 18,
  },
  PointOutputs: {
    key: ConformanceActionKeys.PointOutputs,
    actionId: TARGET_ACTION_ID_BASE + 17,
    fnId: TARGET_FUNC_ID_BASE + 19,
  },
  Marker: {
    key: ConformanceActionKeys.Marker,
    actionId: TARGET_ACTION_ID_BASE + 18,
    fnId: TARGET_FUNC_ID_BASE + 21,
  },
  AnyZero: {
    key: ConformanceActionKeys.AnyZero,
    actionId: TARGET_ACTION_ID_BASE + 19,
    fnId: TARGET_FUNC_ID_BASE + 22,
  },
  AnyNotANumber: {
    key: ConformanceActionKeys.AnyNotANumber,
    actionId: TARGET_ACTION_ID_BASE + 20,
    fnId: TARGET_FUNC_ID_BASE + 23,
  },
  AnyFalse: {
    key: ConformanceActionKeys.AnyFalse,
    actionId: TARGET_ACTION_ID_BASE + 21,
    fnId: TARGET_FUNC_ID_BASE + 24,
  },
  AnyEmptyText: {
    key: ConformanceActionKeys.AnyEmptyText,
    actionId: TARGET_ACTION_ID_BASE + 22,
    fnId: TARGET_FUNC_ID_BASE + 25,
  },
  EmptyList: {
    key: ConformanceActionKeys.EmptyList,
    actionId: TARGET_ACTION_ID_BASE + 23,
    fnId: TARGET_FUNC_ID_BASE + 26,
  },
  EmitWhen: {
    key: ConformanceActionKeys.EmitWhen,
    actionId: TARGET_ACTION_ID_BASE + 24,
    fnId: TARGET_FUNC_ID_BASE + 27,
  },
  DeferInvert: {
    key: ConformanceActionKeys.DeferInvert,
    actionId: TARGET_ACTION_ID_BASE + 25,
    fnId: TARGET_FUNC_ID_BASE + 28,
  },
  DeferDouble: {
    key: ConformanceActionKeys.DeferDouble,
    actionId: TARGET_ACTION_ID_BASE + 26,
    fnId: TARGET_FUNC_ID_BASE + 29,
  },
  ReadWhen: {
    key: ConformanceActionKeys.ReadWhen,
    actionId: TARGET_ACTION_ID_BASE + 27,
    fnId: TARGET_FUNC_ID_BASE + 30,
  },
  HookClock: {
    key: ConformanceActionKeys.HookClock,
    actionId: TARGET_ACTION_ID_BASE + 28,
    fnId: TARGET_FUNC_ID_BASE + 31,
  },
  AsyncFault: {
    key: ConformanceActionKeys.AsyncFault,
    actionId: TARGET_ACTION_ID_BASE + 29,
    fnId: TARGET_FUNC_ID_BASE + 33,
  },
  Ring: {
    key: ConformanceActionKeys.Ring,
    actionId: TARGET_ACTION_ID_BASE + 30,
    fnId: TARGET_FUNC_ID_BASE + 35,
  },
} as const;

/**
 * Operators the conformance host profile registers, each with the operator id
 * its tile is built from and the stable funcId of its one overload. The funcIds
 * continue the target partition offsets {@link ConformanceHostActions} uses, and
 * serialized programs record them verbatim: append new records at the next free
 * offset and never renumber or reuse one.
 */
export const ConformanceOperators = {
  DeferAdd: { opId: "conformance.defer-add", fnId: TARGET_FUNC_ID_BASE + 9 },
  PointAdd: { opId: "conformance.point-add", fnId: TARGET_FUNC_ID_BASE + 17 },
  DeferFault: { opId: "conformance.defer-fault", fnId: TARGET_FUNC_ID_BASE + 32 },
} as const;

/**
 * Overloads the conformance host profile adds to core operators, each with the
 * id of the core operator it extends and the stable funcId of its host
 * function. The funcIds continue the target partition offsets
 * {@link ConformanceHostActions} and {@link ConformanceOperators} use, and
 * serialized programs record them verbatim: append new records at the next
 * free offset and never renumber or reuse one.
 */
export const ConformanceOperatorOverloads = {
  PointEqual: { opId: CoreOpId.EqualTo, fnId: TARGET_FUNC_ID_BASE + 20 },
} as const;

/**
 * Host functions the conformance host profile registers that back no action
 * or operator, each with its registered name and stable funcId. The funcIds
 * continue the target partition offsets {@link ConformanceHostActions},
 * {@link ConformanceOperators} and {@link ConformanceOperatorOverloads} use,
 * and serialized programs record them verbatim: append new records at the next
 * free offset and never renumber or reuse one.
 */
export const ConformanceHostFunctions = {
  Tally: { name: "conformance.tally", fnId: TARGET_FUNC_ID_BASE + 34 },
} as const;

const AnonValue = param(CoreParameterId.AnonymousNumber, { name: "value", anonymous: true });
const AnonText = param(CoreParameterId.AnonymousString, { name: "value", anonymous: true });
const AnonFlag = param(CoreParameterId.AnonymousBoolean, { name: "value", anonymous: true });
const AnonAny = param(ConformanceParameterId.Value, { name: "value", anonymous: true });
const Ticks = param(ConformanceParameterId.Ticks, { name: "ticks", default: mkNumberValue(1) });
const Period = param(ConformanceParameterId.Period, { name: "period", default: mkNumberValue(1) });

const echoCallDef = mkCallDef(bag(AnonValue));
const emitCallDef = mkCallDef(bag(AnonValue));
const deferEchoCallDef = mkCallDef(bag(AnonValue, Ticks));
const deferFailCallDef = mkCallDef(bag(Ticks));
const faultCallDef = mkCallDef(bag());
const signalCallDef = mkCallDef(bag(Period));
const counterCallDef = mkCallDef(bag());
const deferCancelCallDef = mkCallDef(bag(Ticks));
const deferReadCallDef = mkCallDef(bag(AnonValue, Ticks));
const emitTextCallDef = mkCallDef(bag(AnonText));
const emitFlagCallDef = mkCallDef(bag(AnonFlag));
const deferPointCallDef = mkCallDef(bag());
const deferAnchorCallDef = mkCallDef(bag());
const deferTargetCallDef = mkCallDef(bag());
const emitAllCallDef = mkCallDef(bag(repeated(AnonAny, { min: 0 })));
const destroyAnchorCallDef = mkCallDef(bag());
const notANumberCallDef = mkCallDef(bag());
const pointOutputsCallDef = mkCallDef(bag());
const markerCallDef = mkCallDef(bag());
const anyZeroCallDef = mkCallDef(bag());
const anyNotANumberCallDef = mkCallDef(bag());
const anyFalseCallDef = mkCallDef(bag());
const anyEmptyTextCallDef = mkCallDef(bag());
const emptyListCallDef = mkCallDef(bag());
const emitWhenCallDef = mkCallDef(bag());
const deferInvertCallDef = mkShaperCallDef(bag());
const deferDoubleCallDef = mkShaperCallDef(bag());
const readWhenCallDef = mkCallDef(bag());
const hookClockCallDef = mkCallDef(bag());
const slowTileCallDef = mkCallDef(bag());
const tallyTileCallDef = mkCallDef(bag());
const tallyCallDef = mkCallDef(bag());
const receiverTileCallDef = mkCallDef(bag());
const asyncFaultCallDef = mkCallDef(bag());
const ringCallDef = mkCallDef(bag());
const replaceNextCallDef = mkCallDef(bag(AnonAny));
const storeBackCallDef = mkCallDef(bag());
const enumValuesCallDef = mkCallDef(bag());

const kEchoValueSlotId = getSlotId(echoCallDef, AnonValue);
const kDeferEchoValueSlotId = getSlotId(deferEchoCallDef, AnonValue);
const kDeferEchoTicksSlotId = getSlotId(deferEchoCallDef, Ticks);
const kDeferFailTicksSlotId = getSlotId(deferFailCallDef, Ticks);
const kSignalPeriodSlotId = getSlotId(signalCallDef, Period);
const kDeferCancelTicksSlotId = getSlotId(deferCancelCallDef, Ticks);
const kDeferReadValueSlotId = getSlotId(deferReadCallDef, AnonValue);
const kDeferReadTicksSlotId = getSlotId(deferReadCallDef, Ticks);
const kEmitTextValueSlotId = getSlotId(emitTextCallDef, AnonText);
const kEmitFlagValueSlotId = getSlotId(emitFlagCallDef, AnonFlag);

/** Whole-tick count a deferred call waits, or a signal's period, when the argument carries none. */
const DEFAULT_WHOLE_TICKS = 1;

/** Whole ticks between a `defer invert` dispatch and its handle resolving. */
const DEFER_INVERT_TICKS = 2;

/** Whole ticks between a `defer double` dispatch and its handle resolving. */
const DEFER_DOUBLE_TICKS = 1;

/** Value `signal` delivers on a tick it is present: falsy, so only a presence gate fires on it. */
const SIGNAL_VALUE = mkNumberValue(0);

/** Error code `deferFail` rejects its handle with. */
const DEFER_FAIL_CODE = ErrorCode.HostError;

/** Count `counter` holds at a call site the activation hook has just reset; its first read returns one more. */
const COUNTER_START = 0;

/** Binding strength `defer plus` parses at. */
const DEFER_ADD_PRECEDENCE = 120;

/** Binding strength `point plus` parses at. */
const POINT_ADD_PRECEDENCE = 120;

/** Binding strength `defer fault` parses at. */
const DEFER_FAULT_PRECEDENCE = 120;

/** Arg-buffer slot of the signal a shaper reads. */
const kShaperSignalSlotId = 0;

/** Arg-buffer slot of the left operand of a binary operator overload. */
const kOperatorLhsSlotId = 0;

/** Arg-buffer slot of the right operand of a binary operator overload. */
const kOperatorRhsSlotId = 1;

/** One deferred settlement the world owes, held until its due tick. */
interface PendingSettlement {
  /** Tick ordinal at which the settlement is due. */
  readonly dueTick: number;
  /** Settles the handle the deferred call was dispatched on. */
  settle(): void;
}

/**
 * Deterministic world the conformance host actions run against: the pending
 * deferred settlements, the anchor host object, the call-counting target
 * resolution, the gauge levels, and the count of stores asked of a `Mount`. It
 * owns no clock and no random stream, so two runs of one program over one
 * schedule observe the same world.
 *
 * Attach an instance as the brain runtime's context data, and call
 * {@link ConformanceWorld.settleDue} with the ordinal of the think that is
 * about to run, before running it.
 */
export class ConformanceWorld {
  private pending: PendingSettlement[] = [];

  private readonly anchorObject: ConformanceAnchorObject = {
    x: CONFORMANCE_ANCHOR_READING.x,
    y: CONFORMANCE_ANCHOR_READING.y,
    destroyed: false,
  };

  private readonly firstTarget: ConformanceTargetObject = { value: CONFORMANCE_TARGET_READING.first };

  private readonly laterTarget: ConformanceTargetObject = { value: CONFORMANCE_TARGET_READING.second };

  private targetResolutions = 0;

  private readonly gaugeLevels = new Map<number, number>();

  private mountStoreCount = 0;

  /**
   * The world's one `Anchor` host object; every `defer anchor` reading and every
   * `anchor` of a `Mount` is backed by it.
   */
  anchor(): ConformanceAnchorObject {
    return this.anchorObject;
  }

  /**
   * Destroy the world's one anchor host object. Every `Anchor` value already
   * handed out keeps fronting it, and every field hook of the type then
   * designates nothing; every `Marker` value over it reads as gone to its
   * type's existence hook. Destroying an already destroyed anchor changes
   * nothing.
   */
  destroyAnchor(): void {
    this.anchorObject.destroyed = true;
  }

  /**
   * Resolve the current `Target` host object, counting the call: the first
   * resolution of the run returns the `first` object, every later one the
   * `second`.
   */
  resolveTarget(): ConformanceTargetObject {
    this.targetResolutions += 1;
    return this.targetResolutions === 1 ? this.firstTarget : this.laterTarget;
  }

  /**
   * The level of the gauge of index `index`: the last level written to it,
   * or {@link CONFORMANCE_GAUGE_START_LEVEL} before any write.
   */
  gaugeLevel(index: number): number {
    return this.gaugeLevels.get(index) ?? CONFORMANCE_GAUGE_START_LEVEL;
  }

  /** Set the level of the gauge of index `index`. */
  setGaugeLevel(index: number, level: number): void {
    this.gaugeLevels.set(index, level);
  }

  /** How many stores the field setter of the `Mount` type has been asked for in this run. */
  mountStores(): number {
    return this.mountStoreCount;
  }

  /** Count one call of the `Mount` type's field setter. */
  countMountStore(): void {
    this.mountStoreCount += 1;
  }

  /**
   * Settle every deferred call due at or before `tick`, oldest dispatch first.
   * Call it immediately before the think of ordinal `tick`, so a fiber parked
   * on a settled handle resumes within that think.
   *
   * @param tick - 1-based ordinal of the think about to run.
   */
  settleDue(tick: number): void {
    const due = this.pending.filter((entry) => entry.dueTick <= tick);
    this.pending = this.pending.filter((entry) => entry.dueTick > tick);
    for (const entry of due) {
      entry.settle();
    }
  }

  /**
   * Record a settlement due `ticks` thinks after the think of ordinal
   * `dispatchTick`.
   *
   * @param dispatchTick - Ordinal of the think the deferred call was dispatched on.
   * @param ticks - Whole ticks between the dispatch and the settlement.
   * @param settle - Settles the dispatched call's handle.
   */
  defer(dispatchTick: number, ticks: number, settle: () => void): void {
    this.pending.push({ dueTick: dispatchTick + ticks, settle });
  }
}

/** Whole-tick count carried by the argument at `slotId`, or the default when it carries none. */
function wholeTicksArg(args: ReadonlyList<Value>, slotId: number): number {
  const value = args.get(slotId);
  if (value === undefined || !isNumberValue(value)) {
    return DEFAULT_WHOLE_TICKS;
  }
  return value.v;
}

/** The world attached to `ctx`, or `undefined` when the runtime carries none. */
function worldOf(ctx: ExecutionContext): ConformanceWorld | undefined {
  return ctx.data instanceof ConformanceWorld ? ctx.data : undefined;
}

function execEcho(_ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  return args.get(kEchoValueSlotId);
}

function execEmit(): Value {
  return VOID_VALUE;
}

function execDeferEcho(ctx: ExecutionContext, args: ReadonlyList<Value>, handle: AsyncHandle): void {
  const value = args.get(kDeferEchoValueSlotId);
  const world = worldOf(ctx);
  if (!world) {
    handle.resolve(value);
    return;
  }
  world.defer(ctx.currentTick, wholeTicksArg(args, kDeferEchoTicksSlotId), () => {
    handle.resolve(value);
  });
}

function execDeferFail(ctx: ExecutionContext, args: ReadonlyList<Value>, handle: AsyncHandle): void {
  const world = worldOf(ctx);
  if (!world) {
    handle.reject(DEFER_FAIL_CODE);
    return;
  }
  world.defer(ctx.currentTick, wholeTicksArg(args, kDeferFailTicksSlotId), () => {
    handle.reject(DEFER_FAIL_CODE);
  });
}

function execFault(): Value {
  throw new Error("conformance fault");
}

function execSignal(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  const period = wholeTicksArg(args, kSignalPeriodSlotId);
  return ctx.currentTick % period === 0 ? SIGNAL_VALUE : NIL_VALUE;
}

function counterPageEntered(ctx: ExecutionContext): void {
  setCallSiteState(ctx, COUNTER_START);
}

function execCounter(ctx: ExecutionContext): Value {
  const stored = getCallSiteState<number>(ctx);
  const next = (stored === undefined ? COUNTER_START : stored) + 1;
  setCallSiteState(ctx, next);
  return mkNumberValue(next);
}

function execDeferCancel(ctx: ExecutionContext, args: ReadonlyList<Value>, handle: AsyncHandle): void {
  const world = worldOf(ctx);
  if (!world) {
    handle.cancel();
    return;
  }
  world.defer(ctx.currentTick, wholeTicksArg(args, kDeferCancelTicksSlotId), () => {
    handle.cancel();
  });
}

function execDeferRead(ctx: ExecutionContext, args: ReadonlyList<Value>, handle: AsyncHandle): void {
  const value = args.get(kDeferReadValueSlotId);
  const world = worldOf(ctx);
  if (!world) {
    handle.resolve(value);
    return;
  }
  world.defer(ctx.currentTick, wholeTicksArg(args, kDeferReadTicksSlotId), () => {
    handle.resolve(value);
  });
}

/** A fresh `Spot` struct value holding the type's starting field values. */
function mkSpotZero(): Value {
  return mkClosedStructValue(
    CONFORMANCE_SPOT_TYPE_ID,
    List.from<Value>([mkNumberValue(CONFORMANCE_SPOT_ZERO.x), mkNumberValue(CONFORMANCE_SPOT_ZERO.y)])
  );
}

/**
 * Builds one closed `Point` struct value carrying `x` and `y`, in the
 * environment `ctx` executes in. Throws when that environment has not
 * registered the `Point` type.
 */
function mkPointValue(ctx: ExecutionContext, x: number, y: number): Value {
  const typeDef = ctx.services.runtime.types.get(CONFORMANCE_POINT_TYPE_ID) as StructTypeDef | undefined;
  if (!typeDef) {
    throw new Error("conformance Point type is not registered");
  }
  return mkClosedStructValueByName(
    typeDef,
    new Dict([
      ["x", mkNumberValue(x)],
      ["y", mkNumberValue(y)],
    ])
  );
}

/**
 * Builds one `Point` struct reading in the environment `ctx` executes in.
 * Throws when that environment has not registered the `Point` type.
 */
function mkPointReading(ctx: ExecutionContext): Value {
  return mkPointValue(ctx, CONFORMANCE_POINT_READING.x, CONFORMANCE_POINT_READING.y);
}

function execDeferPoint(ctx: ExecutionContext, _args: ReadonlyList<Value>, handle: AsyncHandle): void {
  const world = worldOf(ctx);
  if (!world) {
    handle.resolve(mkPointReading(ctx));
    return;
  }
  world.defer(ctx.currentTick, DEFAULT_WHOLE_TICKS, () => {
    handle.resolve(mkPointReading(ctx));
  });
}

/**
 * The host object an `Anchor` value designates: the object behind `source`,
 * or nothing when the value carries none or the world destroyed the object.
 */
function resolveAnchorObject(source: StructValue): ConformanceAnchorObject | undefined {
  const anchor = source.native as ConformanceAnchorObject | undefined;
  if (!anchor || anchor.destroyed) {
    return undefined;
  }
  return anchor;
}

/**
 * Field getter of the `Anchor` type: reads the field off the host object
 * `source` designates, `at` as a fresh `Point` snapshot of the object's `x`
 * and `y`. A value designating no host object, and a field id the type does
 * not declare, both read as absent.
 */
function anchorFieldGetter(source: StructValue, fieldId: number, ctx: ExecutionContext): Value | undefined {
  const anchor = resolveAnchorObject(source);
  if (!anchor) {
    return undefined;
  }
  if (fieldId === ConformanceAnchorField.X) {
    return mkNumberValue(anchor.x);
  }
  if (fieldId === ConformanceAnchorField.Y) {
    return mkNumberValue(anchor.y);
  }
  if (fieldId === ConformanceAnchorField.At) {
    return mkPointValue(ctx, anchor.x, anchor.y);
  }
  return undefined;
}

/**
 * Field setter of the `Anchor` type: writes the field of the host object
 * `source` designates, `at` by taking both fields of a `Point`. Rejects a
 * value designating no host object, a value of the wrong kind for the field,
 * and a field id the type does not declare.
 */
function anchorFieldSetter(source: StructValue, fieldId: number, value: Value, _ctx: ExecutionContext): boolean {
  const anchor = resolveAnchorObject(source);
  if (!anchor) {
    return false;
  }
  if (fieldId === ConformanceAnchorField.At) {
    const x = pointFieldNumber(value, ConformancePointField.X);
    const y = pointFieldNumber(value, ConformancePointField.Y);
    if (x === undefined || y === undefined) {
      return false;
    }
    anchor.x = x;
    anchor.y = y;
    return true;
  }
  if (!isNumberValue(value)) {
    return false;
  }
  if (fieldId === ConformanceAnchorField.X) {
    anchor.x = value.v;
    return true;
  }
  if (fieldId === ConformanceAnchorField.Y) {
    anchor.y = value.v;
    return true;
  }
  return false;
}

/** The index a `Gauge` value names, or undefined when its `index` field holds no number. */
function gaugeIndexOf(source: StructValue): number | undefined {
  const index = source.v?.at(ConformanceGaugeField.Index);
  return index !== undefined && isNumberValue(index) ? index.v : undefined;
}

/**
 * Field getter of the `Gauge` type: `index` reads the value's own storage,
 * and `level` reads the world's level of the gauge the value names. A value
 * naming no gauge, a run with no world, and a field id the type does not
 * declare all read as absent.
 */
function gaugeFieldGetter(source: StructValue, fieldId: number, ctx: ExecutionContext): Value | undefined {
  if (fieldId === ConformanceGaugeField.Index) {
    return source.v?.at(ConformanceGaugeField.Index);
  }
  const index = gaugeIndexOf(source);
  const world = worldOf(ctx);
  if (fieldId !== ConformanceGaugeField.Level || index === undefined || !world) {
    return undefined;
  }
  return mkNumberValue(world.gaugeLevel(index));
}

/**
 * Field setter of the `Gauge` type: a number written to `level` sets the
 * world's level of the gauge the value names, leaving the value's own storage
 * untouched. Rejects every other field, a non-number value, a value naming no
 * gauge, and a run with no world.
 */
function gaugeFieldSetter(source: StructValue, fieldId: number, value: Value, ctx: ExecutionContext): boolean {
  const index = gaugeIndexOf(source);
  const world = worldOf(ctx);
  if (fieldId !== ConformanceGaugeField.Level || index === undefined || !world || !isNumberValue(value)) {
    return false;
  }
  world.setGaugeLevel(index, value.v);
  return true;
}

/**
 * Field getter of the `Mount` type: `anchor` reads a fresh `Anchor` value over
 * the world's anchor host object, and `stores` the world's count of calls of
 * the type's field setter. A run with no world, and a field id the type does
 * not declare, read as absent.
 */
function mountFieldGetter(_source: StructValue, fieldId: number, ctx: ExecutionContext): Value | undefined {
  const world = worldOf(ctx);
  if (!world) {
    return undefined;
  }
  if (fieldId === ConformanceMountField.Anchor) {
    return mkNativeStructValue(CONFORMANCE_ANCHOR_TYPE_ID, world.anchor());
  }
  return fieldId === ConformanceMountField.Stores ? mkNumberValue(world.mountStores()) : undefined;
}

/** Field setter of the `Mount` type: counts the call in the world and rejects the store. */
function mountFieldSetter(_source: StructValue, _fieldId: number, _value: Value, ctx: ExecutionContext): boolean {
  worldOf(ctx)?.countMountStore();
  return false;
}

/**
 * Field setter of the `Tray` type: writes a number given for `x` into the
 * value's own storage. Rejects every other field and a value that is no number.
 */
function trayFieldSetter(source: StructValue, fieldId: number, value: Value, _ctx: ExecutionContext): boolean {
  if (fieldId !== ConformanceTrayField.X || !isNumberValue(value)) {
    return false;
  }
  source.v?.set(fieldId, value);
  return true;
}

/**
 * The host object a `Target` value designates: a resolver native is called,
 * a direct object reference passes through.
 */
function resolveTargetObject(source: StructValue, ctx: ExecutionContext): ConformanceTargetObject | undefined {
  const raw = source.native;
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (TypeUtils.isFunction(raw)) {
    return (raw as ConformanceTargetResolver)(ctx);
  }
  return raw as ConformanceTargetObject;
}

/**
 * Snapshot hook of the `Target` type, run when a deep copy (assignment)
 * materializes the `native` handle: a resolver native is resolved once and
 * the concrete host object stored, a direct object reference passes through.
 */
function targetSnapshotNative(source: StructValue, ctx: ExecutionContext): unknown {
  const raw = source.native;
  if (raw === undefined || raw === null) {
    return raw;
  }
  if (TypeUtils.isFunction(raw)) {
    const resolved = (raw as ConformanceTargetResolver)(ctx);
    return resolved ?? undefined;
  }
  return raw;
}

/**
 * Field getter of the `Target` type: reads the field off the host object the
 * value designates, resolving a resolver native on every read. A value that
 * designates no object, and a field id the type does not declare, both read
 * as absent.
 */
function targetFieldGetter(source: StructValue, fieldId: number, ctx: ExecutionContext): Value | undefined {
  const target = resolveTargetObject(source, ctx);
  if (!target) {
    return undefined;
  }
  if (fieldId === ConformanceTargetField.Value) {
    return mkNumberValue(target.value);
  }
  return undefined;
}

/**
 * Field getter of the `Marker` type: reads the field off the anchor host
 * object behind `source` whether or not the world destroyed it, so only the
 * type's existence hook reports the destruction. A value carrying no host
 * object, and a field id the type does not declare, both read as absent.
 */
function markerFieldGetter(source: StructValue, fieldId: number, _ctx: ExecutionContext): Value | undefined {
  const anchor = source.native as ConformanceAnchorObject | undefined;
  if (!anchor || fieldId !== ConformanceMarkerField.X) {
    return undefined;
  }
  return mkNumberValue(anchor.x);
}

/** Existence hook of the `Marker` type: whether `source` carries an anchor host object the world has not destroyed. */
function markerExists(source: StructValue, _ctx: ExecutionContext): boolean {
  return resolveAnchorObject(source) !== undefined;
}

function execDeferAnchor(ctx: ExecutionContext, _args: ReadonlyList<Value>, handle: AsyncHandle): void {
  const world = worldOf(ctx);
  if (!world) {
    handle.resolve(mkNativeStructValue(CONFORMANCE_ANCHOR_TYPE_ID, undefined));
    return;
  }
  world.defer(ctx.currentTick, DEFAULT_WHOLE_TICKS, () => {
    handle.resolve(mkNativeStructValue(CONFORMANCE_ANCHOR_TYPE_ID, world.anchor()));
  });
}

function execDeferTarget(ctx: ExecutionContext, _args: ReadonlyList<Value>, handle: AsyncHandle): void {
  const world = worldOf(ctx);
  if (!world) {
    handle.resolve(mkNativeStructValue(CONFORMANCE_TARGET_TYPE_ID, undefined));
    return;
  }
  world.defer(ctx.currentTick, DEFAULT_WHOLE_TICKS, () => {
    const resolver: ConformanceTargetResolver = () => world.resolveTarget();
    handle.resolve(mkNativeStructValue(CONFORMANCE_TARGET_TYPE_ID, resolver));
  });
}

function execEmitText(_ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  return args.get(kEmitTextValueSlotId);
}

function execEmitFlag(_ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  return args.get(kEmitFlagValueSlotId);
}

/** The body of `emit when` and `read when`: the WHEN result a read at the call gets. */
function execWhenResult(ctx: ExecutionContext): Value {
  return getWhenResult(ctx);
}

/** What a `hook clock` call site keeps: the clock its activation hook and its deactivation hook last read. */
interface HookClockState {
  readonly entered?: readonly number[];
  readonly exited?: readonly number[];
}

/** The clock on `ctx`: `time`, `dt` and `currentTick`, in that order. */
function clockOf(ctx: ExecutionContext): readonly number[] {
  return [ctx.time, ctx.dt, ctx.currentTick];
}

function hookClockPageEntered(ctx: ExecutionContext): void {
  setCallSiteState(ctx, { ...getCallSiteState<HookClockState>(ctx), entered: clockOf(ctx) });
}

function hookClockPageExited(ctx: ExecutionContext): void {
  setCallSiteState(ctx, { ...getCallSiteState<HookClockState>(ctx), exited: clockOf(ctx) });
}

function execHookClock(ctx: ExecutionContext): Value {
  const state = getCallSiteState<HookClockState>(ctx);
  const readings = [...(state?.entered ?? []), ...(state?.exited ?? [])];
  return mkListValue(NUMBER_LIST_TYPE_ID, List.from(readings.map((reading) => mkNumberValue(reading))));
}

/** The numbers `slow tile` emits before, between and after its two waits, and each wait's value and length in ticks. */
export const CONFORMANCE_SLOW_TILE_BODY = { before: 1, waitValue: 7, waitTicks: 3, between: 2, after: 3 } as const;

/**
 * The hand-assembled bytecode body of `slow tile`, an asynchronous actuator
 * taking no arguments: emit {@link CONFORMANCE_SLOW_TILE_BODY}'s `before`,
 * await `defer echo` of its `waitValue` over its `waitTicks`, emit its
 * `between`, await the same `defer echo` again, emit its `after`. In the trace,
 * a dispatch is a `tile` line and each step an `action` line, so the trace shows
 * the think each step ran in. Number pool: 0 `before`, 1 `waitValue`, 2
 * `waitTicks`, 3 `between`, 4 `after`. Its five host action calls take the
 * call-site operands 0 to 4 in order; neither `emit` nor `defer echo` keeps
 * call-site state.
 */
function slowTileArtifact(): ProgramArtifact {
  return {
    version: BYTECODE_VERSION,
    functions: List.from([
      {
        code: List.from([
          { op: Op.PUSH_CONST_NUM, a: 0 },
          { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.Emit.actionId, b: 1, c: 0 },
          { op: Op.POP },
          { op: Op.PUSH_CONST_NUM, a: 1 },
          { op: Op.PUSH_CONST_NUM, a: 2 },
          { op: Op.HOST_ACTION_CALL_ASYNC, a: ConformanceHostActions.DeferEcho.actionId, b: 2, c: 1 },
          { op: Op.AWAIT },
          { op: Op.POP },
          { op: Op.PUSH_CONST_NUM, a: 3 },
          { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.Emit.actionId, b: 1, c: 2 },
          { op: Op.POP },
          { op: Op.PUSH_CONST_NUM, a: 1 },
          { op: Op.PUSH_CONST_NUM, a: 2 },
          { op: Op.HOST_ACTION_CALL_ASYNC, a: ConformanceHostActions.DeferEcho.actionId, b: 2, c: 3 },
          { op: Op.AWAIT },
          { op: Op.POP },
          { op: Op.PUSH_CONST_NUM, a: 4 },
          { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.Emit.actionId, b: 1, c: 4 },
          { op: Op.POP },
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.RET },
        ]),
        numParams: 0,
        name: ConformanceActionKeys.SlowTile,
      },
    ]),
    constantPools: {
      numbers: List.from<number>([
        CONFORMANCE_SLOW_TILE_BODY.before,
        CONFORMANCE_SLOW_TILE_BODY.waitValue,
        CONFORMANCE_SLOW_TILE_BODY.waitTicks,
        CONFORMANCE_SLOW_TILE_BODY.between,
        CONFORMANCE_SLOW_TILE_BODY.after,
      ]),
      strings: List.empty<string>(),
      values: List.from<Value>([NIL_VALUE]),
    },
    variableNames: List.empty<string>(),
    entryFuncId: 0,
    numStateSlots: 0,
    isAsync: true,
    revisionId: ConformanceActionKeys.SlowTile,
  };
}

/** Adds one to the count its call site keeps, from 0, and returns the count. */
function execTally(ctx: ExecutionContext): Value {
  const count = (getCallSiteState<number>(ctx) ?? 0) + 1;
  setCallSiteState(ctx, count);
  return mkNumberValue(count);
}

/**
 * The hand-assembled bytecode body of `tally tile`, a synchronous actuator
 * taking no arguments: its entry function calls `tally` and emits the count,
 * then calls its second function, which does the same. Its four calls, `tally`
 * and `emit` in each function, take the call-site operands 0 to 3 in order.
 */
function tallyTileArtifact(): ProgramArtifact {
  const tallyAndEmit = (c: number) => [
    { op: Op.HOST_CALL, a: ConformanceHostFunctions.Tally.fnId, b: 0, c },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.Emit.actionId, b: 1, c: c + 1 },
    { op: Op.POP },
  ];
  return {
    version: BYTECODE_VERSION,
    functions: List.from([
      {
        code: List.from([
          ...tallyAndEmit(0),
          { op: Op.CALL, a: 1, b: 0 },
          { op: Op.POP },
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.RET },
        ]),
        numParams: 0,
        name: ConformanceActionKeys.TallyTile,
      },
      {
        code: List.from([...tallyAndEmit(2), { op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.RET }]),
        numParams: 0,
        name: `${ConformanceActionKeys.TallyTile}.again`,
      },
    ]),
    constantPools: {
      numbers: List.empty<number>(),
      strings: List.empty<string>(),
      values: List.from<Value>([NIL_VALUE]),
    },
    variableNames: List.empty<string>(),
    entryFuncId: 0,
    numStateSlots: 0,
    isAsync: false,
    revisionId: ConformanceActionKeys.TallyTile,
  };
}

/**
 * Numbers the body of `receiver tile` emits. `receiver` is the value its member
 * calls are written on. `toTaking` and `toPlain` hold the argument passed to the
 * function that takes a receiver and to the one that takes none, by a member
 * call, by `CALL_INDIRECT_ARGS` and by `CALL_INDIRECT` in that order. `surplus`
 * is the second argument of every call but `CALL_INDIRECT`; neither function
 * has a parameter for it. Every value is exactly representable at f32.
 */
export const CONFORMANCE_RECEIVER_TILE_BODY = {
  receiver: 100,
  toTaking: [1, 2, 3],
  toPlain: [4, 5, 6],
  surplus: 50,
} as const;

/**
 * The hand-assembled bytecode body of `receiver tile`, a synchronous actuator
 * taking no arguments: its entry function calls its second function and then
 * its third, each by `CALL_MEMBER_ARGS`, `CALL_INDIRECT_ARGS` and
 * `CALL_INDIRECT`, with the values of {@link CONFORMANCE_RECEIVER_TILE_BODY}.
 * The second function takes a receiver and one argument and emits both; the
 * third takes one argument and emits it. The three `emit` calls take the
 * call-site operands 0 (the receiver), 1 (the argument after it) and 2 (the
 * third function's argument). Value pool: 0 and 1 the two function values, 2 nil.
 */
function receiverTileArtifact(): ProgramArtifact {
  const { receiver, toTaking, toPlain, surplus } = CONFORMANCE_RECEIVER_TILE_BODY;
  const numbers = List.empty<number>();
  const pushNumber = (value: number) => {
    numbers.push(value);
    return { op: Op.PUSH_CONST_NUM, a: numbers.size() - 1 };
  };
  const callThreeWays = (functionValue: number, args: readonly [number, number, number]) => [
    { op: Op.PUSH_CONST_VAL, a: functionValue },
    pushNumber(receiver),
    pushNumber(args[0]),
    pushNumber(surplus),
    { op: Op.CALL_MEMBER_ARGS, a: 2 },
    { op: Op.POP },
    { op: Op.PUSH_CONST_VAL, a: functionValue },
    pushNumber(args[1]),
    pushNumber(surplus),
    { op: Op.CALL_INDIRECT_ARGS, a: 2 },
    { op: Op.POP },
    { op: Op.PUSH_CONST_VAL, a: functionValue },
    pushNumber(args[2]),
    { op: Op.CALL_INDIRECT, a: 1 },
    { op: Op.POP },
  ];
  const emitLocal = (local: number, c: number) => [
    { op: Op.LOAD_LOCAL, a: local },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.Emit.actionId, b: 1, c },
    { op: Op.POP },
  ];
  const returnNil = [{ op: Op.PUSH_CONST_VAL, a: 2 }, { op: Op.RET }];
  return {
    version: BYTECODE_VERSION,
    functions: List.from<FunctionBytecode>([
      {
        code: List.from([...callThreeWays(0, toTaking), ...callThreeWays(1, toPlain), ...returnNil]),
        numParams: 0,
        name: ConformanceActionKeys.ReceiverTile,
      },
      {
        code: List.from([...emitLocal(0, 0), ...emitLocal(1, 1), ...returnNil]),
        numParams: 2,
        name: `${ConformanceActionKeys.ReceiverTile}.taking`,
        takesReceiver: true,
      },
      {
        code: List.from([...emitLocal(0, 2), ...returnNil]),
        numParams: 1,
        name: `${ConformanceActionKeys.ReceiverTile}.plain`,
      },
    ]),
    constantPools: {
      numbers,
      strings: List.empty<string>(),
      values: List.from<Value>([mkFunctionValue(1), mkFunctionValue(2), NIL_VALUE]),
    },
    variableNames: List.empty<string>(),
    entryFuncId: 0,
    numStateSlots: 0,
    isAsync: false,
    revisionId: ConformanceActionKeys.ReceiverTile,
  };
}

/** The type-table entry of the profile type registered under the stable type-atom id `atomId`. */
function atomEntry(typeId: string, atomId: number): ProgramTypeEntry {
  return { tag: "atom", typeId, atomId };
}

const mountEntry = atomEntry(CONFORMANCE_MOUNT_TYPE_ID, ConformanceTypeAtomIds.Mount);
const anchorEntry = atomEntry(CONFORMANCE_ANCHOR_TYPE_ID, ConformanceTypeAtomIds.Anchor);
const pointEntry = atomEntry(CONFORMANCE_POINT_TYPE_ID, ConformanceTypeAtomIds.Point);
const trayEntry = atomEntry(CONFORMANCE_TRAY_TYPE_ID, ConformanceTypeAtomIds.Tray);
const ringEntry = atomEntry(CONFORMANCE_RING_TYPE_ID, ConformanceTypeAtomIds.Ring);
const markerEntry = atomEntry(CONFORMANCE_MARKER_TYPE_ID, ConformanceTypeAtomIds.Marker);

/** Makes the instructions of one hand-assembled body, adding each constant they push to the body's pools. */
interface BodyAssembler {
  /** `[] -> [value]` */
  number(value: number): Instr;
  /** `[] -> [value]` */
  text(value: string): Instr;
  /** `[] -> [value]`, for a value that is neither a number nor a string. */
  constant(value: Value): Instr;
  /** `[] -> [struct]`: a new value of the type at `typeIdx` of the body's type table. */
  structNew(typeIdx: number): Instr;
  /**
   * `[] -> []`: names the type at `typeIdx`. Linking drops a type no instruction
   * or constant names, so a body names the type of each struct a host hands it.
   */
  nameType(typeIdx: number): Instr[];
  /** `[source] -> [value]`: reads the field `name`. */
  read(name: string): Instr[];
  /** `[...args] -> [result]`: dispatches a synchronous host action at a call site of its own. */
  call(action: { readonly actionId: number }, argc: number): Instr;
  /** `[value] -> []`: dispatches `emit` at a call site of its own. */
  emit(): Instr[];
}

/**
 * The artifact of a synchronous action whose one function runs the instructions
 * `assemble` returns and then returns the value they leave on the stack. Its
 * call sites take the operands 0, 1, 2 and on, in the order they are made.
 *
 * @param key - Action key of the action.
 * @param types - The body's type table.
 * @param assemble - Returns the body, which leaves the action's result on the stack.
 * @param numParams - Number of the action's argument slots, its first locals.
 */
function bodyArtifact(
  key: string,
  types: readonly ProgramTypeEntry[],
  assemble: (asm: BodyAssembler) => Instr[],
  numParams = 0
): ProgramArtifact {
  const numbers = List.empty<number>();
  const strings = List.empty<string>();
  const values = List.empty<Value>();
  let callSites = 0;
  const text = (value: string): Instr => {
    strings.push(value);
    return { op: Op.PUSH_CONST_STR, a: strings.size() - 1 };
  };
  const constant = (value: Value): Instr => {
    values.push(value);
    return { op: Op.PUSH_CONST_VAL, a: values.size() - 1 };
  };
  const structNew = (typeIdx: number): Instr => ({ op: Op.STRUCT_NEW, a: 0, b: typeIdx });
  const call = (action: { readonly actionId: number }, argc: number): Instr => {
    callSites += 1;
    return { op: Op.HOST_ACTION_CALL, a: action.actionId, b: argc, c: callSites - 1 };
  };
  const code = assemble({
    number(value) {
      numbers.push(value);
      return { op: Op.PUSH_CONST_NUM, a: numbers.size() - 1 };
    },
    text,
    constant,
    structNew,
    nameType: (typeIdx) => [structNew(typeIdx), { op: Op.POP }],
    read: (name) => [text(name), { op: Op.GET_FIELD }],
    call,
    emit: () => [call(ConformanceHostActions.Emit, 1), { op: Op.POP }],
  });
  return {
    version: BYTECODE_VERSION,
    functions: List.from<FunctionBytecode>([{ code: List.from([...code, { op: Op.RET }]), numParams, name: key }]),
    constantPools: { numbers, strings, values },
    types: List.from(types),
    variableNames: List.empty<string>(),
    entryFuncId: 0,
    numStateSlots: 0,
    isAsync: false,
    revisionId: key,
  };
}

/** A closed `Point` value holding `x` and `y`. */
function pointConstant({ x, y }: { readonly x: number; readonly y: number }): Value {
  return mkClosedStructValue(CONFORMANCE_POINT_TYPE_ID, List.from<Value>([mkNumberValue(x), mkNumberValue(y)]));
}

/**
 * Values of the bodies that run `SET_FIELD_BACK`, all exactly representable at
 * f32. `point` is the `Point` given for an `Anchor`'s `at` and for a `Mount`'s
 * `anchor`, `plain` the fields of the `Point` used as a source, and `ignored`
 * the number given where nothing is stored. `numberSource` is the source that
 * is a number, and `below` a number under the source on the stack. `before` is
 * emitted ahead of an instruction that faults; an emit of `after` follows such
 * an instruction and is reached only where it does not fault.
 */
export const CONFORMANCE_STORE_BACK_BODY = {
  point: { x: 7.25, y: -6.5 },
  plain: { x: 3.25, y: 0.5 },
  ignored: 9,
  numberSource: 4,
  below: 77,
  before: 1,
  after: 2,
} as const;

/** Name no type of the profile declares a field by. */
const UNDECLARED_FIELD_NAME = "extra";

/**
 * The body of `store back hooked`, over the `Anchor` read from a new `Mount`.
 * It stores a `Point` back into `at`, then emits the `at` of what the
 * instruction left on the stack, the number under it, and the `y` of a second
 * `Anchor` over the same host object. Then it runs `SET_FIELD_BACK` on another
 * `Anchor` with a number and a name `Anchor` does not declare, and emits the
 * source and its field of that name.
 */
function storeBackHookedArtifact(): ProgramArtifact {
  const { point, below, ignored } = CONFORMANCE_STORE_BACK_BODY;
  return bodyArtifact(ConformanceActionKeys.StoreBackHooked, [mountEntry, anchorEntry, pointEntry], (asm) => {
    const anchor = () => [asm.structNew(0), ...asm.read("anchor")];
    return [
      ...asm.nameType(1),
      asm.number(below),
      ...anchor(),
      asm.text("at"),
      asm.constant(pointConstant(point)),
      { op: Op.SET_FIELD_BACK },
      ...asm.read("at"),
      ...asm.emit(),
      ...asm.emit(),
      ...anchor(),
      ...asm.read("y"),
      ...asm.emit(),
      ...anchor(),
      asm.text(UNDECLARED_FIELD_NAME),
      asm.number(ignored),
      { op: Op.SET_FIELD_BACK },
      { op: Op.DUP },
      ...asm.emit(),
      ...asm.read(UNDECLARED_FIELD_NAME),
      ...asm.emit(),
      asm.constant(NIL_VALUE),
    ];
  });
}

/**
 * The body of `store back unhooked`: runs `SET_FIELD_BACK` four times with a
 * number as the value and emits what each run left on the stack. The sources
 * are a `Point` with a name its type declares, a `Point` with a name it does
 * not, nil, and a number.
 */
function storeBackUnhookedArtifact(): ProgramArtifact {
  const { plain, ignored, numberSource } = CONFORMANCE_STORE_BACK_BODY;
  return bodyArtifact(ConformanceActionKeys.StoreBackUnhooked, [pointEntry], (asm) => {
    const point = () => [asm.constant(pointConstant(plain)), { op: Op.STRUCT_DEEP_COPY }];
    const storeBack = (source: readonly Instr[], name: string) => [
      ...source,
      asm.text(name),
      asm.number(ignored),
      { op: Op.SET_FIELD_BACK },
      ...asm.emit(),
    ];
    return [
      ...storeBack(point(), "x"),
      ...storeBack(point(), UNDECLARED_FIELD_NAME),
      ...storeBack([asm.constant(NIL_VALUE)], "x"),
      ...storeBack([asm.number(numberSource)], "x"),
      asm.constant(NIL_VALUE),
    ];
  });
}

/**
 * The body of `store back read-only`: runs `SET_FIELD_BACK` for the read-only
 * `anchor` of a new `Mount` with the `Anchor` read from it, and emits the `x`
 * of the field. Then it runs it for the `anchor` of another `Mount`, with a
 * `Marker` and then with a `Tray`, and emits the count of calls of the `Mount`
 * type's setter.
 */
function storeBackReadOnlyArtifact(): ProgramArtifact {
  return bodyArtifact(
    ConformanceActionKeys.StoreBackReadOnly,
    [mountEntry, anchorEntry, markerEntry, trayEntry],
    (asm) => [
      ...asm.nameType(1),
      ...asm.nameType(2),
      asm.structNew(0),
      { op: Op.DUP },
      ...asm.read("anchor"),
      asm.text("anchor"),
      { op: Op.SWAP },
      { op: Op.SET_FIELD_BACK },
      ...asm.read("anchor"),
      ...asm.read("x"),
      ...asm.emit(),
      asm.structNew(0),
      asm.text("anchor"),
      asm.call(ConformanceHostActions.Marker, 0),
      { op: Op.SET_FIELD_BACK },
      asm.text("anchor"),
      asm.structNew(3),
      { op: Op.SET_FIELD_BACK },
      ...asm.read("stores"),
      ...asm.emit(),
      asm.constant(NIL_VALUE),
    ]
  );
}

/**
 * The body of `store back rejected`: emits `before`, then runs
 * `SET_FIELD_BACK` with an `Anchor` as the value for its own writable `at`. The
 * type's setter rejects it, which faults the fiber ahead of an emit of `after`.
 */
function storeBackRejectedArtifact(): ProgramArtifact {
  const { before, after } = CONFORMANCE_STORE_BACK_BODY;
  return bodyArtifact(ConformanceActionKeys.StoreBackRejected, [mountEntry, anchorEntry, pointEntry], (asm) => [
    ...asm.nameType(1),
    ...asm.nameType(2),
    asm.number(before),
    ...asm.emit(),
    asm.structNew(0),
    ...asm.read("anchor"),
    { op: Op.DUP },
    asm.text("at"),
    { op: Op.SWAP },
    { op: Op.SET_FIELD_BACK },
    { op: Op.POP },
    asm.number(after),
    ...asm.emit(),
    asm.constant(NIL_VALUE),
  ]);
}

/**
 * The body of `store back read-only rejected`: emits the count of calls of the
 * `Mount` type's setter, then runs `SET_FIELD_BACK` with a `Point` for the
 * read-only `anchor` of a new `Mount`. The setter rejects it, which faults the
 * fiber ahead of an emit of `after`.
 */
function storeBackReadOnlyRejectedArtifact(): ProgramArtifact {
  const { point, after } = CONFORMANCE_STORE_BACK_BODY;
  return bodyArtifact(ConformanceActionKeys.StoreBackReadOnlyRejected, [mountEntry, pointEntry], (asm) => [
    asm.structNew(0),
    ...asm.read("stores"),
    ...asm.emit(),
    asm.structNew(0),
    asm.text("anchor"),
    asm.constant(pointConstant(point)),
    { op: Op.SET_FIELD_BACK },
    { op: Op.POP },
    asm.number(after),
    ...asm.emit(),
    asm.constant(NIL_VALUE),
  ]);
}

/**
 * The body of `store back number name`: emits `before`, then runs
 * `SET_FIELD_BACK` over nil with a number for the field name, which faults the
 * fiber ahead of an emit of `after`.
 */
function storeBackNumberNameArtifact(): ProgramArtifact {
  const { ignored, before, after } = CONFORMANCE_STORE_BACK_BODY;
  return bodyArtifact(ConformanceActionKeys.StoreBackNumberName, [], (asm) => [
    asm.number(before),
    ...asm.emit(),
    asm.constant(NIL_VALUE),
    asm.number(0),
    asm.number(ignored),
    { op: Op.SET_FIELD_BACK },
    { op: Op.POP },
    asm.number(after),
    ...asm.emit(),
    asm.constant(NIL_VALUE),
  ]);
}

/**
 * The body of `enum values`: calls the core function `ConvEnumToValue` with
 * each symbol of `Grade` and then each symbol of `Tone`, and emits each result.
 * The function keeps no call-site state, so its calls share operand 0
 * with the first `emit`.
 */
function enumValuesArtifact(): ProgramArtifact {
  const enumEntry = (
    typeId: string,
    name: string,
    symbols: readonly { readonly key: string; readonly value: string | number }[]
  ): ProgramTypeEntry => ({
    tag: "enum",
    typeId,
    name,
    symbols: List.from(symbols.map(({ key, value }) => ({ key, value }))),
  });
  const types = [
    enumEntry(CONFORMANCE_GRADE_TYPE_ID, GRADE_TYPE_NAME, CONFORMANCE_GRADE_SYMBOLS),
    enumEntry(CONFORMANCE_TONE_TYPE_ID, TONE_TYPE_NAME, CONFORMANCE_TONE_SYMBOLS),
  ];
  const members = [
    ...CONFORMANCE_GRADE_SYMBOLS.map(({ key }) => ({ typeId: CONFORMANCE_GRADE_TYPE_ID, key })),
    ...CONFORMANCE_TONE_SYMBOLS.map(({ key }) => ({ typeId: CONFORMANCE_TONE_TYPE_ID, key })),
  ];
  return bodyArtifact(ConformanceActionKeys.EnumValues, types, (asm) => [
    ...members.flatMap(({ typeId, key }) => [
      asm.constant({ t: NativeType.Enum, typeId, v: key }),
      { op: Op.HOST_CALL, a: CoreFuncId.ConvEnumToValue, b: 1, c: 0 },
      ...asm.emit(),
    ]),
    asm.constant(NIL_VALUE),
  ]);
}

/**
 * The body of `replace next`, a sensor over one `Ring`: puts a new `Ring`,
 * whose `x` is that of {@link CONFORMANCE_REPLACE_NEXT} and whose `next` is
 * nil, into the `next` of its argument, and returns the `result` of the same
 * constant. It changes the value it is given, not a copy.
 */
function replaceNextArtifact(): ProgramArtifact {
  const { x, result } = CONFORMANCE_REPLACE_NEXT;
  return bodyArtifact(
    ConformanceActionKeys.ReplaceNext,
    [ringEntry],
    (asm) => [
      { op: Op.LOAD_LOCAL, a: 0 },
      asm.structNew(0),
      asm.text("x"),
      asm.number(x),
      { op: Op.SET_FIELD },
      asm.text("next"),
      { op: Op.SWAP },
      { op: Op.SET_FIELD },
      { op: Op.POP },
      asm.number(result),
    ],
    1
  );
}

/** Registers the bytecode-bound action `artifact` is the body of, keyed by its revision id. Returns its descriptor. */
function registerBytecodeAction(
  api: WendooModuleApi,
  artifact: ProgramArtifact,
  action: Omit<ActionDescriptor, "key" | "isAsync">
): ActionDescriptor {
  const key = artifact.revisionId;
  const descriptor: ActionDescriptor = { ...action, key, isAsync: artifact.isAsync };
  api.brainServices.runtime.actions.register({
    binding: "bytecode",
    descriptor,
    artifact,
    metadata: { key, kind: action.kind, callDef: action.callDef },
  });
  return descriptor;
}

/** Registers the bytecode-bound sensor `artifact` is the body of, and its inline tile. */
function registerBytecodeSensor(
  api: WendooModuleApi,
  artifact: ProgramArtifact,
  callDef: BrainActionCallDef,
  outputType: string,
  label: string
): void {
  const descriptor = registerBytecodeAction(api, artifact, { kind: "sensor", callDef, outputType });
  api.registerTile(new BrainTileSensorDef(descriptor.key, descriptor, { metadata: { label } }));
}

/** Registers the bytecode-bound actuator `artifact` is the body of, and its DO-side tile. */
function registerBytecodeActuator(
  api: WendooModuleApi,
  artifact: ProgramArtifact,
  callDef: BrainActionCallDef,
  label: string
): void {
  const descriptor = registerBytecodeAction(api, artifact, { kind: "actuator", callDef });
  api.registerTile(new BrainTileActuatorDef(descriptor.key, descriptor, { metadata: { label } }));
}

function execDestroyAnchor(ctx: ExecutionContext): Value {
  worldOf(ctx)?.destroyAnchor();
  return VOID_VALUE;
}

function execMarker(ctx: ExecutionContext): Value {
  return mkNativeStructValue(CONFORMANCE_MARKER_TYPE_ID, worldOf(ctx)?.anchor());
}

/** The reading of `ring()`, built fresh on every call. */
function execRing(): Value {
  const ringOf = (x: number, next: Value) =>
    mkClosedStructValue(CONFORMANCE_RING_TYPE_ID, List.from<Value>([mkNumberValue(x), next]));
  const ring = ringOf(CONFORMANCE_RING_READING.outer, NIL_VALUE);
  ring.v?.set(ConformanceRingField.Next, ring);
  const held = ringOf(CONFORMANCE_RING_READING.held, ring);
  setAddedField(ring, ConformanceRingAddedName.Held, held);
  setAddedField(ring, ConformanceRingAddedName.Again, held);
  return ring;
}

function execNotANumber(): Value {
  return mkNumberValue(Number.NaN);
}

function execAnyZero(): Value {
  return mkNumberValue(0);
}

function execAnyFalse(): Value {
  return FALSE_VALUE;
}

function execAnyEmptyText(): Value {
  return mkStringValue("");
}

function execEmptyList(): Value {
  return mkListValue(NUMBER_LIST_TYPE_ID, List.empty<Value>());
}

function execPointOutputs(ctx: ExecutionContext): Value {
  const { open, sealed } = CONFORMANCE_POINT_OUTPUTS_READING;
  setSensorOutput(ctx, CONFORMANCE_POINT_TYPE_ID, ConformancePointOutputName.Open, mkPointValue(ctx, open.x, open.y));
  setSensorOutput(
    ctx,
    CONFORMANCE_POINT_TYPE_ID,
    ConformancePointOutputName.Sealed,
    mkPointValue(ctx, sealed.x, sealed.y)
  );
  return TRUE_VALUE;
}

/** The number in field `fieldId` of a closed `Point` operand, or undefined when it carries none. */
function pointFieldNumber(operand: Value | undefined, fieldId: number): number | undefined {
  if (!isStructValue(operand)) {
    return undefined;
  }
  const field = operand.v?.at(fieldId);
  return field !== undefined && isNumberValue(field) ? field.v : undefined;
}

/**
 * `lhs point plus rhs` -- synchronous infix operator over two `Point` operands,
 * evaluating to a fresh closed `Point` carrying the fieldwise sums at the
 * profile's precision. An operand carrying no `Point` reading evaluates nil.
 */
function execPointAdd(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  const lhs = args.get(kOperatorLhsSlotId);
  const rhs = args.get(kOperatorRhsSlotId);
  const lhsX = pointFieldNumber(lhs, ConformancePointField.X);
  const lhsY = pointFieldNumber(lhs, ConformancePointField.Y);
  const rhsX = pointFieldNumber(rhs, ConformancePointField.X);
  const rhsY = pointFieldNumber(rhs, ConformancePointField.Y);
  if (lhsX === undefined || lhsY === undefined || rhsX === undefined || rhsY === undefined) {
    return NIL_VALUE;
  }
  const numerics = ctx.services.app.numerics;
  return mkPointValue(ctx, numerics.round(lhsX + rhsX), numerics.round(lhsY + rhsY));
}

/**
 * `lhs == rhs` over two `Point` operands -- a synchronous overload the profile
 * adds to the core `eq` operator, which keeps its own tile, so no tile of the
 * profile's own stands for it. True exactly when both operands carry `Point`
 * readings whose `x` fields are equal numbers and whose `y` fields are equal
 * numbers; an operand carrying no `Point` reading, nil included, compares
 * false.
 */
function execPointEqual(_ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  const lhs = args.get(kOperatorLhsSlotId);
  const rhs = args.get(kOperatorRhsSlotId);
  const lhsX = pointFieldNumber(lhs, ConformancePointField.X);
  const lhsY = pointFieldNumber(lhs, ConformancePointField.Y);
  const rhsX = pointFieldNumber(rhs, ConformancePointField.X);
  const rhsY = pointFieldNumber(rhs, ConformancePointField.Y);
  if (lhsX === undefined || lhsY === undefined || rhsX === undefined || rhsY === undefined) {
    return FALSE_VALUE;
  }
  return mkBooleanValue(lhsX === rhsX && lhsY === rhsY);
}

/**
 * `lhs defer plus rhs` -- asynchronous infix operator whose handle resolves to
 * the sum one tick after its dispatch, so the expression containing it suspends
 * until then. An operand carrying no number, and a sum that is not a number,
 * both resolve nil.
 */
function execDeferAdd(ctx: ExecutionContext, args: ReadonlyList<Value>, handle: AsyncHandle): void {
  const numerics = ctx.services.app.numerics;
  const sum = safeNumBinary(args, (a, b) => numerics.round(a + b));
  const world = worldOf(ctx);
  if (!world) {
    handle.resolve(sum);
    return;
  }
  world.defer(ctx.currentTick, DEFAULT_WHOLE_TICKS, () => {
    handle.resolve(sum);
  });
}

/**
 * `lhs defer fault rhs` -- asynchronous infix operator over two numbers whose
 * host function raises on every dispatch before it returns, so the dispatch
 * faults the calling fiber with `ScriptError` and frees the handle it
 * allocated.
 */
function execDeferFault(): void {
  throw new Error("conformance defer fault");
}

function execAsyncFault(): void {
  throw new Error("conformance async fault");
}

function execDeferInvert(ctx: ExecutionContext, args: ReadonlyList<Value>, handle: AsyncHandle): void {
  const signal = args.get(kShaperSignalSlotId);
  const inverted = mkBooleanValue(!(isBooleanValue(signal) && signal.v));
  const world = worldOf(ctx);
  if (!world) {
    handle.resolve(inverted);
    return;
  }
  world.defer(ctx.currentTick, DEFER_INVERT_TICKS, () => {
    handle.resolve(inverted);
  });
}

function execDeferDouble(ctx: ExecutionContext, args: ReadonlyList<Value>, handle: AsyncHandle): void {
  const signal = args.get(kShaperSignalSlotId);
  const doubled = isNumberValue(signal) ? mkNumberValue(ctx.services.app.numerics.round(signal.v * 2)) : NIL_VALUE;
  const world = worldOf(ctx);
  if (!world) {
    handle.resolve(doubled);
    return;
  }
  world.defer(ctx.currentTick, DEFER_DOUBLE_TICKS, () => {
    handle.resolve(doubled);
  });
}

/** `echo(value)` -- synchronous sensor returning its argument unchanged. */
const echoSensor = {
  key: ConformanceHostActions.Echo.key,
  actionId: ConformanceHostActions.Echo.actionId,
  fnId: ConformanceHostActions.Echo.fnId,
  callDef: echoCallDef,
  fn: { exec: execEcho },
  isAsync: false,
  outputType: CoreTypeIds.Number,
  metadata: { label: "echo" },
} satisfies CreateHostSensorOptions;

/** `emit(value)` -- synchronous actuator returning void, the corpus's observable output channel. */
const emitActuator = {
  key: ConformanceHostActions.Emit.key,
  actionId: ConformanceHostActions.Emit.actionId,
  fnId: ConformanceHostActions.Emit.fnId,
  callDef: emitCallDef,
  fn: { exec: execEmit },
  isAsync: false,
  metadata: { label: "emit" },
} satisfies CreateHostActuatorOptions;

/**
 * `defer echo(value, ticks)` -- asynchronous actuator whose handle resolves to
 * `value` exactly `ticks` ticks after its dispatch.
 */
const deferEchoActuator = {
  key: ConformanceHostActions.DeferEcho.key,
  actionId: ConformanceHostActions.DeferEcho.actionId,
  fnId: ConformanceHostActions.DeferEcho.fnId,
  callDef: deferEchoCallDef,
  fn: { exec: execDeferEcho },
  isAsync: true,
  metadata: { label: "defer echo" },
} satisfies CreateHostActuatorOptions;

/**
 * `defer fail(ticks)` -- asynchronous actuator whose handle rejects with
 * `HostError` exactly `ticks` ticks after its dispatch.
 */
const deferFailActuator = {
  key: ConformanceHostActions.DeferFail.key,
  actionId: ConformanceHostActions.DeferFail.actionId,
  fnId: ConformanceHostActions.DeferFail.fnId,
  callDef: deferFailCallDef,
  fn: { exec: execDeferFail },
  isAsync: true,
  metadata: { label: "defer fail" },
} satisfies CreateHostActuatorOptions;

/** `fault()` -- synchronous actuator that faults the calling fiber with `ScriptError`. */
const faultActuator = {
  key: ConformanceHostActions.Fault.key,
  actionId: ConformanceHostActions.Fault.actionId,
  fnId: ConformanceHostActions.Fault.fnId,
  callDef: faultCallDef,
  fn: { exec: execFault },
  isAsync: false,
  metadata: { label: "fault" },
} satisfies CreateHostActuatorOptions;

/**
 * `signal(period)` -- synchronous presence-gated sensor delivering the number
 * `0` on every think whose ordinal is a multiple of `period`, and nil on every
 * other think.
 */
const signalSensor = {
  key: ConformanceHostActions.Signal.key,
  actionId: ConformanceHostActions.Signal.actionId,
  fnId: ConformanceHostActions.Signal.fnId,
  callDef: signalCallDef,
  fn: { exec: execSignal },
  isAsync: false,
  outputType: CoreTypeIds.Number,
  capabilities: new BitSet().set(CoreCapabilityBits.PresenceGated),
  metadata: { label: "signal" },
} satisfies CreateHostSensorOptions;

/**
 * `counter()` -- synchronous sensor returning how many times it has been read
 * at its own call site since that call site's page was last activated. The
 * count lives in per-callsite host state and its page-activation hook resets
 * it, so two call sites count independently and a page restart, which runs no
 * activation hook, leaves the count standing.
 */
const counterSensor = {
  key: ConformanceHostActions.Counter.key,
  actionId: ConformanceHostActions.Counter.actionId,
  fnId: ConformanceHostActions.Counter.fnId,
  callDef: counterCallDef,
  fn: { onPageEntered: counterPageEntered, exec: execCounter },
  isAsync: false,
  outputType: CoreTypeIds.Number,
  metadata: { label: "counter" },
} satisfies CreateHostSensorOptions;

/**
 * `defer cancel(ticks)` -- asynchronous actuator whose handle is cancelled
 * exactly `ticks` ticks after its dispatch.
 */
const deferCancelActuator = {
  key: ConformanceHostActions.DeferCancel.key,
  actionId: ConformanceHostActions.DeferCancel.actionId,
  fnId: ConformanceHostActions.DeferCancel.fnId,
  callDef: deferCancelCallDef,
  fn: { exec: execDeferCancel },
  isAsync: true,
  metadata: { label: "defer cancel" },
} satisfies CreateHostActuatorOptions;

/**
 * `defer read(value, ticks)` -- asynchronous sensor whose handle resolves to
 * `value` exactly `ticks` ticks after its dispatch, so a section reading it
 * suspends until then.
 */
const deferReadSensor = {
  key: ConformanceHostActions.DeferRead.key,
  actionId: ConformanceHostActions.DeferRead.actionId,
  fnId: ConformanceHostActions.DeferRead.fnId,
  callDef: deferReadCallDef,
  fn: { exec: execDeferRead },
  isAsync: true,
  outputType: CoreTypeIds.Number,
  metadata: { label: "defer read" },
} satisfies CreateHostSensorOptions;

/**
 * `emit text(value)` -- synchronous actuator whose argument slot is
 * String-typed, returning its argument, so a string value lands in the trace's
 * argument and result positions.
 */
const emitTextActuator = {
  key: ConformanceHostActions.EmitText.key,
  actionId: ConformanceHostActions.EmitText.actionId,
  fnId: ConformanceHostActions.EmitText.fnId,
  callDef: emitTextCallDef,
  fn: { exec: execEmitText },
  isAsync: false,
  metadata: { label: "emit text" },
} satisfies CreateHostActuatorOptions;

/**
 * `defer point()` -- asynchronous inline sensor whose handle resolves to a
 * fresh `Point` struct reading `{x: 1.5, y: 2.25}` exactly one tick after its
 * dispatch. The struct is constructed at settle time, immediately before the
 * handle resolves.
 */
const deferPointSensor = {
  key: ConformanceHostActions.DeferPoint.key,
  actionId: ConformanceHostActions.DeferPoint.actionId,
  fnId: ConformanceHostActions.DeferPoint.fnId,
  callDef: deferPointCallDef,
  fn: { exec: execDeferPoint },
  isAsync: true,
  outputType: CONFORMANCE_POINT_TYPE_ID,
  metadata: { label: "defer point" },
} satisfies CreateHostSensorOptions;

/**
 * `defer anchor()` -- asynchronous inline sensor whose handle resolves to a
 * fresh `Anchor` value exactly one tick after its dispatch, constructed at
 * settle time over the world's one anchor host object.
 */
const deferAnchorSensor = {
  key: ConformanceHostActions.DeferAnchor.key,
  actionId: ConformanceHostActions.DeferAnchor.actionId,
  fnId: ConformanceHostActions.DeferAnchor.fnId,
  callDef: deferAnchorCallDef,
  fn: { exec: execDeferAnchor },
  isAsync: true,
  outputType: CONFORMANCE_ANCHOR_TYPE_ID,
  metadata: { label: "defer anchor" },
} satisfies CreateHostSensorOptions;

/**
 * `defer target()` -- asynchronous inline sensor whose handle resolves to a
 * fresh `Target` value exactly one tick after its dispatch, backed by a lazy
 * resolver over the world's call-counting target resolution.
 */
const deferTargetSensor = {
  key: ConformanceHostActions.DeferTarget.key,
  actionId: ConformanceHostActions.DeferTarget.actionId,
  fnId: ConformanceHostActions.DeferTarget.fnId,
  callDef: deferTargetCallDef,
  fn: { exec: execDeferTarget },
  isAsync: true,
  outputType: CONFORMANCE_TARGET_TYPE_ID,
  metadata: { label: "defer target" },
} satisfies CreateHostSensorOptions;

/**
 * `emit flag(value)` -- synchronous actuator whose argument slot is
 * Boolean-typed, returning its argument, so a boolean value lands in the
 * trace's argument and result positions.
 */
const emitFlagActuator = {
  key: ConformanceHostActions.EmitFlag.key,
  actionId: ConformanceHostActions.EmitFlag.actionId,
  fnId: ConformanceHostActions.EmitFlag.fnId,
  callDef: emitFlagCallDef,
  fn: { exec: execEmitFlag },
  isAsync: false,
  metadata: { label: "emit flag" },
} satisfies CreateHostActuatorOptions;

/**
 * `emit when()` -- synchronous actuator taking no arguments and returning the
 * WHEN result of its rule, or, when that rule captures none, of the nearest
 * enclosing rule that has one, nil when none has (`getWhenResult`), so the
 * value a rule's DO receives lands in the trace's result position.
 */
const emitWhenActuator = {
  key: ConformanceHostActions.EmitWhen.key,
  actionId: ConformanceHostActions.EmitWhen.actionId,
  fnId: ConformanceHostActions.EmitWhen.fnId,
  callDef: emitWhenCallDef,
  fn: { exec: execWhenResult },
  isAsync: false,
  metadata: { label: "emit when" },
} satisfies CreateHostActuatorOptions;

/**
 * `destroy anchor()` -- synchronous actuator returning void, destroying the
 * world's one anchor host object. Every `Anchor` value handed out before the
 * call keeps fronting that object, and from then on the type's field hooks
 * designate nothing: reads return absent, which the VM renders nil, and writes
 * are rejected. Every `Marker` value over the object is falsy from then on.
 */
const destroyAnchorActuator = {
  key: ConformanceHostActions.DestroyAnchor.key,
  actionId: ConformanceHostActions.DestroyAnchor.actionId,
  fnId: ConformanceHostActions.DestroyAnchor.fnId,
  callDef: destroyAnchorCallDef,
  fn: { exec: execDestroyAnchor },
  isAsync: false,
  metadata: { label: "destroy anchor" },
} satisfies CreateHostActuatorOptions;

/** `not a number()` -- synchronous inline sensor returning the number not-a-number (NaN). */
const notANumberSensor = {
  key: ConformanceHostActions.NotANumber.key,
  actionId: ConformanceHostActions.NotANumber.actionId,
  fnId: ConformanceHostActions.NotANumber.fnId,
  callDef: notANumberCallDef,
  fn: { exec: execNotANumber },
  isAsync: false,
  outputType: CoreTypeIds.Number,
  metadata: { label: "not a number" },
} satisfies CreateHostSensorOptions;

/**
 * `point outputs()` -- synchronous head-only sensor returning `true`, which on
 * every run first writes two fresh `Point` structs to its two declared `Point`
 * outputs: `{x: 5.5, y: -1.5}` to `open`, declared `writableResult`, so a brain
 * may write a field through its tile, and `{x: 6.25, y: 0.75}` to `sealed`,
 * whose value is read-only. Each output's tile reads the struct in the sensor's
 * rule and the rules below it.
 */
const pointOutputsSensor = {
  key: ConformanceHostActions.PointOutputs.key,
  actionId: ConformanceHostActions.PointOutputs.actionId,
  fnId: ConformanceHostActions.PointOutputs.fnId,
  callDef: pointOutputsCallDef,
  fn: { exec: execPointOutputs },
  isAsync: false,
  outputType: CoreTypeIds.Boolean,
  outputs: [
    { name: ConformancePointOutputName.Open, type: CONFORMANCE_POINT_TYPE_ID, writableResult: true },
    { name: ConformancePointOutputName.Sealed, type: CONFORMANCE_POINT_TYPE_ID },
  ],
  headOnly: true,
  metadata: { label: "point outputs" },
} satisfies CreateHostSensorOptions;

/**
 * `marker()` -- synchronous inline sensor returning a fresh `Marker` value over
 * the world's one anchor host object.
 */
const markerSensor = {
  key: ConformanceHostActions.Marker.key,
  actionId: ConformanceHostActions.Marker.actionId,
  fnId: ConformanceHostActions.Marker.fnId,
  callDef: markerCallDef,
  fn: { exec: execMarker },
  isAsync: false,
  outputType: CONFORMANCE_MARKER_TYPE_ID,
  metadata: { label: "marker" },
} satisfies CreateHostSensorOptions;

/**
 * `ring()` -- synchronous inline sensor returning a fresh `Ring` value. Its `x`
 * is 1.5 and its `next` is the value itself. It has two added fields, `held` and
 * then `again`, both holding one second `Ring` value, whose `x` is 2.25 and whose
 * `next` is the first.
 */
const ringSensor = {
  key: ConformanceHostActions.Ring.key,
  actionId: ConformanceHostActions.Ring.actionId,
  fnId: ConformanceHostActions.Ring.fnId,
  callDef: ringCallDef,
  fn: { exec: execRing },
  isAsync: false,
  outputType: CONFORMANCE_RING_TYPE_ID,
  metadata: { label: "ring" },
} satisfies CreateHostSensorOptions;

/** `any zero()` -- synchronous inline sensor declared to read `Any`, returning the number `0`. */
const anyZeroSensor = {
  key: ConformanceHostActions.AnyZero.key,
  actionId: ConformanceHostActions.AnyZero.actionId,
  fnId: ConformanceHostActions.AnyZero.fnId,
  callDef: anyZeroCallDef,
  fn: { exec: execAnyZero },
  isAsync: false,
  outputType: CoreTypeIds.Any,
  metadata: { label: "any zero" },
} satisfies CreateHostSensorOptions;

/** `any not a number()` -- synchronous inline sensor declared to read `Any`, returning the number not-a-number. */
const anyNotANumberSensor = {
  key: ConformanceHostActions.AnyNotANumber.key,
  actionId: ConformanceHostActions.AnyNotANumber.actionId,
  fnId: ConformanceHostActions.AnyNotANumber.fnId,
  callDef: anyNotANumberCallDef,
  fn: { exec: execNotANumber },
  isAsync: false,
  outputType: CoreTypeIds.Any,
  metadata: { label: "any not a number" },
} satisfies CreateHostSensorOptions;

/** `any false()` -- synchronous inline sensor declared to read `Any`, returning `false`. */
const anyFalseSensor = {
  key: ConformanceHostActions.AnyFalse.key,
  actionId: ConformanceHostActions.AnyFalse.actionId,
  fnId: ConformanceHostActions.AnyFalse.fnId,
  callDef: anyFalseCallDef,
  fn: { exec: execAnyFalse },
  isAsync: false,
  outputType: CoreTypeIds.Any,
  metadata: { label: "any false" },
} satisfies CreateHostSensorOptions;

/** `any empty text()` -- synchronous inline sensor declared to read `Any`, returning the empty string. */
const anyEmptyTextSensor = {
  key: ConformanceHostActions.AnyEmptyText.key,
  actionId: ConformanceHostActions.AnyEmptyText.actionId,
  fnId: ConformanceHostActions.AnyEmptyText.fnId,
  callDef: anyEmptyTextCallDef,
  fn: { exec: execAnyEmptyText },
  isAsync: false,
  outputType: CoreTypeIds.Any,
  metadata: { label: "any empty text" },
} satisfies CreateHostSensorOptions;

/** `empty list()` -- synchronous inline sensor declared to read a list of numbers, returning an empty list. */
const emptyListSensor = {
  key: ConformanceHostActions.EmptyList.key,
  actionId: ConformanceHostActions.EmptyList.actionId,
  fnId: ConformanceHostActions.EmptyList.fnId,
  callDef: emptyListCallDef,
  fn: { exec: execEmptyList },
  isAsync: false,
  outputType: NUMBER_LIST_TYPE_ID,
  metadata: { label: "empty list" },
} satisfies CreateHostSensorOptions;

/**
 * `emit all(value...)` -- synchronous actuator returning void, whose one
 * argument slot is a repeated Any-typed value slot: compiled brain code gathers
 * the tiles filling it, in source order, into one list value and passes the
 * list in the dispatch's argument position.
 */
const emitAllActuator = {
  key: ConformanceHostActions.EmitAll.key,
  actionId: ConformanceHostActions.EmitAll.actionId,
  fnId: ConformanceHostActions.EmitAll.fnId,
  callDef: emitAllCallDef,
  fn: { exec: execEmit },
  isAsync: false,
  metadata: { label: "emit all" },
} satisfies CreateHostActuatorOptions;

/**
 * `async fault()` -- asynchronous actuator taking no arguments whose
 * `execAsync` raises on every dispatch before it returns, so the dispatch
 * faults the calling fiber with `ScriptError` and frees the handle it
 * allocated.
 */
const asyncFaultActuator = {
  key: ConformanceHostActions.AsyncFault.key,
  actionId: ConformanceHostActions.AsyncFault.actionId,
  fnId: ConformanceHostActions.AsyncFault.fnId,
  callDef: asyncFaultCallDef,
  fn: { exec: execAsyncFault },
  isAsync: true,
  metadata: { label: "async fault" },
} satisfies CreateHostActuatorOptions;

/**
 * `defer invert` -- asynchronous shaper reading a bit and producing a bit,
 * placed in the trailing chain of a WHEN side: its handle resolves to the
 * opposite of the bit in its signal slot exactly two ticks after its dispatch.
 * It takes no arguments and keeps no state.
 */
const deferInvertShaper = {
  key: ConformanceHostActions.DeferInvert.key,
  actionId: ConformanceHostActions.DeferInvert.actionId,
  fnId: ConformanceHostActions.DeferInvert.fnId,
  callDef: deferInvertCallDef,
  fn: { exec: execDeferInvert },
  isAsync: true,
  signature: { reads: "bit", produces: "bit" },
  metadata: { label: "defer invert" },
} satisfies CreateHostShaperOptions;

/**
 * `defer double` -- asynchronous shaper reading a number and producing a
 * number, placed after the operand it reads: its handle resolves to twice the
 * number in its signal slot, rounded at the profile's precision, exactly one
 * tick after its dispatch. It takes no arguments and keeps no state.
 */
const deferDoubleShaper = {
  key: ConformanceHostActions.DeferDouble.key,
  actionId: ConformanceHostActions.DeferDouble.actionId,
  fnId: ConformanceHostActions.DeferDouble.fnId,
  callDef: deferDoubleCallDef,
  fn: { exec: execDeferDouble },
  isAsync: true,
  signature: { reads: "value", inputType: CoreTypeIds.Number, produces: "value", outputType: CoreTypeIds.Number },
  metadata: { label: "defer double" },
} satisfies CreateHostShaperOptions;

/**
 * `read when()` -- synchronous inline sensor taking no arguments, declared to
 * read a number, returning the WHEN result a read at its position gets
 * (`getWhenResult`), so the value a tile on a WHEN side reads lands in the
 * trace's result position.
 */
const readWhenSensor = {
  key: ConformanceHostActions.ReadWhen.key,
  actionId: ConformanceHostActions.ReadWhen.actionId,
  fnId: ConformanceHostActions.ReadWhen.fnId,
  callDef: readWhenCallDef,
  fn: { exec: execWhenResult },
  isAsync: false,
  outputType: CoreTypeIds.Number,
  metadata: { label: "read when" },
} satisfies CreateHostSensorOptions;

/**
 * `hook clock()` -- synchronous inline sensor taking no arguments, returning a
 * list of numbers: the `time`, `dt` and `currentTick` its call site's
 * page-activation hook last read, followed by the three its page-deactivation
 * hook last read once that hook has run. The readings live in per-callsite host
 * state, so the clock a hook read lands in the trace's result position.
 */
const hookClockSensor = {
  key: ConformanceHostActions.HookClock.key,
  actionId: ConformanceHostActions.HookClock.actionId,
  fnId: ConformanceHostActions.HookClock.fnId,
  callDef: hookClockCallDef,
  fn: { onPageEntered: hookClockPageEntered, onPageExited: hookClockPageExited, exec: execHookClock },
  isAsync: false,
  outputType: NUMBER_LIST_TYPE_ID,
  metadata: { label: "hook clock" },
} satisfies CreateHostSensorOptions;

/**
 * The conformance host profile: the host surface every VM implements in its
 * test harness to replay the corpus. Each action, operator, type and literal
 * tile is documented in this file, on the declaration or the host function that
 * defines it.
 *
 * Nothing here reads a wall clock, a random stream, or any state outside the
 * {@link ConformanceWorld} attached to the runtime, the think ordinal and the
 * schedule-driven `time` and `dt` on the execution context, and the
 * per-callsite host state of `counter`, `hook clock` and `tally`.
 */
export function conformanceModule(): WendooModule {
  return {
    id: CONFORMANCE_MODULE_ID,
    install(api: WendooModuleApi): void {
      api.defineType({
        coreType: NativeType.Struct,
        typeId: CONFORMANCE_POINT_TYPE_ID,
        name: POINT_TYPE_NAME,
        atomId: ConformanceTypeAtomIds.Point,
        fields: List.from([
          { name: "x", typeId: CoreTypeIds.Number, fieldIndex: ConformancePointField.X },
          { name: "y", typeId: CoreTypeIds.Number, fieldIndex: ConformancePointField.Y },
        ]),
        accessors: true,
      });
      api.defineType({
        coreType: NativeType.Struct,
        typeId: CONFORMANCE_ANCHOR_TYPE_ID,
        name: ANCHOR_TYPE_NAME,
        atomId: ConformanceTypeAtomIds.Anchor,
        fields: List.from([
          { name: "x", typeId: CoreTypeIds.Number, fieldIndex: ConformanceAnchorField.X },
          { name: "y", typeId: CoreTypeIds.Number, fieldIndex: ConformanceAnchorField.Y },
          { name: "at", typeId: CONFORMANCE_POINT_TYPE_ID, fieldIndex: ConformanceAnchorField.At },
        ]),
        fieldGetter: anchorFieldGetter,
        fieldSetter: anchorFieldSetter,
        accessors: true,
      });
      api.defineType({
        coreType: NativeType.Struct,
        typeId: CONFORMANCE_TARGET_TYPE_ID,
        name: TARGET_TYPE_NAME,
        atomId: ConformanceTypeAtomIds.Target,
        fields: List.from([
          { name: "value", typeId: CoreTypeIds.Number, readOnly: true, fieldIndex: ConformanceTargetField.Value },
        ]),
        fieldGetter: targetFieldGetter,
        snapshotNative: targetSnapshotNative,
        accessors: true,
      });
      api.defineType({
        coreType: NativeType.Struct,
        typeId: CONFORMANCE_MARKER_TYPE_ID,
        name: MARKER_TYPE_NAME,
        atomId: ConformanceTypeAtomIds.Marker,
        fields: List.from([
          { name: "x", typeId: CoreTypeIds.Number, readOnly: true, fieldIndex: ConformanceMarkerField.X },
        ]),
        fieldGetter: markerFieldGetter,
        exists: markerExists,
        accessors: true,
      });
      api.defineType({
        coreType: NativeType.Struct,
        typeId: CONFORMANCE_GAUGE_TYPE_ID,
        name: GAUGE_TYPE_NAME,
        atomId: ConformanceTypeAtomIds.Gauge,
        fields: List.from([
          { name: "index", typeId: CoreTypeIds.Number, readOnly: true, fieldIndex: ConformanceGaugeField.Index },
          { name: "level", typeId: CoreTypeIds.Number, fieldIndex: ConformanceGaugeField.Level },
        ]),
        fieldGetter: gaugeFieldGetter,
        fieldSetter: gaugeFieldSetter,
        accessors: true,
      });
      api.defineType({
        coreType: NativeType.Struct,
        typeId: CONFORMANCE_RING_TYPE_ID,
        name: RING_TYPE_NAME,
        atomId: ConformanceTypeAtomIds.Ring,
        fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: ConformanceRingField.X }]),
        accessors: true,
      });
      // A field's type must be registered before the field, so `next` is added to the registered `Ring`.
      api.brainServices.runtime.types.addStructFields(
        CONFORMANCE_RING_TYPE_ID,
        List.from([{ name: "next", typeId: CONFORMANCE_RING_TYPE_ID, fieldIndex: ConformanceRingField.Next }])
      );
      api.registerTile(new BrainTileAccessorDef(CONFORMANCE_RING_TYPE_ID, "next", CONFORMANCE_RING_TYPE_ID));
      api.defineType({
        coreType: NativeType.Struct,
        typeId: CONFORMANCE_MOUNT_TYPE_ID,
        name: MOUNT_TYPE_NAME,
        atomId: ConformanceTypeAtomIds.Mount,
        fields: List.from([
          {
            name: "anchor",
            typeId: CONFORMANCE_ANCHOR_TYPE_ID,
            readOnly: true,
            fieldIndex: ConformanceMountField.Anchor,
          },
          { name: "stores", typeId: CoreTypeIds.Number, readOnly: true, fieldIndex: ConformanceMountField.Stores },
        ]),
        fieldGetter: mountFieldGetter,
        fieldSetter: mountFieldSetter,
      });
      api.defineType({
        coreType: NativeType.Struct,
        typeId: CONFORMANCE_TRAY_TYPE_ID,
        name: TRAY_TYPE_NAME,
        atomId: ConformanceTypeAtomIds.Tray,
        fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: ConformanceTrayField.X }]),
        fieldSetter: trayFieldSetter,
      });
      // The dynamic owner makes `Mode`, `Grade`, `Tone`, `Rig` and `Spot` program-local types:
      // each compiles as a type-table entry carrying its symbols or fields.
      api.brainServices.runtime.types.withOwner("dynamic", () => {
        api.defineType({
          coreType: NativeType.Struct,
          typeId: CONFORMANCE_SPOT_TYPE_ID,
          name: SPOT_TYPE_NAME,
          fields: List.from([
            { name: "x", typeId: CoreTypeIds.Number, fieldIndex: ConformanceSpotField.X },
            { name: "y", typeId: CoreTypeIds.Number, fieldIndex: ConformanceSpotField.Y },
          ]),
          accessors: true,
          zero: mkSpotZero(),
        });
        api.defineType({
          coreType: NativeType.Struct,
          typeId: CONFORMANCE_RIG_TYPE_ID,
          name: RIG_TYPE_NAME,
          fields: List.from([
            { name: "anchor", typeId: CONFORMANCE_ANCHOR_TYPE_ID, fieldIndex: ConformanceRigField.Anchor },
          ]),
          accessors: true,
        });
        api.defineType({
          coreType: NativeType.Enum,
          typeId: CONFORMANCE_MODE_TYPE_ID,
          name: MODE_TYPE_NAME,
          symbols: List.from(CONFORMANCE_MODE_SYMBOL_KEYS.map((key) => ({ key, label: key, value: key }))),
          defaultKey: CONFORMANCE_MODE_SYMBOL_KEYS[0],
        });
        api.defineType({
          coreType: NativeType.Enum,
          typeId: CONFORMANCE_GRADE_TYPE_ID,
          name: GRADE_TYPE_NAME,
          symbols: List.from(CONFORMANCE_GRADE_SYMBOLS.map(({ key, value }) => ({ key, label: key, value }))),
          defaultKey: CONFORMANCE_GRADE_SYMBOLS[0].key,
        });
        api.defineType({
          coreType: NativeType.Enum,
          typeId: CONFORMANCE_TONE_TYPE_ID,
          name: TONE_TYPE_NAME,
          symbols: List.from(CONFORMANCE_TONE_SYMBOLS.map(({ key, value }) => ({ key, label: key, value }))),
          defaultKey: CONFORMANCE_TONE_SYMBOLS[0].key,
        });
      });
      api.registerTile(
        new BrainTileLiteralDef(
          CONFORMANCE_MODE_TYPE_ID,
          { t: NativeType.Enum, typeId: CONFORMANCE_MODE_TYPE_ID, v: CONFORMANCE_MODE_LITERAL_KEY } as Value,
          {
            valueLabel: CONFORMANCE_MODE_LITERAL_KEY,
            persist: false,
            metadata: { label: CONFORMANCE_MODE_LITERAL_KEY },
          },
          api.brainServices
        )
      );
      const pointTypeDef = api.brainServices.runtime.types.get(CONFORMANCE_POINT_TYPE_ID) as StructTypeDef;
      api.registerTile(
        new BrainTileLiteralDef(
          CONFORMANCE_POINT_TYPE_ID,
          mkClosedStructValueByName(
            pointTypeDef,
            new Dict([
              ["x", mkNumberValue(CONFORMANCE_POINT_CONSTANT.x)],
              ["y", mkNumberValue(CONFORMANCE_POINT_CONSTANT.y)],
            ])
          ),
          {
            valueLabel: CONFORMANCE_POINT_LITERAL_LABEL,
            persist: false,
            metadata: { label: CONFORMANCE_POINT_LITERAL_LABEL },
          },
          api.brainServices
        )
      );
      const rigTypeDef = api.brainServices.runtime.types.get(CONFORMANCE_RIG_TYPE_ID) as StructTypeDef;
      api.registerTile(
        new BrainTileLiteralDef(
          CONFORMANCE_RIG_TYPE_ID,
          mkClosedStructValueByName(rigTypeDef, new Dict([["anchor", NIL_VALUE]])),
          {
            valueLabel: CONFORMANCE_RIG_LITERAL_LABEL,
            persist: false,
            metadata: { label: CONFORMANCE_RIG_LITERAL_LABEL },
          },
          api.brainServices
        )
      );
      api.registerTile(
        new BrainTileLiteralDef(
          CONFORMANCE_SPOT_TYPE_ID,
          mkSpotZero(),
          {
            valueLabel: CONFORMANCE_SPOT_LITERAL_LABEL,
            persist: false,
            metadata: { label: CONFORMANCE_SPOT_LITERAL_LABEL },
          },
          api.brainServices
        )
      );
      const gaugeTypeDef = api.brainServices.runtime.types.get(CONFORMANCE_GAUGE_TYPE_ID) as StructTypeDef;
      api.registerTile(
        new BrainTileLiteralDef(
          CONFORMANCE_GAUGE_TYPE_ID,
          mkClosedStructValueByName(gaugeTypeDef, new Dict([["index", mkNumberValue(CONFORMANCE_GAUGE_ONE_INDEX)]])),
          {
            valueLabel: CONFORMANCE_GAUGE_LITERAL_LABEL,
            persist: false,
            metadata: { label: CONFORMANCE_GAUGE_LITERAL_LABEL },
          },
          api.brainServices
        )
      );
      api.registerParameters([
        { id: ConformanceParameterId.Ticks, dataType: CoreTypeIds.Number, label: "ticks" },
        { id: ConformanceParameterId.Period, dataType: CoreTypeIds.Number, label: "period" },
        { id: ConformanceParameterId.Value, dataType: CoreTypeIds.Any, label: "value" },
      ]);
      api.registerHostSensor(createHostSensor(echoSensor));
      api.registerHostActuator(createHostActuator(emitActuator));
      api.registerHostActuator(createHostActuator(deferEchoActuator));
      api.registerHostActuator(createHostActuator(deferFailActuator));
      api.registerHostActuator(createHostActuator(faultActuator));
      api.registerHostSensor(createHostSensor(signalSensor));
      api.registerHostSensor(createHostSensor(counterSensor));
      api.registerHostActuator(createHostActuator(deferCancelActuator));
      api.registerHostSensor(createHostSensor(deferReadSensor));
      api.registerHostActuator(createHostActuator(emitTextActuator));
      api.registerHostActuator(createHostActuator(emitFlagActuator));
      api.registerHostActuator(createHostActuator(emitWhenActuator));
      api.registerHostSensor(createHostSensor(deferPointSensor));
      api.registerHostSensor(createHostSensor(deferAnchorSensor));
      api.registerHostSensor(createHostSensor(deferTargetSensor));
      api.registerHostActuator(createHostActuator(emitAllActuator));
      api.registerHostActuator(createHostActuator(destroyAnchorActuator));
      api.registerHostSensor(createHostSensor(notANumberSensor));
      const pointOutputs = createHostSensor(pointOutputsSensor);
      api.registerHostSensor(pointOutputs);
      for (const outputTile of buildDescriptorOutputTiles(pointOutputs.descriptor.outputs ?? [])) {
        api.registerTile(outputTile);
      }
      api.registerHostSensor(createHostSensor(markerSensor));
      api.registerHostSensor(createHostSensor(ringSensor));
      api.registerHostSensor(createHostSensor(anyZeroSensor));
      api.registerHostSensor(createHostSensor(anyNotANumberSensor));
      api.registerHostSensor(createHostSensor(anyFalseSensor));
      api.registerHostSensor(createHostSensor(anyEmptyTextSensor));
      api.brainServices.runtime.types.instantiate("List", List.from([CoreTypeIds.Number]));
      api.registerHostSensor(createHostSensor(emptyListSensor));
      api.registerHostShaper(createHostShaper(deferInvertShaper));
      api.registerHostShaper(createHostShaper(deferDoubleShaper));
      api.registerHostSensor(createHostSensor(readWhenSensor));
      api.registerHostSensor(createHostSensor(hookClockSensor));
      registerBytecodeActuator(api, slowTileArtifact(), slowTileCallDef, "slow tile");
      api.registerFunction({
        id: ConformanceHostFunctions.Tally.fnId,
        name: ConformanceHostFunctions.Tally.name,
        isAsync: false,
        fn: { exec: execTally },
        callDef: tallyCallDef,
      });
      registerBytecodeActuator(api, tallyTileArtifact(), tallyTileCallDef, "tally tile");
      registerBytecodeActuator(api, receiverTileArtifact(), receiverTileCallDef, "receiver tile");
      registerBytecodeSensor(api, replaceNextArtifact(), replaceNextCallDef, CoreTypeIds.Number, "replace next");
      registerBytecodeActuator(api, storeBackHookedArtifact(), storeBackCallDef, "store back hooked");
      registerBytecodeActuator(api, storeBackUnhookedArtifact(), storeBackCallDef, "store back unhooked");
      registerBytecodeActuator(api, storeBackReadOnlyArtifact(), storeBackCallDef, "store back read-only");
      registerBytecodeActuator(api, storeBackRejectedArtifact(), storeBackCallDef, "store back rejected");
      registerBytecodeActuator(
        api,
        storeBackReadOnlyRejectedArtifact(),
        storeBackCallDef,
        "store back read-only rejected"
      );
      registerBytecodeActuator(api, storeBackNumberNameArtifact(), storeBackCallDef, "store back number name");
      registerBytecodeActuator(api, enumValuesArtifact(), enumValuesCallDef, "enum values");
      api.registerOperator({
        spec: {
          id: ConformanceOperators.DeferAdd.opId,
          parse: { fixity: "infix", precedence: DEFER_ADD_PRECEDENCE, assoc: "left" },
        },
        overloads: [
          {
            argTypes: [CoreTypeIds.Number, CoreTypeIds.Number],
            resultType: CoreTypeIds.Number,
            fnId: ConformanceOperators.DeferAdd.fnId,
            fn: { exec: execDeferAdd },
            isAsync: true,
          },
        ],
      });
      api.registerTile(
        new BrainTileOperatorDef(
          ConformanceOperators.DeferAdd.opId,
          { placement: TilePlacement.EitherSide, metadata: { label: "defer plus" } },
          api.brainServices
        )
      );
      api.registerOperator({
        spec: {
          id: ConformanceOperators.PointAdd.opId,
          parse: { fixity: "infix", precedence: POINT_ADD_PRECEDENCE, assoc: "left" },
        },
        overloads: [
          {
            argTypes: [CONFORMANCE_POINT_TYPE_ID, CONFORMANCE_POINT_TYPE_ID],
            resultType: CONFORMANCE_POINT_TYPE_ID,
            fnId: ConformanceOperators.PointAdd.fnId,
            fn: { exec: execPointAdd },
            isAsync: false,
          },
        ],
      });
      api.registerTile(
        new BrainTileOperatorDef(
          ConformanceOperators.PointAdd.opId,
          { placement: TilePlacement.EitherSide, metadata: { label: "point plus" } },
          api.brainServices
        )
      );
      api.brainServices.edit.operatorOverloads.binary(
        ConformanceOperatorOverloads.PointEqual.opId,
        CONFORMANCE_POINT_TYPE_ID,
        CONFORMANCE_POINT_TYPE_ID,
        CoreTypeIds.Boolean,
        ConformanceOperatorOverloads.PointEqual.fnId,
        { exec: execPointEqual },
        false
      );
      api.registerOperator({
        spec: {
          id: ConformanceOperators.DeferFault.opId,
          parse: { fixity: "infix", precedence: DEFER_FAULT_PRECEDENCE, assoc: "left" },
        },
        overloads: [
          {
            argTypes: [CoreTypeIds.Number, CoreTypeIds.Number],
            resultType: CoreTypeIds.Number,
            fnId: ConformanceOperators.DeferFault.fnId,
            fn: { exec: execDeferFault },
            isAsync: true,
          },
        ],
      });
      api.registerTile(
        new BrainTileOperatorDef(
          ConformanceOperators.DeferFault.opId,
          { placement: TilePlacement.EitherSide, metadata: { label: "defer fault" } },
          api.brainServices
        )
      );
      api.registerHostActuator(createHostActuator(asyncFaultActuator));
    },
  };
}

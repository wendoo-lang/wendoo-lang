/**
 * Stable numeric id declarations for the host-function and host-action
 * registries.
 *
 * Every host function and host action registers under a required,
 * author-assigned numeric id declared as an explicitly-valued enum member.
 * Serialized programs record these ids verbatim, so an id, once assigned,
 * is permanent: never change it and never reuse it. Removing an entry
 * leaves a gap forever.
 *
 * The shared `HOST_CALL` funcId space is partitioned by owner:
 *
 * - core owns `[0, TARGET_FUNC_ID_BASE)`
 * - the active target owns `[TARGET_FUNC_ID_BASE, ...)`
 *
 * The host-action id space partitions the same way at
 * `TARGET_ACTION_ID_BASE`.
 *
 * The type-atom id space partitions at `TARGET_TYPE_ATOM_BASE`, also with no
 * dynamic region: program-local (user) types carry no atom id and are
 * identified per program instead.
 *
 * Ids 0-127 encode as 1-byte var-uints in the binary program form; keep the
 * hottest core operators there.
 */

/** First funcId owned by the active target; core funcIds are below this. */
export const TARGET_FUNC_ID_BASE = 1024;

/** First host-action id owned by the active target; core action ids are below this. */
export const TARGET_ACTION_ID_BASE = 1024;

/** First type-atom id owned by a target; core type atoms are below this. Each target's atoms are dense from here, disambiguated across targets by the program's device profile id. */
export const TARGET_TYPE_ATOM_BASE = 1024;

/**
 * First type-atom id of the shared tier: nominal types common to every target
 * (e.g. `Image`), dense from here. Above every target's own atom range, so
 * shared atoms are identified independently of any target.
 */
export const SHARED_TYPE_ATOM_BASE = 2048;

/**
 * Stable type-atom ids of the core nominal types: the scalar types, the named
 * core list type, and the built-in context structs. Every nominal type a
 * core or target module registers carries one of these author-assigned ids;
 * serialized programs reference nominal types by atom id, so an id, once
 * assigned, is permanent: never change it and never reuse it. Append new
 * members at the next free id.
 *
 * For an enum type registered with an atom id, the declared symbol-list
 * order is ABI: enum values serialize as ordinals into that list, so the
 * symbol list is append-only -- never reorder or remove a symbol of a
 * registered core/target enum.
 */
export enum CoreTypeAtomId {
  Void = 0,
  Nil = 1,
  Boolean = 2,
  Number = 3,
  String = 4,
  Any = 5,
  Function = 6,
  AnyList = 7,
  BrainContext = 8,
  EngineContext = 9,
  RuleContext = 10,
  Context = 11,
  Buffer = 12,
}

/**
 * Owner of a registration scope: which partition of the id space the
 * registering code is allowed to assign ids from.
 */
export type StableIdOwner = "core" | "target" | "dynamic";

/**
 * Stable funcIds of the core host functions: operator overloads,
 * conversions, builtins, context methods, the function entries of the
 * sensors, actuators and shapers, and the functions compiled rules call.
 * Append new members at the next free id; never renumber.
 */
export enum CoreFuncId {
  OpAndBoolean = 0,
  OpOrBoolean = 1,
  OpNotBoolean = 2,
  OpAddNumber = 3,
  OpSubtractNumber = 4,
  OpMultiplyNumber = 5,
  OpDivideNumber = 6,
  OpModuloNumber = 7,
  OpPowerNumber = 8,
  OpNegateNumber = 9,
  OpBitwiseAndNumber = 10,
  OpBitwiseOrNumber = 11,
  OpBitwiseXorNumber = 12,
  OpBitwiseNotNumber = 13,
  OpLeftShiftNumber = 14,
  OpRightShiftNumber = 15,
  OpEqualToBoolean = 16,
  OpNotEqualToBoolean = 17,
  OpEqualToNumber = 18,
  OpNotEqualToNumber = 19,
  OpLessThanNumber = 20,
  OpLessThanOrEqualToNumber = 21,
  OpGreaterThanNumber = 22,
  OpGreaterThanOrEqualToNumber = 23,
  OpAddString = 24,
  OpEqualToString = 25,
  OpNotEqualToString = 26,
  OpEqualToNil = 27,
  OpNotEqualToNil = 28,
  OpNotNil = 29,
  OpEqualToNumberNil = 30,
  OpEqualToNilNumber = 31,
  OpNotEqualToNumberNil = 32,
  OpNotEqualToNilNumber = 33,
  OpEqualToBooleanNil = 34,
  OpEqualToNilBoolean = 35,
  OpNotEqualToBooleanNil = 36,
  OpNotEqualToNilBoolean = 37,
  OpEqualToStringNil = 38,
  OpEqualToNilString = 39,
  OpNotEqualToStringNil = 40,
  OpNotEqualToNilString = 41,
  ConvNumberToString = 42,
  ConvStringToNumber = 43,
  ConvNumberToBoolean = 44,
  ConvBooleanToNumber = 45,
  ConvStringToBoolean = 46,
  ConvBooleanToString = 47,
  BrainContextGetVariable = 48,
  BrainContextSetVariable = 49,
  RuleContextGetVariable = 50,
  RuleContextSetVariable = 51,
  SensorRandom = 52,
  SensorOnPageEntered = 53,
  SensorTimeout = 54,
  SensorCurrentPage = 55,
  SensorPreviousPage = 56,
  ActuatorSwitchPage = 57,
  ActuatorRestartPage = 58,
  ActuatorYield = 59,
  ListGet = 60,
  StringGet = 61,
  MapKeys = 62,
  MapValues = 63,
  MapSize = 64,
  MapClear = 65,
  MathAbs = 66,
  MathAcos = 67,
  MathAsin = 68,
  MathAtan = 69,
  MathAtan2 = 70,
  MathCeil = 71,
  MathCos = 72,
  MathExp = 73,
  MathFloor = 74,
  MathLog = 75,
  MathMax = 76,
  MathMin = 77,
  MathPow = 78,
  MathRandom = 79,
  MathRound = 80,
  MathSin = 81,
  MathSqrt = 82,
  MathTan = 83,
  StrLength = 84,
  StrCharAt = 85,
  StrCharCodeAt = 86,
  StrIndexOf = 87,
  StrLastIndexOf = 88,
  StrSlice = 89,
  StrSubstring = 90,
  StrToLowerCase = 91,
  StrToUpperCase = 92,
  StrTrim = 93,
  StrSplit = 94,
  StrConcat = 95,
  BufferFrom = 96,
  BufferFromHex = 97,
  BufferFromString = 98,
  BufferLength = 99,
  BufferGet = 100,
  ContextGetWhenResult = 101,
  OpEqualToEnum = 102,
  OpNotEqualToEnum = 103,
  ConvEnumToString = 104,
  ConvEnumToNumber = 105,
  SensorOtherwise = 106,
  SensorRuleTrigger = 107,
  ShaperOnce = 108,
  /** Sets the running rule's WHEN result to its one argument; only compiled rules call it. */
  ContextSetWhenResult = 109,
  ShaperThreshold = 110,
  ShaperCount = 111,
  ShaperInvert = 112,
  ShaperLatch = 113,
  ShaperToggle = 114,
  ShaperNth = 115,
  ShaperSustained = 116,
  ShaperLinger = 117,
  ShaperCooldown = 118,
  ShaperMapped = 119,
  ShaperChanged = 120,
  ShaperSmoothed = 121,
  ShaperRamp = 122,
  /**
   * Gives an enum member's declared value, or a number or string operand, as it
   * is, a number at the profile precision.
   */
  ConvEnumToValue = 123,
}

/**
 * Identity bundle for one host action: its string key (the build-time
 * authoring identity, used for registry keys, function names, and tile ids)
 * and its stable numeric ids (the device-ABI dispatch identity).
 */
export interface HostActionIds {
  /** Action key: registry key, host-function name, and tile-id basis. */
  readonly key: string;
  /** Stable host-action id; the `HOST_ACTION_CALL` operand. */
  readonly actionId: number;
  /** Stable funcId of the action's host function. */
  readonly fnId: number;
}

/**
 * Identity records of the core sensors, actuators and shapers, one per host action.
 * The record is the single declaration of each action's key and action id;
 * `fnId` references the action's {@link CoreFuncId} member. Action ids are
 * permanent once assigned: append new records at the next free action id and
 * never renumber or reuse one.
 */
export const CoreHostActions = {
  SwitchPage: { key: "switch-page", actionId: 0, fnId: CoreFuncId.ActuatorSwitchPage },
  RestartPage: { key: "restart-page", actionId: 1, fnId: CoreFuncId.ActuatorRestartPage },
  Yield: { key: "yield", actionId: 2, fnId: CoreFuncId.ActuatorYield },
  Random: { key: "random", actionId: 3, fnId: CoreFuncId.SensorRandom },
  OnPageEntered: { key: "on-page-entered", actionId: 4, fnId: CoreFuncId.SensorOnPageEntered },
  Timeout: { key: "sensor.timeout", actionId: 5, fnId: CoreFuncId.SensorTimeout },
  CurrentPage: { key: "current-page", actionId: 6, fnId: CoreFuncId.SensorCurrentPage },
  PreviousPage: { key: "previous-page", actionId: 7, fnId: CoreFuncId.SensorPreviousPage },
  Otherwise: { key: "otherwise", actionId: 8, fnId: CoreFuncId.SensorOtherwise },
  RuleTrigger: { key: "rule-trigger", actionId: 9, fnId: CoreFuncId.SensorRuleTrigger },
  Once: { key: "once", actionId: 10, fnId: CoreFuncId.ShaperOnce },
  Threshold: { key: "threshold", actionId: 11, fnId: CoreFuncId.ShaperThreshold },
  Count: { key: "count", actionId: 12, fnId: CoreFuncId.ShaperCount },
  Invert: { key: "invert", actionId: 13, fnId: CoreFuncId.ShaperInvert },
  Latch: { key: "latch", actionId: 14, fnId: CoreFuncId.ShaperLatch },
  Toggle: { key: "toggle", actionId: 15, fnId: CoreFuncId.ShaperToggle },
  Nth: { key: "nth", actionId: 16, fnId: CoreFuncId.ShaperNth },
  Sustained: { key: "sustained", actionId: 17, fnId: CoreFuncId.ShaperSustained },
  Linger: { key: "linger", actionId: 18, fnId: CoreFuncId.ShaperLinger },
  Cooldown: { key: "cooldown", actionId: 19, fnId: CoreFuncId.ShaperCooldown },
  Mapped: { key: "mapped", actionId: 20, fnId: CoreFuncId.ShaperMapped },
  Changed: { key: "changed", actionId: 21, fnId: CoreFuncId.ShaperChanged },
  Smoothed: { key: "smoothed", actionId: 22, fnId: CoreFuncId.ShaperSmoothed },
  Ramp: { key: "ramp", actionId: 23, fnId: CoreFuncId.ShaperRamp },
} as const satisfies Record<string, HostActionIds>;

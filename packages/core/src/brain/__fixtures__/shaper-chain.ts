/**
 * The fixture the trailing-chain specs build brains from: sensors, actuators
 * and shapers registered on one set of test services, and the means to build
 * a brain with the pipeline and run it on the VM a think at a time. Spec files
 * import this module by relative path; no build compiles it.
 *
 * The sensors read `input[now]`, the value staged for the think being run,
 * where `null` reads as nothing (nil):
 * - `src`: a Number sensor; `srcP`: the same, presence-gated; `head`: the
 *   same, head-only; `pos`: a `ChainPoint` struct reading `{x: input}`, or
 *   nothing; `prov`: a Boolean sensor reading true that writes the Number
 *   output `level` (its output tile `level`) with the staged value.
 * - `par`: a Number sensor reading 77; `none`: a Number sensor reading nil.
 * - `word`: a String sensor reading the staged number as text, or nothing;
 *   `mood`: a sensor of the enum `ChainMood` reading `calm` for a staged 0
 *   and `cross` for any other number, or nothing; `flag`: a Boolean sensor
 *   reading whether the staged number is other than 0, or nothing.
 * - `sens`: a Number sensor taking an optional bare number, reading ten
 *   times it, or 0 when none is placed.
 *
 * The actuators `rec`, `child`, `needNum`, `needPoint` and `needText` log
 * `<name>=<the WHEN result they read>`; the last three declare
 * `consumesWhenResult` of Number, `ChainPoint` and String. The actuator `set`
 * takes an optional bare number and logs `set=<its value>`.
 *
 * The shapers, each on a host binding:
 * - core's: `once` (bit to bit, true on a rising edge), `count` (bit to Number,
 *   the rising edges since its page was entered), `threshold` (Number to
 *   Boolean, with hysteresis between the numbers of its parameters `above` and
 *   `below`), `latch` (bit to bit, true from the first true bit on), `toggle`
 *   (bit to bit, a held bit flipped on each rising edge), `nth` (bit to bit,
 *   true on every n-th rising edge, its optional bare number n, 2 when none is
 *   placed), `sustained` (bit to bit, true once the bit has been true without a
 *   break for its optional bare number of seconds, 1 when none is placed),
 *   `linger` (bit to bit, true while the bit is true and for its number of
 *   seconds after), `cooldown` (bit to bit, true on a true bit at most once per
 *   its number of seconds), `invert` (bit to bit, the bit inverted, keeping
 *   no state), `mapped` (Number to Number, a linear remap keeping no state, with
 *   its parameters `from`, `inTo`, `as` and `outTo`, the last two valid only
 *   after `inTo`), and `changed` (a number, Boolean, string or enum value to
 *   Boolean, true on a sample that differs from the one before, with its
 *   parameter `byAmount`, core's `by`), `smoothed` (Number to Number, moving
 *   in a straight line to its input over its optional bare number of seconds,
 *   0.5 when none is placed) and `ramp` (bit to Number, from 0 to 1 over its
 *   number of seconds while the bit is true, 1 when none is placed). `once`,
 *   `count`, `threshold`, `latch`, `toggle`, `nth`, `sustained`, `linger`,
 *   `cooldown`, `changed`, `smoothed` and `ramp` each reset their state when
 *   their page is entered from another, and the timing shapers, `smoothed` and
 *   `ramp` read the think time, which `RunStaging.times` stages;
 * - bit to bit: `inv` (the bit inverted, as core's `invert` is),
 *   `slow` (asynchronous, hands its bit on when `settle` runs), `gate` (takes
 *   an optional bare number, the number parameter `by` and the modifier
 *   `strict`; logs `gate(<slots>)` and hands its bit on), `need` (requires a
 *   bare number; hands its bit on);
 * - bit to Number: `bitNumber`, 1 for a true bit and 0 for a false one;
 * - Number to Number: `smooth`, its value handed on; `plus` (an optional bare
 *   number and the number parameter `by`; logs `plus(<slots>)` and gives the
 *   value plus the bare number, 1 when none is placed, plus `by`'s value);
 *   `sum`, the running total of the values it was handed at its call site,
 *   which entering its page does not clear;
 *   `slowV` (asynchronous; logs `slowV(<value>)` and hands the value on when
 *   `settle` runs);
 * - Number to Boolean: `big`, true when the value is at least `by`'s value,
 *   3 when none is placed; `bigN`, the same declared with a nullable Boolean
 *   output.
 * Two bytecode-backed shapers hand on what they read: `pass`, bit to bit, and
 * `passV`, Number to Number.
 *
 * `addWhenSideReaders` registers three more tiles, which log
 * `<name>=<the WHEN result they read>` where they run, for a read on a WHEN
 * side: the Number sensor `peekS`, reading 1; the shapers `peekV`, Number to
 * Number, and `peekB`, bit to bit, each handing on what it reads. They are
 * registered only on that call, so a fixture that never makes it, as the tile
 * picker's specs do not, holds none of them in its catalog.
 */

import { BitSet, Dict, List, type ReadonlyList } from "@wendoo/core";
import { CoreCapabilityBits, type IBrainTileDef, type ITileCatalog, type RuleTriggerMode } from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { type BrainBuildResult, runBrainLinkPipeline } from "@wendoo/core/brain/compiler";
import { BrainDef, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import {
  BrainTileActuatorDef,
  BrainTileModifierDef,
  type BrainTileOutputDef,
  BrainTileParameterDef,
  BrainTileSensorDef,
  BrainTileShaperDef,
  buildDescriptorOutputTiles,
} from "@wendoo/core/brain/tiles";
import {
  type ActionDescriptor,
  type AsyncHandle,
  type BrainActionCallSpec,
  BrainRuntime,
  BYTECODE_VERSION,
  bag,
  CoreHostActions,
  CoreParameterId,
  CoreTypeIds,
  type ExecutionContext,
  FALSE_VALUE,
  getCallSiteState,
  getWhenResult,
  type HostActionBinding,
  mkCallDef,
  mkClosedStructValueByName,
  mkNumberValue,
  mkParameterTileId,
  mkShaperActionDescriptor,
  mkShaperCallDef,
  mkShaperTileId,
  mkStringValue,
  mod,
  NativeType,
  NIL_VALUE,
  Op,
  optional,
  type ProfileNumerics,
  type ProgramArtifact,
  param,
  type RuleWhenGateEvent,
  type ShaperSignature,
  type StructTypeDef,
  type StructValue,
  setCallSiteState,
  setSensorOutput,
  TRUE_VALUE,
  type TypeId,
  type Value,
  type VmEvents,
  VOID_VALUE,
} from "@wendoo/core/runtime";

/** What one think of a run observed. */
export interface ThinkObservation {
  /** What the recording actuators logged on this think, in order. */
  readonly log: string[];
  /** The gates of the rule under study on this think: `F` or `-`, then the value the gate read. */
  readonly gates: string[];
}

/** A brain to build: its rules on its pages, each rule a WHEN and a DO tile list, with children and a trigger. */
export interface RuleSpec {
  readonly when: readonly IBrainTileDef[];
  readonly do?: readonly IBrainTileDef[];
  readonly trigger?: RuleTriggerMode;
  readonly children?: readonly RuleSpec[];
  /** Marks the rule whose gates `ThinkObservation.gates` records. */
  readonly studied?: true;
}

/** How a run is staged: what is staged per think, and the thinks before which the page changes or restarts. */
export interface RunStaging {
  /** The value staged for each think; the run has one think per entry. */
  readonly input: readonly (number | null)[];
  /** Page index to change to before the think of the same index runs. */
  readonly pageAt?: Readonly<Record<number, number>>;
  /** Thinks before which the page restarts. */
  readonly restartAt?: readonly number[];
  /** The time, in milliseconds, of each think; absent, the thinks are 16 ms apart from 16 on. */
  readonly times?: readonly number[];
}

/** The tiles `ShaperChainFixture.addWhenSideReaders` registers. */
export interface WhenSideReaders {
  readonly peekS: IBrainTileDef;
  readonly peekV: BrainTileShaperDef;
  readonly peekB: BrainTileShaperDef;
}

/** The fixture: its tiles, its staging, and the build and run helpers. */
export interface ShaperChainFixture {
  readonly services: ReturnType<typeof __test__createBrainServices>;
  readonly catalogs: ReadonlyList<ITileCatalog>;
  readonly tiles: {
    readonly src: IBrainTileDef;
    readonly srcP: IBrainTileDef;
    readonly head: IBrainTileDef;
    readonly pos: IBrainTileDef;
    readonly prov: IBrainTileDef;
    readonly level: IBrainTileDef;
    readonly par: IBrainTileDef;
    readonly none: IBrainTileDef;
    readonly word: IBrainTileDef;
    readonly mood: IBrainTileDef;
    readonly flag: IBrainTileDef;
    readonly sens: IBrainTileDef;
    readonly rec: IBrainTileDef;
    readonly child: IBrainTileDef;
    readonly needNum: IBrainTileDef;
    readonly needPoint: IBrainTileDef;
    readonly needText: IBrainTileDef;
    readonly set: IBrainTileDef;
    readonly once: BrainTileShaperDef;
    readonly count: BrainTileShaperDef;
    readonly threshold: BrainTileShaperDef;
    readonly invert: BrainTileShaperDef;
    readonly latch: BrainTileShaperDef;
    readonly toggle: BrainTileShaperDef;
    readonly nth: BrainTileShaperDef;
    readonly sustained: BrainTileShaperDef;
    readonly linger: BrainTileShaperDef;
    readonly cooldown: BrainTileShaperDef;
    readonly mapped: BrainTileShaperDef;
    readonly changed: BrainTileShaperDef;
    readonly smoothed: BrainTileShaperDef;
    readonly ramp: BrainTileShaperDef;
    readonly above: IBrainTileDef;
    readonly below: IBrainTileDef;
    readonly from: IBrainTileDef;
    readonly inTo: IBrainTileDef;
    readonly as: IBrainTileDef;
    readonly outTo: IBrainTileDef;
    readonly byAmount: IBrainTileDef;
    readonly inv: BrainTileShaperDef;
    readonly slow: BrainTileShaperDef;
    readonly gate: BrainTileShaperDef;
    readonly need: BrainTileShaperDef;
    readonly bitNumber: BrainTileShaperDef;
    readonly smooth: BrainTileShaperDef;
    readonly plus: BrainTileShaperDef;
    readonly sum: BrainTileShaperDef;
    readonly slowV: BrainTileShaperDef;
    readonly big: BrainTileShaperDef;
    readonly bigN: BrainTileShaperDef;
    readonly pass: BrainTileShaperDef;
    readonly passV: BrainTileShaperDef;
    readonly by: IBrainTileDef;
    readonly strict: IBrainTileDef;
  };
  /** The struct type `pos` reads. */
  readonly pointTypeId: TypeId;
  /** The enum type `mood` reads. */
  readonly moodTypeId: TypeId;
  /** Register `peekS`, `peekV` and `peekB` (see the header) on this fixture and return them. */
  addWhenSideReaders(): WhenSideReaders;
  /** Build the brain whose pages hold `pages`' rules with the pipeline. */
  build(pages: readonly (readonly RuleSpec[])[]): { brain: BrainDef; built: BrainBuildResult };
  /** Build `pages` and run them as `staging` says, one observation per think. Throws when the build fails. */
  run(pages: readonly (readonly RuleSpec[])[], staging: RunStaging): ThinkObservation[];
}

const kByParameterId = "shaper-chain.by";
const kStrictModifierId = "shaper-chain.strict";

/** Create the fixture on fresh test services, whose core components compute by `numerics` (f64 by default). */
export function createShaperChainFixture(numerics?: ProfileNumerics): ShaperChainFixture {
  const services = __test__createBrainServices({ numerics });
  const catalogs = List.from<ITileCatalog>([services.edit.tiles]);
  let nextId = 0;
  let input: readonly (number | null)[] = [];
  let now = 0;
  let log: string[] = [];
  let pending: (() => void)[] = [];

  const pointTypeId = services.runtime.types.addStructType("ChainPoint", {
    atomId: 2311,
    fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
  });
  const staged = (): Value => {
    const v = input[now];
    return v === null || v === undefined ? NIL_VALUE : mkNumberValue(v);
  };
  const show = (v: Value): string => {
    if (v.t === NativeType.Nil) return "nil";
    if (v.t === NativeType.Boolean || v.t === NativeType.Number) return String(v.v);
    if (v.t === NativeType.Struct) return `point(${show((v as StructValue).v?.get(0) ?? NIL_VALUE)})`;
    return `t${v.t}`;
  };

  const register = (
    binding: Omit<HostActionBinding, "id" | "binding">,
    fnExec: HostActionBinding["execSync"] | HostActionBinding["execAsync"]
  ): number => {
    const id = 9000 + nextId++;
    const descriptor = binding.descriptor;
    services.runtime.functions.register(
      19000 + id,
      descriptor.key,
      descriptor.isAsync,
      { exec: fnExec } as never,
      descriptor.callDef
    );
    services.runtime.actions.register({ ...binding, binding: "host", id });
    return id;
  };

  const sensor = (
    key: string,
    outputType: TypeId,
    exec: (ctx: ExecutionContext, args: ReadonlyList<Value>) => Value,
    opts: { presence?: true; headOnly?: true; outputs?: ActionDescriptor["outputs"]; spec?: BrainActionCallSpec } = {}
  ): BrainTileSensorDef => {
    const callDef = mkCallDef(opts.spec ?? bag());
    const descriptor: ActionDescriptor = {
      key,
      kind: "sensor",
      callDef,
      isAsync: false,
      outputType,
      outputs: opts.outputs,
    };
    register({ descriptor, execSync: exec }, exec);
    const tile = new BrainTileSensorDef(key, descriptor, {
      headOnly: opts.headOnly,
      capabilities: opts.presence ? new BitSet().set(CoreCapabilityBits.PresenceGated) : undefined,
    });
    services.edit.tiles.registerTileDef(tile);
    return tile;
  };

  const recorder = (key: string, consumes?: TypeId): BrainTileActuatorDef => {
    const callDef = mkCallDef(bag());
    const descriptor: ActionDescriptor = { key, kind: "actuator", callDef, isAsync: false };
    const exec = (ctx: ExecutionContext): Value => {
      log.push(`${key}=${show(getWhenResult(ctx))}`);
      return VOID_VALUE;
    };
    register({ descriptor, execSync: exec }, exec);
    const tile = new BrainTileActuatorDef(key, descriptor, { consumesWhenResult: consumes });
    services.edit.tiles.registerTileDef(tile);
    return tile;
  };

  const bitOf = (v: Value): boolean => v.t === NativeType.Boolean && v.v;
  const shaper = (
    key: string,
    signature: ShaperSignature,
    spec: BrainActionCallSpec,
    exec: (ctx: ExecutionContext, args: ReadonlyList<Value>) => Value
  ): BrainTileShaperDef => {
    const callDef = mkShaperCallDef(spec);
    const descriptor = mkShaperActionDescriptor({ id: 0, name: key, callDef, isAsync: false, fn: { exec } }, signature);
    register({ descriptor, execSync: exec }, exec);
    const tile = new BrainTileShaperDef(key, descriptor);
    services.edit.tiles.registerTileDef(tile);
    return tile;
  };
  const bitToBit: ShaperSignature = { reads: "bit", produces: "bit" };

  const src = sensor("src", CoreTypeIds.Number, staged);
  const srcP = sensor("srcP", CoreTypeIds.Number, staged, { presence: true });
  const head = sensor("head", CoreTypeIds.Number, staged, { headOnly: true });
  const pos = sensor("pos", pointTypeId, () => {
    const v = staged();
    if (v.t === NativeType.Nil) return NIL_VALUE;
    const typeDef = services.runtime.types.get(pointTypeId) as StructTypeDef;
    return mkClosedStructValueByName(typeDef, new Dict<string, Value>([["x", v]]));
  });
  const levelOutputs = [{ name: "level", type: CoreTypeIds.Number, label: "level" }];
  const prov = sensor(
    "prov",
    CoreTypeIds.Boolean,
    (ctx) => {
      setSensorOutput(ctx, CoreTypeIds.Number, "level", staged());
      return TRUE_VALUE;
    },
    { outputs: levelOutputs }
  );
  const level: BrainTileOutputDef = buildDescriptorOutputTiles(levelOutputs)[0];
  services.edit.tiles.registerTileDef(level);
  const par = sensor("par", CoreTypeIds.Number, () => mkNumberValue(77));
  const none = sensor("none", CoreTypeIds.Number, () => NIL_VALUE);
  const moodTypeId = services.runtime.types.addEnumType("ChainMood", {
    atomId: 2312,
    symbols: List.from([
      { key: "calm", label: "calm", value: "calm" },
      { key: "cross", label: "cross", value: "cross" },
    ]),
    defaultKey: "calm",
  });
  const stagedOr = (read: (v: number) => Value) => (): Value => {
    const v = input[now];
    return v === null || v === undefined ? NIL_VALUE : read(v);
  };
  const word = sensor(
    "word",
    CoreTypeIds.String,
    stagedOr((v) => mkStringValue(String(v)))
  );
  const mood = sensor(
    "mood",
    moodTypeId,
    stagedOr((v) => ({ t: NativeType.Enum, typeId: moodTypeId, v: v === 0 ? "calm" : "cross" }))
  );
  const flag = sensor(
    "flag",
    CoreTypeIds.Boolean,
    stagedOr((v) => (v !== 0 ? TRUE_VALUE : FALSE_VALUE))
  );
  const bareNumber = () => optional(param(CoreParameterId.AnonymousNumber, { anonymous: true }));
  const numberOf = (v: Value | undefined, otherwise: number): number => (v?.t === NativeType.Number ? v.v : otherwise);
  const sens = sensor("sens", CoreTypeIds.Number, (_ctx, args) => mkNumberValue(10 * numberOf(args.get(0), 0)), {
    spec: bag(bareNumber()),
  });

  const rec = recorder("rec");
  const child = recorder("child");
  const needNum = recorder("needNum", CoreTypeIds.Number);
  const needPoint = recorder("needPoint", pointTypeId);
  const needText = recorder("needText", CoreTypeIds.String);
  const setCallDef = mkCallDef(bag(bareNumber()));
  const setExec = (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
    log.push(`set=${show(args.get(0))}`);
    return VOID_VALUE;
  };
  const setDescriptor: ActionDescriptor = { key: "set", kind: "actuator", callDef: setCallDef, isAsync: false };
  register({ descriptor: setDescriptor, execSync: setExec }, setExec);
  const set = new BrainTileActuatorDef("set", setDescriptor);
  services.edit.tiles.registerTileDef(set);

  const by = new BrainTileParameterDef(kByParameterId, CoreTypeIds.Number);
  services.edit.tiles.registerTileDef(by);
  const strict = new BrainTileModifierDef(kStrictModifierId, {});
  services.edit.tiles.registerTileDef(strict);

  const coreShaper = (key: string) => services.edit.tiles.get(mkShaperTileId(key)) as BrainTileShaperDef;
  const once = coreShaper(CoreHostActions.Once.key);
  const count = coreShaper(CoreHostActions.Count.key);
  const threshold = coreShaper(CoreHostActions.Threshold.key);
  const invert = coreShaper(CoreHostActions.Invert.key);
  const latch = coreShaper(CoreHostActions.Latch.key);
  const toggle = coreShaper(CoreHostActions.Toggle.key);
  const nth = coreShaper(CoreHostActions.Nth.key);
  const sustained = coreShaper(CoreHostActions.Sustained.key);
  const linger = coreShaper(CoreHostActions.Linger.key);
  const cooldown = coreShaper(CoreHostActions.Cooldown.key);
  const mapped = coreShaper(CoreHostActions.Mapped.key);
  const changed = coreShaper(CoreHostActions.Changed.key);
  const smoothed = coreShaper(CoreHostActions.Smoothed.key);
  const ramp = coreShaper(CoreHostActions.Ramp.key);
  const coreParameter = (id: CoreParameterId) => services.edit.tiles.get(mkParameterTileId(id))!;
  const above = coreParameter(CoreParameterId.Above);
  const below = coreParameter(CoreParameterId.Below);
  const from = coreParameter(CoreParameterId.From);
  const inTo = coreParameter(CoreParameterId.InputTo);
  const as = coreParameter(CoreParameterId.As);
  const outTo = coreParameter(CoreParameterId.OutputTo);
  const byAmount = coreParameter(CoreParameterId.By);
  const inv = shaper("inv", bitToBit, bag(), (_ctx, args) => (bitOf(args.get(0)) ? FALSE_VALUE : TRUE_VALUE));
  const gate = shaper(
    "gate",
    bitToBit,
    bag(
      optional(param(CoreParameterId.AnonymousNumber, { anonymous: true })),
      optional(param(kByParameterId)),
      optional(mod(kStrictModifierId))
    ),
    (_ctx, args) => {
      const slots: string[] = [];
      for (let i = 0; i < args.size(); i++) slots.push(show(args.get(i)));
      log.push(`gate(${slots.join(",")})`);
      return bitOf(args.get(0)) ? TRUE_VALUE : FALSE_VALUE;
    }
  );
  const need = shaper(
    "need",
    bitToBit,
    bag(param(CoreParameterId.AnonymousNumber, { anonymous: true })),
    (_ctx, args) => args.get(0)
  );
  const bitNumber = shaper(
    "bitNumber",
    { reads: "bit", produces: "value", outputType: CoreTypeIds.Number },
    bag(),
    (_ctx, args) => mkNumberValue(bitOf(args.get(0)) ? 1 : 0)
  );
  const numberToNumber: ShaperSignature = {
    reads: "value",
    inputType: CoreTypeIds.Number,
    produces: "value",
    outputType: CoreTypeIds.Number,
  };
  const smooth = shaper("smooth", numberToNumber, bag(), (_ctx, args) => args.get(0));
  const plus = shaper("plus", numberToNumber, bag(bareNumber(), optional(param(kByParameterId))), (_ctx, args) => {
    const slots: string[] = [];
    for (let i = 0; i < args.size(); i++) slots.push(show(args.get(i)));
    log.push(`plus(${slots.join(",")})`);
    return mkNumberValue(numberOf(args.get(0), 0) + numberOf(args.get(1), 1) + numberOf(args.get(2), 0));
  });
  const sum = shaper("sum", numberToNumber, bag(), (ctx, args) => {
    const total = (getCallSiteState<number>(ctx) ?? 0) + numberOf(args.get(0), Number.NaN);
    setCallSiteState(ctx, total);
    return mkNumberValue(total);
  });
  const atLeastBy = (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value =>
    numberOf(args.get(0), Number.NaN) >= numberOf(args.get(1), 3) ? TRUE_VALUE : FALSE_VALUE;
  const big = shaper(
    "big",
    { reads: "value", inputType: CoreTypeIds.Number, produces: "value", outputType: CoreTypeIds.Boolean },
    bag(optional(param(kByParameterId))),
    atLeastBy
  );
  const bigN = shaper(
    "bigN",
    {
      reads: "value",
      inputType: CoreTypeIds.Number,
      produces: "value",
      outputType: services.runtime.types.addNullableType(CoreTypeIds.Boolean),
    },
    bag(optional(param(kByParameterId))),
    atLeastBy
  );

  const slowVCallDef = mkShaperCallDef(bag());
  const slowVExec = (_ctx: ExecutionContext, args: ReadonlyList<Value>, handle: AsyncHandle): void => {
    const value = args.get(0);
    log.push(`slowV(${show(value)})`);
    pending.push(() => {
      handle.resolve(value);
    });
  };
  const slowVDescriptor = mkShaperActionDescriptor(
    { id: 0, name: "slowV", callDef: slowVCallDef, isAsync: true, fn: { exec: slowVExec } },
    numberToNumber
  );
  register({ descriptor: slowVDescriptor, execAsync: slowVExec }, slowVExec);
  const slowV = new BrainTileShaperDef("slowV", slowVDescriptor);
  services.edit.tiles.registerTileDef(slowV);

  const slowCallDef = mkShaperCallDef(bag());
  const slowExec = (_ctx: ExecutionContext, args: ReadonlyList<Value>, handle: AsyncHandle): void => {
    const bit = args.get(0);
    pending.push(() => {
      handle.resolve(bit);
    });
  };
  const slowDescriptor = mkShaperActionDescriptor(
    { id: 0, name: "slow", callDef: slowCallDef, isAsync: true, fn: { exec: slowExec } },
    bitToBit
  );
  register({ descriptor: slowDescriptor, execAsync: slowExec }, slowExec);
  const slow = new BrainTileShaperDef("slow", slowDescriptor);
  services.edit.tiles.registerTileDef(slow);

  const handOnArtifact = (name: string): ProgramArtifact => ({
    version: BYTECODE_VERSION,
    functions: List.from([{ code: List.from([{ op: Op.LOAD_LOCAL, a: 0 }, { op: Op.RET }]), numParams: 1, name }]),
    constantPools: {
      numbers: List.empty<number>(),
      strings: List.empty<string>(),
      values: List.from<Value>([NIL_VALUE]),
    },
    variableNames: List.empty<string>(),
    entryFuncId: 0,
    numStateSlots: 0,
    isAsync: false,
    revisionId: "test",
  });
  const bytecodeShaper = (name: string, signature: ShaperSignature): BrainTileShaperDef => {
    const callDef = mkShaperCallDef(bag());
    const descriptor = mkShaperActionDescriptor(
      { id: 0, name, callDef, isAsync: false, fn: { exec: (_ctx, args) => args.get(0) } },
      signature
    );
    services.runtime.actions.register({
      binding: "bytecode",
      descriptor,
      artifact: handOnArtifact(name),
      metadata: { key: name, kind: "shaper", callDef },
    });
    const tile = new BrainTileShaperDef(name, descriptor);
    services.edit.tiles.registerTileDef(tile);
    return tile;
  };
  const pass = bytecodeShaper("pass", bitToBit);
  const passV = bytecodeShaper("passV", numberToNumber);

  const build = (pages: readonly (readonly RuleSpec[])[]) => {
    const brain = BrainDef.emptyBrainDef(services);
    while (brain.pages().size() < pages.length) brain.appendNewPage();
    const studied: BrainRuleDef[] = [];
    const fill = (rule: BrainRuleDef, spec: RuleSpec): void => {
      if (spec.trigger !== undefined) rule.setTrigger(spec.trigger);
      for (const tile of spec.when) __test__appendTile(rule.when(), tile);
      for (const tile of spec.do ?? []) __test__appendTile(rule.do(), tile);
      if (spec.studied) studied.push(rule);
      for (const childSpec of spec.children ?? []) fill(rule.appendNewRule() as BrainRuleDef, childSpec);
    };
    pages.forEach((rules, p) => {
      const page = brain.pages().get(p) as BrainPageDef;
      rules.forEach((spec, r) => {
        const rule = (r === 0 ? page.children().get(0) : page.appendNewRule()) as BrainRuleDef;
        fill(rule, spec);
      });
    });
    const built = runBrainLinkPipeline(
      brain,
      { catalogs, actionResolver: services.runtime.actions, typeRegistry: services.runtime.types },
      services.shared.conversions
    );
    return { brain, built, studied };
  };

  const run = (pages: readonly (readonly RuleSpec[])[], staging: RunStaging): ThinkObservation[] => {
    const { built, studied } = build(pages);
    const linked = built.program;
    if (linked === undefined) {
      throw new Error(`the brain does not build: ${built.diagnostics.toArray().map((d) => d.code)}`);
    }
    const studiedPath = studied.length > 0 ? studied[0] : undefined;
    let gates: string[] = [];
    const studiedFuncIds = new Set<number>();
    linked.ruleIndex.forEach((funcId, path) => {
      if (studiedPath !== undefined && path === rulePathOf(studiedPath)) studiedFuncIds.add(funcId);
    });
    const events: VmEvents = {
      onRuleWhenGate: (payload: RuleWhenGateEvent) => {
        if (payload.ruleFuncId !== undefined && studiedFuncIds.has(payload.ruleFuncId)) {
          gates.push(`${payload.fired ? "F" : "-"}${show(payload.result)}`);
        }
      },
    };
    const runtime = new BrainRuntime(
      linked.program,
      linked.pages,
      { runtime: services.runtime, shared: services.shared, app: services.app },
      undefined,
      undefined,
      events
    );
    input = staging.input;
    pending = [];
    runtime.startup();
    const out: ThinkObservation[] = [];
    for (now = 0; now < staging.input.length; now++) {
      log = [];
      gates = [];
      const page = staging.pageAt?.[now];
      if (page !== undefined) runtime.requestPageChange(page);
      if (staging.restartAt?.includes(now)) runtime.requestPageRestart();
      runtime.think(staging.times?.[now] ?? 16 * (now + 1));
      out.push({ log, gates });
      for (const settle of pending.splice(0)) settle();
    }
    runtime.shutdown();
    return out;
  };

  const addWhenSideReaders = (): WhenSideReaders => {
    const peek = (key: string, ctx: ExecutionContext): void => {
      log.push(`${key}=${show(getWhenResult(ctx))}`);
    };
    const peekS = sensor("peekS", CoreTypeIds.Number, (ctx) => {
      peek("peekS", ctx);
      return mkNumberValue(1);
    });
    const peekV = shaper("peekV", numberToNumber, bag(), (ctx, args) => {
      peek("peekV", ctx);
      return args.get(0);
    });
    const peekB = shaper("peekB", bitToBit, bag(), (ctx, args) => {
      peek("peekB", ctx);
      return args.get(0);
    });
    return { peekS, peekV, peekB };
  };

  return {
    services,
    catalogs,
    tiles: {
      src,
      srcP,
      head,
      pos,
      prov,
      level,
      par,
      none,
      word,
      mood,
      flag,
      sens,
      rec,
      child,
      needNum,
      needPoint,
      needText,
      set,
      once,
      count,
      threshold,
      invert,
      latch,
      toggle,
      nth,
      sustained,
      linger,
      cooldown,
      mapped,
      changed,
      smoothed,
      ramp,
      above,
      below,
      from,
      inTo,
      as,
      outTo,
      byAmount,
      inv,
      slow,
      gate,
      need,
      bitNumber,
      smooth,
      plus,
      sum,
      slowV,
      big,
      bigN,
      pass,
      passV,
      by,
      strict,
    },
    pointTypeId,
    moodTypeId,
    addWhenSideReaders,
    build: (pages) => {
      const { brain, built } = build(pages);
      return { brain, built };
    },
    run,
  };
}

/** The `page/rule[/child]` path of `rule`, as the compiler's rule index keys it. */
function rulePathOf(rule: BrainRuleDef): string {
  const steps: number[] = [];
  let current: BrainRuleDef = rule;
  for (let parent = current.ancestor(); parent !== undefined; parent = current.ancestor()) {
    steps.unshift((parent as BrainRuleDef).children().indexOf(current));
    current = parent as BrainRuleDef;
  }
  const page = current.page() as BrainPageDef;
  const brain = page.brain() as BrainDef;
  steps.unshift(page.children().indexOf(current));
  steps.unshift(brain.pages().indexOf(page));
  return steps.join("/");
}

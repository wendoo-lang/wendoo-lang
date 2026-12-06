/**
 * A value placed in an action's anonymous slot or behind one of its parameter
 * words gates the call: when the value is nothing, the action is not
 * dispatched, so an actuator does not run and a sensor reads nil. A number,
 * boolean, or string value is nothing exactly when nil; a value of any other
 * static type is nothing when nil, void, unknown, an error value, or a struct
 * its type's existence hook reports gone. A literal of non-nullable number,
 * boolean, string, or enum type and the nil literal are never tested; a literal
 * of any other type, a nullable number included, is tested as any other value
 * is. An empty slot gates nothing: it arrives as nil and the action takes its
 * own fallback. Each test registered with `testEachPlacement` runs twice: once
 * with each value bare and once with each value behind a parameter word. These
 * tests run brains on the VM.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  coreModule,
  createHostActuator,
  createHostSensor,
  createWendooEnvironment,
  List,
  type ReadonlyList,
  type WendooEnvironment,
  type WendooModule,
} from "@wendoo/core";
import { buildDescriptorOutputTiles, setSensorOutput } from "@wendoo/core/app";
import type { IBrainDef, IBrainTileDef } from "@wendoo/core/brain";
import { CoreControlFlowId, mkAccessorTileId, mkControlFlowTileId, mkOperatorTileId } from "@wendoo/core/brain";
import { __test__appendTile, __test__doSectionShape } from "@wendoo/core/brain/__test__";
import { CompilationDiagCode, TypeDiagCode } from "@wendoo/core/brain/compiler";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef, BrainTileParameterDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  type AsyncHandle,
  bag,
  CoreFuncId,
  CoreHostActions,
  CoreOpId,
  CoreParameterId,
  CoreTypeIds,
  choice,
  ErrorCode,
  type ErrorValue,
  FALSE_VALUE,
  type HandleId,
  isListValue,
  mkBufferValueFromHex,
  mkCallDef,
  mkClosedStructValue,
  mkConstructedTypeName,
  mkListValue,
  mkNativeStructValue,
  mkNullableTypeName,
  mkNumberValue,
  mkSensorTileId,
  mkStringValue,
  mkTypeId,
  mkUnionTypeName,
  NativeType,
  NIL_VALUE,
  Op,
  optional,
  param,
  repeated,
  type StructValue,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  TRUE_VALUE,
  type TypeId,
  UNKNOWN_VALUE,
  type Value,
  ValueDict,
  VOID_VALUE,
} from "@wendoo/core/runtime";

const kPosTypeId = mkTypeId(NativeType.Struct, "PlacedNilPos");
const kAnonPosParamId = "anon.PlacedNilPos";
const kPosX = 0;
const kMarkerTypeId = mkTypeId(NativeType.Struct, "PlacedNilMarker");
const kUnionMemberTypeIds = [CoreTypeIds.Boolean, CoreTypeIds.Number, CoreTypeIds.String, kMarkerTypeId].sort();
const kUnionTypeName = mkUnionTypeName(List.from(kUnionMemberTypeIds));
const kUnionTypeId = mkTypeId(NativeType.Union, kUnionTypeName);
const kNullableUnionTypeId = mkTypeId(NativeType.Union, mkNullableTypeName(kUnionTypeName));
const kNumberListTypeName = mkConstructedTypeName("List", List.from([CoreTypeIds.Number]));
const kNumberListTypeId = mkTypeId(NativeType.List, kNumberListTypeName);
const kNullableNumberListTypeId = mkTypeId(NativeType.List, mkNullableTypeName(kNumberListTypeName));
const kNumberMapTypeId = mkTypeId(
  NativeType.Map,
  mkConstructedTypeName("Map", List.from([CoreTypeIds.String, CoreTypeIds.Number]))
);
const kBeaconTypeId = mkTypeId(NativeType.Struct, "PlacedNilBeacon");
const kShadeTypeId = mkTypeId(NativeType.Enum, "PlacedNilShade");
const kShadeDim = "dim";
/** The string the counting conversion from `PlacedNilPos` converts every value to. */
const kPosText = "pos";

/** Static type of each {@link HeldKind}; `union` is boolean, number, string, or `PlacedNilMarker`. */
const kHeldTypeIds = {
  any: CoreTypeIds.Any,
  union: kUnionTypeId,
  nullableUnion: kNullableUnionTypeId,
  list: kNumberListTypeId,
  nullableList: kNullableNumberListTypeId,
  map: kNumberMapTypeId,
  buffer: CoreTypeIds.Buffer,
  beacon: kBeaconTypeId,
  shade: kShadeTypeId,
} satisfies Readonly<Record<string, TypeId>>;

/** Static-type kind of the value a fixture's `held` sensor reads and its `take` and `takeAll` actuators receive. */
type HeldKind = keyof typeof kHeldTypeIds;

/** Native handle of a `PlacedNilMarker` value; its type's existence hook reports the value gone unless `present`. */
interface MarkerHandle {
  readonly present: boolean;
}

/**
 * Native handle of a `PlacedNilBeacon` value: reports, each time it is
 * called, whether the beacon is lit. The type's existence hook calls it and
 * reports the value gone while the beacon is unlit.
 */
type BeaconResolver = () => boolean;

/** Every value one dispatch of a recording action received, in slot order. */
type Received = readonly Value[];

/** The parameter-word form of one of the fixture's actions: it takes each of the action's values behind a word. */
interface WordForm {
  readonly tile: IBrainTileDef;
  /** The word of each value, in slot order; every value of a repeated slot takes the slot's one word. */
  readonly words: readonly IBrainTileDef[];
}

/** Tiles and observations the fixture module contributes to a test environment. */
interface Fixture {
  readonly module: WendooModule;
  /** Actuator taking one anonymous number. */
  readonly record: IBrainTileDef;
  /** Actuator taking one anonymous boolean. */
  readonly flag: IBrainTileDef;
  /** Actuator taking one anonymous string. */
  readonly text: IBrainTileDef;
  /** Actuator taking one optional anonymous `Pos`. */
  readonly mark: IBrainTileDef;
  /** Actuator taking an anonymous `Pos` and an anonymous number. */
  readonly pair: IBrainTileDef;
  /** Actuator gathering any number of anonymous numbers into one list. */
  readonly gather: IBrainTileDef;
  /** Actuator gathering any number of anonymous strings into one list. */
  readonly textAll: IBrainTileDef;
  /** Asynchronous actuator taking one anonymous number; settles its handle at once. */
  readonly defer: IBrainTileDef;
  /** Sensor taking one anonymous `Pos`, reading true. */
  readonly probe: IBrainTileDef;
  /** Sensor taking one anonymous number, reading true and writing its run count to its `runs` output. */
  readonly scan: IBrainTileDef;
  /** Sensor taking one anonymous boolean, reading true. */
  readonly probeFlag: IBrainTileDef;
  /** Sensor taking one anonymous string, reading true. */
  readonly probeText: IBrainTileDef;
  /** Actuator taking an optional number behind the number word and an optional anonymous number. */
  readonly tune: IBrainTileDef;
  /** Actuator taking a number behind the number word, declared `optionalValue`, so a presence slot follows its value slot. */
  readonly throttle: IBrainTileDef;
  /** Actuator taking one anonymous value of a choice group whose options are a number, then a string. */
  readonly pick: IBrainTileDef;
  /** Output tile reading `scan`'s `runs` output. */
  readonly runs: IBrainTileDef;
  /** Inline sensor reading a fresh `Pos` whose `x` is 3. */
  readonly pos: IBrainTileDef;
  /** Inline sensor declared to read a `Pos` that reads VOID. */
  readonly voidPos: IBrainTileDef;
  /** Inline sensor declared to read a boolean that reads nil. */
  readonly noFlag: IBrainTileDef;
  /** Inline sensor declared to read a string that reads nil. */
  readonly noText: IBrainTileDef;
  /** Inline sensor reading not-a-number. */
  readonly notANumber: IBrainTileDef;
  /** Inline sensor reading 5, counting its dispatches. */
  readonly five: IBrainTileDef;
  /** Per held kind: an actuator taking one anonymous value of the kind's static type. */
  readonly take: Readonly<Record<HeldKind, IBrainTileDef>>;
  /** Per held kind: an actuator gathering any number of anonymous values of the kind's static type into one list. */
  readonly takeAll: Readonly<Record<HeldKind, IBrainTileDef>>;
  /** Per held kind: an inline sensor declared to read the kind's static type, reading the value last passed to `hold`. */
  readonly held: Readonly<Record<HeldKind, IBrainTileDef>>;
  /** Literal tile of `PlacedNilBeacon` whose value's {@link BeaconResolver} reads the beacon `light` sets. */
  readonly beacon: BrainTileLiteralDef;
  /** Literal tile of the `PlacedNilShade` symbol `dim`. */
  readonly dim: IBrainTileDef;
  /**
   * The parameter-word form of each action that takes a value, keyed by the
   * action's tile. A form has the action's slot layout, each slot filled by a
   * word, and records its dispatches under the action's key.
   */
  readonly wordForms: ReadonlyMap<IBrainTileDef, WordForm>;
  /** Sets the value every `held` sensor reads; nil until called. */
  hold(value: Value): void;
  /** Sets whether the beacon `beacon` resolves is lit; unlit until called. */
  light(lit: boolean): void;
  /**
   * Received values of every dispatch, keyed by the dispatched action's key or,
   * for a parameter-word form, its action's key, in dispatch order.
   */
  received(key: string): Received[];
  /** Number of `five` dispatches. */
  fiveCalls(): number;
  /** Number of calls of the counting conversion from `PlacedNilPos` to string, which converts every value to {@link kPosText}. */
  posTextCalls(): number;
}

/** Keys of the fixture's recording actions. */
const Keys = {
  record: "placednil.record",
  flag: "placednil.flag",
  text: "placednil.text",
  mark: "placednil.mark",
  pair: "placednil.pair",
  gather: "placednil.gather",
  textAll: "placednil.text-all",
  defer: "placednil.defer",
  probe: "placednil.probe",
  scan: "placednil.scan",
  probeFlag: "placednil.probe-flag",
  probeText: "placednil.probe-text",
  tune: "placednil.tune",
  throttle: "placednil.throttle",
  pick: "placednil.pick",
} as const;

/** Key of the fixture's actuator taking one anonymous value of `kind`'s static type. */
function takeKey(kind: HeldKind): string {
  return `placednil.take-${kind}`;
}

/** Key of the fixture's actuator gathering anonymous values of `kind`'s static type. */
function takeAllKey(kind: HeldKind): string {
  return `placednil.take-all-${kind}`;
}

/**
 * A host module carrying the `PlacedNilPos`, `PlacedNilMarker`, and
 * `PlacedNilBeacon` struct types, the `PlacedNilUnion` union type and its
 * nullable type, the `PlacedNilShade` enum type, the `List<Number>`,
 * nullable `List<Number>`, and `Map<String, Number>` types, literal tiles of
 * `PlacedNilBeacon` and `PlacedNilShade`, the parameters, actions, and output
 * tile these tests place into rules.
 */
function createFixture(): Fixture {
  const received = new Map<string, Received[]>();
  let fiveCalls = 0;
  let posTextCalls = 0;
  let scanRuns = 0;
  let nextId = 0;

  const receive = (key: string, args: ReadonlyList<Value>): void => {
    const list = received.get(key) ?? [];
    list.push(args.toArray());
    received.set(key, list);
  };
  const ids = () => {
    const offset = nextId++;
    return { actionId: TARGET_ACTION_ID_BASE + offset, fnId: TARGET_FUNC_ID_BASE + offset };
  };
  const anonNumber = param(CoreParameterId.AnonymousNumber, { name: "value", anonymous: true });
  const anonBoolean = param(CoreParameterId.AnonymousBoolean, { name: "value", anonymous: true });
  const anonString = param(CoreParameterId.AnonymousString, { name: "value", anonymous: true });
  const anonPos = param(kAnonPosParamId, { name: "pos", anonymous: true });
  const word = (name: string, dataType: TypeId) => new BrainTileParameterDef(`placednil-${name}`, dataType);
  const numberWord = word("number", CoreTypeIds.Number);
  const booleanWord = word("boolean", CoreTypeIds.Boolean);
  const stringWord = word("string", CoreTypeIds.String);
  const posWord = word("pos", kPosTypeId);
  const named = (tile: BrainTileParameterDef) => param(tile.parameterId);
  /** Key of the parameter-word form of the action with `key`. */
  const wordFormKey = (key: string) => `${key}.word-form`;
  const recorder = (key: string, callDef: ReturnType<typeof mkCallDef>, receiveAs = key) =>
    createHostActuator({
      key,
      ...ids(),
      callDef,
      fn: {
        exec: (_ctx, args: ReadonlyList<Value>): Value => {
          receive(receiveAs, args);
          return VOID_VALUE;
        },
      },
    });
  const reader = (key: string, outputType: TypeId, read: () => Value) =>
    createHostSensor({ key, ...ids(), callDef: mkCallDef(bag()), outputType, inline: true, fn: { exec: read } });
  const deferrer = (key: string, callDef: ReturnType<typeof mkCallDef>) =>
    createHostActuator({
      key,
      ...ids(),
      callDef,
      isAsync: true,
      fn: {
        exec: (_ctx, args: ReadonlyList<Value>, handle: AsyncHandle): void => {
          receive(Keys.defer, args);
          handle.resolve(VOID_VALUE);
        },
      },
    });
  const prober = (key: string, callDef: ReturnType<typeof mkCallDef>, receiveAs = key) =>
    createHostSensor({
      key,
      ...ids(),
      callDef,
      outputType: CoreTypeIds.Boolean,
      fn: {
        exec: (_ctx, args: ReadonlyList<Value>): Value => {
          receive(receiveAs, args);
          return TRUE_VALUE;
        },
      },
    });
  const scanner = (key: string, callDef: ReturnType<typeof mkCallDef>) =>
    createHostSensor({
      key,
      ...ids(),
      callDef,
      outputType: CoreTypeIds.Boolean,
      outputs: [{ name: "runs", type: CoreTypeIds.Number }],
      fn: {
        exec: (ctx, args: ReadonlyList<Value>): Value => {
          receive(Keys.scan, args);
          scanRuns++;
          setSensorOutput(ctx, CoreTypeIds.Number, "runs", mkNumberValue(scanRuns));
          return TRUE_VALUE;
        },
      },
    });

  const record = recorder(Keys.record, mkCallDef(bag(anonNumber)));
  const flag = recorder(Keys.flag, mkCallDef(bag(anonBoolean)));
  const text = recorder(Keys.text, mkCallDef(bag(anonString)));
  const mark = recorder(Keys.mark, mkCallDef(bag(optional(anonPos))));
  const pair = recorder(Keys.pair, mkCallDef(bag(anonPos, anonNumber)));
  const gather = recorder(Keys.gather, mkCallDef(bag(repeated(anonNumber, { min: 0 }))));
  const defer = deferrer(Keys.defer, mkCallDef(bag(anonNumber)));
  const probe = prober(Keys.probe, mkCallDef(bag(anonPos)));
  const scan = scanner(Keys.scan, mkCallDef(bag(anonNumber)));
  const [runs] = buildDescriptorOutputTiles(scan.descriptor.outputs!);
  const probeFlag = prober(Keys.probeFlag, mkCallDef(bag(anonBoolean)));
  const probeText = prober(Keys.probeText, mkCallDef(bag(anonString)));
  const tune = recorder(Keys.tune, mkCallDef(bag(optional(named(numberWord)), optional(anonNumber))));
  const throttle = recorder(Keys.throttle, mkCallDef(bag(param(numberWord.parameterId, { optionalValue: true }))));
  const pick = recorder(
    Keys.pick,
    mkCallDef(
      bag(
        choice(
          param(CoreParameterId.AnonymousNumber, { name: "number", anonymous: true }),
          param(CoreParameterId.AnonymousString, { name: "string", anonymous: true })
        )
      )
    )
  );

  const recordForm = recorder(wordFormKey(Keys.record), mkCallDef(bag(named(numberWord))), Keys.record);
  const flagForm = recorder(wordFormKey(Keys.flag), mkCallDef(bag(named(booleanWord))), Keys.flag);
  const textForm = recorder(wordFormKey(Keys.text), mkCallDef(bag(named(stringWord))), Keys.text);
  const markForm = recorder(wordFormKey(Keys.mark), mkCallDef(bag(named(posWord))), Keys.mark);
  const pairForm = recorder(wordFormKey(Keys.pair), mkCallDef(bag(named(posWord), named(numberWord))), Keys.pair);
  const gatherForm = recorder(
    wordFormKey(Keys.gather),
    mkCallDef(bag(repeated(named(numberWord), { min: 0 }))),
    Keys.gather
  );
  const deferForm = deferrer(wordFormKey(Keys.defer), mkCallDef(bag(named(numberWord))));
  const probeForm = prober(wordFormKey(Keys.probe), mkCallDef(bag(named(posWord))), Keys.probe);
  const probeFlagForm = prober(wordFormKey(Keys.probeFlag), mkCallDef(bag(named(booleanWord))), Keys.probeFlag);
  const probeTextForm = prober(wordFormKey(Keys.probeText), mkCallDef(bag(named(stringWord))), Keys.probeText);
  const pickForm = recorder(
    wordFormKey(Keys.pick),
    mkCallDef(bag(choice(named(numberWord), named(stringWord)))),
    Keys.pick
  );
  const scanForm = scanner(wordFormKey(Keys.scan), mkCallDef(bag(named(numberWord))));
  const wordForms = new Map<IBrainTileDef, WordForm>([
    [record.tile, { tile: recordForm.tile, words: [numberWord] }],
    [flag.tile, { tile: flagForm.tile, words: [booleanWord] }],
    [text.tile, { tile: textForm.tile, words: [stringWord] }],
    [mark.tile, { tile: markForm.tile, words: [posWord] }],
    [pair.tile, { tile: pairForm.tile, words: [posWord, numberWord] }],
    [gather.tile, { tile: gatherForm.tile, words: [numberWord] }],
    [defer.tile, { tile: deferForm.tile, words: [numberWord] }],
    [probe.tile, { tile: probeForm.tile, words: [posWord] }],
    [scan.tile, { tile: scanForm.tile, words: [numberWord] }],
    [probeFlag.tile, { tile: probeFlagForm.tile, words: [booleanWord] }],
    [probeText.tile, { tile: probeTextForm.tile, words: [stringWord] }],
    [pick.tile, { tile: pickForm.tile, words: [numberWord] }],
  ]);
  const pos = reader("placednil.pos", kPosTypeId, () =>
    mkClosedStructValue(kPosTypeId, List.from<Value>([mkNumberValue(3), mkNumberValue(4)]))
  );
  const voidPos = reader("placednil.void-pos", kPosTypeId, () => VOID_VALUE);
  const noFlag = reader("placednil.no-flag", CoreTypeIds.Boolean, () => NIL_VALUE);
  const noText = reader("placednil.no-text", CoreTypeIds.String, () => NIL_VALUE);
  const notANumber = reader("placednil.not-a-number", CoreTypeIds.Number, () => mkNumberValue(Number.NaN));
  const five = reader("placednil.five", CoreTypeIds.Number, () => {
    fiveCalls++;
    return mkNumberValue(5);
  });
  let heldValue: Value = NIL_VALUE;
  let lit = false;
  let beacon: BrainTileLiteralDef | undefined;
  let dim: IBrainTileDef | undefined;
  const heldKinds = Object.keys(kHeldTypeIds) as HeldKind[];
  const heldParamId = (kind: HeldKind) => `anon.PlacedNil.${kind}`;
  const take = {} as Record<HeldKind, ReturnType<typeof recorder>>;
  const takeAll = {} as Record<HeldKind, ReturnType<typeof recorder>>;
  const held = {} as Record<HeldKind, ReturnType<typeof reader>>;
  const heldWords: BrainTileParameterDef[] = [];
  const heldForms: ReturnType<typeof recorder>[] = [];
  for (const kind of heldKinds) {
    const anonHeld = param(heldParamId(kind), { name: "value", anonymous: true });
    take[kind] = recorder(takeKey(kind), mkCallDef(bag(anonHeld)));
    takeAll[kind] = recorder(takeAllKey(kind), mkCallDef(bag(repeated(anonHeld, { min: 0 }))));
    held[kind] = reader(`placednil.held-${kind}`, kHeldTypeIds[kind], () => heldValue);
    const heldWord = word(`held-${kind}`, kHeldTypeIds[kind]);
    const takeForm = recorder(wordFormKey(takeKey(kind)), mkCallDef(bag(named(heldWord))), takeKey(kind));
    const takeAllForm = recorder(
      wordFormKey(takeAllKey(kind)),
      mkCallDef(bag(repeated(named(heldWord), { min: 0 }))),
      takeAllKey(kind)
    );
    heldWords.push(heldWord);
    heldForms.push(takeForm, takeAllForm);
    wordForms.set(take[kind].tile, { tile: takeForm.tile, words: [heldWord] });
    wordForms.set(takeAll[kind].tile, { tile: takeAllForm.tile, words: [heldWord] });
  }
  const textAll = recorder(
    Keys.textAll,
    mkCallDef(bag(repeated(param(CoreParameterId.AnonymousString, { name: "value", anonymous: true }), { min: 0 })))
  );
  const textAllForm = recorder(
    wordFormKey(Keys.textAll),
    mkCallDef(bag(repeated(named(stringWord), { min: 0 }))),
    Keys.textAll
  );
  wordForms.set(textAll.tile, { tile: textAllForm.tile, words: [stringWord] });
  const posTextFnId = ids().fnId;

  const module: WendooModule = {
    id: "placed-nil-gate-spec-host",
    install(api): void {
      api.defineType({
        coreType: NativeType.Struct,
        typeId: kPosTypeId,
        name: "PlacedNilPos",
        atomId: 1024,
        fields: List.from([
          { name: "x", typeId: CoreTypeIds.Number, fieldIndex: kPosX },
          { name: "y", typeId: CoreTypeIds.Number, fieldIndex: 1 },
        ]),
        accessors: true,
      });
      api.defineType({
        coreType: NativeType.Struct,
        typeId: kMarkerTypeId,
        name: "PlacedNilMarker",
        atomId: 1025,
        fields: List.empty(),
        exists: (value: StructValue) => (value.native as MarkerHandle).present,
      });
      api.defineType({
        coreType: NativeType.Struct,
        typeId: kBeaconTypeId,
        name: "PlacedNilBeacon",
        atomId: 1026,
        fields: List.empty(),
        exists: (value: StructValue) => (value.native as BeaconResolver)(),
      });
      api.defineType({
        coreType: NativeType.Enum,
        typeId: kShadeTypeId,
        name: "PlacedNilShade",
        atomId: 1027,
        symbols: List.from(["bright", kShadeDim].map((key) => ({ key, label: key, value: key }))),
        defaultKey: "bright",
      });
      const resolveBeacon: BeaconResolver = () => lit;
      beacon = new BrainTileLiteralDef(
        kBeaconTypeId,
        mkNativeStructValue(kBeaconTypeId, resolveBeacon),
        { valueLabel: "beacon", persist: false },
        api.brainServices
      );
      dim = new BrainTileLiteralDef(
        kShadeTypeId,
        { t: NativeType.Enum, typeId: kShadeTypeId, v: kShadeDim } as Value,
        { valueLabel: kShadeDim, persist: false },
        api.brainServices
      );
      api.registerTile(beacon);
      api.registerTile(dim);
      api.defineType({
        coreType: NativeType.Union,
        typeId: kUnionTypeId,
        name: "PlacedNilUnion",
        memberTypeIds: List.from(kUnionMemberTypeIds),
      });
      const types = api.brainServices.runtime.types;
      types.addNullableType(kUnionTypeId);
      types.instantiate("List", List.from([CoreTypeIds.Number]));
      types.addNullableType(kNumberListTypeId);
      types.instantiate("Map", List.from([CoreTypeIds.String, CoreTypeIds.Number]));
      api.registerParameters([
        { id: kAnonPosParamId, dataType: kPosTypeId, hidden: true },
        ...heldKinds.map((kind) => ({ id: heldParamId(kind), dataType: kHeldTypeIds[kind], hidden: true })),
      ]);
      for (const tile of [numberWord, booleanWord, stringWord, posWord, ...heldWords]) {
        api.registerTile(tile);
      }
      for (const actuator of [record, flag, text, mark, pair, gather, defer, tune, throttle, pick]) {
        api.registerHostActuator(actuator);
      }
      for (const actuator of [
        recordForm,
        flagForm,
        textForm,
        markForm,
        pairForm,
        gatherForm,
        deferForm,
        pickForm,
        ...heldForms,
      ]) {
        api.registerHostActuator(actuator);
      }
      for (const sensor of [
        probe,
        scan,
        probeFlag,
        probeText,
        pos,
        voidPos,
        noFlag,
        noText,
        notANumber,
        five,
        probeForm,
        scanForm,
        probeFlagForm,
        probeTextForm,
      ]) {
        api.registerHostSensor(sensor);
      }
      for (const kind of heldKinds) {
        api.registerHostActuator(take[kind]);
        api.registerHostActuator(takeAll[kind]);
        api.registerHostSensor(held[kind]);
      }
      api.registerTile(runs);
      api.registerHostActuator(textAll);
      api.registerHostActuator(textAllForm);
      api.registerConversion({
        id: posTextFnId,
        fromType: kPosTypeId,
        toType: CoreTypeIds.String,
        cost: 1,
        fn: {
          exec: (): Value => {
            posTextCalls++;
            return mkStringValue(kPosText);
          },
        },
      });
    },
  };

  const tilesOf = <T extends { tile: IBrainTileDef }>(defs: Record<HeldKind, T>) =>
    Object.fromEntries(heldKinds.map((kind) => [kind, defs[kind].tile])) as Record<HeldKind, IBrainTileDef>;

  return {
    module,
    record: record.tile,
    flag: flag.tile,
    text: text.tile,
    mark: mark.tile,
    pair: pair.tile,
    gather: gather.tile,
    textAll: textAll.tile,
    defer: defer.tile,
    probe: probe.tile,
    scan: scan.tile,
    probeFlag: probeFlag.tile,
    probeText: probeText.tile,
    tune: tune.tile,
    throttle: throttle.tile,
    pick: pick.tile,
    runs,
    pos: pos.tile,
    voidPos: voidPos.tile,
    noFlag: noFlag.tile,
    noText: noText.tile,
    notANumber: notANumber.tile,
    five: five.tile,
    take: tilesOf(take),
    takeAll: tilesOf(takeAll),
    held: tilesOf(held),
    get beacon(): BrainTileLiteralDef {
      assert.ok(beacon, "the fixture module is installed");
      return beacon;
    },
    get dim(): IBrainTileDef {
      assert.ok(dim, "the fixture module is installed");
      return dim;
    },
    hold: (value) => {
      heldValue = value;
    },
    light: (value) => {
      lit = value;
    },
    wordForms,
    received: (key) => received.get(key) ?? [],
    fiveCalls: () => fiveCalls,
    posTextCalls: () => posTextCalls,
  };
}

/** Where a test places each value it passes to a fixture action: in the action's anonymous slot, or behind a parameter word. */
type Placement = "bare" | "word";

/**
 * Registers the test `title` twice: as given, running `body` with bare values,
 * and with ", each value behind a parameter word" appended, running `body` with
 * each value behind its word.
 */
function testEachPlacement(title: string, body: (placement: Placement) => void): void {
  test(title, () => body("bare"));
  test(`${title}, each value behind a parameter word`, () => body("word"));
}

/** What a test authors against: the environment, an empty single-rule brain, and the fixture's tiles. */
interface Authoring {
  readonly environment: WendooEnvironment;
  readonly brainDef: BrainDef;
  readonly page: BrainPageDef;
  readonly rule: BrainRuleDef;
  readonly fixture: Fixture;
  /** Accessor tile on `Pos.x`. */
  readonly posX: IBrainTileDef;
  readonly assign: IBrainTileDef;
  readonly or: IBrainTileDef;
  readonly open: IBrainTileDef;
  readonly close: IBrainTileDef;
  /**
   * The tiles of a call of the fixture action `action` passing `values`, each
   * one tile or the run of tiles it is made of, placed as the brain's
   * placement says: bare, in `action`'s slots, or each behind its word, in
   * `action`'s parameter-word form.
   */
  call(action: IBrainTileDef, ...values: (IBrainTileDef | IBrainTileDef[])[]): IBrainTileDef[];
}

/** An environment carrying a fresh fixture, and an empty single-rule brain in it whose calls place their values per `placement`. */
function newBrain(placement: Placement = "bare"): Authoring {
  const fixture = createFixture();
  const environment = createWendooEnvironment({ modules: [coreModule(), fixture.module] });
  const tiles = environment.brainServices.edit.tiles;
  const brainDef = BrainDef.emptyBrainDef(environment.brainServices, "Placed Nil Brain");
  const page = brainDef.pages().get(0) as BrainPageDef;
  const call = (action: IBrainTileDef, ...values: (IBrainTileDef | IBrainTileDef[])[]): IBrainTileDef[] => {
    const runs = values.map((value) => (Array.isArray(value) ? value : [value]));
    if (placement === "bare") {
      return [action, ...runs.flat()];
    }
    const form = fixture.wordForms.get(action);
    assert.ok(form, "the action has a parameter-word form");
    return [form.tile, ...runs.flatMap((run, i) => [form.words[Math.min(i, form.words.length - 1)], ...run])];
  };
  return {
    environment,
    brainDef,
    page,
    rule: page.children().get(0) as BrainRuleDef,
    fixture,
    posX: tiles.get(mkAccessorTileId(kPosTypeId, "x"))!,
    assign: tiles.get(mkOperatorTileId(CoreOpId.Assign))!,
    or: tiles.get(mkOperatorTileId(CoreOpId.Or))!,
    open: tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!,
    close: tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!,
    call,
  };
}

/** A brain-scoped variable tile of `typeId`, registered in `brainDef`'s catalog. */
function variable(brainDef: BrainDef, name: string, typeId: TypeId): IBrainTileDef {
  const tile = new BrainTileVariableDef(`variable:placednil.${name}`, name, typeId, `placednil.${name}`);
  brainDef.catalog().registerTileDef(tile);
  return tile;
}

/** A literal tile carrying `value` of `typeId`, registered in `environment`'s brain's catalog. */
function literal(authoring: Authoring, typeId: TypeId, value: unknown): IBrainTileDef {
  const tile = new BrainTileLiteralDef(typeId, value, {}, authoring.environment.brainServices);
  authoring.brainDef.catalog().registerTileDef(tile);
  return tile;
}

/** Appends `tiles` to a rule side, in order. */
function append(side: ReturnType<BrainRuleDef["do"]>, ...tiles: IBrainTileDef[]): void {
  for (const tile of tiles) {
    __test__appendTile(side, tile);
  }
}

/** What a build-and-run of one brain observed. */
interface RunOutcome {
  /** Error-severity build diagnostic codes. */
  readonly errors: number[];
  /** Warning-severity build diagnostic codes. */
  readonly warnings: number[];
  /** Every build diagnostic code, of any severity. */
  readonly diagnostics: number[];
  /** Every fault the VM raised while the brain ran. */
  readonly faults: ErrorValue[];
  /** Firing outcomes of the rules that reached their WHEN gate, per think, keyed by rule function id. */
  readonly gates: Map<number, boolean>[];
  /** Handle ids of every asynchronous dispatch, in dispatch order. */
  readonly handles: HandleId[];
  /** The value the brain variable `name` holds after the run, or undefined when it holds none. */
  variable(name: string): Value | undefined;
}

/** Links `def`, then runs `thinks` think steps of it, collecting diagnostics, faults, WHEN gates, and handles. */
function buildAndRun(environment: WendooEnvironment, def: IBrainDef, thinks = 1): RunOutcome {
  const build = environment.linkBrain(def);
  const faults: ErrorValue[] = [];
  const gates: Map<number, boolean>[] = [];
  const handles: HandleId[] = [];
  const brain = environment.createBrain(def, {
    vmEvents: {
      onFiberFault: ({ err }) => {
        faults.push(err);
      },
      onRuleWhenGate: ({ ruleFuncId, fired }) => {
        if (ruleFuncId !== undefined) gates[gates.length - 1].set(ruleFuncId, fired);
      },
      onHostActionDispatch: ({ handleId }) => {
        if (handleId !== undefined) handles.push(handleId);
      },
    },
  });
  brain.startup();
  for (let i = 0; i < thinks; i++) {
    gates.push(new Map());
    brain.think(16 * (i + 1));
  }
  const codes = (severity: string) =>
    build.diagnostics
      .toArray()
      .filter((d) => d.severity === severity)
      .map((d) => d.code);
  return {
    errors: codes("error"),
    warnings: codes("warning"),
    diagnostics: build.diagnostics.toArray().map((d) => d.code),
    faults,
    gates,
    handles,
    variable: (name) => brain.getVariable(name),
  };
}

/** Asserts `outcome` built cleanly and ran without a VM fault. */
function assertRanClean(outcome: RunOutcome): void {
  assert.deepEqual(outcome.errors, [], "the brain must build");
  assert.deepEqual(
    outcome.faults.map((f) => f.code),
    [],
    `the brain must run without faulting: ${outcome.faults.map((f) => f.message).join(" | ")}`
  );
}

/** Native type tags of each dispatch's received values. */
function tags(dispatches: Received[]): Value["t"][][] {
  return dispatches.map((args) => args.map((v) => v.t));
}

describe("an actuator whose placed value evaluates to nothing does not run", () => {
  testEachPlacement("a never-assigned struct variable gates the actuator off", (placement) => {
    const { environment, brainDef, rule, fixture, call } = newBrain(placement);
    const target = variable(brainDef, "target", kPosTypeId);

    append(rule.do(), ...call(fixture.mark, target));

    const outcome = buildAndRun(environment, brainDef, 2);

    assertRanClean(outcome);
    assert.deepEqual(fixture.received(Keys.mark), []);
  });

  testEachPlacement("the same variable, assigned, runs the actuator with its value", (placement) => {
    const { environment, brainDef, rule, fixture, assign, call } = newBrain(placement);
    const target = variable(brainDef, "target", kPosTypeId);

    append(rule.do(), target, assign, fixture.pos);
    const child = rule.appendNewRule()!;
    append(child.do(), ...call(fixture.mark, target));

    const outcome = buildAndRun(environment, brainDef, 2);

    assertRanClean(outcome);
    assert.deepEqual(tags(fixture.received(Keys.mark)), [[NativeType.Struct], [NativeType.Struct]]);
  });

  testEachPlacement("a number read through a nil accessor chain gates the actuator off", (placement) => {
    const { environment, brainDef, rule, fixture, posX, call } = newBrain(placement);
    const target = variable(brainDef, "target", kPosTypeId);

    append(rule.do(), ...call(fixture.record, [target, posX]));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(fixture.received(Keys.record), []);
  });

  testEachPlacement("a void struct, a nil boolean, and a nil string each gate their actuator off", (placement) => {
    const { environment, brainDef, page, rule, fixture, call } = newBrain(placement);

    append(rule.do(), ...call(fixture.mark, fixture.voidPos));
    append(page.appendNewRule()!.do(), ...call(fixture.flag, fixture.noFlag));
    append(page.appendNewRule()!.do(), ...call(fixture.text, fixture.noText));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(fixture.received(Keys.mark), []);
    assert.deepEqual(fixture.received(Keys.flag), []);
    assert.deepEqual(fixture.received(Keys.text), []);
  });

  testEachPlacement("a value the build drops gates the actuator off", (placement) => {
    const { environment, brainDef, rule, fixture, open, close, call } = newBrain(placement);

    append(rule.do(), ...call(fixture.record, [open, close]));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.ok(
      outcome.warnings.includes(CompilationDiagCode.UncompilableExpressionDropped),
      "the empty group is reported as a drop"
    );
    assert.deepEqual(fixture.received(Keys.record), []);
  });
});

describe("one placed value evaluating to nothing gates the whole call", () => {
  testEachPlacement("a nil first argument gates the call and no later argument evaluates", (placement) => {
    const { environment, brainDef, rule, fixture, call } = newBrain(placement);
    const target = variable(brainDef, "target", kPosTypeId);

    append(rule.do(), ...call(fixture.pair, target, fixture.five));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(fixture.received(Keys.pair), []);
    assert.equal(fixture.fiveCalls(), 0, "the argument after the nil one never evaluated");
  });

  testEachPlacement("a nil second argument gates the call after the first evaluated", (placement) => {
    const { environment, brainDef, rule, fixture, posX, call } = newBrain(placement);
    const target = variable(brainDef, "target", kPosTypeId);

    append(rule.do(), ...call(fixture.pair, fixture.pos, [target, posX]));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(fixture.received(Keys.pair), []);
  });

  testEachPlacement("every argument present runs the call once with both values", (placement) => {
    const { environment, brainDef, rule, fixture, call } = newBrain(placement);

    append(rule.do(), ...call(fixture.pair, fixture.pos, fixture.five));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(tags(fixture.received(Keys.pair)), [[NativeType.Struct, NativeType.Number]]);
  });

  testEachPlacement("one nil element of a repeated slot gates the call", (placement) => {
    const authoring = newBrain(placement);
    const { environment, brainDef, page, rule, fixture, posX, call } = authoring;
    const target = variable(brainDef, "target", kPosTypeId);

    append(rule.do(), ...call(fixture.gather, fixture.five, [target, posX], literal(authoring, CoreTypeIds.Number, 2)));
    append(
      page.appendNewRule()!.do(),
      ...call(fixture.gather, fixture.five, literal(authoring, CoreTypeIds.Number, 2))
    );

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    const gathered = fixture.received(Keys.gather);
    assert.equal(gathered.length, 1, "only the call with every element present ran");
    assert.equal(gathered[0][0].t, NativeType.List);
  });

  testEachPlacement(
    "one element of a repeated string slot that is nothing gates the call after the struct elements before it converted",
    (placement) => {
      const { environment, brainDef, rule, fixture, call } = newBrain(placement);

      append(rule.do(), ...call(fixture.textAll, fixture.pos, fixture.pos, fixture.voidPos, fixture.pos));

      const outcome = buildAndRun(environment, brainDef);

      assertRanClean(outcome);
      assert.equal(fixture.posTextCalls(), 2, "the two elements before the void one converted");
      assert.deepEqual(fixture.received(Keys.textAll), []);
    }
  );

  testEachPlacement("every struct element of a repeated string slot present arrives converted", (placement) => {
    const { environment, brainDef, rule, fixture, call } = newBrain(placement);

    append(rule.do(), ...call(fixture.textAll, fixture.pos, fixture.pos, fixture.pos));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.equal(fixture.posTextCalls(), 3);
    const dispatches = fixture.received(Keys.textAll);
    assert.equal(dispatches.length, 1, "the call ran once");
    const list = dispatches[0][0];
    assert.ok(isListValue(list), "the repeated slot holds a list");
    const converted = mkStringValue(kPosText);
    assert.deepEqual(list.v.toArray(), [converted, converted, converted]);
  });
});

describe("a struct value converted into a slot of another type is tested by truthiness before its conversion", () => {
  testEachPlacement("present, it converts once and the call dispatches with the converted value", (placement) => {
    const { environment, brainDef, rule, fixture, call } = newBrain(placement);

    append(rule.do(), ...call(fixture.text, fixture.pos));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.equal(fixture.posTextCalls(), 1);
    assert.deepEqual(fixture.received(Keys.text), [[mkStringValue(kPosText)]]);
  });

  testEachPlacement("nothing, it does not convert and the call is not dispatched", (placement) => {
    const { environment, brainDef, rule, fixture, call } = newBrain(placement);

    append(rule.do(), ...call(fixture.text, fixture.voidPos));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.equal(fixture.posTextCalls(), 0);
    assert.deepEqual(fixture.received(Keys.text), []);
  });
});

describe("a sensor whose placed value evaluates to nothing reads nil", () => {
  testEachPlacement("a nil filter gates the sensor off and its rule does not fire, without a fault", (placement) => {
    const authoring = newBrain(placement);
    const { environment, brainDef, rule, fixture, call } = authoring;
    const target = variable(brainDef, "target", kPosTypeId);

    append(rule.when(), ...call(fixture.probe, target));
    append(rule.do(), fixture.record, literal(authoring, CoreTypeIds.Number, 1));

    const outcome = buildAndRun(environment, brainDef, 2);

    assertRanClean(outcome);
    assert.deepEqual(
      outcome.gates.map((gates) => [...gates.values()]),
      [[false], [false]]
    );
    assert.deepEqual(fixture.received(Keys.probe), [], "the sensor never ran");
    assert.deepEqual(fixture.received(Keys.record), [], "the rule never fired");
  });

  testEachPlacement("an assigned filter runs the sensor and its rule fires", (placement) => {
    const authoring = newBrain(placement);
    const { environment, brainDef, rule, fixture, assign, call } = authoring;
    const target = variable(brainDef, "target", kPosTypeId);

    append(rule.do(), target, assign, fixture.pos);
    const child = rule.appendNewRule()!;
    append(child.when(), ...call(fixture.probe, target));
    append(child.do(), fixture.record, literal(authoring, CoreTypeIds.Number, 1));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.equal(fixture.received(Keys.probe).length, 1);
    assert.equal(fixture.received(Keys.record).length, 1);
  });

  testEachPlacement(
    "a gated sensor writes none of its outputs: they hold the value its last run wrote, or nil before any run",
    (placement) => {
      const { environment, brainDef, page, rule, fixture, assign, or, open, close, posX, call } = newBrain(placement);
      const count = variable(brainDef, "count", CoreTypeIds.Number);
      const target = variable(brainDef, "target", kPosTypeId);
      const seen = variable(brainDef, "seen", CoreTypeIds.Number);
      const never = variable(brainDef, "never", CoreTypeIds.Number);

      // Think 1 scans with count 0 and writes runs = 1; the second rule then sets count to nil.
      append(rule.when(), open, ...call(fixture.scan, count), close, or, fixture.five);
      append(rule.do(), seen, assign, fixture.runs);
      append(page.appendNewRule()!.do(), count, assign, target, posX);
      // A scan that is gated on every think, read in its own rule.
      const unrun = page.appendNewRule()!;
      append(unrun.when(), open, ...call(fixture.scan, [target, posX]), close, or, fixture.five);
      append(unrun.do(), never, assign, fixture.runs);

      const outcome = buildAndRun(environment, brainDef, 3);

      assertRanClean(outcome);
      assert.deepEqual(tags(fixture.received(Keys.scan)), [[NativeType.Number]], "only think 1's scan ran");
      assert.deepEqual(outcome.variable("seen"), mkNumberValue(1), "think 3 still reads think 1's output");
      assert.equal(outcome.variable("never")?.t, NativeType.Nil, "an output never written reads nil");
    }
  );
});

describe("the core timer's delay slot", () => {
  /** Runs a brain whose one rule is `WHEN [timeout] <delay> DO [record 1]` for 80 thinks 16 ms apart. */
  function runTimer(placeDelay: boolean): { outcome: RunOutcome; fixture: Fixture } {
    const authoring = newBrain();
    const { environment, brainDef, rule, fixture, posX } = authoring;
    const timer = environment.brainServices.edit.tiles.get(mkSensorTileId(CoreHostActions.Timeout.key))!;
    const target = variable(brainDef, "target", kPosTypeId);

    append(rule.when(), timer);
    if (placeDelay) {
      append(rule.when(), target, posX);
    }
    append(rule.do(), fixture.record, literal(authoring, CoreTypeIds.Number, 1));
    return { outcome: buildAndRun(environment, brainDef, 80), fixture };
  }

  test("a placed delay evaluating to nothing keeps its rule from ever firing", () => {
    const { outcome, fixture } = runTimer(true);

    assertRanClean(outcome);
    assert.ok(
      outcome.gates.every((gates) => [...gates.values()].every((fired) => !fired)),
      "the rule never fired"
    );
    assert.deepEqual(fixture.received(Keys.record), []);
  });

  test("an empty delay slot runs the default one-second delay", () => {
    const { outcome, fixture } = runTimer(false);

    assertRanClean(outcome);
    assert.equal(fixture.received(Keys.record).length, 1, "the rule fired once in 1.28 seconds");
  });
});

describe("a present falsy value is a value and does not gate", () => {
  testEachPlacement("0, false, the empty string, and not-a-number each run their actuator", (placement) => {
    const { environment, brainDef, page, rule, fixture, call } = newBrain(placement);
    const zero = variable(brainDef, "zero", CoreTypeIds.Number);
    const off = variable(brainDef, "off", CoreTypeIds.Boolean);
    const empty = variable(brainDef, "empty", CoreTypeIds.String);

    append(rule.do(), ...call(fixture.record, zero));
    append(page.appendNewRule()!.do(), ...call(fixture.flag, off));
    append(page.appendNewRule()!.do(), ...call(fixture.text, empty));
    append(page.appendNewRule()!.do(), ...call(fixture.record, fixture.notANumber));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    const recorded = fixture.received(Keys.record);
    assert.equal(recorded.length, 2);
    assert.deepEqual(recorded[0], [mkNumberValue(0)]);
    assert.ok(recorded[1][0].t === NativeType.Number && Number.isNaN(recorded[1][0].v), "not-a-number arrives");
    assert.deepEqual(fixture.received(Keys.flag).length, 1);
    assert.equal(fixture.received(Keys.flag)[0][0].t, NativeType.Boolean);
    assert.deepEqual(fixture.received(Keys.text).length, 1);
    assert.equal(fixture.received(Keys.text)[0][0].t, NativeType.String);
  });
});

describe("an empty slot gates nothing", () => {
  test("a bare actuator runs, its empty slot arriving as nil", () => {
    const { environment, brainDef, rule, fixture } = newBrain();

    append(rule.do(), fixture.mark);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(outcome.diagnostics, []);
    assert.deepEqual(tags(fixture.received(Keys.mark)), [[NativeType.Nil]]);
  });

  testEachPlacement(
    "a placed literal is never tested: the nil literal arrives as nil, as an empty slot does",
    (placement) => {
      const authoring = newBrain(placement);
      const { environment, brainDef, rule, fixture, call } = authoring;

      append(rule.do(), ...call(fixture.mark, literal(authoring, CoreTypeIds.Nil, undefined)));

      const outcome = buildAndRun(environment, brainDef);

      assertRanClean(outcome);
      assert.deepEqual(tags(fixture.received(Keys.mark)), [[NativeType.Nil]]);
    }
  );

  test("a bare sensor runs and its rule fires", () => {
    const authoring = newBrain();
    const { environment, brainDef, rule, fixture } = authoring;

    append(rule.when(), fixture.probe);
    append(rule.do(), fixture.record, literal(authoring, CoreTypeIds.Number, 1));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(tags(fixture.received(Keys.probe)), [[NativeType.Nil]]);
    assert.equal(fixture.received(Keys.record).length, 1);
  });
});

describe("the nil literal is a value for every argument slot", () => {
  testEachPlacement(
    "the nil literal fills a number, boolean, string, or struct slot of an actuator with no diagnostic",
    (placement) => {
      const authoring = newBrain(placement);
      const { environment, brainDef, page, rule, fixture, call } = authoring;
      const nil = literal(authoring, CoreTypeIds.Nil, undefined);

      append(rule.do(), ...call(fixture.record, nil));
      append(page.appendNewRule()!.do(), ...call(fixture.flag, nil));
      append(page.appendNewRule()!.do(), ...call(fixture.text, nil));
      append(page.appendNewRule()!.do(), ...call(fixture.mark, nil));

      const outcome = buildAndRun(environment, brainDef);

      assertRanClean(outcome);
      assert.deepEqual(outcome.diagnostics, []);
      for (const key of [Keys.record, Keys.flag, Keys.text, Keys.mark]) {
        assert.deepEqual(tags(fixture.received(key)), [[NativeType.Nil]], key);
      }
    }
  );

  testEachPlacement(
    "the nil literal fills a number, boolean, string, or struct slot of a sensor with no diagnostic, and its rule fires",
    (placement) => {
      const authoring = newBrain(placement);
      const { environment, brainDef, page, rule, fixture, call } = authoring;
      const nil = literal(authoring, CoreTypeIds.Nil, undefined);
      const one = literal(authoring, CoreTypeIds.Number, 1);

      append(rule.when(), ...call(fixture.scan, nil));
      append(rule.do(), fixture.record, one);
      for (const sensor of [fixture.probeFlag, fixture.probeText, fixture.probe]) {
        const next = page.appendNewRule()!;
        append(next.when(), ...call(sensor, nil));
        append(next.do(), fixture.record, one);
      }

      const outcome = buildAndRun(environment, brainDef);

      assertRanClean(outcome);
      assert.deepEqual(outcome.diagnostics, []);
      for (const key of [Keys.scan, Keys.probeFlag, Keys.probeText, Keys.probe]) {
        assert.deepEqual(tags(fixture.received(key)), [[NativeType.Nil]], key);
      }
      assert.equal(fixture.received(Keys.record).length, 4, "every rule fired");
    }
  );

  test("the nil literal after a word whose slot declares optionalValue fills its value slot with nil and its presence slot with true", () => {
    const authoring = newBrain();
    const { environment, brainDef, rule, fixture } = authoring;
    const numberWord = fixture.wordForms.get(fixture.record)!.words[0];

    append(rule.do(), fixture.throttle, numberWord, literal(authoring, CoreTypeIds.Nil, undefined));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(outcome.diagnostics, []);
    assert.deepEqual(fixture.received(Keys.throttle), [[NIL_VALUE, TRUE_VALUE]]);
  });

  test("the nil literal closes its parameter word: a value after it fills the bare slot", () => {
    /** Runs a brain whose one rule calls `tune` with its number word followed by `values`, returning the outcome and what `tune` received. */
    const runTune = (values: (authoring: Authoring) => IBrainTileDef[]) => {
      const authoring = newBrain();
      const { environment, brainDef, rule, fixture } = authoring;
      const numberWord = fixture.wordForms.get(fixture.record)!.words[0];
      append(rule.do(), fixture.tune, numberWord, ...values(authoring));
      return { outcome: buildAndRun(environment, brainDef), received: fixture.received(Keys.tune) };
    };
    const five = (authoring: Authoring) => literal(authoring, CoreTypeIds.Number, 5);

    const closed = runTune((authoring) => [literal(authoring, CoreTypeIds.Nil, undefined), five(authoring)]);
    const open = runTune((authoring) => [five(authoring)]);

    assertRanClean(closed.outcome);
    assert.deepEqual(closed.outcome.diagnostics, []);
    assert.deepEqual(
      closed.received,
      [[NIL_VALUE, mkNumberValue(5)]],
      "the word's value is nil; 5 fills the bare slot"
    );
    assertRanClean(open.outcome);
    assert.deepEqual(open.outcome.diagnostics, []);
    assert.deepEqual(open.received, [[mkNumberValue(5), NIL_VALUE]], "5 is the word's value; the bare slot is empty");
  });

  testEachPlacement("the nil literal is an element of a repeated slot with no diagnostic", (placement) => {
    const authoring = newBrain(placement);
    const { environment, brainDef, rule, fixture, call } = authoring;

    append(
      rule.do(),
      ...call(
        fixture.gather,
        literal(authoring, CoreTypeIds.Number, 1),
        literal(authoring, CoreTypeIds.Nil, undefined),
        literal(authoring, CoreTypeIds.Number, 2)
      )
    );

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(outcome.diagnostics, []);
    const gathered = fixture.received(Keys.gather);
    assert.equal(gathered.length, 1);
    const list = gathered[0][0];
    assert.ok(isListValue(list), "the repeated slot holds a list");
    assert.deepEqual(list.v.toArray(), [mkNumberValue(1), NIL_VALUE, mkNumberValue(2)]);
  });

  testEachPlacement("the nil literal fills a slot of a choice group with no diagnostic", (placement) => {
    const authoring = newBrain(placement);
    const { environment, brainDef, rule, fixture, call } = authoring;

    append(rule.do(), ...call(fixture.pick, literal(authoring, CoreTypeIds.Nil, undefined)));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(outcome.diagnostics, []);
    assert.deepEqual(fixture.received(Keys.pick), [[NIL_VALUE, NIL_VALUE]]);
  });
});

describe("a placed value other than the nil literal is type-checked against its slot", () => {
  testEachPlacement("a variable of the nil type in a number slot is a type mismatch", (placement) => {
    const { environment, brainDef, rule, fixture, call } = newBrain(placement);
    const none = variable(brainDef, "none", CoreTypeIds.Nil);

    append(rule.do(), ...call(fixture.record, none));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(outcome.diagnostics, [TypeDiagCode.DataTypeMismatch]);
  });

  testEachPlacement("a struct in a number slot is a type mismatch", (placement) => {
    const { environment, brainDef, rule, fixture, call } = newBrain(placement);

    append(rule.do(), ...call(fixture.record, fixture.pos));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(outcome.diagnostics, [TypeDiagCode.DataTypeMismatch]);
  });

  testEachPlacement("a number literal in a string slot converts to a string", (placement) => {
    const authoring = newBrain(placement);
    const { environment, brainDef, rule, fixture, call } = authoring;

    append(rule.do(), ...call(fixture.text, literal(authoring, CoreTypeIds.Number, 5)));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(outcome.diagnostics, [TypeDiagCode.DataTypeConverted]);
    assert.deepEqual(fixture.received(Keys.text), [[mkStringValue("5")]]);
  });
});

/**
 * Makes `authoring`'s root rule count thinks in a new Number variable `tick`,
 * and returns a function that appends a rule whose DO side is `tiles` and that
 * fires only on think `think`.
 */
function thinkCounter(authoring: Authoring): (think: number, tiles: IBrainTileDef[]) => void {
  const { environment, brainDef, page, rule, assign } = authoring;
  const tiles = environment.brainServices.edit.tiles;
  const tick = variable(brainDef, "tick", CoreTypeIds.Number);
  append(
    rule.do(),
    tick,
    assign,
    tick,
    tiles.get(mkOperatorTileId(CoreOpId.Add))!,
    literal(authoring, CoreTypeIds.Number, 1)
  );
  return (think, doTiles) => {
    const onThink = page.appendNewRule()!;
    append(
      onThink.when(),
      tick,
      tiles.get(mkOperatorTileId(CoreOpId.EqualTo))!,
      literal(authoring, CoreTypeIds.Number, think)
    );
    append(onThink.do(), ...doTiles);
  };
}

describe("the nil literal assigned to a variable or a field stores nothing", () => {
  test("assigned to a number, string, boolean, or struct variable, it builds clean and the variable then reads nothing", () => {
    for (const [name, typeId, earlier, tag, reader, key] of [
      [
        "number",
        CoreTypeIds.Number,
        (a: Authoring) => literal(a, CoreTypeIds.Number, 7),
        NativeType.Number,
        "record",
        Keys.record,
      ],
      [
        "string",
        CoreTypeIds.String,
        (a: Authoring) => literal(a, CoreTypeIds.String, "hi"),
        NativeType.String,
        "text",
        Keys.text,
      ],
      [
        "boolean",
        CoreTypeIds.Boolean,
        (a: Authoring) => literal(a, CoreTypeIds.Boolean, true),
        NativeType.Boolean,
        "flag",
        Keys.flag,
      ],
      ["struct", kPosTypeId, (a: Authoring) => a.fixture.pos, NativeType.Struct, "mark", Keys.mark],
    ] as const) {
      const authoring = newBrain();
      const { environment, brainDef, page, fixture, assign } = authoring;
      const held = variable(brainDef, "held", typeId);
      const onThink = thinkCounter(authoring);

      // Think 1 assigns an earlier value; think 2 assigns the nil literal.
      onThink(1, [held, assign, earlier(authoring)]);
      onThink(2, [held, assign, literal(authoring, CoreTypeIds.Nil, undefined)]);
      append(page.appendNewRule()!.do(), fixture[reader], held);

      const outcome = buildAndRun(environment, brainDef, 3);

      assertRanClean(outcome);
      assert.deepEqual(outcome.diagnostics, [], name);
      assert.deepEqual(
        tags(fixture.received(key)),
        [[tag]],
        `${name}: think 1 dispatched the earlier value; thinks 2 and 3 dispatched nothing`
      );
      assert.deepEqual(outcome.variable("held"), NIL_VALUE, `${name}: the variable holds nil`);
    }
  });

  test("assigned to a field of a present struct, it builds clean and the field then reads nothing", () => {
    const authoring = newBrain();
    const { environment, brainDef, page, fixture, assign, posX } = authoring;
    const spot = variable(brainDef, "spot", kPosTypeId);
    const onThink = thinkCounter(authoring);

    // Think 1 assigns a present struct; think 2 assigns the nil literal to its field.
    onThink(1, [spot, assign, fixture.pos]);
    onThink(2, [spot, posX, assign, literal(authoring, CoreTypeIds.Nil, undefined)]);
    append(page.appendNewRule()!.do(), fixture.record, spot, posX);

    const outcome = buildAndRun(environment, brainDef, 3);

    assertRanClean(outcome);
    assert.deepEqual(outcome.diagnostics, []);
    assert.deepEqual(fixture.received(Keys.record), [[mkNumberValue(3)]], "only think 1 read the field's value");
  });

  test("an assignment of the nil literal used as a value has its target's type and builds clean", () => {
    const authoring = newBrain();
    const { environment, brainDef, rule, assign, open, close } = authoring;
    const plus = environment.brainServices.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!;
    const other = variable(brainDef, "other", CoreTypeIds.Number);
    const held = variable(brainDef, "held", CoreTypeIds.Number);

    append(
      rule.do(),
      other,
      assign,
      open,
      held,
      assign,
      literal(authoring, CoreTypeIds.Nil, undefined),
      close,
      plus,
      literal(authoring, CoreTypeIds.Number, 1)
    );

    const outcome = buildAndRun(environment, brainDef);

    assert.deepEqual(outcome.diagnostics, []);
  });

  test("assigned to a field of a struct variable that is nothing, it raises no fault and no diagnostic", () => {
    const authoring = newBrain();
    const { environment, brainDef, rule, assign, posX } = authoring;
    const spot = variable(brainDef, "spot", kPosTypeId);

    append(rule.do(), spot, posX, assign, literal(authoring, CoreTypeIds.Nil, undefined));

    const outcome = buildAndRun(environment, brainDef, 2);

    assertRanClean(outcome);
    assert.deepEqual(outcome.diagnostics, []);
  });
});

describe("a value other than the nil literal assigned to a number variable is type-checked", () => {
  test("a value of the nil type other than the nil literal, or a struct, assigned to a number variable is a type mismatch", () => {
    for (const [name, value] of [
      ["a variable of the nil type", (a: Authoring) => variable(a.brainDef, "none", CoreTypeIds.Nil)],
      ["a struct", (a: Authoring) => a.fixture.pos],
    ] as const) {
      const authoring = newBrain();
      const { environment, brainDef, rule, assign } = authoring;
      const count = variable(brainDef, "count", CoreTypeIds.Number);

      append(rule.do(), count, assign, value(authoring));

      const outcome = buildAndRun(environment, brainDef);

      assert.deepEqual(outcome.diagnostics, [TypeDiagCode.DataTypeMismatch], name);
    }
  });
});

describe("a gated asynchronous call allocates no handle", () => {
  testEachPlacement(
    "gated thinks dispatch nothing, and the first present call takes the handle an ungated run takes first",
    (placement) => {
      const authoring = newBrain(placement);
      const { environment, brainDef, page, rule, fixture, assign, posX, call } = authoring;
      const tiles = environment.brainServices.edit.tiles;
      const target = variable(brainDef, "target", kPosTypeId);
      const tick = variable(brainDef, "tick", CoreTypeIds.Number);

      // Thinks 1..6 defer a nil number: the counter assigns the target on think 6, after the defer.
      append(rule.do(), ...call(fixture.defer, [target, posX]));
      append(
        page.appendNewRule()!.do(),
        tick,
        assign,
        tick,
        tiles.get(mkOperatorTileId(CoreOpId.Add))!,
        literal(authoring, CoreTypeIds.Number, 1)
      );
      const arm = page.appendNewRule()!;
      append(
        arm.when(),
        tick,
        tiles.get(mkOperatorTileId(CoreOpId.GreaterThanOrEqualTo))!,
        literal(authoring, CoreTypeIds.Number, 6)
      );
      append(arm.do(), target, assign, fixture.pos);
      const gated = buildAndRun(environment, brainDef, 8);

      const control = newBrain(placement);
      append(control.rule.do(), ...control.call(control.fixture.defer, control.fixture.five));
      const ungated = buildAndRun(control.environment, control.brainDef, 1);

      assertRanClean(gated);
      assertRanClean(ungated);
      assert.equal(fixture.received(Keys.defer).length, 2, "only the two thinks after the assignment dispatched");
      assert.equal(gated.handles.length, 2);
      assert.equal(gated.handles[0], ungated.handles[0], "no gated think allocated a handle");
    }
  );
});

/** Places `fixture`'s held sensor of `kind` once in its single-slot actuator and once in its repeated-slot actuator. */
function placeHeld(authoring: Authoring, kind: HeldKind): void {
  const { page, rule, fixture, call } = authoring;
  append(rule.do(), ...call(fixture.take[kind], fixture.held[kind]));
  append(page.appendNewRule()!.do(), ...call(fixture.takeAll[kind], fixture.held[kind]));
}

/** Asserts `fixture`'s two actuators of `kind` each ran once, receiving `value`, the repeated one as its list's only element. */
function assertTookHeld(fixture: Fixture, kind: HeldKind, value: Value): void {
  assert.deepEqual(fixture.received(takeKey(kind)), [[value]], `the single slot of ${kind} took the value`);
  const gathered = fixture.received(takeAllKey(kind));
  assert.equal(gathered.length, 1, `the repeated slot of ${kind} ran once`);
  const list = gathered[0][0];
  assert.ok(list.t === NativeType.List, "the repeated slot arrives as a list");
  assert.deepEqual(list.v.toArray(), [value], `the repeated slot of ${kind} took the value`);
}

describe("a present falsy value of a static type other than number, boolean, and string does not gate", () => {
  testEachPlacement(
    "an empty list, an empty map, and an empty buffer each run their actuator, in a single slot and a repeated slot",
    (placement) => {
      const empties: [HeldKind, Value][] = [
        ["list", mkListValue(kNumberListTypeId, List.empty<Value>())],
        ["map", { t: NativeType.Map, typeId: kNumberMapTypeId, v: new ValueDict() }],
        ["buffer", mkBufferValueFromHex("")],
      ];
      for (const [kind, empty] of empties) {
        const authoring = newBrain(placement);
        authoring.fixture.hold(empty);
        placeHeld(authoring, kind);

        const outcome = buildAndRun(authoring.environment, authoring.brainDef);

        assertRanClean(outcome);
        assertTookHeld(authoring.fixture, kind, empty);
      }
    }
  );

  testEachPlacement(
    "0, not-a-number, false, and the empty string held in an Any-typed and a union-typed value each pass",
    (placement) => {
      const falsy: Value[] = [mkNumberValue(0), mkNumberValue(Number.NaN), FALSE_VALUE, mkStringValue("")];
      for (const kind of ["any", "union"] as const) {
        for (const value of falsy) {
          const authoring = newBrain(placement);
          authoring.fixture.hold(value);
          placeHeld(authoring, kind);

          const outcome = buildAndRun(authoring.environment, authoring.brainDef);

          assertRanClean(outcome);
          assertTookHeld(authoring.fixture, kind, value);
        }
      }
    }
  );
});

describe("a value of a nullable static type other than number, boolean, and string", () => {
  testEachPlacement(
    "a nullable union and a nullable list each pass a present falsy value and gate on nil",
    (placement) => {
      const falsy: [HeldKind, Value][] = [
        ["nullableUnion", mkNumberValue(0)],
        ["nullableList", mkListValue(kNumberListTypeId, List.empty<Value>())],
      ];
      for (const [kind, value] of falsy) {
        const present = newBrain(placement);
        present.fixture.hold(value);
        placeHeld(present, kind);
        const absent = newBrain(placement);
        placeHeld(absent, kind);

        const presentOutcome = buildAndRun(present.environment, present.brainDef);
        const absentOutcome = buildAndRun(absent.environment, absent.brainDef);

        assertRanClean(presentOutcome);
        assertRanClean(absentOutcome);
        assertTookHeld(present.fixture, kind, value);
        assert.deepEqual(absent.fixture.received(takeKey(kind)), [], `${kind} single slot gated on nil`);
        assert.deepEqual(absent.fixture.received(takeAllKey(kind)), [], `${kind} repeated slot gated on nil`);
      }
    }
  );
});

describe("a value of a static type other than number, boolean, and string that is nothing gates the call", () => {
  testEachPlacement(
    "nil, void, unknown, and an error value held in an Any-typed and a union-typed value each gate both slots",
    (placement) => {
      const error: Value = { t: "err", e: { code: ErrorCode.HostError, message: "placed error" } };
      for (const kind of ["any", "union"] as const) {
        for (const nothing of [NIL_VALUE, VOID_VALUE, UNKNOWN_VALUE, error]) {
          const authoring = newBrain(placement);
          authoring.fixture.hold(nothing);
          placeHeld(authoring, kind);

          const outcome = buildAndRun(authoring.environment, authoring.brainDef);

          assertRanClean(outcome);
          assert.deepEqual(authoring.fixture.received(takeKey(kind)), [], `${kind} single slot gated on ${nothing.t}`);
          assert.deepEqual(
            authoring.fixture.received(takeAllKey(kind)),
            [],
            `${kind} repeated slot gated on ${nothing.t}`
          );
        }
      }
    }
  );

  testEachPlacement(
    "a struct its existence hook reports gone, held in a union-typed value, gates both slots; a present one passes",
    (placement) => {
      const gone = newBrain(placement);
      gone.fixture.hold(mkNativeStructValue(kMarkerTypeId, { present: false } satisfies MarkerHandle));
      placeHeld(gone, "union");
      const present = newBrain(placement);
      const marker = mkNativeStructValue(kMarkerTypeId, { present: true } satisfies MarkerHandle);
      present.fixture.hold(marker);
      placeHeld(present, "union");

      const goneOutcome = buildAndRun(gone.environment, gone.brainDef);
      const presentOutcome = buildAndRun(present.environment, present.brainDef);

      assertRanClean(goneOutcome);
      assertRanClean(presentOutcome);
      assert.deepEqual(gone.fixture.received(takeKey("union")), []);
      assert.deepEqual(gone.fixture.received(takeAllKey("union")), []);
      assertTookHeld(present.fixture, "union", marker);
    }
  );
});

describe("a host's literal tile of a struct type is tested as any other placed value", () => {
  /** Places `fixture`'s beacon literal once in its single-slot actuator and once in its repeated-slot actuator. */
  function placeBeacon(authoring: Authoring): void {
    const { page, rule, fixture, call } = authoring;
    append(rule.do(), ...call(fixture.take.beacon, fixture.beacon));
    append(page.appendNewRule()!.do(), ...call(fixture.takeAll.beacon, fixture.beacon));
  }

  testEachPlacement(
    "a literal its type's existence hook reports gone gates both slots; the same literal holding a present value passes",
    (placement) => {
      const gone = newBrain(placement);
      placeBeacon(gone);
      const present = newBrain(placement);
      present.fixture.light(true);
      placeBeacon(present);

      const goneOutcome = buildAndRun(gone.environment, gone.brainDef);
      const presentOutcome = buildAndRun(present.environment, present.brainDef);

      assertRanClean(goneOutcome);
      assertRanClean(presentOutcome);
      assert.deepEqual(gone.fixture.received(takeKey("beacon")), []);
      assert.deepEqual(gone.fixture.received(takeAllKey("beacon")), []);
      assertTookHeld(present.fixture, "beacon", present.fixture.beacon.value as Value);
    }
  );
});

describe("a literal tile of a nullable number type is tested as any other placed value", () => {
  testEachPlacement(
    "holding nil, it gates its actuator off; holding a number, the actuator runs with it",
    (placement) => {
      const run = (value: number | undefined) => {
        const authoring = newBrain(placement);
        const nullableNumber = authoring.environment.brainServices.runtime.types.addNullableType(CoreTypeIds.Number);
        append(
          authoring.rule.do(),
          ...authoring.call(authoring.fixture.record, literal(authoring, nullableNumber, value))
        );
        const outcome = buildAndRun(authoring.environment, authoring.brainDef);
        assertRanClean(outcome);
        return authoring.fixture.received(Keys.record);
      };

      assert.deepEqual(run(undefined), []);
      assert.deepEqual(run(5), [[mkNumberValue(5)]]);
    }
  );
});

describe("the emitted nothing test depends on the placed value's static type", () => {
  /** The `[op, a, b]` triple of each instruction in a run of instructions. */
  type Shape = ReturnType<typeof __test__doSectionShape>;

  /** The shape of the first rule's DO section. */
  function doSectionShape(authoring: Authoring): Shape {
    const build = authoring.environment.linkBrain(authoring.brainDef);
    assert.ok(build.program, "the brain must link");
    return __test__doSectionShape(build.program.program.functions.get(0)!.code);
  }

  /**
   * The DO-section shape of `[actuator] [sensor]`, for a one-slot actuator and
   * an inline sensor: the sensor's call, `nothingTest` (the value's nothing
   * test, then its conversion when it has one), the actuator's dispatch, and
   * the gate tail. Constant and action ids are read off `shape`.
   */
  function expectedShape(shape: Shape, nothingTest: Shape): Shape {
    const nil = shape[1][1];
    return [
      [Op.DO_START, undefined, undefined],
      [Op.PUSH_CONST_VAL, nil, undefined],
      [Op.HOST_ACTION_CALL, shape[2][1], 0],
      ...nothingTest,
      [Op.STACK_SET_REL, 0, undefined],
      [Op.HOST_ACTION_CALL, shape[4 + nothingTest.length][1], 1],
      [Op.JMP, 4, undefined],
      [Op.POP, undefined, undefined],
      [Op.POP, undefined, undefined],
      [Op.PUSH_CONST_VAL, nil, undefined],
      [Op.DO_END, undefined, undefined],
    ];
  }

  testEachPlacement("a number, boolean, string, enum, and nil literal are placed with no test", (placement) => {
    /** A literal's name, the tiles of a call placing it in its single-slot actuator in an authoring, and its push opcode. */
    type LiteralCase = [string, (authoring: Authoring) => IBrainTileDef[], Op];
    const cases: LiteralCase[] = [
      [
        "number",
        (authoring) => authoring.call(authoring.fixture.record, literal(authoring, CoreTypeIds.Number, 5)),
        Op.PUSH_CONST_NUM,
      ],
      [
        "boolean",
        (authoring) => authoring.call(authoring.fixture.flag, literal(authoring, CoreTypeIds.Boolean, false)),
        Op.PUSH_CONST_VAL,
      ],
      [
        "string",
        (authoring) => authoring.call(authoring.fixture.text, literal(authoring, CoreTypeIds.String, "")),
        Op.PUSH_CONST_STR,
      ],
      ["enum", (authoring) => authoring.call(authoring.fixture.take.shade, authoring.fixture.dim), Op.PUSH_CONST_VAL],
      [
        "nil",
        (authoring) => authoring.call(authoring.fixture.mark, literal(authoring, CoreTypeIds.Nil, undefined)),
        Op.PUSH_CONST_VAL,
      ],
    ];
    for (const [name, place, pushOp] of cases) {
      const authoring = newBrain(placement);
      append(authoring.rule.do(), ...place(authoring));

      const shape = doSectionShape(authoring);

      assert.deepEqual(
        shape,
        [
          [Op.DO_START, undefined, undefined],
          [Op.PUSH_CONST_VAL, shape[1][1], undefined],
          [pushOp, shape[2][1], undefined],
          [Op.STACK_SET_REL, 0, undefined],
          [Op.HOST_ACTION_CALL, shape[4][1], 1],
          [Op.DO_END, undefined, undefined],
        ],
        `for the ${name} literal`
      );
    }
  });

  testEachPlacement("a host's literal tile of a struct type is tested by truthiness alone", (placement) => {
    const authoring = newBrain(placement);
    append(authoring.rule.do(), ...authoring.call(authoring.fixture.take.beacon, authoring.fixture.beacon));

    const shape = doSectionShape(authoring);

    const nil = shape[1][1];
    assert.deepEqual(shape, [
      [Op.DO_START, undefined, undefined],
      [Op.PUSH_CONST_VAL, nil, undefined],
      [Op.PUSH_CONST_VAL, shape[2][1], undefined],
      [Op.DUP, undefined, undefined],
      [Op.JMP_IF_FALSE, 4, undefined],
      [Op.STACK_SET_REL, 0, undefined],
      [Op.HOST_ACTION_CALL, shape[6][1], 1],
      [Op.JMP, 4, undefined],
      [Op.POP, undefined, undefined],
      [Op.POP, undefined, undefined],
      [Op.PUSH_CONST_VAL, nil, undefined],
      [Op.DO_END, undefined, undefined],
    ]);
  });

  testEachPlacement("a number is tested with its `!= nil` operator", (placement) => {
    const authoring = newBrain(placement);
    append(authoring.rule.do(), ...authoring.call(authoring.fixture.record, authoring.fixture.five));

    const shape = doSectionShape(authoring);

    assert.deepEqual(
      shape,
      expectedShape(shape, [
        [Op.DUP, undefined, undefined],
        [Op.PUSH_CONST_VAL, shape[1][1], undefined],
        [Op.HOST_CALL, CoreFuncId.OpNotEqualToNumberNil, 2],
        [Op.JMP_IF_FALSE, 4, undefined],
      ])
    );
  });

  testEachPlacement("a struct is tested by truthiness alone", (placement) => {
    const authoring = newBrain(placement);
    append(authoring.rule.do(), ...authoring.call(authoring.fixture.mark, authoring.fixture.pos));

    const shape = doSectionShape(authoring);

    assert.deepEqual(
      shape,
      expectedShape(shape, [
        [Op.DUP, undefined, undefined],
        [Op.JMP_IF_FALSE, 4, undefined],
      ])
    );
  });

  testEachPlacement("a list passes when truthy or a list", (placement) => {
    const authoring = newBrain(placement);
    append(authoring.rule.do(), ...authoring.call(authoring.fixture.take.list, authoring.fixture.held.list));

    const shape = doSectionShape(authoring);

    assert.deepEqual(
      shape,
      expectedShape(shape, [
        [Op.DUP, undefined, undefined],
        [Op.JMP_IF_TRUE, 4, undefined],
        [Op.DUP, undefined, undefined],
        [Op.TYPE_CHECK, NativeType.List, undefined],
        [Op.JMP_IF_FALSE, 4, undefined],
      ])
    );
  });

  testEachPlacement(
    "a union passes when truthy or one of its members' boolean, number, and string types",
    (placement) => {
      const authoring = newBrain(placement);
      append(authoring.rule.do(), ...authoring.call(authoring.fixture.take.union, authoring.fixture.held.union));

      const shape = doSectionShape(authoring);

      assert.deepEqual(
        shape,
        expectedShape(shape, [
          [Op.DUP, undefined, undefined],
          [Op.JMP_IF_TRUE, 10, undefined],
          [Op.DUP, undefined, undefined],
          [Op.TYPE_CHECK, NativeType.Boolean, undefined],
          [Op.JMP_IF_TRUE, 7, undefined],
          [Op.DUP, undefined, undefined],
          [Op.TYPE_CHECK, NativeType.Number, undefined],
          [Op.JMP_IF_TRUE, 4, undefined],
          [Op.DUP, undefined, undefined],
          [Op.TYPE_CHECK, NativeType.String, undefined],
          [Op.JMP_IF_FALSE, 4, undefined],
        ])
      );
    }
  );

  testEachPlacement(
    "an Any-typed value passes when truthy or a boolean, number, string, list, map, or buffer",
    (placement) => {
      const authoring = newBrain(placement);
      append(authoring.rule.do(), ...authoring.call(authoring.fixture.take.any, authoring.fixture.held.any));

      const shape = doSectionShape(authoring);

      assert.deepEqual(
        shape,
        expectedShape(shape, [
          [Op.DUP, undefined, undefined],
          [Op.JMP_IF_TRUE, 19, undefined],
          [Op.DUP, undefined, undefined],
          [Op.TYPE_CHECK, NativeType.Boolean, undefined],
          [Op.JMP_IF_TRUE, 16, undefined],
          [Op.DUP, undefined, undefined],
          [Op.TYPE_CHECK, NativeType.Number, undefined],
          [Op.JMP_IF_TRUE, 13, undefined],
          [Op.DUP, undefined, undefined],
          [Op.TYPE_CHECK, NativeType.String, undefined],
          [Op.JMP_IF_TRUE, 10, undefined],
          [Op.DUP, undefined, undefined],
          [Op.TYPE_CHECK, NativeType.List, undefined],
          [Op.JMP_IF_TRUE, 7, undefined],
          [Op.DUP, undefined, undefined],
          [Op.TYPE_CHECK, NativeType.Map, undefined],
          [Op.JMP_IF_TRUE, 4, undefined],
          [Op.DUP, undefined, undefined],
          [Op.TYPE_CHECK, NativeType.Buffer, undefined],
          [Op.JMP_IF_FALSE, 4, undefined],
        ])
      );
    }
  );

  testEachPlacement("a converted value is tested once, before its conversion", (placement) => {
    const authoring = newBrain(placement);
    append(authoring.rule.do(), ...authoring.call(authoring.fixture.text, authoring.fixture.five));

    const shape = doSectionShape(authoring);

    assert.deepEqual(
      shape,
      expectedShape(shape, [
        [Op.DUP, undefined, undefined],
        [Op.PUSH_CONST_VAL, shape[1][1], undefined],
        [Op.HOST_CALL, CoreFuncId.OpNotEqualToNumberNil, 2],
        [Op.JMP_IF_FALSE, 5, undefined],
        [Op.HOST_CALL, CoreFuncId.ConvNumberToString, 1],
      ])
    );
  });
});

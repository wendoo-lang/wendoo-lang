/**
 * A value placed in an action's anonymous slot gates the call: when the value
 * is nothing, the action is not dispatched, so an actuator does not run and a
 * sensor reads nil. A number, boolean, or string value is nothing exactly when
 * nil; a value of any other static type is nothing when nil, void, unknown, an
 * error value, or a struct its type's existence hook reports gone. A literal of
 * non-nullable number, boolean, string, or enum type and the nil literal are
 * never tested; a literal of any other type, a nullable number included, is
 * tested as any other value is. An empty slot gates nothing: it arrives as nil
 * and the action takes its own fallback. These tests run brains on the VM.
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
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  type AsyncHandle,
  bag,
  CoreFuncId,
  CoreHostActions,
  CoreOpId,
  CoreParameterId,
  CoreTypeIds,
  ErrorCode,
  type ErrorValue,
  FALSE_VALUE,
  type HandleId,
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

/** Tiles and observations the fixture module contributes to a test environment. */
interface Fixture {
  readonly module: WendooModule;
  /** Actuator taking one anonymous number. */
  readonly record: IBrainTileDef;
  /** Actuator taking one anonymous boolean. */
  readonly flag: IBrainTileDef;
  /** Actuator taking one anonymous string. */
  readonly text: IBrainTileDef;
  /** Actuator taking one anonymous `Pos`. */
  readonly mark: IBrainTileDef;
  /** Actuator taking an anonymous `Pos` and an anonymous number. */
  readonly pair: IBrainTileDef;
  /** Actuator gathering any number of anonymous numbers into one list. */
  readonly gather: IBrainTileDef;
  /** Asynchronous actuator taking one anonymous number; settles its handle at once. */
  readonly defer: IBrainTileDef;
  /** Sensor taking one anonymous `Pos`, reading true. */
  readonly probe: IBrainTileDef;
  /** Sensor taking one anonymous number, reading true and writing its run count to its `runs` output. */
  readonly scan: IBrainTileDef;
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
  /** Sets the value every `held` sensor reads; nil until called. */
  hold(value: Value): void;
  /** Sets whether the beacon `beacon` resolves is lit; unlit until called. */
  light(lit: boolean): void;
  /** Received values of every dispatch, keyed by the dispatched action's key, in dispatch order. */
  received(key: string): Received[];
  /** Number of `five` dispatches. */
  fiveCalls(): number;
}

/** Keys of the fixture's recording actions. */
const Keys = {
  record: "placednil.record",
  flag: "placednil.flag",
  text: "placednil.text",
  mark: "placednil.mark",
  pair: "placednil.pair",
  gather: "placednil.gather",
  defer: "placednil.defer",
  probe: "placednil.probe",
  scan: "placednil.scan",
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
  const anonPos = param(kAnonPosParamId, { name: "pos", anonymous: true });
  const recorder = (key: string, callDef: ReturnType<typeof mkCallDef>) =>
    createHostActuator({
      key,
      ...ids(),
      callDef,
      fn: {
        exec: (_ctx, args: ReadonlyList<Value>): Value => {
          receive(key, args);
          return VOID_VALUE;
        },
      },
    });
  const reader = (key: string, outputType: TypeId, read: () => Value) =>
    createHostSensor({ key, ...ids(), callDef: mkCallDef(bag()), outputType, inline: true, fn: { exec: read } });

  const record = recorder(Keys.record, mkCallDef(bag(anonNumber)));
  const flag = recorder(
    Keys.flag,
    mkCallDef(bag(param(CoreParameterId.AnonymousBoolean, { name: "value", anonymous: true })))
  );
  const text = recorder(
    Keys.text,
    mkCallDef(bag(param(CoreParameterId.AnonymousString, { name: "value", anonymous: true })))
  );
  const mark = recorder(Keys.mark, mkCallDef(bag(anonPos)));
  const pair = recorder(Keys.pair, mkCallDef(bag(anonPos, anonNumber)));
  const gather = recorder(Keys.gather, mkCallDef(bag(repeated(anonNumber, { min: 0 }))));
  const defer = createHostActuator({
    key: Keys.defer,
    ...ids(),
    callDef: mkCallDef(bag(anonNumber)),
    isAsync: true,
    fn: {
      exec: (_ctx, args: ReadonlyList<Value>, handle: AsyncHandle): void => {
        receive(Keys.defer, args);
        handle.resolve(VOID_VALUE);
      },
    },
  });
  const probe = createHostSensor({
    key: Keys.probe,
    ...ids(),
    callDef: mkCallDef(bag(anonPos)),
    outputType: CoreTypeIds.Boolean,
    fn: {
      exec: (_ctx, args: ReadonlyList<Value>): Value => {
        receive(Keys.probe, args);
        return TRUE_VALUE;
      },
    },
  });
  const scan = createHostSensor({
    key: Keys.scan,
    ...ids(),
    callDef: mkCallDef(bag(anonNumber)),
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
  const [runs] = buildDescriptorOutputTiles(scan.descriptor.outputs!);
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
  for (const kind of heldKinds) {
    const anonHeld = param(heldParamId(kind), { name: "value", anonymous: true });
    take[kind] = recorder(takeKey(kind), mkCallDef(bag(anonHeld)));
    takeAll[kind] = recorder(takeAllKey(kind), mkCallDef(bag(repeated(anonHeld, { min: 0 }))));
    held[kind] = reader(`placednil.held-${kind}`, kHeldTypeIds[kind], () => heldValue);
  }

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
      for (const actuator of [record, flag, text, mark, pair, gather, defer]) {
        api.registerHostActuator(actuator);
      }
      for (const sensor of [probe, scan, pos, voidPos, noFlag, noText, notANumber, five]) {
        api.registerHostSensor(sensor);
      }
      for (const kind of heldKinds) {
        api.registerHostActuator(take[kind]);
        api.registerHostActuator(takeAll[kind]);
        api.registerHostSensor(held[kind]);
      }
      api.registerTile(runs);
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
    defer: defer.tile,
    probe: probe.tile,
    scan: scan.tile,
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
    received: (key) => received.get(key) ?? [],
    fiveCalls: () => fiveCalls,
  };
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
}

/** An environment carrying a fresh fixture, and an empty single-rule brain in it. */
function newBrain(): Authoring {
  const fixture = createFixture();
  const environment = createWendooEnvironment({ modules: [coreModule(), fixture.module] });
  const tiles = environment.brainServices.edit.tiles;
  const brainDef = BrainDef.emptyBrainDef(environment.brainServices, "Placed Nil Brain");
  const page = brainDef.pages().get(0) as BrainPageDef;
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
  const errors = build.diagnostics
    .toArray()
    .filter((d) => d.severity === "error")
    .map((d) => d.code);
  return { errors, faults, gates, handles, variable: (name) => brain.getVariable(name) };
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

describe("an actuator whose placed anonymous value evaluates to nothing does not run", () => {
  test("a never-assigned struct variable gates the actuator off", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const target = variable(brainDef, "target", kPosTypeId);

    append(rule.do(), fixture.mark, target);

    const outcome = buildAndRun(environment, brainDef, 2);

    assertRanClean(outcome);
    assert.deepEqual(fixture.received(Keys.mark), []);
  });

  test("the same variable, assigned, runs the actuator with its value", () => {
    const { environment, brainDef, rule, fixture, assign } = newBrain();
    const target = variable(brainDef, "target", kPosTypeId);

    append(rule.do(), target, assign, fixture.pos);
    const child = rule.appendNewRule()!;
    append(child.do(), fixture.mark, target);

    const outcome = buildAndRun(environment, brainDef, 2);

    assertRanClean(outcome);
    assert.deepEqual(tags(fixture.received(Keys.mark)), [[NativeType.Struct], [NativeType.Struct]]);
  });

  test("a number read through a nil accessor chain gates the actuator off", () => {
    const { environment, brainDef, rule, fixture, posX } = newBrain();
    const target = variable(brainDef, "target", kPosTypeId);

    append(rule.do(), fixture.record, target, posX);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(fixture.received(Keys.record), []);
  });

  test("a void struct, a nil boolean, and a nil string each gate their actuator off", () => {
    const { environment, brainDef, page, rule, fixture } = newBrain();

    append(rule.do(), fixture.mark, fixture.voidPos);
    append(page.appendNewRule()!.do(), fixture.flag, fixture.noFlag);
    append(page.appendNewRule()!.do(), fixture.text, fixture.noText);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(fixture.received(Keys.mark), []);
    assert.deepEqual(fixture.received(Keys.flag), []);
    assert.deepEqual(fixture.received(Keys.text), []);
  });
});

describe("one placed anonymous value evaluating to nothing gates the whole call", () => {
  test("a nil first argument gates the call and no later argument evaluates", () => {
    const { environment, brainDef, rule, fixture } = newBrain();
    const target = variable(brainDef, "target", kPosTypeId);

    append(rule.do(), fixture.pair, target, fixture.five);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(fixture.received(Keys.pair), []);
    assert.equal(fixture.fiveCalls(), 0, "the argument after the nil one never evaluated");
  });

  test("a nil second argument gates the call after the first evaluated", () => {
    const { environment, brainDef, rule, fixture, posX } = newBrain();
    const target = variable(brainDef, "target", kPosTypeId);

    append(rule.do(), fixture.pair, fixture.pos, target, posX);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(fixture.received(Keys.pair), []);
  });

  test("every argument present runs the call once with both values", () => {
    const { environment, brainDef, rule, fixture } = newBrain();

    append(rule.do(), fixture.pair, fixture.pos, fixture.five);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(tags(fixture.received(Keys.pair)), [[NativeType.Struct, NativeType.Number]]);
  });

  test("one nil element of a repeated slot gates the call", () => {
    const authoring = newBrain();
    const { environment, brainDef, page, rule, fixture, posX } = authoring;
    const target = variable(brainDef, "target", kPosTypeId);

    append(rule.do(), fixture.gather, fixture.five, target, posX, literal(authoring, CoreTypeIds.Number, 2));
    append(page.appendNewRule()!.do(), fixture.gather, fixture.five, literal(authoring, CoreTypeIds.Number, 2));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    const gathered = fixture.received(Keys.gather);
    assert.equal(gathered.length, 1, "only the call with every element present ran");
    assert.equal(gathered[0][0].t, NativeType.List);
  });
});

describe("a sensor whose placed anonymous value evaluates to nothing reads nil", () => {
  test("a nil filter gates the sensor off and its rule does not fire, without a fault", () => {
    const authoring = newBrain();
    const { environment, brainDef, rule, fixture } = authoring;
    const target = variable(brainDef, "target", kPosTypeId);

    append(rule.when(), fixture.probe, target);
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

  test("an assigned filter runs the sensor and its rule fires", () => {
    const authoring = newBrain();
    const { environment, brainDef, rule, fixture, assign } = authoring;
    const target = variable(brainDef, "target", kPosTypeId);

    append(rule.do(), target, assign, fixture.pos);
    const child = rule.appendNewRule()!;
    append(child.when(), fixture.probe, target);
    append(child.do(), fixture.record, literal(authoring, CoreTypeIds.Number, 1));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.equal(fixture.received(Keys.probe).length, 1);
    assert.equal(fixture.received(Keys.record).length, 1);
  });

  test("a gated sensor writes none of its outputs: they hold the value its last run wrote, or nil before any run", () => {
    const { environment, brainDef, page, rule, fixture, assign, or, open, close, posX } = newBrain();
    const count = variable(brainDef, "count", CoreTypeIds.Number);
    const target = variable(brainDef, "target", kPosTypeId);
    const seen = variable(brainDef, "seen", CoreTypeIds.Number);
    const never = variable(brainDef, "never", CoreTypeIds.Number);

    // Think 1 scans with count 0 and writes runs = 1; the second rule then sets count to nil.
    append(rule.when(), open, fixture.scan, count, close, or, fixture.five);
    append(rule.do(), seen, assign, fixture.runs);
    append(page.appendNewRule()!.do(), count, assign, target, posX);
    // A scan that is gated on every think, read in its own rule.
    const unrun = page.appendNewRule()!;
    append(unrun.when(), open, fixture.scan, target, posX, close, or, fixture.five);
    append(unrun.do(), never, assign, fixture.runs);

    const outcome = buildAndRun(environment, brainDef, 3);

    assertRanClean(outcome);
    assert.deepEqual(tags(fixture.received(Keys.scan)), [[NativeType.Number]], "only think 1's scan ran");
    assert.deepEqual(outcome.variable("seen"), mkNumberValue(1), "think 3 still reads think 1's output");
    assert.equal(outcome.variable("never")?.t, NativeType.Nil, "an output never written reads nil");
  });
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
  test("0, false, the empty string, and not-a-number each run their actuator", () => {
    const { environment, brainDef, page, rule, fixture } = newBrain();
    const zero = variable(brainDef, "zero", CoreTypeIds.Number);
    const off = variable(brainDef, "off", CoreTypeIds.Boolean);
    const empty = variable(brainDef, "empty", CoreTypeIds.String);

    append(rule.do(), fixture.record, zero);
    append(page.appendNewRule()!.do(), fixture.flag, off);
    append(page.appendNewRule()!.do(), fixture.text, empty);
    append(page.appendNewRule()!.do(), fixture.record, fixture.notANumber);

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

describe("an empty anonymous slot gates nothing", () => {
  test("a bare actuator runs, its empty slot arriving as nil", () => {
    const { environment, brainDef, rule, fixture } = newBrain();

    append(rule.do(), fixture.mark);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(tags(fixture.received(Keys.mark)), [[NativeType.Nil]]);
  });

  test("a placed literal is never tested: the nil literal arrives as nil, as an empty slot does", () => {
    const authoring = newBrain();
    const { environment, brainDef, rule, fixture } = authoring;

    append(rule.do(), fixture.mark, literal(authoring, CoreTypeIds.Nil, undefined));

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(tags(fixture.received(Keys.mark)), [[NativeType.Nil]]);
  });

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

describe("a gated asynchronous call allocates no handle", () => {
  test("gated thinks dispatch nothing, and the first present call takes the handle an ungated run takes first", () => {
    const authoring = newBrain();
    const { environment, brainDef, page, rule, fixture, assign, posX } = authoring;
    const tiles = environment.brainServices.edit.tiles;
    const target = variable(brainDef, "target", kPosTypeId);
    const tick = variable(brainDef, "tick", CoreTypeIds.Number);

    // Thinks 1..6 defer a nil number: the counter assigns the target on think 6, after the defer.
    append(rule.do(), fixture.defer, target, posX);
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

    const control = newBrain();
    append(control.rule.do(), control.fixture.defer, control.fixture.five);
    const ungated = buildAndRun(control.environment, control.brainDef, 1);

    assertRanClean(gated);
    assertRanClean(ungated);
    assert.equal(fixture.received(Keys.defer).length, 2, "only the two thinks after the assignment dispatched");
    assert.equal(gated.handles.length, 2);
    assert.equal(gated.handles[0], ungated.handles[0], "no gated think allocated a handle");
  });
});

/** Places `fixture`'s held sensor of `kind` once in its single-slot actuator and once in its repeated-slot actuator. */
function placeHeld(authoring: Authoring, kind: HeldKind): void {
  const { page, rule, fixture } = authoring;
  append(rule.do(), fixture.take[kind], fixture.held[kind]);
  append(page.appendNewRule()!.do(), fixture.takeAll[kind], fixture.held[kind]);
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
  test("an empty list, an empty map, and an empty buffer each run their actuator, in a single slot and a repeated slot", () => {
    const empties: [HeldKind, Value][] = [
      ["list", mkListValue(kNumberListTypeId, List.empty<Value>())],
      ["map", { t: NativeType.Map, typeId: kNumberMapTypeId, v: new ValueDict() }],
      ["buffer", mkBufferValueFromHex("")],
    ];
    for (const [kind, empty] of empties) {
      const authoring = newBrain();
      authoring.fixture.hold(empty);
      placeHeld(authoring, kind);

      const outcome = buildAndRun(authoring.environment, authoring.brainDef);

      assertRanClean(outcome);
      assertTookHeld(authoring.fixture, kind, empty);
    }
  });

  test("0, not-a-number, false, and the empty string held in an Any-typed and a union-typed value each pass", () => {
    const falsy: Value[] = [mkNumberValue(0), mkNumberValue(Number.NaN), FALSE_VALUE, mkStringValue("")];
    for (const kind of ["any", "union"] as const) {
      for (const value of falsy) {
        const authoring = newBrain();
        authoring.fixture.hold(value);
        placeHeld(authoring, kind);

        const outcome = buildAndRun(authoring.environment, authoring.brainDef);

        assertRanClean(outcome);
        assertTookHeld(authoring.fixture, kind, value);
      }
    }
  });
});

describe("a value of a nullable static type other than number, boolean, and string", () => {
  test("a nullable union and a nullable list each pass a present falsy value and gate on nil", () => {
    const falsy: [HeldKind, Value][] = [
      ["nullableUnion", mkNumberValue(0)],
      ["nullableList", mkListValue(kNumberListTypeId, List.empty<Value>())],
    ];
    for (const [kind, value] of falsy) {
      const present = newBrain();
      present.fixture.hold(value);
      placeHeld(present, kind);
      const absent = newBrain();
      placeHeld(absent, kind);

      const presentOutcome = buildAndRun(present.environment, present.brainDef);
      const absentOutcome = buildAndRun(absent.environment, absent.brainDef);

      assertRanClean(presentOutcome);
      assertRanClean(absentOutcome);
      assertTookHeld(present.fixture, kind, value);
      assert.deepEqual(absent.fixture.received(takeKey(kind)), [], `${kind} single slot gated on nil`);
      assert.deepEqual(absent.fixture.received(takeAllKey(kind)), [], `${kind} repeated slot gated on nil`);
    }
  });
});

describe("a value of a static type other than number, boolean, and string that is nothing gates the call", () => {
  test("nil, void, unknown, and an error value held in an Any-typed and a union-typed value each gate both slots", () => {
    const error: Value = { t: "err", e: { code: ErrorCode.HostError, message: "placed error" } };
    for (const kind of ["any", "union"] as const) {
      for (const nothing of [NIL_VALUE, VOID_VALUE, UNKNOWN_VALUE, error]) {
        const authoring = newBrain();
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
  });

  test("a struct its existence hook reports gone, held in a union-typed value, gates both slots; a present one passes", () => {
    const gone = newBrain();
    gone.fixture.hold(mkNativeStructValue(kMarkerTypeId, { present: false } satisfies MarkerHandle));
    placeHeld(gone, "union");
    const present = newBrain();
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
  });
});

describe("a host's literal tile of a struct type is tested as any other placed value", () => {
  /** Places `fixture`'s beacon literal once in its single-slot actuator and once in its repeated-slot actuator. */
  function placeBeacon(authoring: Authoring): void {
    const { page, rule, fixture } = authoring;
    append(rule.do(), fixture.take.beacon, fixture.beacon);
    append(page.appendNewRule()!.do(), fixture.takeAll.beacon, fixture.beacon);
  }

  test("a literal its type's existence hook reports gone gates both slots; the same literal holding a present value passes", () => {
    const gone = newBrain();
    placeBeacon(gone);
    const present = newBrain();
    present.fixture.light(true);
    placeBeacon(present);

    const goneOutcome = buildAndRun(gone.environment, gone.brainDef);
    const presentOutcome = buildAndRun(present.environment, present.brainDef);

    assertRanClean(goneOutcome);
    assertRanClean(presentOutcome);
    assert.deepEqual(gone.fixture.received(takeKey("beacon")), []);
    assert.deepEqual(gone.fixture.received(takeAllKey("beacon")), []);
    assertTookHeld(present.fixture, "beacon", present.fixture.beacon.value as Value);
  });
});

describe("a literal tile of a nullable number type is tested as any other placed value", () => {
  test("holding nil, it gates its actuator off; holding a number, the actuator runs with it", () => {
    const run = (value: number | undefined) => {
      const authoring = newBrain();
      const nullableNumber = authoring.environment.brainServices.runtime.types.addNullableType(CoreTypeIds.Number);
      append(authoring.rule.do(), authoring.fixture.record, literal(authoring, nullableNumber, value));
      const outcome = buildAndRun(authoring.environment, authoring.brainDef);
      assertRanClean(outcome);
      return authoring.fixture.received(Keys.record);
    };

    assert.deepEqual(run(undefined), []);
    assert.deepEqual(run(5), [[mkNumberValue(5)]]);
  });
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
   * an inline sensor: the sensor's call, `nothingTest`, the actuator's
   * dispatch, and the gate tail. Constant and action ids are read off `shape`.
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

  test("a number, boolean, string, enum, and nil literal are placed with no test", () => {
    /** A literal's name, its single-slot actuator and its tile in an authoring, and its push opcode. */
    type LiteralCase = [string, (authoring: Authoring) => [IBrainTileDef, IBrainTileDef], Op];
    const cases: LiteralCase[] = [
      [
        "number",
        (authoring) => [authoring.fixture.record, literal(authoring, CoreTypeIds.Number, 5)],
        Op.PUSH_CONST_NUM,
      ],
      [
        "boolean",
        (authoring) => [authoring.fixture.flag, literal(authoring, CoreTypeIds.Boolean, false)],
        Op.PUSH_CONST_VAL,
      ],
      [
        "string",
        (authoring) => [authoring.fixture.text, literal(authoring, CoreTypeIds.String, "")],
        Op.PUSH_CONST_STR,
      ],
      ["enum", (authoring) => [authoring.fixture.take.shade, authoring.fixture.dim], Op.PUSH_CONST_VAL],
      [
        "nil",
        (authoring) => [authoring.fixture.mark, literal(authoring, CoreTypeIds.Nil, undefined)],
        Op.PUSH_CONST_VAL,
      ],
    ];
    for (const [name, place, pushOp] of cases) {
      const authoring = newBrain();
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

  test("a host's literal tile of a struct type is tested by truthiness alone", () => {
    const authoring = newBrain();
    append(authoring.rule.do(), authoring.fixture.take.beacon, authoring.fixture.beacon);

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

  test("a number is tested with its `!= nil` operator", () => {
    const authoring = newBrain();
    append(authoring.rule.do(), authoring.fixture.record, authoring.fixture.five);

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

  test("a struct is tested by truthiness alone", () => {
    const authoring = newBrain();
    append(authoring.rule.do(), authoring.fixture.mark, authoring.fixture.pos);

    const shape = doSectionShape(authoring);

    assert.deepEqual(
      shape,
      expectedShape(shape, [
        [Op.DUP, undefined, undefined],
        [Op.JMP_IF_FALSE, 4, undefined],
      ])
    );
  });

  test("a list passes when truthy or a list", () => {
    const authoring = newBrain();
    append(authoring.rule.do(), authoring.fixture.take.list, authoring.fixture.held.list);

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

  test("a union passes when truthy or one of its members' boolean, number, and string types", () => {
    const authoring = newBrain();
    append(authoring.rule.do(), authoring.fixture.take.union, authoring.fixture.held.union);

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
  });

  test("an Any-typed value passes when truthy or a boolean, number, string, list, map, or buffer", () => {
    const authoring = newBrain();
    append(authoring.rule.do(), authoring.fixture.take.any, authoring.fixture.held.any);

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
  });
});

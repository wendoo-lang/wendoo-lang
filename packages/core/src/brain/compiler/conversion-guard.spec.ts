/**
 * The implicit conversion of an operator operand, and of a value assigned to a
 * variable or a field, is guarded by the nothing test: a value that is nothing
 * is not converted, nil stands in its place, and the operator or the store
 * sees nothing. A present value converts, a falsy one included. A literal of
 * non-nullable number, boolean, string, or enum type converts untested, the nil
 * literal converts nothing, and a literal of any other type, a nullable number
 * included, is guarded as any other value is. A placed argument value keeps its
 * own test before its conversion. These tests run compiled brains on the VM
 * and pin the emitted instructions.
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
import {
  CoreControlFlowId,
  type IBrainTileDef,
  mkAccessorTileId,
  mkControlFlowTileId,
  mkOperatorTileId,
} from "@wendoo/core/brain";
import { __test__appendTile, __test__doSectionShape } from "@wendoo/core/brain/__test__";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileAccessorDef, BrainTileLiteralDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  bag,
  CoreFuncId,
  CoreOpId,
  CoreParameterId,
  CoreTypeIds,
  CoreTypeNames,
  ErrorCode,
  type ErrorValue,
  FALSE_VALUE,
  mkCallDef,
  mkClosedStructValue,
  mkNativeStructValue,
  mkNullableTypeName,
  mkNumberValue,
  mkStringValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  Op,
  param,
  type StructValue,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  TRUE_VALUE,
  type TypeId,
  UNKNOWN_VALUE,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";

const kPosTypeId = mkTypeId(NativeType.Struct, "GuardPos");
const kPosX = 0;
const kMarkerTypeId = mkTypeId(NativeType.Struct, "GuardMarker");
const kRigTypeId = mkTypeId(NativeType.Struct, "GuardRig");
const kRigPos = 0;
/** A struct type no registry holds, so a field store on it takes the name-keyed path. */
const kPhantomTypeId = mkTypeId(NativeType.Struct, "GuardPhantom");
const kBeaconTypeId = mkTypeId(NativeType.Struct, "GuardBeacon");
const kShadeTypeId = mkTypeId(NativeType.Enum, "GuardShade");
const kShadeDim = "dim";
const kNullableNumberTypeId = mkTypeId(NativeType.Number, mkNullableTypeName(CoreTypeNames.Number));

/** The number every counting conversion converts a value to. */
const kConverted = 42;

/** Static type of the value each {@link HeldKind}'s sensor reads. */
const kHeldTypeIds = {
  number: CoreTypeIds.Number,
  boolean: CoreTypeIds.Boolean,
  string: CoreTypeIds.String,
  any: CoreTypeIds.Any,
  marker: kMarkerTypeId,
} satisfies Readonly<Record<string, TypeId>>;

/** Kind of the value a fixture `held` sensor reads. */
type HeldKind = keyof typeof kHeldTypeIds;

/** Source type of each counting host conversion to number the fixture registers. */
const kCountedSourceTypeIds = {
  any: CoreTypeIds.Any,
  marker: kMarkerTypeId,
  nil: CoreTypeIds.Nil,
  beacon: kBeaconTypeId,
  shade: kShadeTypeId,
  nullableNumber: kNullableNumberTypeId,
} satisfies Readonly<Record<string, TypeId>>;

/** Source of a counting host conversion to number. */
type CountedSource = keyof typeof kCountedSourceTypeIds;

/** Native handle of a `GuardMarker` value; its type's existence hook reports the value gone unless `present`. */
interface MarkerHandle {
  readonly present: boolean;
}

/**
 * Native handle of a `GuardBeacon` value: reports, each time it is called,
 * whether the beacon is lit. The type's existence hook calls it and reports
 * the value gone while the beacon is unlit.
 */
type BeaconResolver = () => boolean;

/** Tiles and observations the fixture module contributes to a test environment. */
interface Fixture {
  readonly module: WendooModule;
  /** Actuator taking one anonymous string, recording each value it receives. */
  readonly text: IBrainTileDef;
  /** Per held kind: an inline sensor declared to read the kind's static type, reading the value held for the kind. */
  readonly held: Readonly<Record<HeldKind, IBrainTileDef>>;
  /** Literal tile of `GuardBeacon` whose value's {@link BeaconResolver} reads the beacon `light` sets. */
  readonly beacon: IBrainTileDef;
  /** Literal tile of the `GuardShade` symbol `dim`. */
  readonly dim: IBrainTileDef;
  /** Sets the value `held[kind]` reads for each kind `values` names; a kind never set reads nil. */
  hold(values: Partial<Record<HeldKind, Value>>): void;
  /** Sets whether the beacon `beacon` resolves is lit; unlit until called. */
  light(lit: boolean): void;
  /** Values `text` received, in dispatch order. */
  texts(): Value[];
  /** Number of calls of the counting conversion from `source` to number. */
  calls(source: CountedSource): number;
  /** Function id of the counting conversion from `source` to number. */
  conversionFnId(source: CountedSource): number;
}

/**
 * The fixture these tests run against: a host module carrying the `GuardPos`
 * struct type, whose starting value has `x` 3, the `GuardRig` struct type,
 * whose starting value holds that `GuardPos` in its `pos` field, the
 * `GuardMarker` struct type with its existence hook, the `GuardBeacon` struct
 * type with its existence hook and its literal tile, the `GuardShade` enum
 * type with its literal tile, the counting conversions to number, and the
 * actions these tests place into rules, with those actions' tiles and the
 * hooks that set what they read and observe what they receive.
 */
function createFixture(): Fixture {
  const heldKinds = Object.keys(kHeldTypeIds) as HeldKind[];
  const countedSources = Object.keys(kCountedSourceTypeIds) as CountedSource[];
  const heldValues = new Map<HeldKind, Value>();
  const calls = new Map<CountedSource, number>();
  const conversionFnIds = new Map<CountedSource, number>();
  const texts: Value[] = [];
  let lit = false;
  let beacon: IBrainTileDef | undefined;
  let dim: IBrainTileDef | undefined;
  let nextId = 0;
  const ids = () => {
    const offset = nextId++;
    return { actionId: TARGET_ACTION_ID_BASE + offset, fnId: TARGET_FUNC_ID_BASE + offset };
  };

  const text = createHostActuator({
    key: "guard.text",
    ...ids(),
    callDef: mkCallDef(bag(param(CoreParameterId.AnonymousString, { name: "value", anonymous: true }))),
    fn: {
      exec: (_ctx, args: ReadonlyList<Value>): Value => {
        texts.push(args.get(0));
        return VOID_VALUE;
      },
    },
  });
  const held = {} as Record<HeldKind, ReturnType<typeof createHostSensor>>;
  const heldTiles = {} as Record<HeldKind, IBrainTileDef>;
  for (const kind of heldKinds) {
    held[kind] = createHostSensor({
      key: `guard.held-${kind}`,
      ...ids(),
      callDef: mkCallDef(bag()),
      outputType: kHeldTypeIds[kind],
      inline: true,
      fn: { exec: (): Value => heldValues.get(kind) ?? NIL_VALUE },
    });
    heldTiles[kind] = held[kind].tile;
  }

  const module: WendooModule = {
    id: "conversion-guard-spec-host",
    install(api): void {
      api.defineType({
        coreType: NativeType.Struct,
        typeId: kPosTypeId,
        name: "GuardPos",
        atomId: 1024,
        fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: kPosX }]),
        accessors: true,
        zero: mkClosedStructValue(kPosTypeId, List.from<Value>([mkNumberValue(3)])),
      });
      api.defineType({
        coreType: NativeType.Struct,
        typeId: kRigTypeId,
        name: "GuardRig",
        atomId: 1026,
        fields: List.from([{ name: "pos", typeId: kPosTypeId, fieldIndex: kRigPos }]),
        accessors: true,
        zero: mkClosedStructValue(
          kRigTypeId,
          List.from<Value>([mkClosedStructValue(kPosTypeId, List.from<Value>([mkNumberValue(3)]))])
        ),
      });
      api.defineType({
        coreType: NativeType.Struct,
        typeId: kMarkerTypeId,
        name: "GuardMarker",
        atomId: 1025,
        fields: List.empty(),
        exists: (value: StructValue) => (value.native as MarkerHandle).present,
      });
      api.defineType({
        coreType: NativeType.Struct,
        typeId: kBeaconTypeId,
        name: "GuardBeacon",
        atomId: 1027,
        fields: List.empty(),
        exists: (value: StructValue) => (value.native as BeaconResolver)(),
      });
      api.defineType({
        coreType: NativeType.Enum,
        typeId: kShadeTypeId,
        name: "GuardShade",
        atomId: 1028,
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
      api.brainServices.runtime.types.addNullableType(CoreTypeIds.Number);
      for (const source of countedSources) {
        const { fnId } = ids();
        conversionFnIds.set(source, fnId);
        api.registerConversion({
          id: fnId,
          fromType: kCountedSourceTypeIds[source],
          toType: CoreTypeIds.Number,
          cost: 1,
          fn: {
            exec: (): Value => {
              calls.set(source, (calls.get(source) ?? 0) + 1);
              return mkNumberValue(kConverted);
            },
          },
        });
      }
      api.registerHostActuator(text);
      for (const kind of heldKinds) {
        api.registerHostSensor(held[kind]);
      }
    },
  };

  return {
    module,
    text: text.tile,
    held: heldTiles,
    get beacon(): IBrainTileDef {
      assert.ok(beacon, "the fixture module is installed");
      return beacon;
    },
    get dim(): IBrainTileDef {
      assert.ok(dim, "the fixture module is installed");
      return dim;
    },
    hold: (values) => {
      for (const [kind, value] of Object.entries(values) as [HeldKind, Value][]) {
        heldValues.set(kind, value);
      }
    },
    light: (value) => {
      lit = value;
    },
    texts: () => texts,
    calls: (source) => calls.get(source) ?? 0,
    conversionFnId: (source) => conversionFnIds.get(source)!,
  };
}

/** What a test authors against: the environment, a one-page brain whose first rule is empty, and the fixture's tiles. */
interface Authoring {
  readonly environment: WendooEnvironment;
  readonly brainDef: BrainDef;
  readonly page: BrainPageDef;
  /** The page's first rule, created empty with the page. */
  readonly rule: BrainRuleDef;
  readonly fixture: Fixture;
  /** Accessor tile on `GuardPos.x`. */
  readonly posX: IBrainTileDef;
  /** Accessor tile on `GuardRig.pos`. */
  readonly rigPos: IBrainTileDef;
  /** The opening and closing parenthesis tiles. */
  readonly open: IBrainTileDef;
  readonly close: IBrainTileDef;
  /** Accessor tile on the `x` field of the unregistered `GuardPhantom` struct type. */
  readonly phantomX: IBrainTileDef;
  /** The nil literal tile. */
  readonly nil: IBrainTileDef;
  /** Operator tile of `opId`. */
  op(opId: string): IBrainTileDef;
  /** Literal tile carrying `value` of `typeId`, registered in the brain's catalog. */
  literal(typeId: TypeId, value: unknown): IBrainTileDef;
  /** A brain-scoped variable tile of `typeId`, registered in the brain's catalog. */
  variable(name: string, typeId: TypeId): IBrainTileDef;
}

/** An environment carrying a fresh fixture, and a one-page brain in it whose first rule is empty. */
function newBrain(): Authoring {
  const fixture = createFixture();
  const environment = createWendooEnvironment({ modules: [coreModule(), fixture.module] });
  const services = environment.brainServices;
  const brainDef = BrainDef.emptyBrainDef(services, "Conversion Guard Brain");
  const page = brainDef.pages().get(0) as BrainPageDef;
  const register = <T extends IBrainTileDef>(tile: T): T => {
    brainDef.catalog().registerTileDef(tile);
    return tile;
  };
  return {
    environment,
    brainDef,
    page,
    rule: page.children().get(0) as BrainRuleDef,
    fixture,
    posX: services.edit.tiles.get(mkAccessorTileId(kPosTypeId, "x"))!,
    rigPos: services.edit.tiles.get(mkAccessorTileId(kRigTypeId, "pos"))!,
    open: services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!,
    close: services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!,
    phantomX: register(new BrainTileAccessorDef(kPhantomTypeId, "x", CoreTypeIds.Number, { metadata: { label: "x" } })),
    nil: new BrainTileLiteralDef(CoreTypeIds.Nil, undefined, {}, services),
    op: (opId) => services.edit.tiles.get(mkOperatorTileId(opId))!,
    literal: (typeId, value) => register(new BrainTileLiteralDef(typeId, value, {}, services)),
    variable: (name, typeId) =>
      register(new BrainTileVariableDef(`variable:guard.${name}`, name, typeId, `guard.${name}`)),
  };
}

/** Appends `tiles` to a rule side, in order. */
function append(side: ReturnType<BrainRuleDef["do"]>, ...tiles: IBrainTileDef[]): void {
  for (const tile of tiles) {
    __test__appendTile(side, tile);
  }
}

/** Appends a rule to `authoring`'s page whose DO side is `tiles`. */
function addRule(authoring: Authoring, ...tiles: IBrainTileDef[]): void {
  append(authoring.page.appendNewRule()!.do(), ...tiles);
}

/**
 * Appends a rule assigning `tiles` to a fresh variable `name` of `typeId`.
 * Returns the variable's name.
 */
function assignTo(authoring: Authoring, name: string, typeId: TypeId, ...tiles: IBrainTileDef[]): string {
  addRule(authoring, authoring.variable(name, typeId), authoring.op(CoreOpId.Assign), ...tiles);
  return name;
}

/**
 * Appends a rule assigning `tiles` to the `x` field of a fresh `GuardPos`
 * variable `name`, which starts at the type's starting value. Returns the
 * variable's name.
 */
function assignToPosX(authoring: Authoring, name: string, ...tiles: IBrainTileDef[]): string {
  addRule(authoring, authoring.variable(name, kPosTypeId), authoring.posX, authoring.op(CoreOpId.Assign), ...tiles);
  return name;
}

/** What a build-and-run of one brain observed. */
interface RunOutcome {
  /** The value the brain variable `name` holds after the run, or undefined when it holds none. */
  variable(name: string): Value | undefined;
  /** The value of the `x` field of the `GuardPos` brain variable `name` after the run. */
  posX(name: string): Value;
}

/**
 * Links `authoring`'s brain and runs one think of it. Asserts the brain built
 * cleanly and ran without a VM fault.
 */
function buildAndRun(authoring: Authoring): RunOutcome {
  const { environment, brainDef } = authoring;
  const build = environment.linkBrain(brainDef);
  const errors = build.diagnostics
    .toArray()
    .filter((d) => d.severity === "error")
    .map((d) => d.code);
  assert.deepEqual(errors, [], "the brain must build");

  const faults: ErrorValue[] = [];
  const brain = environment.createBrain(brainDef, {
    vmEvents: {
      onFiberFault: ({ err }) => {
        faults.push(err);
      },
    },
  });
  brain.startup();
  brain.think(16);
  assert.deepEqual(
    faults.map((f) => f.code),
    [],
    `the brain must run without faulting: ${faults.map((f) => f.message).join(" | ")}`
  );
  const variable = (name: string) => brain.getVariable(name);
  return {
    variable,
    posX: (name) => {
      const pos = variable(name);
      assert.ok(pos?.t === NativeType.Struct && pos.v !== undefined, `${name} holds a plain struct`);
      return pos.v.get(kPosX);
    },
  };
}

/**
 * Authors the six core conversions of an operator operand, each read off a
 * held sensor and assigned to a variable of the operator's result type, then
 * runs the brain with `held` held. Returns each result in rule order:
 * `not number`, `not string`, `1 + boolean`, `1 + string`, `"score " + number`,
 * and `"a" + boolean`.
 */
function operandResults(held: Partial<Record<HeldKind, Value>>): (Value | undefined)[] {
  const authoring = newBrain();
  const { fixture, op } = authoring;
  fixture.hold(held);
  const one = () => authoring.literal(CoreTypeIds.Number, 1);
  const text = (value: string) => authoring.literal(CoreTypeIds.String, value);
  const names = [
    assignTo(authoring, "notNumber", CoreTypeIds.Boolean, op(CoreOpId.Not), fixture.held.number),
    assignTo(authoring, "notString", CoreTypeIds.Boolean, op(CoreOpId.Not), fixture.held.string),
    assignTo(authoring, "plusBoolean", CoreTypeIds.Number, one(), op(CoreOpId.Add), fixture.held.boolean),
    assignTo(authoring, "plusString", CoreTypeIds.Number, one(), op(CoreOpId.Add), fixture.held.string),
    assignTo(authoring, "joinNumber", CoreTypeIds.String, text("score "), op(CoreOpId.Add), fixture.held.number),
    assignTo(authoring, "joinBoolean", CoreTypeIds.String, text("a"), op(CoreOpId.Add), fixture.held.boolean),
  ];
  const outcome = buildAndRun(authoring);
  return names.map((name) => outcome.variable(name));
}

/**
 * Authors the six core conversions of a value assigned to a variable, each
 * value read off a held sensor, then runs the brain with `held` held. Returns
 * each variable's value in rule order: boolean from number, boolean from
 * string, number from boolean, number from string, string from number, and
 * string from boolean.
 */
function assignedResults(held: Partial<Record<HeldKind, Value>>): (Value | undefined)[] {
  const authoring = newBrain();
  const { fixture } = authoring;
  fixture.hold(held);
  const names = [
    assignTo(authoring, "fromNumber", CoreTypeIds.Boolean, fixture.held.number),
    assignTo(authoring, "fromString", CoreTypeIds.Boolean, fixture.held.string),
    assignTo(authoring, "fromBoolean", CoreTypeIds.Number, fixture.held.boolean),
    assignTo(authoring, "numberFromString", CoreTypeIds.Number, fixture.held.string),
    assignTo(authoring, "textFromNumber", CoreTypeIds.String, fixture.held.number),
    assignTo(authoring, "textFromBoolean", CoreTypeIds.String, fixture.held.boolean),
  ];
  const outcome = buildAndRun(authoring);
  return names.map((name) => outcome.variable(name));
}

/** What one value gives at each of three conversion sites: an operand of `+ 1`, a number variable, and a `GuardPos.x` field. */
interface SiteValues {
  readonly operand: Value | undefined;
  readonly variable: Value | undefined;
  readonly field: Value;
}

/** Authors `$r = <sensor> + 1`, `$n = <sensor>`, and `$p.x = <sensor>`, and runs the brain. */
function runSites(authoring: Authoring, sensor: IBrainTileDef): SiteValues {
  const { op } = authoring;
  assignTo(authoring, "r", CoreTypeIds.Number, sensor, op(CoreOpId.Add), authoring.literal(CoreTypeIds.Number, 1));
  assignTo(authoring, "n", CoreTypeIds.Number, sensor);
  assignToPosX(authoring, "p", sensor);
  const outcome = buildAndRun(authoring);
  return { operand: outcome.variable("r"), variable: outcome.variable("n"), field: outcome.posX("p") };
}

describe("an operator operand that is nothing is not converted, and the operator sees nothing", () => {
  test("each core conversion of a number, boolean, or string operand: `not` is true and `+` is nothing", () => {
    assert.deepEqual(operandResults({}), [TRUE_VALUE, TRUE_VALUE, NIL_VALUE, NIL_VALUE, NIL_VALUE, NIL_VALUE]);
  });

  test("a present operand converts, a falsy one included", () => {
    assert.deepEqual(operandResults({ number: mkNumberValue(0), boolean: FALSE_VALUE, string: mkStringValue("") }), [
      TRUE_VALUE,
      TRUE_VALUE,
      mkNumberValue(1),
      mkNumberValue(1),
      mkStringValue("score 0"),
      mkStringValue("afalse"),
    ]);
    assert.deepEqual(
      operandResults({ number: mkNumberValue(5), boolean: TRUE_VALUE, string: mkStringValue("x") }).slice(0, 3),
      [FALSE_VALUE, FALSE_VALUE, mkNumberValue(2)]
    );
  });
});

describe("an assigned value that is nothing is not converted, and the variable or field holds nothing", () => {
  test("each core conversion of a value assigned to a variable", () => {
    assert.deepEqual(assignedResults({}), [NIL_VALUE, NIL_VALUE, NIL_VALUE, NIL_VALUE, NIL_VALUE, NIL_VALUE]);
  });

  test("a present value assigned to a variable converts, a falsy one included", () => {
    assert.deepEqual(assignedResults({ number: mkNumberValue(0), boolean: FALSE_VALUE, string: mkStringValue("") }), [
      FALSE_VALUE,
      FALSE_VALUE,
      mkNumberValue(0),
      mkNumberValue(0),
      mkStringValue("0"),
      mkStringValue("false"),
    ]);
  });

  test("a boolean and a string assigned to a number field: nothing stands, and a falsy value converts", () => {
    const run = (held: Partial<Record<HeldKind, Value>>) => {
      const authoring = newBrain();
      authoring.fixture.hold(held);
      assignToPosX(authoring, "fromBoolean", authoring.fixture.held.boolean);
      assignToPosX(authoring, "fromString", authoring.fixture.held.string);
      const outcome = buildAndRun(authoring);
      return [outcome.posX("fromBoolean"), outcome.posX("fromString")];
    };

    assert.deepEqual(run({}), [NIL_VALUE, NIL_VALUE]);
    assert.deepEqual(run({ boolean: FALSE_VALUE, string: mkStringValue("") }), [mkNumberValue(0), mkNumberValue(0)]);
  });
});

describe("an assignment used as a value", () => {
  test("an assignment whose conversion leaves nothing feeds nothing to an outer assignment and an outer operator", () => {
    const run = (held: Partial<Record<HeldKind, Value>>) => {
      const authoring = newBrain();
      const { fixture, op, open, close } = authoring;
      fixture.hold(held);
      const b = authoring.variable("b", CoreTypeIds.Boolean);
      const c = authoring.variable("c", CoreTypeIds.Boolean);
      const assign = op(CoreOpId.Assign);
      assignTo(authoring, "a", CoreTypeIds.Number, b, assign, fixture.held.number);
      assignTo(
        authoring,
        "r",
        CoreTypeIds.Number,
        authoring.literal(CoreTypeIds.Number, 1),
        op(CoreOpId.Add),
        open,
        c,
        assign,
        fixture.held.number,
        close
      );
      const outcome = buildAndRun(authoring);
      return ["b", "a", "c", "r"].map((name) => outcome.variable(name));
    };

    assert.deepEqual(run({}), [NIL_VALUE, NIL_VALUE, NIL_VALUE, NIL_VALUE]);
    assert.deepEqual(run({ number: mkNumberValue(0) }), [FALSE_VALUE, mkNumberValue(0), FALSE_VALUE, mkNumberValue(1)]);
    assert.deepEqual(run({ number: mkNumberValue(5) }), [TRUE_VALUE, mkNumberValue(1), TRUE_VALUE, mkNumberValue(2)]);
  });
});

describe("a host conversion is not called for a value that is nothing", () => {
  test("a struct that is nil, void, or gone calls the conversion at no site, and nil stands at each", () => {
    const gone = mkNativeStructValue(kMarkerTypeId, { present: false } satisfies MarkerHandle);
    for (const nothing of [NIL_VALUE, VOID_VALUE, gone]) {
      const authoring = newBrain();
      authoring.fixture.hold({ marker: nothing });

      const sites = runSites(authoring, authoring.fixture.held.marker);

      assert.deepEqual(sites, { operand: NIL_VALUE, variable: NIL_VALUE, field: NIL_VALUE }, `for ${nothing.t}`);
      assert.equal(authoring.fixture.calls("marker"), 0, `no call for ${nothing.t}`);
    }
  });

  test("a present struct calls the conversion once at each site", () => {
    const authoring = newBrain();
    authoring.fixture.hold({ marker: mkNativeStructValue(kMarkerTypeId, { present: true } satisfies MarkerHandle) });

    const sites = runSites(authoring, authoring.fixture.held.marker);

    assert.deepEqual(sites, {
      operand: mkNumberValue(kConverted + 1),
      variable: mkNumberValue(kConverted),
      field: mkNumberValue(kConverted),
    });
    assert.equal(authoring.fixture.calls("marker"), 3);
  });

  test("an Any-typed value that is nil, void, unknown, or an error value calls the conversion at no site, and exactly nil stands at each", () => {
    const error: Value = { t: "err", e: { code: ErrorCode.HostError, message: "held error" } };
    for (const nothing of [NIL_VALUE, VOID_VALUE, UNKNOWN_VALUE, error]) {
      const authoring = newBrain();
      authoring.fixture.hold({ any: nothing });

      const sites = runSites(authoring, authoring.fixture.held.any);

      assert.deepEqual(sites, { operand: NIL_VALUE, variable: NIL_VALUE, field: NIL_VALUE }, `for ${nothing.t}`);
      assert.equal(authoring.fixture.calls("any"), 0, `no call for ${nothing.t}`);
    }
  });

  test("0, not-a-number, false, and the empty string held in an Any-typed value each call the conversion once at each site", () => {
    for (const falsy of [mkNumberValue(0), mkNumberValue(Number.NaN), FALSE_VALUE, mkStringValue("")]) {
      const authoring = newBrain();
      authoring.fixture.hold({ any: falsy });

      const sites = runSites(authoring, authoring.fixture.held.any);

      assert.deepEqual(sites.variable, mkNumberValue(kConverted), `for ${JSON.stringify(falsy)}`);
      assert.equal(authoring.fixture.calls("any"), 3, `three calls for ${JSON.stringify(falsy)}`);
    }
  });
});

describe("a field store by id through a chain of field reads or into a falsy object", () => {
  /** A present `GuardMarker` value when `present`, otherwise nil. */
  const marker = (present: boolean) =>
    present ? mkNativeStructValue(kMarkerTypeId, { present: true } satisfies MarkerHandle) : NIL_VALUE;

  test("a field of a field: a value that is nothing calls the conversion none and nil stands, a present one converts", () => {
    for (const present of [false, true]) {
      const authoring = newBrain();
      authoring.fixture.hold({ marker: marker(present) });
      addRule(
        authoring,
        authoring.variable("rig", kRigTypeId),
        authoring.rigPos,
        authoring.posX,
        authoring.op(CoreOpId.Assign),
        authoring.fixture.held.marker
      );

      const rig = buildAndRun(authoring).variable("rig");

      assert.ok(rig?.t === NativeType.Struct && rig.v !== undefined, "rig holds a plain struct");
      const pos = rig.v.get(kRigPos);
      assert.ok(pos.t === NativeType.Struct && pos.v !== undefined, "rig.pos holds a plain struct");
      assert.deepEqual(pos.v.get(kPosX), present ? mkNumberValue(kConverted) : NIL_VALUE, `present: ${present}`);
      assert.equal(authoring.fixture.calls("marker"), present ? 1 : 0, `present: ${present}`);
    }
  });

  test("a falsy end object skips the store: a value that is nothing calls the conversion none, a present one is converted and discarded", () => {
    for (const present of [false, true]) {
      const authoring = newBrain();
      authoring.fixture.hold({ marker: marker(present) });
      const p = authoring.variable("p", kPosTypeId);
      const assign = authoring.op(CoreOpId.Assign);
      addRule(authoring, p, assign, authoring.nil);
      addRule(authoring, p, authoring.posX, assign, authoring.fixture.held.marker);

      assert.deepEqual(buildAndRun(authoring).variable("p"), NIL_VALUE, `present: ${present}`);
      assert.equal(authoring.fixture.calls("marker"), present ? 1 : 0, `present: ${present}`);
    }
  });
});

describe("a host's literal tile of a struct type is guarded as any other value", () => {
  test("a literal its type's existence hook reports gone calls the conversion at no site, and nil stands at each", () => {
    const authoring = newBrain();

    const sites = runSites(authoring, authoring.fixture.beacon);

    assert.deepEqual(sites, { operand: NIL_VALUE, variable: NIL_VALUE, field: NIL_VALUE });
    assert.equal(authoring.fixture.calls("beacon"), 0);
  });

  test("the same literal holding a present value calls the conversion once at each site", () => {
    const authoring = newBrain();
    authoring.fixture.light(true);

    const sites = runSites(authoring, authoring.fixture.beacon);

    assert.deepEqual(sites, {
      operand: mkNumberValue(kConverted + 1),
      variable: mkNumberValue(kConverted),
      field: mkNumberValue(kConverted),
    });
    assert.equal(authoring.fixture.calls("beacon"), 3);
  });
});

describe("a literal tile of a nullable number type is guarded as any other value", () => {
  test("holding nil, it calls the conversion at no site and nil stands at each; holding a number, it converts at each", () => {
    for (const value of [undefined, 5]) {
      const authoring = newBrain();

      const sites = runSites(authoring, authoring.literal(kNullableNumberTypeId, value));

      const expected =
        value === undefined
          ? { operand: NIL_VALUE, variable: NIL_VALUE, field: NIL_VALUE }
          : {
              operand: mkNumberValue(kConverted + 1),
              variable: mkNumberValue(kConverted),
              field: mkNumberValue(kConverted),
            };
      assert.deepEqual(sites, expected, `holding ${value}`);
      assert.equal(authoring.fixture.calls("nullableNumber"), value === undefined ? 0 : 3, `holding ${value}`);
    }
  });
});

describe("the nil literal converts nothing", () => {
  test("a conversion from nil is not called for the nil literal as an operand, a variable's value, or a field's value", () => {
    const authoring = newBrain();

    const sites = runSites(authoring, authoring.nil);

    assert.deepEqual(sites, { operand: NIL_VALUE, variable: NIL_VALUE, field: NIL_VALUE });
    assert.equal(authoring.fixture.calls("nil"), 0);
  });
});

describe("what a guarded conversion gives in a rule", () => {
  test("not $n is true when $n is a number variable holding nothing", () => {
    const authoring = newBrain();
    const { fixture, op } = authoring;
    const n = authoring.variable("n", CoreTypeIds.Number);
    addRule(authoring, n, op(CoreOpId.Assign), fixture.held.number);

    assignTo(authoring, "r", CoreTypeIds.Boolean, op(CoreOpId.Not), n);

    assert.deepEqual(buildAndRun(authoring).variable("r"), TRUE_VALUE);
  });

  test(`"score " + $s is nothing when $s is a number holding nothing, and a call placing it is suppressed`, () => {
    const run = (held: Value) => {
      const authoring = newBrain();
      const { fixture, op } = authoring;
      fixture.hold({ number: held });
      const s = authoring.variable("s", CoreTypeIds.Number);
      const score = () => [authoring.literal(CoreTypeIds.String, "score "), op(CoreOpId.Add), s];
      addRule(authoring, s, op(CoreOpId.Assign), fixture.held.number);
      assignTo(authoring, "t", CoreTypeIds.String, ...score());
      addRule(authoring, fixture.text, ...score());
      return { text: buildAndRun(authoring).variable("t"), received: fixture.texts() };
    };

    assert.deepEqual(run(NIL_VALUE), { text: NIL_VALUE, received: [] });
    assert.deepEqual(run(mkNumberValue(0)), {
      text: mkStringValue("score 0"),
      received: [mkStringValue("score 0")],
    });
  });
});

describe("the emitted conversion guard", () => {
  /** The `[op, a, b]` triple of each instruction in a run of instructions. */
  type Shape = ReturnType<typeof __test__doSectionShape>;

  /** The shape of the first rule's DO section. */
  function doSectionShape(authoring: Authoring): Shape {
    const build = authoring.environment.linkBrain(authoring.brainDef);
    assert.ok(build.program, "the brain must link");
    return __test__doSectionShape(build.program.program.functions.get(0)!.code);
  }

  /** The guarded conversion `conversionFnId` of a number value, the nil constant at pool index `nil`. */
  function guardedNumberConversion(nil: number | undefined, conversionFnId: number): Shape {
    return [
      [Op.DUP, undefined, undefined],
      [Op.PUSH_CONST_VAL, nil, undefined],
      [Op.HOST_CALL, CoreFuncId.OpNotEqualToNumberNil, 2],
      [Op.JMP_IF_FALSE, 3, undefined],
      [Op.HOST_CALL, conversionFnId, 1],
      [Op.JMP, 3, undefined],
      [Op.POP, undefined, undefined],
      [Op.PUSH_CONST_VAL, nil, undefined],
    ];
  }

  test("a number operand of `not` is tested, then converted, nil standing when it is nothing", () => {
    const authoring = newBrain();
    const { fixture, op } = authoring;
    const r = authoring.variable("r", CoreTypeIds.Boolean);
    append(authoring.rule.do(), r, op(CoreOpId.Assign), op(CoreOpId.Not), fixture.held.number);

    const shape = doSectionShape(authoring);

    const nil = shape[1][1];
    assert.deepEqual(shape, [
      [Op.DO_START, undefined, undefined],
      [Op.PUSH_CONST_VAL, nil, undefined],
      [Op.HOST_ACTION_CALL, shape[2][1], 0],
      ...guardedNumberConversion(nil, CoreFuncId.ConvNumberToBoolean),
      [Op.STACK_SET_REL, 0, undefined],
      [Op.HOST_CALL, CoreFuncId.OpNotBoolean, 1],
      [Op.DUP, undefined, undefined],
      [Op.STORE_VAR_SLOT, shape[14][1], undefined],
      [Op.DO_END, undefined, undefined],
    ]);
  });

  test("a number assigned to a boolean variable is tested, then converted, nil standing when it is nothing", () => {
    const authoring = newBrain();
    const b = authoring.variable("b", CoreTypeIds.Boolean);
    append(authoring.rule.do(), b, authoring.op(CoreOpId.Assign), authoring.fixture.held.number);

    const shape = doSectionShape(authoring);

    const nil = shape[3][1];
    assert.deepEqual(shape, [
      [Op.DO_START, undefined, undefined],
      [Op.HOST_ACTION_CALL, shape[1][1], 0],
      ...guardedNumberConversion(nil, CoreFuncId.ConvNumberToBoolean),
      [Op.DUP, undefined, undefined],
      [Op.STORE_VAR_SLOT, shape[11][1], undefined],
      [Op.DO_END, undefined, undefined],
    ]);
  });

  test("a value stored by field name is tested, then converted, before `SET_FIELD`", () => {
    const authoring = newBrain();
    const phantom = authoring.variable("phantom", kPhantomTypeId);
    append(
      authoring.rule.do(),
      phantom,
      authoring.phantomX,
      authoring.op(CoreOpId.Assign),
      authoring.fixture.held.boolean
    );

    const shape = doSectionShape(authoring);

    // The object is tested after the value converts: a falsy one skips `SET_FIELD`.
    const nil = shape[6][1];
    assert.deepEqual(shape, [
      [Op.DO_START, undefined, undefined],
      [Op.LOAD_VAR_SLOT, shape[1][1], undefined],
      [Op.DUP, undefined, undefined],
      [Op.DUP, undefined, undefined],
      [Op.HOST_ACTION_CALL, shape[4][1], 0],
      [Op.DUP, undefined, undefined],
      [Op.PUSH_CONST_VAL, nil, undefined],
      [Op.HOST_CALL, CoreFuncId.OpNotEqualToBooleanNil, 2],
      [Op.JMP_IF_FALSE, 3, undefined],
      [Op.HOST_CALL, CoreFuncId.ConvBooleanToNumber, 1],
      [Op.JMP, 3, undefined],
      [Op.POP, undefined, undefined],
      [Op.PUSH_CONST_VAL, nil, undefined],
      [Op.STACK_SET_REL, 1, undefined],
      [Op.JMP_IF_FALSE, 5, undefined],
      [Op.PUSH_CONST_STR, shape[15][1], undefined],
      [Op.SWAP, undefined, undefined],
      [Op.SET_FIELD, undefined, undefined],
      [Op.JMP, 2, undefined],
      [Op.POP, undefined, undefined],
      [Op.DO_END, undefined, undefined],
    ]);
  });

  test("a literal operand converts with no test", () => {
    const authoring = newBrain();
    const r = authoring.variable("r", CoreTypeIds.Boolean);
    append(
      authoring.rule.do(),
      r,
      authoring.op(CoreOpId.Assign),
      authoring.op(CoreOpId.Not),
      authoring.literal(CoreTypeIds.Number, 5)
    );

    const shape = doSectionShape(authoring);

    assert.deepEqual(shape, [
      [Op.DO_START, undefined, undefined],
      [Op.PUSH_CONST_VAL, shape[1][1], undefined],
      [Op.PUSH_CONST_NUM, shape[2][1], undefined],
      [Op.HOST_CALL, CoreFuncId.ConvNumberToBoolean, 1],
      [Op.STACK_SET_REL, 0, undefined],
      [Op.HOST_CALL, CoreFuncId.OpNotBoolean, 1],
      [Op.DUP, undefined, undefined],
      [Op.STORE_VAR_SLOT, shape[7][1], undefined],
      [Op.DO_END, undefined, undefined],
    ]);
  });

  test("a boolean, a string, and an enum literal assigned to a number variable convert with no test", () => {
    /** A literal's name, its tile and its conversion's function id in an authoring, and its push opcode. */
    type LiteralCase = [string, (authoring: Authoring) => [IBrainTileDef, number], Op];
    const cases: LiteralCase[] = [
      [
        "boolean",
        (authoring) => [authoring.literal(CoreTypeIds.Boolean, true), CoreFuncId.ConvBooleanToNumber],
        Op.PUSH_CONST_VAL,
      ],
      [
        "string",
        (authoring) => [authoring.literal(CoreTypeIds.String, "7"), CoreFuncId.ConvStringToNumber],
        Op.PUSH_CONST_STR,
      ],
      ["enum", (authoring) => [authoring.fixture.dim, authoring.fixture.conversionFnId("shade")], Op.PUSH_CONST_VAL],
    ];
    for (const [name, place, pushOp] of cases) {
      const authoring = newBrain();
      const n = authoring.variable("n", CoreTypeIds.Number);
      const [tile, conversionFnId] = place(authoring);
      append(authoring.rule.do(), n, authoring.op(CoreOpId.Assign), tile);

      const shape = doSectionShape(authoring);

      assert.deepEqual(
        shape,
        [
          [Op.DO_START, undefined, undefined],
          [pushOp, shape[1][1], undefined],
          [Op.HOST_CALL, conversionFnId, 1],
          [Op.DUP, undefined, undefined],
          [Op.STORE_VAR_SLOT, shape[4][1], undefined],
          [Op.DO_END, undefined, undefined],
        ],
        `for the ${name} literal`
      );
    }
  });

  test("a host's literal tile of a struct type is tested, then converted, nil standing when it is nothing", () => {
    const authoring = newBrain();
    const n = authoring.variable("n", CoreTypeIds.Number);
    append(authoring.rule.do(), n, authoring.op(CoreOpId.Assign), authoring.fixture.beacon);

    const shape = doSectionShape(authoring);

    const nil = shape[7][1];
    assert.deepEqual(shape, [
      [Op.DO_START, undefined, undefined],
      [Op.PUSH_CONST_VAL, shape[1][1], undefined],
      [Op.DUP, undefined, undefined],
      [Op.JMP_IF_FALSE, 3, undefined],
      [Op.HOST_CALL, authoring.fixture.conversionFnId("beacon"), 1],
      [Op.JMP, 3, undefined],
      [Op.POP, undefined, undefined],
      [Op.PUSH_CONST_VAL, nil, undefined],
      [Op.DUP, undefined, undefined],
      [Op.STORE_VAR_SLOT, shape[9][1], undefined],
      [Op.DO_END, undefined, undefined],
    ]);
  });

  test("the nil literal assigned to a variable whose type a conversion from nil reaches emits no conversion", () => {
    const authoring = newBrain();
    const n = authoring.variable("n", CoreTypeIds.Number);
    append(authoring.rule.do(), n, authoring.op(CoreOpId.Assign), authoring.nil);

    const shape = doSectionShape(authoring);

    assert.deepEqual(shape, [
      [Op.DO_START, undefined, undefined],
      [Op.PUSH_CONST_VAL, shape[1][1], undefined],
      [Op.DUP, undefined, undefined],
      [Op.STORE_VAR_SLOT, shape[3][1], undefined],
      [Op.DO_END, undefined, undefined],
    ]);
  });

  test("a placed argument value is tested once and converted unguarded", () => {
    const authoring = newBrain();
    append(authoring.rule.do(), authoring.fixture.text, authoring.fixture.held.number);

    const shape = doSectionShape(authoring);

    const nil = shape[1][1];
    assert.deepEqual(shape, [
      [Op.DO_START, undefined, undefined],
      [Op.PUSH_CONST_VAL, nil, undefined],
      [Op.HOST_ACTION_CALL, shape[2][1], 0],
      [Op.DUP, undefined, undefined],
      [Op.PUSH_CONST_VAL, nil, undefined],
      [Op.HOST_CALL, CoreFuncId.OpNotEqualToNumberNil, 2],
      [Op.JMP_IF_FALSE, 5, undefined],
      [Op.HOST_CALL, CoreFuncId.ConvNumberToString, 1],
      [Op.STACK_SET_REL, 0, undefined],
      [Op.HOST_ACTION_CALL, shape[9][1], 1],
      [Op.JMP, 4, undefined],
      [Op.POP, undefined, undefined],
      [Op.POP, undefined, undefined],
      [Op.PUSH_CONST_VAL, nil, undefined],
      [Op.DO_END, undefined, undefined],
    ]);
  });
});

/**
 * A field assignment through a chain of field reads ends in a write-back of
 * every intermediate, innermost first, through the field setter of the parent
 * it was read from, so a write through a snapshot a field getter hands out
 * reaches the host state behind the snapshot's parent. A plain struct holds
 * its field by reference and is left as it is: what evaluating the assigned
 * value put into that field stays there. A falsy link anywhere in the chain
 * skips the store and every write-back while the assigned value still
 * evaluates. A literal may root such a chain only when the assigned field is
 * routed through its type's field setter. Where its value is read, the
 * assignment leaves the state it leaves where its value is discarded and
 * evaluates to the stored value, or to nothing when a link is falsy. These
 * tests compile brains, run them on the VM, and observe host state, recorded
 * values, and the compiled code.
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
import {
  CoreControlFlowId,
  mkAccessorTileId,
  mkControlFlowTileId,
  mkLiteralTileId,
  mkOperatorTileId,
} from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import { ParseDiagCode } from "@wendoo/core/brain/compiler";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef, BrainTileSensorDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  type ActionDescriptor,
  BYTECODE_VERSION,
  bag,
  CoreOpId,
  CoreParameterId,
  CoreTypeIds,
  type ErrorValue,
  type IBrain,
  isNumberValue,
  isStructValue,
  mkCallDef,
  mkClosedStructValue,
  mkNativeStructValue,
  mkNumberValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  Op,
  type ProgramArtifact,
  type ProgramTypeEntry,
  param,
  type StructValue,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  TRUE_VALUE,
  type TypeId,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";

const kPosTypeId = mkTypeId(NativeType.Struct, "WriteBackPos");
const kBodyTypeId = mkTypeId(NativeType.Struct, "WriteBackBody");
const kRigTypeId = mkTypeId(NativeType.Struct, "WriteBackRig");
const kNestTypeId = mkTypeId(NativeType.Struct, "WriteBackNest");
const kDialTypeId = mkTypeId(NativeType.Struct, "WriteBackDial");
const kMountTypeId = mkTypeId(NativeType.Struct, "WriteBackMount");
const kChassisTypeId = mkTypeId(NativeType.Struct, "WriteBackChassis");
/** A type no registry holds: only the type table of a program that uses it does. */
const kLocalRigTypeId = mkTypeId(NativeType.Struct, "WriteBackLocalRig");

const kPosX = 0;
const kPosY = 1;
const kBodyPos = 0;
const kBodyWrites = 1;
const kRigBody = 0;
const kRigSpot = 1;
const kNestRig = 0;
const kDialIndex = 0;
const kDialLevel = 1;
const kMountRig = 0;
const kChassisBody = 0;
/** The one field of `LocalRig`, under another id than the `spot` of `Rig`. */
const kLocalRigSpot = 0;

/** Key of the `Dial` literal holding index 1. */
const kDialOneKey = "dial one";
/** Key of the `Pos` literal at the origin. */
const kOriginKey = "origin";
/** Key of the number literal 7.25. */
const kNumberKey = "seven and a quarter";
/** Key of the string literal "7". */
const kTextKey = "text seven";

/** The host object behind every `Body`, `Mount` and `Chassis` value of one fixture. */
interface HostBody {
  x: number;
  y: number;
  /** How many writes the field setter of `Body` accepted, those `Mount`'s setter passes to it included. */
  writes: number;
  /** Once true, every `pos` read is absent and every write is rejected. */
  gone: boolean;
}

/** Tiles and host state the fixture module contributes to a test environment. */
interface Fixture {
  readonly module: WendooModule;
  /** Actuator taking one anonymous number, recording each value it receives. */
  readonly recordTile: IBrainTileDef;
  /** Inline writable-result sensor reading the live `Body` over the host body. */
  readonly bodyTile: IBrainTileDef;
  /** Inline sensor reading a fresh `Rig` holding the live `Body` and the spot `{1, 2}`. */
  readonly rigTile: IBrainTileDef;
  /** Inline sensor reading a fresh `Rig` holding no body and no spot. */
  readonly bareRigTile: IBrainTileDef;
  /** Inline sensor reading a fresh `Nest` holding a `Rig` with no body and the spot `{1, 2}`. */
  readonly nestTile: IBrainTileDef;
  /** Inline sensor declared to read a `Rig` and reading a fresh `LocalRig` whose spot is an empty `Pos`. */
  readonly localRigTile: IBrainTileDef;
  /** Inline sensor reading 5, counting its dispatches and running `staged.onFive`. */
  readonly fiveTile: IBrainTileDef;
  /** Inline sensor of the string type reading nothing. */
  readonly nothingTile: IBrainTileDef;
  /** Sensor reading true and providing `spot`, a writable output holding the `Pos` `{1, 2}`. */
  readonly locateTile: IBrainTileDef;
  /** The output tile `spot` of `locate`. */
  readonly spotTile: IBrainTileDef;
  /** The host body every `Body`, `Mount` and `Chassis` value designates. */
  readonly host: HostBody;
  /** Each `Body` the getter of `Chassis` handed out and each value its setter was given, in order. */
  readonly chassis: { readonly handed: Value[]; readonly given: Value[] };
  /** What a test has `five` do before it reads 5. */
  readonly staged: { onFive?: () => void };
  /** The host level of each dial, keyed by its index. */
  readonly dialLevels: Map<number, number>;
  /** Every value `record` received, in dispatch order. */
  readonly recorded: Value[];
  /** Number of `five` dispatches. */
  fiveCalls(): number;
}

function mkPos(x: number, y: number): StructValue {
  return mkClosedStructValue(kPosTypeId, List.from<Value>([mkNumberValue(x), mkNumberValue(y)]));
}

/**
 * A bytecode sensor action declared to read a `Rig`, whose body builds a `LocalRig`, a type its own type table
 * alone holds, with an empty `Pos` as its spot.
 */
function localRigAction(): { descriptor: ActionDescriptor; artifact: ProgramArtifact } {
  const descriptor: ActionDescriptor = {
    key: "writeback.local-rig",
    kind: "sensor",
    callDef: mkCallDef(bag()),
    isAsync: false,
    outputType: kRigTypeId,
  };
  const artifact: ProgramArtifact = {
    version: BYTECODE_VERSION,
    functions: List.from([
      {
        code: List.from([
          { op: Op.STRUCT_NEW, a: 0, b: 0 },
          { op: Op.STRUCT_NEW, a: 0, b: 1 },
          { op: Op.STRUCT_SET_FIELD, a: kLocalRigSpot },
          { op: Op.RET },
        ]),
        numParams: 0,
        name: "local-rig",
      },
    ]),
    constantPools: { numbers: List.empty<number>(), strings: List.empty<string>(), values: List.empty<Value>() },
    types: List.from<ProgramTypeEntry>([
      {
        tag: "struct",
        typeId: kLocalRigTypeId,
        name: "WriteBackLocalRig",
        maxFieldId: kLocalRigSpot,
        fields: List.from([{ name: "spot", fieldIndex: kLocalRigSpot }]),
      },
      { tag: "atom", typeId: kPosTypeId, atomId: 1024 },
    ]),
    variableNames: List.empty<string>(),
    entryFuncId: 0,
    numStateSlots: 0,
    isAsync: false,
    revisionId: "local-rig",
  };
  return { descriptor, artifact };
}

/** A host module carrying the fixture's struct types, literals, and the actions these tests place into rules. */
function createFixture(): Fixture {
  const recorded: Value[] = [];
  const host: HostBody = { x: 10, y: 20, writes: 0, gone: false };
  const dialLevels = new Map<number, number>();
  const staged: Fixture["staged"] = {};
  const chassis: Fixture["chassis"] = { handed: [], given: [] };
  let fiveCalls = 0;

  const bodyFieldGetter = (_source: StructValue, fieldId: number): Value | undefined => {
    if (fieldId === kBodyWrites) return mkNumberValue(host.writes);
    if (fieldId === kBodyPos && !host.gone) return mkPos(host.x, host.y);
    return undefined;
  };
  const bodyFieldSetter = (_source: StructValue, fieldId: number, value: Value): boolean => {
    if (host.gone || fieldId !== kBodyPos || !isStructValue(value)) return false;
    const x = value.v?.at(kPosX);
    const y = value.v?.at(kPosY);
    if (x === undefined || y === undefined || !isNumberValue(x) || !isNumberValue(y)) return false;
    host.x = x.v;
    host.y = y.v;
    host.writes++;
    return true;
  };
  const mountFieldGetter = (_source: StructValue, fieldId: number): Value | undefined =>
    fieldId === kMountRig
      ? mkClosedStructValue(kRigTypeId, List.from<Value>([NIL_VALUE, mkPos(host.x, host.y)]))
      : undefined;
  const mountFieldSetter = (source: StructValue, fieldId: number, value: Value): boolean => {
    const spot = isStructValue(value) ? value.v?.at(kRigSpot) : undefined;
    return fieldId === kMountRig && spot !== undefined && bodyFieldSetter(source, kBodyPos, spot);
  };
  const chassisFieldGetter = (_source: StructValue, fieldId: number): Value | undefined => {
    if (fieldId !== kChassisBody) return undefined;
    const handed = mkNativeStructValue(kBodyTypeId, host);
    chassis.handed.push(handed);
    return handed;
  };
  const chassisFieldSetter = (_source: StructValue, _fieldId: number, value: Value): boolean => {
    chassis.given.push(value);
    return true;
  };
  const dialFieldGetter = (source: StructValue, fieldId: number): Value | undefined => {
    const index = source.v?.at(kDialIndex);
    if (fieldId === kDialIndex) return index;
    if (fieldId === kDialLevel && index !== undefined && isNumberValue(index)) {
      const level = dialLevels.get(index.v);
      return level === undefined ? undefined : mkNumberValue(level);
    }
    return undefined;
  };
  const dialFieldSetter = (source: StructValue, fieldId: number, value: Value): boolean => {
    const index = source.v?.at(kDialIndex);
    if (fieldId !== kDialLevel || index === undefined || !isNumberValue(index) || !isNumberValue(value)) return false;
    dialLevels.set(index.v, value.v);
    return true;
  };

  const record = createHostActuator({
    key: "writeback.record",
    actionId: TARGET_ACTION_ID_BASE,
    fnId: TARGET_FUNC_ID_BASE,
    callDef: mkCallDef(bag(param(CoreParameterId.AnonymousNumber, { name: "value", anonymous: true }))),
    fn: {
      exec: (_ctx, args: ReadonlyList<Value>): Value => {
        recorded.push(args.get(0));
        return VOID_VALUE;
      },
    },
  });
  const body = createHostSensor({
    key: "writeback.body",
    actionId: TARGET_ACTION_ID_BASE + 1,
    fnId: TARGET_FUNC_ID_BASE + 1,
    callDef: mkCallDef(bag()),
    outputType: kBodyTypeId,
    writableResult: true,
    fn: { exec: (): Value => mkNativeStructValue(kBodyTypeId, host) },
  });
  const rig = createHostSensor({
    key: "writeback.rig",
    actionId: TARGET_ACTION_ID_BASE + 2,
    fnId: TARGET_FUNC_ID_BASE + 2,
    callDef: mkCallDef(bag()),
    outputType: kRigTypeId,
    fn: {
      exec: (): Value =>
        mkClosedStructValue(kRigTypeId, List.from<Value>([mkNativeStructValue(kBodyTypeId, host), mkPos(1, 2)])),
    },
  });
  const bareRig = createHostSensor({
    key: "writeback.bare-rig",
    actionId: TARGET_ACTION_ID_BASE + 3,
    fnId: TARGET_FUNC_ID_BASE + 3,
    callDef: mkCallDef(bag()),
    outputType: kRigTypeId,
    fn: { exec: (): Value => mkClosedStructValue(kRigTypeId, List.from<Value>([NIL_VALUE, NIL_VALUE])) },
  });
  const nest = createHostSensor({
    key: "writeback.nest",
    actionId: TARGET_ACTION_ID_BASE + 4,
    fnId: TARGET_FUNC_ID_BASE + 4,
    callDef: mkCallDef(bag()),
    outputType: kNestTypeId,
    fn: {
      exec: (): Value =>
        mkClosedStructValue(
          kNestTypeId,
          List.from<Value>([mkClosedStructValue(kRigTypeId, List.from<Value>([NIL_VALUE, mkPos(1, 2)]))])
        ),
    },
  });
  const five = createHostSensor({
    key: "writeback.five",
    actionId: TARGET_ACTION_ID_BASE + 5,
    fnId: TARGET_FUNC_ID_BASE + 5,
    callDef: mkCallDef(bag()),
    outputType: CoreTypeIds.Number,
    fn: {
      exec: (): Value => {
        fiveCalls++;
        staged.onFive?.();
        return mkNumberValue(5);
      },
    },
  });
  const nothing = createHostSensor({
    key: "writeback.nothing",
    actionId: TARGET_ACTION_ID_BASE + 6,
    fnId: TARGET_FUNC_ID_BASE + 6,
    callDef: mkCallDef(bag()),
    outputType: CoreTypeIds.String,
    fn: { exec: (): Value => NIL_VALUE },
  });
  const locate = createHostSensor({
    key: "writeback.locate",
    actionId: TARGET_ACTION_ID_BASE + 7,
    fnId: TARGET_FUNC_ID_BASE + 7,
    callDef: mkCallDef(bag()),
    outputType: CoreTypeIds.Boolean,
    outputs: [{ name: "spot", type: kPosTypeId, writableResult: true }],
    fn: {
      exec: (ctx): Value => {
        setSensorOutput(ctx, kPosTypeId, "spot", mkPos(1, 2));
        return TRUE_VALUE;
      },
    },
  });
  const localRig = localRigAction();
  const localRigTile = new BrainTileSensorDef(localRig.descriptor.key, localRig.descriptor);
  const [spot] = buildDescriptorOutputTiles(locate.descriptor.outputs!);

  const module: WendooModule = {
    id: "field-write-back-spec-host",
    install(api): void {
      api.defineType({
        coreType: NativeType.Struct,
        typeId: kPosTypeId,
        name: "WriteBackPos",
        atomId: 1024,
        fields: List.from([
          { name: "x", typeId: CoreTypeIds.Number, fieldIndex: kPosX },
          { name: "y", typeId: CoreTypeIds.Number, fieldIndex: kPosY },
        ]),
        accessors: true,
      });
      api.defineType({
        coreType: NativeType.Struct,
        typeId: kBodyTypeId,
        name: "WriteBackBody",
        atomId: 1025,
        fields: List.from([
          { name: "pos", typeId: kPosTypeId, fieldIndex: kBodyPos },
          { name: "writes", typeId: CoreTypeIds.Number, readOnly: true, fieldIndex: kBodyWrites },
        ]),
        fieldGetter: bodyFieldGetter,
        fieldSetter: bodyFieldSetter,
        accessors: true,
      });
      api.defineType({
        coreType: NativeType.Struct,
        typeId: kRigTypeId,
        name: "WriteBackRig",
        atomId: 1026,
        fields: List.from([
          { name: "body", typeId: kBodyTypeId, fieldIndex: kRigBody },
          { name: "spot", typeId: kPosTypeId, fieldIndex: kRigSpot },
        ]),
        accessors: true,
      });
      api.defineType({
        coreType: NativeType.Struct,
        typeId: kNestTypeId,
        name: "WriteBackNest",
        atomId: 1027,
        fields: List.from([{ name: "rig", typeId: kRigTypeId, fieldIndex: kNestRig }]),
        accessors: true,
      });
      api.defineType({
        coreType: NativeType.Struct,
        typeId: kDialTypeId,
        name: "WriteBackDial",
        atomId: 1028,
        fields: List.from([
          { name: "index", typeId: CoreTypeIds.Number, readOnly: true, fieldIndex: kDialIndex },
          { name: "level", typeId: CoreTypeIds.Number, fieldIndex: kDialLevel },
        ]),
        fieldGetter: dialFieldGetter,
        fieldSetter: dialFieldSetter,
        accessors: true,
      });
      api.defineType({
        coreType: NativeType.Struct,
        typeId: kMountTypeId,
        name: "WriteBackMount",
        atomId: 1029,
        fields: List.from([{ name: "rig", typeId: kRigTypeId, fieldIndex: kMountRig }]),
        fieldGetter: mountFieldGetter,
        fieldSetter: mountFieldSetter,
        accessors: true,
      });
      api.defineType({
        coreType: NativeType.Struct,
        typeId: kChassisTypeId,
        name: "WriteBackChassis",
        atomId: 1030,
        fields: List.from([{ name: "body", typeId: kBodyTypeId, fieldIndex: kChassisBody }]),
        fieldGetter: chassisFieldGetter,
        fieldSetter: chassisFieldSetter,
        accessors: true,
      });
      api.registerTile(
        new BrainTileLiteralDef(
          kDialTypeId,
          mkClosedStructValue(kDialTypeId, List.from<Value>([mkNumberValue(1), NIL_VALUE])),
          { valueLabel: kDialOneKey, persist: false },
          api.brainServices
        )
      );
      api.registerTile(
        new BrainTileLiteralDef(kPosTypeId, mkPos(0, 0), { valueLabel: kOriginKey, persist: false }, api.brainServices)
      );
      api.registerTile(
        new BrainTileLiteralDef(CoreTypeIds.Number, 7.25, { valueLabel: kNumberKey, persist: false }, api.brainServices)
      );
      api.registerTile(
        new BrainTileLiteralDef(CoreTypeIds.String, "7", { valueLabel: kTextKey, persist: false }, api.brainServices)
      );
      api.registerHostActuator(record);
      api.registerHostSensor(body);
      api.registerHostSensor(rig);
      api.registerHostSensor(bareRig);
      api.registerHostSensor(nest);
      api.registerHostSensor(five);
      api.registerHostSensor(nothing);
      api.registerHostSensor(locate);
      api.registerTile(spot);
      api.brainServices.runtime.actions.register({
        binding: "bytecode",
        ...localRig,
        metadata: { key: localRig.descriptor.key, kind: "sensor", callDef: localRig.descriptor.callDef },
      });
      api.registerTile(localRigTile);
    },
  };

  return {
    module,
    recordTile: record.tile,
    bodyTile: body.tile,
    rigTile: rig.tile,
    bareRigTile: bareRig.tile,
    nestTile: nest.tile,
    localRigTile,
    fiveTile: five.tile,
    nothingTile: nothing.tile,
    locateTile: locate.tile,
    spotTile: spot,
    host,
    chassis,
    staged,
    dialLevels,
    recorded,
    fiveCalls: () => fiveCalls,
  };
}

/** The accessor and literal tiles `defineType` and the fixture register. */
interface Tiles {
  readonly posX: IBrainTileDef;
  readonly posY: IBrainTileDef;
  readonly bodyPos: IBrainTileDef;
  readonly bodyWrites: IBrainTileDef;
  readonly rigBody: IBrainTileDef;
  readonly rigSpot: IBrainTileDef;
  readonly nestRig: IBrainTileDef;
  readonly mountRig: IBrainTileDef;
  readonly chassisBody: IBrainTileDef;
  readonly dialLevel: IBrainTileDef;
  readonly dialOne: IBrainTileDef;
  readonly origin: IBrainTileDef;
  /** The number literal 7.25. */
  readonly number: IBrainTileDef;
  /** The string literal "7", which converts to the number 7. */
  readonly text: IBrainTileDef;
  /** Core's nil literal. */
  readonly nil: IBrainTileDef;
  readonly assign: IBrainTileDef;
  readonly open: IBrainTileDef;
  readonly close: IBrainTileDef;
}

/** What a test authors against: the environment, an empty single-rule brain, and the fixture's tiles. */
interface Authoring {
  readonly environment: WendooEnvironment;
  readonly brainDef: BrainDef;
  readonly rule: BrainRuleDef;
  readonly fixture: Fixture;
  readonly tiles: Tiles;
}

/** An environment carrying a fresh fixture, and an empty single-rule brain in it. */
function newBrain(): Authoring {
  const fixture = createFixture();
  const environment = createWendooEnvironment({ modules: [coreModule(), fixture.module] });
  const catalog = environment.brainServices.edit.tiles;
  const tile = (tileId: string): IBrainTileDef => {
    const found = catalog.get(tileId);
    assert.ok(found, `fixture tile ${tileId} is registered`);
    return found;
  };
  const brainDef = BrainDef.emptyBrainDef(environment.brainServices, "Write Back Brain");
  const page = brainDef.pages().get(0) as BrainPageDef;
  return {
    environment,
    brainDef,
    rule: page.children().get(0) as BrainRuleDef,
    fixture,
    tiles: {
      posX: tile(mkAccessorTileId(kPosTypeId, "x")),
      posY: tile(mkAccessorTileId(kPosTypeId, "y")),
      bodyPos: tile(mkAccessorTileId(kBodyTypeId, "pos")),
      bodyWrites: tile(mkAccessorTileId(kBodyTypeId, "writes")),
      rigBody: tile(mkAccessorTileId(kRigTypeId, "body")),
      rigSpot: tile(mkAccessorTileId(kRigTypeId, "spot")),
      nestRig: tile(mkAccessorTileId(kNestTypeId, "rig")),
      mountRig: tile(mkAccessorTileId(kMountTypeId, "rig")),
      chassisBody: tile(mkAccessorTileId(kChassisTypeId, "body")),
      dialLevel: tile(mkAccessorTileId(kDialTypeId, "level")),
      dialOne: tile(mkLiteralTileId(kDialTypeId, kDialOneKey)),
      origin: tile(mkLiteralTileId(kPosTypeId, kOriginKey)),
      number: tile(mkLiteralTileId(CoreTypeIds.Number, kNumberKey)),
      text: tile(mkLiteralTileId(CoreTypeIds.String, kTextKey)),
      nil: catalog
        .getAll()
        .toArray()
        .find((t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Nil)!,
      assign: tile(mkOperatorTileId(CoreOpId.Assign)),
      open: tile(mkControlFlowTileId(CoreControlFlowId.OpenParen)),
      close: tile(mkControlFlowTileId(CoreControlFlowId.CloseParen)),
    },
  };
}

/** A brain-scoped variable tile of `typeId`, registered in `brainDef`'s catalog. */
function variable(brainDef: BrainDef, name: string, typeId: TypeId): IBrainTileDef {
  const tile = new BrainTileVariableDef(`variable:writeback.${name}`, name, typeId, `writeback.${name}`);
  brainDef.catalog().registerTileDef(tile);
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
  /** Every build diagnostic code, whatever its severity. */
  readonly codes: number[];
  /** Every fault the VM raised while the brain ran. */
  readonly faults: ErrorValue[];
  /** The brain, after its one think. */
  readonly brain: IBrain;
}

/**
 * Links `def`, then runs one think step of it, collecting error diagnostics and faults. `prepare` runs between
 * the brain's startup and the think.
 */
function buildAndRun(
  environment: WendooEnvironment,
  def: IBrainDef,
  prepare: (brain: IBrain) => void = () => {}
): RunOutcome {
  const build = environment.linkBrain(def);
  const faults: ErrorValue[] = [];
  const brain = environment.createBrain(def, {
    vmEvents: {
      onFiberFault: ({ err }) => {
        faults.push(err);
      },
    },
  });
  brain.startup();
  prepare(brain);
  brain.think(16);
  const errors = build.diagnostics
    .toArray()
    .filter((d) => d.severity === "error")
    .map((d) => d.code);
  const codes = build.diagnostics.toArray().map((d) => d.code);
  return { errors, codes, faults, brain };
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

/**
 * The ops of `def`'s compiled code that read, write, or copy a struct, in program order: `get <field>`,
 * `set <field>`, `back <field>` for a store back of a link, and `copy`. The compiler pushes a field's name right
 * before `GET_FIELD`, and before the `SWAP` that `SET_FIELD` and `SET_FIELD_BACK` follow.
 */
function structOps(environment: WendooEnvironment, def: IBrainDef): string[] {
  const program = environment.linkBrain(def).program;
  assert.ok(program, "the brain must link");
  const accesses = new Map<Op, string>([
    [Op.GET_FIELD, "get"],
    [Op.SET_FIELD, "set"],
    [Op.SET_FIELD_BACK, "back"],
  ]);
  const ops: string[] = [];
  const { functions, constantPools } = program.program;
  for (let i = 0; i < functions.size(); i++) {
    const code = functions.get(i)!.code;
    for (let j = 0; j < code.size(); j++) {
      const ins = code.get(j)!;
      const access = accesses.get(ins.op);
      if (access !== undefined) {
        const name = code.get(ins.op === Op.GET_FIELD ? j - 1 : j - 2)!;
        assert.equal(name.op, Op.PUSH_CONST_STR, "a field access takes its name from a string constant");
        ops.push(`${access} ${constantPools.strings.get(name.a!)}`);
      }
      if (ins.op === Op.STRUCT_DEEP_COPY) ops.push("copy");
    }
  }
  return ops;
}

describe("a field assignment through a getter's snapshot writes it back", () => {
  test("a variable root's hooked middle link routes the updated snapshot through the setter", () => {
    const { environment, brainDef, rule, fixture, tiles } = newBrain();
    const held = variable(brainDef, "held", kBodyTypeId);

    append(rule.do(), held, tiles.assign, fixture.bodyTile);
    const write = rule.appendNewRule()!;
    append(write.do(), held, tiles.bodyPos, tiles.posX, tiles.assign, fixture.fiveTile);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(
      { x: fixture.host.x, y: fixture.host.y, writes: fixture.host.writes },
      { x: 5, y: 20, writes: 1 },
      "the host takes the new x, keeps its y, and sees one write"
    );
  });

  test("a writable-result sensor root routes the same way", () => {
    const { environment, brainDef, rule, fixture, tiles } = newBrain();

    append(rule.do(), fixture.bodyTile, tiles.bodyPos, tiles.posX, tiles.assign, fixture.fiveTile);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual({ x: fixture.host.x, y: fixture.host.y }, { x: 5, y: 20 });
  });

  test("a depth-three chain with a hooked middle link reaches the host", () => {
    const { environment, brainDef, rule, fixture, tiles } = newBrain();
    const held = variable(brainDef, "held", kRigTypeId);

    append(rule.do(), held, tiles.assign, fixture.rigTile);
    const write = rule.appendNewRule()!;
    append(write.do(), held, tiles.rigBody, tiles.bodyPos, tiles.posY, tiles.assign, fixture.fiveTile);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual({ x: fixture.host.x, y: fixture.host.y, writes: fixture.host.writes }, { x: 10, y: 5, writes: 1 });
  });

  test("a depth-three chain of plain links stores in place and reads back", () => {
    const { environment, brainDef, rule, fixture, tiles } = newBrain();
    const held = variable(brainDef, "held", kNestTypeId);

    append(rule.do(), held, tiles.assign, fixture.nestTile);
    const write = rule.appendNewRule()!;
    append(write.do(), held, tiles.nestRig, tiles.rigSpot, tiles.posX, tiles.assign, fixture.fiveTile);
    const readX = write.appendNewRule()!;
    append(readX.do(), fixture.recordTile, held, tiles.nestRig, tiles.rigSpot, tiles.posX);
    const readY = write.appendNewRule()!;
    append(readY.do(), fixture.recordTile, held, tiles.nestRig, tiles.rigSpot, tiles.posY);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.deepEqual(fixture.recorded, [mkNumberValue(5), mkNumberValue(2)]);
  });

  test("the chain reads down outermost first, stores, then writes back innermost first", () => {
    const { environment, brainDef, rule, fixture, tiles } = newBrain();
    const held = variable(brainDef, "held", kNestTypeId);

    append(rule.do(), held, tiles.nestRig, tiles.rigSpot, tiles.posX, tiles.assign, fixture.fiveTile);

    assert.deepEqual(structOps(environment, brainDef), [
      "get rig",
      "get spot",
      "copy",
      "set x",
      "back spot",
      "back rig",
    ]);
  });
});

/** The number in slot `slot` of the struct `value`. */
function numberAt(value: Value | undefined, slot: number): number {
  assert.ok(value !== undefined && isStructValue(value), "the value is a struct");
  const held = value.v?.at(slot);
  assert.ok(held !== undefined && isNumberValue(held), `slot ${slot} holds a number`);
  return held.v;
}

/** The two coordinates of the `Pos` `value`. */
const xyOf = (value: Value | undefined): [number, number] => [numberAt(value, kPosX), numberAt(value, kPosY)];

/**
 * The chain is read before the assigned value evaluates, so a sensor in the value can replace a struct the chain
 * has read. The store goes into the struct read; the object the variable holds keeps the struct the sensor put
 * there.
 */
describe("what evaluating the assigned value puts into a plain link stays there", () => {
  test("one plain link, replaced", () => {
    const { environment, brainDef, rule, fixture, tiles } = newBrain();
    const root = variable(brainDef, "root", kRigTypeId);
    append(rule.do(), root, tiles.rigSpot, tiles.posX, tiles.assign, fixture.fiveTile);
    const readSpot = mkPos(1, 2);
    const putSpot = mkPos(3, 4);
    const rig = mkClosedStructValue(kRigTypeId, List.from<Value>([NIL_VALUE, readSpot]));
    fixture.staged.onFive = () => rig.v!.set(kRigSpot, putSpot);

    const outcome = buildAndRun(environment, brainDef, (brain) => brain.setVariable("root", rig));

    assertRanClean(outcome);
    assert.equal(outcome.brain.getVariable("root"), rig, "the variable holds the object the sensor changed");
    assert.deepEqual(xyOf(rig.v!.get(kRigSpot)), [3, 4], "the field holds the struct the sensor put there");
    assert.equal(rig.v!.get(kRigSpot), putSpot);
    assert.deepEqual(xyOf(readSpot), [5, 2], "the struct the chain read has the stored value");
  });

  test("two plain links, the outer one replaced", () => {
    const { environment, brainDef, rule, fixture, tiles } = newBrain();
    const root = variable(brainDef, "root", kNestTypeId);
    append(rule.do(), root, tiles.nestRig, tiles.rigSpot, tiles.posX, tiles.assign, fixture.fiveTile);
    const rigAt = (x: number, y: number) => mkClosedStructValue(kRigTypeId, List.from<Value>([NIL_VALUE, mkPos(x, y)]));
    const readRig = rigAt(1, 2);
    const putRig = rigAt(3, 4);
    const nest = mkClosedStructValue(kNestTypeId, List.from<Value>([readRig]));
    fixture.staged.onFive = () => nest.v!.set(kNestRig, putRig);

    const outcome = buildAndRun(environment, brainDef, (brain) => brain.setVariable("root", nest));

    assertRanClean(outcome);
    assert.equal(outcome.brain.getVariable("root"), nest, "the variable holds the object the sensor changed");
    assert.equal(nest.v!.get(kNestRig), putRig, "the field holds the struct the sensor put there");
    assert.deepEqual(xyOf(putRig.v!.get(kRigSpot)), [3, 4]);
    assert.deepEqual(xyOf(readRig.v!.get(kRigSpot)), [5, 2], "the struct the chain read has the stored value");
  });
});

describe("a write-back stores through the own type of the object each link was read from", () => {
  test("a hooked link: the setter gets the updated copy once for each store", () => {
    const { environment, brainDef, rule, fixture, tiles } = newBrain();
    const root = variable(brainDef, "root", kBodyTypeId);
    append(rule.do(), root, tiles.bodyPos, tiles.posX, tiles.assign, fixture.fiveTile);
    append(rule.appendNewRule()!.do(), root, tiles.bodyPos, tiles.posY, tiles.assign, tiles.number);

    const outcome = buildAndRun(environment, brainDef, (brain) =>
      brain.setVariable("root", mkNativeStructValue(kBodyTypeId, fixture.host))
    );

    assertRanClean(outcome);
    assert.deepEqual(fixture.host, { x: 5, y: 7.25, writes: 2, gone: false });
  });

  test("a plain link above a hooked one: the host behind the hooked link has the value", () => {
    const { environment, brainDef, rule, fixture, tiles } = newBrain();
    const root = variable(brainDef, "root", kRigTypeId);
    append(rule.do(), root, tiles.rigBody, tiles.bodyPos, tiles.posX, tiles.assign, fixture.fiveTile);
    const body = mkNativeStructValue(kBodyTypeId, fixture.host);
    const rig = mkClosedStructValue(kRigTypeId, List.from<Value>([body, NIL_VALUE]));

    const outcome = buildAndRun(environment, brainDef, (brain) => brain.setVariable("root", rig));

    assertRanClean(outcome);
    assert.deepEqual(fixture.host, { x: 5, y: 20, writes: 1, gone: false });
    assert.equal(rig.v!.get(kRigBody), body);
  });

  test("a hooked link above a plain one: the host behind the hooked link has the value", () => {
    const { environment, brainDef, rule, fixture, tiles } = newBrain();
    const root = variable(brainDef, "root", kMountTypeId);
    append(rule.do(), root, tiles.mountRig, tiles.rigSpot, tiles.posX, tiles.assign, fixture.fiveTile);

    const outcome = buildAndRun(environment, brainDef, (brain) =>
      brain.setVariable("root", mkNativeStructValue(kMountTypeId, fixture.host))
    );

    assertRanClean(outcome);
    assert.deepEqual(fixture.host, { x: 5, y: 20, writes: 1, gone: false });
  });

  // The write-back of `pos` leaves on the stack the `Body` that `pos` was read from, and the write-back of `body`
  // hands that `Body` to the setter of `Chassis`. A VM that left the stored value in place of the source would
  // hand the setter the `Pos`.
  test("a hooked link directly above another: the outer setter gets the object the inner link was read from", () => {
    const { environment, brainDef, rule, fixture, tiles } = newBrain();
    const root = variable(brainDef, "root", kChassisTypeId);
    append(rule.do(), root, tiles.chassisBody, tiles.bodyPos, tiles.posX, tiles.assign, fixture.fiveTile);

    const outcome = buildAndRun(environment, brainDef, (brain) =>
      brain.setVariable("root", mkNativeStructValue(kChassisTypeId, fixture.host))
    );

    assertRanClean(outcome);
    assert.deepEqual(fixture.host, { x: 5, y: 20, writes: 1, gone: false });
    const { handed, given } = fixture.chassis;
    assert.deepEqual(
      given.map((value) => isStructValue(value) && value.typeId),
      [kBodyTypeId],
      "the outer setter is called once, with a `Body`"
    );
    assert.equal(handed.length, 1);
    assert.equal(given[0], handed[0], "it is the `Body` the chain read");
    assert.deepEqual(structOps(environment, brainDef), [
      "get body",
      "get pos",
      "copy",
      "set x",
      "back pos",
      "back body",
    ]);
  });

  test("a struct of a type the program's type table alone holds: the store lands and nothing faults", () => {
    const { environment, brainDef, rule, fixture, tiles } = newBrain();
    const root = variable(brainDef, "root", kRigTypeId);
    append(rule.do(), root, tiles.assign, fixture.localRigTile);
    append(rule.appendNewRule()!.do(), root, tiles.rigSpot, tiles.posX, tiles.assign, fixture.fiveTile);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    const held = outcome.brain.getVariable("root");
    assert.ok(held !== undefined && isStructValue(held));
    assert.equal(held.typeId, kLocalRigTypeId);
    assert.equal(numberAt(held.v?.at(kLocalRigSpot), kPosX), 5);
    assert.equal(held.added, undefined, "no name became an added field");
  });
});

describe("a falsy link skips the store and every write-back", () => {
  test("a nil root, a nil middle link, and a nil snapshot each skip the whole tail", () => {
    const { environment, brainDef, rule, fixture, tiles } = newBrain();
    const unset = variable(brainDef, "unset", kRigTypeId);
    const bare = variable(brainDef, "bare", kRigTypeId);
    const lost = variable(brainDef, "lost", kRigTypeId);
    fixture.host.gone = true;

    append(rule.do(), bare, tiles.assign, fixture.bareRigTile);
    const assignLost = rule.appendNewRule()!;
    append(assignLost.do(), lost, tiles.assign, fixture.rigTile);
    for (const root of [unset, bare, lost]) {
      const write = assignLost.appendNewRule()!;
      append(write.do(), root, tiles.rigBody, tiles.bodyPos, tiles.posX, tiles.assign, fixture.fiveTile);
    }

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.equal(fixture.fiveCalls(), 3, "every assigned value evaluated");
    assert.equal(fixture.host.writes, 0, "no write-back reached the setter");
    assert.deepEqual({ x: fixture.host.x, y: fixture.host.y }, { x: 10, y: 20 });
  });
});

describe("a literal roots an assignment only through a routed terminal field", () => {
  test("a routed field of a literal stores through the setter and leaves the constant alone", () => {
    const { environment, brainDef, rule, fixture, tiles } = newBrain();

    append(rule.do(), tiles.dialOne, tiles.dialLevel, tiles.assign, fixture.fiveTile);
    const read = rule.appendNewRule()!;
    append(read.do(), fixture.recordTile, tiles.dialOne, tiles.dialLevel);

    const outcome = buildAndRun(environment, brainDef);

    assertRanClean(outcome);
    assert.equal(fixture.dialLevels.get(1), 5);
    assert.deepEqual(fixture.recorded, [mkNumberValue(5)]);
    const constant = (tiles.dialOne as BrainTileLiteralDef).value as StructValue;
    assert.deepEqual(constant.v?.at(kDialLevel), NIL_VALUE, "the literal's own storage is untouched");
  });

  test("a plain field of a literal is refused at compile time", () => {
    const { environment, brainDef, rule, fixture, tiles } = newBrain();

    append(rule.do(), tiles.origin, tiles.posX, tiles.assign, fixture.fiveTile);

    const outcome = buildAndRun(environment, brainDef);

    assert.ok(
      outcome.codes.includes(ParseDiagCode.ReadOnlyResultFieldAssignment),
      `diagnostics: ${outcome.codes.join(", ")}`
    );
    assert.equal(fixture.fiveCalls(), 0, "the refused assignment compiles to nothing");
  });
});

/**
 * The instructions between `DO_START` and `DO_END` of the one rule of `def`, each as its op name and operands,
 * a `PUSH_CONST_STR` as its op name and the string it pushes, in quotes.
 */
function doSection(environment: WendooEnvironment, def: IBrainDef): string[] {
  const program = environment.linkBrain(def).program;
  assert.ok(program, "the brain must link");
  const { functions, constantPools } = program.program;
  for (let i = 0; i < functions.size(); i++) {
    const code = functions.get(i)!.code.toArray();
    const start = code.findIndex((ins) => ins.op === Op.DO_START);
    if (start < 0) continue;
    const end = code.findIndex((ins, at) => at > start && ins.op === Op.DO_END);
    return code
      .slice(start + 1, end)
      .map((ins) =>
        ins.op === Op.PUSH_CONST_STR
          ? `PUSH_CONST_STR "${constantPools.strings.get(ins.a!)}"`
          : [Op[ins.op], ins.a, ins.b, ins.c].filter((part) => part !== undefined).join(" ")
      );
  }
  assert.fail("the brain has a rule function");
}

/**
 * A field assignment whose value is discarded -- the root expression of a DO side, a group around it
 * included -- lowers to exactly the instructions recorded here, one shape for each root, link and value
 * form the conformance corpus compiles: a variable, a literal, a writable-result sensor and an output tile
 * as the root; a chain of one to three links, routed and plain; a literal, a sensor reading, a converted
 * literal and a struct as the value.
 */
describe("a field assignment whose value is discarded lowers to its recorded instructions", () => {
  const kShapes: {
    name: string;
    when?: (a: Authoring) => IBrainTileDef[];
    do: (a: Authoring) => IBrainTileDef[];
    expected: string[];
  }[] = [
    {
      name: "$pos x = 7.25",
      do: ({ brainDef, tiles }) => [variable(brainDef, "pos", kPosTypeId), tiles.posX, tiles.assign, tiles.number],
      expected: [
        "LOAD_VAR_SLOT 0",
        "DUP",
        "DUP",
        "PUSH_CONST_NUM 0",
        "STACK_SET_REL 1",
        "JMP_IF_FALSE 6",
        "STRUCT_DEEP_COPY",
        'PUSH_CONST_STR "x"',
        "SWAP",
        "SET_FIELD",
        "JMP 2",
        "POP",
      ],
    },
    {
      name: "$pos x = five",
      do: ({ brainDef, fixture, tiles }) => [
        variable(brainDef, "pos", kPosTypeId),
        tiles.posX,
        tiles.assign,
        fixture.fiveTile,
      ],
      expected: [
        "LOAD_VAR_SLOT 0",
        "DUP",
        "DUP",
        "HOST_ACTION_CALL 1029 0 0",
        "STACK_SET_REL 1",
        "JMP_IF_FALSE 6",
        "STRUCT_DEEP_COPY",
        'PUSH_CONST_STR "x"',
        "SWAP",
        "SET_FIELD",
        "JMP 2",
        "POP",
      ],
    },
    {
      name: '$pos x = "7"',
      do: ({ brainDef, tiles }) => [variable(brainDef, "pos", kPosTypeId), tiles.posX, tiles.assign, tiles.text],
      expected: [
        "LOAD_VAR_SLOT 0",
        "DUP",
        "DUP",
        'PUSH_CONST_STR "7"',
        "HOST_CALL 43 1 0",
        "STACK_SET_REL 1",
        "JMP_IF_FALSE 6",
        "STRUCT_DEEP_COPY",
        'PUSH_CONST_STR "x"',
        "SWAP",
        "SET_FIELD",
        "JMP 2",
        "POP",
      ],
    },
    {
      name: "$rig spot = $pos",
      do: ({ brainDef, tiles }) => [
        variable(brainDef, "rig", kRigTypeId),
        tiles.rigSpot,
        tiles.assign,
        variable(brainDef, "pos", kPosTypeId),
      ],
      expected: [
        "LOAD_VAR_SLOT 0",
        "DUP",
        "DUP",
        "LOAD_VAR_SLOT 1",
        "STACK_SET_REL 1",
        "JMP_IF_FALSE 6",
        "STRUCT_DEEP_COPY",
        'PUSH_CONST_STR "spot"',
        "SWAP",
        "SET_FIELD",
        "JMP 2",
        "POP",
      ],
    },
    {
      name: "$body pos x = 7.25",
      do: ({ brainDef, tiles }) => [
        variable(brainDef, "body", kBodyTypeId),
        tiles.bodyPos,
        tiles.posX,
        tiles.assign,
        tiles.number,
      ],
      expected: [
        "LOAD_VAR_SLOT 0",
        "DUP",
        "JMP_IF_FALSE 5",
        "DUP",
        'PUSH_CONST_STR "pos"',
        "GET_FIELD",
        "JMP 2",
        "PUSH_CONST_VAL 0",
        "DUP",
        "DUP",
        "PUSH_CONST_NUM 0",
        "STACK_SET_REL 1",
        "JMP_IF_FALSE 9",
        "STRUCT_DEEP_COPY",
        'PUSH_CONST_STR "x"',
        "SWAP",
        "SET_FIELD",
        'PUSH_CONST_STR "pos"',
        "SWAP",
        "SET_FIELD_BACK",
        "JMP 3",
        "POP",
        "POP",
      ],
    },
    {
      name: "$rig body pos y = five",
      do: ({ brainDef, fixture, tiles }) => [
        variable(brainDef, "rig", kRigTypeId),
        tiles.rigBody,
        tiles.bodyPos,
        tiles.posY,
        tiles.assign,
        fixture.fiveTile,
      ],
      expected: [
        "LOAD_VAR_SLOT 0",
        "DUP",
        "JMP_IF_FALSE 10",
        "DUP",
        'PUSH_CONST_STR "body"',
        "GET_FIELD",
        "DUP",
        "JMP_IF_FALSE 6",
        "DUP",
        'PUSH_CONST_STR "pos"',
        "GET_FIELD",
        "JMP 3",
        "PUSH_CONST_VAL 0",
        "PUSH_CONST_VAL 0",
        "DUP",
        "DUP",
        "HOST_ACTION_CALL 1029 0 0",
        "STACK_SET_REL 1",
        "JMP_IF_FALSE 12",
        "STRUCT_DEEP_COPY",
        'PUSH_CONST_STR "y"',
        "SWAP",
        "SET_FIELD",
        'PUSH_CONST_STR "pos"',
        "SWAP",
        "SET_FIELD_BACK",
        'PUSH_CONST_STR "body"',
        "SWAP",
        "SET_FIELD_BACK",
        "JMP 4",
        "POP",
        "POP",
        "POP",
      ],
    },
    {
      name: "$nest rig spot x = 7.25",
      do: ({ brainDef, tiles }) => [
        variable(brainDef, "nest", kNestTypeId),
        tiles.nestRig,
        tiles.rigSpot,
        tiles.posX,
        tiles.assign,
        tiles.number,
      ],
      expected: [
        "LOAD_VAR_SLOT 0",
        "DUP",
        "JMP_IF_FALSE 10",
        "DUP",
        'PUSH_CONST_STR "rig"',
        "GET_FIELD",
        "DUP",
        "JMP_IF_FALSE 6",
        "DUP",
        'PUSH_CONST_STR "spot"',
        "GET_FIELD",
        "JMP 3",
        "PUSH_CONST_VAL 0",
        "PUSH_CONST_VAL 0",
        "DUP",
        "DUP",
        "PUSH_CONST_NUM 0",
        "STACK_SET_REL 1",
        "JMP_IF_FALSE 12",
        "STRUCT_DEEP_COPY",
        'PUSH_CONST_STR "x"',
        "SWAP",
        "SET_FIELD",
        'PUSH_CONST_STR "spot"',
        "SWAP",
        "SET_FIELD_BACK",
        'PUSH_CONST_STR "rig"',
        "SWAP",
        "SET_FIELD_BACK",
        "JMP 4",
        "POP",
        "POP",
        "POP",
      ],
    },
    {
      name: "dial one level = 7.25",
      do: ({ tiles }) => [tiles.dialOne, tiles.dialLevel, tiles.assign, tiles.number],
      expected: [
        "PUSH_CONST_VAL 0",
        "DUP",
        "DUP",
        "PUSH_CONST_NUM 0",
        "STACK_SET_REL 1",
        "JMP_IF_FALSE 6",
        "STRUCT_DEEP_COPY",
        'PUSH_CONST_STR "level"',
        "SWAP",
        "SET_FIELD",
        "JMP 2",
        "POP",
      ],
    },
    {
      name: "body pos x = 7.25",
      do: ({ fixture, tiles }) => [fixture.bodyTile, tiles.bodyPos, tiles.posX, tiles.assign, tiles.number],
      expected: [
        "HOST_ACTION_CALL 1025 0 0",
        "DUP",
        "JMP_IF_FALSE 5",
        "DUP",
        'PUSH_CONST_STR "pos"',
        "GET_FIELD",
        "JMP 2",
        "PUSH_CONST_VAL 0",
        "DUP",
        "DUP",
        "PUSH_CONST_NUM 0",
        "STACK_SET_REL 1",
        "JMP_IF_FALSE 9",
        "STRUCT_DEEP_COPY",
        'PUSH_CONST_STR "x"',
        "SWAP",
        "SET_FIELD",
        'PUSH_CONST_STR "pos"',
        "SWAP",
        "SET_FIELD_BACK",
        "JMP 3",
        "POP",
        "POP",
      ],
    },
    {
      name: "WHEN locate DO spot x = 7.25",
      when: ({ fixture }) => [fixture.locateTile],
      do: ({ fixture, tiles }) => [fixture.spotTile, tiles.posX, tiles.assign, tiles.number],
      expected: [
        "PUSH_CONST_VAL 0",
        'PUSH_CONST_STR "__out.struct:<WriteBackPos>.spot"',
        "HOST_CALL 50 2 1",
        "DUP",
        "DUP",
        "PUSH_CONST_NUM 0",
        "STACK_SET_REL 1",
        "JMP_IF_FALSE 6",
        "STRUCT_DEEP_COPY",
        'PUSH_CONST_STR "x"',
        "SWAP",
        "SET_FIELD",
        "JMP 2",
        "POP",
      ],
    },
    {
      name: "( $pos x = 7.25 )",
      do: ({ brainDef, tiles }) => [
        tiles.open,
        variable(brainDef, "pos", kPosTypeId),
        tiles.posX,
        tiles.assign,
        tiles.number,
        tiles.close,
      ],
      expected: [
        "LOAD_VAR_SLOT 0",
        "DUP",
        "DUP",
        "PUSH_CONST_NUM 0",
        "STACK_SET_REL 1",
        "JMP_IF_FALSE 6",
        "STRUCT_DEEP_COPY",
        'PUSH_CONST_STR "x"',
        "SWAP",
        "SET_FIELD",
        "JMP 2",
        "POP",
      ],
    },
  ];

  for (const shape of kShapes) {
    test(shape.name, () => {
      const authoring = newBrain();
      append(authoring.rule.when(), ...(shape.when?.(authoring) ?? []));
      append(authoring.rule.do(), ...shape.do(authoring));
      const outcome = buildAndRun(authoring.environment, authoring.brainDef);
      assertRanClean(outcome);
      const actual = doSection(authoring.environment, authoring.brainDef);
      assert.deepEqual(actual, shape.expected);
    });
  }
});

/** A JSON form of `value` for comparing states: a struct's fields in order, a native struct by its type alone. */
function snapshot(value: Value | undefined): unknown {
  if (value === undefined || value.t === NativeType.Nil) return null;
  if (isStructValue(value)) {
    return value.v === undefined
      ? { native: value.typeId }
      : { type: value.typeId, fields: value.v.toArray().map(snapshot) };
  }
  if (isNumberValue(value) && Number.isNaN(value.v)) return "NaN";
  return (value as { v?: unknown }).v ?? value.t;
}

/**
 * The write-back cascade's guard: a field assignment whose value is read leaves the same state as the same
 * assignment whose value is discarded, and evaluates to the stored value, or to nothing when a link is falsy.
 *
 * Chains: `$root x` over a `Pos`; `$root spot x` over a `Rig`; `$root rig spot x` over a `Nest`; and
 * `$root body pos x` over a `Rig`, whose middle link `pos` is routed through `Body`'s field setter to the host
 * body. For each chain, the root and each link in turn is falsy (nil, or for the routed link a host body that is
 * gone), or every link is present. Values: the number 7.25; the string "7", converted to the number 7; the nil
 * literal; and a string sensor reading nothing, which stays nothing through its conversion. The discarded form
 * is the DO side `<chain> = <value>`; the read form is `$out = ( <chain> = <value> )`, `$out` a number variable
 * set to 99 before the rule runs. A state is the root variable, link for link, the host body, and the faults
 * the run raised.
 */
describe("a field assignment whose value is read stores what the discarded one stores", () => {
  const P = (x: number, y: number) => mkPos(x, y);
  const rig = (body: Value, spot: Value) => mkClosedStructValue(kRigTypeId, List.from<Value>([body, spot]));
  const nest = (inner: Value) => mkClosedStructValue(kNestTypeId, List.from<Value>([inner]));
  const chains: {
    name: string;
    rootType: TypeId;
    links: (tiles: Tiles) => IBrainTileDef[];
    /** Each falsy pattern's root value, with whether every link is present; `gone` marks the host body gone. */
    patterns: (host: HostBody) => { name: string; root: Value; present: boolean; gone?: boolean }[];
  }[] = [
    {
      name: "$root x",
      rootType: kPosTypeId,
      links: (t) => [t.posX],
      patterns: () => [
        { name: "nil root", root: NIL_VALUE, present: false },
        { name: "present", root: P(1, 2), present: true },
      ],
    },
    {
      name: "$root spot x",
      rootType: kRigTypeId,
      links: (t) => [t.rigSpot, t.posX],
      patterns: () => [
        { name: "nil root", root: NIL_VALUE, present: false },
        { name: "nil spot", root: rig(NIL_VALUE, NIL_VALUE), present: false },
        { name: "present", root: rig(NIL_VALUE, P(1, 2)), present: true },
      ],
    },
    {
      name: "$root rig spot x",
      rootType: kNestTypeId,
      links: (t) => [t.nestRig, t.rigSpot, t.posX],
      patterns: () => [
        { name: "nil root", root: NIL_VALUE, present: false },
        { name: "nil rig", root: nest(NIL_VALUE), present: false },
        { name: "nil spot", root: nest(rig(NIL_VALUE, NIL_VALUE)), present: false },
        { name: "present", root: nest(rig(NIL_VALUE, P(1, 2))), present: true },
      ],
    },
    {
      name: "$root body pos x",
      rootType: kRigTypeId,
      links: (t) => [t.rigBody, t.bodyPos, t.posX],
      patterns: (host) => [
        { name: "nil root", root: NIL_VALUE, present: false },
        { name: "nil body", root: rig(NIL_VALUE, NIL_VALUE), present: false },
        {
          name: "gone pos",
          root: rig(mkNativeStructValue(kBodyTypeId, host), NIL_VALUE),
          present: false,
          gone: true,
        },
        { name: "present", root: rig(mkNativeStructValue(kBodyTypeId, host), NIL_VALUE), present: true },
      ],
    },
  ];
  const values: { name: string; tile: (a: Authoring) => IBrainTileDef; stored: Value }[] = [
    { name: "7.25", tile: (a) => a.tiles.number, stored: mkNumberValue(7.25) },
    { name: '"7"', tile: (a) => a.tiles.text, stored: mkNumberValue(7) },
    { name: "nil", tile: (a) => a.tiles.nil, stored: NIL_VALUE },
    { name: "nothing", tile: (a) => a.fixture.nothingTile, stored: NIL_VALUE },
  ];

  /** Runs one form of one case in a fresh brain: the state after it with the faults raised, and `$out`. */
  function runCase(
    chainIndex: number,
    patternIndex: number,
    value: (typeof values)[number],
    read: boolean
  ): { state: unknown; out: Value | undefined; changed: boolean; faulted: boolean } {
    const authoring = newBrain();
    const { environment, brainDef, rule, fixture, tiles } = authoring;
    const chain = chains[chainIndex];
    const pattern = chain.patterns(fixture.host)[patternIndex];
    const root = variable(brainDef, "root", chain.rootType);
    const out = variable(brainDef, "out", CoreTypeIds.Number);
    const store = [root, ...chain.links(tiles), tiles.assign, value.tile(authoring)];
    append(rule.do(), ...(read ? [out, tiles.assign, tiles.open, ...store, tiles.close] : store));

    const build = environment.linkBrain(brainDef);
    assert.deepEqual(
      build.diagnostics
        .toArray()
        .filter((d) => d.severity === "error")
        .map((d) => d.code),
      [],
      "the brain must build"
    );
    const faults: ErrorValue[] = [];
    const brain = environment.createBrain(brainDef, {
      vmEvents: {
        onFiberFault: ({ err }) => {
          faults.push(err);
        },
      },
    });
    brain.startup();
    fixture.host.gone = pattern.gone === true;
    brain.setVariable("root", pattern.root);
    brain.setVariable("out", mkNumberValue(99));
    const stateOf = () => ({ root: snapshot(brain.getVariable("root")), host: { ...fixture.host } });
    const before = JSON.stringify(stateOf());
    brain.think(16);
    const after = stateOf();
    return {
      state: { ...after, faults: faults.map((f) => f.message) },
      out: brain.getVariable("out"),
      changed: JSON.stringify(after) !== before,
      faulted: faults.length > 0,
    };
  }

  test("for every chain, falsy link and value, link for link", (ctx) => {
    const mismatches: string[] = [];
    let cases = 0;
    let stores = 0;
    let faulted = 0;
    for (let c = 0; c < chains.length; c++) {
      const patterns = chains[c].patterns({ x: 0, y: 0, writes: 0, gone: false });
      for (let p = 0; p < patterns.length; p++) {
        for (const value of values) {
          const where = `${chains[c].name} = ${value.name} (${patterns[p].name})`;
          const discarded = runCase(c, p, value, false);
          const read = runCase(c, p, value, true);
          cases++;
          if (discarded.changed) stores++;
          // A host setter that rejects the stored value faults the rule where the write-back reaches it, in
          // both forms alike, before the read form's `$out` is stored.
          if (discarded.faulted) {
            faulted++;
          }
          if (JSON.stringify(read.state) !== JSON.stringify(discarded.state)) {
            mismatches.push(
              `${where}: read ${JSON.stringify(read.state)}, discarded ${JSON.stringify(discarded.state)}`
            );
          }
          const expected = patterns[p].present ? value.stored : NIL_VALUE;
          if (!read.faulted && JSON.stringify(snapshot(read.out)) !== JSON.stringify(snapshot(expected))) {
            mismatches.push(`${where}: evaluated to ${JSON.stringify(snapshot(read.out))}`);
          }
        }
      }
    }
    ctx.diagnostic(`cases: ${cases}; discarded forms that changed the state: ${stores}; faulted: ${faulted}`);
    assert.equal(cases, 52);
    assert.ok(stores > 0, "some assignments store");
    assert.deepEqual(mismatches, []);
  });
});

/**
 * The WHEN-result type a rule reports (`getRuleWhenResultType`) describes the value the runtime captures at
 * the end of the WHEN side and `Context.getWhenResult` hands the DO side. The test enumerates every WHEN side
 * of one to four tiles over a small alphabet, and for each side that reports a type and builds (the pipeline
 * returns a program), runs the brain on the VM and checks the runtime kind of the captured value against the
 * reported type: the value a DO-side reader receives when the rule fires, and every present value the WHEN
 * gate reads. Nothing (nil) never fires the gate, so it reaches no reader: a side whose expression the build
 * drops, which carries its problem as a warning, evaluates to nothing whatever type it reports.
 *
 * Alphabet: the literals `7`, `"5"` and `true`; `$vec`, a variable of the struct type `Vec` whose starting
 * value has `x` = 3, and its accessor `x`; core's operators `and`, `or`, `not`, `negative`, `plus` and
 * `equal to`; and the two parentheses. The assignment is left out: its placement keeps it off the WHEN side.
 * `and` and `or` evaluate to the operand that decides them, unconverted (they are lowered without a host
 * call), so the reported type follows that operand, not the overload's result.
 *
 * The reader is a bytecode-backed actuator whose body is one `HOST_CALL` to `Context.getWhenResult`
 * (`CoreFuncId.ContextGetWhenResult`), so the read goes through the VM's host-call dispatch.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { List, LogLevel, logger } from "@wendoo/core";
import {
  type BrainServices,
  CoreControlFlowId,
  type IBrainTileDef,
  type ITileCatalog,
  mkControlFlowTileId,
  mkOperatorTileId,
} from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { runBrainLinkPipeline } from "@wendoo/core/brain/compiler";
import { getRuleWhenResultType } from "@wendoo/core/brain/language-service";
import { BrainDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import {
  BrainTileAccessorDef,
  BrainTileActuatorDef,
  BrainTileLiteralDef,
  BrainTileVariableDef,
} from "@wendoo/core/brain/tiles";
import {
  type ActionDescriptor,
  BrainRuntime,
  BYTECODE_VERSION,
  CoreFuncId,
  CoreOpId,
  CoreTypeIds,
  type HostActionReturnEvent,
  mkCallDef,
  mkClosedStructValue,
  mkNumberValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  Op,
  type ProgramArtifact,
  type StructValue,
  type TypeId,
  type Value,
  type VmEvents,
} from "@wendoo/core/runtime";

/** The longest WHEN side enumerated, in tiles. */
const kMaxSideLength = 4;

const kVecTypeId = mkTypeId(NativeType.Struct, "WhenResultVec");

let services: BrainServices;
let alphabet: { name: string; tile: IBrainTileDef }[];
let reader: BrainTileActuatorDef;

/**
 * Registers a bytecode-backed actuator whose body is one `HOST_CALL` to `Context.getWhenResult` followed by
 * `RET`, so the action returns the WHEN result it reads.
 */
function makeWhenResultReader(): BrainTileActuatorDef {
  const key = "when-result-type-reader";
  const callDef = mkCallDef({ type: "bag", items: [] });
  const descriptor: ActionDescriptor = { key, kind: "actuator", callDef, isAsync: false };
  const artifact: ProgramArtifact = {
    version: BYTECODE_VERSION,
    functions: List.from([
      {
        code: List.from([{ op: Op.HOST_CALL, a: CoreFuncId.ContextGetWhenResult, b: 0, c: 0 }, { op: Op.RET }]),
        numParams: 0,
        name: "when-result-type-reader",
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
    revisionId: "test",
  };
  services.runtime.actions.register({
    binding: "bytecode",
    descriptor,
    artifact,
    metadata: { key, kind: "actuator", callDef },
  });
  return new BrainTileActuatorDef(key, descriptor);
}

before(() => {
  services = __test__createBrainServices();
  services.runtime.types.addStructType("WhenResultVec", {
    atomId: 2202,
    fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    zero: mkClosedStructValue(kVecTypeId, List.from<Value>([mkNumberValue(3)])),
  });
  const own: { name: string; tile: IBrainTileDef }[] = [
    { name: "7", tile: new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, services) },
    { name: '"5"', tile: new BrainTileLiteralDef(CoreTypeIds.String, "5", {}, services) },
    { name: "true", tile: new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, services) },
    { name: "$vec", tile: new BrainTileVariableDef("when-result.vec", "vec", kVecTypeId, "when-result-vec") },
    { name: "x", tile: new BrainTileAccessorDef(kVecTypeId, "x", CoreTypeIds.Number) },
  ];
  for (const { tile } of own) services.edit.tiles.registerTileDef(tile);
  const core = (name: string, tileId: string) => ({ name, tile: services.edit.tiles.get(tileId)! });
  alphabet = [
    ...own,
    core("and", mkOperatorTileId(CoreOpId.And)),
    core("or", mkOperatorTileId(CoreOpId.Or)),
    core("not", mkOperatorTileId(CoreOpId.Not)),
    core("negative", mkOperatorTileId(CoreOpId.Negate)),
    core("plus", mkOperatorTileId(CoreOpId.Add)),
    core("equal to", mkOperatorTileId(CoreOpId.EqualTo)),
    core("(", mkControlFlowTileId(CoreControlFlowId.OpenParen)),
    core(")", mkControlFlowTileId(CoreControlFlowId.CloseParen)),
  ];
  for (const { name, tile } of alphabet) assert.ok(tile, `alphabet tile ${name}`);
  reader = makeWhenResultReader();
});

/** Whether `value`'s runtime kind is that of `typeId`: its native type, and for a struct its struct type. */
function kindMatches(value: Value, typeId: TypeId): boolean {
  const def = services.runtime.types.get(typeId);
  if (def === undefined || value.t !== def.coreType) return false;
  return value.t !== NativeType.Struct || (value as StructValue).typeId === typeId;
}

/** Every sequence of 1 to `maxLength` indices below `size`, shortest first. */
function* sequences(size: number, maxLength: number): Generator<number[]> {
  let level: number[][] = [[]];
  for (let length = 1; length <= maxLength; length++) {
    const next: number[][] = [];
    for (const prefix of level) {
      for (let i = 0; i < size; i++) {
        const sequence = [...prefix, i];
        next.push(sequence);
        yield sequence;
      }
    }
    level = next;
  }
}

describe("the reported WHEN-result type describes the value the DO side receives", () => {
  // The build logs a warning for every expression it drops; the enumeration builds a few thousand such sides.
  let logLevel: LogLevel;
  before(() => {
    logLevel = logger.level;
    logger.level = LogLevel.ERROR;
  });
  after(() => {
    logger.level = logLevel;
  });

  test("every enumerated WHEN side that reports a type and builds captures a value of that type", (ctx) => {
    const catalogs = List.from<ITileCatalog>([services.edit.tiles]);
    const mismatches: string[] = [];
    let reported = 0;
    let checked = 0;
    let fired = 0;
    for (const sequence of sequences(alphabet.length, kMaxSideLength)) {
      const where = sequence.map((i) => alphabet[i].name).join(" ");
      const brain = BrainDef.emptyBrainDef(services, "when-result-type");
      const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
      for (const i of sequence) __test__appendTile(rule.when(), alphabet[i].tile);
      __test__appendTile(rule.do(), reader);
      const typeId = getRuleWhenResultType(rule, services.shared.conversions, services.runtime.types);
      if (typeId === undefined) continue;
      reported++;
      const built = runBrainLinkPipeline(
        brain,
        { catalogs, actionResolver: services.runtime.actions, typeRegistry: services.runtime.types },
        services.shared.conversions
      );
      if (built.program === undefined || built.diagnostics.toArray().some((diag) => diag.severity === "error")) {
        continue;
      }
      checked++;
      const gateValues: Value[] = [];
      const readerValues: Value[] = [];
      const events: VmEvents = {
        onRuleWhenGate: (payload) => {
          gateValues.push(payload.result);
        },
        onHostActionReturn: (payload: HostActionReturnEvent) => {
          if (payload.binding === "bytecode" && payload.result !== undefined) readerValues.push(payload.result);
        },
      };
      const runtime = new BrainRuntime(
        built.program.program,
        built.program.pages,
        { runtime: services.runtime, shared: services.shared, app: services.app },
        undefined,
        undefined,
        events
      );
      runtime.startup();
      runtime.think(16);
      if (gateValues.length === 0) mismatches.push(`${where}: the WHEN gate did not run`);
      if (readerValues.length > 0) fired++;
      const present = gateValues.filter((value) => value.t !== NativeType.Nil);
      for (const value of [...present, ...readerValues]) {
        if (!kindMatches(value, typeId)) mismatches.push(`${where}: reported ${typeId}, captured ${value.t}`);
      }
    }
    ctx.diagnostic(`WHEN sides reporting a type: ${reported}; built and run: ${checked}; fired: ${fired}`);
    assert.ok(fired > 0 && checked > fired, "the enumeration runs sides that fire and sides that do not");
    assert.deepEqual(mismatches, []);
  });
});

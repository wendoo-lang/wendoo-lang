/**
 * The WHEN-result type a rule reports (`getRuleWhenResultType`) describes the value the runtime captures at
 * the end of the WHEN side and `Context.getWhenResult` hands the DO side. The test enumerates every WHEN side
 * of one to four tiles over a small alphabet, and for each side that reports a type and builds (the pipeline
 * returns a program), runs the brain on the VM and checks the runtime kind of the captured value against the
 * reported type: the value a DO-side reader receives when the rule fires, and every present value the WHEN
 * gate reads. Nothing (nil) never fires the gate, so it reaches no reader: a side whose expression the build
 * drops, and an operator no overload takes, each carrying its problem as a warning, evaluate to nothing whatever
 * type the side reports.
 *
 * Alphabet: the literals `7`, `"5"` and `true`; `$vec`, a variable of the struct type `Vec` whose starting
 * value has `x` = 3, `s` = "" and `f` = false, and its accessor `x`; core's operators `and`, `or`, `not`, `negative`, `plus` and
 * `equal to`; and the two parentheses. The assignment is left out: its placement keeps it off the WHEN side.
 * `and` and `or` convert each operand that is not a boolean on its own, as type inference says, before they
 * decide and evaluate to the converted operand that decides them, so a side such as `7 or true` or `7 and 7`
 * reports and captures a boolean.
 *
 * The reader is a bytecode-backed actuator whose body is one `HOST_CALL` to `Context.getWhenResult`
 * (`CoreFuncId.ContextGetWhenResult`), so the read goes through the VM's host-call dispatch.
 *
 * "An `and`, `or` or assignment used as a value on a DO side" checks the same agreement for values that never
 * stand as a WHEN result. Each value `V` is an `and` or `or` over two of `7`, `0`, `"5"`, `true` and `$vec x`,
 * each of which is or converts to a boolean, so every such `V` has a type; an
 * assignment `A` of one of `7`, `"5"` and `true` to the field `x`, `s` or `f` of `$vec`, converted to the
 * field's type where it is not of it; an `and` or `or` over `true` or `false` and `A` in a group, on either
 * side; or an assignment of any of these to `$flag`, a boolean variable. `V` stands as an argument value of
 * `echo`, a bytecode-backed actuator taking one value of the `any` type and returning it; as the value
 * assigned to `$box`, a variable of the `any` type, which a later rule echoes; and in a group under `or false`,
 * an `or` itself, whose result is the boolean that `V`'s value converts to. The type checked is the one
 * `whenExprResultType` gives `V`, the WHEN result `V` would give on a WHEN side. An assignment placed as an
 * argument value carries a warning and evaluates as it does anywhere its value is read.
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
import {
  getRuleWhenResultType,
  parseBrainTiles,
  runBrainLinkPipeline,
  whenExprResultType,
} from "@wendoo/core/brain/compiler";
import { BrainDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import {
  BrainTileAccessorDef,
  BrainTileActuatorDef,
  BrainTileLiteralDef,
  BrainTileParameterDef,
  BrainTileVariableDef,
} from "@wendoo/core/brain/tiles";
import {
  type ActionDescriptor,
  type BooleanValue,
  BrainRuntime,
  BYTECODE_VERSION,
  bag,
  CoreFuncId,
  CoreOpId,
  CoreTypeIds,
  FALSE_VALUE,
  type HostActionReturnEvent,
  type Instr,
  mkCallDef,
  mkClosedStructValue,
  mkNumberValue,
  mkStringValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  type NumberValue,
  Op,
  type ProgramArtifact,
  param,
  type StringValue,
  type StructValue,
  TRUE_VALUE,
  type TypeId,
  type Value,
  type VmEvents,
} from "@wendoo/core/runtime";

/** The longest WHEN side enumerated, in tiles. */
const kMaxSideLength = 4;

const kVecTypeId = mkTypeId(NativeType.Struct, "WhenResultVec");

/** Parameter id of `echo`'s one anonymous value of the `any` type. */
const kEchoValueParameterId = "when-result.echo-value";

let services: BrainServices;
let alphabet: { name: string; tile: IBrainTileDef }[];
let reader: BrainTileActuatorDef;
let echo: BrainTileActuatorDef;

/**
 * Registers a bytecode-backed actuator under `key` taking the call `callDef` declares, whose body is `code`
 * over `numParams` parameter slots, and returns its tile.
 */
function registerBytecodeActuator(
  key: string,
  callDef: ReturnType<typeof mkCallDef>,
  code: Instr[],
  numParams: number
): BrainTileActuatorDef {
  const descriptor: ActionDescriptor = { key, kind: "actuator", callDef, isAsync: false };
  const artifact: ProgramArtifact = {
    version: BYTECODE_VERSION,
    functions: List.from([{ code: List.from(code), numParams, name: key }]),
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
    fields: List.from([
      { name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 },
      { name: "s", typeId: CoreTypeIds.String, fieldIndex: 1 },
      { name: "f", typeId: CoreTypeIds.Boolean, fieldIndex: 2 },
    ]),
    zero: mkClosedStructValue(kVecTypeId, List.from<Value>([mkNumberValue(3), mkStringValue(""), FALSE_VALUE])),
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
  reader = registerBytecodeActuator(
    "when-result-type-reader",
    mkCallDef(bag()),
    [{ op: Op.HOST_CALL, a: CoreFuncId.ContextGetWhenResult, b: 0, c: 0 }, { op: Op.RET }],
    0
  );
  services.edit.tiles.registerTileDef(
    new BrainTileParameterDef(kEchoValueParameterId, CoreTypeIds.Any, { hidden: true })
  );
  echo = registerBytecodeActuator(
    "when-result-type-echo",
    mkCallDef(bag(param(kEchoValueParameterId, { anonymous: true }))),
    [{ op: Op.LOAD_LOCAL, a: 0 }, { op: Op.RET }],
    1
  );
});

/** The alphabet tile named `name`. */
function tileNamed(name: string): IBrainTileDef {
  const entry = alphabet.find((candidate) => candidate.name === name);
  assert.ok(entry, `alphabet tile ${name}`);
  return entry.tile;
}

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

/** What one run of a brain observed: the values its WHEN gates read and the values its bytecode actions returned. */
interface Run {
  readonly gateValues: Value[];
  readonly returned: Value[];
}

/**
 * Builds `brain` with the pipeline and, when it builds with no error, runs one think of it on the VM. Returns
 * undefined when it does not build.
 */
function buildAndRun(brain: BrainDef): Run | undefined {
  const catalogs = List.from<ITileCatalog>([services.edit.tiles]);
  const built = runBrainLinkPipeline(
    brain,
    { catalogs, actionResolver: services.runtime.actions, typeRegistry: services.runtime.types },
    services.shared.conversions
  );
  if (built.program === undefined || built.diagnostics.toArray().some((diag) => diag.severity === "error")) {
    return undefined;
  }
  const run: Run = { gateValues: [], returned: [] };
  const events: VmEvents = {
    onRuleWhenGate: (payload) => {
      run.gateValues.push(payload.result);
    },
    onHostActionReturn: (payload: HostActionReturnEvent) => {
      if (payload.binding === "bytecode" && payload.result !== undefined) run.returned.push(payload.result);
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
  return run;
}

/** A brain whose one rule has `whenTiles` on its WHEN side and the reader on its DO side, and that rule. */
function readerBrain(whenTiles: readonly IBrainTileDef[]): { brain: BrainDef; rule: BrainRuleDef } {
  const brain = BrainDef.emptyBrainDef(services, "when-result-type");
  const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
  for (const tile of whenTiles) __test__appendTile(rule.when(), tile);
  __test__appendTile(rule.do(), reader);
  return { brain, rule };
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
    const mismatches: string[] = [];
    let reported = 0;
    let checked = 0;
    let fired = 0;
    for (const sequence of sequences(alphabet.length, kMaxSideLength)) {
      const where = sequence.map((i) => alphabet[i].name).join(" ");
      const { brain, rule } = readerBrain(sequence.map((i) => alphabet[i].tile));
      const typeId = getRuleWhenResultType(rule, services.shared.conversions, services.runtime.types);
      if (typeId === undefined) continue;
      reported++;
      const run = buildAndRun(brain);
      if (run === undefined) continue;
      checked++;
      if (run.gateValues.length === 0) mismatches.push(`${where}: the WHEN gate did not run`);
      if (run.returned.length > 0) fired++;
      const present = run.gateValues.filter((value) => value.t !== NativeType.Nil);
      for (const value of [...present, ...run.returned]) {
        if (!kindMatches(value, typeId)) mismatches.push(`${where}: reported ${typeId}, captured ${value.t}`);
      }
    }
    ctx.diagnostic(`WHEN sides reporting a type: ${reported}; built and run: ${checked}; fired: ${fired}`);
    assert.ok(fired > 0 && checked > fired, "the enumeration runs sides that fire and sides that do not");
    assert.deepEqual(mismatches, []);
  });

  test("an `and` or `or` over an operand that reaches its overload through a conversion hands the DO side a boolean", () => {
    for (const where of [
      "7 or true",
      "true and 7",
      '"5" or true',
      'true and "5"',
      "( 7 or true )",
      "$vec x or true",
      "7 and 7",
      '"5" or 7',
      "$vec x and 7",
    ]) {
      const { brain, rule } = readerBrain(where.split(" ").map(tileNamed));
      const typeId = getRuleWhenResultType(rule, services.shared.conversions, services.runtime.types);
      assert.equal(typeId, CoreTypeIds.Boolean, `${where} reports a boolean`);
      const run = buildAndRun(brain);
      assert.ok(run, `${where} builds`);
      assert.deepEqual(run.returned, [TRUE_VALUE], `${where}: the DO side receives true`);
    }
  });
});

describe("an `and`, `or` or assignment used as a value on a DO side evaluates to a value of its type", () => {
  let logLevel: LogLevel;
  before(() => {
    logLevel = logger.level;
    logger.level = LogLevel.ERROR;
  });
  after(() => {
    logger.level = logLevel;
  });

  test("as an argument value, as an assigned value and in a group under an operator", (ctx) => {
    const flag = new BrainTileVariableDef("when-result.flag", "flag", CoreTypeIds.Boolean, "when-result-flag");
    const box = new BrainTileVariableDef("when-result.box", "box", CoreTypeIds.Any, "when-result-box");
    const assign = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign))!;
    const no = new BrainTileLiteralDef(CoreTypeIds.Boolean, false, {}, services);
    services.edit.tiles.registerTileDef(no);
    const zero = new BrainTileLiteralDef(CoreTypeIds.Number, 0, {}, services);
    services.edit.tiles.registerTileDef(zero);
    const fields: Record<string, IBrainTileDef> = {
      x: tileNamed("x"),
      s: new BrainTileAccessorDef(kVecTypeId, "s", CoreTypeIds.String),
      f: new BrainTileAccessorDef(kVecTypeId, "f", CoreTypeIds.Boolean),
    };
    services.edit.tiles.registerTileDef(fields.s);
    services.edit.tiles.registerTileDef(fields.f);
    /** The tiles of `where`, the side notation of this describe: alphabet names, `=`, `false`, `0` and the fields. */
    const tilesOf = (where: string): IBrainTileDef[] =>
      where.split(" ").map((name) => {
        if (name === "=") return assign;
        if (name === "false") return no;
        if (name === "0") return zero;
        if (name === "s" || name === "f") return fields[name];
        return tileNamed(name);
      });
    const operands = ["7", "0", '"5"', "true", "$vec x"];
    const forms: string[] = [];
    for (const op of ["and", "or"]) {
      for (const left of operands) {
        for (const right of operands) forms.push(`${left} ${op} ${right}`);
      }
    }
    const logicForms = [...forms];
    for (const field of Object.keys(fields)) {
      for (const assigned of ["7", '"5"', "true"]) {
        const store = `$vec ${field} = ${assigned}`;
        forms.push(
          store,
          `true and ( ${store} )`,
          `false or ( ${store} )`,
          `( ${store} ) and true`,
          `( ${store} ) or true`
        );
      }
    }
    const values: { where: string; tiles: IBrainTileDef[] }[] = [];
    for (const where of forms) {
      values.push(
        { where, tiles: tilesOf(where) },
        { where: `$flag = ${where}`, tiles: [flag, ...tilesOf(`= ${where}`)] }
      );
    }

    const mismatches: string[] = [];
    const checkedValues = new Set<string>();
    for (const { where, tiles } of values) {
      const parsed = parseBrainTiles(
        List.from(tiles),
        services.shared.conversions,
        services.runtime.types,
        services.app.localizer
      );
      const typeId = whenExprResultType(parsed.exprs.get(0), services.shared.conversions, services.runtime.types);
      // A value no overload takes evaluates to nothing and has no type; nothing reaches `echo`.
      if (typeId === undefined) continue;

      const brain = BrainDef.emptyBrainDef(services, "when-result-do-values");
      const page = brain.pages().get(0);
      const asArgument = page.children().get(0) as BrainRuleDef;
      for (const tile of [echo, ...tiles]) __test__appendTile(asArgument.do(), tile);
      const assigned = page.appendNewRule() as BrainRuleDef;
      for (const tile of [box, assign, ...tiles]) __test__appendTile(assigned.do(), tile);
      const readBack = page.appendNewRule() as BrainRuleDef;
      for (const tile of [echo, box]) __test__appendTile(readBack.do(), tile);
      const grouped = page.appendNewRule() as BrainRuleDef;
      const groupedTiles = [echo, tileNamed("("), ...tiles, tileNamed(")"), tileNamed("or"), no];
      for (const tile of groupedTiles) __test__appendTile(grouped.do(), tile);

      const run = buildAndRun(brain);
      assert.ok(run, `${where} builds`);
      // No value here is nothing, so `echo` runs in each of its three rules, in rule order.
      assert.equal(run.returned.length, 3, `${where}: echo ran three times`);
      const [asArgumentValue, readBackValue, groupedValue] = run.returned;
      checkedValues.add(where);
      for (const [context, value] of [
        ["as an argument value", asArgumentValue],
        ["as an assigned value", readBackValue],
      ] as const) {
        if (!kindMatches(value, typeId)) mismatches.push(`${where} ${context}: type ${typeId}, value ${value.t}`);
      }
      if (!kindMatches(groupedValue, CoreTypeIds.Boolean) || truthOf(groupedValue) !== truthOf(asArgumentValue)) {
        mismatches.push(`${where} in a group under or false: ${JSON.stringify(groupedValue)}`);
      }
    }
    ctx.diagnostic(`values with a type, built and run: ${checkedValues.size} of ${values.length}`);
    // Every field has a conversion from each assigned literal, so each assignment to a field has a type.
    const untypedStores = values.filter(({ where }) => /^\$vec \w = /.test(where) && !checkedValues.has(where));
    assert.deepEqual(
      untypedStores.map(({ where }) => where),
      [],
      "every assignment to a field has a type"
    );
    // Each operand is or converts to a boolean on its own, so every `and` and `or` over two of them has a type.
    assert.deepEqual(
      logicForms.filter((where) => !checkedValues.has(where)),
      [],
      "every `and` and `or` over two operands has a type"
    );
    assert.deepEqual(mismatches, []);
  });
});

/**
 * The boolean core's implicit conversion turns `value` into: a boolean itself; a number true unless zero or
 * not-a-number; a string true unless empty. Undefined for a value of any other kind.
 */
function truthOf(value: Value): boolean | undefined {
  if (value.t === NativeType.Boolean) return (value as BooleanValue).v;
  if (value.t === NativeType.Number) return (value as NumberValue).v !== 0 && !Number.isNaN((value as NumberValue).v);
  if (value.t === NativeType.String) return (value as StringValue).v.length > 0;
  return undefined;
}

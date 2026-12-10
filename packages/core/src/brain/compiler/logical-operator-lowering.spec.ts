/**
 * `and` and `or` convert each operand that is not a boolean to a boolean on
 * its own, by the implicit conversion type inference chose for it, before they
 * decide, and evaluate to the converted operand that decides them, so their
 * value is the boolean their type says: two numbers, two strings, or a number
 * and a string each read as true or false. The right operand, and with it its
 * conversion, is not evaluated when the left decides. An operand that is
 * nothing is not converted and stays nothing: the conversion runs behind the
 * nothing test (`emitGuardedConversion` of `rule-compiler.ts`), and nothing is
 * falsy. An `and` or `or` with an operand of a type that has no conversion to a
 * boolean (a struct with none registered, the `any` type, the nil literal) is
 * a type problem and lowers as every operator with no overload does: both
 * operands evaluate into the operator's argument buffer, the buffer is
 * dropped, and the expression evaluates to nothing.
 *
 * Each rule under test is a WHEN side; the value it evaluated to and whether
 * its rule fired are read off the VM's WHEN gate events. The `log*` operands
 * are inline sensors that append their name to a shared log when they
 * evaluate. `LogicThing` is a struct type with no conversion to a boolean;
 * `LogicLamp` one whose conversion to a boolean counts its calls and returns
 * `true`. These tests run compiled brains on the VM.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coreModule, createHostSensor, createWendooEnvironment, List, type WendooModule } from "@wendoo/core";
import { CoreControlFlowId, type IBrainTileDef, mkControlFlowTileId } from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef, BrainTileOperatorDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  bag,
  CoreFuncId,
  CoreOpId,
  CoreTypeIds,
  type ErrorValue,
  FALSE_VALUE,
  type Instr,
  mkCallDef,
  mkClosedStructValue,
  mkNumberValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  Op,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  TRUE_VALUE,
  type TypeId,
  type Value,
} from "@wendoo/core/runtime";

/** The struct type `LogicThing`, with no conversion to a boolean. */
const kThingTypeId = mkTypeId(NativeType.Struct, "LogicThing");
/** The struct type `LogicLamp`, with a counting conversion to a boolean. */
const kLampTypeId = mkTypeId(NativeType.Struct, "LogicLamp");

/** What a test authors against: a one-page brain whose first rule is empty, its tiles, and the shared log. */
interface Authoring {
  readonly environment: ReturnType<typeof createWendooEnvironment>;
  readonly brainDef: BrainDef;
  readonly page: BrainPageDef;
  /** Names of the `log*` sensors, in the order they evaluated. */
  readonly log: string[];
  /** Inline sensor declared to read a number that reads nil. */
  readonly noNumber: IBrainTileDef;
  /** Inline sensor reading not-a-number. */
  readonly notANumber: IBrainTileDef;
  /** Inline sensor reading the number 0; logs `zero`. */
  readonly logZero: IBrainTileDef;
  /** Inline sensor reading the number 7; logs `seven`. */
  readonly logSeven: IBrainTileDef;
  /** Inline sensor reading `true`; logs `yes`. */
  readonly logYes: IBrainTileDef;
  /** Inline sensor reading a `LogicThing`, a struct with no conversion to a boolean; logs `thing`. */
  readonly logThing: IBrainTileDef;
  /** Inline sensor reading a `LogicLamp`, a struct whose conversion to a boolean counts its calls; logs `lamp`. */
  readonly logLamp: IBrainTileDef;
  /** Inline sensor of the `any` type reading `true`. */
  readonly anyYes: IBrainTileDef;
  /** Number of calls of the conversion of a `LogicLamp` to a boolean. */
  lampConversions(): number;
  /** Operator tile of `opId`. */
  op(opId: string): IBrainTileDef;
  /** Literal tile carrying `value` of `typeId`, registered in the brain's catalog. */
  literal(typeId: TypeId, value: unknown): IBrainTileDef;
  /** The nil literal tile. */
  readonly nil: IBrainTileDef;
}

/** An environment carrying the fixture's inline sensors, and a one-page brain in it whose first rule is empty. */
function newBrain(): Authoring {
  const log: string[] = [];
  let nextId = 0;
  const reader = (key: string, outputType: TypeId, value: Value, logName?: string) => {
    const offset = nextId++;
    return createHostSensor({
      key,
      actionId: TARGET_ACTION_ID_BASE + offset,
      fnId: TARGET_FUNC_ID_BASE + offset,
      callDef: mkCallDef(bag()),
      outputType,
      inline: true,
      fn: {
        exec: (): Value => {
          if (logName !== undefined) log.push(logName);
          return value;
        },
      },
    });
  };
  const sensors = {
    logThing: reader("logic.thing", kThingTypeId, mkClosedStructValue(kThingTypeId, List.empty()), "thing"),
    logLamp: reader("logic.lamp", kLampTypeId, mkClosedStructValue(kLampTypeId, List.empty()), "lamp"),
    anyYes: reader("logic.any-yes", CoreTypeIds.Any, TRUE_VALUE),
    noNumber: reader("logic.no-number", CoreTypeIds.Number, NIL_VALUE),
    notANumber: reader("logic.not-a-number", CoreTypeIds.Number, mkNumberValue(Number.NaN)),
    logZero: reader("logic.zero", CoreTypeIds.Number, mkNumberValue(0), "zero"),
    logSeven: reader("logic.seven", CoreTypeIds.Number, mkNumberValue(7), "seven"),
    logYes: reader("logic.yes", CoreTypeIds.Boolean, TRUE_VALUE, "yes"),
  };
  let lampConversions = 0;
  const module: WendooModule = {
    id: "logical-operator-lowering-spec-host",
    install(api): void {
      for (const [typeId, name, atomId] of [
        [kThingTypeId, "LogicThing", 1301],
        [kLampTypeId, "LogicLamp", 1302],
      ] as const) {
        api.defineType({ coreType: NativeType.Struct, typeId, name, atomId, fields: List.empty() });
      }
      api.registerConversion({
        id: TARGET_FUNC_ID_BASE + nextId++,
        fromType: kLampTypeId,
        toType: CoreTypeIds.Boolean,
        cost: 1,
        fn: {
          exec: (): Value => {
            lampConversions++;
            return TRUE_VALUE;
          },
        },
      });
      for (const sensor of Object.values(sensors)) api.registerHostSensor(sensor);
    },
  };
  const environment = createWendooEnvironment({ modules: [coreModule(), module] });
  const services = environment.brainServices;
  const brainDef = BrainDef.emptyBrainDef(services, "Logical Operator Brain");
  return {
    environment,
    brainDef,
    page: brainDef.pages().get(0) as BrainPageDef,
    log,
    noNumber: sensors.noNumber.tile,
    notANumber: sensors.notANumber.tile,
    logZero: sensors.logZero.tile,
    logSeven: sensors.logSeven.tile,
    logYes: sensors.logYes.tile,
    logThing: sensors.logThing.tile,
    logLamp: sensors.logLamp.tile,
    anyYes: sensors.anyYes.tile,
    lampConversions: () => lampConversions,
    op: (opId) => new BrainTileOperatorDef(opId, {}, services),
    literal: (typeId, value) => {
      const tile = new BrainTileLiteralDef(typeId, value, {}, services);
      brainDef.catalog().registerTileDef(tile);
      return tile;
    },
    nil: new BrainTileLiteralDef(CoreTypeIds.Nil, undefined, {}, services),
  };
}

/** A brain-scoped variable tile of `typeId`, registered in `brainDef`'s catalog. */
function variable(brainDef: BrainDef, name: string, typeId: TypeId): IBrainTileDef {
  const tile = new BrainTileVariableDef(`variable:logic.${name}`, name, typeId, `logic.${name}`);
  brainDef.catalog().registerTileDef(tile);
  return tile;
}

/** Appends `tiles` to a rule side, in order. */
function append(side: ReturnType<BrainRuleDef["do"]>, ...tiles: IBrainTileDef[]): void {
  for (const tile of tiles) {
    __test__appendTile(side, tile);
  }
}

/** What one WHEN gate saw. */
interface Gate {
  /** Value the WHEN side evaluated to. */
  readonly result: Value;
  /** Whether the rule fired. */
  readonly fired: boolean;
}

/**
 * Appends one rule per entry of `whens` to `authoring`'s page, after the rules
 * it holds, each with that WHEN side and a DO side assigning a scratch
 * variable, then links the brain and runs one think of it. Returns the WHEN
 * gates in rule order. Asserts the brain built with no error and ran without
 * a VM fault.
 */
function runWhens(authoring: Authoring, whens: readonly IBrainTileDef[][]): Gate[] {
  const { environment, brainDef, page } = authoring;
  const scratch = variable(brainDef, "scratch", CoreTypeIds.Number);
  for (const [index, when] of whens.entries()) {
    const rule = page.appendNewRule()!;
    append(rule.when(), ...when);
    append(rule.do(), scratch, authoring.op(CoreOpId.Assign), authoring.literal(CoreTypeIds.Number, index + 1));
  }

  const build = environment.linkBrain(brainDef);
  const errors = build.diagnostics
    .toArray()
    .filter((d) => d.severity === "error")
    .map((d) => d.code);
  assert.deepEqual(errors, [], "the brain must build");

  const faults: ErrorValue[] = [];
  const gates: Gate[] = [];
  const brain = environment.createBrain(brainDef, {
    vmEvents: {
      onFiberFault: ({ err }) => {
        faults.push(err);
      },
      onRuleWhenGate: ({ result, fired }) => {
        gates.push({ result, fired });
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
  assert.equal(gates.length, whens.length, "every rule reached its WHEN gate once");
  return gates;
}

/** Asserts every gate evaluated to `expected`, and fired when `fired` is true and skipped otherwise. */
function assertGates(gates: readonly Gate[], expected: Value, fired: boolean): void {
  for (const [index, gate] of gates.entries()) {
    assert.deepEqual(gate.result, expected, `rule ${index + 1} evaluated to ${JSON.stringify(gate.result)}`);
    assert.equal(gate.fired, fired, `rule ${index + 1} fired`);
  }
}

/** The instructions of the WHEN section of the compiled function of the page's second rule, `WHEN_START` to `WHEN_END`. */
function whenSection(authoring: Authoring, when: IBrainTileDef[]): Instr[] {
  const rule = authoring.page.appendNewRule()!;
  append(rule.when(), ...when);
  const program = authoring.environment.linkBrain(authoring.brainDef).program;
  assert.ok(program, "the brain must link");
  const functions = program.program.functions;
  for (let i = 0; i < functions.size(); i++) {
    const code = functions.get(i)!.code.toArray();
    const start = code.findIndex((ins) => ins.op === Op.WHEN_START);
    if (start < 0) continue;
    const end = code.findIndex((ins) => ins.op === Op.WHEN_END);
    return code.slice(start, end + 1);
  }
  assert.fail("no compiled function has a WHEN section");
}

describe("an operand that is not a boolean converts before `and` or `or` decides", () => {
  test("each `and` and `or` over a number or a string evaluates to a boolean", () => {
    const authoring = newBrain();
    const num = (value: number) => authoring.literal(CoreTypeIds.Number, value);
    const text = (value: string) => authoring.literal(CoreTypeIds.String, value);
    const bool = (value: boolean) => authoring.literal(CoreTypeIds.Boolean, value);
    const and = () => authoring.op(CoreOpId.And);
    const or = () => authoring.op(CoreOpId.Or);

    const gates = runWhens(authoring, [
      [num(7), or(), bool(true)],
      [bool(true), and(), num(7)],
      [text("5"), or(), bool(true)],
      [bool(true), and(), text("5")],
      [num(0), or(), bool(false)],
      [num(0), and(), bool(true)],
      [bool(false), or(), num(7)],
      [text(""), or(), bool(false)],
    ]);

    // 7 and "5" convert to `true`; 0 and "" to `false`, which decides `0 and true` with no right operand.
    assert.deepEqual(gates, [
      { result: TRUE_VALUE, fired: true },
      { result: TRUE_VALUE, fired: true },
      { result: TRUE_VALUE, fired: true },
      { result: TRUE_VALUE, fired: true },
      { result: FALSE_VALUE, fired: false },
      { result: FALSE_VALUE, fired: false },
      { result: TRUE_VALUE, fired: true },
      { result: FALSE_VALUE, fired: false },
    ]);
  });

  test("two operands that are not booleans each convert, not-a-number to false", () => {
    const authoring = newBrain();
    const num = (value: number) => authoring.literal(CoreTypeIds.Number, value);
    const text = (value: string) => authoring.literal(CoreTypeIds.String, value);
    const and = () => authoring.op(CoreOpId.And);
    const or = () => authoring.op(CoreOpId.Or);

    const gates = runWhens(authoring, [
      [num(7), and(), num(0)],
      [num(7), and(), num(3)],
      [num(0), or(), num(0)],
      [text(""), or(), text("x")],
      [num(7), or(), text("x")],
      [authoring.notANumber, or(), num(7)],
    ]);

    assert.deepEqual(gates, [
      { result: FALSE_VALUE, fired: false },
      { result: TRUE_VALUE, fired: true },
      { result: FALSE_VALUE, fired: false },
      { result: TRUE_VALUE, fired: true },
      { result: TRUE_VALUE, fired: true },
      { result: TRUE_VALUE, fired: true },
    ]);
  });

  test("( 7 and 3 ) equal to true is true", () => {
    // The boolean `equal to` receives the boolean `7 and 3` evaluates to, each number converted.
    const authoring = newBrain();
    const tiles = authoring.environment.brainServices.edit.tiles;
    const open = tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const close = tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;

    const gates = runWhens(authoring, [
      [
        open,
        authoring.literal(CoreTypeIds.Number, 7),
        authoring.op(CoreOpId.And),
        authoring.literal(CoreTypeIds.Number, 3),
        close,
        authoring.op(CoreOpId.EqualTo),
        authoring.literal(CoreTypeIds.Boolean, true),
      ],
    ]);

    assertGates(gates, TRUE_VALUE, true);
  });

  test("( true and 7 ) equal to true is true", () => {
    // The boolean `equal to` receives the boolean `true and 7` evaluates to.
    const authoring = newBrain();
    const tiles = authoring.environment.brainServices.edit.tiles;
    const open = tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const close = tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;

    const gates = runWhens(authoring, [
      [
        open,
        authoring.literal(CoreTypeIds.Boolean, true),
        authoring.op(CoreOpId.And),
        authoring.literal(CoreTypeIds.Number, 7),
        close,
        authoring.op(CoreOpId.EqualTo),
        authoring.literal(CoreTypeIds.Boolean, true),
      ],
    ]);

    assertGates(gates, TRUE_VALUE, true);
  });

  test("a boolean variable assigned `true and 7` holds true", () => {
    const authoring = newBrain();
    const { brainDef, page } = authoring;
    const flag = variable(brainDef, "flag", CoreTypeIds.Boolean);
    append(
      (page.children().get(0) as BrainRuleDef).do(),
      flag,
      authoring.op(CoreOpId.Assign),
      authoring.literal(CoreTypeIds.Boolean, true),
      authoring.op(CoreOpId.And),
      authoring.literal(CoreTypeIds.Number, 7)
    );

    const gates = runWhens(authoring, [[flag]]);

    assertGates(gates, TRUE_VALUE, true);
  });
});

describe("an operand that is nothing is not converted and stays nothing", () => {
  test("true and $n is nothing, $n or true is true, and false or $n is nothing, when $n is nothing", () => {
    const authoring = newBrain();
    const { noNumber } = authoring;
    const bool = (value: boolean) => authoring.literal(CoreTypeIds.Boolean, value);

    const gates = runWhens(authoring, [
      [bool(true), authoring.op(CoreOpId.And), noNumber],
      [noNumber, authoring.op(CoreOpId.Or), bool(true)],
      [bool(false), authoring.op(CoreOpId.Or), noNumber],
    ]);

    assert.deepEqual(gates, [
      { result: NIL_VALUE, fired: false },
      { result: TRUE_VALUE, fired: true },
      { result: NIL_VALUE, fired: false },
    ]);
  });
});

describe("the right operand is not evaluated when the left decides", () => {
  test("a converted left operand decides as a boolean one does", () => {
    const authoring = newBrain();
    const { logZero, logSeven, logYes } = authoring;
    const and = () => authoring.op(CoreOpId.And);
    const or = () => authoring.op(CoreOpId.Or);

    const gates = runWhens(authoring, [
      [authoring.literal(CoreTypeIds.Number, 7), or(), logYes],
      [authoring.literal(CoreTypeIds.Number, 0), and(), logYes],
      [logYes, or(), logSeven],
      [logZero, or(), logYes],
      [logSeven, and(), logYes],
    ]);

    // `7 or` and `0 and` decide with no right operand; `log yes or` decides after its own read; `log zero or`
    // and `log seven and` read their right operand.
    assert.deepEqual(authoring.log, ["yes", "zero", "yes", "seven", "yes"]);
    assert.deepEqual(
      gates.map((gate) => gate.result),
      [TRUE_VALUE, FALSE_VALUE, TRUE_VALUE, TRUE_VALUE, TRUE_VALUE]
    );
  });

  test("with both operands converted, a left operand that decides skips the right operand and its conversion", () => {
    const authoring = newBrain();
    const { logZero, logSeven, logLamp } = authoring;
    const and = () => authoring.op(CoreOpId.And);
    const or = () => authoring.op(CoreOpId.Or);

    const decided = runWhens(authoring, [
      [logZero, and(), logLamp],
      [logSeven, or(), logLamp],
      [logZero, and(), logSeven],
      [logSeven, or(), logZero],
    ]);

    // Each left number converts and decides: no right operand is read and no lamp converts.
    assert.deepEqual(authoring.log, ["zero", "seven", "zero", "seven"]);
    assert.equal(authoring.lampConversions(), 0, "no right operand converts");
    assert.deepEqual(
      decided.map((gate) => gate.result),
      [FALSE_VALUE, TRUE_VALUE, FALSE_VALUE, TRUE_VALUE]
    );

    const read = newBrain();
    const gates = runWhens(read, [
      [read.logSeven, read.op(CoreOpId.And), read.logLamp],
      [read.logZero, read.op(CoreOpId.Or), read.logLamp],
      [read.logSeven, read.op(CoreOpId.And), read.logZero],
    ]);

    // Each left number converts and does not decide: the right operand is read and converted.
    assert.deepEqual(read.log, ["seven", "lamp", "zero", "lamp", "seven", "zero"]);
    assert.equal(read.lampConversions(), 2, "each lamp on the right converts once");
    assert.deepEqual(
      gates.map((gate) => gate.result),
      [TRUE_VALUE, TRUE_VALUE, FALSE_VALUE]
    );
  });
});

describe("`and` and `or` with an overload lower to a branch over the duplicated left operand", () => {
  test("`true and false` and `true or false` each lower to a branch over the duplicated left operand", () => {
    for (const [opId, branch] of [
      [CoreOpId.And, Op.JMP_IF_FALSE],
      [CoreOpId.Or, Op.JMP_IF_TRUE],
    ] as const) {
      const authoring = newBrain();
      const section = whenSection(authoring, [
        authoring.literal(CoreTypeIds.Boolean, true),
        authoring.op(opId),
        authoring.literal(CoreTypeIds.Boolean, false),
      ]);
      assert.deepEqual(
        section.map((ins) => (ins.op === branch ? [ins.op, ins.a] : [ins.op])),
        [[Op.WHEN_START], [Op.PUSH_CONST_VAL], [Op.DUP], [branch, 3], [Op.POP], [Op.PUSH_CONST_VAL], [Op.WHEN_END]],
        opId
      );
    }
  });

  test("a number literal operand converts by its host conversion before the branch", () => {
    const authoring = newBrain();
    const section = whenSection(authoring, [
      authoring.literal(CoreTypeIds.Number, 7),
      authoring.op(CoreOpId.Or),
      authoring.literal(CoreTypeIds.Boolean, true),
    ]);
    assert.deepEqual(
      section.map((ins) => ins.op),
      [Op.WHEN_START, Op.PUSH_CONST_NUM, Op.HOST_CALL, Op.DUP, Op.JMP_IF_TRUE, Op.POP, Op.PUSH_CONST_VAL, Op.WHEN_END]
    );
    assert.equal(section[2].a, CoreFuncId.ConvNumberToBoolean);
  });
});

describe("an `and` or `or` over an operand with no conversion to a boolean evaluates to nothing", () => {
  test("$thing and true, [any] or true, and nil or true are nothing and do not fire", () => {
    const authoring = newBrain();
    const yes = () => authoring.literal(CoreTypeIds.Boolean, true);
    const thing = variable(authoring.brainDef, "thing", kThingTypeId);

    const gates = runWhens(authoring, [
      [thing, authoring.op(CoreOpId.And), yes()],
      [authoring.anyYes, authoring.op(CoreOpId.Or), yes()],
      [authoring.nil, authoring.op(CoreOpId.Or), yes()],
    ]);

    assertGates(gates, NIL_VALUE, false);
  });

  test("both operands evaluate and no branch skips the right one", () => {
    // A `LogicThing` has no conversion to a boolean, so no overload applies: each operand evaluates into the
    // operator's argument buffer, as for every operator with no overload, and no branch skips the right one,
    // although the number on the left of the second rule reads as true, which decides an `or` that resolves.
    const authoring = newBrain();
    const { logThing, logSeven } = authoring;

    const gates = runWhens(authoring, [
      [logThing, authoring.op(CoreOpId.And), logSeven],
      [logSeven, authoring.op(CoreOpId.Or), logThing],
    ]);

    assert.deepEqual(authoring.log, ["thing", "seven", "seven", "thing"]);
    assertGates(gates, NIL_VALUE, false);
  });
});

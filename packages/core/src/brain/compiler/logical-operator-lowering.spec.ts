/**
 * `and` and `or` convert each operand that is not a boolean to a boolean, by
 * the implicit conversion type inference chose for it, before they decide,
 * and evaluate to the converted operand that decides them, so their value is
 * the boolean their type says. The right operand is not evaluated when the
 * left decides. An operand that is nothing is not converted and stays
 * nothing: the conversion runs behind the nothing test
 * (`emitGuardedConversion` of `rule-compiler.ts`), and nothing is falsy. An
 * `and` or `or` that no overload takes is a type problem and lowers as every
 * operator with no overload does: both operands evaluate into the operator's
 * argument buffer, the buffer is dropped, and the expression evaluates to
 * nothing.
 *
 * Each rule under test is a WHEN side; the value it evaluated to and whether
 * its rule fired are read off the VM's WHEN gate events. The `log*` operands
 * are inline sensors that append their name to a shared log when they
 * evaluate. These tests run compiled brains on the VM.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coreModule, createHostSensor, createWendooEnvironment, type WendooModule } from "@wendoo/core";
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
  mkNumberValue,
  NIL_VALUE,
  Op,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  TRUE_VALUE,
  type TypeId,
  type Value,
} from "@wendoo/core/runtime";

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
    noNumber: reader("logic.no-number", CoreTypeIds.Number, NIL_VALUE),
    notANumber: reader("logic.not-a-number", CoreTypeIds.Number, mkNumberValue(Number.NaN)),
    logZero: reader("logic.zero", CoreTypeIds.Number, mkNumberValue(0), "zero"),
    logSeven: reader("logic.seven", CoreTypeIds.Number, mkNumberValue(7), "seven"),
    logYes: reader("logic.yes", CoreTypeIds.Boolean, TRUE_VALUE, "yes"),
  };
  const module: WendooModule = {
    id: "logical-operator-lowering-spec-host",
    install(api): void {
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

describe("an `and` or `or` no overload takes evaluates to nothing", () => {
  test("7 and 0, nil or true, and $n or 7 with $n not-a-number are nothing and do not fire", () => {
    const authoring = newBrain();
    const num = (value: number) => authoring.literal(CoreTypeIds.Number, value);

    const gates = runWhens(authoring, [
      [num(7), authoring.op(CoreOpId.And), num(0)],
      [authoring.nil, authoring.op(CoreOpId.Or), authoring.literal(CoreTypeIds.Boolean, true)],
      [authoring.notANumber, authoring.op(CoreOpId.Or), num(7)],
    ]);

    assertGates(gates, NIL_VALUE, false);
  });

  test("both operands evaluate and no branch skips the right one", () => {
    // Two numbers have no `and` or `or` overload: each operand evaluates into the operator's argument buffer, as
    // for every operator with no overload, and no branch skips the right one.
    const authoring = newBrain();
    const { logZero, logSeven } = authoring;

    const gates = runWhens(authoring, [
      [logZero, authoring.op(CoreOpId.And), logSeven],
      [logSeven, authoring.op(CoreOpId.Or), logZero],
    ]);

    assert.deepEqual(authoring.log, ["zero", "seven", "seven", "zero"]);
    assertGates(gates, NIL_VALUE, false);
  });
});

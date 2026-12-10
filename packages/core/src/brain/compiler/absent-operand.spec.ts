/**
 * Operators given an operand that evaluates to nothing at run time -- an
 * inline sensor reading nil, or a variable a rule assigned such a reading --
 * and the truthiness of not-a-number. Each rule under test is a WHEN side;
 * the value it evaluated to and whether its rule fired are read off the VM's
 * WHEN gate events. These tests run compiled brains on the VM.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  coreModule,
  createHostSensor,
  createWendooEnvironment,
  List,
  type WendooEnvironment,
  type WendooModule,
} from "@wendoo/core";
import type { IBrainTileDef } from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef, BrainTileOperatorDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  bag,
  CoreOpId,
  CoreTypeIds,
  type ErrorValue,
  FALSE_VALUE,
  mkCallDef,
  mkNumberValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  type NumberValue,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  TRUE_VALUE,
  type TypeId,
  type Value,
} from "@wendoo/core/runtime";

const kModeTypeId = mkTypeId(NativeType.Enum, "AbsentOperandMode");
const kModeSeek = "seek";

/** Inline sensors the fixture module contributes to a test environment. */
interface Fixture {
  readonly module: WendooModule;
  /** Reads nil, declared to read a number. */
  readonly noNumber: IBrainTileDef;
  /** Reads nil, declared to read a boolean. */
  readonly noFlag: IBrainTileDef;
  /** Reads nil, declared to read a string. */
  readonly noText: IBrainTileDef;
  /** Reads nil, declared to read a `Mode`. */
  readonly noMode: IBrainTileDef;
  /** Reads not-a-number. */
  readonly notANumber: IBrainTileDef;
  /** Literal tile of the `Mode` symbol `seek`. */
  readonly seek: IBrainTileDef;
}

/** A host module carrying the `Mode` enum type and the inline sensors these tests read. */
function createFixture(): Fixture {
  let nextId = 0;
  const reader = (key: string, outputType: TypeId, value: Value) => {
    const offset = nextId++;
    return createHostSensor({
      key,
      actionId: TARGET_ACTION_ID_BASE + offset,
      fnId: TARGET_FUNC_ID_BASE + offset,
      callDef: mkCallDef(bag()),
      outputType,
      inline: true,
      fn: { exec: (): Value => value },
    });
  };
  const noNumber = reader("absent.no-number", CoreTypeIds.Number, NIL_VALUE);
  const noFlag = reader("absent.no-flag", CoreTypeIds.Boolean, NIL_VALUE);
  const noText = reader("absent.no-text", CoreTypeIds.String, NIL_VALUE);
  const noMode = reader("absent.no-mode", kModeTypeId, NIL_VALUE);
  const notANumber = reader("absent.not-a-number", CoreTypeIds.Number, mkNumberValue(Number.NaN));
  let seek: IBrainTileDef | undefined;

  const module: WendooModule = {
    id: "absent-operand-spec-host",
    install(api): void {
      api.defineType({
        coreType: NativeType.Enum,
        typeId: kModeTypeId,
        name: "AbsentOperandMode",
        atomId: 1024,
        symbols: List.from(["idle", kModeSeek].map((key) => ({ key, label: key, value: key }))),
        defaultKey: "idle",
      });
      seek = new BrainTileLiteralDef(
        kModeTypeId,
        { t: NativeType.Enum, typeId: kModeTypeId, v: kModeSeek } as Value,
        { valueLabel: kModeSeek, persist: false },
        api.brainServices
      );
      api.registerTile(seek);
      for (const sensor of [noNumber, noFlag, noText, noMode, notANumber]) {
        api.registerHostSensor(sensor);
      }
    },
  };

  return {
    module,
    noNumber: noNumber.tile,
    noFlag: noFlag.tile,
    noText: noText.tile,
    noMode: noMode.tile,
    notANumber: notANumber.tile,
    get seek(): IBrainTileDef {
      assert.ok(seek, "the fixture module is installed");
      return seek;
    },
  };
}

/** What a test authors against: the environment, a one-page brain whose first rule is empty, and the fixture's tiles. */
interface Authoring {
  readonly environment: WendooEnvironment;
  readonly brainDef: BrainDef;
  readonly page: BrainPageDef;
  readonly fixture: Fixture;
  /** Operator tile of `opId`. */
  op(opId: string): IBrainTileDef;
  /** Literal tile carrying `value` of `typeId`, registered in the brain's catalog. */
  literal(typeId: TypeId, value: unknown): IBrainTileDef;
  /** The nil literal tile. */
  readonly nil: IBrainTileDef;
}

/** An environment carrying a fresh fixture, and a one-page brain in it whose first rule is empty. */
function newBrain(): Authoring {
  const fixture = createFixture();
  const environment = createWendooEnvironment({ modules: [coreModule(), fixture.module] });
  const services = environment.brainServices;
  const brainDef = BrainDef.emptyBrainDef(services, "Absent Operand Brain");
  const page = brainDef.pages().get(0) as BrainPageDef;
  return {
    environment,
    brainDef,
    page,
    fixture,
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
  const tile = new BrainTileVariableDef(`variable:absent.${name}`, name, typeId, `absent.${name}`);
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
 * gates in rule order. Asserts the brain built cleanly and ran without a VM
 * fault.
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

describe("arithmetic on an operand that is nothing at run time is nothing", () => {
  test("every binary arithmetic and bitwise operator, the nothing on either side", () => {
    const authoring = newBrain();
    const { fixture } = authoring;
    const one = () => authoring.literal(CoreTypeIds.Number, 1);
    const ops = [
      CoreOpId.Add,
      CoreOpId.Subtract,
      CoreOpId.Multiply,
      CoreOpId.Divide,
      CoreOpId.Modulo,
      CoreOpId.Power,
      CoreOpId.BitwiseAnd,
      CoreOpId.BitwiseOr,
      CoreOpId.BitwiseXor,
      CoreOpId.LeftShift,
      CoreOpId.RightShift,
    ];
    const whens = ops.flatMap((opId) => [
      [fixture.noNumber, authoring.op(opId), one()],
      [one(), authoring.op(opId), fixture.noNumber],
    ]);

    assertGates(runWhens(authoring, whens), NIL_VALUE, false);
  });

  test("negate and bitwise not", () => {
    const authoring = newBrain();
    const { fixture } = authoring;

    const gates = runWhens(authoring, [
      [authoring.op(CoreOpId.Negate), fixture.noNumber],
      [authoring.op(CoreOpId.BitwiseNot), fixture.noNumber],
    ]);

    assertGates(gates, NIL_VALUE, false);
  });

  test("arithmetic on a not-a-number operand, and a result that is not-a-number", () => {
    const authoring = newBrain();
    const { fixture } = authoring;

    const gates = runWhens(authoring, [
      [fixture.notANumber, authoring.op(CoreOpId.Add), authoring.literal(CoreTypeIds.Number, 1)],
      [
        authoring.literal(CoreTypeIds.Number, -1),
        authoring.op(CoreOpId.Power),
        authoring.literal(CoreTypeIds.Number, 0.5),
      ],
    ]);

    assertGates(gates, NIL_VALUE, false);
  });
});

describe("a number comparison with an operand that is nothing or not-a-number at run time is false", () => {
  const comparisons = [
    CoreOpId.LessThan,
    CoreOpId.LessThanOrEqualTo,
    CoreOpId.GreaterThan,
    CoreOpId.GreaterThanOrEqualTo,
    CoreOpId.EqualTo,
    CoreOpId.NotEqualTo,
  ];

  test("an operand that is nothing, on either side, != included", () => {
    const authoring = newBrain();
    const { fixture } = authoring;
    const five = () => authoring.literal(CoreTypeIds.Number, 5);
    const whens = comparisons.flatMap((opId) => [
      [fixture.noNumber, authoring.op(opId), five()],
      [five(), authoring.op(opId), fixture.noNumber],
    ]);

    assertGates(runWhens(authoring, whens), FALSE_VALUE, false);
  });

  test("an operand that is not-a-number, on either side, != included", () => {
    const authoring = newBrain();
    const { fixture } = authoring;
    const five = () => authoring.literal(CoreTypeIds.Number, 5);
    const whens = comparisons.flatMap((opId) => [
      [fixture.notANumber, authoring.op(opId), five()],
      [five(), authoring.op(opId), fixture.notANumber],
    ]);

    assertGates(runWhens(authoring, whens), FALSE_VALUE, false);
  });
});

describe("string operators on an operand that is nothing at run time", () => {
  test("+ is nothing, on either side", () => {
    const authoring = newBrain();
    const { fixture } = authoring;
    const text = () => authoring.literal(CoreTypeIds.String, "a");

    const gates = runWhens(authoring, [
      [fixture.noText, authoring.op(CoreOpId.Add), text()],
      [text(), authoring.op(CoreOpId.Add), fixture.noText],
    ]);

    assertGates(gates, NIL_VALUE, false);
  });

  test("== and != are false, on either side", () => {
    const authoring = newBrain();
    const { fixture } = authoring;
    const text = () => authoring.literal(CoreTypeIds.String, "a");
    const whens = [CoreOpId.EqualTo, CoreOpId.NotEqualTo].flatMap((opId) => [
      [fixture.noText, authoring.op(opId), text()],
      [text(), authoring.op(opId), fixture.noText],
    ]);

    assertGates(runWhens(authoring, whens), FALSE_VALUE, false);
  });
});

describe("a comparison with nil tests presence of a value that is nothing at run time", () => {
  test("== nil is true and != nil is false for a number, a boolean, and a string that are nothing, in either order", () => {
    const authoring = newBrain();
    const { fixture, nil } = authoring;
    const absent = [fixture.noNumber, fixture.noFlag, fixture.noText];

    const equal = runWhens(
      authoring,
      absent.flatMap((sensor) => [
        [sensor, authoring.op(CoreOpId.EqualTo), nil],
        [nil, authoring.op(CoreOpId.EqualTo), sensor],
      ])
    );
    assertGates(equal, TRUE_VALUE, true);

    const notEqualAuthoring = newBrain();
    const notEqual = runWhens(
      notEqualAuthoring,
      [notEqualAuthoring.fixture.noNumber, notEqualAuthoring.fixture.noFlag, notEqualAuthoring.fixture.noText].flatMap(
        (sensor) => [
          [sensor, notEqualAuthoring.op(CoreOpId.NotEqualTo), notEqualAuthoring.nil],
          [notEqualAuthoring.nil, notEqualAuthoring.op(CoreOpId.NotEqualTo), sensor],
        ]
      )
    );
    assertGates(notEqual, FALSE_VALUE, false);
  });

  test("a not-a-number reading is present", () => {
    const authoring = newBrain();
    const { fixture, nil } = authoring;

    const gates = runWhens(authoring, [
      [fixture.notANumber, authoring.op(CoreOpId.NotEqualTo), nil],
      [fixture.notANumber, authoring.op(CoreOpId.EqualTo), nil],
    ]);

    assert.deepEqual(gates, [
      { result: TRUE_VALUE, fired: true },
      { result: FALSE_VALUE, fired: false },
    ]);
  });
});

describe("an enum comparison with an operand that is nothing at run time is false", () => {
  test("== and !=, on either side", () => {
    const authoring = newBrain();
    const { fixture } = authoring;
    const whens = [CoreOpId.EqualTo, CoreOpId.NotEqualTo].flatMap((opId) => [
      [fixture.noMode, authoring.op(opId), fixture.seek],
      [fixture.seek, authoring.op(opId), fixture.noMode],
    ]);

    assertGates(runWhens(authoring, whens), FALSE_VALUE, false);
  });
});

describe("boolean not, ==, and != on an operand that is nothing at run time", () => {
  /** Authoring whose first rule assigns `b` and `c`, two boolean variables, the reading of `noFlag`. */
  function withAbsentBooleans(): { authoring: Authoring; b: IBrainTileDef; c: IBrainTileDef } {
    const authoring = newBrain();
    const { brainDef, page, fixture } = authoring;
    const b = variable(brainDef, "b", CoreTypeIds.Boolean);
    const c = variable(brainDef, "c", CoreTypeIds.Boolean);
    const assign = page.children().get(0) as BrainRuleDef;
    append(assign.do(), b, authoring.op(CoreOpId.Assign), fixture.noFlag);
    append(page.appendNewRule()!.do(), c, authoring.op(CoreOpId.Assign), fixture.noFlag);
    return { authoring, b, c };
  }

  test("not $b is true", () => {
    const { authoring, b } = withAbsentBooleans();

    const gates = runWhens(authoring, [[authoring.op(CoreOpId.Not), b]]);

    assertGates(gates, TRUE_VALUE, true);
  });

  test("$b == false, $b == true, $b != true, and $b != false are false, in either order", () => {
    const { authoring, b } = withAbsentBooleans();
    const whens = [CoreOpId.EqualTo, CoreOpId.NotEqualTo].flatMap((opId) =>
      [true, false].flatMap((value) => [
        [b, authoring.op(opId), authoring.literal(CoreTypeIds.Boolean, value)],
        [authoring.literal(CoreTypeIds.Boolean, value), authoring.op(opId), b],
      ])
    );

    assertGates(runWhens(authoring, whens), FALSE_VALUE, false);
  });

  test("$b == $c and $b != $c are false when both are nothing", () => {
    const { authoring, b, c } = withAbsentBooleans();

    const gates = runWhens(authoring, [
      [b, authoring.op(CoreOpId.EqualTo), c],
      [b, authoring.op(CoreOpId.NotEqualTo), c],
    ]);

    assertGates(gates, FALSE_VALUE, false);
  });

  test("$b == nil is true: presence is asked against the nil literal", () => {
    const { authoring, b } = withAbsentBooleans();

    const gates = runWhens(authoring, [[b, authoring.op(CoreOpId.EqualTo), authoring.nil]]);

    assertGates(gates, TRUE_VALUE, true);
  });
});

describe("and and or with an operand that is nothing at run time", () => {
  test("$a and $b is nothing when $a is nothing, and is $b's nothing when $a is truthy", () => {
    const authoring = newBrain();
    const { fixture } = authoring;
    const yes = () => authoring.literal(CoreTypeIds.Boolean, true);

    const gates = runWhens(authoring, [
      [fixture.noFlag, authoring.op(CoreOpId.And), yes()],
      [yes(), authoring.op(CoreOpId.And), fixture.noFlag],
    ]);

    assertGates(gates, NIL_VALUE, false);
  });

  test("$a or $b is $b when $a is nothing, and nothing when $a is falsy and $b is nothing", () => {
    const authoring = newBrain();
    const { fixture } = authoring;

    const gates = runWhens(authoring, [
      [fixture.noFlag, authoring.op(CoreOpId.Or), authoring.literal(CoreTypeIds.Boolean, true)],
      [authoring.literal(CoreTypeIds.Boolean, false), authoring.op(CoreOpId.Or), fixture.noFlag],
    ]);

    assert.deepEqual(gates, [
      { result: TRUE_VALUE, fired: true },
      { result: NIL_VALUE, fired: false },
    ]);
  });
});

describe("not-a-number is falsy", () => {
  test("a WHEN side whose value is not-a-number does not fire", () => {
    const authoring = newBrain();

    const [gate] = runWhens(authoring, [[authoring.fixture.notANumber]]);

    assert.equal(gate.result.t, NativeType.Number);
    assert.ok(Number.isNaN((gate.result as NumberValue).v), "the WHEN side evaluated to not-a-number");
    assert.equal(gate.fired, false);
  });

  test("$n and $b is false, and $n or $b is $b, when $n is not-a-number and $b a boolean", () => {
    // The number converts to a boolean before `and` or `or` decides, and not-a-number converts to `false`.
    const authoring = newBrain();
    const { fixture } = authoring;
    const yes = () => authoring.literal(CoreTypeIds.Boolean, true);

    const gates = runWhens(authoring, [
      [fixture.notANumber, authoring.op(CoreOpId.And), yes()],
      [fixture.notANumber, authoring.op(CoreOpId.Or), yes()],
      [fixture.notANumber, authoring.op(CoreOpId.Or), authoring.literal(CoreTypeIds.Boolean, false)],
    ]);

    assert.deepEqual(gates, [
      { result: FALSE_VALUE, fired: false },
      { result: TRUE_VALUE, fired: true },
      { result: FALSE_VALUE, fired: false },
    ]);
  });

  test("$n or 7 is true when $n is not-a-number: each number converts to a boolean on its own", () => {
    // Not-a-number converts to `false`, which does not decide the `or`; 7 converts to `true`.
    const authoring = newBrain();

    const gates = runWhens(authoring, [
      [authoring.fixture.notANumber, authoring.op(CoreOpId.Or), authoring.literal(CoreTypeIds.Number, 7)],
    ]);

    assertGates(gates, TRUE_VALUE, true);
  });
});

describe("an assignment stores the nothing it is given", () => {
  test("a number variable assigned a reading of nothing holds nothing, not its starting value", () => {
    const authoring = newBrain();
    const { brainDef, page, fixture, nil } = authoring;
    const n = variable(brainDef, "n", CoreTypeIds.Number);
    append((page.children().get(0) as BrainRuleDef).do(), n, authoring.op(CoreOpId.Assign), fixture.noNumber);

    const gates = runWhens(authoring, [[n, authoring.op(CoreOpId.EqualTo), nil]]);

    assertGates(gates, TRUE_VALUE, true);
  });
});

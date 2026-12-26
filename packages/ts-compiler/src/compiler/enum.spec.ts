import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List, runtime } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { ExecutionContext } from "@wendoo/core/runtime";
import {
  type BooleanValue,
  ContextTypeIds,
  CoreTypeIds,
  type EnumValue,
  HandleTable,
  isEnumValue,
  isListValue,
  isMapValue,
  isStructValue,
  type ListValue,
  type MapValue,
  mkNativeStructValue,
  mkNumberValue,
  mkStringValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  type NumberValue,
  Op,
  type Scheduler,
  type StringValue,
  type StructTypeDef,
  type StructValue,
  type Value,
  ValueDict,
  VmStatus,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { compileUserSources, mkUserSourceHost, runProgram } from "../testsupport/run-user-source.js";
import { buildAmbientDeclarations } from "./ambient.js";
import { buildCallDef } from "./call-def-builder.js";
import { compileUserTile } from "./compile.js";
import { CompileDiagCode, LoweringDiagCode, ValidatorDiagCode } from "./diag-codes.js";
import { qualifiedClassName } from "./symbol-keys.js";
import type { UserAuthoredProgram } from "./types.js";

let services: BrainServices;

function toVmServices(b: BrainServices) {
  return __test__createPlatformServices({ runtime: { functions: b.runtime.functions, types: b.runtime.types } })
    .runtime;
}

function mkCtx(overrides: Partial<ExecutionContext> = {}): ExecutionContext {
  return {
    services: __test__createPlatformServices({
      runtime: { functions: services.runtime.functions, types: services.runtime.types },
    }),
    getVariableBySlot: () => NIL_VALUE,
    setVariableBySlot: () => {},
    getSystemVarBySlot: () => NIL_VALUE,
    setSystemVarBySlot: () => {},
    time: 0,
    dt: 0,
    currentTick: 0,
    ...overrides,
  };
}

function mkScheduler(): Scheduler {
  return {
    onHandleCompleted: () => {},
    enqueueRunnable: () => {},
    getFiber: () => undefined,
  };
}

function mkArgsList(entries: Record<number, Value>): List<Value> {
  const args = List.empty<Value>();
  for (const [key, value] of Object.entries(entries)) {
    const idx = Number(key);
    while (args.size() <= idx) {
      args.push(NIL_VALUE);
    }
    args.set(idx, value);
  }
  return args;
}

function runActivation(prog: UserAuthoredProgram, handles: HandleTable, callsiteVars?: List<Value>): void {
  const runFn = (funcId: number): void => {
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const fiber = vm.spawnFiber(1, funcId, List.empty<Value>(), mkCtx());
    if (callsiteVars) {
      fiber.callsiteVars = callsiteVars;
    }
    fiber.instrBudget = 1000;
    const result = vm.runFiber(fiber, mkScheduler());
    assert.equal(result.status, VmStatus.DONE);
  };
  if (prog.initializerFuncId !== undefined) {
    runFn(prog.initializerFuncId);
  }
  if (prog.activationFuncId !== undefined) {
    runFn(prog.activationFuncId);
  }
}
describe("user-authored enum declarations", () => {
  before(() => {
    services = __test__createBrainServices();
  });

  test("local enum member lowers to EnumValue and resolves a qualified output type", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

enum Direction {
  Up = "north",
  Down = "south",
}

export default Sensor({
  name: "local-user-enum",
  onExecute(ctx: Context): Direction {
    return Direction.Up;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const typeId = mkTypeId(NativeType.Enum, qualifiedClassName(TEST_PROJECT_NAMESPACE, "/user-code.ts", "Direction"));
    assert.equal(prog.outputType, typeId);

    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), mkCtx());
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.ok(isEnumValue(runResult.result!), "expected EnumValue");
      const ev = runResult.result as EnumValue;
      assert.equal(ev.typeId, typeId);
      assert.equal(ev.v, "Up");
    }
  });

  test("local string enum supports equality and string conversion sites", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

enum Direction {
  Up = "north",
  Down = "south",
}

function label(text: string): string {
  return text + "!";
}

export default Sensor({
  name: "local-string-enum-conversion",
  onExecute(ctx: Context): string {
    const same = Direction.Up === Direction.Up;
    if (!same) {
      return "bad";
    }
    // @ts-ignore testing runtime implicit string enum conversion
    return label(Direction.Down);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), mkCtx());
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal(runResult.result!.t, NativeType.String);
      assert.equal((runResult.result as StringValue).v, "south!");
    }
  });

  test("local numeric enum works in numeric conversion sites", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

enum Throttle {
  Idle = 0,
  Fast = 2,
}

export default Sensor({
  name: "local-numeric-enum",
  onExecute(ctx: Context): number {
    const speed = Throttle.Fast;
    // @ts-ignore testing runtime implicit numeric enum conversion
    const first: number = speed;
    // @ts-ignore testing runtime implicit numeric enum conversion
    const second: number = speed;
    return first + second;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), mkCtx());
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal(runResult.result!.t, NativeType.Number);
      assert.equal((runResult.result as NumberValue).v, 4);
    }
  });

  test("empty enum can be referenced as a type", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

enum Empty {}

export default Sensor({
  name: "empty-enum-type",
  onExecute(ctx: Context): boolean {
    let value: Empty | null = null;
    return value === null;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), mkCtx());
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal(runResult.result!.t, NativeType.Boolean);
      assert.equal((runResult.result as BooleanValue).v, true);
    }
  });
});

describe("members of an enum a host registers", () => {
  before(async () => {
    services = __test__createBrainServices();
    const types = services.runtime.types;
    const dirTypeId = mkTypeId(NativeType.Enum, "Direction");
    if (!types.get(dirTypeId)) {
      types.addEnumType("Direction", {
        atomId: 1024,
        symbols: List.from([
          { key: "north", label: "North", value: "north" },
          { key: "south", label: "South", value: "south" },
          { key: "east", label: "East", value: "east" },
          { key: "west", label: "West", value: "west" },
        ]),
        defaultKey: "north",
      });
    }
    types.addEnumType("Swapped", {
      atomId: 1025,
      symbols: List.from([
        { key: "a", label: "A", value: "b" },
        { key: "b", label: "B", value: "a" },
      ]),
      defaultKey: "a",
    });
    types.addEnumType("Odd", {
      atomId: 1026,
      symbols: List.from([
        { key: "two words", label: "Two words", value: "w" },
        { key: "NaN", label: "NaN", value: "n" },
        { key: "-Infinity", label: "Lowest", value: "l" },
      ]),
      defaultKey: "NaN",
    });
    types.addEnumType("Bounds", {
      atomId: 1027,
      symbols: List.from([
        { key: "none", label: "None", value: Number.NaN },
        { key: "high", label: "High", value: Number.POSITIVE_INFINITY },
        { key: "low", label: "Low", value: Number.NEGATIVE_INFINITY },
      ]),
      defaultKey: "none",
    });
  });

  /** Compiles a sensor of result type `type` that gives `expression`, beside user enums: `Own`, whose values are other texts than its keys, `Num`, whose values are numbers, and `Twice`, two of whose members have one value. */
  function compileGiving(type: string, expression: string) {
    const source = `
import { Bounds, Odd, Sensor, type Context, Swapped } from "wendoo";

enum Own { A = "x", B = "y" }
enum Num { A, B = 5 }
enum Twice { A = "x", B = "x", C = "z" }
function pastTheEnd(): Own { const owns = [Own.A]; return owns[5]; }
function isItself(k: Own): boolean { return k === k; }

export default Sensor({
  name: "enum-literal",
  onExecute(ctx: Context): ${type} { return ${expression}; },
});
`;
    return compileUserTile(source, {
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: buildAmbientDeclarations(services.runtime.types) }],
      services,
    });
  }

  /** Compiles the sensor of `compileGiving` clean and runs it once. */
  function runGiving(type: string, expression: string) {
    const { diagnostics, program } = compileGiving(type, expression);
    assert.deepStrictEqual(diagnostics, []);
    assert.ok(program);
    const vm = new runtime.VM(program, toVmServices(services), { handles: new HandleTable(100) });
    const fiber = vm.spawnFiber(1, program.entryFuncId, List.empty<Value>(), mkCtx());
    fiber.instrBudget = 1000;
    return vm.runFiber(fiber, mkScheduler());
  }

  /** The value the sensor `compileGiving` compiles gives. */
  function valueGiven(type: string, expression: string): Value {
    const result = runGiving(type, expression);
    assert.ok(result.status === VmStatus.DONE && result.result, JSON.stringify(result));
    return result.result;
  }

  /** The key of the enum value the sensor `compileGiving` compiles gives. */
  function keyGiven(type: string, expression: string): string {
    const value = valueGiven(type, expression);
    assert.ok(isEnumValue(value), "expected EnumValue");
    return value.v;
  }

  test("a string literal where the enum is expected is a TypeScript error, whether it is a key or a value", () => {
    for (const [type, literal] of [
      ["Swapped", "a"],
      ["Own", "A"],
      ["Own", "x"],
    ]) {
      const { diagnostics } = compileGiving(type, `"${literal}"`);
      assert.deepStrictEqual(
        diagnostics.map(({ code }) => code),
        [CompileDiagCode.TypeScriptError]
      );
    }
  });

  test("a string literal cast to a host's enum is the member of that value", () => {
    assert.equal(keyGiven("Swapped", '"a" as Swapped'), "b");
    assert.equal(keyGiven("Swapped", '"b" as Swapped'), "a");
  });

  test("a string literal cast to a user's enum is the member of that value", () => {
    assert.equal(keyGiven("Own", '"x" as Own'), "A");
    assert.equal(keyGiven("Own", '"y" as Own'), "B");
  });

  /** A limit: the cast gives an enum value that is no member. TypeScript keeps the string, which answers these comparisons the same. */
  test("a string literal cast to an enum that has no member of that value equals itself and no member", () => {
    for (const [expression, expected] of [
      ['("q" as Own) !== Own.A', true],
      ['("q" as Own) === Own.A', false],
      ['isItself("q" as Own)', true],
    ] as const) {
      assert.equal((valueGiven("boolean", expression) as BooleanValue).v, expected, expression);
    }
  });

  /** A limit: TypeScript keeps the string "A", which is the value of no member. */
  test("a string literal cast to an enum that is a member's key and no member's value is the member of that key", () => {
    assert.equal(keyGiven("Own", '"A" as Own'), "A");
  });

  test("a string literal cast to an enum with two keys of one value is the first, as either member is", () => {
    assert.equal(keyGiven("Twice", '"x" as Twice'), "A");
    assert.equal(keyGiven("Twice", "Twice.B"), "A");
    assert.equal((valueGiven("boolean", '("x" as Twice) === Twice.B') as BooleanValue).v, true);
  });

  /** TypeScript accepts the literal there, and gives it the enum on the left as its contextual type. */
  test("a bare string literal to the right of ?? after an enum is the member of that value", () => {
    assert.equal((valueGiven("boolean", '(pastTheEnd() ?? "x") === Own.A') as BooleanValue).v, true);
    assert.equal((valueGiven("boolean", '(pastTheEnd() ?? "y") === Own.A') as BooleanValue).v, false);
  });

  test("a bare string literal to the right of ?? that is no member's value equals itself and no member", () => {
    for (const comparison of ["k !== Own.A", "k === k", "[k].includes(k)"]) {
      const expression = `[pastTheEnd() ?? "none"].every((k) => ${comparison})`;
      assert.equal((valueGiven("boolean", expression) as BooleanValue).v, true, comparison);
    }
  });

  test("a member of a host's enum whose key is no identifier is named by its quoted key", () => {
    assert.equal(keyGiven("Odd", 'Odd["two words"]'), "two words");
    assert.equal(keyGiven("Odd", 'Odd["-Infinity"]'), "-Infinity");
  });

  test("a member of a host's enum named NaN, and members whose values are not finite, are usable", () => {
    assert.equal(keyGiven("Odd", "Odd.NaN"), "NaN");
    for (const key of ["high", "low"]) assert.equal(keyGiven("Bounds", `Bounds.${key}`), key);
  });

  /**
   * What a sensor gives whose param `k` the host hands the member `key` of its enum `Handed`, of the members `members`:
   * the value of `expression`, of type `type`.
   */
  function givenHanded(
    members: [key: string, value: string | number][],
    key: string,
    type: string,
    expression: string
  ) {
    const host = mkUserSourceHost((b) => {
      b.runtime.types.addEnumType("Handed", {
        atomId: 1500,
        symbols: List.from(members.map(([name, value]) => ({ key: name, label: name, value }))),
        defaultKey: key,
      });
    });
    const source = `
import { Handed, Sensor, param, type Context } from "wendoo";
export default Sensor({
  name: "handed",
  args: [param("k", { type: Handed })],
  onExecute(ctx: Context, args: { k: Handed | undefined }): ${type} { return ${expression}; },
});
`;
    const { tsErrors, results } = compileUserSources({ "entry.ts": source }, host);
    assert.deepStrictEqual([...tsErrors.values()].flat(), []);
    const entry = results.get("entry.ts");
    assert.deepStrictEqual(entry?.diagnostics, []);
    assert.ok(entry?.program);
    const member = { t: NativeType.Enum, typeId: mkTypeId(NativeType.Enum, "Handed"), v: key } as const;
    const outcome = runProgram(entry.program, { host, args: [member] });
    assert.ok(outcome.kind === "value", JSON.stringify(outcome));
    return (outcome.value as StringValue | BooleanValue).v;
  }

  test("a member whose value is not-a-number, beside a member named NaN, is the one the host hands", () => {
    for (const members of [
      [
        ["none", Number.NaN],
        ["NaN", 1],
      ],
      [
        ["NaN", Number.NaN],
        ["other", 2],
      ],
    ] as [string, number][][]) {
      const [[key], [other]] = members;
      assert.equal(givenHanded(members, key, "boolean", `args.k! === Handed.${key}`), true);
      assert.equal(givenHanded(members, key, "boolean", `args.k! === Handed.${other}`), false);
    }
  });

  /** TypeScript takes no member named "1", so user code cannot name it; the host can still hand it out. */
  test("a member the declaration leaves out converts to the text of its value and joins as it", () => {
    const members: [string, string][] = [
      ["1", "one"],
      ["b", "bee"],
      ["c", "sea"],
    ];
    assert.equal(givenHanded(members, "1", "string", '"<" + args.k! + ">"'), "<one>");
    assert.equal(givenHanded(members, "1", "string", '[args.k!, Handed.b].join("+")'), "one+bee");
  });

  describe("joined into a text", () => {
    for (const [title, list, expected] of [
      ["members of a text-valued enum give their values", "[Own.A, Own.B]", "x+y"],
      ["members of a number-valued enum give their values", "[Num.A, Num.B]", "0+5"],
      ["members of a host's enum give their values", "[Swapped.a, Swapped.b]", "b+a"],
      ["a member beside a string gives its value", '([Own.A, "t"] as (Own | string)[])', "x+t"],
      ["a member beside a number gives its value", "([Num.B, 7] as (Num | number)[])", "5+7"],
      [
        "a literal cast to a user's enum with a member of that value gives the value",
        '["y" as Own, "x" as Own]',
        "y+x",
      ],
      ["a literal cast to a host's enum with a member of that value gives the value", '["a" as Swapped]', "a"],
      // A limit: TypeScript keeps the string and joins "A".
      ["a literal that is a member's key and no member's value gives the value of that member", '["A" as Own]', "x"],
    ]) {
      test(title, () => {
        assert.equal((valueGiven("string", `${list}.join("+")`) as StringValue).v, expected);
      });
    }

    test("toString() of a list of members gives their values", () => {
      assert.equal((valueGiven("string", "[Own.A, Own.B].toString()") as StringValue).v, "x,y");
    });

    /**
     * A limit: TypeScript keeps the literal and joins it. The conversions spec, "The type of `??`"
     * (`docs/specs/user-code-conversions.md`), refuses such a `??`, a check the compiler does not have; with it these sources
     * do not compile.
     */
    describe("a fallback literal after a value of the enum", () => {
      for (const operator of ["??", "||"]) {
        test(`after ${operator}, with no member of that value, faults`, () => {
          assert.equal(runGiving("string", `[pastTheEnd() ${operator} "none"].join("+")`).status, VmStatus.FAULT);
        });
      }

      for (const [title, literal] of [
        ["a member's key and no member's value gives the value of that member", '"A"'],
        ["the same in parentheses gives the same", '("A")'],
        ["a member's value gives that value, as in TypeScript", '"x"'],
      ]) {
        test(title, () => {
          assert.equal((valueGiven("string", `[pastTheEnd() ?? ${literal}].join("+")`) as StringValue).v, "x");
        });
      }
    });

    /** A limit: TypeScript keeps the string and joins "q". */
    test("a literal cast to an enum that has no member of that value faults", () => {
      assert.equal(runGiving("string", '["q" as Own].join("+")').status, VmStatus.FAULT);
    });
  });

  describe("its binding where a type is named", () => {
    /** The types on the surface of the tile `declaration` compiles to. */
    function surfaceTypes(declaration: string) {
      const source = `
import { Sensor, Shaper, param, setOutput, type Context, Swapped } from "wendoo";
${declaration}
`;
      const { diagnostics, program } = compileUserTile(source, {
        projectNamespace: TEST_PROJECT_NAMESPACE,
        ambientFiles: [{ path: "ambient.d.ts", content: buildAmbientDeclarations(services.runtime.types) }],
        services,
      });
      assert.deepStrictEqual(diagnostics, [], declaration);
      assert.ok(program);
      const { args, outputType, outputs, consumesWhenResult, shaper } = program;
      return JSON.parse(JSON.stringify({ args, outputType, outputs, consumesWhenResult, shaper }));
    }

    const declarations: Record<string, (type: string) => string> = {
      "a param": (type) =>
        `export default Sensor({ name: "probe", args: [param("k", { type: ${type} })], onExecute(ctx: Context, args: { k: Swapped | undefined }): boolean { return args.k! === Swapped.a; } });`,
      returnType: (type) =>
        `export default Sensor({ name: "probe", returnType: ${type}, onExecute(ctx: Context): Swapped { return Swapped.a; } });`,
      outputs: (type) =>
        `export default Sensor({ name: "probe", outputs: [{ name: "k", type: ${type} }], onExecute(ctx: Context): number { setOutput(ctx, "k", Swapped.a); return 1; } });`,
      consumesWhenResult: (type) =>
        `export default Sensor({ name: "probe", consumesWhenResult: ${type}, onExecute(ctx: Context): number { return 1; } });`,
      "a shaper's input and output": (type) =>
        `export default Shaper({ name: "probe", input: ${type}, output: ${type}, onSignal(ctx: Context, value: Swapped): Swapped { return Swapped.a; } });`,
    };
    for (const [place, declare] of Object.entries(declarations)) {
      test(`${place} takes the type the string form names`, () => {
        const types = surfaceTypes(declare("Swapped"));
        assert.deepStrictEqual(types, surfaceTypes(declare('"Swapped"')));
        assert.ok(JSON.stringify(types).includes("Swapped"), JSON.stringify(types));
      });
    }
  });

  test("a member produces EnumValue", () => {
    const ambientSource = buildAmbientDeclarations(services.runtime.types);
    const source = `
import { Sensor, type Context, Direction } from "wendoo";

export default Sensor({
  name: "enum-member",
  onExecute(ctx: Context): Direction {
    const d: Direction = Direction.north;
    return d;
  },
});
`;
    const result = compileUserTile(source, {
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: ambientSource }],
      services,
    });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.ok(isEnumValue(runResult.result!), "expected EnumValue");
      const ev = runResult.result as EnumValue;
      assert.equal(ev.typeId, mkTypeId(NativeType.Enum, "Direction"));
      assert.equal(ev.v, "north");
    }
  });

  test("enum value as function argument", () => {
    const ambientSource = buildAmbientDeclarations(services.runtime.types);
    const source = `
import { Sensor, type Context, Direction } from "wendoo";

function identity(d: Direction): Direction {
  return d;
}

export default Sensor({
  name: "enum-arg",
  onExecute(ctx: Context): Direction {
    return identity(Direction.south);
  },
});
`;
    const result = compileUserTile(source, {
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: ambientSource }],
      services,
    });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.ok(isEnumValue(runResult.result!), "expected EnumValue");
      const ev = runResult.result as EnumValue;
      assert.equal(ev.typeId, mkTypeId(NativeType.Enum, "Direction"));
      assert.equal(ev.v, "south");
    }
  });

  test("enum value as return value", () => {
    const ambientSource = buildAmbientDeclarations(services.runtime.types);
    const source = `
import { Sensor, type Context, Direction } from "wendoo";

export default Sensor({
  name: "enum-return",
  onExecute(ctx: Context): Direction {
    return Direction.east;
  },
});
`;
    const result = compileUserTile(source, {
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: ambientSource }],
      services,
    });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.ok(isEnumValue(runResult.result!), "expected EnumValue");
      const ev = runResult.result as EnumValue;
      assert.equal(ev.typeId, mkTypeId(NativeType.Enum, "Direction"));
      assert.equal(ev.v, "east");
    }
  });

  test("plain string literal without enum context produces StringValue", () => {
    const ambientSource = buildAmbientDeclarations(services.runtime.types);
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "plain-string",
  onExecute(ctx: Context): string {
    return "hello";
  },
});
`;
    const result = compileUserTile(source, {
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: ambientSource }],
      services,
    });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.equal(runResult.result!.t, NativeType.String);
      assert.equal((runResult.result as StringValue).v, "hello");
    }
  });

  test("enum equality (===) returns true for matching values", () => {
    const ambientSource = buildAmbientDeclarations(services.runtime.types);
    const source = `
import { Sensor, type Context, Direction } from "wendoo";

export default Sensor({
  name: "enum-eq-true",
  onExecute(ctx: Context): boolean {
    const a: Direction = Direction.north;
    const b: Direction = Direction.north;
    return a === b;
  },
});
`;
    const result = compileUserTile(source, {
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: ambientSource }],
      services,
    });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.equal(runResult.result!.t, NativeType.Boolean);
      assert.equal((runResult.result as BooleanValue).v, true);
    }
  });

  test("enum equality (===) returns false for different values", () => {
    const ambientSource = buildAmbientDeclarations(services.runtime.types);
    const source = `
import { Sensor, type Context, Direction } from "wendoo";

function checkEqual(a: Direction, b: Direction): boolean {
  return a === b;
}

export default Sensor({
  name: "enum-eq-false",
  onExecute(ctx: Context): boolean {
    return checkEqual(Direction.north, Direction.south);
  },
});
`;
    const result = compileUserTile(source, {
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: ambientSource }],
      services,
    });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.equal(runResult.result!.t, NativeType.Boolean);
      assert.equal((runResult.result as BooleanValue).v, false);
    }
  });

  test("enum inequality (!==) returns true for different values", () => {
    const ambientSource = buildAmbientDeclarations(services.runtime.types);
    const source = `
import { Sensor, type Context, Direction } from "wendoo";

function checkNotEqual(a: Direction, b: Direction): boolean {
  return a !== b;
}

export default Sensor({
  name: "enum-neq",
  onExecute(ctx: Context): boolean {
    return checkNotEqual(Direction.north, Direction.east);
  },
});
`;
    const result = compileUserTile(source, {
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: ambientSource }],
      services,
    });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.equal(runResult.result!.t, NativeType.Boolean);
      assert.equal((runResult.result as BooleanValue).v, true);
    }
  });
});

/** A member names the text of its value, as TypeScript's own code does, whatever its key is. */
describe("a computed key typed by an enum a host registers", () => {
  let ambientSource: string;

  before(() => {
    services = __test__createBrainServices();
    const types = services.runtime.types;
    types.addEnumType("Same", {
      atomId: 1024,
      symbols: List.from([
        { key: "a", label: "A", value: "a" },
        { key: "b", label: "B", value: "b" },
      ]),
      defaultKey: "a",
    });
    types.addEnumType("Swapped", {
      atomId: 1025,
      symbols: List.from([
        { key: "a", label: "A", value: "b" },
        { key: "b", label: "B", value: "a" },
      ]),
      defaultKey: "a",
    });
    ambientSource = buildAmbientDeclarations(types);
  });

  /** Runs `statements` in a function given `key`, typed `type`; `Plain` and `Accessor` hold 1 under `a` and 2 under `b`. */
  function runWithKey(type: string, key: string, statements: string) {
    const source = `
import { Sensor, type Context, ${type} } from "wendoo";

interface Plain { a: number; b: number }
class Accessor { v = 1; b = 2; get a(): number { return this.v; } set a(x: number) { this.v = x; } }
function plain(): Plain { return { a: 1, b: 2 }; }
function go(k: ${type}): number { ${statements} }

export default Sensor({
  name: "host-enum-key",
  onExecute(ctx: Context): number { return go(${type}.${key}); },
});
`;
    const result = compileUserTile(source, {
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: ambientSource }],
      services,
    });
    assert.deepStrictEqual(result.diagnostics, []);
    assert.ok(result.program);
    const vm = new runtime.VM(result.program, toVmServices(services), { handles: new HandleTable(100) });
    const fiber = vm.spawnFiber(1, result.program.entryFuncId, List.empty<Value>(), mkCtx());
    fiber.instrBudget = 1000;
    return vm.runFiber(fiber, mkScheduler());
  }

  function assertGives(type: string, statements: string, expected: number): void {
    const result = runWithKey(type, "a", statements);
    assert.equal(result.status, VmStatus.DONE, JSON.stringify(result));
    if (result.status === VmStatus.DONE) assert.equal((result.result as NumberValue).v, expected);
  }

  for (const [title, make] of [
    ["a plain struct", "const o = plain();"],
    ["a class with an accessor of the key's name", "const o = new Accessor();"],
  ]) {
    test(`names the member's key where its value is the same text, on ${title}`, () => {
      assertGives("Same", `${make} return o[k];`, 1);
      assertGives("Same", `${make} o[k] = 7; return o.a * 10 + o.b;`, 72);
      assertGives("Same", `${make} const { [k]: z } = o; return z;`, 1);
    });

    test(`names the member's value where that is another text, on ${title}`, () => {
      assertGives("Swapped", `${make} return o[k];`, 2);
      assertGives("Swapped", `${make} o[k] = 7; return o.a * 10 + o.b;`, 17);
      assertGives("Swapped", `${make} const { [k]: z } = o; return z;`, 2);
    });

    test(`given by a call that the key casts, names the member's value and not the cast's name, on ${title}`, () => {
      for (const [type, read, stored] of [
        ["Same", 1, 72],
        ["Swapped", 2, 17],
      ] as const) {
        const held = `${make} const pick = (): ${type} => k;`;
        assertGives(type, `${held} return o[pick() as "a"];`, read);
        assertGives(type, `${held} o[pick() as "a"] = 7; return o.a * 10 + o.b;`, stored);
        assertGives(type, `${held} const { [pick() as "a"]: z } = o; return z;`, read);
      }
    });

    test(`held by a variable that the key casts, names what the variable names without the cast, on ${title}`, () => {
      assertGives("Same", `${make} return o[k as "a"];`, 1);
      assertGives("Swapped", `${make} return o[k as "a"];`, 2);
    });
  }
});

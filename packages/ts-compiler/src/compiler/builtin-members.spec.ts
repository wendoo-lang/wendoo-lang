/**
 * Members of the built-in types (number, boolean, string, enum, list, map,
 * buffer) as a TypeScript author reaches them, compiled through the project
 * harness and run in the VM with the registry the program compiled against.
 *
 * Each construct either runs to the value TypeScript gives or is refused with
 * its own diagnostic:
 *
 * - `toString()` with no argument on a receiver whose resolved type is the
 *   number type, the boolean type or an enum type (narrowed literal unions and
 *   type parameters included) converts it as a template-literal part of that
 *   type converts it; `valueOf()` gives the receiver's primitive value.
 * - A member call or read that no lowering takes, on a receiver of a built-in
 *   type, is refused with `BuiltinMethodCallNotSupported` or
 *   `BuiltinMemberReadNotSupported`, whatever the ambient declaration offers:
 *   through a property, `?.()`, `[...]`, destructuring or a type parameter.
 * - An assignment to a list's `length`, a visible callback reading a parameter
 *   its list method does not pass, a `sort` comparator declaring other than
 *   two parameters, and a use of a capturing nested function before its
 *   declaration runs are each refused with their own code.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List, runtime } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { ExecutionContext, Scheduler } from "@wendoo/core/runtime";
import {
  type BooleanValue,
  CoreTypeIds,
  HandleTable,
  NativeType,
  NIL_VALUE,
  type NumberValue,
  type StringValue,
  type Value,
  VmStatus,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { expectDiagnostic } from "../testsupport/diag-coverage.js";
import { buildAmbientDeclarations } from "./ambient.js";
import { CompileDiagCode, LoweringDiagCode } from "./diag-codes.js";
import { type ProjectCompileResult, UserTileProject } from "./project.js";
import type { CompileDiagnostic } from "./types.js";

let sharedServices: BrainServices | undefined;
let ambientContent = "";

function services(): BrainServices {
  if (!sharedServices) {
    sharedServices = __test__createBrainServices();
    ambientContent = buildAmbientDeclarations(sharedServices.runtime.types);
  }
  return sharedServices;
}

/** A sensor returning `retType` whose onExecute body is `body`; `above` precedes the declaration. */
function sensor(retType: string, body: string, above = ""): string {
  return `import { Sensor, type Context } from "wendoo";
${above}
export default Sensor({
  name: "builtin member probe",
  onExecute(ctx: Context): ${retType} {
    ${body}
  },
});
`;
}

function compile(source: string): ProjectCompileResult {
  const svc = services();
  const project = new UserTileProject({
    projectNamespace: TEST_PROJECT_NAMESPACE,
    ambientFiles: [{ path: "ambient.d.ts", content: ambientContent }],
    services: svc,
  });
  project.setFiles(new Map([["entry.ts", source]]));
  return project.compileAll();
}

/** TypeScript errors and compile diagnostics of `source`, in one list. */
function diagnosticsOf(source: string): CompileDiagnostic[] {
  const result = compile(source);
  return [...[...result.tsErrors.values()].flat(), ...(result.results.get("entry.ts")?.diagnostics ?? [])];
}

function expectTypeScriptError(source: string): void {
  const codes = diagnosticsOf(source).map((d) => d.code);
  assert.ok(codes.includes(CompileDiagCode.TypeScriptError), `expected a TypeScript error, got ${codes.join(",")}`);
}

function mkCtx(b: BrainServices): ExecutionContext {
  return {
    services: __test__createPlatformServices({ runtime: { functions: b.runtime.functions, types: b.runtime.types } }),
    getVariableBySlot: () => NIL_VALUE,
    setVariableBySlot: () => {},
    getSystemVarBySlot: () => NIL_VALUE,
    setSystemVarBySlot: () => {},
    time: 0,
    dt: 0,
    currentTick: 0,
  };
}

function mkScheduler(): Scheduler {
  return { onHandleCompleted: () => {}, enqueueRunnable: () => {}, getFiber: () => undefined };
}

/** Compile `source` clean, run its onExecute once, and return the result. */
function run(source: string): Value {
  const result = compile(source);
  const tsErrors = [...result.tsErrors.values()].flat();
  assert.deepEqual(tsErrors, [], `TypeScript errors: ${JSON.stringify(tsErrors)}`);
  const compiled = result.results.get("entry.ts");
  assert.ok(compiled, "expected a compile result");
  assert.deepEqual(compiled.diagnostics, [], `diagnostics: ${JSON.stringify(compiled.diagnostics)}`);
  assert.ok(compiled.program, "expected a program");
  const prog = compiled.program;
  const b = services();
  const vmServices = __test__createPlatformServices({
    runtime: { functions: b.runtime.functions, types: b.runtime.types },
  }).runtime;
  const handles = new HandleTable(100);
  const callsiteVars = List.from<Value>(Array.from({ length: prog.numStateSlots }, () => NIL_VALUE));
  const runFn = (funcId: number): Value | undefined => {
    const vm = new runtime.VM(prog, vmServices, { handles });
    const fiber = vm.spawnFiber(1, funcId, List.empty<Value>(), mkCtx(b));
    fiber.callsiteVars = callsiteVars;
    fiber.instrBudget = 10000;
    const r = vm.runFiber(fiber, mkScheduler());
    assert.equal(r.status, VmStatus.DONE, `fiber did not finish: ${JSON.stringify(r)}`);
    return r.status === VmStatus.DONE ? r.result : undefined;
  };
  if (prog.initializerFuncId !== undefined) runFn(prog.initializerFuncId);
  if (prog.activationFuncId !== undefined) runFn(prog.activationFuncId);
  const value = runFn(prog.entryFuncId);
  assert.ok(value, "expected a return value");
  return value;
}

function runString(body: string, above = ""): string {
  const value = run(sensor("string", body, above));
  assert.equal(value.t, NativeType.String, `expected a string, got ${JSON.stringify(value)}`);
  return (value as StringValue).v;
}

function runNumber(body: string, above = ""): number {
  const value = run(sensor("number", body, above));
  assert.equal(value.t, NativeType.Number, `expected a number, got ${JSON.stringify(value)}`);
  return (value as NumberValue).v;
}

function runBoolean(body: string, above = ""): boolean {
  const value = run(sensor("boolean", body, above));
  assert.equal(value.t, NativeType.Boolean, `expected a boolean, got ${JSON.stringify(value)}`);
  return (value as BooleanValue).v;
}

const NUM_ENUM = "enum Mode { Stop = 0, Go = 2 }";
const STR_ENUM = 'enum Color { Red = "red", Blue = "blue" }';

describe("toString() and valueOf() on a number, a boolean and an enum member", () => {
  test("n.toString() on a number local converts as a template part", () => {
    assert.equal(runString("const n = 1.5; return n.toString();"), "1.5");
  });

  test("n.valueOf() on a number gives the number", () => {
    assert.equal(runNumber("const n = 5; return n.valueOf();"), 5);
  });

  test("b.toString() on a boolean gives its text", () => {
    assert.equal(
      runString("return show(1 > 0) + show(1 < 0);", "function show(b: boolean): string { return b.toString(); }"),
      "truefalse"
    );
  });

  test("b.valueOf() on a boolean gives the boolean", () => {
    assert.equal(runBoolean("const b: boolean = 2 > 1; return b.valueOf();"), true);
  });

  test("toString() on a number enum member reads the member's value", () => {
    assert.equal(runString("const e: Mode = Mode.Go; return e.toString();", NUM_ENUM), "2");
  });

  test("toString() on a string enum member reads the member's value as text", () => {
    assert.equal(runNumber('const e: Color = Color.Blue; return e.toString() === "blue" ? 1 : 0;', STR_ENUM), 1);
  });

  test("valueOf() on a number enum member gives the member's number", () => {
    assert.equal(runNumber("const e: Mode = Mode.Go; return e.valueOf() + 1;", NUM_ENUM), 3);
  });

  test("valueOf() on a string enum member gives the member's text", () => {
    assert.equal(runNumber('const e: Color = Color.Blue; return e.valueOf() === "blue" ? 1 : 0;', STR_ENUM), 1);
  });

  test("toString() on a const enum member reads the member's value", () => {
    assert.equal(runString("return Dir.Up.toString();", "const enum Dir { Up = 1, Down = 2 }"), "1");
  });

  test("toString() and valueOf() on literals", () => {
    assert.equal(runString("return (5).toString() + true.toString();"), "5true");
    assert.equal(runBoolean("return false.valueOf();"), false);
  });
});

describe("the receiver sweep for toString()", () => {
  test("a parameter", () => {
    assert.equal(runString("return show(7);", "function show(n: number): string { return n.toString(); }"), "7");
  });

  test("a field of an object-literal struct", () => {
    assert.equal(runString("const o = { n: 4 }; return o.n.toString();"), "4");
  });

  test("a field of a declared struct type", () => {
    const above = `import { NumberType, StructType, type StructOf } from "wendoo";
const Pt = StructType({ name: "builtin member pt", fields: { x: NumberType } });
type Pt = StructOf<typeof Pt>;`;
    assert.equal(runString("const p: Pt = Pt({ x: 9 }); return p.x.toString();", above), "9");
  });

  test("a field of a class", () => {
    assert.equal(runString("return new Box().n.toString();", "class Box { n = 3; }"), "3");
  });

  test("an element of a list", () => {
    assert.equal(runString("const xs = [1, 2]; return xs[1].toString();"), "2");
  });

  test("an optional number through ?.", () => {
    assert.equal(
      runString(
        "return show(5) + show(undefined);",
        'function show(n?: number): string { return n?.toString() ?? "none"; }'
      ),
      "5none"
    );
  });

  test("an optional enum member through ?.", () => {
    assert.equal(
      runString(
        "return show(Mode.Go) + show(undefined);",
        `${NUM_ENUM}\nfunction show(e?: Mode): string { return e?.toString() ?? "none"; }`
      ),
      "2none"
    );
  });

  test("a field read through an optional chain", () => {
    const above = 'interface P { n: number; }\nfunction show(o?: P): string { return o?.n.toString() ?? "none"; }';
    assert.equal(runString("return show({ n: 4 }) + show(undefined);", above), "4none");
  });

  test("the result used at a template part, as an argument and as a return value", () => {
    const above = 'function bang(s: string): string { return s + "!"; }';
    assert.equal(runString(`const n = 6; return \`<\${n.toString()}>\` + bang(n.toString());`, above), "<6>6!");
  });
});

describe("toString() and valueOf() decided by the receiver's resolved type", () => {
  const MODE3 = "enum Mode { Stop = 0, Go = 2, Wait = 5 }";
  test("a union of number literals", () => {
    assert.equal(
      runString("return show(2);", "type Level = 1 | 2 | 3;\nfunction show(l: Level): string { return l.toString(); }"),
      "2"
    );
    const d = "const d: -1 | 0 | 1 = 1 > 0 ? 1 : -1; return d.toString();";
    assert.equal(runString(d), "1");
  });

  test("a number narrowed to literals", () => {
    const above = 'function show(n: number): string { if (n === 1 || n === 2) { return n.toString(); } return "x"; }';
    assert.equal(runString("return show(1) + show(7);", above), "1x");
  });

  test("an enum narrowed by !== and by a switch default", () => {
    const ne = `${MODE3}\nfunction f(e: Mode): string { if (e !== Mode.Stop) { return e.toString(); } return "stop"; }`;
    assert.equal(runString("return f(Mode.Go) + f(Mode.Stop);", ne), "2stop");
    const sw = `${MODE3}\nfunction f(e: Mode): string { switch (e) { case Mode.Stop: return "s"; default: return e.toString(); } }`;
    assert.equal(runString("return f(Mode.Wait);", sw), "5");
    const vo = `${MODE3}\nfunction f(e: Mode): number { if (e !== Mode.Stop) { return e.valueOf(); } return -1; }`;
    assert.equal(runNumber("return f(Mode.Go);", vo), 2);
  });

  test("a union of enum members", () => {
    const above = `${MODE3}\nfunction f(e: Mode.Stop | Mode.Go): string { return e.toString(); }`;
    assert.equal(runString("return f(Mode.Go);", above), "2");
  });

  test("a string enum reached as a parameter typed by the enum", () => {
    const above = `${STR_ENUM}\nfunction f(e: Color): string { return e.valueOf() + e.toString(); }`;
    assert.equal(runString("return f(Color.Blue);", above), "blueblue");
  });

  test("a receiver behind a type parameter constrained to number", () => {
    const above =
      "function s<T extends number>(x: T): string { return x.toString(); }\nfunction v<T extends number>(x: T): number { return x.valueOf(); }";
    assert.equal(runString("return s(3);", above), "3");
    assert.equal(runNumber("return v(4);", above), 4);
  });

  test("a parenthesized or non-null method callee is called as the method", () => {
    assert.equal(runString("const n = 5; return (n.toString)() + n.toString!();"), "55");
    assert.equal(runNumber("const xs = [1]; (xs.push)(3); return xs.length;"), 2);
  });

  test("a union of number and boolean stays refused", () => {
    expectDiagnostic(
      diagnosticsOf(sensor("string", "const x: number | boolean = 1 > 0 ? 5 : true; return x.toString();")),
      LoweringDiagCode.BuiltinMethodCallNotSupported
    );
  });
});

describe("built-in members reached through other forms are refused", () => {
  const calls: { name: string; ret: string; body: string; above?: string }[] = [
    {
      name: "a string method behind a type parameter",
      ret: "string",
      body: 'return up("ab");',
      above: "function up<T extends string>(x: T): string { return x.toUpperCase(); }",
    },
    {
      name: "a list method behind a type parameter",
      ret: "number",
      body: "return find([1, 2]);",
      above: "function find<T extends number[]>(x: T): number { return x.indexOf(2); }",
    },
    {
      name: "a list method through element access",
      ret: "number",
      body: 'const xs = [1]; xs["push"](2); return xs.length;',
    },
    {
      name: "a string method through element access",
      ret: "string",
      body: 'const s = "ab"; return s["toUpperCase"]();',
    },
    {
      name: "a map method through element access",
      ret: "number",
      body: 'const m = new Map<string, number>(); m.set("get", 1); return m["get"]("get") ?? 0;',
    },
  ];
  for (const c of calls) {
    test(c.name, () => {
      expectDiagnostic(diagnosticsOf(sensor(c.ret, c.body, c.above)), LoweringDiagCode.BuiltinMethodCallNotSupported);
    });
  }

  const reads: { name: string; body: string; above?: string }[] = [
    {
      name: "a number method read as a value behind a type parameter",
      body: "return show(3);",
      above: "function show<T extends number>(x: T): number { const f = x.toString; return 1; }",
    },
    {
      name: "list members read through destructuring",
      body: "const xs = [1]; const { push, length } = xs; return length;",
    },
    { name: "a number method read through destructuring", body: "const n = 5; const { toString } = n; return 1;" },
    {
      name: "a list destructured in a parameter",
      body: "return f([1, 2]);",
      above: "function f({ length }: number[]): number { return length; }",
    },
    {
      name: "the length of a branded string",
      body: 'const s = "ab" as Id; return s.length;',
      above: "type Id = string & { readonly brand: 1 };",
    },
  ];
  for (const c of reads) {
    test(c.name, () => {
      expectDiagnostic(
        diagnosticsOf(sensor("number", c.body, c.above)),
        LoweringDiagCode.BuiltinMemberReadNotSupported
      );
    });
  }
});

describe("built-in methods no lowering takes are refused", () => {
  test("a radix argument to number toString is a TypeScript error", () => {
    expectTypeScriptError(sensor("string", "const n = 255; return n.toString(16);"));
  });

  test("number toFixed is a TypeScript error", () => {
    expectTypeScriptError(sensor("string", "const n = 1.5; return n.toFixed(2);"));
  });

  test("a method the declaration offers and no lowering takes is refused at the call", () => {
    const above = "declare global { interface Number { toFixed(digits?: number): string; } }";
    expectDiagnostic(
      diagnosticsOf(sensor("string", "const n = 1.5; return n.toFixed(2);", above)),
      LoweringDiagCode.BuiltinMethodCallNotSupported
    );
  });

  test("a call through a cast to any is refused", () => {
    expectDiagnostic(
      diagnosticsOf(sensor("string", "const n = 1.5; return (n as any).toFixed(2);")),
      LoweringDiagCode.UnsupportedFunctionCall
    );
  });

  test("a method called with ?.() on a built-in receiver is refused", () => {
    expectDiagnostic(
      diagnosticsOf(sensor("string", 'const n = 5; return n.toString?.() ?? "x";')),
      LoweringDiagCode.BuiltinMethodCallNotSupported
    );
  });

  test("an optional call through [...] or a parenthesized callee is refused", () => {
    const cases: { ret: string; body: string }[] = [
      { ret: "number", body: 'const xs = [1]; xs["push"]?.(2); return xs.length;' },
      { ret: "string", body: 'const s = "ab"; return s["toUpperCase"]?.() ?? "-";' },
      { ret: "number", body: "const xs = [1]; (xs.push)?.(2); return xs.length;" },
      { ret: "number", body: 'const xs = [1]; (xs["push"])?.(2); return xs.length;' },
    ];
    for (const c of cases) {
      expectDiagnostic(diagnosticsOf(sensor(c.ret, c.body)), LoweringDiagCode.BuiltinMethodCallNotSupported, c.body);
    }
  });

  test("valueOf() on a number enum with no conversion to a number is refused", () => {
    // A host enum registers its conversions when it is added; removing the one
    // to a number leaves `valueOf()` with nothing to lower to. The string lowerer
    // would take `g.valueOf()` silently, so the code shows the enum branch ran.
    const svc = __test__createBrainServices();
    const typeId = svc.runtime.types.addEnumType("Gear", {
      symbols: List.from([
        { key: "low", label: "Low", value: 1 },
        { key: "high", label: "High", value: 2 },
      ]),
      defaultKey: "low",
      atomId: 1500,
    });
    assert.ok(svc.shared.conversions.remove(typeId, CoreTypeIds.Number));
    const project = new UserTileProject({
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: buildAmbientDeclarations(svc.runtime.types) }],
      services: svc,
    });
    const source = sensor(
      "number",
      'return f("high");',
      'import { type Gear } from "wendoo";\nfunction f(g: Gear): number { const v = g.valueOf(); return 1; }'
    );
    project.setFiles(new Map([["entry.ts", source]]));
    const result = project.compileAll();
    assert.deepEqual([...result.tsErrors.values()].flat(), []);
    expectDiagnostic(result.results.get("entry.ts")?.diagnostics ?? [], LoweringDiagCode.BuiltinMethodCallNotSupported);
  });

  test("toString() on a union of number and string is refused at the call", () => {
    expectDiagnostic(
      diagnosticsOf(sensor("string", 'const x: number | string = 1 > 0 ? 5 : "a"; return x.toString();')),
      LoweringDiagCode.BuiltinMethodCallNotSupported
    );
  });

  test("toString() on a branded number is refused at the call", () => {
    expectDiagnostic(
      diagnosticsOf(
        sensor("string", "const m = 3 as Meters; return m.toString();", "type Meters = number & { readonly unit: 1 };")
      ),
      LoweringDiagCode.BuiltinMethodCallNotSupported
    );
  });

  test("a number method read as a value is refused", () => {
    expectDiagnostic(
      diagnosticsOf(sensor("number", "const n = 1.5; const f = n.toString; return 1;")),
      LoweringDiagCode.BuiltinMemberReadNotSupported
    );
  });

  test("a boolean, string, list, tuple, map, buffer and enum method read as a value is refused", () => {
    const bodies = [
      "const b: boolean = 1 > 0; const f = b.valueOf; return 1;",
      'const s = "ab"; const f = s.charAt; return 1;',
      "const xs = [1]; const f = xs.push; return 1;",
      "const t: [number, number] = [1, 2]; const f = t.push; return 1;",
      "const m = new Map<string, number>(); const f = m.get; return 1;",
      "const buf = Buffer.from([1]); const f = buf.get; return 1;",
      "const e: Mode = Mode.Go; const f = e.toString; return 1;",
    ];
    for (const body of bodies) {
      expectDiagnostic(
        diagnosticsOf(sensor("number", body, NUM_ENUM)),
        LoweringDiagCode.BuiltinMemberReadNotSupported,
        body
      );
    }
  });

  test("string and list length stay values", () => {
    assert.equal(runNumber('const s = "abc"; const xs = [1, 2]; return s.length + xs.length;'), 5);
  });

  test("a function held in an interface field and in a class field stays callable", () => {
    assert.equal(
      runNumber(
        "const o: H = { f: (x: number) => x + 1 }; return o.f(1);",
        "interface H { f: (x: number) => number; }"
      ),
      2
    );
    assert.equal(runNumber("return new Calc().f(2);", "class Calc { f = (x: number) => x * 3; }"), 6);
  });
});

describe("assignment to a list's length is refused", () => {
  const bodies = [
    "const xs = [1, 2, 3]; xs.length = 2; return xs.length;",
    "const xs = [1, 2, 3]; xs.length += 1; return xs.length;",
    "const xs = [1, 2, 3]; xs.length -= 1; return xs.length;",
    "const o = { xs: [1, 2, 3] }; o.xs.length = 1; return o.xs.length;",
    "const xs = [1, 2, 3]; xs.length ||= 1; return xs.length;",
    "const xs = [1, 2, 3]; xs.length ??= 1; return xs.length;",
    "const t: [number, number] = [1, 2]; t.length = 2; return t.length;",
    'const xs = [1, 2, 3]; xs["length"] = 1; return xs.length;',
  ];
  for (const body of bodies) {
    test(body, () => {
      expectDiagnostic(diagnosticsOf(sensor("number", body)), LoweringDiagCode.ListLengthAssignment);
    });
  }

  test("a list behind a type parameter", () => {
    const above = "function cut<T extends number[]>(xs: T): number { xs.length = 1; return xs.length; }";
    expectDiagnostic(
      diagnosticsOf(sensor("number", "return cut([1, 2]);", above)),
      LoweringDiagCode.ListLengthAssignment
    );
  });

  test("an increment of a list's length is refused as an increment target", () => {
    expectDiagnostic(
      diagnosticsOf(sensor("number", "const xs = [1, 2, 3]; xs.length++; return xs.length;")),
      LoweringDiagCode.IncrDecrTargetNotVariable
    );
  });
});

describe("a callback reading a parameter its list method does not pass is refused", () => {
  // The method binds a parameter after those it passes to nothing, so a read of
  // it (`a.length`, `a?.length`, `a === undefined`) diverges from TypeScript; a
  // rest parameter counts as read. A parameter that is declared and never read
  // is harmless and runs. A callback whose declaration is not visible (a
  // parameter or variable of function type) is not checked.
  const refused: { name: string; body: string; above?: string }[] = [
    { name: "map, arrow", body: "const xs = [1, 2]; return xs.map((x, i, a) => x + a.length)[0];" },
    {
      name: "map, function expression",
      body: "const xs = [1, 2]; return xs.map(function (x, i, a) { return x + a.length; })[0];",
    },
    {
      name: "map, named function by reference",
      body: "const xs = [1, 2]; return xs.map(f)[0];",
      above: "function f(x: number, i: number, a: number[]): number { return x + a.length; }",
    },
    {
      name: "map, arrow held in a const",
      body: "const cb = (x: number, i: number, a: number[]) => x + a.length; return [1, 2].map(cb)[0];",
    },
    { name: "filter", body: "const xs = [1, 2]; return xs.filter((x, i, a) => a.length > 1).length;" },
    {
      name: "forEach",
      body: "const xs = [1, 2]; const ys: number[] = []; xs.forEach((x, i, a) => { ys.push(a.length); }); return ys[0];",
    },
    { name: "every", body: "const xs = [1, 2]; return xs.every((x, i, a) => a.length > 1) ? 1 : 0;" },
    { name: "some", body: "const xs = [1, 2]; return xs.some((x, i, a) => a.length > 1) ? 1 : 0;" },
    { name: "find", body: "const xs = [1, 2]; return xs.find((x, i, a) => a.length > 1) ?? 0;" },
    { name: "findIndex", body: "const xs = [1, 2]; return xs.findIndex((x, i, a) => a.length > 1);" },
    {
      name: "reduce with a start value",
      body: "const xs = [1, 2]; return xs.reduce((s, x, i, a) => s + a.length, 0);",
    },
    {
      name: "reduce without a start value",
      body: "const xs = [1, 2]; return xs.reduce((s, x, i, a) => s + a.length);",
    },
    {
      name: "map, a rest parameter",
      body: "const xs = [1, 2]; return xs.map((x: number, ...rest: unknown[]) => x + rest.length)[1];",
    },
    {
      name: "map, a rest parameter the callback never reads",
      body: "const xs = [1, 2]; return xs.map((x: number, ...rest: unknown[]) => x)[1];",
    },
    {
      name: "map, an arrow held in a const whose annotation omits the parameter",
      body: "const cb: (x: number) => number = (x: number, i?: number, a?: number[]) => x + (a ? a.length : 100); return [1, 2].map(cb)[0];",
    },
    {
      name: "map on a readonly list",
      body: "const xs: readonly number[] = [1, 2]; return xs.map((x, i, a) => x + a.length)[0];",
    },
  ];
  for (const c of refused) {
    test(c.name, () => {
      expectDiagnostic(diagnosticsOf(sensor("number", c.body, c.above)), LoweringDiagCode.CallbackParameterNotPassed);
    });
  }

  test("callbacks declaring only the parameters the method passes run", () => {
    assert.equal(runNumber("const xs = [1, 2]; return xs.map((x, i) => x + i)[1];"), 3);
    assert.equal(runNumber("const xs = [1, 2]; return xs.reduce((s, x, i) => s + x + i, 0);"), 4);
    assert.equal(runNumber("const xs = [2, 1]; xs.sort((a, b) => a - b); return xs[0];"), 1);
    assert.equal(
      runNumber(
        "const xs = [1, 2]; return xs.map(f)[1];",
        "function f(x: number, i: number): number { return x + i; }"
      ),
      3
    );
  });

  test("a list parameter declared and never read runs", () => {
    assert.equal(runNumber("return [5, 6].map((x, i, _a) => x + i)[1];"), 7);
    assert.equal(
      runNumber("return [5, 6].map(f)[1];", "function f(x: number, i: number, a: number[]): number { return x + i; }"),
      7
    );
  });

  test("a callback of function type with no visible declaration runs", () => {
    const above = "function apply<T>(xs: T[], f: (x: T, i: number, a: T[]) => T): T[] { return xs.map(f); }";
    assert.equal(runNumber("return apply([1, 2], (x) => x * 2)[1];", above), 4);
  });
});

describe("a sort comparator declaring other than two parameters is refused", () => {
  const refused: { name: string; body: string; above?: string }[] = [
    { name: "no parameter", body: "const xs = [3, 1]; xs.sort(() => 0); return xs.length;" },
    { name: "one parameter", body: "const xs = [3, 1]; xs.sort((a) => -1); return xs.length;" },
    {
      name: "three parameters, by reference",
      body: "const xs = [3, 1]; xs.sort(cmp); return xs[0];",
      above: "function cmp(a: number, b: number, desc?: boolean): number { return desc ? b - a : a - b; }",
    },
  ];
  for (const c of refused) {
    test(c.name, () => {
      expectDiagnostic(diagnosticsOf(sensor("number", c.body, c.above)), LoweringDiagCode.SortComparatorParameterCount);
    });
  }

  test("a two-parameter comparator by reference runs", () => {
    assert.equal(
      runNumber(
        "const xs = [3, 1]; xs.sort(cmp); return xs[0];",
        "function cmp(a: number, b: number): number { return a - b; }"
      ),
      1
    );
  });
});

describe("a capturing nested function used before its declaration runs is refused", () => {
  const refused: { name: string; body: string }[] = [
    {
      name: "a direct call above the declaration",
      body: "let base = 3; const r = g(); function g() { return base + 1; } return r;",
    },
    {
      name: "a call in a nested block above the declaration",
      body: "let base = 3; let r = 0; if (base > 0) { r = g(); } function g() { return base + 1; } return r;",
    },
    {
      name: "a read as a value above the declaration",
      body: "let base = 3; const h = g; function g() { return base + 1; } return h();",
    },
    {
      name: "a reference from a capturing function declared above it",
      body: "let base = 3; function a() { return b() + base; } function b() { return base; } return a();",
    },
    {
      name: "a reference from an arrow created above it",
      body: "let base = 3; const c = () => b(); function b() { return base; } return c();",
    },
    {
      name: "a reference from a closure nested in an arrow created above it",
      body: "let base = 3; const c = () => { const d = () => b(); return d(); }; function b() { return base; } return c();",
    },
    {
      name: "a typeof test above the declaration",
      body: 'let base = 3; const k = typeof g === "function" ? 1 : 0; function g() { return base; } return k;',
    },
  ];
  for (const c of refused) {
    test(c.name, () => {
      expectDiagnostic(
        diagnosticsOf(sensor("number", c.body)),
        LoweringDiagCode.CapturingFunctionUsedBeforeDeclaration
      );
    });
  }

  test("a non-capturing function called above its declaration runs", () => {
    assert.equal(runNumber("const r = g(); function g() { return 4; } return r;"), 4);
  });

  test("a capturing function called below its declaration runs", () => {
    assert.equal(runNumber("let base = 3; function g() { return base + 1; } return g();"), 4);
  });

  test("an arrow created below the declaration calls it", () => {
    assert.equal(runNumber("let base = 3; function b() { return base; } const c = () => b(); return c();"), 3);
  });
});

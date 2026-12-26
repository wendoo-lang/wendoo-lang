/**
 * Calls whose argument count differs from the parameters their callee
 * declares, compiled through the project harness and run in the VM. The
 * model is TypeScript's, with nothing (the nil value) in place of
 * `undefined` and `null`, and one refusal:
 *
 * - A parameter the call leaves out is nothing, or takes its default. A
 *   direct call is made only to the function declaration its callee's name
 *   resolves to; any other name in scope, of any kind, is called as a
 *   function value. The direct call passes nothing for each parameter it
 *   leaves out, and an empty list for a rest parameter it gives no element; a
 *   spread placed before the rest parameter fills the parameters before it
 *   with its first elements and the rest list with the others.
 * - A call of a function value (a variable, a parameter, a field, a list or
 *   map element, a call's result, `f?.()`) may call a function that declares
 *   fewer or more parameters than the call gives: surplus arguments are
 *   dropped and missing ones are nothing (`CALL_INDIRECT_ARGS` in
 *   docs/specs/contracts/vm-contract.md).
 * - A parameter's default is evaluated in the function's own scope, in
 *   declaration order, whenever the parameter holds nothing: left out, given
 *   `undefined` or `null`, or given a value that is nothing at run time
 *   (docs/specs/absent-values.md).
 * - A parameter of an entry function after the context, a shaper's signal
 *   and the arguments-object position gets a local of its own holding
 *   nothing, its default, or for a rest parameter an empty list.
 * - An explicit `this` parameter of a function with a body, in any module, is
 *   refused with `ThisParameterNotSupported`.
 * - The refusal: a function value that takes a rest parameter at another
 *   position than the function type it is used as, or takes a single value at
 *   or after that type's rest position, is refused with
 *   `RestParameterMisaligned`.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { NativeType, type NumberValue, type Value } from "@wendoo/core/runtime";
import { expectDiagnostic } from "../testsupport/diag-coverage.js";
import {
  compileUserSource,
  compileUserSources,
  runUserSource,
  runUserSources,
} from "../testsupport/run-user-source.js";
import { CompileDiagCode, DescriptorDiagCode, LoweringDiagCode } from "./diag-codes.js";
import type { CompileDiagnostic } from "./types.js";

/** A number sensor whose onExecute body is `body`; `above` precedes the declaration. */
function sensor(body: string, above = ""): string {
  return `import { Sensor, type Context } from "wendoo";
${above}
export default Sensor({
  name: "call argument count probe",
  onExecute(ctx: Context): number {
    ${body}
  },
});
`;
}

/** Compile `source` clean, run its onExecute once, and return the number it returns. */
function runNumberSource(source: string): number {
  const outcome = runUserSource(source);
  assert.equal(outcome.kind, "value", `expected a value: ${JSON.stringify(outcome)}`);
  const value = (outcome as { value: Value | undefined }).value;
  assert.ok(value, "expected a return value");
  assert.equal(value.t, NativeType.Number, `expected a number, got ${JSON.stringify(value)}`);
  return (value as NumberValue).v;
}

function runNumber(body: string, above = ""): number {
  return runNumberSource(sensor(body, above));
}

/** TypeScript errors and compile diagnostics of `source`, in one list. */
function diagnosticsOf(source: string): CompileDiagnostic[] {
  const result = compileUserSource(source);
  return [...[...result.tsErrors.values()].flat(), ...(result.results.get("entry.ts")?.diagnostics ?? [])];
}

function expectRestMisaligned(body: string, above = ""): void {
  const diagnostics = diagnosticsOf(sensor(body, above));
  expectDiagnostic(diagnostics, LoweringDiagCode.RestParameterMisaligned);
  assert.equal(
    diagnostics.filter((d) => d.code === LoweringDiagCode.RestParameterMisaligned).length,
    1,
    `expected one diagnostic at the site, got ${JSON.stringify(diagnostics)}`
  );
}

function expectTypeScriptError(source: string): void {
  const codes = diagnosticsOf(source).map((d) => d.code);
  assert.ok(codes.includes(CompileDiagCode.TypeScriptError), `expected a TypeScript error, got ${codes.join(",")}`);
}

// Each callee answers 7 when its parameter is left out and the argument when it
// is given, so `c() + c(1) * 10` is 17 exactly when both calls behave.
const OPT = "(p?: number): number";
const DEF = "(p = 7): number";

describe("a call that leaves out an optional parameter, on each kind of callee", () => {
  test("a module-level function declaration", () => {
    assert.equal(runNumber("return f() + f(1) * 10;", `function f${OPT} { return p ?? 7; }`), 17);
  });

  test("a nested function declaration without captures", () => {
    assert.equal(runNumber(`function g${OPT} { return p ?? 7; }\n return g() + g(1) * 10;`), 17);
  });

  test("a nested function declaration with captures", () => {
    assert.equal(runNumber(`const base = 7;\n function g${OPT} { return p ?? base; }\n return g() + g(1) * 10;`), 17);
  });

  test("an arrow in a local const", () => {
    assert.equal(runNumber(`const g = ${OPT} => p ?? 7;\n return g() + g(1) * 10;`), 17);
  });

  test("an arrow that captures", () => {
    assert.equal(runNumber(`const base = 7;\n const g = ${OPT} => p ?? base;\n return g() + g(1) * 10;`), 17);
  });

  test("a function expression", () => {
    assert.equal(runNumber(`const g = function ${OPT} { return p ?? 7; };\n return g() + g(1) * 10;`), 17);
  });

  test("a module-level arrow", () => {
    assert.equal(runNumber("return g() + g(1) * 10;", `const g = ${OPT} => p ?? 7;`), 17);
  });

  test("a class method called on an instance", () => {
    assert.equal(
      runNumber("const c = new C();\n return c.m() + c.m(1) * 10;", `class C { m${OPT} { return p ?? 7; } }`),
      17
    );
  });

  test("a class method called through this", () => {
    assert.equal(
      runNumber(
        "return new C().n();",
        `class C { m${OPT} { return p ?? 7; } n(): number { return this.m() + this.m(1) * 10; } }`
      ),
      17
    );
  });

  test("a static method, called through the class and through this", () => {
    assert.equal(
      runNumber(
        "return C.m() + C.m(1) * 10 + C.n() * 100;",
        `class C { static m${OPT} { return p ?? 7; } static n(): number { return this.m(); } }`
      ),
      717
    );
  });

  test("a constructor through new", () => {
    assert.equal(
      runNumber(
        "return new C().v + new C(1).v * 10;",
        "class C { v: number; constructor(p?: number) { this.v = p ?? 7; } }"
      ),
      17
    );
  });

  test("an async function", () => {
    const above = "let out = 0;\nasync function f(p?: number): Promise<void> { out = p ?? 7; }";
    assert.equal(runNumber("f();\n const first = out;\n f(1);\n return first + out * 10;", above), 17);
  });

  test("a generic function", () => {
    assert.equal(
      runNumber('return f("a") + f("a", 1) * 10;', "function f<T>(x: T, p?: number): number { return p ?? 7; }"),
      17
    );
  });

  test("a recursive call", () => {
    assert.equal(
      runNumber(
        "return f(3);",
        "function f(n: number, step?: number): number { return n <= 0 ? 0 : 1 + f(n - (step ?? 1)); }"
      ),
      3
    );
  });

  test("a parenthesized callee and a non-null callee", () => {
    assert.equal(
      runNumber(
        `const g = ${OPT} => p ?? 7;\n return (f)() + f!(1) * 10 + (g)() * 100 + g!(1) * 1000;`,
        `function f${OPT} { return p ?? 7; }`
      ),
      1717
    );
  });
});

describe("a call that leaves out a default parameter, on each kind of callee", () => {
  test("a module-level function declaration", () => {
    assert.equal(runNumber("return f() + f(1) * 10;", `function f${DEF} { return p; }`), 17);
  });

  test("a nested function declaration without captures", () => {
    assert.equal(runNumber(`function g${DEF} { return p; }\n return g() + g(1) * 10;`), 17);
  });

  test("a nested function declaration with captures", () => {
    assert.equal(runNumber(`const base = 0;\n function g${DEF} { return p + base; }\n return g() + g(1) * 10;`), 17);
  });

  test("an arrow in a local const", () => {
    assert.equal(runNumber(`const g = ${DEF} => p;\n return g() + g(1) * 10;`), 17);
  });

  test("an arrow that captures", () => {
    assert.equal(runNumber(`const base = 0;\n const g = ${DEF} => p + base;\n return g() + g(1) * 10;`), 17);
  });

  test("a function expression", () => {
    assert.equal(runNumber(`const g = function ${DEF} { return p; };\n return g() + g(1) * 10;`), 17);
  });

  test("a module-level arrow", () => {
    assert.equal(runNumber("return g() + g(1) * 10;", `const g = ${DEF} => p;`), 17);
  });

  test("a class method called on an instance and through this", () => {
    assert.equal(
      runNumber(
        "const c = new C();\n return c.m() + c.m(1) * 10 + c.n() * 100;",
        `class C { m${DEF} { return p; } n(): number { return this.m(); } }`
      ),
      717
    );
  });

  test("a static method", () => {
    assert.equal(runNumber("return C.m() + C.m(1) * 10;", `class C { static m${DEF} { return p; } }`), 17);
  });

  test("a constructor through new", () => {
    assert.equal(
      runNumber("return new C().v + new C(1).v * 10;", "class C { v: number; constructor(p = 7) { this.v = p; } }"),
      17
    );
  });

  test("an async function", () => {
    const above = "let out = 0;\nasync function f(p = 7): Promise<void> { out = p; }";
    assert.equal(runNumber("f();\n const first = out;\n f(1);\n return first + out * 10;", above), 17);
  });

  test("a generic function", () => {
    assert.equal(runNumber('return f("a") + f("a", 1) * 10;', "function f<T>(x: T, p = 7): number { return p; }"), 17);
  });

  test("a recursive call", () => {
    assert.equal(
      runNumber("return f(3);", "function f(n: number, step = 1): number { return n <= 0 ? 0 : 1 + f(n - step); }"),
      3
    );
  });

  test("a System method, called through the binding and through this", () => {
    const above = `import { System } from "wendoo";
const Sys = System({
  name: "call argument count system",
  state: { k: 0 },
  m(p = 7): number { return p; },
  n(q?: number): number { return this.m() + (q ?? 0); },
});`;
    assert.equal(runNumber("return Sys.m() + Sys.m(1) * 10 + Sys.n() * 100;", above), 717);
  });
});

describe("a call of a function value through a function type of another parameter count", () => {
  test("a callback that ignores trailing parameters", () => {
    const above = "function apply(f: (a: number, b: number) => number): number { return f(1, 2); }";
    assert.equal(runNumber("return apply((a) => a * 10) + apply(() => 9);", above), 19);
  });

  test("a named function passed as such a callback", () => {
    const above = `function apply(f: (a: number, b: number) => number): number { return f(1, 2); }
function first(a: number): number { return a; }`;
    assert.equal(runNumber("return apply(first);", above), 1);
  });

  test("a function held in a typed variable", () => {
    assert.equal(runNumber("const g: (a: number, b: number) => number = (a) => a;\n return g(3, 4);"), 3);
  });

  test("a function held in a struct field", () => {
    assert.equal(
      runNumber(
        "const h: H = { f: (a) => a + 1 };\n return h.f(1, 2);",
        "interface H { f: (a: number, b: number) => number; }"
      ),
      2
    );
  });

  test("functions held in a list", () => {
    assert.equal(
      runNumber(
        "const fs: ((a: number, b: number) => number)[] = [(a) => a, () => 5];\n return fs[0](1, 2) + fs[1](1, 2);"
      ),
      6
    );
  });

  test("a function held as a map value", () => {
    assert.equal(
      runNumber(
        'const m = new Map<string, (a: number, b: number) => number>();\n m.set("k", (a) => a);\n return m.get("k")!(4, 5);'
      ),
      4
    );
  });

  test("a function given through a cast", () => {
    assert.equal(
      runNumber(
        "const g = f as (a: number, b: number) => number;\n return g(4, 5);",
        "function f(a: number): number { return a; }"
      ),
      4
    );
  });

  test("a callee with an optional or default parameter beyond what the type declares", () => {
    const above = "function apply(f: (a: number) => number): number { return f(1); }";
    assert.equal(
      runNumber("return apply((a, b?: number) => a + (b ?? 7)) + apply((a, b = 7) => a + b) * 10;", above),
      88
    );
  });

  test("a function type with an optional parameter, called without it", () => {
    assert.equal(runNumber("const g: (p?: number) => number = (p = 7) => p;\n return g() + g(1) * 10;"), 17);
  });

  test("a call's result", () => {
    const above = "function make(): (a: number, b: number) => number { return (a) => a; }";
    assert.equal(runNumber("return make()(3, 4);", above), 3);
  });

  test("a returned closure with an optional parameter", () => {
    const above = "function make(base: number): (p?: number) => number { return (p?: number) => p ?? base; }";
    assert.equal(runNumber("return make(7)() + make(7)(1) * 10;", above), 17);
  });

  test("an optional call", () => {
    assert.equal(
      runNumber(
        `const g: ((p?: number) => number) | undefined = ${OPT} => p ?? 7;\n return (g?.() ?? 0) + (g?.(1) ?? 0) * 10;`
      ),
      17
    );
  });

  test("an optional chain to a field holding a function", () => {
    assert.equal(
      runNumber(
        `const h: H | undefined = { f: ${OPT} => p ?? 7 };\n return (h?.f() ?? 0) + (h?.f(1) ?? 0) * 10;`,
        "interface H { f: (p?: number) => number; }"
      ),
      17
    );
  });

  test("an optional chain to a class method", () => {
    assert.equal(
      runNumber(
        "const c: C | undefined = new C();\n return (c?.m() ?? 0) + (c?.m(1) ?? 0) * 10;",
        `class C { m${OPT} { return p ?? 7; } }`
      ),
      17
    );
  });

  test("a sort comparator given through a function type of two parameters", () => {
    const above =
      "function smallest(cmp: (a: number, b: number) => number): number { const xs = [3, 1, 2]; xs.sort(cmp); return xs[0]; }";
    assert.equal(runNumber("return smallest((a) => 0);", above), 3);
  });

  test("a capturing nested function given where a wider type is expected", () => {
    const above = "function apply(f: (a: number, b: number) => number): number { return f(1, 2); }";
    assert.equal(
      runNumber("const base = 5;\n function g(a: number): number { return a + base; }\n return apply(g);", above),
      6
    );
  });
});

describe("parameter lists", () => {
  test("two optional parameters with one given", () => {
    assert.equal(
      runNumber("return f(5);", "function f(a?: number, b?: number): number { return (a ?? 1) * 10 + (b ?? 2); }"),
      52
    );
  });

  test("an optional parameter then a default", () => {
    assert.equal(runNumber("return f();", "function f(a?: number, b = 3): number { return (a ?? 1) * 10 + b; }"), 13);
  });

  test("a default that reads an earlier parameter", () => {
    assert.equal(
      runNumber("return f(3) + f(3, 1) * 10;", "function f(a: number, b = a * 2): number { return a + b; }"),
      9 + 40
    );
  });

  test("a default that calls a function", () => {
    assert.equal(
      runNumber("return f();", "function seven(): number { return 7; }\nfunction f(p = seven()): number { return p; }"),
      7
    );
  });

  test("a default that reads this", () => {
    assert.equal(
      runNumber("return new C().m() + new C().m(1) * 10;", "class C { k = 7; m(p = this.k): number { return p; } }"),
      17
    );
  });

  test("a default in a constructor that reads a field, whose initializer has not run yet", () => {
    assert.equal(
      runNumber(
        "return (new C().v ?? 2) + new C(1).v * 10;",
        "class C { k = 7; v: number; constructor(p = this.k) { this.v = p; } }"
      ),
      12
    );
  });

  test("a default that reads a captured variable, in an arrow and in a nested declaration", () => {
    assert.equal(
      runNumber(
        "const base = 7;\n const g = (p = base): number => p;\n function h(p = base): number { return p; }\n return g() + h() * 10;"
      ),
      77
    );
  });

  test("a default that reads a module-level variable", () => {
    assert.equal(runNumber("return f();", "const base = 7;\nfunction f(p = base): number { return p; }"), 7);
  });

  test("a default of a string type", () => {
    assert.equal(
      runNumber('return f().length + f("abc").length * 10;', 'function f(s = "hi"): string { return s; }'),
      32
    );
  });

  test("a default of a boolean type", () => {
    assert.equal(runNumber("return f() + f(false) * 10;", "function f(b = true): number { return b ? 1 : 2; }"), 21);
  });

  test("a default of a list type", () => {
    assert.equal(
      runNumber("return f() + f([1]) * 10;", "function f(xs: number[] = [1, 2, 3]): number { return xs.length; }"),
      13
    );
  });

  test("a default of a struct type", () => {
    assert.equal(
      runNumber(
        "return f() + f({ x: 1 }) * 10;",
        "interface P { x: number; }\nfunction f(p: P = { x: 4 }): number { return p.x; }"
      ),
      14
    );
  });

  test("a default of an enum type", () => {
    assert.equal(
      runNumber(
        "return f() + f(Mode.Stop) * 10;",
        "enum Mode { Stop = 0, Go = 2 }\nfunction f(m = Mode.Go): number { return m === Mode.Go ? 1 : 2; }"
      ),
      21
    );
  });

  test("a destructured object parameter with a default", () => {
    assert.equal(
      runNumber(
        "return f() + f({ a: 3, b: 4 }) * 100;",
        "interface AB { a: number; b: number; }\nfunction f({ a, b }: AB = { a: 1, b: 2 }): number { return a * 10 + b; }"
      ),
      3412
    );
  });

  test("a destructured parameter of a constructor, a setter and a static setter", () => {
    const above = `interface AB { a: number; b: number; }
class C {
  static s = 0;
  n: number;
  constructor({ a, b }: AB) { this.n = a * 10 + b; }
  get v(): AB { return { a: this.n, b: 0 }; }
  set v({ a, b }: AB) { this.n = a + b; }
  static get w(): AB { return { a: C.s, b: 0 }; }
  static set w({ a, b }: AB) { C.s = a * b; }
}`;
    assert.equal(
      runNumber(
        "const c = new C({ a: 3, b: 4 });\n const first = c.n;\n c.v = { a: 5, b: 6 };\n C.w = { a: 2, b: 3 };\n return first * 10000 + c.n * 100 + C.s;",
        above
      ),
      341106
    );
  });

  test("a destructured list parameter with a default, in an arrow", () => {
    assert.equal(
      runNumber("const g = ([a, b]: number[] = [1, 2]): number => a * 10 + b;\n return g() + g([3, 4]) * 100;"),
      3412
    );
  });

  test("a rest parameter alone", () => {
    assert.equal(
      runNumber("return f() + f(1, 2) * 10;", "function f(...ps: number[]): number { return ps.length; }"),
      20
    );
  });

  test("a rest parameter after a fixed parameter", () => {
    assert.equal(
      runNumber(
        "return f(5) + f(5, 1, 1) * 10;",
        "function f(a: number, ...ps: number[]): number { return a + ps.length; }"
      ),
      75
    );
  });

  test("a rest parameter after an optional parameter, the call giving neither", () => {
    assert.equal(
      runNumber(
        "return f() + f(2) * 100 + f(2, 1, 1) * 1000;",
        "function f(a?: number, ...ps: number[]): number { return (a ?? 1) * 10 + ps.length; }"
      ),
      10 + 2000 + 22000
    );
  });

  test("a rest parameter after an optional parameter on a method and a constructor", () => {
    const above = `class C {
  n: number;
  constructor(a?: number, ...ps: number[]) { this.n = (a ?? 1) * 10 + ps.length; }
  m(a?: number, ...ps: number[]): number { return (a ?? 1) * 10 + ps.length; }
}`;
    assert.equal(
      runNumber("const c = new C();\n return c.n + c.m() * 100 + new C(2, 1, 1).n * 10000;", above),
      10 + 1000 + 220000
    );
  });

  test("an optional parameter given undefined", () => {
    assert.equal(runNumber("return f(undefined);", `function f${OPT} { return p ?? 7; }`), 7);
  });

  test("a default parameter given undefined", () => {
    assert.equal(runNumber("return f(undefined) + f(1) * 10;", `function f${DEF} { return p; }`), 17);
  });

  test("a default parameter given a value that may be undefined", () => {
    const above = `function pick(b: boolean): number | undefined { return b ? 1 : undefined; }
function f${DEF} { return p; }`;
    assert.equal(runNumber("return f(pick(false)) + f(pick(true)) * 10;", above), 17);
  });

  // docs/specs/absent-values.md: arithmetic that divides by zero gives
  // nothing, so `5 / 0` is nothing at run time behind its number type, and a
  // default applies to nothing. TypeScript would pass Infinity and answer it.
  test("a default parameter given a value that is nothing at run time", () => {
    assert.equal(runNumber("return f(5 / 0);", `function f${DEF} { return p; }`), 7);
  });

  // docs/specs/absent-values.md: `null` is nothing, as `undefined` is, so a
  // default applies to it; TypeScript passes `null` and the body answers -1.
  test("a default parameter given null", () => {
    assert.equal(
      runNumber(
        "return f(null) + f(3) * 10;",
        "function f(a: number | null = 5): number { return a === null ? -1 : a; }"
      ),
      35
    );
  });

  test("a default parameter of a callback given to a list method", () => {
    assert.equal(runNumber("return [10, 20].map((v, i = 5) => v + i)[1];"), 21);
  });
});

describe("entry functions, accessors and list callbacks", () => {
  test("a list callback reading a defaulted parameter its method does not pass is refused", () => {
    const diagnostics = diagnosticsOf(sensor("return [10, 20].map((v, i, k: number[] = [5]) => v + k[0])[1];"));
    expectDiagnostic(diagnostics, LoweringDiagCode.CallbackParameterNotPassed);
  });

  test("a setter parameter with a default is a TypeScript error", () => {
    expectTypeScriptError(
      sensor("return 0;", "class C { k = 0; set v(p = 3) { this.k = p; } get v(): number { return this.k; } }")
    );
  });

  test("a setter parameter that is optional is a TypeScript error", () => {
    expectTypeScriptError(
      sensor(
        "return 0;",
        "class C { k = 0; set v(p?: number) { this.k = p ?? 0; } get v(): number { return this.k; } }"
      )
    );
  });

  test("onExecute declaring a defaulted parameter after its arguments object", () => {
    const source = `import { Sensor, type Context } from "wendoo";
export default Sensor({
  name: "call argument count probe",
  onExecute(ctx: Context, args: {}, extra = 7): number {
    return extra;
  },
});
`;
    assert.equal(runNumberSource(source), 7);
  });

  test("onPageEntered declaring a defaulted parameter after its context", () => {
    const source = `import { Sensor, type Context } from "wendoo";
let start = 0;
export default Sensor({
  name: "call argument count probe",
  onPageEntered(ctx: Context, first = 7): void {
    start = first;
  },
  onExecute(ctx: Context): number {
    return start;
  },
});
`;
    assert.equal(runNumberSource(source), 7);
  });

  test("onPageExited declaring a defaulted parameter after its context compiles clean", () => {
    const source = `import { Sensor, type Context } from "wendoo";
let last = 0;
export default Sensor({
  name: "call argument count probe",
  onPageExited(ctx: Context, mark = 7): void {
    last = mark;
  },
  onExecute(ctx: Context): number {
    return last;
  },
});
`;
    assert.deepEqual(diagnosticsOf(source), []);
  });

  test("a conversion's convert declaring a parameter after its value is refused", () => {
    const source = `import { BufferType, Conversion, NumberType } from "wendoo";
export default Conversion({
  from: NumberType,
  to: BufferType,
  cost: 2,
  convert(value: number, extra = 1): Buffer {
    return Buffer.from([value, extra]);
  },
});
`;
    const codes = diagnosticsOf(source).map((d) => d.code);
    assert.ok(codes.includes(DescriptorDiagCode.ConversionConvertParamCount), `got ${codes.join(",")}`);
  });

  test("a shaper's onSignal declaring a defaulted parameter after its arguments object compiles clean", () => {
    const source = `import { Shaper, type Context } from "wendoo";
export default Shaper({
  name: "call argument count shaper",
  onSignal(ctx: Context, signal: boolean, args: {}, flip = true): boolean {
    return flip ? !signal : signal;
  },
});
`;
    assert.deepEqual(diagnosticsOf(source), []);
  });
});

describe("a function value taking a rest parameter, or a single value, where the function type it is used as has another", () => {
  const TWO = "(a: number, b: number) => number";
  const REST = "(...ps: number[]) => number";

  test("an arrow in an annotated initializer", () => {
    expectRestMisaligned(`const f: ${TWO} = (...ps: number[]) => ps.length;\n return f(1, 2);`);
  });

  test("a function without a rest parameter where the type has one", () => {
    expectRestMisaligned(`const f: ${REST} = (a: number, b: number) => a + b;\n return f(1, 2);`);
  });

  test("an arrow argument", () => {
    expectRestMisaligned(
      "return apply((...ps: number[]) => ps.length);",
      `function apply(f: ${TWO}): number { return f(1, 2); }`
    );
  });

  test("an identifier argument naming a function declaration", () => {
    expectRestMisaligned(
      "return apply(count);",
      `function apply(f: ${TWO}): number { return f(1, 2); }\nfunction count(...ps: number[]): number { return ps.length; }`
    );
  });

  test("an identifier argument naming a variable", () => {
    expectRestMisaligned(
      `const g: ${REST} = (...ps: number[]) => ps.length;\n return apply(g);`,
      `function apply(f: ${TWO}): number { return f(1, 2); }`
    );
  });

  test("a method passed as an argument", () => {
    expectRestMisaligned(
      "return apply(new C().m);",
      `function apply(f: ${TWO}): number { return f(1, 2); }\nclass C { m(...ps: number[]): number { return ps.length; } }`
    );
  });

  test("a return", () => {
    expectRestMisaligned("return make()(1, 2);", `function make(): ${TWO} { return (...ps: number[]) => ps.length; }`);
  });

  test("an assignment", () => {
    expectRestMisaligned(`let f: ${TWO} = (a, b) => a;\n f = (...ps: number[]) => ps.length;\n return f(1, 2);`);
  });

  test("a cast", () => {
    expectRestMisaligned(`const f = ((...ps: number[]) => ps.length) as ${TWO};\n return f(1, 2);`);
  });

  test("an object-literal property", () => {
    expectRestMisaligned(
      "const h: H = { f: (...ps: number[]) => ps.length };\n return h.f(1, 2);",
      `interface H { f: ${TWO}; }`
    );
  });

  test("an array element", () => {
    expectRestMisaligned(`const fs: (${TWO})[] = [(...ps: number[]) => ps.length];\n return fs[0](1, 2);`);
  });

  test("a branch of a conditional", () => {
    expectRestMisaligned(
      `const pick = (b: boolean): ${TWO} => (b ? (a, c) => a : (...ps: number[]) => ps.length);\n return pick(false)(1, 2);`
    );
  });

  test("a default parameter value", () => {
    expectRestMisaligned(
      "return apply();",
      `function apply(f: ${TWO} = (...ps: number[]) => ps.length): number { return f(1, 2); }`
    );
  });

  test("a nullable target", () => {
    expectRestMisaligned(`const f: (${TWO}) | undefined = (...ps: number[]) => ps.length;\n return f?.(1, 2) ?? 0;`);
  });

  test("a fixed function given to a parameter typed by a type parameter with a rest constraint", () => {
    expectRestMisaligned(
      "return timed((a: number, b: number) => a + b);",
      "function timed<F extends (...args: number[]) => number>(fn: F): number { return fn(3, 4); }"
    );
  });

  test("a fixed function where the type's rest parameter is a tuple", () => {
    expectRestMisaligned(
      "return f((a, b) => a + b);",
      "function f(cb: (...args: [number, number]) => number): number { return cb(1, 2); }"
    );
  });

  test("the same rest index on both sides runs", () => {
    assert.equal(
      runNumber(
        `const f: (a: number, ...ps: number[]) => number = (a, ...qs: number[]) => a + qs.length;\n return f(5, 1, 1);`
      ),
      7
    );
  });

  test("a parameterless function where a rest type is expected runs", () => {
    assert.equal(runNumber(`const f: ${REST} = () => 9;\n return f(1, 2);`), 9);
  });

  test("a function with no parameter at or after the rest index runs", () => {
    assert.equal(runNumber("const f: (a: number, ...ps: number[]) => number = (a) => a;\n return f(4, 1, 1);"), 4);
  });

  test("a rest-typed function value called with no element and with several runs", () => {
    assert.equal(runNumber(`const f: ${REST} = (...qs: number[]) => qs.length;\n return f() + f(1, 2, 3) * 10;`), 30);
  });
});

// A name in scope that is not the module function of that name (a parameter, a
// local, a loop variable, a destructured name) is the callee: TypeScript's
// scoping, whatever the module declares.
describe("a call through a name that shadows a module function", () => {
  const TWICE = "function twice(a: number): number { return a * 2; }";

  test("a parameter", () => {
    const above = `${TWICE}\nfunction use(twice: (x: number) => number): number { return twice(5); }`;
    assert.equal(runNumber("return use((x) => x + 1);", above), 6);
  });

  test("a parameter whose function declares another parameter count", () => {
    const above = `function twice(a: number, b = 2): number { return a * b; }
function use(twice: (x: number) => number): number { return twice(5); }`;
    assert.equal(runNumber("return use((x) => x + 1);", above), 6);
  });

  test("a local const holding an arrow", () => {
    assert.equal(runNumber("const twice = (x: number): number => x + 1;\n return twice(5);", TWICE), 6);
  });

  test("a local let assigned a function", () => {
    assert.equal(
      runNumber("let twice = (x: number): number => x + 1;\n twice = (x) => x + 3;\n return twice(5);", TWICE),
      8
    );
  });

  test("a nested function declaration", () => {
    assert.equal(runNumber("function twice(x: number): number { return x + 1; }\n return twice(5);", TWICE), 6);
  });

  test("a module function called from a function lowered after one that nests a namesake", () => {
    const above = `${TWICE}
function outer(): number { function twice(x: number): number { return x + 1; } return twice(5); }
function later(): number { return twice(5); }`;
    assert.equal(runNumber("return outer() * 100 + later();", above), 610);
  });

  test("a loop variable", () => {
    const body =
      "const fs = [(x: number): number => x + 1];\n let r = 0;\n for (const twice of fs) { r = twice(5); }\n return r;";
    assert.equal(runNumber(body, TWICE), 6);
  });

  test("a destructured name", () => {
    const above = `${TWICE}\ninterface H { twice: (x: number) => number; }`;
    assert.equal(
      runNumber("const h: H = { twice: (x) => x + 1 };\n const { twice } = h;\n return twice(5);", above),
      6
    );
  });

  test("a local in a block", () => {
    assert.equal(
      runNumber(
        "let r = 0;\n { const twice = (x: number): number => x + 1; r = twice(5); }\n return r + twice(5) * 100;",
        TWICE
      ),
      1006
    );
  });

  test("a nested function reading a local named like a module function", () => {
    const body =
      "const twice = (x: number): number => x + 1;\n function g(): number { return twice(5); }\n return g();";
    assert.equal(runNumber(body, TWICE), 6);
  });

  test("a local named like a module function, read as a value", () => {
    const body = "const twice = (x: number): number => x + 1;\n const f = twice;\n return f(5);";
    assert.equal(runNumber(body, TWICE), 6);
  });
});

describe("a spread argument placed before the rest parameter", () => {
  test("a spread at the first parameter, which has a default, then the rest", () => {
    const above = "function g(a = 1, ...rest: number[]): number { return a + rest.length * 1000; }";
    assert.equal(runNumber("const xs = [7, 8];\n return g(...xs);", above), 1007);
  });

  test("a spread after a fixed argument, at an optional parameter, then the rest", () => {
    const above =
      "function f(a: number, b?: number, ...rest: number[]): number { return a + (b ?? 0) * 10 + rest.length * 1000; }";
    assert.equal(runNumber("const xs = [7, 8];\n return f(1, ...xs);", above), 1071);
  });

  test("a spread shorter than the parameters before the rest leaves them nothing, or their default", () => {
    const above = "function g(a = 1, b = 2, ...rest: number[]): number { return a * 100 + b * 10 + rest.length; }";
    assert.equal(runNumber("const xs: number[] = [5];\n return g(...xs);", above), 520);
  });
});

describe("an entry function's own rest parameter holds an empty list", () => {
  test("onExecute", () => {
    const source = `import { Sensor, type Context } from "wendoo";
export default Sensor({
  name: "call argument count probe",
  onExecute(ctx: Context, args: {}, ...rest: number[]): number {
    return rest.length + 7;
  },
});
`;
    assert.equal(runNumberSource(source), 7);
  });

  test("onPageEntered", () => {
    const source = `import { Sensor, type Context } from "wendoo";
let start = 0;
export default Sensor({
  name: "call argument count probe",
  onPageEntered(ctx: Context, ...rest: number[]): void {
    start = rest.length + 7;
  },
  onExecute(ctx: Context): number {
    return start;
  },
});
`;
    assert.equal(runNumberSource(source), 7);
  });

  test("onPageExited and a shaper's onSignal compile clean", () => {
    const exited = `import { Sensor, type Context } from "wendoo";
let last = 0;
export default Sensor({
  name: "call argument count probe",
  onPageExited(ctx: Context, ...rest: number[]): void {
    last = rest.length;
  },
  onExecute(ctx: Context): number {
    return last;
  },
});
`;
    const signal = `import { Shaper, type Context } from "wendoo";
export default Shaper({
  name: "call argument count shaper",
  onSignal(ctx: Context, signal: boolean, args: {}, ...rest: number[]): boolean {
    return rest.length === 0 ? !signal : signal;
  },
});
`;
    assert.deepEqual(diagnosticsOf(exited), []);
    assert.deepEqual(diagnosticsOf(signal), []);
  });
});

describe("an explicit this parameter is refused", () => {
  const cases: [string, string, string][] = [
    ["a function declaration", "return f();", "function f(this: void, p?: number): number { return p ?? 7; }"],
    ["a nested function declaration", "function f(this: void): number { return 7; }\n return f();", ""],
    ["a function expression", "const f = function (this: void): number { return 7; };\n return f();", ""],
    ["a class method", "return new C().m();", "class C { m(this: C): number { return 7; } }"],
    ["a static method", "return C.m();", "class C { static m(this: void): number { return 7; } }"],
    [
      "a System method",
      "return Sys.m();",
      'import { System } from "wendoo";\nconst Sys = System({ name: "this parameter system", state: { k: 0 }, m(this: { k: number }): number { return 7; } });',
    ],
  ];
  for (const [kind, body, above] of cases) {
    test(kind, () => {
      const diagnostics = diagnosticsOf(sensor(body, above));
      expectDiagnostic(diagnostics, LoweringDiagCode.ThisParameterNotSupported);
      assert.equal(diagnostics.filter((d) => d.code === LoweringDiagCode.ThisParameterNotSupported).length, 1);
    });
  }

  test("a this parameter in a function type, which declares no runtime parameter, runs", () => {
    const above = "function apply(f: (this: void, p?: number) => number): number { return f(); }";
    assert.equal(runNumber("return apply((p?: number) => p ?? 7);", above), 7);
  });
});

describe("a sensor without declared arguments whose onExecute defaults its second parameter", () => {
  // The second parameter is the arguments object, which has the type `{}` for a
  // sensor with no declared arguments; it is not assignable to the return type
  // `number`.
  test("is a TypeScript error", () => {
    expectTypeScriptError(`import { Sensor, type Context } from "wendoo";
export default Sensor({
  name: "call argument count probe",
  onExecute(ctx: Context, extra = 7): number {
    return extra;
  },
});
`);
  });
});

/** Compile `files` (with `entry.ts` the entry), run its onExecute once, and return the number it returns. */
function runNumberFiles(files: Record<string, string>): number {
  const outcome = runUserSources(files);
  assert.equal(outcome.kind, "value", `expected a value: ${JSON.stringify(outcome)}`);
  const value = (outcome as { value: Value | undefined }).value;
  assert.ok(value, "expected a return value");
  assert.equal(value.t, NativeType.Number, `expected a number, got ${JSON.stringify(value)}`);
  return (value as NumberValue).v;
}

describe("a default in an imported module sees what the function's body sees", () => {
  test("a private constant of the module", () => {
    const lib = "const base = 8;\nexport function f(p = base): number { return p; }\n";
    assert.equal(runNumberFiles({ "lib.ts": lib, "entry.ts": sensor("return f();", 'import { f } from "./lib";') }), 8);
  });

  test("a private function of the module", () => {
    const lib = "function g(): number { return 9; }\nexport function f(p = g()): number { return p; }\n";
    assert.equal(runNumberFiles({ "lib.ts": lib, "entry.ts": sensor("return f();", 'import { f } from "./lib";') }), 9);
  });

  test("a private function the exported one calls, whose own default reads a private constant", () => {
    const lib =
      "const base = 8;\nfunction g(p = base): number { return p; }\nexport function f(): number { return g(); }\n";
    assert.equal(runNumberFiles({ "lib.ts": lib, "entry.ts": sensor("return f();", 'import { f } from "./lib";') }), 8);
  });

  test("a method of an imported System", () => {
    const lib = `import { System } from "wendoo";
const base = 8;
export const Sys = System({ name: "imported default system", state: { k: 0 }, m(p = base): number { return p; } });
`;
    assert.equal(
      runNumberFiles({ "lib.ts": lib, "entry.ts": sensor("return Sys.m();", 'import { Sys } from "./lib";') }),
      8
    );
  });

  test("a function a System in the entry module calls, whose default reads a module constant", () => {
    const above = `import { System } from "wendoo";
const base = 8;
function g(p = base): number { return p; }
const Sys = System({ name: "co-located default system", state: { k: 0 }, m(): number { return g(); } });`;
    assert.equal(runNumber("return Sys.m();", above), 8);
  });
});

describe("the interaction sweep: declaration order, parameter types, function types and modules", () => {
  test("a function with a default and one with an optional parameter, declared below their caller", () => {
    const below = "function f(p = 7): number { return p; }\nfunction g(p?: number): number { return p ?? 7; }";
    const source = `import { Sensor, type Context } from "wendoo";
export default Sensor({
  name: "call argument count probe",
  onExecute(ctx: Context): number {
    return f() + g() * 10;
  },
});
${below}
`;
    assert.equal(runNumberSource(source), 77);
  });

  test("a class declared below its use, with a defaulted method and constructor", () => {
    const source = `import { Sensor, type Context } from "wendoo";
export default Sensor({
  name: "call argument count probe",
  onExecute(ctx: Context): number {
    return new C().m() + new C(1).m() * 10;
  },
});
class C { k: number; constructor(k = 7) { this.k = k; } m(p = 0): number { return this.k + p; } }
`;
    assert.equal(runNumberSource(source), 17);
  });

  test("a default of a class instance", () => {
    assert.equal(runNumber("return f();", "class P { x = 7; }\nfunction f(p: P = new P()): number { return p.x; }"), 7);
  });

  test("a default of an interface and of a type alias, given an object literal", () => {
    const above = `interface I { x: number; }
type T = { y: number };
function f(p: I = { x: 7 }, q: T = { y: 3 }): number { return p.x * 10 + q.y; }`;
    assert.equal(runNumber("return f();", above), 73);
  });

  test("a default of a StructType instance", () => {
    const above = `import { NumberType, StructType, type StructOf } from "wendoo";
const Pos = StructType({ name: "call argument count pos", fields: { x: NumberType } });
type Pos = StructOf<typeof Pos>;
function f(p: Pos = Pos({ x: 5 })): number { return p.x; }`;
    assert.equal(runNumber("return f();", above), 5);
  });

  test("a default of a union type and of a map", () => {
    const above = `function f(p: number | string = 7): number { return typeof p === "number" ? p : 0; }
function g(m: Map<string, number> = new Map([["a", 3]])): number { return m.get("a") ?? 0; }`;
    assert.equal(runNumber("return f() * 10 + g();", above), 73);
  });

  test("an optional parameter of a class type and of a StructType type, left out", () => {
    const above = `import { NumberType, StructType, type StructOf } from "wendoo";
const Pos = StructType({ name: "call argument count optional pos", fields: { x: NumberType } });
type Pos = StructOf<typeof Pos>;
class P { x = 2; }
function f(p?: P, q?: Pos): number { return (p ? p.x : 7) * 10 + (q ? q.x : 3); }`;
    assert.equal(runNumber("return f();", above), 73);
  });

  test("a function value typed by a type alias, held in an interface field and a class field, called with another count", () => {
    const above = `type Two = (a: number, b: number) => number;
interface H { f: Two; }
class K { g: Two = (a) => a * 10; }`;
    assert.equal(runNumber("const h: H = { f: (a) => a };\n return h.f(3, 4) + new K().g(5, 6);", above), 53);
  });

  test("an imported class's defaulted method and constructor with an optional parameter", () => {
    const lib =
      "export class C { k: number; constructor(k?: number) { this.k = k ?? 7; } m(p = 1): number { return this.k * p; } }\n";
    const entry = sensor("return new C().m() + new C(2).m(5) * 100;", 'import { C } from "./lib";');
    assert.equal(runNumberFiles({ "lib.ts": lib, "entry.ts": entry }), 1007);
  });

  test("an imported function taking a callback, given a function that declares fewer parameters", () => {
    const lib = "export function apply(f: (a: number, b: number) => number): number { return f(3, 4); }\n";
    const entry = sensor("return apply((a) => a * 10);", 'import { apply } from "./lib";');
    assert.equal(runNumberFiles({ "lib.ts": lib, "entry.ts": entry }), 30);
  });

  test("a defaulted function of the entry module given to an imported function that calls it with no argument", () => {
    const lib = "export function call(f: () => number): number { return f(); }\n";
    const entry = sensor(
      "return call(seven);",
      'import { call } from "./lib";\nfunction seven(p = 7): number { return p; }'
    );
    assert.equal(runNumberFiles({ "lib.ts": lib, "entry.ts": entry }), 7);
  });

  test("an aliased import of a function with a default", () => {
    const lib = "export function f(p = 7): number { return p; }\n";
    const entry = sensor("return g() + g(1) * 10;", 'import { f as g } from "./lib";');
    assert.equal(runNumberFiles({ "lib.ts": lib, "entry.ts": entry }), 17);
  });

  test("a local and a parameter named like an imported function are the callee", () => {
    const lib = "export function twice(a: number): number { return a * 2; }\n";
    const above =
      'import { twice } from "./lib";\nfunction use(twice: (x: number) => number): number { return twice(5); }';
    const entry = sensor(
      "const local = (): number => { const twice = (x: number): number => x + 3; return twice(5); };\n return use((x) => x + 1) * 100 + local();",
      above
    );
    assert.equal(runNumberFiles({ "lib.ts": lib, "entry.ts": entry }), 608);
  });
});

describe("a this parameter in an imported module is refused", () => {
  test("an imported function declaring one", () => {
    const lib = "export function f(this: void, p?: number): number { return p ?? 7; }\n";
    const result = compileUserSources({
      "lib.ts": lib,
      "entry.ts": sensor("return f();", 'import { f } from "./lib";'),
    });
    const diagnostics = [...(result.results.get("entry.ts")?.diagnostics ?? [])];
    expectDiagnostic(diagnostics, LoweringDiagCode.ThisParameterNotSupported);
    assert.equal(diagnostics.filter((d) => d.code === LoweringDiagCode.ThisParameterNotSupported).length, 1);
  });
});

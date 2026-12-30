/**
 * The statements at the module level of a tile's source file.
 *
 * The function `<module-init>` runs once for each call site of the tile, before the tile does.
 * It takes the top-level statements of the entry file in source order: a variable statement
 * stores its initializers, a class declaration sets its static fields, and any other statement
 * that is code runs as in a function body. A declaration of a function or a type, an import, an
 * export, an empty statement and a directive are no code.
 *
 * A case is the module-level text above the tile, the body of the tile, which reads what the
 * text did, and what the tile gives. Each expected value is TypeScript's, except in two groups:
 * the tests titled as a limit, where a comment or the title has TypeScript's value, and the tests
 * of "a module-level statement runs once for each call site", whose values follow from one run
 * for each call site, where TypeScript runs a module once.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { mkNumberValue, NativeType } from "@wendoo/core/runtime";
import { RowHost } from "../testsupport/compare/host-services.js";
import { filesOf, type Row } from "../testsupport/compare/row.js";
import { runRow } from "../testsupport/compare/run-row.js";
import { jsValueOf, valueText } from "../testsupport/compare/value-text.js";
import { type CompiledEntry, compileEntry, mkUserSourceHost, runProgram } from "../testsupport/run-user-source.js";
import { LoweringDiagCode, ValidatorDiagCode } from "./diag-codes.js";
import type { UserAuthoredProgram } from "./types.js";

const rowHost = new RowHost([]);
const host = mkUserSourceHost((services) => rowHost.register(services));

type Source = Pick<Row, "above" | "body" | "files">;

function compile(source: Source): CompiledEntry {
  return compileEntry(filesOf({ title: "module level", ...source }), host);
}

/** The program of `source`, whose compile reports nothing. */
function programOf(source: Source): UserAuthoredProgram {
  const compiled = compile(source);
  assert.ok(compiled.kind === "program", JSON.stringify(compiled));
  assert.deepEqual(compiled.diagnostics, []);
  return compiled.program;
}

/** The number the tile gives when it is called once. */
function run(source: Source): number {
  const outcome = runProgram(programOf(source), { host });
  assert.ok(outcome.kind === "value", JSON.stringify(outcome));
  assert.ok(outcome.value?.t === NativeType.Number, JSON.stringify(outcome));
  return outcome.value.v;
}

/** The distinct codes the compile of `source` is refused with. */
function refusedWith(source: Source): number[] {
  const compiled = compile(source);
  assert.ok(compiled.kind === "diagnostics", JSON.stringify(compiled));
  return [...new Set(compiled.diagnostics.map(({ code }) => code))];
}

/** The module-level text, the body of the tile, and what the tile gives. */
type Case = readonly [above: string, body: string, gives: number];

function gives(cases: Readonly<Record<string, Case>>): void {
  for (const [title, [above, body, expected]] of Object.entries(cases)) {
    test(title, () => {
      assert.equal(run({ above, body }), expected);
    });
  }
}

describe("a statement at module level that stores runs", () => {
  gives({
    "an assignment": ["let a = 1; a = 5;", "return a;", 5],
    "`+=`": ["let a = 1; a += 4;", "return a;", 5],
    "`++`": ["let a = 1; a++;", "return a;", 2],
    "`??=` on a variable that holds nothing": ["let a: number | undefined; a ??= 4;", "return a ?? -1;", 4],
    "`??=` on a variable that holds a value": ["let a: number | undefined = 2; a ??= 4;", "return a ?? -1;", 2],
    "a store to a field": ["const o = { x: 1 }; o.x = 5;", "return o.x;", 5],
    "a store to a field of a field": [
      "interface P { x: number } interface O { p: P } const o: O = { p: { x: 1 } }; o.p.x = 5;",
      "return o.p.x;",
      5,
    ],
    "a store to a list element": ["const xs = [1, 2]; xs[0] = 7;", "return xs[0] * 10 + xs[1];", 72],
    "a store to a record": ['const r: Record<string, number> = {}; r["k"] = 6;', 'return r["k"] ?? -1;', 6],
    "`set` of a map": ['const m = new Map<string, number>(); m.set("a", 4);', 'return m.get("a") ?? -1;', 4],
    "a store to a static field": ["class K { static n = 1; } K.n = 5;", "return K.n;", 5],
  });
});

describe("a call at module level runs", () => {
  gives({
    "of a function": ["let a = 1; function bump(): void { a += 1; } bump();", "return a;", 2],
    "of a function, twice": ["let a = 1; function bump(): void { a += 1; } bump(); bump();", "return a;", 3],
    "of an arrow": ["let a = 1; const bump = (): void => { a += 1; }; bump();", "return a;", 2],
    "of a method of an object": [
      "class C { n = 1; bump(): void { this.n += 1; } } const c = new C(); c.bump();",
      "return c.n;",
      2,
    ],
    "of a static method": ["class K { static n = 1; static bump(): void { K.n += 1; } } K.bump();", "return K.n;", 2],
    "of a function declared in a block, before and after its declaration": [
      "let a = 0; { a += f(); function f(): number { return 3; } a += f(); }",
      "return a;",
      6,
    ],
    "of `push`": ["const xs = [1]; xs.push(3);", "return xs.length * 10 + xs[xs.length - 1];", 23],
    "of a function expression where it is written": ["let a = 1; (() => { a = 4; })();", "return a;", 4],
  });
});

describe("a control-flow statement at module level runs", () => {
  gives({
    "`if`, taken": ["let a = 1; if (a > 0) { a = 9; }", "return a;", 9],
    "`if`, not taken": ["let a = 1; if (a > 5) { a = 9; }", "return a;", 1],
    "`if` with `else`, taken": ["let a = 1; if (a > 0) { a = 9; } else { a = 3; }", "return a;", 9],
    "`if` with `else`, not taken": ["let a = 1; if (a > 5) { a = 9; } else { a = 3; }", "return a;", 3],
    "`for`": ["let a = 0; for (let i = 0; i < 4; i += 1) { a += i; }", "return a;", 6],
    "`for` with `continue` and `break`": [
      "let a = 0; for (let i = 0; i < 9; i += 1) { if (i === 1) continue; if (i === 4) break; a += i; }",
      "return a;",
      5,
    ],
    "`for`-`of`": ["let a = 0; for (const x of [1, 2, 3]) { a += x; }", "return a;", 6],
    "`for`-`in`": [
      "interface P { x: number; y: number } let a = 0; const o: P = { x: 1, y: 2 }; for (const k in o) { a += k.length; }",
      "return a;",
      2,
    ],
    "`while`": ["let a = 0; while (a < 3) { a += 1; }", "return a;", 3],
    "`do`-`while`": ["let a = 5; do { a += 1; } while (a < 3);", "return a;", 6],
    "`switch`, a case": ["let a = 1; switch (a) { case 1: a = 8; break; default: a = 2; }", "return a;", 8],
    "`switch`, the default": ["let a = 4; switch (a) { case 1: a = 8; break; default: a = 2; }", "return a;", 2],
    "a block with a local of its own": ["let a = 1; { const t = 5; a = t + 1; }", "return a;", 6],
    "a block whose local has the name of a module variable": [
      "let a = 1; let b = 0; { const a = 5; b = a; }",
      "return a * 10 + b;",
      15,
    ],
  });
});

describe("module-level statements run in source order", () => {
  gives({
    "a later `const` reads what a statement stored": ["let a = 1; a = 5; const b = a + 1;", "return b;", 6],
    "an earlier `const` reads the value before the statement": [
      "let a = 1; const b = a + 1; a = 5;",
      "return b * 10 + a;",
      25,
    ],
    "a static field's initializer reads what a statement stored": [
      "let a = 1; a = 5; class K { static n = a + 1; }",
      "return K.n;",
      6,
    ],
    "a variable reads a static field of a class above it": [
      "class K { static n = 3; } const a = K.n + 1;",
      "return a;",
      4,
    ],
    "a variable reads a static field after a store to it": [
      "class K { static n = 1; } K.n = 9; const b = K.n + 1;",
      "return b;",
      10,
    ],
    "a static field reads one of a class above it": [
      "class A { static n = 1; } A.n = 4; class B { static m = A.n + 1; }",
      "return B.m;",
      5,
    ],
    "a statement calls a function declared below it": [
      "let a = 1; bump(); function bump(): void { a += 1; }",
      "return a;",
      2,
    ],
  });

  test("an entry variable reads a static field of an imported class", () => {
    const source = {
      above: 'import { K } from "./helper"; let a = K.n + 1; a += 1;',
      body: "return a;",
      files: { "helper.ts": "export class K { static n = 3; }" },
    };
    assert.equal(run(source), 5);
  });

  test("a variable of an imported module reads a static field of a class above it there", () => {
    const source = {
      above: 'import { r } from "./helper";',
      body: "return r ?? -1;",
      files: { "helper.ts": "export class K { static n = 3; } export const r = K.n;" },
    };
    assert.equal(run(source), 3);
  });

  test("a static field of an entry class reads one of an imported class", () => {
    const source = {
      above: 'import { A } from "./helper"; class B { static m = A.n + 1; }',
      body: "return B.m;",
      files: { "helper.ts": "export class A { static n = 3; }" },
    };
    assert.equal(run(source), 4);
  });
});

describe("a static field with no initializer is nothing", () => {
  // The variable is below the class, so it reads the field after the class has set it.
  gives({
    "of a number": ["class K { static v: number; } const r = K.v ?? 9;", "return r * 10 + (K.v ?? 9);", 99],
    "of a text": [
      'class K { static v: string; } const r = K.v ?? "ab";',
      'return r.length * 10 + (K.v ?? "abc").length;',
      23,
    ],
    "of a boolean": [
      "class K { static v: boolean; } const r = K.v ?? true;",
      "return (r ? 10 : 0) + ((K.v ?? true) ? 1 : 0);",
      11,
    ],
  });
});

/** A tile that gives `a`, written between `above` and `below`. */
function tileBetween(above: string, below: string): Source {
  const entry = `import { Sensor, type Context } from "wendoo";
${above}
export default Sensor({ name: "row", onExecute(ctx: Context): number { return a; } });
${below}`;
  return { files: { "entry.ts": entry } };
}

describe("a statement or a class below the default export runs", () => {
  test("a store", () => {
    assert.equal(run(tileBetween("let a = 1;", "a = 5;")), 5);
  });

  test("a loop, after the statements above the tile", () => {
    assert.equal(run(tileBetween("let a = 1; a = 5;", "for (const x of [1, 2]) { a = a * 2 + x; }")), 24);
  });

  test("the static fields of a class", () => {
    const entry = `import { Sensor, type Context } from "wendoo";
export default Sensor({ name: "row", onExecute(ctx: Context): number { return K.n; } });
class K { static n = 3; }`;
    assert.equal(run({ files: { "entry.ts": entry } }), 3);
  });

  test("before `onPageEntered`, as the statements above the tile do", () => {
    const entry = `import { Sensor, type Context } from "wendoo";
let a = 1;
a = 5;
export default Sensor({
  name: "row",
  onPageEntered(ctx: Context): void { a = a * 10; },
  onExecute(ctx: Context): number { return a; },
});
a += 1;`;
    assert.equal(run({ files: { "entry.ts": entry } }), 60);
  });
});

describe("the module-level statements of the other kinds of tile run", () => {
  test("of an actuator", () => {
    const entry = `import { Actuator, param, type Context, type HostMover } from "wendoo";
let a = 1;
a = 5;
export default Actuator({
  name: "row",
  args: [param("m", { type: "HostMover" })],
  onExecute(ctx: Context, args: { m: HostMover | undefined }): void { args.m!.id = a; },
});`;
    const { hostState } = runRow({ title: "row", files: { "entry.ts": entry }, hostValues: { m: "HostMover" } });
    assert.match(hostState?.m ?? "", /\bid: 5\b/);
  });

  test("of a conversion", () => {
    const entry = `import { BufferType, Conversion, NumberType } from "wendoo";
let a = 1;
a = 5;
export default Conversion({
  from: NumberType,
  to: BufferType,
  cost: 1,
  convert(value: number): Buffer { return Buffer.from([value + a]); },
});`;
    const outcome = runProgram(programOf({ files: { "entry.ts": entry } }), { host, args: [mkNumberValue(2)] });
    assert.ok(outcome.kind === "value", JSON.stringify(outcome));
    assert.equal(valueText(jsValueOf(outcome.value, host.services.runtime.types)), "buffer 07");
  });
});

describe("the function `<module-init>`", () => {
  /** Whether the program of `source` names an initializer, which is the function `<module-init>`. */
  const hasInit = (source: Source): boolean => programOf(source).initializerFuncId !== undefined;

  test("a file with a statement and no initializer has `<module-init>`, and the statement runs", () => {
    const source = { above: "let a: number | undefined; a = 5;", body: "return a ?? -1;" };
    assert.equal(hasInit(source), true);
    assert.equal(run(source), 5);
  });

  test("a file with declarations alone has no `<module-init>`", () => {
    const above = `interface Box { v: number }
type Count = number;
enum Mode { Off, Slow }
class C { n = 1; }
function f(): number { return 3; }
let held: number | undefined;`;
    assert.equal(hasInit({ above, body: "return f() + new C().n + (held ?? 0);" }), false);
  });

  test("a file with an empty statement or a directive and no other code has no `<module-init>`", () => {
    assert.equal(hasInit({ above: ";", body: "return 1;" }), false);
    const entry = `"use strict";
import { Sensor, type Context } from "wendoo";
export default Sensor({ name: "row", onExecute(ctx: Context): number { return 1; } });`;
    assert.equal(hasInit({ files: { "entry.ts": entry } }), false);
  });

  const NO_CODE: Readonly<Record<string, Source>> = {
    "a `namespace` declaration": { above: "namespace N { export const x = 1; }", body: "return 1;" },
    "an `import x = ...`": {
      above: 'import * as H from "./helper"; import f = H.get;',
      body: "return 1;",
      files: { "helper.ts": "export function get(): number { return 2; }" },
    },
    "an export declaration": { above: "function f(): number { return 1; } export { f };", body: "return f();" },
  };
  for (const [title, source] of Object.entries(NO_CODE)) {
    test(`a file with ${title} and no other code has no \`<module-init>\``, () => {
      assert.equal(hasInit(source), false);
    });
  }
});

/** Makes the host's `Widget`, whose `fetchData` is asynchronous. */
const WIDGET = "const w = { id: 1, mode: HX.a, level: HN.a } as Widget;";

describe("a module-level statement runs once for each call site", () => {
  /** What the variables of the rules hold after each think of a brain. */
  const thinks = (above: string, body: string, rules: string[], count: number): string => {
    const { end } = runRow({ title: "brain", above, body, run: { rules, thinks: count } });
    assert.ok(end.kind === "value", JSON.stringify(end));
    return end.text;
  };

  test("over several thinks the statement runs once, and what the tile stores persists", () => {
    assert.equal(thinks("let a = 0; a += 10;", "a += 1; return a;", ["$n = tile"], 3), "n = 11; n = 12; n = 13");
    assert.equal(
      thinks("const xs: number[] = []; xs.push(1);", "xs.push(2); return xs.length;", ["$n = tile"], 3),
      "n = 2; n = 3; n = 4"
    );
  });

  test("two call sites of one tile each run it on a state of their own", () => {
    assert.equal(
      thinks("let a = 0; a += 10;", "a += 1; return a;", ["$n = tile", "$o = tile + tile"], 2),
      "n = 11, o = 22; n = 12, o = 24"
    );
  });

  test("a System is one for the brain, so the statement of each call site changes the same one", () => {
    const above = 'const Sys = System({ name: "sys", state: { n: 0 }, init() { this.n = 5; } }); Sys.n += 1;';
    assert.equal(thinks(above, "return Sys.n;", ["$n = tile", "$o = tile"], 2), "n = 7, o = 7; n = 7, o = 7");
  });
});

describe("a value made at module level is used", () => {
  gives({
    "a closure stored by a statement is called by the tile": [
      "const fs: (() => number)[] = []; let a = 1; fs.push(() => a); a = 5;",
      "a += 1; return fs[0]();",
      6,
    ],
    "a closure over a local of a block is called by the tile": [
      "const fs: (() => number)[] = []; { const t = 4; fs.push(() => t); }",
      "return fs[0]();",
      4,
    ],
    "closures over the variable of a loop are called by the tile, each with its own": [
      "const fs: (() => number)[] = []; for (let i = 0; i < 3; i += 1) { fs.push(() => i); }",
      "return fs[0]() * 100 + fs[1]() * 10 + fs[2]();",
      12,
    ],
    "a method of a System is called by a statement": [
      'const Sys = System({ name: "S", state: { n: 1 }, bump(): number { this.n += 1; return this.n; } }); Sys.bump();',
      "return Sys.n;",
      2,
    ],
  });
});

describe("a statement a function body refuses is refused at module level with the same code", () => {
  const CASES: Readonly<Record<string, readonly [statement: string, code: LoweringDiagCode | ValidatorDiagCode]>> = {
    "`try`": ["try { a = 2; } catch { a = 3; }", LoweringDiagCode.UnsupportedStatement],
    "a comma expression": ["(a = 2), (a = 3);", LoweringDiagCode.UnsupportedOperator],
    "`void 0`": ["void 0;", LoweringDiagCode.UnsupportedExpression],
    "a labeled statement": [
      "outer: for (let i = 0; i < 2; i += 1) { break outer; }",
      ValidatorDiagCode.LabeledStatementsNotSupported,
    ],
  };
  for (const [title, [statement, code]] of Object.entries(CASES)) {
    test(title, () => {
      assert.deepEqual(refusedWith({ above: `let a = 1; ${statement}`, body: "return a;" }), [code]);
      const inFunction = `let a = 1; function f(): void { ${statement} }`;
      assert.deepEqual(refusedWith({ above: inFunction, body: "f(); return a;" }), [code]);
    });
  }

  test("a use of the result of an asynchronous function of the host", () => {
    const code = LoweringDiagCode.AsyncResultUsedWithoutAwait;
    assert.deepEqual(refusedWith({ above: `${WIDGET} const p = w.fetchData("k");`, body: "return 1;" }), [code]);
    assert.deepEqual(refusedWith({ above: WIDGET, body: 'const p = w.fetchData("k"); return 1;' }), [code]);
  });
});

test("a direct call of an asynchronous function of the host starts it, as in a function body", () => {
  for (const source of [
    { above: `${WIDGET} w.fetchData("k");`, body: "return 1;" },
    { above: WIDGET, body: 'w.fetchData("k"); return 1;' },
  ]) {
    rowHost.log.length = 0;
    assert.equal(run(source), 1);
    assert.deepEqual(rowHost.log, ['call Widget.fetchData("k")']);
  }
});

describe("other refusals at module level", () => {
  test("`this`", () => {
    const code = LoweringDiagCode.ThisOutsideClassContext;
    assert.deepEqual(refusedWith({ above: "let a = 1; this;", body: "return a;" }), [code]);
  });

  test("a static field whose name is a string literal, beside a statement", () => {
    const code = LoweringDiagCode.ComputedClassMemberNameNotSupported;
    const above = 'class K { static "n" = 1; } let a = 1; a = 2;';
    assert.deepEqual(refusedWith({ above, body: "return a;" }), [code]);
  });

  test("`await` is an error of TypeScript", () => {
    const above = "let a = 1; async function f(): Promise<number> { return 4; } a = await f();";
    assert.equal(compile({ above, body: "return a;" }).kind, "typescript-error");
    const ofHost = `${WIDGET} await w.fetchData("k");`;
    assert.equal(compile({ above: ofHost, body: "return 1;" }).kind, "typescript-error");
  });
});

describe("limits of module-level code", () => {
  test("limit: a statement of an imported module does not run; TypeScript gives 5", () => {
    const source = {
      above: 'import { k } from "./helper";',
      body: "return k;",
      files: { "helper.ts": "export let k = 1; k = 5;" },
    };
    assert.equal(run(source), 1);
  });

  /** Each source drops an effect on `a`, which starts at 1. */
  const DROPPED: Readonly<Record<string, readonly [above: string, inTypeScript: number]>> = {
    "a destructuring declaration nothing reads is dropped with its initializer": [
      "let a = 1; function bump(): number[] { a += 1; return [a]; } const [p] = bump();",
      2,
    ],
    "a `static { }` block does not run": ["let a = 1; class K { static { a = 5; } }", 5],
    "the body of a `namespace` does not run": ["let a = 1; namespace N { a = 5; }", 5],
    "the static fields of a class in a block are not set": [
      "let a = 1; function bump(): number { a += 1; return a; } { class K { static n = bump(); } }",
      2,
    ],
  };
  for (const [title, [above, inTypeScript]] of Object.entries(DROPPED)) {
    test(`limit: ${title}; TypeScript gives ${inTypeScript}`, () => {
      assert.equal(run({ above, body: "return a;" }), 1);
    });
  }

  test("limit: a destructured module variable that is read is refused; TypeScript gives 1", () => {
    assert.deepEqual(refusedWith({ above: "const [p] = [1];", body: "return p;" }), [
      LoweringDiagCode.UndefinedVariable,
    ]);
  });

  test("limit: a read before the declaration has run gives nothing; TypeScript throws", () => {
    const variable = "function get(): number { return b; } const a = get(); let b = 5;";
    assert.equal(run({ above: variable, body: "return a ?? -1;" }), -1);
    const field = "function get(): number { return K.n; } const a = get(); class K { static n = 5; }";
    assert.equal(run({ above: field, body: "return a ?? -1;" }), -1);
  });

  /** Each case: a source that compiles with no diagnostic, and the same one with text of it replaced, which starts. */
  const NO_START: Readonly<Record<string, Source & { above: string; replaced: string; by: string }>> = {
    // The page cannot start in one budget of instructions. TypeScript gives 2000.
    "a loop that passes the start-up budget": {
      above: "const xs: number[] = []; for (let i = 0; i < 2000; i += 1) { xs.push(i); }",
      body: "return xs.length;",
      replaced: "2000",
      by: "20",
    },
    // An `async` function of the file may await; the function that starts the page may not. TypeScript gives 1.
    "a call of an `async` function that awaits a function of the host": {
      above: `${WIDGET} let a = 1; async function f(): Promise<void> { await w.fetchData("k"); a = 2; } f();`,
      body: "return a;",
      replaced: " f();",
      by: "",
    },
  };
  for (const [title, { above, body, replaced, by }] of Object.entries(NO_START)) {
    test(`limit: ${title} is a fault when a brain starts`, () => {
      const endOf = (text: string): string => runRow({ title, above: text, body, run: { thinks: 1 } }).end.kind;
      programOf({ above, body });
      assert.equal(endOf(above), "fault");
      assert.equal(endOf(above.replace(replaced, by)), "value");
    });
  }

  // TypeScript calls the closure in every think.
  test("limit: a closure over a module variable, stored into a System, faults when its `think` calls it", () => {
    const source = (declaration: string, closure: string): Row => ({
      title: "closure in a System",
      above: `class Held { f: () => number = () => 0; }
${declaration}
const Sys = System({ name: "sys", state: { h: new Held(), n: 0 }, think() { this.n = this.h.f(); } });
Sys.h.f = () => ${closure};`,
      body: "return Sys.n;",
      run: { thinks: 2 },
    });
    assert.equal(runRow(source("let a = 4;", "a")).end.kind, "fault");
    assert.deepEqual(runRow(source("", "4")).end, { kind: "value", text: "o = 0; o = 4" });
  });

  const NO_EFFECT: Readonly<Record<string, readonly [statement: string, code: LoweringDiagCode]>> = {
    "`typeof a;`": ["typeof a;", LoweringDiagCode.UnsupportedExpression],
    "`({});`": ["({});", LoweringDiagCode.ObjectLiteralTypeUnresolvable],
  };
  for (const [title, [statement, code]] of Object.entries(NO_EFFECT)) {
    test(`limit: ${title}, which has no effect, is refused as in a function body; TypeScript gives 1`, () => {
      assert.deepEqual(refusedWith({ above: `let a = 1; ${statement}`, body: "return a;" }), [code]);
      const inFunction = `let a = 1; function f(): void { ${statement} }`;
      assert.deepEqual(refusedWith({ above: inFunction, body: "f(); return a;" }), [code]);
    });
  }
});

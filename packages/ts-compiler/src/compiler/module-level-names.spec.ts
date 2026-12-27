/**
 * The names at the top level of the modules of a program.
 *
 * A module-level variable has one slot for each call site, kept under its declaration, and a function
 * at the top level has one function of the program. An identifier reaches either by the declaration
 * TypeScript resolves it to, so two files can each declare a name, exported or not, and each file
 * reads its own. An identifier that TypeScript resolves to a parameter, a local or a captured variable
 * reads that one.
 *
 * A System runs with no call site's state. A `const` it reads, and a private one of a FIXED VALUE that an
 * exported function reads, is therefore lowered at the read: its initializer is evaluated there. A fixed value
 * is the same wherever it is evaluated: a literal, an enum member, another such `const`, and an operator, a
 * `?:`, a template or a cast over them. Any other `const` an exported function reads, an exported one included,
 * is a variable set once.
 *
 * `<module-init>` sets the variables and the static fields of each imported module in the source order
 * of that module, one module after another, and then takes the entry file. Every function and variable of
 * an imported module is compiled, also one that nothing reaches.
 *
 * In most cases each declaration of the shared name holds a digit of its own and the tile gives them side by
 * side: 51 is the 5 of the imported module and the 1 of the entry file. A read that reached the other file's
 * declaration would give 11 or 55. Every expected value is TypeScript's, but in the groups and tests
 * titled as a limit.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { NativeType } from "@wendoo/core/runtime";
import { RowHost } from "../testsupport/compare/host-services.js";
import { filesOf, type Row } from "../testsupport/compare/row.js";
import { runRow } from "../testsupport/compare/run-row.js";
import { rows } from "../testsupport/compare/sets/module-names.js";
import { type CompiledEntry, compileEntry, mkUserSourceHost, runProgram } from "../testsupport/run-user-source.js";
import { CompileDiagCode, LoweringDiagCode } from "./diag-codes.js";

const rowHost = new RowHost([]);
const host = mkUserSourceHost((services) => rowHost.register(services));

/** The imported modules by path, the module-level text of the entry file, and the body of the tile. */
type Source = readonly [files: Readonly<Record<string, string>>, above: string, body: string];

const rowOf = ([files, above, body]: Source): Row => ({ title: "module names", files, above, body });

function compile(row: Row): CompiledEntry {
  return compileEntry(filesOf(row), host);
}

/** What one call of the tile gives, or `fault`. */
function run(row: Row): number | "fault" {
  const compiled = compile(row);
  assert.ok(compiled.kind === "program", JSON.stringify(compiled));
  assert.deepEqual(compiled.diagnostics, []);
  const outcome = runProgram(compiled.program, { host });
  if (outcome.kind === "fault") return "fault";
  assert.ok(outcome.kind === "value", JSON.stringify(outcome));
  assert.ok(outcome.value?.t === NativeType.Number, JSON.stringify(outcome));
  return outcome.value.v;
}

/** The distinct codes the compile is refused with, in ascending order. */
function refusedWith(row: Row): number[] {
  const compiled = compile(row);
  assert.ok(compiled.kind === "diagnostics", JSON.stringify(compiled));
  return [...new Set(compiled.diagnostics.map(({ code }) => code))].sort((a, b) => a - b);
}

function gives(cases: Readonly<Record<string, readonly [...source: Source, gives: number]>>): void {
  for (const [title, [files, above, body, expected]] of Object.entries(cases)) {
    test(title, () => {
      assert.equal(run(rowOf([files, above, body])), expected);
    });
  }
}

function refused(cases: Readonly<Record<string, readonly [...source: Source, code: number]>>): void {
  for (const [title, [files, above, body, code]] of Object.entries(cases)) {
    test(title, () => {
      assert.deepEqual(refusedWith(rowOf([files, above, body])), [code]);
    });
  }
}

describe("one name in two files, by kind of declaration and reader", () => {
  const GIVES: Readonly<Record<string, number>> = { entryImport: 51, twoImports: 57, importOnly: 5 };

  /** The code a row of the set is refused with, or undefined for a row that runs. */
  function codeOf({ layout, kind, visibility, reader }: Readonly<Record<string, string>>): number | undefined {
    if (kind === "static" && visibility === "exported" && layout === "twoImports") {
      return CompileDiagCode.DuplicateImportedSymbol;
    }
    if (reader === "system" && (kind === "let" || kind === "list" || (kind === "static" && visibility === "private"))) {
      return LoweringDiagCode.SystemModuleReferenceNotCarryable;
    }
    return kind === "static" && visibility === "private" ? LoweringDiagCode.UndefinedVariable : undefined;
  }

  // Every kind by every reader for a private name of an imported module and one of the entry file, and every kind by
  // layout and visibility under one reader.
  const selected = rows.filter(
    ({ items }) => (items?.layout === "entryImport" && items.visibility === "private") || items?.reader === "function"
  );
  for (const row of selected) {
    const items = row.items ?? {};
    const code = codeOf(items);
    test(`${row.title} ${code === undefined ? "gives each file its own" : "is refused"}`, () => {
      if (code === undefined) assert.equal(run(row), GIVES[items.layout]);
      else assert.deepEqual(refusedWith(row), [code]);
    });
  }
});

describe("two modules export one name, and the entry file imports both", () => {
  gives({
    "a function": [
      { "a.ts": "export function f(): number { return 5; }", "b.ts": "export function f(): number { return 7; }" },
      'import { f as fa } from "./a"; import { f as fb } from "./b";',
      "return fa() * 10 + fb();",
      57,
    ],
    "a variable": [
      { "a.ts": "export let n = 5;", "b.ts": "export let n = 7;" },
      'import { n as na } from "./a"; import { n as nb } from "./b";',
      "return na * 10 + nb;",
      57,
    ],
    "a function and a variable that reads it": [
      {
        "a.ts": "export function f(): number { return 5; } export const n = f();",
        "b.ts": "export function f(): number { return 7; } export const n = f();",
      },
      'import { n as na } from "./a"; import { n as nb } from "./b"; function f(): number { return 1; }',
      "return na * 100 + nb * 10 + f();",
      571,
    ],
  });
});

describe("limit: two modules that each export a type of one name are refused; TypeScript gives 57 in each", () => {
  const moduleOf = (declaration: string, factor: number): string =>
    `export ${declaration} export function f(t: T): number { return t.x * ${factor}; }`;
  const twoOf = (declaration: string): readonly [...source: Source, code: number] => [
    { "a.ts": moduleOf(declaration, 5), "b.ts": moduleOf(declaration, 7) },
    'import { f as fa } from "./a"; import { f as fb } from "./b";',
    "return fa({ x: 1 }) * 10 + fb({ x: 1 });",
    CompileDiagCode.DuplicateImportedSymbol,
  ];
  refused({
    "an interface": twoOf("interface T { x: number }"),
    "a type alias": twoOf("type T = { x: number };"),
  });
});

describe("a store reaches the variable of the module it is written in", () => {
  gives({
    "`+=`": [
      { "h.ts": "let n = 5; export function bump(): number { n += 1; return n; }" },
      'import { bump } from "./h"; let n = 1;',
      "bump(); return n * 100 + bump();",
      107,
    ],
    "`=`": [
      { "h.ts": "let n = 5; export function set(v: number): number { n = v; return n; }" },
      'import { set } from "./h"; let n = 1;',
      "set(9); return n * 100 + set(8);",
      108,
    ],
    "`++`": [
      { "h.ts": "let n = 5; export function inc(): number { n++; return n; }" },
      'import { inc } from "./h"; let n = 1;',
      "inc(); return n * 100 + inc();",
      107,
    ],
    "`--` in front": [
      { "h.ts": "let n = 5; export function dec(): number { return --n; }" },
      'import { dec } from "./h"; let n = 1;',
      "dec(); return n * 100 + dec();",
      103,
    ],
    "`*=`, `-=` and `??=`": [
      { "h.ts": "let n = 5; export function run(): number { n *= 2; n -= 1; n ??= 3; return n; }" },
      'import { run } from "./h"; let n = 1;',
      "return run() * 10 + n;",
      91,
    ],
    "`??=` and `||=` on a variable that holds nothing": [
      { "h.ts": "let n: number | undefined; export function run(): number { n ??= 5; n ||= 3; return n; }" },
      'import { run } from "./h"; let n = 1;',
      "return run() * 10 + n;",
      51,
    ],
    "a store in the entry file, with an exported variable of the name": [
      { "h.ts": "export let n = 5; export function get(): number { return n; }" },
      'import { get } from "./h"; let n = 1;',
      "n = 2; return get() * 10 + n;",
      52,
    ],
    "a store in the module, with an exported variable of the name": [
      { "h.ts": "export let n = 5; export function set(): void { n = 9; }" },
      'import { set } from "./h"; let n = 1;',
      "set(); return n;",
      1,
    ],
    "a store a closure of the module reads": [
      { "h.ts": "let n = 5; export const read = (): number => n; export function set(): void { n = 9; }" },
      'import { read, set } from "./h"; let n = 1;',
      "set(); return read() * 10 + n;",
      91,
    ],
    "a store to a variable declared without an initializer": [
      {
        "h.ts":
          "let n: number; export function set(v: number): void { n = v; } export function get(): number { return n; }",
      },
      'import { get, set } from "./h"; let n = 1;',
      "set(5); return get() * 10 + n;",
      51,
    ],
  });
});

describe("a name reaches its declaration through imports and exports", () => {
  gives({
    "a variable imported under another name": [
      { "h.ts": "export let n = 5;" },
      'import { n as m } from "./h"; let n = 1;',
      "return m * 10 + n;",
      51,
    ],
    "a function imported under another name": [
      { "h.ts": "export function n(): number { return 5; }" },
      'import { n as m } from "./h"; function n(): number { return 1; }',
      "return m() * 10 + n();",
      51,
    ],
    "a function imported under two other names": [
      { "h.ts": "export function n(): number { return 5; }" },
      'import { n as a, n as b } from "./h"; function n(): number { return 1; }',
      "return a() * 100 + b() * 10 + n();",
      551,
    ],
    "a variable exported under another name": [
      { "h.ts": "let n = 5; export { n as j };" },
      'import { j } from "./h"; let n = 1;',
      "return j * 10 + n;",
      51,
    ],
    "a function exported under another name": [
      { "h.ts": "function n(): number { return 5; } export { n as j };" },
      'import { j } from "./h"; function n(): number { return 1; }',
      "return j() * 10 + n();",
      51,
    ],
    "a variable and a function named by one export clause": [
      { "h.ts": "let n = 5; function f(): number { return n; } export { n, f };" },
      'import { n as m, f } from "./h"; let n = 1;',
      "return m * 100 + f() * 10 + n;",
      551,
    ],
    "`export default` of a `const`": [
      { "h.ts": "const n = 5; export default n;" },
      'import m from "./h"; const n = 1;',
      "return m * 10 + n;",
      51,
    ],
    "`export { n as default }` of a `let`, which the import reads as it is now": [
      { "h.ts": "let n = 5; export { n as default }; export function bump(): void { n += 1; }" },
      'import m, { bump } from "./h"; let n = 1;',
      "bump(); return m * 10 + n;",
      61,
    ],
    "a default export": [
      { "h.ts": "export default function n(): number { return 5; }" },
      'import m from "./h"; function n(): number { return 1; }',
      "return m() * 10 + n();",
      51,
    ],
    "a function exported again by a module between": [
      {
        "inner.ts": "let n = 5; export function get(): number { return n; }",
        "mid.ts": 'export { get } from "./inner";',
      },
      'import { get } from "./mid"; let n = 1;',
      "return get() * 10 + n;",
      51,
    ],
    "`export *`": [
      {
        "inner.ts": "let n = 5; export function get(): number { return n; }",
        "mid.ts": 'export * from "./inner"; let n = 7; export function mid(): number { return n; }',
      },
      'import { get, mid } from "./mid"; let n = 1;',
      "return get() * 100 + mid() * 10 + n;",
      571,
    ],
    "a variable imported under another name by a module between": [
      {
        "inner.ts": "export let n = 5;",
        "mid.ts":
          'import { n as inner } from "./inner"; let n = 7; export function get(): number { return inner * 10 + n; }',
      },
      'import { get } from "./mid"; let n = 1;',
      "return get() * 10 + n;",
      571,
    ],
    "a function imported under another name by a module between": [
      {
        "inner.ts": "export function n(): number { return 5; }",
        "mid.ts":
          'import { n as inner } from "./inner"; function n(): number { return 7; } export function get(): number { return inner() * 10 + n(); }',
      },
      'import { get } from "./mid"; function n(): number { return 1; }',
      "return get() * 10 + n();",
      571,
    ],
    "a variable of each of three files": [
      {
        "a.ts": "let n = 5; export function ga(): number { return n; }",
        "b.ts": 'import { ga } from "./a"; let n = 7; export function gb(): number { return ga() * 10 + n; }',
      },
      'import { gb } from "./b"; let n = 1;',
      "return gb() * 10 + n;",
      571,
    ],
  });
});

describe("forms of a declaration", () => {
  gives({
    "`var`": [
      { "h.ts": "var n = 5; export function get(): number { return n; }" },
      'import { get } from "./h"; let n = 1;',
      "return get() * 10 + n;",
      51,
    ],
    "`var` written twice in an imported module is one variable": [
      { "h.ts": "var n = 3; export function early(): number { return n; } var n = 5;" },
      'import { early } from "./h";',
      "return early();",
      5,
    ],
    "two variables of one statement": [
      { "h.ts": "let a = 2, n = a + 3; export function get(): number { return n; }" },
      'import { get } from "./h"; let n = 1;',
      "return get() * 10 + n;",
      51,
    ],
    "an arrow function held by a private `const`": [
      { "h.ts": "const n = (): number => 5; export function get(): number { return n(); }" },
      'import { get } from "./h"; const n = (): number => 1;',
      "return get() * 10 + n();",
      51,
    ],
    "a private variable of an imported module and a function of the entry file": [
      { "h.ts": "let n = 5; export function get(): number { return n; }" },
      'import { get } from "./h"; function n(): number { return 1; }',
      "return get() * 10 + n();",
      51,
    ],
    "the default of a parameter": [
      { "h.ts": "let n = 5; export function get(v: number = n): number { return v; }" },
      'import { get } from "./h"; let n = 1;',
      "return get() * 10 + n;",
      51,
    ],
  });
});

describe("a parameter, a local or a member of the name", () => {
  gives({
    "a parameter comes before the variable": [
      { "h.ts": "let n = 5; export function get(n: number): number { return n; }" },
      'import { get } from "./h"; let n = 1;',
      "return get(7) * 10 + n;",
      71,
    ],
    "a local of a block comes before the variable inside the block alone": [
      {
        "h.ts": "let n = 5; export function get(): number { let t = 0; { const n = 7; t += n; } return t * 10 + n; }",
      },
      'import { get } from "./h"; let n = 1;',
      "return get() * 10 + n;",
      751,
    ],
    "a captured local comes before the variable": [
      {
        "h.ts":
          "let n = 5; export function mk(): () => number { const n = 7; return () => n; } export function get(): number { return n; }",
      },
      'import { mk, get } from "./h"; let n = 1;',
      "return mk()() * 100 + get() * 10 + n;",
      751,
    ],
    "a field is read by `this`, and the variable by its name": [
      { "h.ts": "let n = 5; export class K { n = 7; get(): number { return this.n * 10 + n; } }" },
      'import { K } from "./h"; let n = 1;',
      "return new K().get() * 10 + n;",
      751,
    ],
    "a property of a literal is no read of the variable": [
      {
        "h.ts":
          "let n = 5; interface B { n: number } export function get(): number { const b: B = { n: n + 1 }; return b.n; }",
      },
      'import { get } from "./h"; let n = 1;',
      "return get() * 10 + n;",
      61,
    ],
    "a shorthand property reads the variable of its file": [
      {
        "h.ts":
          "let n = 5; interface B { n: number } export function get(): number { const b: B = { n }; return b.n; }",
      },
      'import { get } from "./h"; let n = 1; interface C { n: number }',
      "const c: C = { n }; return get() * 10 + c.n;",
      51,
    ],
  });
});

describe("the start values of an imported module", () => {
  const LOG = "export const log: number[] = []; function note(): number { log.push(1); return 4; }";

  gives({
    "a private variable reads one above it": [
      { "h.ts": "let a = 2; let b = a + 3; export function get(): number { return b; }" },
      'import { get } from "./h";',
      "return get();",
      5,
    ],
    "the initializer of a private `const` runs once, read once": [
      { "h.ts": `${LOG} const hidden = note(); export function get(): number { return hidden; }` },
      'import { get, log } from "./h";',
      "return get() * 10 + log.length;",
      41,
    ],
    "the initializer of a private `const` runs once, read twice": [
      { "h.ts": `${LOG} const hidden = note(); export function get(): number { return hidden; }` },
      'import { get, log } from "./h";',
      "return (get() + get()) * 10 + log.length;",
      81,
    ],
    "the initializer of an exported `const` runs once, however often it is read": [
      { "h.ts": `${LOG} export const shown = note(); export function get(): number { return shown; }` },
      'import { get, log } from "./h";',
      "return (get() + get()) * 10 + log.length;",
      81,
    ],
    "the initializer of a private `const` that nothing reads runs": [
      { "h.ts": `${LOG} const hidden = note();` },
      'import { log } from "./h";',
      "return log.length;",
      1,
    ],
    "an exported variable reads a static field of a class above it": [
      { "h.ts": "export class K { static v = 5; } export const n = K.v + 1;" },
      'import { n } from "./h";',
      "return n;",
      6,
    ],
    "a private `const` reads a static field of a class above it": [
      { "h.ts": "export class K { static v = 5; } const n = K.v + 1; export function get(): number { return n; }" },
      'import { get } from "./h";',
      "return get();",
      6,
    ],
    "a static field reads a private variable above its class": [
      { "h.ts": "let n = 5; export class K { static v = n + 1; }" },
      'import { K } from "./h"; let n = 1;',
      "return K.v * 10 + n;",
      61,
    ],
    "a private variable reads one of a module its file imports": [
      {
        "a.ts": "export let n = 5;",
        "b.ts": 'import { n as an } from "./a"; let n = an + 2; export function get(): number { return n; }',
      },
      'import { get } from "./b"; import { n as an } from "./a"; const n = get() + 1;',
      "return an * 100 + get() * 10 + n;",
      578,
    ],
  });

  test("a private variable that nothing reads and whose initializer faults, faults the start, as TypeScript throws", () => {
    const module =
      'const m = new Map<string, number[]>(); const bad = m.get("a")!.length; export function get(): number { return 5; }';
    assert.equal(run(rowOf([{ "h.ts": module }, 'import { get } from "./h";', "return get();"])), "fault");
  });
});

describe("a declaration of an imported module that nothing reaches is compiled", () => {
  const withGet = (text: string): Source => [
    { "h.ts": `${text} export function get(): number { return 5; }` },
    'import { get } from "./h";',
    "return get();",
  ];
  const TRY = "function bad(): number { try { return 1; } catch { return 2; } }";

  refused({
    "a private function with a `try`": [...withGet(TRY), LoweringDiagCode.UnsupportedStatement],
    "an exported function with a `try`": [...withGet(`export ${TRY}`), LoweringDiagCode.UnsupportedStatement],
    "a private variable whose initializer has a `void 0`": [
      ...withGet("const bad = [1, typeof void 0].length;"),
      LoweringDiagCode.UnsupportedExpression,
    ],
  });
});

describe("limits of a name of an imported module; TypeScript gives 5 in each", () => {
  refused({
    "limit: a System that calls a function which reads a private `let` is refused": [
      { "h.ts": "let n = 5; export function get(): number { return n; }" },
      'import { get } from "./h"; const Sys = System({ name: "s", state: { z: 0 }, get(): number { return get(); } });',
      "return Sys.get();",
      LoweringDiagCode.SystemModuleReferenceNotCarryable,
    ],
    "limit: a private class that is constructed is refused": [
      { "h.ts": "class K { v = 5; } export function get(): number { return new K().v; }" },
      'import { get } from "./h";',
      "return get();",
      LoweringDiagCode.NewExpressionUnknownClass,
    ],
    "limit: a private enum is refused": [
      { "h.ts": "enum E { A = 5 } export function get(): number { return E.A; }" },
      'import { get } from "./h";',
      "return get();",
      LoweringDiagCode.UndefinedVariable,
    ],
    "limit: a private enum that a System's method uses is refused": [
      {
        "h.ts":
          'import { System } from "wendoo"; enum E { A = 5 } export const Sys = System({ name: "s", state: { z: 0 }, get(): number { return E.A; } });',
      },
      'import { Sys } from "./h";',
      "return Sys.get();",
      LoweringDiagCode.SystemModuleReferenceNotCarryable,
    ],
    "limit: a private System is refused": [
      {
        "h.ts":
          'import { System } from "wendoo"; const Sys = System({ name: "s", state: { z: 5 } }); export function get(): number { return Sys.z; }',
      },
      'import { get } from "./h";',
      "return get();",
      LoweringDiagCode.UndefinedVariable,
    ],
    "limit: a variable read through `import * as` is refused": [
      { "h.ts": "export let n = 5;" },
      'import * as h from "./h";',
      "return h.n;",
      LoweringDiagCode.UndefinedVariable,
    ],
    "limit: a function called through `import * as` is refused": [
      { "h.ts": "export function f(): number { return 5; }" },
      'import * as h from "./h";',
      "return h.f();",
      LoweringDiagCode.UndefinedVariable,
    ],
    "limit: a destructured private variable is refused, also where the entry file has one of its name": [
      { "h.ts": "const [n] = [5]; export function get(): number { return n; }" },
      'import { get } from "./h"; let n = 1;',
      "return get() * n;",
      LoweringDiagCode.UndefinedVariable,
    ],
  });
});

describe("limit: the static fields of a class an imported module does not export are not set; TypeScript gives 1", () => {
  gives({
    "an initializer with an effect on an exported class": [
      {
        "h.ts":
          "export class C { static count = 0; } function note(): number { C.count++; return 4; } class P { static v = note(); }",
      },
      'import { C } from "./h";',
      "return C.count;",
      0,
    ],
  });
});

describe("a class method of an imported module reaches the names of its module", () => {
  gives({
    "a private `const`, called by the tile": [
      { "h.ts": "const n = 5; export class K { get(): number { return n; } }" },
      'import { K } from "./h";',
      "return new K().get();",
      5,
    ],
    "a private function that reads no variable, called by the `init` of a System": [
      { "h.ts": "function f(): number { return 5; } export class K { get(): number { return f(); } }" },
      'import { K } from "./h"; const Sys = System({ name: "s", state: { z: 0 }, init(): void { this.z = new K().get(); } });',
      "return Sys.z;",
      5,
    ],
  });
});

describe("limit: a System calls a class method that reads a module-level variable; TypeScript gives 5 in each", () => {
  const SYS = 'const Sys = System({ name: "s", state: { z: 0 }, init(): void { this.z = new K().get(); } });';
  const imported = (text: string): Source => [{ "h.ts": text }, `import { K } from "./h"; ${SYS}`, "return Sys.z;"];
  const CASES: Readonly<Record<string, Source>> = {
    "a private `const`": imported("const n = 5; export class K { get(): number { return n; } }"),
    "a private `let`": imported("let n = 5; export class K { get(): number { return n; } }"),
    "a private function that reads a `const`": imported(
      "const n = 5; function f(): number { return n; } export class K { get(): number { return f(); } }"
    ),
    "an exported `const`": imported("export const n = 5; export class K { get(): number { return n; } }"),
    "a `const` and a class of the entry file": [
      {},
      `const n = 5; class K { get(): number { return n; } } ${SYS}`,
      "return Sys.z;",
    ],
  };
  // The variable is in the state of a call site, and a System runs with none. The harness that calls the entry
  // function once has a state there, whose variables are not set yet; a brain has none.
  for (const [title, source] of Object.entries(CASES)) {
    test(`${title}: nothing when the entry is called once, a fault when a brain starts`, () => {
      const row = rowOf(source);
      assert.deepEqual(runRow(row).end, { kind: "value", text: "nothing" });
      assert.equal(runRow({ ...row, run: { thinks: 1 } }).end.kind, "fault");
    });
  }
});

// TypeScript gives the value of `k`, and 6 for the closure. The `const` is read from its slot in each: `-Infinity` is
// no fixed value, the code of a closure and a shorthand property do not lower a `const` at the read, no `const` is
// collected for a function without `export` on its declaration, and a union type is no primitive type.
describe("limit: a System calls a class method that calls an exported function, which reads a private `const` from its slot", () => {
  const above = (state: string, member: string): string =>
    `import { f } from "./h"; class K { get(): number { return f(); } }
const Sys = System({ name: "s", state: { ${state} }, ${member} });`;
  const NEGATIVE_INFINITY = "const k = -Infinity; export function f(): number { return k; }";
  const MODULES: Readonly<Record<string, string>> = {
    "`-Infinity`": NEGATIVE_INFINITY,
    "a fixed value, inside a closure": "const k = 5; export function f(): number { return [1].map((x) => x + k)[0]; }",
    "a fixed value, as a shorthand property":
      "const k = 5; export function f(): number { const o = { k }; return o.k; }",
    "a fixed value, in a function exported by a clause":
      "const k = 5; function f(): number { return k; } export { f };",
    "an initializer of a union type": "const k = 5 as 5 | 6; export function f(): number { return k; }",
  };
  for (const [title, module] of Object.entries(MODULES)) {
    test(`${title}: nothing when the entry is called once, a fault when a brain starts`, () => {
      const row = rowOf([
        { "h.ts": module },
        above("z: 0", "init(): void { this.z = new K().get(); }"),
        "return Sys.z;",
      ]);
      assert.deepEqual(runRow(row).end, { kind: "value", text: "nothing" });
      assert.equal(runRow({ ...row, run: { thinks: 1 } }).end.kind, "fault");
    });
  }

  test("a read in the second `think`: the first think gives a value, and the second faults", () => {
    const row = rowOf([
      { "h.ts": NEGATIVE_INFINITY },
      above("z: 5, t: 0", "think(): void { this.t += 1; if (this.t === 2) this.z = new K().get(); }"),
      "return Sys.z;",
    ]);
    assert.deepEqual(runRow({ ...row, run: { thinks: 1 } }).end, { kind: "value", text: "o = 5" });
    assert.equal(runRow({ ...row, run: { thinks: 2 } }).end.kind, "fault");
  });
});

describe("a primitive `const` of a file with no import and no export", () => {
  test("is lowered at the read in a System of the entry file, called once and in a brain", () => {
    const row = rowOf([
      { "g.ts": "const shared = 5;" },
      'const Sys = System({ name: "s", state: { z: 0 }, init(): void { this.z = shared; }, get(): number { return this.z * 10 + shared; } });',
      "return Sys.get();",
    ]);
    assert.equal(run(row), 55);
    assert.deepEqual(runRow({ ...row, run: { thinks: 1 } }).end, { kind: "value", text: "o = 55" });
  });

  gives({
    "is a fixed value, which an exported function has lowered at the read": [
      { "g.ts": "const shared = 5;", "h.ts": "export function get(): number { return shared; }" },
      'import { get } from "./h";',
      "return get();",
      5,
    ],
  });
});

describe("any other read of a name of a file with no import and no export is refused", () => {
  const FUNCTION = { "g.ts": "function shared(): number { return 5; }" };
  const CONST = { "g.ts": "const shared = 5;" };
  const LET = { "g.ts": "let shared = 5;" };
  const code = LoweringDiagCode.UndefinedVariable;
  const getter = (read: string): Record<string, string> => ({
    "h.ts": `export function get(): number { return ${read}; }`,
  });

  refused({
    "a function, from the entry file": [FUNCTION, "", "return shared();", code],
    "a `const`, from the entry file": [CONST, "", "return shared;", code],
    "a function, from an exported function": [
      { ...FUNCTION, ...getter("shared()") },
      'import { get } from "./h";',
      "return get();",
      code,
    ],
    "a `let`, from an exported function": [
      { ...LET, ...getter("shared") },
      'import { get } from "./h";',
      "return get();",
      code,
    ],
    "a function, from a method": [
      { ...FUNCTION, "h.ts": "export class K { get(): number { return shared(); } }" },
      'import { K } from "./h";',
      "return new K().get();",
      code,
    ],
  });
});

/**
 * The ways by which a System runs an exported function `f` that other code calls. Each way: the declarations, the
 * state of the System beside `z`, and the expression that calls `f`.
 */
const WAYS_TO_F: Readonly<Record<string, readonly [declarations: string, state: string, call: string]>> = {
  "a method": ["class K { get(): number { return f(); } }", "", "new K().get()"],
  "a static method": ["class K { static get(): number { return f(); } }", "", "K.get()"],
  "a field initializer": ["class K { v: number = f(); }", "", "new K().v"],
  "a getter": ["class K { get v(): number { return f(); } }", "", "new K().v"],
  "a function held in the state of the System": [
    "class Held { cb: () => number = f; }",
    ", h: new Held()",
    "this.h.cb()",
  ],
};

/** A System that reads the `const` that `declaration` declares as `k`, through `f` and one of {@link WAYS_TO_F}. */
function systemReadsThroughF(declaration: string, way: string): Row {
  const [declarations, state, call] = WAYS_TO_F[way];
  return rowOf([
    { "h.ts": `${declaration} export function f(): number { return k; }` },
    `import { f } from "./h"; ${declarations}
const Sys = System({ name: "s", state: { z: 0${state} },
  init(): void { this.z = ${call}; }, think(): void { this.z += ${call}; }, get(): number { return this.z + ${call}; } });`,
    "return Sys.get();",
  ]);
}

describe("a System reaches a private `const` of a fixed value through an exported function that other code calls", () => {
  for (const way of Object.keys(WAYS_TO_F)) {
    const row = systemReadsThroughF("const k = 5;", way);
    test(`by ${way}, called once`, () => {
      assert.equal(run(row), 10);
    });
    // The rule of the page runs before the System's `think` in each think of the brain.
    test(`by ${way}, in a brain over three thinks`, () => {
      assert.deepEqual(runRow({ ...row, run: { thinks: 3 } }).end, {
        kind: "value",
        text: "o = 10; o = 15; o = 20",
      });
    });
  }
});

describe("a System reaches a private `const` of a literal with a cast through an exported function a method calls", () => {
  const row = systemReadsThroughF("const k = 5 as number;", "a method");
  test("called once", () => {
    assert.equal(run(row), 10);
  });
  test("in a brain over three thinks", () => {
    assert.deepEqual(runRow({ ...row, run: { thinks: 3 } }).end, { kind: "value", text: "o = 10; o = 15; o = 20" });
  });
});

// An exported `const` is read from its slot, which is in the state of a call site, and a System runs with none.
// TypeScript gives 10 when the entry is called once, and 10, 15 and 20 over three thinks.
describe("limit: a System reaches an exported `const` through an exported function that other code calls", () => {
  for (const way of Object.keys(WAYS_TO_F)) {
    test(`by ${way}: nothing when the entry is called once, a fault when a brain starts`, () => {
      const row = systemReadsThroughF("export const k = 5;", way);
      assert.deepEqual(runRow(row).end, { kind: "value", text: "nothing" });
      assert.equal(runRow({ ...row, run: { thinks: 3 } }).end.kind, "fault");
    });
  }
});

/**
 * A module with `c0 = 1` and `links` more `const`s, each the sum of the one before with itself, and `get`, which reads
 * the last: 2 to the power of `links`.
 */
function chain(visibility: "" | "export ", links: number): Source {
  const sums = Array.from({ length: links }, (_, i) => `${visibility}const c${i + 1} = c${i} + c${i};`);
  const module = `${visibility}const c0 = 1; ${sums.join(" ")} export function get(): number { return c${links}; }`;
  return [{ "h.ts": module }, 'import { get } from "./h";', "return get();"];
}

describe("a chain of `const`s, each the sum of the one before with itself, read once by an exported function", () => {
  gives({
    "14 exported `const`s": [...chain("export ", 13), 8192],
    "a private `const` and 8 links": [...chain("", 8), 256],
    "a private `const` and 12 links": [...chain("", 12), 4096],
  });
});

// Each link doubles the instructions of the read, and a call of the entry may take 10,000 here.
describe("limit: a longer chain of private `const`s passes the instruction budget of a run; TypeScript gives 8192", () => {
  test("a private `const` and 13 links", () => {
    assert.equal(run(rowOf(chain("", 13))), "fault");
  });
});

/** A function with overloads that gives 5 when it is called with no argument. */
const OVERLOADED =
  "function n(): number; function n(a: number): number; function n(a: number = 5): number { return a; }";

describe("a private function with overloads in an imported module", () => {
  gives({
    "compiles where nothing uses it": [
      { "h.ts": `${OVERLOADED} export function go(): number { return 5; }` },
      'import { go } from "./h";',
      "return go();",
      5,
    ],
    "compiles where a type alone uses it": [
      { "h.ts": `${OVERLOADED} export function go(): number { const r: ReturnType<typeof n> = 5; return r; }` },
      'import { go } from "./h";',
      "return go();",
      5,
    ],
  });
});

describe("limit: a use of a function with overloads is refused; TypeScript gives 5 in each", () => {
  const { FunctionHasNoBody, UndefinedVariable } = LoweringDiagCode;
  const calledByGo = (overloads: string): readonly [...source: Source, code: number] => [
    { "h.ts": `${overloads} export function go(): number { return n(); }` },
    'import { go } from "./h";',
    "return go();",
    UndefinedVariable,
  ];
  refused({
    "private, a parameter with a default": calledByGo(OVERLOADED),
    "private, an optional parameter": calledByGo(
      "function n(): number; function n(a: number): number; function n(a?: number): number { return a ?? 5; }"
    ),
    "private, a rest parameter": calledByGo(
      "function n(): number; function n(a: number): number; function n(...a: number[]): number { return a.length + 5; }"
    ),
    "private, a call that gives every parameter": [
      {
        "h.ts":
          'function n(a: number): number; function n(a: string): number; function n(a: number | string): number { return typeof a === "number" ? a : a.length; } export function go(): number { return n(5); }',
      },
      'import { go } from "./h";',
      "return go();",
      UndefinedVariable,
    ],
    "`export default n;`": [
      { "h.ts": `${OVERLOADED} export default n;` },
      'import m from "./h";',
      "return m();",
      UndefinedVariable,
    ],
    exported: [
      { "h.ts": OVERLOADED.replaceAll("function n", "export function n") },
      'import { n } from "./h";',
      "return n();",
      FunctionHasNoBody,
    ],
    "of the entry file": [{}, OVERLOADED, "return n();", FunctionHasNoBody],
  });
});

describe("limit: a function with overloads that nothing uses is refused; TypeScript gives 5 in each", () => {
  refused({
    "of the entry file": [{}, OVERLOADED, "return 5;", LoweringDiagCode.FunctionHasNoBody],
    exported: [
      {
        "h.ts": `${OVERLOADED.replaceAll("function n", "export function n")} export function go(): number { return 5; }`,
      },
      'import { go } from "./h";',
      "return go();",
      LoweringDiagCode.FunctionHasNoBody,
    ],
  });
});

// `export default <expression>` holds the value the expression had, 5 here, whatever is stored to the variable later.
describe("limit: an import of `export default n;` of a `let` is refused; TypeScript gives 5", () => {
  const code = LoweringDiagCode.UndefinedVariable;
  const MODULE = { "h.ts": "let n = 5; export default n; export function bump(): void { n += 1; }" };
  refused({
    "stored to afterwards": [MODULE, 'import d, { bump } from "./h";', "bump(); return d;", code],
    "through a module between": [
      { ...MODULE, "mid.ts": 'export { default as d, bump } from "./h";' },
      'import { d, bump } from "./mid";',
      "bump(); return d;",
      code,
    ],
  });
});

// Such a `const` is set when the call site starts, and its initializer is lowered again at each read, in the System
// and in every top-level function: the program has one list of these consts.
describe("limit: a `const` of no fixed value that a System reads is evaluated at each read too", () => {
  const COUNTED = `import { System } from "wendoo";
export class C { static count = 0; } function note(): number { C.count++; return 4; } const k = note();
export const Sys = System({ name: "s", state: { z: 0 }, get(): number { return k; } });`;
  const CHANGED = `import { System } from "wendoo";
export class C { static n = 1; } const k = C.n + 1; export function get(): number { return k; }
export const Sys = System({ name: "s", state: { z: 0 }, m(): number { return k; } });`;
  gives({
    "an initializer with an effect, one read; TypeScript gives 41": [
      { "h.ts": COUNTED },
      'import { C, Sys } from "./h";',
      "const a = Sys.get(); return a * 10 + C.count;",
      42,
    ],
    "an initializer with an effect, two reads; TypeScript gives 81": [
      { "h.ts": COUNTED },
      'import { C, Sys } from "./h";',
      "const a = Sys.get() + Sys.get(); return a * 10 + C.count;",
      83,
    ],
    "an exported function that reads the same `const`, after its source changed; TypeScript gives 2": [
      { "h.ts": CHANGED },
      'import { C, get } from "./h";',
      "C.n = 9; return get();",
      10,
    ],
  });
});

// TypeScript emits no import for one that names types alone, so there the module never runs.
describe("limit: the variables of a module imported for a type alone are set; TypeScript gives 0", () => {
  const MODULES = {
    "a.ts": "export class C { static count = 0; } export function note(): number { C.count++; return 4; }",
    "h.ts": 'import { note } from "./a"; export interface T { x: number } const hidden = note();',
  };
  const BODY = "const t: T = { x: 1 }; return C.count * t.x;";
  gives({
    "`import type { T }`": [MODULES, 'import { C } from "./a"; import type { T } from "./h";', BODY, 1],
    "`import { type T }`": [MODULES, 'import { C } from "./a"; import { type T } from "./h";', BODY, 1],
    "`import { T }`": [MODULES, 'import { C } from "./a"; import { T } from "./h";', BODY, 1],
  });
});

describe("limit: a module imported with no names is not initialized; TypeScript gives 1", () => {
  gives({
    '`import "./h";` in the entry file': [
      {
        "a.ts": "export class C { static count = 0; } export function note(): number { C.count++; return 4; }",
        "h.ts": 'import { note } from "./a"; export const hidden = note();',
      },
      'import { C } from "./a"; import "./h";',
      "return C.count;",
      0,
    ],
  });
});

describe("limit: an imported file that holds an argument builder in a variable is refused; TypeScript gives 5", () => {
  refused({
    "`const p = param(...)`": [
      {
        "h.ts":
          'import { param } from "wendoo"; const p = param("v", { type: "number" }); export function get(): number { return 5; }',
      },
      'import { get } from "./h";',
      "return get();",
      LoweringDiagCode.UndefinedVariable,
    ],
  });
});

describe("a `const` an exported function reads, by its initializer and the code that calls the function", () => {
  /** The declarations above `const k`, its initializer, and a statement that changes what the initializer read. */
  type Initializer = readonly [declarations: string, initializer: string, change?: string];
  const INITIALIZERS = {
    literal: ["", "5"],
    text: ["", '"abcde".length'],
    sum: ["const base = 2;", "base + 3"],
    enumMember: ["enum E { A = 5 }", "E.A as number"],
    call: ["function five(): number { return 5; }", "five()"],
    math: ["", "Math.abs(-5)"],
    fromLet: ["let a = 4;", "a + 1", "a = 9;"],
    fromFunctionOfLet: ["let a = 4; function f(): number { return a; }", "f() + 1", "a = 9;"],
    fromExportedLet: ["export let a = 4;", "a + 1", "a = 9;"],
    fromList: ["const xs: number[] = [1, 2, 3, 4, 5];", "xs.length", "xs.push(0);"],
    fromStatic: ["export class C { static v = 4; }", "C.v + 1", "C.v = 9;"],
  } satisfies Record<string, Initializer>;
  type Name = keyof typeof INITIALIZERS;

  const systemOf = (call: string): string =>
    `const Sys = System({ name: "s", state: { z: 0 }, init(): void { this.z = ${call}; }, get(): number { return ${call}; } });`;
  const K = "class K { m(): number { return get(); } }";
  /** Each path reads the `const` twice and gives 505. The first two change its source between the reads. */
  const PATHS = {
    tile: ["", "const a = get(); bump(); return a * 100 + get();"],
    tileMethod: [K, "const a = new K().m(); bump(); return a * 100 + new K().m();"],
    system: [systemOf("get()"), "return Sys.z * 100 + Sys.get();"],
    systemMethod: [`${K} ${systemOf("new K().m()")}`, "return Sys.z * 100 + Sys.get();"],
  } as const;

  const sourceOf = (name: Name, path: keyof typeof PATHS): Row => {
    const [declarations, initializer, change = ""]: Initializer = INITIALIZERS[name];
    const [above, body] = PATHS[path];
    const module = `${declarations} const k: number = ${initializer};
export function bump(): void { ${change} } export function get(): number { return k; }`;
    return rowOf([{ "h.ts": module }, `import { bump, get } from "./h"; ${above}`, body]);
  };

  const NAMES = Object.keys(INITIALIZERS) as Name[];
  const COMPILED = NAMES.filter((name) => name !== "enumMember");
  for (const path of ["tile", "tileMethod"] as const) {
    for (const name of COMPILED) {
      test(`${name}, ${path}: the value it was set to`, () => {
        assert.equal(run(sourceOf(name, path)), 505);
      });
    }
  }
  for (const name of ["literal", "text", "sum", "call", "math"] as const) {
    test(`${name}, system: the value`, () => {
      assert.equal(run(sourceOf(name, "system")), 505);
    });
  }
  for (const name of ["literal", "sum"] as const) {
    test(`${name}, systemMethod: the value, of a fixed value`, () => {
      assert.equal(run(sourceOf(name, "systemMethod")), 505);
    });
  }

  // The slot of the `const`, or of the static field its initializer reads, is in the state of a call site.
  const NO_STATE: readonly (readonly [Name, keyof typeof PATHS])[] = [
    ["text", "systemMethod"],
    ["call", "systemMethod"],
    ["math", "systemMethod"],
    ["fromLet", "systemMethod"],
    ["fromFunctionOfLet", "systemMethod"],
    ["fromExportedLet", "systemMethod"],
    ["fromList", "systemMethod"],
    ["fromStatic", "systemMethod"],
    ["fromStatic", "system"],
  ];
  for (const [name, path] of NO_STATE) {
    test(`limit: ${name}, ${path}: nothing when the entry is called once, a fault when a brain starts; TypeScript gives 505`, () => {
      const row = sourceOf(name, path);
      assert.deepEqual(runRow(row).end, { kind: "value", text: "nothing" });
      assert.equal(runRow({ ...row, run: { thinks: 1 } }).end.kind, "fault");
    });
  }

  const { SystemModuleReferenceNotCarryable, UndefinedVariable } = LoweringDiagCode;
  for (const name of ["fromLet", "fromFunctionOfLet", "fromExportedLet", "fromList"] as const) {
    test(`limit: ${name}, system: refused; TypeScript gives 505`, () => {
      assert.deepEqual(refusedWith(sourceOf(name, "system")), [SystemModuleReferenceNotCarryable]);
    });
  }
  for (const path of ["tile", "tileMethod", "system", "systemMethod"] as const) {
    test(`limit: a member of a private enum, ${path}: refused; TypeScript gives 505`, () => {
      const codes = path === "system" ? [UndefinedVariable, SystemModuleReferenceNotCarryable] : [UndefinedVariable];
      assert.deepEqual(refusedWith(sourceOf("enumMember", path)), codes);
    });
  }
});

describe("the initializer of a `const` lowered at a read finds the names of its module, not those of the reader", () => {
  /** The exported declarations the initializer names, the rest of the module, the call of `get`, and what it gives. */
  type Shadowed = readonly [names: string, declarations: string, rest: string, call: string, gives: number];
  const CASES: Readonly<Record<string, Shadowed>> = {
    "a parameter": [
      "base",
      "export const base = 2;",
      "const k = base + 3; export function get(base: number): number { return k * 10 + base; }",
      "get(7)",
      57,
    ],
    "a parameter, with an exported `const`, which is read from its slot": [
      "base",
      "export const base = 2;",
      "export const k = base + 3; export function get(base: number): number { return k * 10 + base; }",
      "get(7)",
      57,
    ],
    "a local": [
      "base",
      "export const base = 2;",
      "const k = base + 3; export function get(): number { const base = 7; return k * 10 + base; }",
      "get()",
      57,
    ],
    "a parameter with the name of an enum": [
      "E",
      "export enum E { A = 5 }",
      "const k: number = E.A; export function get(E: number): number { return k * 10 + E; }",
      "get(7)",
      57,
    ],
    "two parameters, through a chain of `const`s": [
      "a",
      "export const a = 1;",
      "const b = a + 1; const k = b + 3; export function get(a: number, b: number): number { return k * 100 + a * 10 + b; }",
      "get(7, 8)",
      578,
    ],
    "a parameter in the condition of a `?:`": [
      "on",
      "export const on = true;",
      "const k = on ? 5 : 6; export function get(on: boolean): number { return on ? k : -k; }",
      "get(false)",
      -5,
    ],
    "a parameter in a template": [
      "who",
      'export const who = "ab";',
      `const k = \`\${who}!\`; export function get(who: string): number { return (k + who).length; }`,
      'get("xyz")',
      6,
    ],
    "a captured local": [
      "base",
      "export const base = 2;",
      "const k = base + 3; export function get(): number { const base = 7; const f = (): number => k * 10 + base; return f(); }",
      "get()",
      57,
    ],
  };
  for (const [title, [names, declarations, rest, call, expected]] of Object.entries(CASES)) {
    const giving = (files: Readonly<Record<string, string>>): number | "fault" =>
      run(rowOf([files, 'import { get } from "./h";', `return ${call};`]));
    test(`${title}, the name declared in the module`, () => {
      assert.equal(giving({ "h.ts": `${declarations} ${rest}` }), expected);
    });
    test(`${title}, the name imported by the module`, () => {
      assert.equal(giving({ "o.ts": declarations, "h.ts": `import { ${names} } from "./o"; ${rest}` }), expected);
    });
  }

  gives({
    "a parameter, with private names alone": [
      {
        "h.ts":
          "const base = 2; const k = base + 3; export function get(base: number): number { return k * 10 + base; }",
      },
      'import { get } from "./h";',
      "return get(7);",
      57,
    ],
    "a local, with private names alone": [
      {
        "h.ts":
          "const base = 2; const k = base + 3; export function get(): number { const base = 7; return k * 10 + base; }",
      },
      'import { get } from "./h";',
      "return get();",
      57,
    ],
    "a captured local, with private names alone": [
      {
        "h.ts":
          "const base = 2; const k = base + 3; export function get(): number { const base = 7; return (() => k * 10 + base)(); }",
      },
      'import { get } from "./h";',
      "return get();",
      57,
    ],
    "the variable of a loop": [
      {
        "h.ts":
          "const base = 2; const k = base + 3; export function get(): number { let t = 0; for (const base of [7]) { t += k * 10 + base; } return t; }",
      },
      'import { get } from "./h";',
      "return get();",
      57,
    ],
    "a parameter of a method of a System": [
      {
        "h.ts":
          'import { System } from "wendoo"; const base = 2; const k = base + 3; export const Sys = System({ name: "s", state: { z: 0 }, get(base: number): number { return k * 10 + base; } });',
      },
      'import { Sys } from "./h";',
      "return Sys.get(7);",
      57,
    ],
    "a parameter in the number of a template": [
      {
        "h.ts": `const a = 12; const k = \`x\${a}y\`; export function get(a: number): number { return k.length * 10 + a; }`,
      },
      'import { get } from "./h";',
      "return get(3);",
      43,
    ],
    "a parameter, with a `const` of an exported one": [
      {
        "h.ts":
          "export const a: number = 1 + (true ? 1 : 2); const k: number = a * 2; export function get(a: number): number { return k + a; }",
      },
      'import { get } from "./h";',
      "return get(1);",
      5,
    ],
    "a parameter that is a text": [
      {
        "h.ts":
          'export const s = "a" + "b" + "c"; const t = s + s; export function get(s: string): number { return (t + s).length; }',
      },
      'import { get } from "./h";',
      'return get("z");',
      7,
    ],
    "a local, with a `const` imported under another name": [
      {
        "a.ts": "export const base = 2;",
        "h.ts":
          'import { base as b } from "./a"; const k = b + 3; export function get(): number { const base = 1; return k * 10 + base; }',
      },
      'import { get } from "./h";',
      "return get();",
      51,
    ],
    "a store to a parameter of the name goes to the parameter": [
      {
        "h.ts":
          "let n = 5; const k = 1; export function get(k: number, n: number): number { k = k + 1; n++; return k * 10 + n; } export function own(): number { return n * 10 + k; }",
      },
      'import { get, own } from "./h";',
      "return get(2, 3) * 100 + own();",
      3451,
    ],
  });
});

describe("a `const` lowered at a read has its declared type, and is read wherever a name is", () => {
  const importGet = 'import { get } from "./h";';
  const NUMBERS = "export enum E { A = 5 }";
  gives({
    "a member of an enum under `number` computes": [
      { "h.ts": `${NUMBERS} const k: number = E.A; export function get(): number { return k + 1; }` },
      importGet,
      "return get();",
      6,
    ],
    "a member of an enum of texts under `string` computes": [
      {
        "h.ts":
          'export enum E { A = "five" } const k: string = E.A; export function get(): number { return (k + "!").length; }',
      },
      importGet,
      "return get();",
      5,
    ],
    "`typeof` of a member under `number` is that of a number": [
      {
        "h.ts": `${NUMBERS} const k: number = E.A; export function get(): number { const u: unknown = k; return typeof u === "number" ? 1 : 2; }`,
      },
      importGet,
      "return get();",
      1,
    ],
    "a member under no declared type computes": [
      { "h.ts": `${NUMBERS} const k = E.A; export function get(): number { return k + 1; }` },
      importGet,
      "return get();",
      6,
    ],
    "a member that a `?:` gives under `number` computes": [
      {
        "h.ts": `${NUMBERS} const on = true; const k: number = on ? E.A : 1; export function get(): number { return k + 1; }`,
      },
      importGet,
      "return get();",
      6,
    ],
    "a remainder": [
      { "h.ts": "const k = 5 % 3; export function get(): number { return k; }" },
      importGet,
      "return get();",
      2,
    ],
    "in a closure inside a closure": [
      {
        "h.ts":
          "const k = 5; export function get(): number { const f = () => { const g = () => k; return g(); }; return f(); }",
      },
      importGet,
      "return get();",
      5,
    ],
    "as a shorthand property": [
      {
        "h.ts":
          "const k = 5; interface O { k: number } export function get(): number { const o: O = { k }; return o.k; }",
      },
      importGet,
      "return get();",
      5,
    ],
  });
});

// TypeScript's module throws at the read of `k`. A private `const` is lowered at the read, and the slot of an exported
// one is not set yet.
describe("limit: an exported function reads a `const` of a fixed value before its declaration ran", () => {
  const moduleOf = (declaration: string): Record<string, string> => ({
    "h.ts": `export function get(): number { return k; } export const early = get(); ${declaration}`,
  });
  gives({
    "a private `const` gives the value": [
      moduleOf("const k = 5;"),
      'import { early } from "./h";',
      "return early ?? -1;",
      5,
    ],
    "an exported `const` gives nothing": [
      moduleOf("export const k = 5;"),
      'import { early } from "./h";',
      "return early ?? -1;",
      -1,
    ],
  });
});

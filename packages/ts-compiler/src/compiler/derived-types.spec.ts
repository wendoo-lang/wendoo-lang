/**
 * Struct types the lowering derives from the TypeScript checker: instances of
 * generic interfaces and type aliases, aliases that are not type literals
 * (intersections, mapped types), declarations outside user source (the
 * `wendoo` module's `TypeRef<T>`, a library interface), and object literals.
 *
 * The model under test:
 * - A derived type is never declared in the ambient declaration. The ambient
 *   built from services that compiled any program stays valid TypeScript and
 *   declares the types it declares for fresh services, so a later project on
 *   the same services compiles as it would on fresh ones.
 * - A type derived from a declaration in user source is keyed under its
 *   declaring module. Recompiling the project derives it again from the
 *   current source, two modules' or two projects' same-named declarations are
 *   two types, and an imported declaration is one type for every file that
 *   uses it.
 * - A derived type is no ambient type: a user declaration of the same name
 *   compiles on a warm registry as it does on a fresh one.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Dict, List, runtime } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { ExecutionContext, Scheduler } from "@wendoo/core/runtime";
import {
  CoreTypeIds,
  HandleTable,
  type LinkedBrainProgram,
  linkedBrainProgramFromBytes,
  linkedBrainProgramFromJson,
  linkedBrainProgramToBytes,
  linkedBrainProgramToJson,
  NativeType,
  NIL_VALUE,
  type NumberValue,
  type StructTypeDef,
  type Value,
  VmStatus,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";
import ts from "typescript";
import { expectDiagnostic } from "../testsupport/diag-coverage.js";
import { buildAmbientDeclarations } from "./ambient.js";
import { compileUserTile } from "./compile.js";
import { LoweringDiagCode } from "./diag-codes.js";
import { type CompileResult, UserTileProject } from "./project.js";
import type { CompileDiagnostic, UserAuthoredProgram } from "./types.js";
import { createVirtualCompilerHost } from "./virtual-host.js";

function mkCtx(): ExecutionContext {
  return {
    services: __test__createPlatformServices(),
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

function runNumber(services: BrainServices, prog: UserAuthoredProgram): number {
  const vmServices = __test__createPlatformServices({
    runtime: { functions: services.runtime.functions, types: services.runtime.types },
  }).runtime;
  const vm = new runtime.VM(prog, vmServices, { handles: new HandleTable(100) });
  const fiber = vm.spawnFiber(1, prog.entryFuncId, List.empty<Value>(), mkCtx());
  fiber.instrBudget = 5000;
  const result = vm.runFiber(fiber, mkScheduler());
  assert.equal(result.status, VmStatus.DONE);
  assert.equal(result.result?.t, NativeType.Number);
  return (result.result as NumberValue).v;
}

/** Compile `source` as the one file of project `namespace`, against an ambient built from `services` now. */
function compileAsProject(services: BrainServices, namespace: string, source: string) {
  return compileUserTile(source, {
    projectNamespace: namespace,
    ambientFiles: [{ path: "ambient.d.ts", content: buildAmbientDeclarations(services.runtime.types) }],
    services,
  });
}

function newProject(services: BrainServices, namespace: string): UserTileProject {
  return new UserTileProject({
    projectNamespace: namespace,
    ambientFiles: [{ path: "ambient.d.ts", content: buildAmbientDeclarations(services.runtime.types) }],
    services,
  });
}

function assertCompiledClean(result: CompileResult | undefined, label: string): UserAuthoredProgram {
  assert.ok(result, `${label}: a compile result`);
  assert.deepEqual(
    result.diagnostics.map((d) => d.code),
    [],
    `${label}: no diagnostics (${result.diagnostics.map((d) => d.message).join("; ")})`
  );
  assert.ok(result.program, `${label}: a program`);
  return result.program;
}

/** A sensor whose body is `body`, with `prelude` at module scope. */
function sensor(prelude: string, body: string): string {
  return `import { Sensor, NumberType, type Context, type TypeRef } from "wendoo";
${prelude}
export default Sensor({
  name: "probe",
  onExecute(ctx: Context): number {
    ${body}
  },
});
`;
}

const PLAIN_SENSOR = `import { Sensor, type Context } from "wendoo";
export default Sensor({
  name: "plain",
  onExecute(ctx: Context): number {
    return 1;
  },
});
`;

/**
 * First files that each make the lowering derive a struct from a named
 * declaration outside the file's own registered types. The library generic
 * case is itself a compile error; it still derives its type.
 */
const DERIVING_FIRST_FILES: readonly { label: string; source: string }[] = [
  {
    label: "a TypeRef token held in a const used as the shorthand member",
    source: `import { Sensor, NumberType, type Context } from "wendoo";
const returnType = NumberType;
export default Sensor({
  name: "probe",
  returnType,
  onExecute(ctx: Context): number {
    return 1;
  },
});
`,
  },
  { label: "a TypeRef token held in an unused const", source: sensor("const returnType = NumberType;", "return 1;") },
  { label: "a TypeRef token held in a let", source: sensor("let T = NumberType;", "return 1;") },
  {
    label: "a TypeRef token held in a const inside the body",
    source: sensor("", "const T = NumberType;\n    return 1;"),
  },
  { label: "a TypeRef token held in an object literal", source: sensor("const T = { n: NumberType };", "return 1;") },
  {
    label: "a TypeRef token passed to a helper parameter",
    source: sensor("function pick(t: TypeRef<number>): number { return 1; }", "return pick(NumberType);"),
  },
  {
    label: "a generic interface",
    source: sensor("interface Box<T> { v: T }", "const b: Box<number> = { v: 1 };\n    return b.v;"),
  },
  {
    label: "a generic type alias",
    source: sensor("type Pair<T> = { a: T; b: T };", "const p: Pair<number> = { a: 1, b: 2 };\n    return p.a;"),
  },
  {
    label: "a library generic",
    source: sensor("", "const a: ArrayLike<number> = [1, 2];\n    return 1;"),
  },
];

/** The deriving first files, plus first files whose derived or user types have other name forms. */
const AMBIENT_FIRST_FILES: readonly { label: string; source: string }[] = [
  ...DERIVING_FIRST_FILES,
  { label: "an object literal", source: sensor("", "const o = { a: 1, b: 2 };\n    return o.a;") },
  {
    label: "an intersection alias",
    source: sensor("type AB = { a: number } & { b: number };", "const x: AB = { a: 1, b: 2 };\n    return x.a;"),
  },
  {
    label: "a generic intersection alias",
    source: sensor("type W<T> = { v: T } & { k: number };", "const w: W<number> = { v: 1, k: 2 };\n    return w.v;"),
  },
  {
    label: "a mapped alias",
    source: sensor(
      'interface Spot { x: number; y: number }\ntype M = Pick<Spot, "x">;',
      "const m: M = { x: 1 };\n    return m.x;"
    ),
  },
  {
    label: "a wendoo-module interface",
    source: `import { Sensor, NumberType, type Context, type OutputSpec } from "wendoo";
export default Sensor({
  name: "probe",
  onExecute(ctx: Context): number {
    const o: OutputSpec = { name: "q", type: NumberType };
    return 1;
  },
});
`,
  },
  {
    label: "a user interface and a generic class",
    source: sensor(
      "interface Spot { x: number }\nclass Holder<T> { item: T; constructor(item: T) { this.item = item; } }",
      "const s: Spot = { x: 1 };\n    const h = new Holder<number>(2);\n    return s.x + h.item;"
    ),
  },
];

/**
 * Names an ambient source declares inside `declare module "wendoo"`: its
 * interfaces, its type aliases, and its `WendooTypeMap` members other than
 * nullable forms. A nullable form of a registered type (`"boolean?"`, from an
 * optional field a compile resolved) is a type-map entry naming an existing
 * type, not a declaration of a type, so the comparison leaves it out.
 */
function wendooModuleDeclarationNames(ambient: string): string[] {
  const sourceFile = ts.createSourceFile("ambient.d.ts", ambient, ts.ScriptTarget.Latest);
  const names: string[] = [];
  for (const statement of sourceFile.statements) {
    if (!ts.isModuleDeclaration(statement) || statement.name.text !== "wendoo") continue;
    const body = statement.body;
    if (!body || !ts.isModuleBlock(body)) continue;
    for (const member of body.statements) {
      if (ts.isInterfaceDeclaration(member)) {
        names.push(`interface ${member.name.text}`);
        if (member.name.text === "WendooTypeMap") {
          for (const property of member.members) {
            if (!property.name) continue;
            const key = property.name.getText(sourceFile);
            if (!key.endsWith('?"')) names.push(`map ${key}`);
          }
        }
      } else if (ts.isTypeAliasDeclaration(member)) {
        names.push(`type ${member.name.text}`);
      }
    }
  }
  return names.sort();
}

function syntaxDiagnosticCodes(ambient: string): number[] {
  const options: ts.CompilerOptions = { noLib: true, skipLibCheck: true };
  const host = createVirtualCompilerHost(new Map([["/ambient.d.ts", ambient]]), options);
  const program = ts.createProgram(["/ambient.d.ts"], options, host);
  return program.getSyntacticDiagnostics().map((d) => d.code);
}

describe("derived types: a later project on the same services", () => {
  for (const first of DERIVING_FIRST_FILES) {
    test(`compiles a plain sensor after ${first.label}`, () => {
      const services = __test__createBrainServices();
      compileAsProject(services, "first-project", first.source);
      const second = compileAsProject(services, "second-project", PLAIN_SENSOR);
      assertCompiledClean(second, "the second project");
    });
  }
});

/** A literal under a class is of a struct type derived from the class's fields and members. */
describe("derived types: the plain struct of a class, after the class changes on the same services", () => {
  const versions: readonly (readonly [prelude: string, literal: string, expected: number])[] = [
    ["class K { a = 1; b = 2; get g(): number { return 5; } }", "{ a: 3, b: 4, g: 6 }", 3460],
    ["class K { b = 2; a = 1; g = 5; }", "{ a: 3, b: 4, g: 6 }", 3460],
    ["class K { b = 2; c = 9; a = 1; get g(): number { return 5; } }", "{ a: 3, b: 4, c: 0, g: 6 }", 3460],
    ["class K { a = 1; b = 2; get g(): number { return 5; } }", "{ a: 3, b: 4, g: 6 }", 3460],
  ];
  const BODY = "return (o.a * 100 + o.b * 10 + o.g) * 10 + (o instanceof K ? 1 : 0) + (new K() instanceof K ? 0 : 1);";

  test("each version, recompiled in one project, reads its own fields", () => {
    const services = __test__createBrainServices();
    const project = newProject(services, "history-project");
    versions.forEach(([prelude, literal, expected], i) => {
      project.setFiles(new Map([["entry.ts", sensor(prelude, `const o: K = ${literal}; ${BODY}`)]]));
      const program = assertCompiledClean(project.compileAll().results.get("entry.ts"), `version ${i}`);
      assert.equal(runNumber(services, program), expected, `version ${i}`);
    });
  });
});

describe("derived types: the ambient declaration", () => {
  test("stays valid TypeScript and declares only what fresh services declare", () => {
    const services = __test__createBrainServices();
    const freshNames = wendooModuleDeclarationNames(
      buildAmbientDeclarations(__test__createBrainServices().runtime.types)
    );
    for (const first of AMBIENT_FIRST_FILES) {
      compileAsProject(services, "first-project", first.source);
      const ambient = buildAmbientDeclarations(services.runtime.types);
      assert.deepEqual(syntaxDiagnosticCodes(ambient), [], `after ${first.label}: the ambient parses`);
      assert.deepEqual(
        wendooModuleDeclarationNames(ambient),
        freshNames,
        `after ${first.label}: the ambient declares what fresh services declare`
      );
    }
  });
});

describe("derived types: a generic declaration in user source", () => {
  test("an edited generic interface compiles and runs with its edited shape", () => {
    const services = __test__createBrainServices();
    const project = newProject(services, "edit-project");
    project.updateFile(
      "box.ts",
      sensor("interface Box<T> { v: T }", "const b: Box<number> = { v: 1 };\n    return b.v;")
    );
    assert.equal(
      runNumber(services, assertCompiledClean(project.compileAll().results.get("box.ts"), "first shape")),
      1
    );
    project.updateFile(
      "box.ts",
      sensor("interface Box<T> { w: T; z: T }", "const b: Box<number> = { w: 2, z: 3 };\n    return b.w + b.z;")
    );
    assert.equal(
      runNumber(services, assertCompiledClean(project.compileAll().results.get("box.ts"), "edited shape")),
      5
    );
  });

  const BOX_V = sensor("interface Box<T> { v: T }", "const b: Box<number> = { v: 4 };\n    return b.v;");
  const BOX_WZ = sensor(
    "interface Box<T> { w: T; z: T }",
    "const b: Box<number> = { w: 2, z: 3 };\n    return b.w + b.z;"
  );

  test("two files of one project each run with their own same-named generic interface", () => {
    const services = __test__createBrainServices();
    const project = newProject(services, "two-file-project");
    project.updateFile("a.ts", BOX_V);
    project.updateFile("b.ts", BOX_WZ);
    const result = project.compileAll();
    assert.equal(runNumber(services, assertCompiledClean(result.results.get("a.ts"), "a.ts")), 4);
    assert.equal(runNumber(services, assertCompiledClean(result.results.get("b.ts"), "b.ts")), 5);
  });

  test("two projects on the same services each run with their own same-named generic interface", () => {
    const services = __test__createBrainServices();
    const first = compileAsProject(services, "first-project", BOX_V);
    const second = compileAsProject(services, "second-project", BOX_WZ);
    assert.equal(runNumber(services, assertCompiledClean(first, "first project")), 4);
    assert.equal(runNumber(services, assertCompiledClean(second, "second project")), 5);
  });

  test("an imported generic interface is one type for the helper module and the entry", () => {
    const services = __test__createBrainServices();
    const project = newProject(services, "import-project");
    project.updateFile(
      "helpers/box.ts",
      `export interface Box<T> { v: T }
export function makeBox(): Box<number> {
  return { v: 7 };
}
`
    );
    project.updateFile(
      "sensors/read.ts",
      `import { Sensor, type Context } from "wendoo";
import { type Box, makeBox } from "../helpers/box";
export default Sensor({
  name: "read",
  onExecute(ctx: Context): number {
    const b: Box<number> = makeBox();
    return b.v;
  },
});
`
    );
    const result = project.compileAll();
    assert.equal(runNumber(services, assertCompiledClean(result.results.get("sensors/read.ts"), "entry")), 7);
    const boxes: StructTypeDef[] = [];
    for (const [, def] of services.runtime.types.entries()) {
      if (def.coreType !== NativeType.Struct || def.nullable) continue;
      const fields = (def as StructTypeDef).fields;
      if (fields.size() === 1 && fields.get(0).name === "v" && fields.get(0).typeId === CoreTypeIds.Number) {
        boxes.push(def as StructTypeDef);
      }
    }
    assert.equal(boxes.length, 1, "one struct type for Box<number>");
  });
});

describe("derived types: aliases that are not type literals", () => {
  const SAME_NAMED: readonly { label: string; first: string; second: string }[] = [
    {
      label: "intersection alias",
      first: sensor("type AB = { a: number } & { b: number };", "const x: AB = { a: 1, b: 3 };\n    return x.a + x.b;"),
      second: sensor(
        "type AB = { c: number } & { d: number };",
        "const x: AB = { c: 2, d: 3 };\n    return x.c * x.d;"
      ),
    },
    {
      label: "mapped alias",
      first: sensor(
        'interface Spot { x: number; y: number }\ntype M = Pick<Spot, "x">;',
        "const m: M = { x: 4 };\n    return m.x;"
      ),
      second: sensor(
        'interface Spot { x: number; y: number }\ntype M = Pick<Spot, "y">;',
        "const m: M = { y: 6 };\n    return m.y;"
      ),
    },
  ];
  for (const c of SAME_NAMED) {
    test(`two projects on the same services each run with their own ${c.label}`, () => {
      const services = __test__createBrainServices();
      const first = compileAsProject(services, "first-project", c.first);
      const second = compileAsProject(services, "second-project", c.second);
      assert.equal(runNumber(services, assertCompiledClean(first, "first project")), 4);
      assert.equal(runNumber(services, assertCompiledClean(second, "second project")), 6);
    });
  }

  test("an edited intersection alias compiles and runs with its edited shape", () => {
    const services = __test__createBrainServices();
    const project = newProject(services, "edit-project");
    project.updateFile(
      "ab.ts",
      sensor("type AB = { a: number } & { b: number };", "const x: AB = { a: 1, b: 2 };\n    return x.a + x.b;")
    );
    assert.equal(runNumber(services, assertCompiledClean(project.compileAll().results.get("ab.ts"), "first shape")), 3);
    project.updateFile(
      "ab.ts",
      sensor("type AB = { c: number } & { d: number };", "const x: AB = { c: 2, d: 5 };\n    return x.c * x.d;")
    );
    assert.equal(
      runNumber(services, assertCompiledClean(project.compileAll().results.get("ab.ts"), "edited shape")),
      10
    );
  });

  test("a generic intersection alias is one type per type argument", () => {
    const services = __test__createBrainServices();
    const result = compileAsProject(
      services,
      "alias-project",
      sensor(
        "type W<T> = { v: T } & { k: number };",
        'const n: W<number> = { v: 1, k: 2 };\n    const s: W<string> = { v: "q", k: 3 };\n    return n.k + s.k;'
      )
    );
    assert.equal(runNumber(services, assertCompiledClean(result, "alias project")), 5);
    const vFieldTypes: string[] = [];
    for (const [, def] of services.runtime.types.entries()) {
      if (def.coreType !== NativeType.Struct || def.nullable) continue;
      const fields = (def as StructTypeDef).fields;
      if (fields.size() !== 2) continue;
      const v = fields.find((f) => f.name === "v");
      if (v && fields.find((f) => f.name === "k")) vFieldTypes.push(v.typeId);
    }
    assert.deepEqual(vFieldTypes.sort(), [CoreTypeIds.Number, CoreTypeIds.String].sort());
  });
});

/** Registered non-nullable struct types whose name contains `fragment`. */
function structsNamedLike(services: BrainServices, fragment: string): StructTypeDef[] {
  const found: StructTypeDef[] = [];
  for (const [, def] of services.runtime.types.entries()) {
    if (def.coreType !== NativeType.Struct || def.nullable) continue;
    if (def.name.includes(fragment)) found.push(def as StructTypeDef);
  }
  return found;
}

/**
 * A derived type is reserved under its name before its fields resolve, so a
 * field that refers back to the type being derived finds the reservation, as
 * a declared interface's field finds its declared type. A derivation whose
 * fields do not resolve leaves nothing registered, and a generic whose
 * instances name ever new instances fails with its own diagnostic.
 */
describe("derived types: recursive instances", () => {
  const NULLABLE_SELF_REFERENCES: readonly { label: string; prelude: string; type: string }[] = [
    { label: "a generic interface", prelude: "interface L<T> { v: T; next: L<T> | null }", type: "L<number>" },
    { label: "a generic type alias", prelude: "type L<T> = { v: T; next: L<T> | null };", type: "L<number>" },
    { label: "an intersection alias", prelude: "type L = { v: number } & { next: L | null };", type: "L" },
    {
      label: "a generic intersection alias",
      prelude: "type L<T> = { v: T } & { next: L<T> | null };",
      type: "L<number>",
    },
  ];
  for (const c of NULLABLE_SELF_REFERENCES) {
    test(`${c.label} whose field names the type itself compiles and runs`, () => {
      const services = __test__createBrainServices();
      const result = compileAsProject(
        services,
        "recursive-project",
        sensor(
          c.prelude,
          `const tail: ${c.type} = { v: 5, next: null };\n    const l: ${c.type} = { v: 4, next: tail };\n    return l.v + (l.next?.v ?? 0);`
        )
      );
      assert.equal(runNumber(services, assertCompiledClean(result, c.label)), 9);
      const derived = structsNamedLike(services, "::L");
      assert.equal(derived.length, 1, "one struct for the instance");
      const next = derived[0].fields.find((f) => f.name === "next");
      assert.ok(next, "a next field");
      assert.equal(services.runtime.types.get(next.typeId)?.nullable, true, "next is nullable");
      assert.equal(
        (services.runtime.types.get(next.typeId) as { baseTypeId?: string }).baseTypeId,
        derived[0].typeId,
        "next holds the instance's own type"
      );
    });
  }

  test("an intersection of declared interfaces whose field names the intersection compiles and runs", () => {
    const services = __test__createBrainServices();
    const result = compileAsProject(
      services,
      "recursive-project",
      sensor(
        "interface A { x: (A & B) | null }\ninterface B { y: number }",
        "const inner: A & B = { x: null, y: 3 };\n    const v: A & B = { x: inner, y: 4 };\n    return v.y + (v.x?.y ?? 0);"
      )
    );
    assert.equal(runNumber(services, assertCompiledClean(result, "intersection")), 7);
  });

  // A declared interface whose field holds its own type, not nullable,
  // registers with that field typed as itself; a derived instance of the
  // same shape does the same. Such a value can only be made by an assertion.
  const NON_NULLABLE: readonly { label: string; prelude: string; type: string }[] = [
    { label: "a declared interface", prelude: "interface L { v: number; next: L }", type: "L" },
    { label: "a generic interface", prelude: "interface L<T> { v: T; next: L<T> }", type: "L<number>" },
  ];
  for (const c of NON_NULLABLE) {
    test(`${c.label} whose field holds its own type, not nullable, registers that field as itself`, () => {
      const services = __test__createBrainServices();
      const result = compileAsProject(
        services,
        "recursive-project",
        sensor(c.prelude, `const l = { v: 4 } as ${c.type};\n    return l.v;`)
      );
      assert.equal(runNumber(services, assertCompiledClean(result, c.label)), 4);
      const registered = structsNamedLike(services, "::L");
      assert.equal(registered.length, 1, "one struct");
      assert.equal(registered[0].fields.find((f) => f.name === "next")?.typeId, registered[0].typeId);
    });
  }

  test("two generic interfaces that name each other compile and run", () => {
    const services = __test__createBrainServices();
    const result = compileAsProject(
      services,
      "recursive-project",
      sensor(
        "interface A<T> { v: T; b: B<T> | null }\ninterface B<T> { w: T; a: A<T> | null }",
        "const a: A<number> = { v: 1, b: { w: 2, a: { v: 4, b: null } } };\n    return a.v + (a.b?.w ?? 0) + (a.b?.a?.v ?? 0);"
      )
    );
    assert.equal(runNumber(services, assertCompiledClean(result, "mutual")), 7);
    assert.equal(structsNamedLike(services, "::A<").length, 1, "one struct for A<number>");
    assert.equal(structsNamedLike(services, "::B<").length, 1, "one struct for B<number>");
  });

  const EXPANDING: readonly { label: string; prelude: string; type: string }[] = [
    { label: "a generic interface", prelude: "interface X<T> { n: X<T[]> | null; v: number }", type: "X<number>" },
    {
      label: "a generic intersection alias",
      prelude: "type X<T> = { v: number } & { n: X<T[]> | null };",
      type: "X<number>",
    },
  ];
  for (const c of EXPANDING) {
    test(`${c.label} whose instances name ever new instances fails with its own diagnostic`, () => {
      const services = __test__createBrainServices();
      const result = compileAsProject(
        services,
        "expanding-project",
        sensor(c.prelude, `const x: ${c.type} = { n: null, v: 2 };\n    return x.v;`)
      );
      expectDiagnostic(result.diagnostics, LoweringDiagCode.DerivedTypeExpandsWithoutEnd);
      assert.equal(structsNamedLike(services, "::X").length, 0, "no instance stays registered");
    });
  }

  test("a derivation whose fields do not resolve leaves no instance and no nullable of it registered", () => {
    const services = __test__createBrainServices();
    const result = compileAsProject(
      services,
      "failing-project",
      sensor(
        "interface L<T> { v: T; next: L<T> | null; o: { x: number } }",
        "const l: L<number> = { v: 4, next: null, o: { x: 1 } };\n    return l.v;"
      )
    );
    assert.deepEqual(
      result.diagnostics.map((d) => d.code),
      [LoweringDiagCode.ObjectLiteralTypeUnresolvable]
    );
    for (const [, def] of services.runtime.types.entries()) {
      assert.ok(!def.name.includes("::L<"), `no type derived from L stays registered (${def.name})`);
    }
  });
});

/**
 * The derived name of an instance tells apart every two instances whose
 * fields can differ: a literal type argument, or a union of literal types, is
 * keyed by its literal text (a union in a fixed order), never widened to its
 * base type. A type argument the name cannot key -- an anonymous object type
 * -- is refused with its own diagnostic, never keyed by a placeholder.
 */
describe("derived types: instances that differ in a literal argument", () => {
  const TWO_INSTANCES: readonly { label: string; prelude: string; body: string; expected: number; base: string }[] = [
    {
      label: "Pick of two keys",
      prelude: "interface Spot { x: number; y: number }",
      body: 'const a: Pick<Spot, "x"> = { x: 1 };\n    const b: Pick<Spot, "y"> = { y: 5 };\n    return a.x + b.y;',
      expected: 6,
      base: "Pick<",
    },
    {
      label: "Record of two key unions",
      prelude: "",
      body: 'const a: Record<"a" | "b", number> = { a: 1, b: 2 };\n    const c: Record<"c" | "d", number> = { c: 3, d: 4 };\n    return a.a + a.b + c.c + c.d;',
      expected: 10,
      base: "Record<",
    },
    {
      label: "Record of two string enum members",
      prelude: 'enum K { A = "a", B = "b" }',
      body: "const a: Record<K.A, number> = { a: 1 };\n    const b: Record<K.B, number> = { b: 2 };\n    return a.a + b.b;",
      expected: 3,
      base: "Record<",
    },
    {
      label: "a generic interface of two number literals",
      prelude: "interface Tag<K> { k: K; n: number }",
      body: "const t1: Tag<1> = { k: 1, n: 2 };\n    const t2: Tag<2> = { k: 2, n: 3 };\n    return t1.k + t1.n + t2.k + t2.n;",
      expected: 8,
      base: "::Tag<",
    },
  ];
  for (const c of TWO_INSTANCES) {
    test(`${c.label} are two types that each compile and run`, () => {
      const services = __test__createBrainServices();
      const result = compileAsProject(services, "literal-project", sensor(c.prelude, c.body));
      assert.equal(runNumber(services, assertCompiledClean(result, c.label)), c.expected);
      assert.equal(structsNamedLike(services, c.base).length, 2, "two derived structs");
    });
  }

  test("two projects on the same services each run with their own Record of a key union", () => {
    const services = __test__createBrainServices();
    const first = compileAsProject(
      services,
      "first-project",
      sensor("", 'const r: Record<"a" | "b", number> = { a: 1, b: 3 };\n    return r.a + r.b;')
    );
    const second = compileAsProject(
      services,
      "second-project",
      sensor("", 'const r: Record<"c" | "d", number> = { c: 2, d: 3 };\n    return r.c * r.d;')
    );
    assert.equal(runNumber(services, assertCompiledClean(first, "first project")), 4);
    assert.equal(runNumber(services, assertCompiledClean(second, "second project")), 6);
  });

  // Each compile builds its own checker, so the union written `"b" | "a"`
  // holds its members in another order than the one written `"a" | "b"`.
  test("a key union written in two orders is one type", () => {
    const services = __test__createBrainServices();
    const first = compileAsProject(
      services,
      "first-project",
      sensor("", 'const r: Record<"a" | "b", number> = { a: 1, b: 3 };\n    return r.a + r.b;')
    );
    const second = compileAsProject(
      services,
      "second-project",
      sensor("", 'const r: Record<"b" | "a", number> = { a: 2, b: 5 };\n    return r.a + r.b;')
    );
    assert.equal(runNumber(services, assertCompiledClean(first, "first project")), 4);
    assert.equal(runNumber(services, assertCompiledClean(second, "second project")), 7);
    assert.equal(structsNamedLike(services, "Record<").length, 1, "one struct for both spellings");
  });

  test("an anonymous object type argument is refused with its own diagnostic", () => {
    const services = __test__createBrainServices();
    const result = compileAsProject(
      services,
      "anonymous-project",
      sensor("interface Box<T> { v: T }", "const b: Box<{ x: number }> = { v: { x: 1 } };\n    return b.v.x;")
    );
    expectDiagnostic(result.diagnostics, LoweringDiagCode.DerivedTypeArgumentNotNamed);
    assert.equal(structsNamedLike(services, "::Box").length, 0, "no instance registered");
  });

  test("an anonymous object type argument no field holds is refused too", () => {
    const services = __test__createBrainServices();
    const result = compileAsProject(
      services,
      "anonymous-project",
      sensor("interface Tagged<T> { n: number }", "const t: Tagged<{ x: number }> = { n: 1 };\n    return t.n;")
    );
    expectDiagnostic(result.diagnostics, LoweringDiagCode.DerivedTypeArgumentNotNamed);
  });

  // An argument with no type id of its own is keyed by the checker's text of
  // it (`any` and `unknown` by the any type's id); only an anonymous object
  // type is refused.
  const KEYED_BY_TEXT: readonly { label: string; prelude: string; body: string }[] = [
    {
      label: "a defaulted unknown argument",
      prelude: "interface Ev<T = unknown> { n: number }",
      body: "const e: Ev = { n: 2 };\n    return e.n;",
    },
    ...["any", "never", "[number, string]", "1n", "Promise<number>"].map((arg) => ({
      label: `the argument ${arg}`,
      prelude: "interface Tagged<T> { n: number }",
      body: `const t: Tagged<${arg}> = { n: 2 };\n    return t.n;`,
    })),
  ];
  for (const c of KEYED_BY_TEXT) {
    test(`${c.label} no field holds compiles and runs`, () => {
      const services = __test__createBrainServices();
      const result = compileAsProject(services, "keyed-project", sensor(c.prelude, c.body));
      assert.equal(runNumber(services, assertCompiledClean(result, c.label)), 2);
    });
  }

  test("a string literal argument and the same digits as a number are two types", () => {
    const services = __test__createBrainServices();
    const result = compileAsProject(
      services,
      "literal-project",
      sensor(
        "interface Tag<K> { k: K; n: number }",
        'const a: Tag<"1"> = { k: "1", n: 2 };\n    const b: Tag<1> = { k: 1, n: 3 };\n    return a.n + b.n + b.k;'
      )
    );
    assert.equal(runNumber(services, assertCompiledClean(result, "string and number")), 6);
    assert.equal(structsNamedLike(services, "::Tag<").length, 2, "two derived structs");
  });

  test("string literals holding a comma or a bar are not taken for two arguments or a union", () => {
    const services = __test__createBrainServices();
    const result = compileAsProject(
      services,
      "literal-project",
      sensor(
        "interface Tag<K> { k: K; n: number }",
        'const a: Tag<"a,b"> = { k: "a,b", n: 1 };\n    const b: Tag<"a|b"> = { k: "a|b", n: 2 };\n    const c: Tag<"a" | "b"> = { k: "a", n: 4 };\n    return a.n + b.n + c.n;'
      )
    );
    assert.equal(runNumber(services, assertCompiledClean(result, "comma and bar")), 7);
    assert.equal(structsNamedLike(services, "::Tag<").length, 3, "three derived structs");
  });

  test("the same member name of two enums keys two types", () => {
    const services = __test__createBrainServices();
    const result = compileAsProject(
      services,
      "literal-project",
      sensor(
        'enum E1 { A = "a", B = "b" }\nenum E2 { A = "x", B = "y" }',
        "const a: Record<E1.A, number> = { a: 1 };\n    const x: Record<E2.A, number> = { x: 2 };\n    return a.a + x.x;"
      )
    );
    assert.equal(runNumber(services, assertCompiledClean(result, "two enums")), 3);
    assert.equal(structsNamedLike(services, "Record<").length, 2, "two derived structs");
  });

  test("more than ten sibling instances of one generic in one file each derive", () => {
    const services = __test__createBrainServices();
    const decls: string[] = [];
    const terms: string[] = [];
    for (let i = 1; i <= 12; i++) {
      decls.push(`const t${i}: Tag<${i}> = { k: ${i}, n: 1 };`);
      terms.push(`t${i}.n`);
    }
    const result = compileAsProject(
      services,
      "sibling-project",
      sensor("interface Tag<K> { k: K; n: number }", `${decls.join("\n    ")}\n    return ${terms.join(" + ")};`)
    );
    assert.equal(runNumber(services, assertCompiledClean(result, "twelve instances")), 12);
    assert.equal(structsNamedLike(services, "::Tag<").length, 12, "twelve derived structs");
  });

  test("a generic whose instances nest a finite number of other instances through their fields compiles and runs", () => {
    const services = __test__createBrainServices();
    const result = compileAsProject(
      services,
      "nesting-project",
      sensor(
        "interface R<A, B> { a: A; next: R<B, A> | null }",
        'const r: R<number, string> = { a: 1, next: { a: "s", next: { a: 2, next: null } } };\n    return r.a + (r.next?.next?.a ?? 0);'
      )
    );
    assert.equal(runNumber(services, assertCompiledClean(result, "finite nesting")), 3);
    assert.equal(structsNamedLike(services, "::R<").length, 2, "R<number, string> and R<string, number>");
  });

  // Two instances that differ in a literal argument are two structs; an
  // object literal against a union of two structs is refused, as it is for
  // two declared interfaces of the same shapes.
  test("an object literal against a union of two literal instances is refused as against two declared structs", () => {
    const services = __test__createBrainServices();
    const result = compileAsProject(
      services,
      "union-project",
      sensor(
        'interface Msg<K extends string> { kind: K; n: number }\ntype M = Msg<"a"> | Msg<"b">;',
        'const m: M = { kind: "a", n: 4 };\n    return m.n;'
      )
    );
    assert.deepEqual(
      result.diagnostics.map((d) => d.code),
      [LoweringDiagCode.ObjectLiteralTypeUnresolvable]
    );
  });

  test("no registered name holds a placeholder for a type argument", () => {
    const services = __test__createBrainServices();
    compileAsProject(
      services,
      "anonymous-project",
      sensor("interface Tagged<T> { n: number }", "const t: Tagged<{ x: number }> = { n: 1 };\n    return t.n;")
    );
    for (const [, def] of services.runtime.types.entries()) {
      assert.ok(!def.name.includes("?>") && !def.name.includes("<?") && !def.name.includes(",?"), def.name);
    }
  });

  test("a program holding a struct keyed by literal arguments round-trips through the JSON and binary codecs", () => {
    const services = __test__createBrainServices();
    const program = assertCompiledClean(
      compileAsProject(
        services,
        "codec-project",
        sensor(
          'interface Spot { x: number; y: number }\nenum K { A = "a", B = "b" }',
          'const a: Pick<Spot, "x"> = { x: 1 };\n    const r: Record<"p" | "q", number> = { p: 2, q: 3 };\n    const e: Record<K.A, number> = { a: 4 };\n    return a.x + r.p + r.q + e.a;'
        )
      ),
      "codec project"
    );
    const linked: LinkedBrainProgram = { program, ruleIndex: new Dict<string, number>(), pages: List.empty() };
    const json = linkedBrainProgramToJson(linked);
    const structNames = (json.program.types ?? [])
      .filter((t) => t.tag === "struct")
      .map((t) => (t as { name: string }).name)
      .sort();
    assert.equal(structNames.length, 3, `three derived structs (${structNames.join(" | ")})`);
    for (const key of [',"x">', '<"p"|"q",', "::K>.A,"]) {
      assert.ok(
        structNames.some((name) => name.includes(key)),
        `a struct name keys an argument as ${key} (${structNames.join(" | ")})`
      );
    }
    const fromJson = linkedBrainProgramToJson(linkedBrainProgramFromJson(json));
    assert.deepEqual(fromJson.program.types, json.program.types, "JSON round-trip");
    const typeRegistry = services.runtime.types;
    const bytes = linkedBrainProgramToBytes(linked, { profileId: 1, precision: "f64", typeRegistry });
    const fromBytes = linkedBrainProgramToJson(
      linkedBrainProgramFromBytes(bytes, { precision: "f64", typeRegistry }).program
    );
    assert.deepEqual(fromBytes.program.types, json.program.types, "binary round-trip");
  });
});

/**
 * A derivation reports its problem to the compile step that resolved the
 * type. The diagnostic carries a line and column only when the declaration it
 * names is in the file that step compiles; two diagnostics are one only when
 * their code, position and message agree.
 */
describe("derived types: derivation diagnostics", () => {
  const ENDLESS = "export interface X<T> { n: X<T[]> | null; v: number }\n";

  /** The diagnostics a project's compile reports for `path`, with the TypeScript errors left out. */
  function diagnosticsAt(files: Record<string, string>, path: string, publishEntry = false): CompileDiagnostic[] {
    const services = __test__createBrainServices();
    const project = new UserTileProject({
      projectNamespace: "diag-project",
      ambientFiles: [{ path: "ambient.d.ts", content: buildAmbientDeclarations(services.runtime.types) }],
      services,
      publishEntry,
    });
    for (const [file, source] of Object.entries(files)) project.updateFile(file, source);
    return project.compileAll().results.get(path)?.diagnostics ?? [];
  }

  test("an endless generic declared in the compiled file is reported at its declaration", () => {
    const diags = diagnosticsAt(
      { "probe.ts": sensor(ENDLESS, "const x: X<number> = { n: null, v: 2 };\n    return x.v;") },
      "probe.ts"
    );
    const diag = expectDiagnostic(diags, LoweringDiagCode.DerivedTypeExpandsWithoutEnd);
    assert.notEqual(diag.line, undefined, "a position in the compiled file");
  });

  test("an endless generic declared in an imported file is reported without a position", () => {
    const diags = diagnosticsAt(
      {
        "helpers/x.ts": ENDLESS,
        "probe.ts": sensor(
          'import type { X } from "./helpers/x";',
          "const x: X<number> = { n: null, v: 2 };\n    return x.v;"
        ),
      },
      "probe.ts"
    );
    const diag = expectDiagnostic(diags, LoweringDiagCode.DerivedTypeExpandsWithoutEnd);
    assert.equal(diag.line, undefined, "no position from another file");
    assert.equal(diag.column, undefined);
  });

  test("two endless generics in two imported files are two diagnostics", () => {
    const diags = diagnosticsAt(
      {
        "a.ts": ENDLESS,
        "b.ts": ENDLESS.replace(/X/g, "Y"),
        "probe.ts": sensor(
          'import type { X } from "./a";\nimport type { Y } from "./b";',
          "const x: X<number> = { n: null, v: 2 };\n    const y: Y<number> = { n: null, v: 3 };\n    return x.v + y.v;"
        ),
      },
      "probe.ts"
    );
    assert.equal(diags.filter((d) => d.code === LoweringDiagCode.DerivedTypeExpandsWithoutEnd).length, 2);
  });

  test("an anonymous object argument written in an imported file is reported without a position", () => {
    const diags = diagnosticsAt(
      {
        "holder.ts":
          "export interface Box<T> { v: T }\nexport interface Holder { b: Box<{ x: number }> | null; n: number }\n",
        "probe.ts": sensor(
          'import type { Holder } from "./holder";',
          "const h: Holder = { b: null, n: 1 };\n    return h.n;"
        ),
      },
      "probe.ts"
    );
    const diag = expectDiagnostic(diags, LoweringDiagCode.DerivedTypeArgumentNotNamed);
    assert.equal(diag.line, undefined, "no position from another file");
  });

  /**
   * A type that is met again inside its own structure, with no struct reserved
   * on the way, has no finite name. `name` is what the diagnostic points at.
   */
  const SELF_NAMING: Record<string, { prelude: string; type: string; name: string }> = {
    "a union with a list of itself": { prelude: "type J = string | number | J[];", type: "J", name: "J" },
    "a list of itself": { prelude: "type J = J[];", type: "J", name: "J" },
    "a function over itself": { prelude: "type J = (f: J) => number;", type: "J", name: "J" },
    "a function that gives itself": { prelude: "type J = () => J;", type: "J", name: "J" },
    "a map of itself": { prelude: "type J = Map<string, J>;", type: "J", name: "J" },
    "a union with a record of itself": { prelude: "type J = number | { [k: string]: J };", type: "J", name: "J" },
    "a generic interface over itself": {
      prelude: "interface Box<T> { v: T }\ntype J = Box<J>;",
      type: "J",
      name: "J",
    },
    "an interface that is a function over itself": { prelude: "interface J { (f: J): number }", type: "J", name: "J" },
    "a generic alias": { prelude: "type Tree<T> = T | Tree<T>[];", type: "Tree<number>", name: "Tree" },
    "a list of a self-naming alias": { prelude: "type J = number | J[];", type: "J[]", name: "J" },
  };
  for (const [title, { prelude, type, name }] of Object.entries(SELF_NAMING)) {
    test(`${title} is reported at its declaration`, () => {
      const diags = diagnosticsAt(
        {
          "probe.ts": sensor(prelude, `const x: ${type} | undefined = undefined;\n    return x === undefined ? 1 : 2;`),
        },
        "probe.ts"
      );
      const diag = expectDiagnostic(diags, LoweringDiagCode.TypeContainsItself);
      const source = sensor(prelude, "").split("\n")[(diag.line ?? 0) - 1] ?? "";
      assert.equal(source.slice((diag.column ?? 0) - 1).startsWith(name), true, `${diag.line}:${diag.column}`);
      assert.equal(diags.filter((d) => d.code === LoweringDiagCode.TypeContainsItself).length, 1);
    });
  }

  test("two aliases that name each other are reported once, at one of them", () => {
    const diags = diagnosticsAt(
      {
        "probe.ts": sensor(
          "type A = number | B[];\ntype B = string | A[];",
          "const x: A | undefined = undefined;\n    return x === undefined ? 1 : 2;"
        ),
      },
      "probe.ts"
    );
    assert.equal(diags.filter((d) => d.code === LoweringDiagCode.TypeContainsItself).length, 1);
  });

  /** Sources whose cycle runs through a second declaration that is sound by itself. `at` is where the diagnostic points. */
  const LI = "type Li<X> = X[] | string;";
  const LISTS_Q = "const xs: Q[] = [];\n    return xs.length + 1;";
  const THROUGH_ANOTHER_DECLARATION: Record<string, { files?: Record<string, string>; source: string; at: string }> = {
    "an alias through a generic alias": {
      source: sensor(`${LI}\ntype Q = number | Li<Q>[];`, LISTS_Q),
      at: "Q = number",
    },
    "an alias through an imported generic alias": {
      files: { "li.ts": `export ${LI}` },
      source: sensor('import type { Li } from "./li";\ntype Q = number | Li<Q>[];', LISTS_Q),
      at: "Q = number",
    },
    // The type carries the alias `Readonly`, not `Q`, so `Box` is the one name of the file in the cycle.
    "a mapped generic instance over itself": {
      source: sensor("interface Box<X> { v?: X; w?: number }\ntype Q = Readonly<Box<Q>>;", LISTS_Q),
      at: "Box<X>",
    },
    "a list of a generic alias over the list": {
      source: sensor(`${LI}\ntype Q = Li<Q>[];`, LISTS_Q),
      at: "Q = Li",
    },
    "a type parameter through its constraint": {
      source: sensor(
        "interface C<X> { v: X }\nfunction f<T extends C<T>>(x: T): number {\n  const y = x;\n  return y ? 1 : 2;\n}",
        "return 1;"
      ),
      at: "T extends C<T>",
    },
    "a method over its own type, through an imported generic interface": {
      files: { "base.ts": "export interface Holds<X> { n: number }" },
      source: sensor(
        'import type { Holds } from "./base";\nclass K { m(p?: Holds<K["m"]>): number { return p ? 1 : 2; } }',
        "return new K().m();"
      ),
      at: "m(p?",
    },
    "a function over its own type, through an imported generic interface": {
      files: { "base.ts": "export interface Holds<X> { n: number }" },
      source: sensor(
        'import type { Holds } from "./base";\nfunction f(p?: Holds<typeof f>): number { return p ? 1 : 2; }',
        "return f();"
      ),
      at: "f(p?",
    },
    "a variable of a function type over itself": {
      source: sensor("let f: ((g: typeof f) => number) | undefined;", "return f ? 1 : 2;"),
      at: "(g: typeof f)",
    },
  };
  for (const [title, { files, source, at }] of Object.entries(THROUGH_ANOTHER_DECLARATION)) {
    test(`${title} is reported once, at a type that contains itself`, () => {
      const diags = diagnosticsAt({ ...files, "probe.ts": source }, "probe.ts").filter(
        (d) => d.code === LoweringDiagCode.TypeContainsItself
      );
      assert.equal(diags.length, 1);
      const line = source.split("\n")[(diags[0].line ?? 0) - 1] ?? "";
      assert.equal(line.slice((diags[0].column ?? 0) - 1).startsWith(at), true, `${diags[0].line}:${diags[0].column}`);
    });
  }

  // One annotation, so each source resolves one self-naming type.
  for (const [title, prelude] of Object.entries({
    "a ring of aliases through generic interfaces": `interface Box<X> { v: X }
type A = string | Box<B>;
type B = string | Box<C>[];
type C = string | Box<D>;
type D = string | Box<A>;`,
    "an alias over itself through ten generic interfaces": `${Array.from({ length: 10 }, (_, i) => `interface B${i}<X> { v: X }`).join("\n")}
type A = number | B0<B1<B2<B3<B4<B5<B6<B7<B8<B9<A>>>>>>>>>>;`,
  })) {
    test(`${title} is reported once`, () => {
      const diags = diagnosticsAt(
        { "probe.ts": sensor(prelude, "const xs: A[] = [];\n    return xs.length + 1;") },
        "probe.ts"
      );
      assert.equal(diags.filter((d) => d.code === LoweringDiagCode.TypeContainsItself).length, 1);
    });
  }

  test("a self-naming alias is not also reported for the function type argument that holds it", () => {
    const diags = diagnosticsAt(
      {
        "probe.ts": sensor(
          "interface Box<X> { n: number }\ntype A = number | Box<(a: A) => number>[];",
          "const xs: A[] = [];\n    return xs.length + 1;"
        ),
      },
      "probe.ts"
    );
    expectDiagnostic(diags, LoweringDiagCode.TypeContainsItself);
    assert.equal(
      diags.some((d) => d.code === LoweringDiagCode.DerivedTypeArgumentNotNamed),
      false
    );
  });

  test("a self-naming alias of an imported file is reported without a position", () => {
    const diags = diagnosticsAt(
      {
        "j.ts": "export type J = number | J[];",
        "probe.ts": sensor('import type { J } from "./j";', "const x: J[] = [];\n    return x.length;"),
      },
      "probe.ts"
    );
    assert.equal(expectDiagnostic(diags, LoweringDiagCode.TypeContainsItself).line, undefined);
  });

  // Each instance of `E` names an instance with other arguments, so no type is met twice.
  for (const [title, prelude] of Object.entries({
    "a union": "type E<T> = T | E<T[]>[];",
    "a function": "type E<T> = (x: T) => E<T[]>;",
    "a union with several members of itself":
      "type E<T> = T | E<T[]>[] | Map<string, E<T[]>> | ((x: E<T[]>) => E<T[]>);",
  })) {
    test(`${title} whose instances name ever new instances is reported as expanding without end`, () => {
      const diags = diagnosticsAt(
        {
          "probe.ts": sensor(
            prelude,
            "const x: E<number> | undefined = undefined;\n    return x === undefined ? 1 : 2;"
          ),
        },
        "probe.ts"
      );
      const diag = expectDiagnostic(diags, LoweringDiagCode.DerivedTypeExpandsWithoutEnd);
      assert.notEqual(diag.line, undefined, "a position in the compiled file");
    });
  }

  // `Readonly<Rec>` is a struct derived on demand, whose field `j` is refused.
  for (const [title, declared, body] of [
    ["a class with a field of the alias", "export class C { w = 1; v?: J; }", "return new C().w;"],
    [
      "a class with a union field through a struct that holds the alias",
      "export class C { w = 1; v?: number | Readonly<Rec>; }",
      "return new C().w;",
    ],
    [
      "an interface with a union field through a struct that holds the alias",
      "export interface C { w: number; v?: number | Readonly<Rec> }",
      "const c: C = { w: 1 };\n    return c.w;",
    ],
  ] as const) {
    test(`every tile that uses ${title} is refused, whichever compiles first`, () => {
      const use = sensor('import { C } from "./c";', body);
      const files = {
        "c.ts": `type J = number | J[];\ninterface Rec { n: number; j: J }\n${declared}`,
        "one.ts": use,
        "two.ts": use,
      };
      for (const path of ["one.ts", "two.ts"]) assert.ok(diagnosticsAt(files, path).length > 0, path);
    });
  }

  /** `A<depth>` is a list of lists, `depth` deep, written one alias at a time. */
  const listAliases = (depth: number) =>
    Array.from({ length: depth }, (_, i) => `type A${i + 1} = ${i === 0 ? "number" : `A${i}`}[];`).join("\n");

  test("a type that is deep and does not contain itself compiles and runs", () => {
    const services = __test__createBrainServices();
    const source = sensor(listAliases(48), "const xs: A48 = [];\n    return xs.length + 1;");
    const result = compileAsProject(services, "deep-project", source);
    assert.equal(runNumber(services, assertCompiledClean(result, "a list 48 deep")), 1);
  });

  test("a type nested deeper than the resolver follows is reported", () => {
    const diags = diagnosticsAt(
      { "probe.ts": sensor(listAliases(52), "const xs: A52 = [];\n    return xs.length + 1;") },
      "probe.ts"
    );
    expectDiagnostic(diags, LoweringDiagCode.DerivedTypeExpandsWithoutEnd);
  });

  /**
   * Each is nested in more types than the resolver follows with no struct reserved between:
   * a type argument is resolved for the name of its struct, before the struct is reserved.
   */
  const DEEP_THROUGH_ARGUMENTS: Record<string, string> = {
    "a chain of generic instances": `interface Box<X> { v?: X }
type A0 = number;
${Array.from({ length: 130 }, (_, i) => `type A${i + 1} = Box<A${i}>[];`).join("\n")}
type Q = A130;`,
    "an alias that expands without end through a mapped generic instance": `interface Box<X> { v?: X }
type E<T> = T | Readonly<Box<E<T[]>>>;
type Q = E<number>;`,
  };
  for (const [title, prelude] of Object.entries(DEEP_THROUGH_ARGUMENTS)) {
    test(`${title} is refused as nested too deep`, () => {
      const diags = diagnosticsAt(
        { "probe.ts": sensor(prelude, "const xs: Q[] = [];\n    return xs.length + 1;") },
        "probe.ts"
      );
      expectDiagnostic(diags, LoweringDiagCode.DerivedTypeExpandsWithoutEnd);
    });
  }

  /** Each reserves a struct at every step, so few types are nested since the innermost one, however many structs there are. */
  const MANY_STRUCTS: Record<string, string> = {
    "a chain of intersection aliases far longer than the bound": `type A0 = number;
${Array.from({ length: 130 }, (_, i) => `type A${i + 1} = { a?: number } & { v?: A${i} };`).join("\n")}
type Q = A130;`,
    "a recursive union of 62 intersection node types": `interface Base { id?: number }
${Array.from({ length: 62 }, (_, i) => `type N${i} = Base & { kind${i}?: string; kids?: Q[] };`).join("\n")}
type Q = ${Array.from({ length: 62 }, (_, i) => `N${i}`).join(" | ")};`,
  };
  for (const [title, prelude] of Object.entries(MANY_STRUCTS)) {
    test(`${title} compiles and runs`, () => {
      const services = __test__createBrainServices();
      const source = sensor(prelude, "const xs: Q[] = [];\n    return xs.length + 1;");
      const result = compileAsProject(services, "many-structs-project", source);
      assert.equal(runNumber(services, assertCompiledClean(result, title)), 1);
    });
  }

  // `| undefined` takes the alias off the union, so the outermost type with a name is an instance of `Box`.
  for (const [title, files, declared] of [
    ["in the compiled file", {}, "interface Box<X> { n?: number }"],
    ["of another module", { "box.ts": "export interface Box<X> { n?: number }" }, 'import type { Box } from "./box";'],
  ] as const) {
    test(`an endless alias over a generic interface ${title} is reported once, at the alias`, () => {
      const source = sensor(
        `${declared}\ntype E<T> = T | Box<E<T[]>>;\ntype Q = E<number>;`,
        "const x: Q | undefined = undefined;\n    return 1;"
      );
      const diags = diagnosticsAt({ ...files, "probe.ts": source }, "probe.ts").filter(
        (d) => d.code === LoweringDiagCode.DerivedTypeExpandsWithoutEnd
      );
      assert.equal(diags.length, 1);
      const line = source.split("\n")[(diags[0].line ?? 0) - 1] ?? "";
      assert.equal(line.slice((diags[0].column ?? 0) - 1).startsWith("E<T>"), true, `${diags[0].line}`);
    });
  }

  test("a deep alias in one annotation is reported once, at the alias the annotation names", () => {
    const prelude = listAliases(60);
    const source = sensor(prelude, "const xs: A60[] = [];\n    return xs.length + 1;");
    const diags = diagnosticsAt({ "probe.ts": source }, "probe.ts").filter(
      (d) => d.code === LoweringDiagCode.DerivedTypeExpandsWithoutEnd
    );
    assert.equal(diags.length, 1);
    const line = source.split("\n")[(diags[0].line ?? 0) - 1] ?? "";
    assert.equal(line.slice((diags[0].column ?? 0) - 1).startsWith("A60 "), true);
  });

  test("a deep type written without an alias is reported once, without a position", () => {
    const diags = diagnosticsAt(
      { "probe.ts": sensor("", `const xs: number${"[]".repeat(60)} = [];\n    return 1;`) },
      "probe.ts"
    ).filter((d) => d.code === LoweringDiagCode.DerivedTypeExpandsWithoutEnd);
    assert.deepEqual(
      diags.map((d) => d.line),
      [undefined]
    );
  });

  /** A type that comes round through a struct that is reserved while its fields resolve has a name. */
  const THROUGH_A_STRUCT: Record<string, { prelude: string; body: string; gives: number }> = {
    "a list of a generic instance that holds the list": {
      prelude: "interface A<T> { v: T; kids: L }\ntype L = A<number>[];",
      body: "const l: L = [{ v: 1, kids: [{ v: 5, kids: [] }] }];\n    return l[0].kids[0].v;",
      gives: 5,
    },
    "a map of a generic instance that holds the map": {
      prelude: "interface A<T> { v: T; m: M }\ntype M = Map<string, A<number>>;",
      body: 'const m: M = new Map<string, A<number>>();\n    m.set("a", { v: 6, m });\n    return m.get("a")!.m.get("a")!.v;',
      gives: 6,
    },
    "a function over a generic instance that holds the function": {
      prelude: "interface A<T> { v: T; f: F[] }\ntype F = (a: A<number>) => number;",
      body: "const f: F = (a: A<number>): number => a.v;\n    const a: A<number> = { v: 4, f: [f] };\n    return a.f[0](a);",
      gives: 4,
    },
    "a union with a generic instance that holds the union": {
      prelude: "interface A<T> { v: T; kids: U[] }\ntype U = A<number> | string;",
      body: 'const u: U[] = [{ v: 3, kids: ["a"] }];\n    return (u[0] as A<number>).v;',
      gives: 3,
    },
    "a union with an intersection that holds the union": {
      prelude: "interface P { p: number }\ntype I = P & { kids: U[] };\ntype U = I | string;",
      body: 'const u: U[] = [{ p: 1, kids: ["a", "b"] }, "c"];\n    return (u[0] as I).kids.length;',
      gives: 2,
    },
  };
  for (const [title, { prelude, body, gives }] of Object.entries(THROUGH_A_STRUCT)) {
    test(`${title} compiles`, () => {
      const services = __test__createBrainServices();
      const result = compileAsProject(services, "through-project", sensor(prelude, body));
      assert.deepEqual(result.diagnostics, []);
      assert.equal(runNumber(services, result.program!), gives);
    });
  }

  test("a self-naming alias leaves the other tiles of the project, and the next compile, as they are", () => {
    const services = __test__createBrainServices();
    const project = new UserTileProject({
      projectNamespace: "diag-project",
      ambientFiles: [{ path: "ambient.d.ts", content: buildAmbientDeclarations(services.runtime.types) }],
      services,
    });
    const use = (prelude: string) =>
      sensor(prelude, "const x: J | undefined = undefined;\n    return x === undefined ? 1 : 2;");
    project.updateFile("probe.ts", use("type J = number | J[];"));
    project.updateFile("other.ts", PLAIN_SENSOR);
    const first = project.compileAll().results;
    expectDiagnostic(first.get("probe.ts")?.diagnostics ?? [], LoweringDiagCode.TypeContainsItself);
    assert.deepEqual(first.get("other.ts")?.diagnostics, []);
    project.updateFile("probe.ts", use("type J = number | string[];"));
    const second = project.compileAll().results.get("probe.ts");
    assert.ok(second);
    assert.equal(runNumber(services, assertCompiledClean(second, "the corrected alias")), 1);
  });

  const SHAPER = (prelude: string, valueType: string) => `import { Shaper, NumberType, type Context } from "wendoo";
${prelude}
export default Shaper({
  id: "diag-shaper",
  name: "diag",
  input: NumberType,
  output: NumberType,
  onSignal(ctx: Context, value: number | ${valueType}): number {
    return 1;
  },
});
`;
  const THROUGH: readonly { label: string; code: LoweringDiagCode; prelude: string; type: string }[] = [
    {
      label: "an endless generic",
      code: LoweringDiagCode.DerivedTypeExpandsWithoutEnd,
      prelude: ENDLESS,
      type: "X<number>",
    },
    {
      label: "a self-naming alias",
      code: LoweringDiagCode.TypeContainsItself,
      prelude: "export type J = number | J[];",
      type: "J",
    },
    {
      label: "an anonymous object argument",
      code: LoweringDiagCode.DerivedTypeArgumentNotNamed,
      prelude: "interface Box<T> { v: T }",
      type: "Box<{ x: number }>",
    },
  ];
  for (const c of THROUGH) {
    test(`${c.label} in a shaper's signal type is reported`, () => {
      expectDiagnostic(diagnosticsAt({ "shape.ts": SHAPER(c.prelude, c.type) }, "shape.ts"), c.code);
    });

    test(`${c.label} in a type the entry module publishes is reported`, () => {
      const diags = diagnosticsAt(
        {
          "index.ts": `${c.prelude}\nexport interface Holder { h: ${c.type} | null; n: number }\n`,
          "probe.ts": PLAIN_SENSOR,
        },
        "index.ts",
        true
      );
      expectDiagnostic(diags, c.code);
    });
  }
});

describe("derived types: no ambient type", () => {
  /** A first project that derives the `wendoo` module's `OutputSpec` under its bare name. */
  const DERIVES_OUTPUT_SPEC = `import { Sensor, NumberType, type Context, type OutputSpec } from "wendoo";
export default Sensor({
  name: "probe",
  onExecute(ctx: Context): number {
    const o: OutputSpec = { name: "q", type: NumberType };
    return 1;
  },
});
`;

  const SAME_NAMED: readonly { label: string; source: string }[] = [
    {
      label: "a user interface",
      source: sensor("interface OutputSpec { k: number }", "const o: OutputSpec = { k: 3 };\n    return o.k;"),
    },
    {
      label: "a user type alias",
      source: sensor("type OutputSpec = { k: number };", "const o: OutputSpec = { k: 3 };\n    return o.k;"),
    },
    // Instances of a generic user interface resolve by its module-qualified
    // name, never by the bare name the derived type holds.
    {
      label: "a generic user interface",
      source: sensor("interface OutputSpec<T> { k: T }", "const o: OutputSpec<number> = { k: 3 };\n    return o.k;"),
    },
  ];
  for (const c of SAME_NAMED) {
    test(`${c.label} named like a derived wendoo-module type compiles on a warm registry`, () => {
      const services = __test__createBrainServices();
      compileAsProject(services, "first-project", DERIVES_OUTPUT_SPEC);
      const second = compileAsProject(services, "second-project", c.source);
      assert.equal(runNumber(services, assertCompiledClean(second, "second project")), 3);
    });
  }
});

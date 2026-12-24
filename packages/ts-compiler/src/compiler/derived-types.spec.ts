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

/**
 * How deep the instances of a generic declaration may nest while their structs are derived.
 *
 * - An instance is refused where ten instances of its declaration are being derived around
 *   it. One whose type arguments are all plain is refused where fifty over plain arguments
 *   are, and the ten does not apply to it.
 * - An argument is plain by its own kind, whatever is inside it: one of the keyword types from
 *   `string` to `never` that `PLAIN` lists, an enum user code declares or a member of one, a
 *   number or boolean literal, a string literal of at most 64 characters, a type parameter, or a
 *   type without call signatures that the checker names by a class, an interface or an alias of
 *   an object type, with no type arguments of its own.
 * - Over all declarations, a struct inside 250 others and a type inside 700 others are refused.
 * - A refusal ends the whole type resolution: it gives one `DerivedTypeExpandsWithoutEnd`, and
 *   every struct still being derived is dropped, with the structs completed inside it. Any other
 *   struct completed before it stays.
 * - An instance with a field whose type has no id gives no struct. Within one type resolution it
 *   is derived once, however many places name it; the next resolution derives it again.
 */
describe("derived types: instances nested inside one another", () => {
  const upTo = (count: number, write: (i: number) => string, separator = "\n") =>
    Array.from({ length: count }, (_, i) => write(i)).join(separator);

  /** `count` interfaces, `S0` the outermost, each holding `wrap` of the next. */
  const chain = (count: number, wrap: (name: string) => string) =>
    Array.from(
      { length: count },
      (_, i) => `interface S${i} { v?: number; z?: number; n?: ${i < count - 1 ? wrap(`S${i + 1}`) : "number"} }`
    );
  const CHAIN_BODY = "const s: S0 = { v: 4 };\n    return s.v! + (s.n === undefined ? 1 : 2);";

  /** A table `Nx` of `count` states, `s0` the first; the last leads to `last`, by default itself. */
  const table = (count: number, last = `"s${count - 1}"`) =>
    `type Nx = { ${upTo(count, (i) => `s${i}: ${i < count - 1 ? `"s${i + 1}"` : last}`, "; ")} };`;

  /** `X` over `T`, then over a list of it, and so on, ending at a type that is `lists` lists deep. */
  const growingTo = (lists: number) =>
    `interface X<T> { v?: T; n?: T extends unknown${"[]".repeat(lists)} ? number : X<T[]> }`;

  /** `count` struct types inside one another, `A<count>` the outermost, no two of one declaration. */
  const intersections = (count: number) =>
    `type A0 = number;\n${upTo(count, (i) => `type A${i + 1} = { a?: number } & { v?: A${i} };`)}`;

  const compileOnFresh = (prelude: string, body: string) => {
    const services = __test__createBrainServices();
    return { services, result: compileAsProject(services, "nested-project", sensor(prelude, body)) };
  };
  const expandingCount = (result: CompileResult) =>
    result.diagnostics.filter((d) => d.code === LoweringDiagCode.DerivedTypeExpandsWithoutEnd).length;

  const WRAPS: Record<string, (name: string) => string> = {
    Readonly: (name) => `Readonly<${name}>`,
    Partial: (name) => `Partial<${name}>`,
    Required: (name) => `Required<${name}>`,
    Pick: (name) => `Pick<${name}, "n">`,
    Omit: (name) => `Omit<${name}, "z">`,
  };
  for (const [title, wrap] of Object.entries(WRAPS)) {
    for (const [order, declared] of [
      ["the outer one first", chain(12, wrap)],
      ["the inner one first", chain(12, wrap).reverse()],
    ] as const) {
      test(`twelve interfaces that each hold ${title} of the next, ${order}, compile and run`, () => {
        const { services, result } = compileOnFresh(declared.join("\n"), CHAIN_BODY);
        assert.equal(runNumber(services, assertCompiledClean(result, title)), 5);
      });
    }
  }

  const TAG_BODY =
    'const b: Tag<"t11"> = { name: "t11" };\n    const a: Tag<"t0"> = { name: "t0", kids: [b, b] };\n    return a.kids!.length;';
  /** An instance over each state of the table. */
  const STATES = `interface St<K extends keyof Nx> { k?: K; next?: St<Nx[K]> }`;
  /** The same for the states, and one instance over an argument that is no state. */
  const STATES_AND_END = "interface St<K> { k?: K; n?: K extends keyof Nx ? St<Nx[K]> : number }";
  /** `St` over lists of a state takes one list off at each step, then goes through the states. */
  const LISTS_THEN_STATES =
    "interface St<K> { k?: K; n?: K extends (infer U)[] ? St<U> : K extends keyof Nx ? St<Nx[K]> : number }";
  /**
   * 98 structs of seven types each (the alias, the union of its optional field and five
   * lists), `A98` the outermost, around `A0`, which has the alias, the union and eleven
   * lists. `innermost`, the element of the last list, is inside 699 types.
   */
  const manyTypes = (innermost: string) =>
    `type A0 = { a?: number } & { v?: ${innermost}${"[]".repeat(11)} };
${upTo(98, (i) => `type A${i + 1} = { a?: number } & { v?: A${i}${"[]".repeat(5)} };`)}`;

  /** Struct `name`, with two fields that each hold the instance of `next` over the next state, and one with no type id. */
  const twoLinksAndNoId = (name: string, next: string) =>
    `interface ${name}<N extends keyof Nx> { a?: ${next}<Nx[N]> | number; b?: ${next}<Nx[N]> | number; c?: unknown }`;
  const unused = (type: string) => `const x: ${type} | undefined = undefined;\n    return x === undefined ? 1 : 2;`;

  const COMPILES: Record<string, { prelude: string; body: string; gives: number }> = {
    "a recursive union of twelve instances of one interface": {
      prelude: `interface Tag<N extends string> { name?: N; kids?: Nd[] }\ntype Nd = ${upTo(12, (i) => `Tag<"t${i}">`, " | ")};`,
      body: TAG_BODY,
      gives: 2,
    },
    "a recursive union of twelve instances of one object alias": {
      prelude: `type Tag<N extends string> = { name?: N; kids?: Nd[] };\ntype Nd = ${upTo(12, (i) => `Tag<"t${i}">`, " | ")};`,
      body: TAG_BODY,
      gives: 2,
    },
    "a recursive mapped alias over a chain of twelve interfaces": {
      prelude: `type Deep<T> = { [K in keyof T]?: Deep<T[K]> };\n${chain(12, (name) => name).join("\n")}`,
      body: "const d: Deep<S0> = { v: 7 };\n    return d.v!;",
      gives: 7,
    },
    "ten nested instances over lists": {
      prelude: growingTo(10),
      body: "const x: X<number[]> = { v: [6] };\n    return x.v![0];",
      gives: 6,
    },
    "a table of fifty states": {
      prelude: `${table(50)}\n${STATES}`,
      body: 'const b: St<"s1"> = { k: "s1" };\n    const a: St<"s0"> = { k: "s0", next: b };\n    return a.next!.k!.length;',
      gives: 2,
    },
    "an instance over a list inside nine over literals": {
      prelude: `${table(9, "string[]")}\n${STATES_AND_END}`,
      body: 'const a: St<"s0"> = { k: "s0" };\n    return a.k!.length;',
      gives: 2,
    },
    "fifty instances over literals inside nine over lists": {
      prelude: `${table(50)}\n${LISTS_THEN_STATES}`,
      body: `const a: St<"s0"${"[]".repeat(9)}> = { k: [] };\n    return a.k!.length + 1;`,
      gives: 1,
    },
    "twelve instances over lists beside one another inside one": {
      prelude: `interface X<T> { v?: T; n?: T extends number ? ${upTo(12, (i) => `X<string[]${"[]".repeat(i)}>`, " | ")} : number }`,
      body: "const x: X<number> = { v: 5 };\n    return x.v!;",
      gives: 5,
    },
    "250 structs inside one another": {
      prelude: intersections(250),
      body: "const x: A250 = { a: 8 };\n    return x.a!;",
      gives: 8,
    },
    "a type inside 699 others": {
      prelude: manyTypes("number"),
      body: "const x: A98 = { a: 8 };\n    return x.a!;",
      gives: 8,
    },
    "sixty instances over literals beside one another inside one": {
      prelude: `type Leafs = ${upTo(60, (i) => `X<"l${i}">`, " | ")};\ninterface X<K extends string> { k?: K; kids?: K extends "root" ? Leafs[] : number }`,
      body: 'const r: X<"root"> = { k: "root" };\n    return r.k === "root" ? 1 : 2;',
      gives: 1,
    },
    "260 structs beside one another inside one": {
      prelude: `interface Box<K extends string> { k?: K }\ninterface Holder<T> { t?: T; ${upTo(260, (i) => `f${i}?: Box<"k${i}">`, "; ")} }`,
      body: "const h: Holder<number> = { t: 1 };\n    return h.t!;",
      gives: 1,
    },
    // In each of the next two, the instances in `a` and in `b` have one derived name. The one in `a` gives no
    // struct, because a field of type `unknown` has no type id; the one in `b` is another type and has a struct.
    "an instance over a type parameter after one over unknown without a struct": {
      prelude: `interface Box<T> { v?: T }
interface P<T> { w: number; a?: Box<unknown> | number; b?: Box<T> }
function f<T>(x: T): number { const p: P<T> = { w: 3, b: { v: x } }; return p.w + (p.b === undefined ? 0 : 1); }`,
      body: "return f(2);",
      gives: 4,
    },
    "an instance over any after one over unknown without a struct": {
      prelude: `interface Q<T> { z?: number; v?: 0 extends 1 & T ? number : T }
interface H<T> { w: T; a?: Q<unknown> | number; b?: Q<any> }`,
      body: "const h: H<number> = { w: 3, b: { z: 2 } };\n    return h.w + (h.b!.z ?? 0);",
      gives: 5,
    },
    // No instance below gets a struct, and each names the next one twice. Derived at every mention, thirty
    // states would be 2^30 derivations.
    "thirty states without a struct, each named by two unions": {
      prelude: `${table(30)}\n${twoLinksAndNoId("X", "X")}`,
      body: unused('X<"s0">'),
      gives: 1,
    },
    "thirty states without a struct, through two declarations in turn": {
      prelude: `${table(30)}\n${twoLinksAndNoId("X", "Y")}\n${twoLinksAndNoId("Y", "X")}`,
      body: unused('X<"s0">'),
      gives: 1,
    },
    "thirty states without a struct, each named in a list of a union and in a parameter": {
      prelude: `${table(30)}\ninterface X<N extends keyof Nx> { a?: (X<Nx[N]> | number)[]; b?: (x: X<Nx[N]>) => void; c?: unknown }`,
      body: unused('X<"s0">'),
      gives: 1,
    },
    // The parameter `a` has no type id, so the id of `Hidden` is the plain function type, and `F` is never resolved.
    "an argument that holds an endless type which its type id leaves out": {
      prelude: `type F<S extends string> = S extends "stop" ? never : (a: { z: number }, b: F<\`\${S}\${S}\`>) => void;
type Hidden = (a: { z: number }, b: F<"ab">) => void;
interface G<T> { v?: number; t?: T }`,
      body: "const g: G<Hidden> = { v: 9 };\n    return g.v!;",
      gives: 9,
    },
  };
  for (const [title, { prelude, body, gives }] of Object.entries(COMPILES)) {
    test(`${title}: compiles and runs`, () => {
      const { services, result } = compileOnFresh(prelude, body);
      assert.equal(runNumber(services, assertCompiledClean(result, title)), gives);
    });
  }

  /**
   * Each is refused with one `DerivedTypeExpandsWithoutEnd`, reported where the source text `at`
   * begins, and no struct stays registered except the declared table `Nx` and the declared `Leaf`.
   */
  const REFUSED: Record<string, { prelude: string; body: string; at: string }> = {
    "eleven nested instances over lists": { prelude: growingTo(11), body: unused("X<number[]>"), at: "X<T>" },
    "a table of 51 states": { prelude: `${table(51)}\n${STATES}`, body: unused('St<"s0">'), at: "St<K" },
    "an instance over a list inside ten over literals": {
      prelude: `${table(10, "string[]")}\n${STATES_AND_END}`,
      body: unused('St<"s0">'),
      at: "St<K>",
    },
    "51 instances over literals inside nine over lists": {
      prelude: `${table(51)}\n${LISTS_THEN_STATES}`,
      body: unused(`St<"s0"${"[]".repeat(9)}>`),
      at: "St<K>",
    },
    "251 structs inside one another": { prelude: intersections(251), body: unused("A251"), at: "A251 " },
    // The refused instance or alias is in a union, which has an id without it, so the struct around that union
    // would be registered if the refusal did not cover the whole resolution.
    "a table of 52 states, each link in a union with a struct": {
      prelude: `interface Leaf { q?: number }\n${table(52)}\ninterface St<K extends keyof Nx> { k?: K; next?: St<Nx[K]> | Leaf }`,
      body: 'const a: St<"s0"> = { k: "s0" };\n    return a.k === "s0" ? 1 : 2;',
      at: "St<K",
    },
    "253 structs inside one another, each link in a union with a struct": {
      prelude: `interface Leaf { q?: number }\ntype A0 = { a?: number } & { v?: number };\n${upTo(252, (i) => `type A${i + 1} = { a?: number } & { v?: A${i} | Leaf };`)}`,
      body: "const x: A252 = { a: 1 };\n    return x.a!;",
      at: "A252 ",
    },
    // The instance beside each link is complete when the link is derived. It ends no count but its own.
    "twelve instances over a list, each with a complete instance beside the link": {
      prelude: `${table(12)}\ninterface St<K extends keyof Nx, E> { k?: K; e?: E; side?: E extends number[] ? St<K, string[]> : number; next?: E extends number[] ? St<Nx[K], number[]> : number }`,
      body: unused('St<"s0", number[]>'),
      at: "St<K",
    },
    // The type past the bound is the parameter `number`. A function type whose parameter has no id still has the
    // plain function id, so `A0` would compile if the refusal did not cover the whole resolution.
    "a type inside 700 others": {
      prelude: manyTypes("((a: number) => void)"),
      body: "const x: A98 = { a: 8 };\n    return x.a!;",
      at: "A98 ",
    },
    "an endless generic over lists": {
      prelude: "interface X<T> { v?: T; n?: X<T[]> }",
      body: unused("X<number>"),
      at: "X<T>",
    },
    "an endless generic through Pick": {
      prelude: 'interface X<T> { v?: T; n?: Pick<X<() => T>, "n"> }',
      body: unused("X<number>"),
      at: "X<T>",
    },
    "an interface with a field over each of two endless generics": {
      prelude:
        "interface Y<T> { v?: T; n?: Y<T[]> }\ninterface Z<T> { v?: T; n?: Z<T[]> }\ninterface X<T> { v?: T; w?: number | Y<T>; z?: string | Z<T> }",
      body: unused("X<number>"),
      at: "Y<T>",
    },
    "an argument that doubles beside three states that go round": {
      prelude: 'interface X<T, K = "a"> { v?: T; n?: X<T | T[], K extends "a" ? "b" : K extends "b" ? "c" : "a"> }',
      body: unused("X<number>"),
      at: "X<T, K",
    },
    "a string literal that doubles": {
      prelude: `interface X<K extends string> { k?: K; n?: X<\`\${K}\${K}\`> }`,
      body: unused('X<"a">'),
      at: "X<K",
    },
    // The text is longer than 64 characters from the sixth instance on, so the ten applies.
    "a string literal that doubles between brackets": {
      prelude: `interface X<S extends string> { v?: number; n?: X<S extends \`(\${infer M})\` ? \`(\${M},\${M})\` : never> }`,
      body: unused('X<"(a)">'),
      at: "X<S",
    },
    "a table of 200 states with eight lists between": {
      prelude: `${table(200)}\ninterface St<K extends keyof Nx> { k?: K; next?: St<Nx[K]>[][][][][][][][] }`,
      body: unused('St<"s0">'),
      at: "St<K",
    },
  };
  for (const [title, { prelude, body, at }] of Object.entries(REFUSED)) {
    test(`${title}: refused once, and no struct of it stays registered`, () => {
      const { services, result } = compileOnFresh(prelude, body);
      assert.equal(expandingCount(result), 1);
      const diag = expectDiagnostic(result.diagnostics, LoweringDiagCode.DerivedTypeExpandsWithoutEnd);
      const line = sensor(prelude, body).split("\n")[(diag.line ?? 0) - 1] ?? "";
      assert.equal(line.slice((diag.column ?? 0) - 1).startsWith(at), true, `${diag.line}:${diag.column}`);
      assert.deepEqual(
        structsNamedLike(services, "nested-project").flatMap((def) =>
          /::(Nx|Leaf)$/.test(def.name) ? [] : [def.name]
        ),
        []
      );
    });
  }

  // Each instance is ten types: itself, the union of its optional field and eight lists. Fifty of them are 500, under the 700.
  test("a table of fifty states with eight lists between compiles and runs", () => {
    const { services, result } = compileOnFresh(
      `${table(50)}\ninterface St<K extends keyof Nx> { k?: K; next?: St<Nx[K]>[][][][][][][][] }`,
      'const a: St<"s0"> = { k: "s0" };\n    return a.k!.length;'
    );
    assert.equal(runNumber(services, assertCompiledClean(result, "eight lists")), 2);
  });

  test("a value of an instance without a struct, thirty states deep, is refused where it is written and read", () => {
    const { result } = compileOnFresh(
      `${table(30)}\n${twoLinksAndNoId("X", "X")}`,
      'const x: X<"s0"> = { a: 3 };\n    return x.a === 3 ? 1 : 2;'
    );
    assert.deepEqual(
      result.diagnostics.map((d) => d.code),
      [LoweringDiagCode.ObjectLiteralTypeUnresolvable, LoweringDiagCode.NoOperatorOverload]
    );
  });

  // `H<number>` gets no struct, because its field `bad` has a type argument with no name. The compile reports that
  // argument once, at the argument, however many statements derive `H<number>`.
  test("an instance that gives no struct is derived again by the next type resolution", () => {
    const holder = (argument: string) =>
      `interface Named { z: number }\ninterface Box<T> { v?: T }\ninterface H<T> { t?: T; bad?: Box<${argument}> }`;
    const one = "const a: H<number> = { t: 1 };\n    return 1;";
    const two = "const a: H<number> = { t: 1 };\n    const b: H<number> = { t: 2 };\n    return a.t! + b.t!;";
    const services = __test__createBrainServices();
    const codes = (body: string) =>
      compileAsProject(services, "nested-project", sensor(holder("{ z: number }"), body)).diagnostics.map(
        (d) => d.code
      );
    const { ObjectLiteralTypeUnresolvable, DerivedTypeArgumentNotNamed } = LoweringDiagCode;
    assert.deepEqual(codes(one), [ObjectLiteralTypeUnresolvable, DerivedTypeArgumentNotNamed]);
    const ofTwo = codes(two);
    assert.equal(ofTwo.filter((code) => code === ObjectLiteralTypeUnresolvable).length, 2);
    assert.equal(ofTwo.filter((code) => code === DerivedTypeArgumentNotNamed).length, 1);
    assert.deepEqual(codes(two), ofTwo);
    const corrected = compileAsProject(services, "nested-project", sensor(holder("Named"), two));
    assert.equal(runNumber(services, assertCompiledClean(corrected, "the corrected argument")), 3);
  });

  /** What the arguments below name. */
  const DECLARED = `interface I { a?: number }
class C { a = 1; }
type Alias = { a?: number };
type AliasOfFunction = (a: number) => number;
type AliasOfList = number[];
type AliasOfUnion = "a" | "b";
interface Generic<T> { v?: T }
type GenericAlias<T> = { v?: T };
enum E { A, B, C }
enum Text { Long = "${"m".repeat(65)}", Short = "s" }`;
  const PLAIN: Record<string, string> = {
    string: "string",
    number: "number",
    boolean: "boolean",
    undefined: "undefined",
    null: "null",
    void: "void",
    any: "any",
    unknown: "unknown",
    never: "never",
    "an enum": "E",
    "an enum member": "E.A",
    "an enum of strings": "Text",
    "an enum member whose value is 65 characters": "Text.Long",
    "a number literal": "7",
    "a boolean literal": "true",
    "a string literal of 64 characters": `"${"a".repeat(64)}"`,
    "a type parameter": "P",
    "an interface": "I",
    "a class": "C",
    "an alias of an object type": "Alias",
  };
  const NOT_PLAIN: Record<string, string> = {
    "a string literal of 65 characters": `"${"a".repeat(65)}"`,
    "a template literal type": `\`a\${string}\``,
    "a string-mapping type": "Uppercase<string>",
    "a union of two literals": '"a" | "b"',
    "a union of two members of an enum of three": "E.A | E.B",
    "an alias of a union": "AliasOfUnion",
    "an intersection": "I & Alias",
    "a list": "number[]",
    "an alias of a list": "AliasOfList",
    "a tuple": "[number, number]",
    "a map": "Map<string, number>",
    "a function": "(a: number) => number",
    "an alias of a function": "AliasOfFunction",
    "a mapped type written in place": '{ [K in "a"]: number }',
    "an instance of a generic interface": "Generic<number>",
    "an instance of a generic alias": "GenericAlias<number>",
  };
  /** Twelve nested instances of `X`, over the states of the table beside the argument. */
  const twelveBeside = (argument: string, declared = "") =>
    compileOnFresh(
      `${DECLARED}\n${declared}\n${table(12)}
interface X<K extends keyof Nx, T> { k?: K; n?: X<Nx[K], T> }
function use<P>(p?: P): number { const x: X<"s0", ${argument}> = { k: "s0" }; return x.k!.length; }`,
      "return use<number>();"
    );
  for (const [title, argument] of Object.entries(PLAIN)) {
    test(`twelve nested instances over ${title} compile and run`, () => {
      const { services, result } = twelveBeside(argument);
      assert.equal(runNumber(services, assertCompiledClean(result, title)), 2);
    });
  }
  for (const [title, argument] of Object.entries(NOT_PLAIN)) {
    test(`twelve nested instances over ${title} are refused once`, () => {
      assert.equal(expandingCount(twelveBeside(argument).result), 1);
    });
  }

  // The checker gives one type object for a generic class and for its instance over its own parameters.
  test("twelve nested instances over a generic class with its own type parameter are refused once", () => {
    const { result } = compileOnFresh(
      `${table(12)}
interface X<K extends keyof Nx, T> { k?: K; n?: X<Nx[K], T> }
class Box<T> { v?: T; size(): number { const x: X<"s0", Box<T>> = { k: "s0" }; return x.k!.length; } }`,
      "return new Box<number>().size();"
    );
    assert.equal(expandingCount(result), 1);
  });

  // The declaration of such an interface is refused by itself, with another code.
  test("twelve nested instances over an interface with a call signature are refused once as nested too deep", () => {
    assert.equal(expandingCount(twelveBeside("Callable", "interface Callable { (a: number): number }").result), 1);
  });

  /** A generic `X` by how it is declared; `body` is the type of its field `n`. */
  const KINDS: Record<string, (body: string) => string> = {
    interface: (body) => `interface X<T> { v?: T; n?: ${body} }`,
    "object alias": (body) => `type X<T> = { v?: T; n?: ${body} };`,
    "intersection alias": (body) => `interface Base { b?: number }\ntype X<T> = Base & { v?: T; n?: ${body} };`,
    "mapped alias": (body) => `type X<T> = { [K in "v" | "n"]?: K extends "n" ? ${body} : T };`,
    class: (body) => `class X<T> { v?: T; n?: ${body}; }`,
  };
  /** Where an instance `t` of `X` is written. Each gives 1 without a value of the type. */
  const PLACES: Record<string, (t: string) => { above?: string; body: string }> = {
    "a nullable variable": (t) => ({ body: `const x: ${t} | null = null;\n    return x === null ? 1 : 2;` }),
    "a list of a union": (t) => ({ body: `const xs: (${t} | number)[] = [4];\n    return xs.length;` }),
    "a class field": (t) => ({ above: `class C { w = 1; f?: ${t}; }`, body: "return new C().w;" }),
    "a parameter property": (t) => ({
      above: `class C { w = 1; constructor(public f?: ${t}) {} }`,
      body: "return new C().w;",
    }),
    "an interface field": (t) => ({
      above: `interface H { w: number; f?: ${t} }`,
      body: "const h: H = { w: 1 };\n    return h.w;",
    }),
    "a field beside a StructType instance": (t) => ({
      above: `import { StructType, type StructOf } from "wendoo";
const S = StructType({ name: "s", fields: { a: "number" } });
interface H { s: StructOf<typeof S>; f?: ${t} }`,
      body: "const h: H = { s: S({ a: 1 }) };\n    return h.s.a;",
    }),
    "the parameter of a helper": (t) => ({
      above: `function h(x?: ${t}): number { return x === undefined ? 1 : 2; }`,
      body: "return h();",
    }),
    "the result of a helper": (t) => ({
      above: `function h(): ${t} | undefined { return undefined; }`,
      body: "return h() === undefined ? 1 : 2;",
    }),
  };
  const TWELVE = `type Nd = ${upTo(12, (i) => `X<"t${i}">`, " | ")};`;
  for (const [kind, declare] of Object.entries(KINDS)) {
    for (const [place, write] of Object.entries(PLACES)) {
      test(`twelve instances of a generic ${kind}, in ${place}, compile and run, declared above and below`, () => {
        const { above = "", body } = write('X<"t0">');
        const declared = `${declare("Nd[]")}\n${TWELVE}`;
        for (const prelude of [`${declared}\n${above}`, `${above}\n${declared}`]) {
          const { services, result } = compileOnFresh(prelude, body);
          assert.equal(runNumber(services, assertCompiledClean(result, place)), 1);
        }
      });

      // Every instance of a class declared at module level is one struct, so it does not expand.
      const isOneStruct = kind === "class";
      test(`a generic ${kind} that names X<T[]>, in ${place}, ${isOneStruct ? "compiles and runs" : "is refused once"}`, () => {
        const { above = "", body } = write("X<number>");
        const declared = declare("X<T[]>");
        for (const prelude of [`${declared}\n${above}`, `${above}\n${declared}`]) {
          const { services, result } = compileOnFresh(prelude, body);
          if (isOneStruct) assert.equal(runNumber(services, assertCompiledClean(result, place)), 1);
          else assert.equal(expandingCount(result), 1);
        }
      });
    }
  }

  test("a generic class declared in a function is derived for each instance", () => {
    const use = (t: string) => `const x: ${t} | undefined = undefined;\n    return x === undefined ? 1 : 2;`;
    const finite = compileOnFresh("", `${KINDS.class("Nd[]")}\n${TWELVE}\n${use('X<"t0">')}`);
    assert.equal(runNumber(finite.services, assertCompiledClean(finite.result, "twelve instances")), 1);
    const expanding = compileOnFresh("", `${KINDS.class("X<T[]>")}\n${use("X<number>")}`);
    assert.equal(expandingCount(expanding.result), 1);
  });

  test("a generic in the state of a System compiles when it ends and is refused once when it does not", () => {
    const state = (t: string) => `import { System } from "wendoo";
const Sy = System({ name: "sy", state: { count: 0, f: undefined as ${t} | undefined }, think(ctx: Context) { this.count += 1; } });`;
    const finite = compileOnFresh(`${KINDS.interface("Nd[]")}\n${TWELVE}\n${state('X<"t0">')}`, "return Sy.count;");
    assertCompiledClean(finite.result, "twelve instances");
    const expanding = compileOnFresh(`${KINDS.interface("X<T[]>")}\n${state("X<number>")}`, "return Sy.count;");
    assert.equal(expandingCount(expanding.result), 1);
  });

  // The declaration is in another file than the one compiled, so the diagnostic has no position.
  for (const [entered, first, second] of [
    ["the interface that wraps", "A", "a"],
    ["the interface that does not", "B", "b"],
  ] as const) {
    test(`a ring over two modules, entered at ${entered}, is refused once when a link wraps and compiles when none does`, () => {
      const compileRing = (link: string) => {
        const services = __test__createBrainServices();
        const project = newProject(services, "nested-project");
        project.updateFile("a.ts", `import type { B } from "./b";\nexport interface A<T> { v?: T; n?: B<${link}> }`);
        project.updateFile("b.ts", 'import type { A } from "./a";\nexport interface B<T> { w?: T; n?: A<T> }');
        project.updateFile(
          "probe.ts",
          sensor(
            `import type { ${first} } from "./${second}";`,
            `const x: ${first}<number> | undefined = undefined;\n    return x === undefined ? 1 : 2;`
          )
        );
        const result = project.compileAll().results.get("probe.ts");
        assert.ok(result);
        return { services, result };
      };
      const expanding = compileRing("T[]").result;
      assert.equal(expandingCount(expanding), 1);
      const diag = expectDiagnostic(expanding.diagnostics, LoweringDiagCode.DerivedTypeExpandsWithoutEnd);
      assert.deepEqual([diag.line, diag.column], [undefined, undefined]);
      const finite = compileRing("T");
      assert.equal(runNumber(finite.services, assertCompiledClean(finite.result, "no link wraps")), 1);
    });
  }

  // Only structs whose derivation is in progress are counted; one derived earlier is found by its name.
  test("a type past a bound compiles where a part of it is derived before the whole", () => {
    const part = `interface Part { x?: X<number${"[]".repeat(5)}> }`;
    const whole = "interface Whole { v?: number; x?: X<number> }";
    const body = "const w: Whole = { v: 2 };\n    return w.v!;";
    const partFirst = compileOnFresh([growingTo(10), part, whole].join("\n"), body);
    assert.equal(runNumber(partFirst.services, assertCompiledClean(partFirst.result, "the part first")), 2);
    const wholeFirst = compileOnFresh([growingTo(10), whole, part].join("\n"), body);
    assert.equal(expandingCount(wholeFirst.result), 1);
  });

  test("an endless generic that nothing outside its declaration names compiles", () => {
    const { services, result } = compileOnFresh("export interface X<T> { v?: T; n?: X<T[]> }", "return 1;");
    assert.equal(runNumber(services, assertCompiledClean(result, "declared alone")), 1);
  });

  test("a refused generic leaves nothing for the next compile, of its project or of another", () => {
    const endless = sensor("interface X<T> { v?: T; n?: X<T[]> }", unused("X<number>"));
    const corrected = sensor("interface X<T> { v?: T; n?: X<T> }", "const x: X<number> = { v: 3 };\n    return x.v!;");
    const structsOf = (services: BrainServices) =>
      structsNamedLike(services, "nested-project").map((def) => `${def.name} ${def.fields.size()}`);
    const compileCorrected = (project: UserTileProject, services: BrainServices) => {
      project.updateFile("probe.ts", corrected);
      const result = project.compileAll().results.get("probe.ts");
      assert.equal(runNumber(services, assertCompiledClean(result, "the corrected generic")), 3);
    };

    const fresh = __test__createBrainServices();
    compileCorrected(newProject(fresh, "nested-project"), fresh);

    const warm = __test__createBrainServices();
    const project = newProject(warm, "nested-project");
    project.updateFile("probe.ts", endless);
    const refused = project.compileAll().results.get("probe.ts");
    assert.ok(refused);
    assert.equal(expandingCount(refused), 1);
    assert.deepEqual(structsOf(warm), []);
    compileCorrected(project, warm);
    assert.deepEqual(structsOf(warm), structsOf(fresh));
    compileCorrected(newProject(warm, "nested-other"), warm);
  });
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

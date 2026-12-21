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
import { List, runtime } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { ExecutionContext, Scheduler } from "@wendoo/core/runtime";
import {
  CoreTypeIds,
  HandleTable,
  NativeType,
  NIL_VALUE,
  type NumberValue,
  type StructTypeDef,
  type Value,
  VmStatus,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";
import ts from "typescript";
import { buildAmbientDeclarations } from "./ambient.js";
import { compileUserTile } from "./compile.js";
import { type CompileResult, UserTileProject } from "./project.js";
import type { UserAuthoredProgram } from "./types.js";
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

/**
 * The types a blocked entry's last good program was compiled with.
 *
 * Each compile pass removes the project's user types from the registry and
 * registers again the types the entries it lowers declare or derive. An entry
 * a TypeScript error blocks (its own, or an imported file's) is not lowered,
 * so the pass registers none of its types; the entry keeps its last good
 * program, and the pass registers again each type that program was compiled
 * with that is absent, with the definition it had. A type the pass registered
 * itself (a helper module another entry compiled) is left as the pass made
 * it. The definitions are the ones the program was compiled with, taken when
 * it compiled; a type is registered again only when the pass itself removed
 * it, and a kept program is not used when an enum it uses is registered
 * without the members it was compiled with.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List, runtime } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { ExecutionContext, Scheduler } from "@wendoo/core/runtime";
import {
  HandleTable,
  NativeType,
  NIL_VALUE,
  type NumberValue,
  type StructTypeDef,
  type Value,
  VmStatus,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";
import { buildAmbientDeclarations } from "./ambient.js";
import { collectParams } from "./arg-spec-utils.js";
import { type ProjectCompileResult, UserTileProject } from "./project.js";
import type { UserAuthoredProgram } from "./types.js";

function mkCtx(platform: ExecutionContext["services"]): ExecutionContext {
  return {
    services: platform,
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

/** Run `prog`'s entry on a VM over the registry `services` compiled it against; return its number result. */
function runNumber(services: BrainServices, prog: UserAuthoredProgram, args: Value[] = []): number {
  const platform = __test__createPlatformServices({
    runtime: { functions: services.runtime.functions, types: services.runtime.types },
  });
  const vm = new runtime.VM(prog, platform.runtime, { handles: new HandleTable(100) });
  const fiber = vm.spawnFiber(1, prog.entryFuncId, List.from(args), mkCtx(platform));
  fiber.instrBudget = 5000;
  const result = vm.runFiber(fiber, mkScheduler());
  assert.equal(result.status, VmStatus.DONE, `the program runs (${JSON.stringify(result)})`);
  assert.equal(result.result?.t, NativeType.Number);
  return (result.result as NumberValue).v;
}

function newProject(services: BrainServices): UserTileProject {
  return new UserTileProject({
    projectNamespace: "kept-project",
    ambientFiles: [{ path: "ambient.d.ts", content: buildAmbientDeclarations(services.runtime.types) }],
    services,
  });
}

/** A sensor with a stable id whose body is `body`, with `prelude` at module scope. */
function sensor(prelude: string, body: string): string {
  return `import { Sensor, type Context } from "wendoo";
${prelude}
export default Sensor({
  id: "snkept0000000001",
  name: "kept",
  onExecute(ctx: Context): number {
    ${body}
  },
});
`;
}

/** `source` with a TypeScript error added at module scope. */
function withTypeError(source: string): string {
  return `${source}\nconst bad: number = "s";\n`;
}

function programAt(result: ProjectCompileResult, path: string): UserAuthoredProgram | undefined {
  return result.results.get(path)?.program;
}

function hasTsError(result: ProjectCompileResult, path: string): boolean {
  return (result.tsErrors.get(path) ?? []).some((d) => d.severity === "error");
}

/** Registered non-nullable struct type whose name ends with `suffix`. */
function structNamed(services: BrainServices, suffix: string): StructTypeDef | undefined {
  for (const [, def] of services.runtime.types.entries()) {
    if (def.coreType === NativeType.Struct && !def.nullable && def.name.endsWith(suffix)) {
      return def as StructTypeDef;
    }
  }
  return undefined;
}

const KEPT: readonly { label: string; prelude: string; body: string; expected: number }[] = [
  { label: "no user type", prelude: "", body: "return 3;", expected: 3 },
  {
    label: "only an anonymous object",
    prelude: "",
    body: "const o = { a: 1, b: 2 };\n    return o.a + o.b;",
    expected: 3,
  },
  {
    label: "a declared interface",
    prelude: "interface Spot { x: number; y: number }",
    body: "const s: Spot = { x: 1, y: 4 };\n    return s.x + s.y;",
    expected: 5,
  },
  {
    label: "a generic interface",
    prelude: "interface Box<T> { v: T }",
    body: "const b: Box<number> = { v: 6 };\n    return b.v;",
    expected: 6,
  },
  {
    label: "a class",
    prelude:
      "class Counter { n: number; constructor(n: number) { this.n = n; } twice(): number { return this.n * 2; } }",
    body: "const c = new Counter(4);\n    return c.twice();",
    expected: 8,
  },
  {
    label: "an enum",
    prelude: 'enum Mood { Calm = "calm", Cross = "cross" }',
    body: 'const m: Mood = Mood.Cross;\n    const s: string = m;\n    return m === Mood.Cross && s === "cross" ? 9 : 0;',
    expected: 9,
  },
];

describe("a blocked entry's last good program keeps the types it was compiled with", () => {
  for (const c of KEPT) {
    test(`a program using ${c.label} is kept and runs after a TypeScript error`, () => {
      const services = __test__createBrainServices();
      const project = newProject(services);
      const source = sensor(c.prelude, c.body);
      project.updateFile("kept.ts", source);
      const good = programAt(project.compileAll(), "kept.ts");
      assert.ok(good, "the clean compile produces a program");
      assert.equal(runNumber(services, good), c.expected);

      project.updateFile("kept.ts", withTypeError(source));
      const broken = project.compileAll();
      assert.ok(hasTsError(broken, "kept.ts"), "the edit is a TypeScript error");
      assert.equal(programAt(broken, "kept.ts"), good, "the last good program is kept");
      assert.equal(runNumber(services, good), c.expected);
    });
  }

  const HELPER = `export interface Spot { x: number; y: number }
export enum Tone { Low, High }
`;
  const IMPORTING = sensor(
    'import { type Spot, Tone } from "./helper";',
    "const s: Spot = { x: 2, y: 3 };\n    const t: Tone = Tone.High;\n    return t === Tone.High ? s.x * s.y : 0;"
  );

  test("a program using types imported from an unchanged helper module is kept and runs", () => {
    const services = __test__createBrainServices();
    const project = newProject(services);
    project.updateFile("helper.ts", HELPER);
    project.updateFile("kept.ts", IMPORTING);
    const good = programAt(project.compileAll(), "kept.ts");
    assert.ok(good, "the clean compile produces a program");
    assert.equal(runNumber(services, good), 6);

    project.updateFile("kept.ts", withTypeError(IMPORTING));
    const broken = project.compileAll();
    assert.ok(hasTsError(broken, "kept.ts"), "the edit is a TypeScript error");
    assert.equal(programAt(broken, "kept.ts"), good, "the last good program is kept");
    assert.equal(runNumber(services, good), 6);
  });

  test("a program blocked by its helper module's error is kept and runs", () => {
    const services = __test__createBrainServices();
    const project = newProject(services);
    project.updateFile("helper.ts", HELPER);
    project.updateFile("kept.ts", IMPORTING);
    const good = programAt(project.compileAll(), "kept.ts");
    assert.ok(good, "the clean compile produces a program");

    project.updateFile("helper.ts", withTypeError(HELPER));
    const broken = project.compileAll();
    assert.ok(hasTsError(broken, "helper.ts"), "the helper edit is a TypeScript error");
    assert.equal(programAt(broken, "kept.ts"), good, "the last good program is kept");
    assert.equal(runNumber(services, good), 6);
  });

  test("removing the error compiles the current source, not the types the last good program kept", () => {
    const services = __test__createBrainServices();
    const project = newProject(services);
    const first = sensor(
      "interface Spot { x: number; y: number }",
      "const s: Spot = { x: 1, y: 4 };\n    return s.x + s.y;"
    );
    project.updateFile("kept.ts", first);
    assert.ok(programAt(project.compileAll(), "kept.ts"), "the clean compile produces a program");
    project.updateFile("kept.ts", withTypeError(first));
    assert.ok(programAt(project.compileAll(), "kept.ts"), "the last good program is kept");

    const edited = sensor(
      "interface Spot { p: number; q: number; r: number }",
      "const s: Spot = { p: 2, q: 3, r: 5 };\n    return s.p * s.q * s.r;"
    );
    project.updateFile("kept.ts", edited);
    const fixed = programAt(project.compileAll(), "kept.ts");
    assert.ok(fixed, "the fixed source compiles");
    assert.equal(runNumber(services, fixed), 30);
    assert.deepEqual(
      structNamed(services, "::Spot")
        ?.fields.toArray()
        .map((f) => f.name),
      ["p", "q", "r"],
      "Spot has the fields of the current source"
    );
  });

  test("a kept type is gone once its file compiles without it", () => {
    const services = __test__createBrainServices();
    const project = newProject(services);
    const first = sensor("interface Spot { x: number }", "const s: Spot = { x: 7 };\n    return s.x;");
    project.updateFile("kept.ts", first);
    assert.ok(programAt(project.compileAll(), "kept.ts"), "the clean compile produces a program");
    project.updateFile("kept.ts", withTypeError(first));
    project.compileAll();
    assert.ok(structNamed(services, "::Spot"), "Spot is kept while the entry is blocked");

    project.updateFile(
      "kept.ts",
      sensor("interface Place { x: number }", "const s: Place = { x: 7 };\n    return s.x;")
    );
    assert.ok(programAt(project.compileAll(), "kept.ts"), "the fixed source compiles");
    assert.equal(structNamed(services, "::Spot"), undefined, "Spot is no longer registered");
  });

  test("a helper file deleted while the blocked entry still imports it leaves the program kept and running", () => {
    const services = __test__createBrainServices();
    const project = newProject(services);
    project.updateFile("helper.ts", HELPER);
    project.updateFile("kept.ts", IMPORTING);
    const good = programAt(project.compileAll(), "kept.ts");
    assert.ok(good, "the clean compile produces a program");
    project.updateFile("kept.ts", withTypeError(IMPORTING));
    assert.equal(programAt(project.compileAll(), "kept.ts"), good, "the last good program is kept");

    project.deletePath("helper.ts");
    const result = project.compileAll();
    assert.ok(hasTsError(result, "kept.ts"), "the entry is broken");
    assert.equal(programAt(result, "kept.ts"), good, "the last good program is still kept");
    assert.equal(runNumber(services, good), 6);
  });

  test("user types cleared from outside the project leave no type to keep", () => {
    const services = __test__createBrainServices();
    const project = newProject(services);
    project.updateFile("helper.ts", HELPER);
    project.updateFile("kept.ts", IMPORTING);
    assert.ok(programAt(project.compileAll(), "kept.ts"), "the clean compile produces a program");

    services.runtime.types.removeUserTypes();
    project.updateFile("kept.ts", withTypeError(IMPORTING));
    const result = project.compileAll();
    assert.equal(programAt(result, "kept.ts"), undefined, "the last good program is not kept");
    assert.equal(structNamed(services, "helper.ts::Spot"), undefined, "Spot is not registered");
  });

  // The definitions a kept program gets back are the ones it was compiled
  // with, whatever the registry held between its compile and the pass.
  test("the types a kept program gets back do not depend on the passes between", () => {
    const keptSpotFields = (withMiddlePass: boolean): string[] => {
      const services = __test__createBrainServices();
      const project = newProject(services);
      project.updateFile("helper.ts", HELPER);
      project.updateFile("kept.ts", IMPORTING);
      assert.ok(programAt(project.compileAll(), "kept.ts"), "the clean compile produces a program");
      const edited = HELPER.replace("x: number; y: number", "p: number");
      project.updateFile("helper.ts", edited);
      project.updateFile("kept.ts", withTypeError(IMPORTING));
      if (withMiddlePass) {
        project.updateFile(
          "other.ts",
          `import { Sensor, type Context } from "wendoo";
import type { Spot } from "./helper";
export default Sensor({
  id: "snother000000001",
  name: "other",
  onExecute(ctx: Context): number {
    const s: Spot = { p: 1 };
    return s.p;
  },
});
`
        );
        assert.ok(programAt(project.compileAll(), "other.ts"), "the other entry compiles");
        project.deletePath("other.ts");
      }
      const result = project.compileAll();
      assert.ok(programAt(result, "kept.ts"), "the last good program is kept");
      return (
        structNamed(services, "helper.ts::Spot")
          ?.fields.toArray()
          .map((f) => f.name) ?? []
      );
    };
    assert.deepEqual(keptSpotFields(false), ["x", "y"]);
    assert.deepEqual(keptSpotFields(true), ["x", "y"]);
  });

  test("a program using a parameter and an output of user types is kept and runs", () => {
    const services = __test__createBrainServices();
    const project = newProject(services);
    const defs = `export enum Mode { Stop = "stop", Go = "go" }
export enum Level { Low = "low", High = "high" }
`;
    const source = `import { Sensor, param, type Context } from "wendoo";
import { Mode, Level } from "./defs";
export default Sensor({
  id: "snkept0000000001",
  name: "kept",
  args: [param("m", { type: Mode })],
  outputs: [{ name: "level", type: Level }],
  onExecute(ctx: Context, args: { m: Mode | undefined }): number {
    return args.m! === Mode.Go ? 5 : 0;
  },
});
`;
    project.updateFile("defs.ts", defs);
    project.updateFile("kept.ts", source);
    const good = programAt(project.compileAll(), "kept.ts");
    assert.ok(good, "the clean compile produces a program");

    project.updateFile("kept.ts", withTypeError(source));
    const broken = project.compileAll();
    assert.ok(hasTsError(broken, "kept.ts"), "the edit is a TypeScript error");
    assert.equal(programAt(broken, "kept.ts"), good, "the last good program is kept");
    const mode = services.runtime.types.resolveByName(collectParams(good.args)[0].type);
    assert.ok(mode, "the parameter's type resolves");
    assert.equal(runNumber(services, good, [{ t: NativeType.Enum, typeId: mode, v: "Go" }]), 5);
  });

  const TONE_HELPER = 'export enum Tone { Low = "low", High = "high" }\n';
  const TONE_KEPT = sensor(
    'import { Tone } from "./helper";',
    'const t: Tone = Tone.High;\n    const s: string = t;\n    return t === Tone.High && s === "high" ? 9 : 1;'
  );
  const TONE_OTHER = `import { Sensor, type Context } from "wendoo";
import { Tone } from "./helper";
export default Sensor({
  id: "snother000000001",
  name: "other",
  onExecute(ctx: Context): number {
    const t: Tone = Tone.Low;
    return t === Tone.Low ? 1 : 0;
  },
});
`;
  const TONE_EDITS: readonly { label: string; helper: string; kept: boolean }[] = [
    { label: "a member removed", helper: 'export enum Tone { Low = "low" }\n', kept: false },
    { label: "a member's value changed", helper: 'export enum Tone { Low = "low", High = "loud" }\n', kept: false },
    {
      label: "a member added",
      helper: 'export enum Tone { Low = "low", Mid = "mid", High = "high" }\n',
      kept: true,
    },
  ];
  for (const edit of TONE_EDITS) {
    test(`an enum the pass registers with ${edit.label} ${edit.kept ? "keeps" : "does not keep"} the program`, () => {
      const services = __test__createBrainServices();
      const project = newProject(services);
      project.updateFile("helper.ts", TONE_HELPER);
      project.updateFile("kept.ts", TONE_KEPT);
      project.updateFile("other.ts", TONE_OTHER);
      const good = programAt(project.compileAll(), "kept.ts");
      assert.ok(good, "the clean compile produces a program");

      project.updateFile("helper.ts", edit.helper);
      project.updateFile("kept.ts", withTypeError(TONE_KEPT));
      const result = project.compileAll();
      assert.ok(programAt(result, "other.ts"), "the other entry compiles and registers Tone");
      const entry = result.results.get("kept.ts");
      if (edit.kept) {
        assert.equal(entry?.program, good, "the last good program is kept");
        assert.equal(runNumber(services, good), 9);
      } else {
        assert.equal(entry?.program, undefined, "the last good program is not used");
        assert.ok(entry?.definition, "the tile's definition stands");
      }
    });
  }

  test("the entry module publishes a helper type with its current fields while an entry using it is blocked", () => {
    const services = __test__createBrainServices();
    const project = new UserTileProject({
      projectNamespace: "kept-project",
      ambientFiles: [{ path: "ambient.d.ts", content: buildAmbientDeclarations(services.runtime.types) }],
      services,
      publishEntry: true,
    });
    project.updateFile("helper.ts", HELPER);
    project.updateFile("index.ts", 'export type { Spot } from "./helper";\n');
    project.updateFile("kept.ts", IMPORTING);
    const first = project.compileAll();
    assert.ok(programAt(first, "kept.ts"), "the clean compile produces a program");
    const firstSpot = first.publishedTypes?.get("kept-project::Spot");
    assert.ok(firstSpot, "the entry module publishes Spot");

    project.updateFile("helper.ts", HELPER.replace("x: number; y: number", "p: number"));
    project.updateFile("kept.ts", withTypeError(IMPORTING));
    const second = project.compileAll();
    assert.ok(hasTsError(second, "kept.ts"), "the entry is blocked");
    const kept = programAt(second, "kept.ts");
    assert.ok(kept, "the last good program is kept");
    assert.equal(runNumber(services, kept), 6);
    const spot = second.publishedTypes?.get("kept-project::Spot");
    assert.ok(spot, "the entry module publishes Spot");
    assert.deepEqual(
      (services.runtime.types.get(spot) as StructTypeDef).fields.toArray().map((f) => f.name),
      ["p"],
      "the published Spot has the helper's current fields"
    );
  });
});

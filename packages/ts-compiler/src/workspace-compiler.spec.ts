import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coreModule, createWendooEnvironment, List, type WendooModule } from "@wendoo/core";
import { type EnumTypeDef, mkTypeId, NativeType } from "@wendoo/core/runtime";
import { fileContentText } from "@wendoo/service-api";
import { buildAmbientDeclarations } from "./compiler/ambient.js";
import type { DependencyMount, ProjectDependency } from "./compiler/extension-mounts.js";
import { declarationMount, type Mount } from "./compiler/mounts.js";
import { qualifiedClassName } from "./compiler/symbol-keys.js";
import type { AmbientFile } from "./compiler/types.js";
import { buildCompiledActionBundle, buildMultiRootActionBundle } from "./runtime/action-bundle.js";
import { TEST_PROJECT_NAMESPACE } from "./testing/index.js";
import { createWorkspaceCompiler, type WorkspaceCompileResult } from "./workspace-compiler.js";

const noopCodec = {
  encode(): void {},
  decode(): undefined {
    return undefined;
  },
  stringify(): string {
    return "noop";
  },
};

function createFacingModule(): WendooModule {
  return {
    id: "facing-module",
    install(api): void {
      const definition: EnumTypeDef = {
        coreType: NativeType.Enum,
        typeId: mkTypeId(NativeType.Enum, "Facing"),
        codec: noopCodec,
        name: "Facing",
        atomId: 1024,
        symbols: List.from([
          { key: "north", label: "North", value: "north" },
          { key: "south", label: "South", value: "south" },
        ]),
        defaultKey: "north",
      };
      api.defineType(definition);
    },
  };
}

function ambientFilesFor(environment: ReturnType<typeof createWendooEnvironment>): readonly AmbientFile[] {
  return [
    {
      path: "wendoo.core.d.ts",
      content: buildAmbientDeclarations(environment.brainServices.runtime.types),
    },
    {
      path: "wendoo.ecosim.d.ts",
      content: "",
    },
  ];
}

function mountsFor(environment: ReturnType<typeof createWendooEnvironment>): readonly Mount[] {
  return [declarationMount(ambientFilesFor(environment))];
}

describe("createWorkspaceCompiler", () => {
  test("binds ambient generation and bundle output to the provided environment", () => {
    const environment = createWendooEnvironment({
      modules: [coreModule(), createFacingModule()],
    });
    const compiler = createWorkspaceCompiler({
      projectNamespace: TEST_PROJECT_NAMESPACE,
      mounts: mountsFor(environment),
      environment,
    });
    let heardResult: WorkspaceCompileResult | undefined;

    compiler.onDidCompile((result: WorkspaceCompileResult) => {
      heardResult = result;
    });

    compiler.replaceWorkspace(
      new Map([
        [
          "sensors/look.ts",
          {
            kind: "file",
            content: `
import { Sensor, type Context, Facing } from "wendoo";

export default Sensor({
  name: "look",
  onExecute(ctx: Context): Facing {
    return Facing.north;
  },
});
`,
            etag: "etag-1",
            isReadonly: false,
          },
        ],
      ])
    );

    const result = compiler.compile();

    assert.equal(heardResult, result);
    assert.deepEqual(result.files.get("sensors/look.ts") ?? [], []);
    assert.ok(result.bundle, "expected a compiled action bundle");
  });

  test("treats ambient declarations and tsconfig as compiler-owned system files", () => {
    const environment = createWendooEnvironment({
      modules: [coreModule(), createFacingModule()],
    });
    const compiler = createWorkspaceCompiler({
      projectNamespace: TEST_PROJECT_NAMESPACE,
      mounts: mountsFor(environment),
      environment,
    });

    compiler.replaceWorkspace(
      new Map([
        [
          "wendoo.core.d.ts",
          {
            kind: "file",
            content: 'declare module "wendoo" { export type Broken = ; }',
            etag: "etag-ambient",
            isReadonly: true,
          },
        ],
        [
          "wendoo.ecosim.d.ts",
          {
            kind: "file",
            content: 'declare module "wendoo" { export type AlsoBroken = ; }',
            etag: "etag-sim-ambient",
            isReadonly: true,
          },
        ],
        [
          "tsconfig.json",
          {
            kind: "file",
            content: JSON.stringify({ compilerOptions: { strict: false } }),
            etag: "etag-tsconfig",
            isReadonly: true,
          },
        ],
        [
          "sensors/look.ts",
          {
            kind: "file",
            content: `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "look",
  onExecute(ctx: Context): number {
    const identity = (value) => value;
    return identity(1);
  },
});
`,
            etag: "etag-source",
            isReadonly: false,
          },
        ],
      ])
    );

    const result = compiler.compile();
    const sourceDiagnostics = result.files.get("sensors/look.ts") ?? [];

    assert.equal(result.files.get("wendoo.core.d.ts"), undefined);
    assert.equal(result.files.get("wendoo.ecosim.d.ts"), undefined);
    assert.equal(result.files.get("tsconfig.json"), undefined);
    assert.ok(
      sourceDiagnostics.some((diagnostic) => diagnostic.message.includes("implicitly has an 'any' type")),
      `Expected strict-mode implicit any diagnostic, got ${JSON.stringify(sourceDiagnostics)}`
    );
  });

  test("returns host ambient files and tsconfig as compiler-controlled files", () => {
    const environment = createWendooEnvironment({
      modules: [coreModule(), createFacingModule()],
    });
    const ambientFiles = ambientFilesFor(environment);
    const compiler = createWorkspaceCompiler({
      projectNamespace: TEST_PROJECT_NAMESPACE,
      mounts: [declarationMount(ambientFiles)],
      environment,
    });
    const controlledFiles = compiler.getCompilerControlledFiles();

    assert.equal(controlledFiles.get("wendoo.core.d.ts"), ambientFiles[0]!.content);
    assert.equal(controlledFiles.get("wendoo.ecosim.d.ts"), ambientFiles[1]!.content);
    assert.ok(fileContentText(controlledFiles.get("tsconfig.json") ?? "")?.includes('"strict": true'));
  });

  // The ambient declarations restate parts of TypeScript's own lib, which can be in the editor's reach.
  test("generates a tsconfig whose check skips declaration files", () => {
    const compiler = createWorkspaceCompiler({
      projectNamespace: TEST_PROJECT_NAMESPACE,
      mounts: [],
      environment: createWendooEnvironment({ modules: [coreModule()] }),
    });
    const text = fileContentText(compiler.getCompilerControlledFiles().get("tsconfig.json") ?? "");
    assert.equal(JSON.parse(text ?? "").compilerOptions.skipLibCheck, true);
  });

  test("re-resolving to drop a dependency clears the dropped origin's type registrations", () => {
    const environment = createWendooEnvironment({ modules: [coreModule()] });
    const types = environment.brainServices.runtime.types;

    const posSource = `import { NumberType, StructType, type StructOf } from "wendoo";
export const Position = StructType({ name: "position", fields: { x: NumberType, y: NumberType } });
export type Position = StructOf<typeof Position>;
`;
    const posEntry = "export { Position } from './position';\n";
    const vecSource = `import { NumberType, StructType, type StructOf } from "wendoo";
export const Vec = StructType({ name: "vec", fields: { a: NumberType } });
export type Vec = StructOf<typeof Vec>;
`;
    const vecEntry = "export { Vec } from './vec';\n";

    const posMount: DependencyMount = {
      namespace: "acme/position",
      files: new Map([
        ["/position.ts", posSource],
        ["/index.ts", posEntry],
      ]),
    };
    const vecMount: DependencyMount = {
      namespace: "acme/vec",
      files: new Map([
        ["/vec.ts", vecSource],
        ["/index.ts", vecEntry],
      ]),
    };
    const bothDeps: ProjectDependency[] = [{ coordinate: "acme/position" }, { coordinate: "acme/vec" }];

    const hostBoth = `import { Sensor, type Context } from "wendoo";
import { Position } from "@lib/acme/position";
import { Vec } from "@lib/acme/vec";
export default Sensor({
  name: "read", id: "readBothTypes01", returnType: Position,
  onExecute(ctx: Context): Position { const v: Vec = Vec({ a: 1 }); return Position({ x: v.a, y: 2 }); },
});
`;

    const compiler = createWorkspaceCompiler({
      projectNamespace: TEST_PROJECT_NAMESPACE,
      mounts: mountsFor(environment),
      environment,
      dependencies: bothDeps,
      dependencyMounts: [posMount, vecMount],
    });
    compiler.replaceWorkspace(
      new Map([["main.ts", { kind: "file", content: hostBoth, etag: "e1", isReadonly: false }]])
    );
    const first = compiler.compile();
    assert.deepEqual(first.files.get("main.ts") ?? [], [], "the two-dependency compile is clean");

    const posId = types.resolveByName(qualifiedClassName("acme/position", "/position.ts", "Position"));
    const vecId = types.resolveByName(qualifiedClassName("acme/vec", "/vec.ts", "Vec"));
    assert.ok(posId, "position registers under its origin");
    assert.ok(vecId, "vec registers under its origin");

    // Re-resolve to {position}: drop the vec dependency and its import.
    const hostPosOnly = `import { Sensor, type Context } from "wendoo";
import { Position } from "@lib/acme/position";
export default Sensor({
  name: "read", id: "readBothTypes01", returnType: Position,
  onExecute(ctx: Context): Position { return Position({ x: 1, y: 2 }); },
});
`;
    compiler.setDependencies([{ coordinate: "acme/position" }], [posMount]);
    compiler.applyWorkspaceChange({ action: "write", path: "main.ts", content: hostPosOnly, newEtag: "e2" });
    const second = compiler.compile();
    assert.deepEqual(second.files.get("main.ts") ?? [], [], "the reduced compile is clean");

    assert.ok(
      types.resolveByName(qualifiedClassName("acme/position", "/position.ts", "Position")),
      "the retained origin keeps its registration"
    );
    assert.equal(
      types.resolveByName(qualifiedClassName("acme/vec", "/vec.ts", "Vec")),
      undefined,
      "the dropped origin's registration is gone -- no residue survives the re-resolve"
    );
    assert.equal(types.get(vecId), undefined, "the dropped origin's type id no longer resolves");
  });

  test("a diamond of extension mounts unifies a shared origin's published type to one id", () => {
    const environment = createWendooEnvironment({ modules: [coreModule()] });
    const types = environment.brainServices.runtime.types;

    const pointSource = `import { NumberType, StructType, type StructOf } from "wendoo";
export const Point = StructType({ name: "point", fields: { x: NumberType, y: NumberType } });
export type Point = StructOf<typeof Point>;
`;
    const pointEntry = "export { Point } from './point';\n";
    const pointMount: DependencyMount = {
      namespace: "acme/point",
      files: new Map([
        ["/point.ts", pointSource],
        ["/index.ts", pointEntry],
      ]),
    };

    // A and B each depend on the shared point origin and re-publish its type.
    const aEntry = `export { Point } from "@lib/acme/point";\n`;
    const bEntry = `export { Point } from "@lib/acme/point";\n`;
    const aMount: DependencyMount = {
      namespace: "acme/a",
      files: new Map([["/index.ts", aEntry]]),
      dependencies: [{ coordinate: "acme/point" }],
    };
    const bMount: DependencyMount = {
      namespace: "acme/b",
      files: new Map([["/index.ts", bEntry]]),
      dependencies: [{ coordinate: "acme/point" }],
    };

    const host = `import { Sensor, type Context } from "wendoo";
import { Point as PointA } from "@lib/acme/a";
import { Point as PointB } from "@lib/acme/b";
export default Sensor({
  name: "read", id: "readDiamond00001", returnType: PointA,
  onExecute(ctx: Context): PointA { const b: PointB = { x: 5, y: 6 }; return PointA({ x: b.x, y: b.y }); },
});
`;

    const compiler = createWorkspaceCompiler({
      projectNamespace: TEST_PROJECT_NAMESPACE,
      mounts: mountsFor(environment),
      environment,
      dependencies: [{ coordinate: "acme/a" }, { coordinate: "acme/b" }],
      dependencyMounts: [pointMount, aMount, bMount],
    });
    compiler.replaceWorkspace(new Map([["main.ts", { kind: "file", content: host, etag: "e1", isReadonly: false }]]));
    const result = compiler.compile();
    assert.deepEqual(result.files.get("main.ts") ?? [], [], "the diamond compiles clean");

    const pointId = types.resolveByName(qualifiedClassName("acme/point", "/point.ts", "Point"));
    assert.ok(pointId, "the shared origin's struct registers once under its own origin");
    // Neither dependent registers a parallel copy under its own namespace.
    assert.equal(types.resolveByName(qualifiedClassName("acme/a", "/point.ts", "Point")), undefined);
    assert.equal(types.resolveByName(qualifiedClassName("acme/b", "/point.ts", "Point")), undefined);

    // Each resolved origin materializes as compiler-controlled source under its
    // own `.libraries/<owner>/<repo>/` subtree.
    const controlled = compiler.getCompilerControlledFiles();
    assert.equal(controlled.get(".libraries/acme/point/point.ts"), pointSource);
    assert.equal(controlled.get(".libraries/acme/a/index.ts"), aEntry);
    assert.equal(controlled.get(".libraries/acme/b/index.ts"), bEntry);
  });

  const BEEP_SOURCE = `import { Sensor, type Context } from "wendoo";
export default Sensor({
  name: "ext beep",
  id: "extBeep000000001",
  onExecute(ctx: Context): number { return 1; },
});
`;
  const HOST_SENSOR = `import { Sensor, type Context } from "wendoo";
export default Sensor({
  name: "host thing",
  id: "hostThing0000001",
  onExecute(ctx: Context): number { return 2; },
});
`;
  const EXT_ACTION_KEY = "acme/beeper:user.sensor.extBeep000000001";
  const HOST_ACTION_KEY = `${TEST_PROJECT_NAMESPACE}:user.sensor.hostThing0000001`;

  test("an installed extension's tiles enter the combined bundle; uninstalling removes them", () => {
    const environment = createWendooEnvironment({ modules: [coreModule()] });
    const beepMount: DependencyMount = {
      namespace: "acme/beeper",
      files: new Map([["/index.ts", BEEP_SOURCE]]),
    };
    const compiler = createWorkspaceCompiler({
      projectNamespace: TEST_PROJECT_NAMESPACE,
      mounts: mountsFor(environment),
      environment,
      dependencies: [{ coordinate: "acme/beeper" }],
      dependencyMounts: [beepMount],
    });
    compiler.replaceWorkspace(
      new Map([["main.ts", { kind: "file", content: HOST_SENSOR, etag: "e1", isReadonly: false }]])
    );

    const installed = compiler.compile();
    assert.ok(installed.bundle, "expected a bundle with the extension installed");
    assert.ok(installed.bundle.actions.get(EXT_ACTION_KEY), "the extension's tile action is in the bundle");
    assert.ok(installed.bundle.actions.get(HOST_ACTION_KEY), "the host's tile action is in the bundle");
    assert.equal(installed.rootResults.length, 2, "the host and the one extension are both compilation roots");

    assert.deepEqual(
      installed.bundle.roots.map((root) => root.namespace),
      ["acme/beeper", TEST_PROJECT_NAMESPACE].sort(),
      "both compilation roots carry a content identity"
    );
    assert.deepEqual(
      installed.bundle.roots.find((root) => root.namespace === TEST_PROJECT_NAMESPACE)?.closure,
      ["acme/beeper"],
      "the host's closure names its installed extension"
    );
    const extTile = installed.bundle.tiles.find((tile) => tile.tileId === `tile.sensor->${EXT_ACTION_KEY}`);
    const hostTile = installed.bundle.tiles.find((tile) => tile.tileId === `tile.sensor->${HOST_ACTION_KEY}`);
    assert.deepEqual(extTile?.provenance?.owners, ["acme/beeper"]);
    assert.deepEqual(hostTile?.provenance?.owners, [TEST_PROJECT_NAMESPACE]);

    // Uninstall: re-resolve to no extensions.
    compiler.setDependencies([], []);
    const uninstalled = compiler.compile();
    assert.ok(uninstalled.bundle, "expected a bundle after uninstall");
    assert.equal(
      uninstalled.bundle.actions.get(EXT_ACTION_KEY),
      undefined,
      "the extension's tile action is gone once uninstalled"
    );
    assert.ok(uninstalled.bundle.actions.get(HOST_ACTION_KEY), "the host's own tile survives the uninstall");
    assert.equal(uninstalled.rootResults.length, 1, "only the host remains a compilation root");
  });

  test("the combined bundle merges host and extension actions into one action table", () => {
    const environment = createWendooEnvironment({ modules: [coreModule()] });
    const beepMount: DependencyMount = {
      namespace: "acme/beeper",
      files: new Map([["/index.ts", BEEP_SOURCE]]),
    };
    const compiler = createWorkspaceCompiler({
      projectNamespace: TEST_PROJECT_NAMESPACE,
      mounts: mountsFor(environment),
      environment,
      dependencies: [{ coordinate: "acme/beeper" }],
      dependencyMounts: [beepMount],
    });
    compiler.replaceWorkspace(
      new Map([["main.ts", { kind: "file", content: HOST_SENSOR, etag: "e1", isReadonly: false }]])
    );
    const result = compiler.compile();
    assert.ok(result.bundle);

    // The whole-program downstream (brain-link, treeshake, constant-dedup)
    // consumes exactly one CompiledActionBundle: rebuilding it over all roots
    // with the shared builder reproduces the same combined shape.
    const rebuilt = buildMultiRootActionBundle(result.rootResults, {
      services: environment.brainServices,
    });
    assert.ok(rebuilt);
    assert.equal(rebuilt.revision, result.bundle.revision);
    assert.deepEqual(
      rebuilt.actions.keys().toArray().sort(),
      result.bundle.actions.keys().toArray().sort(),
      "one action table holds host and extension actions alike"
    );
    assert.deepEqual(
      [EXT_ACTION_KEY, HOST_ACTION_KEY].filter((key) => result.bundle!.actions.get(key)),
      [EXT_ACTION_KEY, HOST_ACTION_KEY],
      "both origins share the single downstream action table"
    );
  });

  const MISSING_ID_SOURCE = `import { Sensor, type Context } from "wendoo";
export default Sensor({
  name: "ext beep",
  onExecute(ctx: Context): number { return 1; },
});
`;

  test("an installed extension's missing-id diagnostic surfaces on its .libraries path", () => {
    const environment = createWendooEnvironment({ modules: [coreModule()] });
    const malformedMount: DependencyMount = {
      namespace: "acme/beeper",
      files: new Map([["/index.ts", MISSING_ID_SOURCE]]),
    };
    const compiler = createWorkspaceCompiler({
      projectNamespace: TEST_PROJECT_NAMESPACE,
      mounts: mountsFor(environment),
      environment,
      dependencies: [{ coordinate: "acme/beeper" }],
      dependencyMounts: [malformedMount],
    });
    compiler.replaceWorkspace(
      new Map([["main.ts", { kind: "file", content: HOST_SENSOR, etag: "e1", isReadonly: false }]])
    );
    const result = compiler.compile();

    const extPath = ".libraries/acme/beeper/index.ts";
    const extDiagnostics = result.files.get(extPath) ?? [];
    assert.ok(
      extDiagnostics.some((d) => d.code === "MC5022"),
      `expected the extension's missing-id diagnostic on ${extPath}, got ${JSON.stringify([...result.files])}`
    );

    // The host's own file is unaffected.
    assert.deepEqual(result.files.get("main.ts") ?? [], [], "the host program compiles clean");
  });

  test("an extension-carried tsconfig.json is inert to compilation and extension content cannot collide at the workspace root", () => {
    const environment = createWendooEnvironment({ modules: [coreModule()] });
    const ambientFiles = ambientFilesFor(environment);
    // A tsconfig that would break both compilation roots if it were ever read:
    // it remaps the `wendoo` module to a path that does not exist.
    const carriedTsconfig = JSON.stringify({
      compilerOptions: { strict: false, baseUrl: ".", paths: { wendoo: ["./vendor/wendoo"] } },
      include: ["**/*"],
    });
    const beeperMount: DependencyMount = {
      namespace: "acme/beeper",
      files: new Map([
        ["/index.ts", BEEP_SOURCE],
        ["/tsconfig.json", carriedTsconfig],
        ["/wendoo.core.d.ts", "export {};\n"],
      ]),
    };
    const compiler = createWorkspaceCompiler({
      projectNamespace: TEST_PROJECT_NAMESPACE,
      mounts: [declarationMount(ambientFiles)],
      environment,
      dependencies: [{ coordinate: "acme/beeper" }],
      dependencyMounts: [beeperMount],
    });
    compiler.replaceWorkspace(
      new Map([["main.ts", { kind: "file", content: HOST_SENSOR, etag: "e1", isReadonly: false }]])
    );

    const result = compiler.compile();
    assert.deepEqual(
      [...result.files].filter(([, diagnostics]) => diagnostics.length > 0),
      [],
      "neither the host root nor the extension root reads the carried tsconfig: both compile clean"
    );
    assert.ok(result.bundle?.actions.get(EXT_ACTION_KEY), "the extension's tile action is in the bundle");
    assert.ok(result.bundle?.actions.get(HOST_ACTION_KEY), "the host's tile action is in the bundle");

    const controlled = compiler.getCompilerControlledFiles();
    assert.equal(
      controlled.get(".libraries/acme/beeper/tsconfig.json"),
      carriedTsconfig,
      "the carried tsconfig.json materializes verbatim under the extension subtree"
    );
    assert.ok(
      fileContentText(controlled.get("tsconfig.json") ?? "")?.includes('"strict": true'),
      "the workspace-root tsconfig.json stays the generated one"
    );
    // Extension content keys under `.libraries/<owner>/<repo>/` unconditionally,
    // so a file named like a host ambient cannot land at the workspace root.
    assert.equal(controlled.get(".libraries/acme/beeper/wendoo.core.d.ts"), "export {};\n");
    assert.equal(controlled.get("wendoo.core.d.ts"), ambientFiles[0]!.content);
  });

  test("a project without extensions produces the single-root bundle unchanged", () => {
    const environment = createWendooEnvironment({ modules: [coreModule()] });
    const compiler = createWorkspaceCompiler({
      projectNamespace: TEST_PROJECT_NAMESPACE,
      mounts: mountsFor(environment),
      environment,
    });
    compiler.replaceWorkspace(
      new Map([["main.ts", { kind: "file", content: HOST_SENSOR, etag: "e1", isReadonly: false }]])
    );
    const result = compiler.compile();
    assert.ok(result.bundle);
    assert.equal(result.rootResults.length, 1, "the host is the only compilation root");

    const singleRoot = buildCompiledActionBundle(result.projectResult, {
      services: environment.brainServices,
    });
    assert.ok(singleRoot);
    assert.equal(
      result.bundle.revision,
      singleRoot.revision,
      "the bundle revision is identical to the single-root path"
    );
    assert.deepEqual(result.bundle.actions.keys().toArray().sort(), singleRoot.actions.keys().toArray().sort());
    assert.deepEqual(
      result.bundle.tiles.map((tile) => tile.tileId).sort(),
      singleRoot.tiles.map((tile) => tile.tileId).sort(),
      "the tiles are identical to the single-root path"
    );
  });

  /**
   * A tile lives in its own folder (`<base>/<base>.ts`), so removing it names
   * the folder, not the source file. A host change removes the named path and
   * everything under it, and the compiler's file set must follow.
   */
  describe("a change naming a directory covers the files under it", () => {
    const FOLDER = "my-actuator";
    const SOURCE_PATH = `${FOLDER}/${FOLDER}.ts`;
    const HELPER_PATH = `${FOLDER}/nested/helper.ts`;
    const ACTION_ID = "acfolder00000001";
    const ACTION_KEY = `${TEST_PROJECT_NAMESPACE}:user.actuator.${ACTION_ID}`;
    const FOLDERED_ACTUATOR = `import { Actuator, type Context } from "wendoo";
import { step } from "./nested/helper";

export default Actuator({
  id: "${ACTION_ID}",
  name: "my actuator",
  onExecute(ctx: Context): void {
    step();
  },
});
`;
    const HELPER = "export function step(): void {}\n";

    function compilerWithFolderedTile(): ReturnType<typeof createWorkspaceCompiler> {
      const environment = createWendooEnvironment({ modules: [coreModule()] });
      const compiler = createWorkspaceCompiler({
        projectNamespace: TEST_PROJECT_NAMESPACE,
        mounts: mountsFor(environment),
        environment,
      });
      compiler.replaceWorkspace(
        new Map([
          [FOLDER, { kind: "directory" }],
          [SOURCE_PATH, { kind: "file", content: FOLDERED_ACTUATOR, etag: "e1", isReadonly: false }],
          [`${FOLDER}/nested`, { kind: "directory" }],
          [HELPER_PATH, { kind: "file", content: HELPER, etag: "e2", isReadonly: false }],
        ])
      );
      const seeded = compiler.compile();
      assert.ok(seeded.bundle?.actions.get(ACTION_KEY), "the foldered actuator compiles into the bundle");
      return compiler;
    }

    test("a delete naming the tile's folder drops the action the folder declared", () => {
      const compiler = compilerWithFolderedTile();

      compiler.applyWorkspaceChange({ action: "delete", path: FOLDER });

      const after = compiler.compile();
      assert.equal(after.bundle?.actions.get(ACTION_KEY), undefined, "the deleted folder's action leaves the bundle");
    });

    test("an rmdir naming the tile's folder drops the action the folder declared", () => {
      const compiler = compilerWithFolderedTile();

      compiler.applyWorkspaceChange({ action: "rmdir", path: FOLDER });

      const after = compiler.compile();
      assert.equal(after.bundle?.actions.get(ACTION_KEY), undefined, "the removed folder's action leaves the bundle");
    });

    test("a rename of the tile's folder carries the files under it to the new path", () => {
      const compiler = compilerWithFolderedTile();

      compiler.applyWorkspaceChange({ action: "rename", oldPath: FOLDER, newPath: "renamed" });

      const after = compiler.compile();
      const artifact = after.bundle?.actions.get(ACTION_KEY);
      assert.ok(artifact, "the renamed folder keeps declaring its action");
      assert.ok(after.projectResult.results.has(`renamed/${FOLDER}.ts`), "the tile source compiles at its new path");
      assert.equal(after.projectResult.results.has(SOURCE_PATH), false, "no result is keyed at the vacated path");
    });
  });
});

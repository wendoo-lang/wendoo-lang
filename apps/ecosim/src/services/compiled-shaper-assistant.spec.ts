/**
 * Shapers written in TypeScript reach the assistant the way the app serves
 * them: the project's sources compile against this app's environment, the
 * bundle is applied to that environment, and the assistant reads it through
 * the authoring workspace the app builds over the same environment.
 *
 * The project holds four shapers, each declaring its stable id:
 * - `keep`, bit to bit, synchronous, declaring `canRepeat`: it hands on the
 *   bit it reads;
 * - `counted`, bit to value: the number of true bits it has read at its call
 *   site;
 * - `scaled`, value to value, with an unnamed optional number argument: the
 *   number it reads times that argument, 2 when none is placed;
 * - `waited`, bit to bit, `async`: it hands on the bit it reads.
 *
 * Each shaper reads a literal on the WHEN side of a rule of its own -- the
 * bit shapers and `counted` the true literal, `scaled` the number 3 -- so
 * what each reads does not depend on the simulated world. The DO sides stay
 * empty. A rehearsal's first think may hold no dispatch, since the subject
 * spawns in it, so the records read are the first dispatches of each shaper.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { AuthoringWorkspace, CatalogTile, DispatchObservation, SimulationRun } from "@wendoo/assistant-bridge";
import { catalogTiles, proposeEdit, readCatalog } from "@wendoo/assistant-bridge";
import { ruleIdAt } from "@wendoo/assistant-bridge/testing";
import { createEditedBrainWorkspaces } from "@wendoo/assistant-panel";
import { applyCompiledUserTiles, CORE_LIB_COORDINATE, resolveProjectExtensions } from "@wendoo/bridge-app";
import { buildEmbeddedExtensionFromDir } from "@wendoo/bridge-app/node";
import { coreModule, createWendooEnvironment, List, type WendooEnvironment } from "@wendoo/core/app";
import { mkLiteralTileId } from "@wendoo/core/brain";
import { BrainCommandHistory, BrainDef } from "@wendoo/core/brain/model";
import { CoreTypeIds, mkShaperTileId } from "@wendoo/core/runtime";
import { createWorkspaceCompiler, type WorkspaceSnapshot } from "@wendoo/ts-compiler";
import { createEcosimModule } from "@/brain/index";
import { sourceTileDocContent } from "@/docs/source-tile-docs";
import { createTargetAdapter } from "@/rehearsal/adapter";
import { sourceRehearsalContent } from "@/rehearsal/source-content";
import { ECOSIM_LIB_COORDINATE, ECOSIM_LIB_REFERENCE } from "./ecosim-extension-coordinates";
import { ecosimTargetFacts } from "./ecosim-target-facts";

/** Namespace of the project the shapers are compiled in. */
const kProjectNamespace = "compiled-shaper-project";

/** Each shaper's declared stable id. */
const kIds = {
  keep: "keepShaperStable",
  counted: "countShaperStabl",
  scaled: "scaleShaperStabl",
  waited: "waitShaperStable",
} as const;

type ShaperName = keyof typeof kIds;

/** The action key a compiled shaper of this project is dispatched under. */
const actionKey = (name: ShaperName) => `${kProjectNamespace}:user.shaper.${kIds[name]}`;

/** The tile id a compiled shaper of this project is placed under. */
const tileId = (name: ShaperName) => mkShaperTileId(actionKey(name));

/** The project's sources, one shaper per file. */
const kSources: Record<ShaperName, string> = {
  keep: `import { Shaper } from "wendoo";

export default Shaper({
  id: "${kIds.keep}",
  name: "keep",
  canRepeat: true,
  onSignal(ctx, signal) {
    return signal;
  },
});
`,
  counted: `import { Shaper, NumberType } from "wendoo";

let count = 0;

export default Shaper({
  id: "${kIds.counted}",
  name: "counted",
  output: NumberType,
  onSignal(ctx, signal) {
    if (signal) count = count + 1;
    return count;
  },
});
`,
  scaled: `import { Shaper, NumberType, optional, param } from "wendoo";

export default Shaper({
  id: "${kIds.scaled}",
  name: "scaled",
  input: NumberType,
  output: NumberType,
  args: [optional(param("factor", { type: NumberType, anonymous: true }))],
  onSignal(ctx, value, args: { factor?: number }) {
    return value * (args.factor ?? 2);
  },
});
`,
  waited: `import { Shaper } from "wendoo";

export default Shaper({
  id: "${kIds.waited}",
  name: "waited",
  async onSignal(ctx, signal) {
    return signal;
  },
});
`,
};

const kTrue = mkLiteralTileId(CoreTypeIds.Boolean, "true");

/** The number literal 3, minted where it is placed. */
const kThree = { tileId: "tile.lit.factory->number", value: 3 };

/** Thinks each rehearsal covers. */
const kThinks = 4;

/** The directory `relativePath` names, from this file. */
function extensionDir(relativePath: string): string {
  return fileURLToPath(new URL(relativePath, import.meta.url));
}

/**
 * This app's environment with the project's shapers compiled and applied to
 * it. The project depends on this app's library, as a new project does, which
 * brings core's library with it.
 */
function compiledEnvironment(): WendooEnvironment {
  const environment = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
  const resolved = resolveProjectExtensions(
    { [ECOSIM_LIB_COORDINATE]: ECOSIM_LIB_REFERENCE },
    {
      embedded: [
        buildEmbeddedExtensionFromDir(extensionDir("../../lib"), ECOSIM_LIB_COORDINATE),
        buildEmbeddedExtensionFromDir(extensionDir("../../../../packages/core/lib"), CORE_LIB_COORDINATE),
      ],
    }
  );
  const compiler = createWorkspaceCompiler({
    projectNamespace: kProjectNamespace,
    mounts: [],
    environment,
    dependencies: resolved.dependencies,
    dependencyMounts: resolved.dependencyMounts,
  });
  const snapshot: WorkspaceSnapshot = new Map(
    (Object.keys(kSources) as ShaperName[]).map((name, index) => [
      `${name}/${name}.ts`,
      { kind: "file", content: kSources[name], etag: `e${index}`, isReadonly: false },
    ])
  );
  compiler.replaceWorkspace(snapshot);
  const result = compiler.compile();
  assert.deepEqual([...result.files.values()].flat(), [], "the sources compile without problems");
  assert.ok(applyCompiledUserTiles(environment, result), "the compile produced a bundle");
  return environment;
}

/** An authoring workspace over `environment`, as the app builds one, on a fresh brain the editor stands. */
function appWorkspace(environment: WendooEnvironment): AuthoringWorkspace {
  const workspaces = createEditedBrainWorkspaces({
    environment,
    tileDocs: ecosimTargetFacts(sourceTileDocContent()).tileDocs(),
  });
  const brainDef = BrainDef.emptyBrainDef(environment.brainServices, "compiled shaper brain").workingCopy(
    List.from(environment.tileCatalogs())
  );
  workspaces.setEditedBrain({
    brainDef,
    history: new BrainCommandHistory(),
    reveal: () => {},
    takeKeyboard: () => false,
  });
  return workspaces.workspaceFor(brainDef.id());
}

/** The catalog entry of each shaper, as `read_catalog` lists it. */
function catalogEntries(workspace: AuthoringWorkspace): Record<ShaperName, CatalogTile> {
  const tiles = catalogTiles(readCatalog(workspace, {}));
  const entryOf = (name: ShaperName): CatalogTile => {
    const entry = tiles.find((tile) => tile.tileId === tileId(name));
    assert.ok(entry, `the catalog lists ${name}`);
    return entry;
  };
  return { keep: entryOf("keep"), counted: entryOf("counted"), scaled: entryOf("scaled"), waited: entryOf("waited") };
}

/**
 * Place each shaper after its literal on the WHEN side of a rule of its own,
 * in the order of {@link kSources}, and rehearse the brain carrying the
 * environment's bundle.
 */
async function rehearseAll(environment: WendooEnvironment, workspace: AuthoringWorkspace): Promise<SimulationRun> {
  const names = Object.keys(kSources) as ShaperName[];
  for (let i = 1; i < names.length; i++) {
    const added = proposeEdit(workspace, { op: "addRule", pageIndex: 0 });
    assert.equal(added.ok, true, JSON.stringify(added));
  }
  names.forEach((name, index) => {
    const read = name === "scaled" ? kThree : kTrue;
    const placed = proposeEdit(workspace, {
      op: "placeTiles",
      ruleId: ruleIdAt(workspace.brainDef, `0/${index}`),
      side: "when",
      tileIds: [read, tileId(name)],
    });
    assert.equal(placed.ok, true, `${name}: ${JSON.stringify(placed)}`);
  });
  const actionBundle = environment.appliedActionBundle();
  assert.ok(actionBundle, "the environment reports the bundle it carries");
  return createTargetAdapter(sourceRehearsalContent()).run({
    brainDef: workspace.brainDef,
    scenario: { seed: 20261220, subject: "herbivore" },
    thinks: kThinks,
    actionBundle,
  });
}

/** Every dispatch of `name` the run recorded, in order. */
function dispatchesOf(run: SimulationRun, name: ShaperName): DispatchObservation[] {
  return run.observations.flatMap((think) => think.dispatches.filter((d) => d.action === actionKey(name)));
}

describe("a TypeScript shaper compiled in this app, through the assistant", () => {
  test("read_catalog lists each shaper from its tile", () => {
    const entries = catalogEntries(appWorkspace(compiledEnvironment()));

    assert.deepEqual(
      (Object.keys(entries) as ShaperName[]).map((name) => [
        name,
        entries[name].kind,
        entries[name].reads,
        entries[name].produces,
      ]),
      [
        ["keep", "shaper", "bit", "bit"],
        ["counted", "shaper", "bit", "value"],
        ["scaled", "shaper", "value", "value"],
        ["waited", "shaper", "bit", "bit"],
      ]
    );
    assert.equal(entries.counted.outputType, CoreTypeIds.Number);
    assert.equal(entries.scaled.inputType, CoreTypeIds.Number);
    assert.equal(entries.scaled.outputType, CoreTypeIds.Number);
    assert.ok(entries.scaled.args, "scaled lists its argument");
    assert.equal(entries.keep.args, undefined);
    assert.equal(entries.keep.canRepeat, true);
    for (const name of ["counted", "scaled", "waited"] as const) {
      assert.equal("canRepeat" in entries[name], false, name);
    }
    assert.deepEqual(entries.keep.placement, ["when"]);
    assert.deepEqual(entries.scaled.placement, ["when", "do"]);
  });

  test("a rehearsal records what each shaper read and what a synchronous one produced", async () => {
    const environment = compiledEnvironment();
    const run = await rehearseAll(environment, appWorkspace(environment));

    const [keep] = dispatchesOf(run, "keep");
    assert.ok(keep, "keep dispatched");
    assert.deepEqual(keep.args, ["signal=true"]);
    assert.equal(keep.output, "produced=true");

    const counted = dispatchesOf(run, "counted");
    assert.ok(counted.length >= 2, "counted dispatched on two thinks");
    assert.deepEqual(counted[0]?.args, ["signal=true"]);
    assert.deepEqual(
      counted.slice(0, 2).map((dispatch) => dispatch.output),
      ["produced=1", "produced=2"]
    );

    const [scaled] = dispatchesOf(run, "scaled");
    assert.ok(scaled, "scaled dispatched");
    assert.deepEqual(scaled.args, ["signal=3"]);
    assert.equal(scaled.output, "produced=6");

    const [waited] = dispatchesOf(run, "waited");
    assert.ok(waited, "waited dispatched");
    assert.deepEqual(waited.args, ["signal=true"]);
    assert.equal(waited.output, undefined);
    assert.equal(waited.outcome, "resolved");
    assert.equal(waited.settledAfter, 1);
  });
});

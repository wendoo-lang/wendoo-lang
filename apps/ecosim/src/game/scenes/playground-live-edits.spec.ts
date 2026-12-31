/**
 * An edit made in the editor, or in the TypeScript file of a tile, and the
 * creatures of the world behind it: the real game over the real store, with the
 * projects in IndexedDB. The scene hands the store its creatures once their
 * brains have loaded, for each project anew.
 */

import "fake-indexeddb/auto";
import "../../services/test-only-vite-modules";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, test } from "node:test";
import { createIdbProjectStore, ProjectManager } from "@wendoo/app-host";
import { AppEnvironmentHost } from "@wendoo/bridge-app";
import { coreModule } from "@wendoo/core/app";
import { type IBrainDef, type IBrainTileDef, RuleSide } from "@wendoo/core/brain";
import {
  AddPageCommand,
  AddRuleCommand,
  AddTileCommand,
  type BrainPageDef,
  type BrainRuleDef,
  RenameBrainCommand,
} from "@wendoo/core/brain/model";
import { declarationMount } from "@wendoo/ts-compiler";
import { createEcosimModule } from "@/brain";
import type { EcosimEnvironmentStore } from "@/services/ecosim-environment-store";
import { type HeadlessGame, startHeadlessGameOver } from "../test-only-headless-game";

const { EcosimEnvironmentStore: StoreClass } = await import("@/services/ecosim-environment-store");

const noStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: noStorage });
Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: noStorage });

const CORE_AMBIENT = readFileSync(
  new URL("../../../../../packages/core/lib/wendoo.core.d.ts", import.meta.url),
  "utf8"
);

let store: EcosimEnvironmentStore;
let game: HeadlessGame;

beforeEach(async () => {
  const host = new AppEnvironmentHost({
    projectManager: new ProjectManager(await createIdbProjectStore("playground-live-edits"), { allowsNoProject: true }),
    modules: [coreModule(), createEcosimModule()],
    mounts: [declarationMount([{ path: "wendoo.core.d.ts", content: CORE_AMBIENT }])],
  });
  store = new (StoreClass as unknown as new (host: AppEnvironmentHost) => EcosimEnvironmentStore)(host);
  await store.initialize();
  await store.createProject();
  game = await startHeadlessGameOver(store);
});

afterEach(async () => {
  await store.closeProject();
  game.destroy();
  store.dispose();
});

const plants = () => game.engine().getActorsByArchetype("plant");

/** Refresh the screen until the world holds plants. */
async function showPlants(): Promise<void> {
  for (let i = 0; i < 200 && plants().length === 0; i++) {
    game.refresh(60, 1);
    await game.settle();
  }
  assert.ok(plants().length > 0, "the plants appeared");
}

test("an edit that changes the program reaches the living creatures, in the next project too", async () => {
  for (const project of ["the first", "the second"]) {
    if (project === "the second") {
      await store.createProject();
      await game.settle();
    }
    await showPlants();
    const [plant] = plants();
    const { brain } = plant!;
    const state = store.brainEdits.open("plant")!;

    state.history.executeCommand(new RenameBrainCommand(state.brainDef, "Another name"));
    store.brainEdits.close();
    assert.ok(plant!.brain === brain, `a new name of the brain disturbs nothing in ${project}`);

    state.history.executeCommand(new AddPageCommand(state.brainDef));
    store.brainEdits.close();
    assert.equal(plant!.brain.getPages().size(), state.brainDef.pages().size(), `the page arrives in ${project}`);
  }
});

describe("the file of a tile the plants use", () => {
  const SENSOR_ID = "plantreader00001";
  let etags = 0;

  /** Write the sensor's file, declaring the words `words` in that order. */
  function writeSensor(words: readonly string[]): void {
    const args = words.map((word) => `optional(modifier("${word}", { label: "${word}" }))`).join(", ");
    const content = `import { modifier, optional, Sensor, type Context } from "wendoo";

export default Sensor({
  id: "${SENSOR_ID}",
  name: "plant reader",
  args: [${args}],
  onExecute(ctx: Context): number {
    return 1;
  },
});
`;
    store.host.applyExternalProjectFileChange({
      action: "write",
      path: "reader.ts",
      content,
      newEtag: `e${++etags}`,
    });
  }

  function registered(idEnd: string): IBrainTileDef {
    const tiles = store.env.tileCatalogs().flatMap((catalog) => catalog.getAll().toArray());
    return tiles.find(({ tileId }) => tileId.endsWith(idEnd))!;
  }

  /** The first tile of the rule the sensor was placed in, the last of the first page. */
  function readerOf(brain: IBrainDef): IBrainTileDef {
    const rules = brain.pages().get(0).children();
    return rules
      .get(rules.size() - 1)
      .when()
      .tiles()
      .get(0);
  }

  /** Assert that a plant alive runs the program that loading the project again gives, and answer it. */
  async function plantRunsStoredBrain() {
    game.refresh(60, 2);
    const { program } = store.env.linkBrain((await store.loadBrainFromProject("plant"))!);
    assert.ok(program);
    const plant = plants()[0]!;
    assert.ok(plant.runsProgram(program));
    return plant;
  }

  beforeEach(async () => {
    writeSensor(["aa"]);
    await showPlants();
    const state = store.brainEdits.open("plant")!;
    const { history, brainDef } = state;
    const page = brainDef.pages().get(0) as BrainPageDef;
    history.executeCommand(new AddRuleCommand(page));
    const rule = page.children().get(page.children().size() - 1) as BrainRuleDef;
    for (const idEnd of [SENSOR_ID, `${SENSOR_ID}.aa`]) {
      history.executeCommand(new AddTileCommand(rule, RuleSide.When, registered(idEnd)));
    }
    await store.brainEdits.flush();
    await plantRunsStoredBrain();
  });

  const holders: { title: string; prepare: () => Promise<void> }[] = [
    { title: "the brain the project holds", prepare: async () => {} },
    { title: "a copy of their own", prepare: () => game.engine().reloadBrain("plant") },
  ];
  for (const { title, prepare } of holders) {
    test(`changes what plants that run ${title} do, and the brain in the editor, as its declaration changes`, async () => {
      await prepare();
      const before = (await plantRunsStoredBrain()).brain.getProgram();
      const state = store.brainEdits.open("plant")!;
      const steps = state.history.undoDepth();

      writeSensor(["bb", "aa"]);

      const plant = await plantRunsStoredBrain();
      assert.notDeepEqual(plant.brain.getProgram()!.functions, before!.functions);
      for (const brain of [plant.brainDef, state.brainDef]) assert.equal(readerOf(brain), registered(SENSOR_ID));
      assert.equal(state.history.undoDepth(), steps);
    });

    test(`leaves plants that run ${title} running without it while it is deleted, and with it once it is back`, async () => {
      await prepare();

      store.host.applyExternalProjectFileChange({ action: "delete", path: "reader.ts" });
      const without = await plantRunsStoredBrain();
      assert.equal(readerOf(without.brainDef).kind, "missing");

      writeSensor(["aa"]);
      const withIt = await plantRunsStoredBrain();
      assert.equal(readerOf(withIt.brainDef), registered(SENSOR_ID));
    });
  }
});

/**
 * An edit made in the editor and the creatures of the world behind it: the real
 * game over the real store, with the projects in IndexedDB. The scene hands the
 * store its creatures once their brains have loaded, for each project anew.
 */

import "fake-indexeddb/auto";
import "../../services/test-only-vite-modules";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createIdbProjectStore, ProjectManager } from "@wendoo/app-host";
import { AppEnvironmentHost } from "@wendoo/bridge-app";
import { coreModule } from "@wendoo/core/app";
import { AddPageCommand, RenameBrainCommand } from "@wendoo/core/brain/model";
import { createEcosimModule } from "@/brain";
import type { EcosimEnvironmentStore } from "@/services/ecosim-environment-store";
import { type HeadlessGame, startHeadlessGameOver } from "../test-only-headless-game";

const { EcosimEnvironmentStore: StoreClass } = await import("@/services/ecosim-environment-store");

const noStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: noStorage });
Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: noStorage });

let store: EcosimEnvironmentStore;
let game: HeadlessGame;

beforeEach(async () => {
  const host = new AppEnvironmentHost({
    projectManager: new ProjectManager(await createIdbProjectStore("playground-live-edits"), { allowsNoProject: true }),
    modules: [coreModule(), createEcosimModule()],
    mounts: [],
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

/**
 * Whether the world of the home screen is paused, whether the Dev Panel is
 * folded and whether the sounds are muted belong to the browser: the store of a
 * later page reads them.
 */

import "fake-indexeddb/auto";
import "./test-only-vite-modules";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createIdbProjectStore, ProjectManager } from "@wendoo/app-host";
import { AppEnvironmentHost } from "@wendoo/bridge-app";
import { coreModule } from "@wendoo/core/app";
import { createEcosimModule } from "../brain";
import type { EcosimEnvironmentStore } from "./ecosim-environment-store";

const kept = new Map<string, string>();
const storage = {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
  removeItem: (key: string) => void kept.delete(key),
};
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });

const { EcosimEnvironmentStore: StoreClass } = await import("./ecosim-environment-store");
type StoreCtor = new (host: AppEnvironmentHost) => EcosimEnvironmentStore;

/** The store as a newly loaded page makes it, over what the browser has kept. */
async function storeOfNewPage(): Promise<EcosimEnvironmentStore> {
  const projects = await createIdbProjectStore("browser-choices");
  const host = new AppEnvironmentHost({
    projectManager: new ProjectManager(projects, { allowsNoProject: true }),
    modules: [coreModule(), createEcosimModule()],
    mounts: [],
  });
  return new (StoreClass as unknown as StoreCtor)(host);
}

test("the world runs until it is paused, and each choice holds on the next page", async () => {
  for (const [before, choice] of [
    [false, true],
    [true, false],
    [false, false],
  ] as const) {
    const store = await storeOfNewPage();
    assert.equal(store.getHomeWorldPaused(), before);
    store.updateHomeWorldPaused(choice);
    assert.equal(store.getHomeWorldPaused(), choice);
    store.dispose();
  }
});

test("the Dev Panel is folded until it is unfolded, and each choice holds on the next page", async () => {
  for (const [before, choice] of [
    [true, false],
    [false, true],
    [true, true],
  ] as const) {
    const store = await storeOfNewPage();
    assert.equal(store.getDevPanelCollapsed(), before);
    store.updateDevPanelCollapsed(choice);
    assert.equal(store.getDevPanelCollapsed(), choice);
    store.dispose();
  }
});

test("the sounds are on until they are muted, and each choice holds on the next page", async () => {
  for (const [before, choice] of [
    [false, true],
    [true, false],
    [false, false],
  ] as const) {
    const store = await storeOfNewPage();
    assert.equal(store.getSoundsMuted(), before);
    store.updateSoundsMuted(choice);
    assert.equal(store.getSoundsMuted(), choice);
    store.dispose();
  }
});

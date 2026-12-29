/**
 * Whether the world of the home screen is paused, whether the Dev Panel is
 * folded and whether the sounds are muted are kept in the browser: the store of
 * a later page reads them. The last is kept for each person who signs in too.
 */

import "fake-indexeddb/auto";
import "./test-only-vite-modules";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createIdbProjectStore, ProjectManager } from "@wendoo/app-host";
import { AppEnvironmentHost } from "@wendoo/bridge-app";
import { coreModule } from "@wendoo/core/app";
import { type CurrentIdentity, createCurrentIdentity } from "@wendoo/identity";
import { createFakeIdentity } from "@wendoo/identity/testing";
import { createEcosimModule } from "../brain";
import type { SoundBlock, Speakers } from "../game/sound-output";
import type { EcosimEnvironmentStore } from "./ecosim-environment-store";

const kept = new Map<string, string>();
const storage = {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
  removeItem: (key: string) => void kept.delete(key),
};
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });

const { EcosimEnvironmentStore: StoreClass } = await import("./ecosim-environment-store");
type StoreCtor = new (
  host: AppEnvironmentHost,
  folderSession?: undefined,
  identity?: CurrentIdentity
) => EcosimEnvironmentStore;

/** The store as a newly loaded page makes it, over what the browser has kept. */
async function storeOfNewPage(identity?: CurrentIdentity): Promise<EcosimEnvironmentStore> {
  const projects = await createIdbProjectStore("browser-choices");
  const host = new AppEnvironmentHost({
    projectManager: new ProjectManager(projects, { allowsNoProject: true }),
    modules: [coreModule(), createEcosimModule()],
    mounts: [],
  });
  return new (StoreClass as unknown as StoreCtor)(host, undefined, identity);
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

test("a person's mute choice is their own, stands over the shared one, and follows a sign-in at once", async () => {
  kept.clear();
  const session = createFakeIdentity();
  const identity = createCurrentIdentity([session]);
  const signIn = async (userId: string): Promise<void> => {
    session.answerWith({ userId, name: userId });
    await session.signIn(new AbortController().signal);
  };
  const store = await storeOfNewPage(identity);
  const told: boolean[] = [];
  store.subscribeToSoundsMuted(() => told.push(store.getSoundsMuted()));

  store.updateSoundsMuted(true);
  await signIn("ada");
  assert.equal(store.getSoundsMuted(), true, "without a choice of their own they have the shared one");
  store.updateSoundsMuted(false);
  await session.signOut();
  assert.equal(store.getSoundsMuted(), true, "the shared choice is as it was");
  await signIn("grace");
  assert.equal(store.getSoundsMuted(), true, "one person's choice is not another's");
  await session.signOut();
  await signIn("ada");
  assert.equal(store.getSoundsMuted(), false);
  assert.deepEqual(told, [true, true, false, true, true, true, false]);
  store.dispose();

  const later = await storeOfNewPage(identity);
  assert.equal(later.getSoundsMuted(), false, "the page opens with the choice of whoever is signed in");
  later.dispose();
});

test("the block of the running game's speakers is told, and never kept as a choice", async () => {
  kept.clear();
  const store = await storeOfNewPage();
  let tell = () => {};
  const speakersWith = (block: SoundBlock) =>
    ({
      block,
      subscribe: (listener: () => void) => {
        tell = listener;
        return () => {
          tell = () => {};
        };
      },
    }) as { block: SoundBlock } & Speakers;
  const told: SoundBlock[] = [];
  store.subscribeToSoundBlock(() => told.push(store.getSoundBlock()));

  const first = speakersWith("none");
  const withdrawFirst = store.setSpeakers(first);
  first.block = "blocked";
  tell();
  // The next game can start before the last one is gone.
  const withdrawSecond = store.setSpeakers(speakersWith("missed"));
  withdrawFirst();
  assert.equal(store.getSoundBlock(), "missed");
  withdrawSecond();
  assert.deepEqual(told, ["none", "blocked", "missed", "none"]);
  assert.equal(store.getSoundsMuted(), false);
  assert.equal(kept.size, 0);
  store.dispose();
});

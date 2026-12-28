/**
 * The picture of a project is a shot of its world, taken by the running scene
 * as the project closes or the page is hidden. The cases run the real game over
 * the real store, with the projects in IndexedDB, and a renderer that draws a
 * frame as the number of sprites in it: projects with different populations
 * have different pictures.
 */

import "fake-indexeddb/auto";
import "../../services/test-only-vite-modules";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import { createIdbProjectStore, ProjectManager, type ProjectStore } from "@wendoo/app-host";
import { AppEnvironmentHost } from "@wendoo/bridge-app";
import { coreModule, logger } from "@wendoo/core/app";
import { createCurrentIdentity } from "@wendoo/identity";
import { createFakeIdentity } from "@wendoo/identity/testing";
import { createEcosimModule } from "@/brain";
import type { EcosimEnvironmentStore } from "@/services/ecosim-environment-store";
import { DESIRED_COUNTS_KEY, PICTURE_KEY } from "@/services/project-io";
import { gameScreen, type HeadlessGame, startHeadlessGameOver } from "../test-only-headless-game";

const { EcosimEnvironmentStore: StoreClass } = await import("@/services/ecosim-environment-store");

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    removeItem: (key: string) => {
      data.delete(key);
    },
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  } as unknown as Storage;
}
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: memoryStorage() });
Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: memoryStorage() });

/** The picture of a world of `count` plants. */
const pictureOf = (count: number) => `data:image/jpeg,${count}`;

let databaseCount = 0;

describe("the picture of a project", () => {
  let projects: ProjectStore;
  let store: EcosimEnvironmentStore;
  let game: HeadlessGame;
  let session: ReturnType<typeof createFakeIdentity>;
  /** A project of 3 plants, open as each case begins, and one of 5. */
  let three: string;
  let five: string;

  beforeEach(async () => {
    projects = await createIdbProjectStore(`playground-picture-${databaseCount++}`);
    const host = new AppEnvironmentHost({
      projectManager: new ProjectManager(projects, { allowsNoProject: true }),
      modules: [coreModule(), createEcosimModule()],
      mounts: [],
    });
    session = createFakeIdentity();
    store = new (
      StoreClass as unknown as new (
        host: AppEnvironmentHost,
        folderSession: undefined,
        identity: ReturnType<typeof createCurrentIdentity>
      ) => EcosimEnvironmentStore
    )(host, undefined, createCurrentIdentity([session]));
    await store.initialize();
    three = await createProject(3);
    five = await createProject(5);
    await store.switchProject(three);
    game = await startHeadlessGameOver(store);
    game.attachScreen();
  });

  afterEach(async () => {
    mock.restoreAll();
    await store.closeProject();
    game.destroy();
    store.dispose();
  });

  async function createProject(plant: number): Promise<string> {
    const { id } = await store.projectManager.createFromSnapshot(`${plant} plants`, "", new Map(), {
      [DESIRED_COUNTS_KEY]: JSON.stringify({ carnivore: 0, herbivore: 0, plant }),
    });
    return id;
  }

  /** Refresh the screen until the world of the open project holds `count` plants. */
  async function showWorldOf(count: number): Promise<void> {
    for (let i = 0; i < 200; i++) {
      if (game.engine().getActorsByArchetype("plant").length === count) return;
      game.refresh(60, 1);
      await game.settle();
    }
    assert.fail(`the world of ${count} plants did not appear`);
  }

  const storedPicture = (id: string) => projects.loadAppData(id, PICTURE_KEY);

  test("is stored when the project closes, and shows its world", async () => {
    await showWorldOf(3);
    await store.closeProject();

    assert.equal(await storedPicture(three), pictureOf(3));
    assert.equal(await storedPicture(five), undefined);
  });

  test("is each project's own when one takes the place of another", async () => {
    await showWorldOf(3);
    await store.switchProject(five);
    assert.equal(await storedPicture(three), pictureOf(3));
    assert.equal(await storedPicture(five), undefined);

    await showWorldOf(5);
    await store.switchProject(three);
    assert.equal(await storedPicture(five), pictureOf(5));
    assert.equal(await storedPicture(three), pictureOf(3));
  });

  test("is stored when a sign-out closes the project", async () => {
    session.answerWith({ userId: "ada", name: "Ada" });
    const nextChange = () =>
      new Promise<void>((resolve) => {
        const stop = store.onProjectCollectionChange(() => {
          stop();
          resolve();
        });
      });
    const moved = nextChange();
    await session.signIn(new AbortController().signal);
    await moved;
    await showWorldOf(3);
    assert.equal(await storedPicture(three), undefined, "the sign-in left the project open");

    const closed = nextChange();
    await session.signOut();
    await closed;

    assert.equal(store.activeProjectManifest, undefined);
    assert.equal(await storedPicture(three), pictureOf(3));
  });

  test("is stored at the page's hiding, with the project left open", async () => {
    await showWorldOf(3);
    await store.saveProjectPicture();

    assert.equal(await storedPicture(three), pictureOf(3));
    assert.equal(store.activeProjectManifest?.id, three);
  });

  test("is not taken of a world that has not appeared, and the stored one stays", async () => {
    await projects.saveAppData(three, PICTURE_KEY, "earlier");
    await projects.saveAppData(five, PICTURE_KEY, "earlier");
    assert.equal(game.engine().tickCount, 0);
    await store.saveProjectPicture();
    assert.equal(await storedPicture(three), "earlier", "nothing has spawned");

    await showWorldOf(3);
    await store.switchProject(five);
    await store.saveProjectPicture();
    await store.closeProject();

    assert.equal(await storedPicture(three), pictureOf(3));
    assert.equal(await storedPicture(five), "earlier", "the scene still stood in the world of the project before it");
  });

  test("is not taken of a project that another tab deleted", async () => {
    await showWorldOf(3);
    const logged = mock.method(logger, "error", () => {});
    const otherTab = new ProjectManager(await createIdbProjectStore(projects.keyPrefix), { allowsNoProject: true });
    const { drawn } = gameScreen;
    const closed = new Promise<void>((resolve) => {
      store.projectManager.onActiveProjectChange((project) => project ?? resolve());
    });
    await otherTab.delete(three);
    await closed;
    otherTab.dispose();

    assert.equal(gameScreen.drawn, drawn);
    assert.equal(await storedPicture(three), undefined);
    assert.equal(logged.mock.callCount(), 0);
  });

  test("advances nothing in the world as it is taken", async () => {
    await showWorldOf(3);
    const engine = game.engine();
    const world = game.scene.matter.world;
    const stand = () => ({
      ticks: engine.tickCount,
      time: world.engine.timing.timestamp,
      plants: engine.getActorsByArchetype("plant").map(({ sprite, energy }) => [sprite.x, sprite.y, energy]),
    });
    const before = stand();
    const { drawn } = gameScreen;
    await store.saveProjectPicture();

    assert.equal(gameScreen.drawn, drawn + 1);
    assert.deepEqual(stand(), before);
  });

  for (const [failing, fail] of [
    ["drawn", () => mock.method(gameScreen, "render", () => assert.fail("no drawing"))],
    ["encoded", () => mock.method(gameScreen, "encode", () => assert.fail("no encoding"))],
    [
      "stored",
      () => {
        const save = projects.saveAppData.bind(projects);
        mock.method(projects, "saveAppData", (id: string, key: string, data: string) =>
          key === PICTURE_KEY ? Promise.reject(new Error("quota")) : save(id, key, data)
        );
      },
    ],
  ] as const) {
    test(`does not hold up a change of project when it cannot be ${failing}`, async () => {
      await showWorldOf(3);
      const logged = mock.method(logger, "error", () => {});
      fail();

      await store.switchProject(five);
      await store.closeProject();

      assert.equal(store.activeProjectManifest, undefined);
      assert.equal(await storedPicture(three), undefined);
      assert.equal(logged.mock.callCount(), 1);
    });
  }
});

import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import type { ProjectCollectionChange, ProjectStore } from "@wendoo/app-host";
import {
  createIdbProjectStore,
  DEFAULT_PROJECT_COLLECTION_ID,
  followProjectCollection,
  ProjectManager,
} from "@wendoo/app-host";
import { logger } from "@wendoo/core";

const SHARED = DEFAULT_PROJECT_COLLECTION_ID;
let storeCounter = 0;

/**
 * An app that allows no project open, over a real store and manager. It starts
 * in the default collection and wants the collection `want` names last.
 */
describe("followProjectCollection", () => {
  let store: ProjectStore;
  let manager: ProjectManager;
  let wanted: string;
  let announce: () => void;
  let stop: () => void;
  let changes: string[];
  let transitions: string[];
  let save: () => Promise<void>;
  let savePending: () => Promise<void>;
  /** How many calls that the following made have not settled. */
  let underWay: number;

  beforeEach(async () => {
    store = await createIdbProjectStore(`following-${storeCounter++}`);
    manager = new ProjectManager(store, { allowsNoProject: true });
    wanted = SHARED;
    announce = () => {};
    stop = () => {};
    changes = [];
    transitions = [];
    save = async () => {};
    savePending = async () => {};
    underWay = 0;
    await manager.init(undefined, {
      save: () => save(),
      unload: () => void transitions.push(`unload:${openId()}`),
      load: async () => void transitions.push(`load:${openId()}`),
    });
  });

  afterEach(() => {
    stop();
    manager.dispose();
    mock.restoreAll();
  });

  const openId = (): string | undefined => manager.activeProject?.manifest.id;
  const activeCollection = (): string | undefined => manager.activeProjectCollection?.projectCollectionId;

  async function counted<T>(call: Promise<T>): Promise<T> {
    underWay++;
    try {
      return await call;
    } finally {
      underWay--;
    }
  }

  function follow(): void {
    const moveLeavingCopy = manager.moveLeavingCopy.bind(manager);
    mock.method(manager, "moveLeavingCopy", (id: string) => counted(moveLeavingCopy(id)));
    const switchProjectCollection = manager.switchProjectCollection.bind(manager);
    mock.method(manager, "switchProjectCollection", (id: string) => counted(switchProjectCollection(id)));
    stop = followProjectCollection(manager, {
      collectionId: () => wanted,
      subscribe: (listener) => {
        announce = listener;
        return () => {};
      },
      savePending: () => counted(savePending()),
      onChange: ({ from, to, outcome }: ProjectCollectionChange) => changes.push(`${from}>${to}:${outcome}`),
    });
  }

  function want(collectionId: string): void {
    wanted = collectionId;
    announce();
  }

  /** Resolves once every change that was asked for has settled. */
  async function settled(): Promise<void> {
    do {
      await new Promise((resolve) => setTimeout(resolve, 0));
    } while (underWay > 0);
  }

  async function projectsIn(collectionId: string): Promise<string[]> {
    return (await store.listProjects(collectionId)).map(({ id }) => id);
  }

  it("goes to the wanted collection with nothing open, copying nothing", async () => {
    const shared = await store.createProject(SHARED, "Shared");
    follow();
    want("ada");
    await settled();
    assert.deepEqual([activeCollection(), openId()], ["ada", undefined]);
    want(SHARED);
    await settled();
    assert.deepEqual([activeCollection(), openId()], [SHARED, undefined]);

    assert.deepEqual([await projectsIn(SHARED), await projectsIn("ada")], [[shared.id], []]);
    assert.deepEqual([changes, transitions], [["default>ada:switched", "ada>default:switched"], []]);
  });

  it("takes the open project along from the default collection, with what was pending in both", async () => {
    const { id } = await manager.create("Shared");
    savePending = () => manager.saveAppData("counts", "{}");
    follow();
    want("ada");
    await settled();

    const [copy, ...others] = await projectsIn(SHARED);
    assert.deepEqual([openId(), await projectsIn("ada"), others], [id, [id], []]);
    for (const projectId of [id, copy]) {
      assert.equal(await store.loadAppData(projectId, "counts"), "{}");
    }
    assert.deepEqual([changes, transitions], [["default>ada:duplicated"], [`load:${id}`]]);
  });

  it("takes along a project whose opening was asked for first", async () => {
    const { id } = await store.createProject(SHARED, "Shared");
    follow();
    const opening = manager.open(id);
    want("ada");
    await opening;
    await settled();

    assert.deepEqual([openId(), await projectsIn("ada")], [id, [id]]);
  });

  it("closes the open project on the way back, and between two other collections", async () => {
    follow();
    want("ada");
    await settled();
    const { id: adas } = await manager.create("Ada's");
    want("grace");
    await settled();
    assert.deepEqual([activeCollection(), openId()], ["grace", undefined]);
    const { id: graces } = await manager.create("Grace's");
    want(SHARED);
    await settled();

    assert.deepEqual([activeCollection(), openId()], [SHARED, undefined]);
    assert.deepEqual(
      [await projectsIn("ada"), await projectsIn("grace"), await projectsIn(SHARED)],
      [[adas], [graces], []]
    );
    assert.deepEqual(changes, ["default>ada:switched", "ada>grace:switched", "grace>default:switched"]);
  });

  it("ends with the last of several quick changes, and copies for none that was passed over", async () => {
    const { id } = await manager.create("Shared");
    let letSave = () => {};
    const saving = new Promise<void>((reached) => {
      savePending = () =>
        new Promise((resolve) => {
          letSave = resolve;
          reached();
        });
    });
    follow();
    want("ada");
    await saving;
    want(SHARED);
    want("grace");
    want(SHARED);
    letSave();
    await settled();

    assert.deepEqual([activeCollection(), openId(), await projectsIn(SHARED)], [SHARED, id, [id]]);
    assert.deepEqual([await projectsIn("ada"), await projectsIn("grace"), changes], [[], [], []]);
  });

  it("catches up with a collection wanted before it began to follow", async () => {
    const { id } = await manager.create("Shared");
    wanted = "ada";
    follow();
    await settled();
    assert.deepEqual([openId(), await projectsIn("ada")], [id, [id]]);
  });

  it("leaves a project that cannot be saved open, and tries again once it is closed", async () => {
    mock.method(logger, "error", () => {});
    const { id } = await manager.create("Shared");
    follow();
    save = () => Promise.reject(new Error("quota"));
    want("ada");
    await settled();
    announce();
    await settled();
    assert.deepEqual([activeCollection(), openId(), await projectsIn(SHARED)], [SHARED, id, [id]]);
    assert.deepEqual(changes, ["default>ada:failed"]);

    save = async () => {};
    await manager.close();
    await settled();
    assert.deepEqual([activeCollection(), openId(), await projectsIn(SHARED)], ["ada", undefined, [id]]);
    assert.deepEqual(changes, ["default>ada:failed", "default>ada:switched"]);
  });
});

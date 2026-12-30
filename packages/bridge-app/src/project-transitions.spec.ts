import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import {
  AppHostError,
  AppHostErrorCode,
  createIdbProjectStore,
  DEFAULT_PROJECT_COLLECTION_ID,
  type ProjectLock,
  ProjectManager,
  type ProjectStore,
} from "@wendoo/app-host";
import { AppEnvironmentHost } from "@wendoo/bridge-app";
import { BrainDef, CoreTypeIds, coreModule, List } from "@wendoo/core/app";

/**
 * Two tabs of one app: each a real host over a real project manager and an
 * IndexedDB store of its own on one database, with one lock between them and a
 * broadcast channel that delivers at once. Tab A deletes; tab B follows.
 */
interface Tab {
  readonly host: AppEnvironmentHost;
  readonly manager: ProjectManager;
  readonly store: ProjectStore;
  /** `unload:<id>` and `load:<id>:<reason>` as the host announces them. */
  readonly events: string[];
}

let storeCounter = 0;
const originalBroadcastChannel = globalThis.BroadcastChannel;
const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

/** A broadcast channel that delivers to its peers before `postMessage` returns. */
class ImmediateBroadcastChannel extends EventTarget {
  private static readonly open = new Set<ImmediateBroadcastChannel>();

  constructor(readonly name: string) {
    super();
    ImmediateBroadcastChannel.open.add(this);
  }

  postMessage(data: unknown): void {
    for (const peer of ImmediateBroadcastChannel.open) {
      if (peer !== this && peer.name === this.name) {
        peer.dispatchEvent(new MessageEvent("message", { data }));
      }
    }
  }

  close(): void {
    ImmediateBroadcastChannel.open.delete(this);
  }
}

class TestLock implements ProjectLock {
  readonly held = new Set<string>();

  async tryAcquire(projectId: string) {
    if (this.held.has(projectId)) {
      return undefined;
    }
    this.held.add(projectId);
    return { release: () => void this.held.delete(projectId) };
  }
}

/** A point one caller waits at until the test opens it. */
class Gate {
  readonly reached: Promise<void>;
  private arrive!: () => void;
  private readonly opened: Promise<void>;
  open!: () => void;

  constructor() {
    this.reached = new Promise((resolve) => {
      this.arrive = resolve;
    });
    this.opened = new Promise((resolve) => {
      this.open = resolve;
    });
  }

  pass(): Promise<void> {
    this.arrive();
    return this.opened;
  }
}

describe("AppEnvironmentHost follows every change of the open project", () => {
  let keyPrefix: string;
  let lock: TestLock;
  let a: Tab;
  let b: Tab;
  /** The project tab B has open when a test starts. */
  let openInB: string;

  async function openTab(name: string, projectCollectionId?: string): Promise<Tab> {
    const store = await createIdbProjectStore(keyPrefix);
    const manager = new ProjectManager(store, { lock });
    const host = new AppEnvironmentHost({ projectManager: manager, modules: [coreModule()], mounts: [] });
    const events: string[] = [];
    host.onProjectUnloading(() => events.push(`unload:${manager.activeProject?.manifest.id}`));
    host.onProjectLoaded((reason) => events.push(`load:${manager.activeProject?.manifest.id}:${reason}`));
    await host.initialize(name, projectCollectionId);
    return { host, manager, store, events };
  }

  beforeEach(async () => {
    Object.defineProperty(globalThis, "BroadcastChannel", {
      configurable: true,
      writable: true,
      value: ImmediateBroadcastChannel,
    });
    Reflect.deleteProperty(globalThis, "localStorage");
    keyPrefix = `project-transitions-${storeCounter++}`;
    lock = new TestLock();
    a = await openTab("In A");
    b = await openTab("In B");
    openInB = b.manager.activeProject!.manifest.id;
    await b.host.saveBrainForKey("robot", brain(b, "of the deleted project"));
  });

  afterEach(() => {
    a.host.dispose();
    b.host.dispose();
    mock.restoreAll();
    Object.defineProperty(globalThis, "BroadcastChannel", {
      configurable: true,
      writable: true,
      value: originalBroadcastChannel,
    });
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, "localStorage", originalLocalStorage);
    }
  });

  function brain(tab: Tab, name: string): BrainDef {
    return BrainDef.emptyBrainDef(tab.host.env.brainServices, name);
  }

  /** Resolves once every change of project tab B was asked for has settled. */
  async function settled(): Promise<void> {
    await b.manager.whileOpen("", async () => {});
  }

  /** The names of the brains stored for a project, by key. */
  async function storedBrains(projectId: string): Promise<Record<string, string>> {
    const record = JSON.parse((await a.store.loadAppData(projectId, "brains")) ?? "{}") as Record<
      string,
      { name: string }
    >;
    return Object.fromEntries(Object.entries(record).map(([key, stored]) => [key, stored.name]));
  }

  /** A project with one stored brain, open in no tab. */
  async function projectWithBrain(name: string): Promise<string> {
    const { id } = await a.manager.createFromSnapshot(name, "", new Map(), {
      brains: JSON.stringify({ robot: b.host.serializeBrainForStorage(brain(b, `of ${name}`)) }),
    });
    return id;
  }

  /** Assert that tab B's manager and host are both on the live project `id`, and that no other lock is held. */
  async function assertOnProject(id: string, brains: Record<string, string>): Promise<void> {
    assert.strictEqual(b.manager.activeProject?.manifest.id, id);
    assert.ok(await a.store.getProject(id), "the open project is live");
    assert.deepStrictEqual(
      Object.fromEntries(b.host.getCachedBrainKeys().map((key) => [key, b.host.getCachedBrain(key)!.name()])),
      brains
    );
    assert.deepStrictEqual(await storedBrains(id), brains);
    assert.deepStrictEqual([...lock.held].sort(), [a.manager.activeProject!.manifest.id, id].sort());
  }

  /** Make tab B's store wait at `gate` in its next `method` call for `key`. */
  function holdStore(method: "loadAppData" | "saveAppData", key: string, gate: Gate): void {
    const original = b.store[method].bind(b.store) as (...args: string[]) => Promise<unknown>;
    let held = false;
    mock.method(b.store, method, async (...args: string[]) => {
      if (args[1] === key && !held) {
        held = true;
        await gate.pass();
      }
      return original(...args);
    });
  }

  it("unloads and loads around a switch, saving the outgoing project's brains and dropping its types", async () => {
    const next = await projectWithBrain("Next");
    const { types } = b.host.env.brainServices.runtime;
    const typeName = `${openInB}:/main.ts::Probe`;
    types.withOwner("dynamic", () =>
      types.addStructType(typeName, {
        fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
      })
    );
    b.host.getCachedBrain("robot")!.setName("renamed in the cache");

    await b.host.switchProject(next);

    assert.deepStrictEqual(b.events, [`unload:${openInB}`, `load:${next}:requested`]);
    assert.deepStrictEqual(await storedBrains(openInB), { robot: "renamed in the cache" });
    assert.strictEqual(types.resolveByName(typeName), undefined);
    await assertOnProject(next, { robot: "of Next" });
  });

  it("keeps the project loaded, and saves its brains into the copy it leaves, when it moves to another project collection", async () => {
    b.host.getCachedBrain("robot")!.setName("renamed in the cache");
    const cached = b.host.getCachedBrain("robot");
    const files = b.host.servedProjectFileSystem;

    assert.strictEqual(await b.manager.moveLeavingCopy("person"), true);

    assert.deepStrictEqual(b.events, []);
    assert.strictEqual(b.host.getCachedBrain("robot"), cached);
    assert.strictEqual(b.host.servedProjectFileSystem, files);
    assert.strictEqual(b.host.activeProjectManifest?.projectCollectionId, "person");
    await b.host.saveBrainForKey("other", brain(b, "saved after the move"));
    assert.strictEqual((await a.store.getProject(openInB))?.projectCollectionId, "person");
    await assertOnProject(openInB, { robot: "renamed in the cache", other: "saved after the move" });
    const left = (await a.store.listProjects(DEFAULT_PROJECT_COLLECTION_ID)).filter(({ name }) => name === "In B");
    assert.deepStrictEqual(await Promise.all(left.map(({ id }) => storedBrains(id))), [
      { robot: "renamed in the cache" },
    ]);
  });

  it("takes a brain handed over as the save begins into that save, whether the project then closes or stays", async () => {
    let handed = "as it moved";
    b.host.onProjectSaving(() => void b.host.saveBrainForKey("robot", brain(b, handed)));

    await b.manager.moveLeavingCopy("person");
    const left = (await a.store.listProjects(DEFAULT_PROJECT_COLLECTION_ID)).find(({ name }) => name === "In B")!;
    assert.deepStrictEqual(await storedBrains(left.id), { robot: "as it moved" });
    assert.strictEqual(b.manager.activeProject?.manifest.id, openInB);

    handed = "as it closed";
    await b.manager.switchProjectCollection(DEFAULT_PROJECT_COLLECTION_ID);
    assert.deepStrictEqual(await storedBrains(openInB), { robot: "as it closed" });
  });

  it("stores a brain saved while the project unloads in that project", async () => {
    const next = await projectWithBrain("Next");
    let saving: Promise<void> | undefined;
    b.host.onProjectUnloading(() => {
      saving ??= b.host.saveBrainForKey("robot", brain(b, "the last edit"));
    });

    await b.host.switchProject(next);
    await saving;

    assert.deepStrictEqual(await storedBrains(openInB), { robot: "the last edit" });
    await assertOnProject(next, { robot: "of Next" });
  });

  it("does not save a project that was deleted in another tab", async () => {
    let saves = 0;
    b.host.onProjectSaving(() => {
      saves++;
    });

    await a.manager.delete(openInB);
    await settled();

    assert.strictEqual(saves, 0);
  });

  it("keeps every brain when saves overlap", async () => {
    const reading = new Gate();
    holdStore("loadAppData", "brains", reading);

    const first = b.host.saveBrainForKey("robot", brain(b, "first"));
    await reading.reached;
    const second = b.host.saveBrainForKey("other", brain(b, "second"));
    const reconciled = b.host.reconcileBrainsFromStore();
    reading.open();
    await Promise.all([first, second]);

    assert.deepStrictEqual(await storedBrains(openInB), { robot: "first", other: "second" });
    assert.deepStrictEqual(await reconciled, { changed: [], removed: [] }, "neither is taken for an outside change");
  });

  it("saves the next brain after one whose write failed", async () => {
    const save = b.store.saveAppData.bind(b.store);
    const failing = mock.method(b.store, "saveAppData", async () => assert.fail("quota"));
    await assert.rejects(b.host.saveBrainForKey("robot", brain(b, "not stored")));
    failing.mock.mockImplementation(save);

    await b.host.saveBrainForKey("other", brain(b, "stored"));

    assert.deepStrictEqual(await storedBrains(openInB), { robot: "of the deleted project", other: "stored" });
  });

  it("starts in the project collection it is given", async () => {
    await b.manager.close();
    await a.store.getOrCreateProjectCollection("person");
    const theirs = await a.store.createProject("person", "Theirs");
    b.host.dispose();
    b = await openTab("Unused", "person");

    assert.strictEqual(b.manager.activeProject?.manifest.id, theirs.id);
  });

  it("announces nothing for a switch to the open project or to one open in another tab", async () => {
    await b.host.switchProject(openInB);
    await assert.rejects(
      b.host.switchProject(a.manager.activeProject!.manifest.id),
      (error: unknown) =>
        error instanceof AppHostError && error.code === AppHostErrorCode.PROJECT_ALREADY_OPEN_IN_ANOTHER_TAB
    );

    assert.deepStrictEqual(b.events, []);
    await assertOnProject(openInB, { robot: "of the deleted project" });
  });

  it("loads the replacement of a project deleted while idle", async () => {
    const next = await projectWithBrain("Next");

    await a.manager.delete(openInB);
    await settled();

    assert.deepStrictEqual(b.events, [`unload:${openInB}`, `load:${next}:deleted`]);
    await assertOnProject(next, { robot: "of Next" });
  });

  it("loads the replacement when a write finds the project deleted, with no message from the other tab", async () => {
    const next = await projectWithBrain("Next");
    await a.store.deleteProject(openInB);

    await assert.rejects(
      b.host.saveBrainForKey("robot", brain(b, "late")),
      (error: unknown) => error instanceof AppHostError && error.code === AppHostErrorCode.PROJECT_NOT_FOUND
    );
    await settled();

    assert.deepStrictEqual(b.events, [`unload:${openInB}`, `load:${next}:deleted`]);
    await assertOnProject(next, { robot: "of Next" });
  });

  for (const [title, start] of [
    ["saved", () => b.host.saveBrainForKey("robot", brain(b, "in flight"))],
    ["removed", () => b.host.removeBrain("robot")],
  ] as const) {
    it(`does not redirect a brain being ${title} when the deletion arrives`, async () => {
      const next = await projectWithBrain("Next");
      const reading = new Gate();
      holdStore("loadAppData", "brains", reading);

      const writing = start();
      await reading.reached;
      await a.manager.delete(openInB);
      await settled();
      reading.open();

      await assert.rejects(
        writing,
        (error: unknown) => error instanceof AppHostError && error.code === AppHostErrorCode.PROJECT_NOT_FOUND
      );
      await settled();
      assert.deepStrictEqual(await storedBrains(openInB), { robot: "of the deleted project" });
      assert.deepStrictEqual(b.events, [`unload:${openInB}`, `load:${next}:deleted`]);
      await assertOnProject(next, { robot: "of Next" });
    });
  }

  it("refuses a brain save between an unload and the end of the next load", async () => {
    const next = await projectWithBrain("Next");
    const loading = new Gate();
    b.host.onProjectUnloading(() => holdStore("loadAppData", "brains", loading));

    const switching = b.host.switchProject(next);
    await loading.reached;
    await assert.rejects(
      b.host.saveBrainForKey("robot", brain(b, "of the outgoing project")),
      (error: unknown) => error instanceof AppHostError && error.code === AppHostErrorCode.PROJECT_NOT_OPEN
    );
    loading.open();
    await switching;

    await assertOnProject(next, { robot: "of Next" });
  });

  it("completes a switch when the outgoing project is deleted during the save before it", async () => {
    const other = await projectWithBrain("Other");
    const next = await projectWithBrain("Next");
    const saving = new Gate();
    holdStore("saveAppData", "brains", saving);

    const switching = b.host.switchProject(next);
    await saving.reached;
    await a.manager.delete(openInB);
    saving.open();
    await switching;
    await settled();

    assert.deepStrictEqual(b.events, [`unload:${openInB}`, `load:${next}:requested`]);
    assert.deepStrictEqual(await storedBrains(other), { robot: "of Other" });
    await assertOnProject(next, { robot: "of Next" });
  });

  it("completes a create when the outgoing project is deleted during the save before it", async () => {
    const saving = new Gate();
    holdStore("saveAppData", "brains", saving);

    const creating = b.host.createProject("Created");
    await saving.reached;
    await a.manager.delete(openInB);
    saving.open();
    const created = await creating;
    await settled();

    assert.deepStrictEqual(b.events, [`unload:${openInB}`, `load:${created.id}:requested`]);
    await assertOnProject(created.id, {});
  });

  for (const [title, change] of [
    ["switched to", async () => b.host.switchProject(await projectWithBrain("Target"))],
    ["created", () => b.host.createProject("Target")],
  ] as const) {
    it(`replaces a project that is deleted while it loads, having been ${title}`, async () => {
      const loading = new Gate();
      b.host.onProjectUnloading(() => {
        if (b.manager.activeProject?.manifest.id === openInB) holdStore("loadAppData", "brains", loading);
      });

      const changing = change();
      await loading.reached;
      const target = b.manager.activeProject!.manifest.id;
      await a.manager.delete(target);
      loading.open();
      await changing;
      await settled();

      assert.deepStrictEqual(b.events, [
        `unload:${openInB}`,
        `load:${target}:requested`,
        `unload:${target}`,
        `load:${openInB}:deleted`,
      ]);
      await assertOnProject(openInB, { robot: "of the deleted project" });
    });
  }

  it("replaces the replacement when that is deleted while it loads", async () => {
    const next = await projectWithBrain("Next");
    const loading = new Gate();
    b.host.onProjectUnloading(() => {
      if (b.manager.activeProject?.manifest.id === openInB) holdStore("loadAppData", "brains", loading);
    });

    await a.manager.delete(openInB);
    await loading.reached;
    await a.manager.delete(next);
    loading.open();
    await settled();

    const last = b.manager.activeProject!.manifest.id;
    assert.deepStrictEqual(b.events, [
      `unload:${openInB}`,
      `load:${next}:deleted`,
      `unload:${next}`,
      `load:${last}:deleted`,
    ]);
    await assertOnProject(last, {});
  });

  it("replaces a project that is deleted while the host starts", async () => {
    b.host.dispose();
    await b.manager.close();
    const loading = new Gate();
    const store = await createIdbProjectStore(keyPrefix);
    const manager = new ProjectManager(store, { lock });
    const host = new AppEnvironmentHost({ projectManager: manager, modules: [coreModule()], mounts: [] });
    const events: string[] = [];
    host.onProjectLoaded((reason) => events.push(reason));
    b = { host, manager, store, events };
    holdStore("loadAppData", "brains", loading);

    const starting = host.initialize("Started");
    await loading.reached;
    const started = manager.activeProject!.manifest.id;
    await a.manager.delete(started);
    loading.open();
    await starting;
    await settled();

    assert.notStrictEqual(manager.activeProject!.manifest.id, started);
    assert.deepStrictEqual(events, ["deleted"]);
    await assertOnProject(manager.activeProject!.manifest.id, {});
  });

  it("does not install a library fetched for a deleted project into its replacement", async () => {
    const next = await projectWithBrain("Next");
    const fetching = new Gate();
    b.host.dispose();
    await b.manager.close();
    const store = await createIdbProjectStore(keyPrefix);
    const manager = new ProjectManager(store, { lock });
    const host = new AppEnvironmentHost({
      projectManager: manager,
      modules: [coreModule()],
      mounts: [],
      extensionFetchTransport: {
        fetchFile: async () => {
          await fetching.pass();
          return { ok: true, content: new TextEncoder().encode(JSON.stringify({ name: "Beam", version: "1.0.0" })) };
        },
        resolveBranch: async () => assert.fail("no branch reference is installed"),
        listVersionTags: async () => assert.fail("no version is looked up"),
      },
    });
    b = { host, manager, store, events: [] };
    await host.initialize("Unused");
    const outgoing = manager.activeProject!.manifest.id;
    const replacement = outgoing === next ? openInB : next;

    const installing = host.updateProjectExtensions({ "acme/beam": "gh:acme/beam@v1.0.0" });
    await fetching.reached;
    await a.manager.delete(outgoing);
    await settled();
    fetching.open();
    const report = await installing;

    assert.ok(!report.committed && report.refusal.kind === "store");
    assert.strictEqual(report.refusal.code, AppHostErrorCode.PROJECT_NOT_OPEN);
    assert.strictEqual(manager.activeProject!.manifest.id, replacement);
    assert.strictEqual((await store.getProject(replacement))?.extensions, undefined);
    assert.strictEqual(await store.loadAppData(replacement, "installed-extensions"), undefined);
  });

  describe("with no project open", () => {
    let home: AppEnvironmentHost;
    let unloads: string[];

    beforeEach(async () => {
      const manager = new ProjectManager(await createIdbProjectStore(keyPrefix), { lock, allowsNoProject: true });
      home = new AppEnvironmentHost({
        projectManager: manager,
        modules: [coreModule()],
        mounts: [],
        bridgeUrl: "localhost:1",
      });
      unloads = [];
      home.onProjectUnloading((reason) => unloads.push(reason));
      await home.initialize("Unused");
    });

    afterEach(() => home.dispose());

    /** Assert that the host holds nothing of a project and that what an app calls then answers. */
    async function assertHoldsNothing(): Promise<void> {
      assert.strictEqual(home.activeProjectManifest, undefined);
      assert.strictEqual(home.getCompilerControlledFiles(), undefined);
      assert.deepStrictEqual(home.getCachedBrainKeys(), []);
      assert.deepStrictEqual(home.installedLibraries, []);
      assert.strictEqual(home.lastUserTileMetadata, undefined);
      assert.deepStrictEqual(home.getCompileDiagnosticsSnapshot(), []);
      assert.strictEqual(await home.loadBrainFromProject("robot"), undefined);
      assert.deepStrictEqual(await home.collectUnstableProjectDependencies(), []);
      assert.strictEqual((await home.checkExtensionUpdate("acme/beam")).ok, false);

      home.connectBridge();
      assert.strictEqual(home.getBridgeStatusSnapshot(), "disconnected");

      const report = await home.applyExtensionUpdates([]);
      assert.ok(!report.committed && report.refusal.kind === "store");
      assert.strictEqual(report.refusal.code, AppHostErrorCode.PROJECT_NOT_OPEN);
      const hasCode = (code: string) => (error: unknown) => error instanceof AppHostError && error.code === code;
      await assert.rejects(home.updateProjectMetadata({ name: "x" }), hasCode(AppHostErrorCode.NO_ACTIVE_PROJECT));
      await assert.rejects(home.removeBrain("robot"), hasCode(AppHostErrorCode.PROJECT_NOT_OPEN));
      assert.throws(() => home.servedProjectFileSystem, hasCode(AppHostErrorCode.NO_ACTIVE_PROJECT));
    }

    it("holds nothing at the start, nor after each close, and loads what opens next", async () => {
      await assertHoldsNothing();
      const first = await projectWithBrain("First");
      const second = await projectWithBrain("Second");

      for (const [id, name] of [
        [first, "of First"],
        [second, "of Second"],
        [first, "of First"],
      ]) {
        await home.switchProject(id);
        assert.strictEqual(home.getCachedBrain("robot")?.name(), name);
        assert.ok(home.getCompilerControlledFiles());
        await home.closeProject();
        await assertHoldsNothing();
      }
      assert.deepStrictEqual(unloads, ["requested", "requested", "requested"]);
      assert.deepStrictEqual([...lock.held].sort(), [a.manager.activeProject!.manifest.id, openInB].sort());
    });

    it("holds nothing once the open project was deleted, and tells why it unloads", async () => {
      await home.switchProject(await projectWithBrain("Opened"));
      await a.manager.delete(home.activeProjectManifest!.id);
      await home.projectManager.whileOpen("", async () => {});

      assert.deepStrictEqual(unloads, ["deleted"]);
      await assertHoldsNothing();
    });

    it("stays loaded on a project that cannot be saved", async () => {
      await home.switchProject(await projectWithBrain("Opened"));
      const save = mock.method(home.projectManager, "saveAppData", async () => assert.fail("quota"));
      await assert.rejects(home.closeProject(), /quota/);

      assert.strictEqual(home.getCachedBrain("robot")?.name(), "of Opened");
      assert.deepStrictEqual(unloads, []);
      save.mock.restore();
      await home.closeProject();
    });
  });
});

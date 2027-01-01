import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  AppHostErrorCode,
  DEFAULT_PROJECT_COLLECTION_ID,
  DEFAULT_PROJECT_NAME,
  diffWendooJsonToManifest,
  type ProjectCollectionTabSession,
  type ProjectFileChange,
  type ProjectFileSnapshot,
  ProjectManager,
  type ProjectPersistenceError,
  type ProjectTransitionHandler,
  serializeProjectContentManifest,
} from "@wendoo/app-host";
import { logger } from "@wendoo/core";
import { createProjectCollectionBroadcast } from "./project-collection-broadcast.js";
import { assertRejectsWithCode } from "./test-support/error-assertions.js";
import { MemoryProjectStore } from "./test-support/memory-project-store.js";

describe("ProjectManager", () => {
  let memStore: MemoryProjectStore;
  let pm: ProjectManager;
  const originalBroadcastChannel: typeof BroadcastChannel | undefined = globalThis.BroadcastChannel;

  beforeEach(() => {
    installTestBroadcastChannel();
    memStore = new MemoryProjectStore();
    pm = new ProjectManager(memStore);
  });

  afterEach(async () => {
    await pm.close();
    pm.dispose();
    restoreBroadcastChannel(originalBroadcastChannel);
  });

  describe("init with nothing to restore", () => {
    it("creates a project with the given name when none exist", async () => {
      await pm.init("Default");
      assert.strictEqual(pm.activeProject?.manifest.name, "Default");
      assert.strictEqual((await pm.listProjects()).length, 1);
    });

    it("keeps the project that is already open", async () => {
      await pm.init("First");
      const first = pm.activeProject;
      await pm.init("Second");
      assert.strictEqual(pm.activeProject, first);
      assert.strictEqual((await pm.listProjects()).length, 1);
    });

    it("opens the first existing project", async () => {
      await memStore.getOrCreateProjectCollection(DEFAULT_PROJECT_COLLECTION_ID);
      const existing = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "Existing");
      await pm.init("Ignored");
      assert.strictEqual(pm.activeProject?.manifest.id, existing.id);
    });
  });

  describe("create", () => {
    it("creates and opens the new project", async () => {
      const manifest = await pm.create("New One");
      assert.strictEqual(manifest.name, "New One");
      assert.strictEqual(pm.activeProject?.manifest.id, manifest.id);
    });

    it("fires project list listener", async () => {
      const calls: number[] = [];
      pm.onProjectListChange((projects) => calls.push(projects.length));
      await pm.create("A");
      assert.strictEqual(calls.length, 1);
      assert.strictEqual(calls[0], 1);
    });
  });

  describe("default extensions", () => {
    it("seeds the host default extensions into a newly created project's manifest", async () => {
      const defaults = { "wendoo-lang/codal": "embedded:wendoo-lang/codal" };
      const withDefaults = new ProjectManager(memStore, { defaultExtensions: defaults });
      try {
        const manifest = await withDefaults.create("Seeded");
        assert.deepStrictEqual(manifest.extensions, defaults);
        const stored = await memStore.getProject(manifest.id);
        assert.deepStrictEqual(stored?.extensions, defaults);
      } finally {
        await withDefaults.close();
        withDefaults.dispose();
      }
    });

    it("creates a project with no extensions when the host designates none", async () => {
      const manifest = await pm.create("Plain");
      assert.strictEqual(manifest.extensions, undefined);
    });

    it("treats an empty default set as no defaults", async () => {
      const withEmpty = new ProjectManager(memStore, { defaultExtensions: {} });
      try {
        const manifest = await withEmpty.create("Empty");
        assert.strictEqual(manifest.extensions, undefined);
      } finally {
        await withEmpty.close();
        withEmpty.dispose();
      }
    });
  });

  describe("open / close", () => {
    it("opens a project by ID", async () => {
      const m = await pm.create("Openable");
      await pm.close();
      assert.strictEqual(pm.activeProject, undefined);

      const opened = await pm.open(m.id);
      assert.strictEqual(opened.manifest.id, m.id);
    });

    it("throws when opening nonexistent project", async () => {
      await assertRejectsWithCode(() => pm.open("ghost"), AppHostErrorCode.PROJECT_NOT_FOUND);
    });

    it("throws when opening a project from another project collection", async () => {
      await pm.init();
      const otherCollection = await memStore.getOrCreateProjectCollection("other");
      const otherProject = await memStore.createProject(otherCollection.projectCollectionId, "Other Project");

      await assertRejectsWithCode(() => pm.open(otherProject.id), AppHostErrorCode.PROJECT_NOT_IN_ACTIVE_COLLECTION);
    });

    it("throws when opening a tombstoned project", async () => {
      await pm.init();
      const local = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "Local");
      await memStore.deleteProject(local.id);

      await assertRejectsWithCode(() => pm.open(local.id), AppHostErrorCode.PROJECT_NOT_FOUND);
    });

    it("fires active project listener on open and close", async () => {
      const calls: Array<string | undefined> = [];
      pm.onActiveProjectChange((p) => calls.push(p?.manifest.name));
      await pm.create("Watched");
      await pm.close();
      assert.deepStrictEqual(calls, ["Watched", undefined]);
    });

    it("saves, unloads and loads around a change, naming the outgoing project until it is replaced", async () => {
      const source = await pm.create("Source");
      const target = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "Target");
      const { events, handler } = recordTransitions(pm);
      await pm.init(undefined, handler);

      await pm.open(target.id);

      assert.deepStrictEqual(events, [
        `load:${source.id}:started`,
        `save:${source.id}`,
        `unload:${source.id}`,
        `load:${target.id}:requested`,
      ]);
    });

    it("keeps the project loaded when the target is open in another tab", async () => {
      const lock = new MemoryProjectLock();
      await pm.close();
      pm.dispose();
      pm = new ProjectManager(memStore, { lock });
      const source = await pm.create("Source");
      const target = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "Target");
      const held = await lock.tryAcquire(target.id);
      const { events, handler } = recordTransitions(pm);
      await pm.init(undefined, handler);

      await assertRejectsWithCode(() => pm.open(target.id), AppHostErrorCode.PROJECT_ALREADY_OPEN_IN_ANOTHER_TAB);

      assert.deepStrictEqual(events, [`load:${source.id}:started`]);
      assert.strictEqual(pm.activeProject?.manifest.id, source.id);
      held?.release();
    });

    it("close is idempotent when nothing is open", async () => {
      await pm.close();
      assert.strictEqual(pm.activeProject, undefined);
    });
  });

  describe("delete", () => {
    it("removes a non-active project", async () => {
      const a = await pm.create("A");
      const b = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "B");
      await pm.delete(b.id);
      const projects = await pm.listProjects();
      assert.strictEqual(projects.length, 1);
      assert.strictEqual(projects[0].id, a.id);
    });

    it("throws when deleting the active project", async () => {
      await pm.create("Active");
      await assertRejectsWithCode(
        () => pm.delete(pm.activeProject!.manifest.id),
        AppHostErrorCode.ACTIVE_PROJECT_DELETE_BLOCKED
      );
    });

    it("fires project list listener", async () => {
      await pm.create("A");
      const b = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "B");
      const calls: number[] = [];
      pm.onProjectListChange((projects) => calls.push(projects.length));
      await pm.delete(b.id);
      assert.deepStrictEqual(calls, [1]);
    });

    it("rejects deleting projects from another project collection", async () => {
      await pm.init();
      const otherCollection = await memStore.getOrCreateProjectCollection("other");
      const otherProject = await memStore.createProject(otherCollection.projectCollectionId, "Other Project");

      await assertRejectsWithCode(() => pm.delete(otherProject.id), AppHostErrorCode.PROJECT_NOT_IN_ACTIVE_COLLECTION);
    });
  });

  describe("duplicate", () => {
    it("duplicates projects only in the active project collection", async () => {
      const source = await pm.create("Source");
      await memStore.updateProject(source.id, {
        description: "source description",
        identity: "acme/source",
        thumbnailUrl: "data:image/png;base64,source",
      });
      await memStore.saveProjectFiles(
        source.id,
        new Map([["src/main.ts", { kind: "file", content: "source", etag: "etag-1", isReadonly: false }]])
      );
      await memStore.saveAppData(source.id, "brains", '{"source":true}');
      const copy = await pm.duplicate(source.id, "Copy");

      assert.strictEqual(copy.projectCollectionId, DEFAULT_PROJECT_COLLECTION_ID);
      assert.strictEqual(copy.description, "source description");
      assert.strictEqual(copy.identity, "acme/source");
      assert.strictEqual(copy.thumbnailUrl, "data:image/png;base64,source");
      assert.strictEqual((await memStore.loadProjectFiles(copy.id))?.get("src/main.ts")?.kind, "file");
      assert.strictEqual(await memStore.loadAppData(copy.id, "brains"), '{"source":true}');
      assert.strictEqual((await pm.listProjects()).length, 2);
    });

    it("rejects duplicating a project from another project collection", async () => {
      await pm.init();
      const otherCollection = await memStore.getOrCreateProjectCollection("other");
      const otherProject = await memStore.createProject(otherCollection.projectCollectionId, "Other Project");

      await assertRejectsWithCode(
        () => pm.duplicate(otherProject.id, "Copy"),
        AppHostErrorCode.PROJECT_NOT_IN_ACTIVE_COLLECTION
      );
    });
  });

  describe("copyProjectToCollection", () => {
    it("copies project content to another collection without copying local metadata or active session", async () => {
      const source = await pm.create("Source");
      await memStore.updateProject(source.id, {
        description: "source description",
        identity: "acme/source",
        thumbnailUrl: "data:image/png;base64,source",
      });
      await memStore.saveProjectFiles(
        source.id,
        new Map([["src/main.ts", { kind: "file", content: "source", etag: "etag-1", isReadonly: false }]])
      );
      await memStore.saveAppData(source.id, "brains", '{"source":true}');
      const targetCollection = await memStore.getOrCreateProjectCollection("target");
      const sessionBefore = memStore.getProjectSession();

      const copy = await pm.copyProjectToCollection(source.id, targetCollection.projectCollectionId, "Remix");

      assert.strictEqual(copy.name, "Remix");
      assert.strictEqual(copy.description, "source description");
      assert.strictEqual(copy.identity, "acme/source");
      assert.strictEqual(copy.thumbnailUrl, "data:image/png;base64,source");
      assert.strictEqual(copy.projectCollectionId, targetCollection.projectCollectionId);
      assert.strictEqual(copy.deleted, undefined);
      assert.notStrictEqual(copy.id, source.id);
      assert.strictEqual((await memStore.loadProjectFiles(copy.id))?.get("src/main.ts")?.kind, "file");
      assert.strictEqual(await memStore.loadAppData(copy.id, "brains"), '{"source":true}');
      assert.deepStrictEqual(memStore.getProjectSession(), sessionBefore);
      assert.strictEqual(pm.activeProject?.manifest.id, source.id);
      assert.deepStrictEqual(
        (await memStore.listProjects(targetCollection.projectCollectionId)).map((project) => project.id),
        [copy.id]
      );
    });

    it("rejects missing or tombstoned source projects without writing to the target collection", async () => {
      await pm.init();
      const targetCollection = await memStore.getOrCreateProjectCollection("target");
      await assertRejectsWithCode(
        () => pm.copyProjectToCollection("missing", targetCollection.projectCollectionId, "Copy"),
        AppHostErrorCode.PROJECT_NOT_FOUND
      );

      const source = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "Source");
      await memStore.deleteProject(source.id);
      await assertRejectsWithCode(
        () => pm.copyProjectToCollection(source.id, targetCollection.projectCollectionId, "Copy"),
        AppHostErrorCode.PROJECT_NOT_FOUND
      );
      assert.deepStrictEqual(await memStore.listProjects(targetCollection.projectCollectionId), []);
    });

    it("rejects a missing target project collection without writing a copy", async () => {
      const source = await pm.create("Source");

      await assertRejectsWithCode(
        () => pm.copyProjectToCollection(source.id, "missing", "Copy"),
        AppHostErrorCode.PROJECT_COLLECTION_NOT_FOUND
      );
      assert.deepStrictEqual(
        (await memStore.listProjects(DEFAULT_PROJECT_COLLECTION_ID)).map((project) => project.id),
        [source.id]
      );
    });
  });

  describe("updateActive", () => {
    it("renames the active project", async () => {
      await pm.create("Old Name");
      await pm.updateActive({ name: "New Name" });
      assert.strictEqual(pm.activeProject?.manifest.name, "New Name");
    });

    it("updates the description", async () => {
      await pm.create("Project");
      await pm.updateActive({ description: "A cool project" });
      assert.strictEqual(pm.activeProject?.manifest.description, "A cool project");
    });

    it("applies a wendoo.json version edit through to the store", async () => {
      await pm.create("Versioned");
      const active = pm.activeProject!.manifest;
      const content = serializeProjectContentManifest({ name: active.name, version: "2.3.4", extensions: {} });
      const patch = diffWendooJsonToManifest(content, active);
      assert.ok(patch);
      await pm.updateActive(patch);
      assert.strictEqual(pm.activeProject?.manifest.version, "2.3.4");
      const [stored] = await memStore.listProjects(DEFAULT_PROJECT_COLLECTION_ID);
      assert.strictEqual(stored.version, "2.3.4");
    });

    it("does not downgrade the stored version when wendoo.json omits it", async () => {
      await pm.create("Versioned");
      const active = pm.activeProject!.manifest;
      const originalVersion = active.version;
      const content = JSON.stringify({ name: active.name, description: active.description });
      const patch = diffWendooJsonToManifest(content, active);
      if (patch) {
        await pm.updateActive(patch);
      }
      const [stored] = await memStore.listProjects(DEFAULT_PROJECT_COLLECTION_ID);
      assert.strictEqual(stored.version, originalVersion);
    });

    it("fires both listeners", async () => {
      await pm.create("X");
      const activeCalls: string[] = [];
      const listCalls: string[] = [];
      pm.onActiveProjectChange((p) => activeCalls.push(p?.manifest.name ?? ""));
      pm.onProjectListChange((projects) => listCalls.push(projects[0]?.name ?? ""));
      await pm.updateActive({ name: "Y" });
      assert.deepStrictEqual(activeCalls, ["Y"]);
      assert.deepStrictEqual(listCalls, ["Y"]);
    });

    it("leaves the next project alone when the active project changes during the update", async () => {
      const first = await pm.create("First");
      const second = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "Second");
      const updateProject = memStore.updateProject.bind(memStore);
      memStore.updateProject = async (id, updates) => {
        await updateProject(id, updates);
        await pm.open(second.id);
      };

      await pm.updateActive({ name: "Renamed" });

      assert.strictEqual(pm.activeProject?.manifest.id, second.id);
      assert.strictEqual(pm.activeProject?.manifest.name, "Second");
      assert.strictEqual((await memStore.getProject(first.id))?.name, "Renamed");
    });

    it("throws when no active project", async () => {
      await assertRejectsWithCode(() => pm.updateActive({ name: "Nope" }), AppHostErrorCode.NO_ACTIVE_PROJECT);
    });

    it("rejects and replaces the project when an update finds it deleted", async () => {
      const active = await pm.create("Active");
      const activeIds: Array<string | undefined> = [];
      pm.onActiveProjectChange((project) => activeIds.push(project?.manifest.id));

      await memStore.deleteProject(active.id);
      await assertRejectsWithCode(() => pm.updateActive({ name: "Renamed" }), AppHostErrorCode.PROJECT_NOT_FOUND);
      await changesSettled(pm);

      assert.notStrictEqual(pm.activeProject?.manifest.id, active.id);
      assert.strictEqual(pm.activeProject?.manifest.name, DEFAULT_PROJECT_NAME);
      assert.strictEqual(pm.activeProjectCollection?.projectCollectionId, DEFAULT_PROJECT_COLLECTION_ID);
      assert.strictEqual(activeIds.at(-1), pm.activeProject?.manifest.id);
    });
  });

  describe("app data pass-through", () => {
    it("saves and loads app data for the active project", async () => {
      await pm.create("Data Project");
      await pm.saveAppData("key1", "value1");
      assert.strictEqual(await pm.loadAppData("key1"), "value1");
    });

    it("returns undefined when no active project", async () => {
      assert.strictEqual(await pm.loadAppData("key1"), undefined);
    });

    it("throws on save when no active project", async () => {
      await assertRejectsWithCode(() => pm.saveAppData("key1", "value1"), AppHostErrorCode.NO_ACTIVE_PROJECT);
    });

    it("rejects and replaces the project when an app data write finds it deleted", async () => {
      const active = await pm.create("Data Project");
      const activeIds: Array<string | undefined> = [];
      pm.onActiveProjectChange((project) => activeIds.push(project?.manifest.id));

      await memStore.deleteProject(active.id);
      await assertRejectsWithCode(() => pm.saveAppData("key1", "value1"), AppHostErrorCode.PROJECT_NOT_FOUND);
      await changesSettled(pm);

      assert.notStrictEqual(pm.activeProject?.manifest.id, active.id);
      assert.strictEqual(pm.activeProject?.manifest.name, DEFAULT_PROJECT_NAME);
      assert.strictEqual(pm.activeProjectCollection?.projectCollectionId, DEFAULT_PROJECT_COLLECTION_ID);
      assert.strictEqual(activeIds.at(-1), pm.activeProject?.manifest.id);
    });

    it("writes to the project that was open at the call when another opens right after", async () => {
      const first = await pm.create("First");
      const second = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "Second");

      await Promise.all([pm.saveAppData("key1", "first's"), pm.open(second.id)]);

      assert.strictEqual(pm.activeProject?.manifest.id, second.id);
      assert.strictEqual(await memStore.loadAppData(first.id, "key1"), "first's");
      assert.strictEqual(await memStore.loadAppData(second.id, "key1"), undefined);
    });

    it("deletes app data", async () => {
      await pm.create("Deletable");
      await pm.saveAppData("k", "v");
      await pm.deleteAppData("k");
      assert.strictEqual(await pm.loadAppData("k"), undefined);
    });

    it("reads and deletes a value of a project that is not open, named by its id", async () => {
      const first = await pm.create("First");
      await pm.saveAppData("k", "first's");
      await pm.create("Second");
      await pm.saveAppData("k", "second's");

      assert.strictEqual(await pm.loadAppData("k", first.id), "first's");
      await pm.deleteAppData("k", first.id);
      assert.strictEqual(await pm.loadAppData("k", first.id), undefined);
      assert.strictEqual(await pm.loadAppData("k"), "second's");
    });
  });

  describe("listener unsubscribe", () => {
    it("stops receiving events after unsubscribe", async () => {
      const calls: number[] = [];
      const unsub = pm.onProjectListChange((projects) => calls.push(projects.length));
      await pm.create("A");
      unsub();
      await pm.create("B");
      assert.strictEqual(calls.length, 1);
    });
  });

  describe("init restores active project", () => {
    it("opens previously active project on init", async () => {
      await memStore.getOrCreateProjectCollection(DEFAULT_PROJECT_COLLECTION_ID);
      const manifest = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "Persisted");
      memStore.setProjectSession({
        projectCollectionId: DEFAULT_PROJECT_COLLECTION_ID,
        activeProjectId: manifest.id,
      });

      const restored = new ProjectManager(memStore);
      await restored.init();
      assert.strictEqual(restored.activeProject?.manifest.name, "Persisted");
      await restored.close();
      restored.dispose();
    });

    it("reopens the last opened project when the tab session is gone", async () => {
      await pm.init();
      await pm.create("First Created");
      const lastOpened = await pm.create("Last Opened");

      const relaunched = new ProjectManager(memStore.cloneForNewTab());
      await relaunched.init();

      assert.strictEqual(relaunched.activeProject?.manifest.id, lastOpened.id);
      await relaunched.close();
      relaunched.dispose();
    });

    it("keeps the last opened project of each project collection", async () => {
      await pm.init();
      await pm.create("First In Default");
      const lastInDefault = await pm.create("Last In Default");
      await pm.switchProjectCollection("other");
      await pm.create("First In Other");
      const lastInOther = await pm.create("Last In Other");

      const newTab = new ProjectManager(memStore.cloneForNewTab());
      await newTab.init();
      assert.strictEqual(newTab.activeProject?.manifest.id, lastInDefault.id);

      await newTab.switchProjectCollection("other");
      assert.strictEqual(newTab.activeProject?.manifest.id, lastInOther.id);
      await newTab.close();
      newTab.dispose();
    });

    it("prefers the tab session's project to the last opened one", async () => {
      await pm.init();
      const inTab = await pm.create("In Tab");
      const lastOpened = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "Last Opened");
      memStore.setLastOpenedProject(DEFAULT_PROJECT_COLLECTION_ID, lastOpened.id);

      const reloaded = new ProjectManager(memStore);
      await reloaded.init();

      assert.strictEqual(reloaded.activeProject?.manifest.id, inTab.id);
      await reloaded.close();
      reloaded.dispose();
    });

    for (const [title, sessionOf] of [
      ["is gone", async () => ({ activeProjectId: "deleted-id" })],
      ["names no project", async () => ({})],
      [
        "is open in another tab",
        async (lock: MemoryProjectLock) => {
          const held = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "Held");
          await lock.tryAcquire(held.id);
          return { activeProjectId: held.id };
        },
      ],
    ] as const) {
      it(`opens the last opened project when the tab session's project ${title}`, async () => {
        const lock = new MemoryProjectLock();
        await memStore.getOrCreateProjectCollection(DEFAULT_PROJECT_COLLECTION_ID);
        await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "First");
        const lastOpened = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "Last Opened");
        memStore.setLastOpenedProject(DEFAULT_PROJECT_COLLECTION_ID, lastOpened.id);
        memStore.setProjectSession({
          projectCollectionId: DEFAULT_PROJECT_COLLECTION_ID,
          ...(await sessionOf(lock)),
        });

        const restored = new ProjectManager(memStore, { lock });
        await restored.init();

        assert.strictEqual(restored.activeProject?.manifest.id, lastOpened.id);
        await restored.close();
        restored.dispose();
      });
    }

    it("passes over projects open in other tabs, then creates one", async () => {
      const lock = new MemoryProjectLock();
      await memStore.getOrCreateProjectCollection(DEFAULT_PROJECT_COLLECTION_ID);
      const first = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "First");
      const second = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "Second");
      memStore.setLastOpenedProject(DEFAULT_PROJECT_COLLECTION_ID, first.id);
      const tabs = [0, 1, 2].map(() => new ProjectManager(memStore.cloneForNewTab(), { lock }));

      const opened: string[] = [];
      for (const tab of tabs) {
        await tab.init("New");
        opened.push(tab.activeProject!.manifest.name);
      }

      assert.deepStrictEqual(opened, [first.name, second.name, "New"]);
      for (const tab of tabs) {
        await tab.close();
        tab.dispose();
      }
    });

    it("ignores a tab session that names another project collection", async () => {
      await pm.init();
      const inDefault = await pm.create("In Default");
      await pm.switchProjectCollection("other");
      assert.strictEqual(memStore.getProjectSession()?.projectCollectionId, "other");

      const reloaded = new ProjectManager(memStore);
      await reloaded.init();

      assert.strictEqual(reloaded.activeProjectCollection?.projectCollectionId, DEFAULT_PROJECT_COLLECTION_ID);
      assert.strictEqual(reloaded.activeProject?.manifest.id, inDefault.id);
      await reloaded.close();
      reloaded.dispose();
    });

    it("opens the project collection it is given, ignoring a tab session that names another", async () => {
      const inPersons = await projectIn("person", "In Person's");
      await pm.init();
      assert.strictEqual(memStore.getProjectSession()?.projectCollectionId, DEFAULT_PROJECT_COLLECTION_ID);

      const reloaded = new ProjectManager(memStore);
      await reloaded.init(undefined, undefined, "person");

      assert.strictEqual(reloaded.activeProjectCollection?.projectCollectionId, "person");
      assert.strictEqual(reloaded.activeProject?.manifest.id, inPersons.id);
      await reloaded.close();
      reloaded.dispose();
    });

    it("keeps the last opened project written by the most recent tab", async () => {
      await pm.init();
      const tabAProject = await pm.create("Tab A");
      const tabB = new ProjectManager(memStore.cloneForNewTab());
      await tabB.init();
      const tabBProject = await tabB.create("Tab B");
      await tabB.close();
      tabB.dispose();

      const relaunched = new ProjectManager(memStore.cloneForNewTab());
      await relaunched.init();

      assert.notStrictEqual(tabAProject.id, tabBProject.id);
      assert.strictEqual(relaunched.activeProject?.manifest.id, tabBProject.id);
      await relaunched.close();
      relaunched.dispose();
    });

    it("falls back when the last opened project is gone", async () => {
      await pm.init();
      const remaining = pm.activeProject!.manifest;
      memStore.setLastOpenedProject(DEFAULT_PROJECT_COLLECTION_ID, "deleted-id");

      const relaunched = new ProjectManager(memStore.cloneForNewTab());
      await relaunched.init();

      assert.strictEqual(relaunched.activeProject?.manifest.id, remaining.id);
      await relaunched.close();
      relaunched.dispose();
    });

    it("does not rewrite an unchanged tab session on re-init", async () => {
      const countingStore = new CountingProjectSessionStore();
      const manager = new ProjectManager(countingStore);
      await manager.init();
      const writeCount = countingStore.projectSessionWriteCount;

      await manager.init();

      assert.strictEqual(countingStore.projectSessionWriteCount, writeCount);
      await manager.close();
      manager.dispose();
    });

    it("falls back when the session project is stale", async () => {
      memStore.setProjectSession({
        projectCollectionId: DEFAULT_PROJECT_COLLECTION_ID,
        activeProjectId: "deleted-id",
      });
      const restored = new ProjectManager(memStore);
      await restored.init();
      assert.strictEqual(restored.activeProject?.manifest.name, DEFAULT_PROJECT_NAME);
      await restored.close();
      restored.dispose();
    });

    it("restores recently autosaved project files without a manual save boundary", async () => {
      const fastStore = new MemoryProjectStore();
      const first = new ProjectManager(fastStore, { autoSaveDelayMs: 0 });
      await first.create("Autosaved");
      first.activeProject?.filesystem.applyLocalChange({
        action: "write",
        path: "src/main.ts",
        content: "autosaved",
        newEtag: "etag-1",
      });
      await waitForTimers();

      const restored = new ProjectManager(fastStore);
      await restored.init();

      const entry = restored.activeProject?.filesystem.exportSnapshot().get("src/main.ts");
      assert.ok(entry && entry.kind === "file");
      assert.strictEqual(entry.content, "autosaved");
      await first.close();
      await restored.close();
      first.dispose();
      restored.dispose();
    });

    it("autosaves local-only edits through the change-granular store write path", async () => {
      const countingStore = new CountingFileWriteStore();
      const manager = new ProjectManager(countingStore, { autoSaveDelayMs: 0 });
      try {
        await manager.create("Change Granular");
        countingStore.saveProjectFilesCount = 0;
        countingStore.appliedChangeBatches.length = 0;
        manager.activeProject?.filesystem.applyLocalChange({
          action: "write",
          path: "src/a.ts",
          content: "a",
          newEtag: "etag-a",
        });
        manager.activeProject?.filesystem.applyLocalChange({
          action: "write",
          path: "src/b.ts",
          content: "b",
          newEtag: "etag-b",
        });
        await waitForTimers();

        assert.strictEqual(countingStore.saveProjectFilesCount, 0);
        assert.strictEqual(countingStore.appliedChangeBatches.length, 1);
        assert.deepStrictEqual(
          countingStore.appliedChangeBatches[0].map((change) => (change.action === "write" ? change.path : "")),
          ["src/a.ts", "src/b.ts"]
        );
        const saved = await countingStore.loadProjectFiles(manager.activeProject!.manifest.id);
        const entry = saved?.get("src/b.ts");
        assert.ok(entry && entry.kind === "file");
        assert.strictEqual(entry.content, "b");
      } finally {
        await manager.close();
        manager.dispose();
      }
    });

    it("autosaves with a whole-snapshot store write when a remote change arrived", async () => {
      const countingStore = new CountingFileWriteStore();
      const manager = new ProjectManager(countingStore, { autoSaveDelayMs: 0 });
      try {
        await manager.create("Remote Fallback");
        countingStore.saveProjectFilesCount = 0;
        countingStore.appliedChangeBatches.length = 0;
        manager.activeProject?.filesystem.applyLocalChange({
          action: "write",
          path: "src/local.ts",
          content: "local",
          newEtag: "etag-local",
        });
        manager.activeProject?.filesystem.applyRemoteChange({
          action: "write",
          path: "src/remote.ts",
          content: "remote",
          newEtag: "etag-remote",
        });
        await waitForTimers();

        assert.strictEqual(countingStore.saveProjectFilesCount, 1);
        assert.strictEqual(countingStore.appliedChangeBatches.length, 0);
        const saved = await countingStore.loadProjectFiles(manager.activeProject!.manifest.id);
        assert.ok(saved?.has("src/local.ts"));
        assert.ok(saved?.has("src/remote.ts"));
      } finally {
        await manager.close();
        manager.dispose();
      }
    });

    it("emits onProjectPersistenceError and logs non-tombstone autosave failures", async () => {
      const failingStore = new FailingSaveProjectStore();
      const manager = new ProjectManager(failingStore, { autoSaveDelayMs: 0 });
      const persistenceErrors: ProjectPersistenceError[] = [];
      const loggerErrors: unknown[][] = [];
      const originalLoggerError = logger.error.bind(logger);
      logger.error = (message: string, data?: unknown) => {
        loggerErrors.push([message, data]);
      };

      try {
        const manifest = await manager.create("Autosave Failure");
        failingStore.failProjectFileSaves = true;
        manager.activeProject?.filesystem.applyLocalChange({
          action: "write",
          path: "src/main.ts",
          content: "not persisted",
          newEtag: "etag-1",
        });
        manager.onProjectPersistenceError((error) => {
          persistenceErrors.push(error);
        });

        await waitForTimers();

        assert.strictEqual(persistenceErrors.length, 1);
        assert.strictEqual(persistenceErrors[0].operation, "autosave");
        assert.strictEqual(persistenceErrors[0].projectCollectionId, manifest.projectCollectionId);
        assert.strictEqual(persistenceErrors[0].projectId, manifest.id);
        assert.strictEqual((persistenceErrors[0].error as Error).message, "autosave failed");
        assert.strictEqual(loggerErrors.length, 1);
        assert.strictEqual(loggerErrors[0][0], "[app-host] project autosave failed");
      } finally {
        logger.error = originalLoggerError;
        failingStore.failProjectFileSaves = false;
        await manager.close();
        manager.dispose();
      }
    });

    it("uses stale-project recovery without logging tombstone autosave failures", async () => {
      const fastStore = new MemoryProjectStore();
      const manager = new ProjectManager(fastStore, { autoSaveDelayMs: 0 });
      const persistenceErrors: ProjectPersistenceError[] = [];
      const loggerErrors: unknown[][] = [];
      const originalLoggerError = logger.error.bind(logger);
      logger.error = (message: string, data?: unknown) => {
        loggerErrors.push([message, data]);
      };

      try {
        await manager.init();
        const active = manager.activeProject!;
        manager.onProjectPersistenceError((error) => {
          persistenceErrors.push(error);
        });
        await fastStore.deleteProject(active.manifest.id);
        manager.activeProject?.filesystem.applyLocalChange({
          action: "write",
          path: "src/main.ts",
          content: "stale",
          newEtag: "etag-1",
        });

        await waitForTimers();

        assert.strictEqual(persistenceErrors.length, 0);
        assert.strictEqual(loggerErrors.length, 0);
        assert.notStrictEqual(manager.activeProject?.manifest.id, active.manifest.id);
        assert.strictEqual(manager.activeProject?.manifest.name, DEFAULT_PROJECT_NAME);
      } finally {
        logger.error = originalLoggerError;
        await manager.close();
        manager.dispose();
      }
    });
  });

  describe("auto-save flush", () => {
    it("writes a change still inside the auto-save debounce", async () => {
      const countingStore = new CountingFileWriteStore();
      const manager = new ProjectManager(countingStore);
      try {
        await manager.create("Flush Pending");
        countingStore.appliedChangeBatches.length = 0;
        manager.activeProject?.filesystem.applyLocalChange({
          action: "write",
          path: "src/main.ts",
          content: "flushed",
          newEtag: "etag-1",
        });

        await manager.flushAutoSave();

        assert.strictEqual(countingStore.appliedChangeBatches.length, 1);
        const saved = await countingStore.loadProjectFiles(manager.activeProject!.manifest.id);
        const entry = saved?.get("src/main.ts");
        assert.ok(entry && entry.kind === "file");
        assert.strictEqual(entry.content, "flushed");
      } finally {
        await manager.close();
        manager.dispose();
      }
    });

    it("writes a change still inside the auto-save debounce when the manager is disposed", async () => {
      const countingStore = new CountingFileWriteStore();
      const manager = new ProjectManager(countingStore);
      const manifest = await manager.create("Flush On Dispose");
      countingStore.appliedChangeBatches.length = 0;
      manager.activeProject?.filesystem.applyLocalChange({
        action: "write",
        path: "src/main.ts",
        content: "disposed",
        newEtag: "etag-1",
      });

      manager.dispose();
      await waitForTimers();

      assert.strictEqual(countingStore.appliedChangeBatches.length, 1);
      const saved = await countingStore.loadProjectFiles(manifest.id);
      const entry = saved?.get("src/main.ts");
      assert.ok(entry && entry.kind === "file");
      assert.strictEqual(entry.content, "disposed");
    });

    it("writes nothing when no change is pending", async () => {
      const countingStore = new CountingFileWriteStore();
      const manager = new ProjectManager(countingStore);
      try {
        await manager.create("Nothing Pending");
        countingStore.saveProjectFilesCount = 0;
        countingStore.appliedChangeBatches.length = 0;

        await manager.flushAutoSave();

        assert.strictEqual(countingStore.saveProjectFilesCount, 0);
        assert.strictEqual(countingStore.appliedChangeBatches.length, 0);
      } finally {
        await manager.close();
        manager.dispose();
      }
    });

    it("reports a failed flush write through the persistence error listener", async () => {
      const failingStore = new FailingSaveProjectStore();
      const manager = new ProjectManager(failingStore);
      const persistenceErrors: ProjectPersistenceError[] = [];
      const loggerErrors: unknown[][] = [];
      const originalLoggerError = logger.error.bind(logger);
      logger.error = (message: string, data?: unknown) => {
        loggerErrors.push([message, data]);
      };

      try {
        const manifest = await manager.create("Flush Failure");
        manager.onProjectPersistenceError((error) => {
          persistenceErrors.push(error);
        });
        failingStore.failProjectFileSaves = true;
        manager.activeProject?.filesystem.applyLocalChange({
          action: "write",
          path: "src/main.ts",
          content: "not persisted",
          newEtag: "etag-1",
        });

        await manager.flushAutoSave();
        await waitForTimers();

        assert.strictEqual(persistenceErrors.length, 1);
        assert.strictEqual(persistenceErrors[0].operation, "autosave");
        assert.strictEqual(persistenceErrors[0].projectId, manifest.id);
        assert.strictEqual(loggerErrors.length, 1);
        assert.strictEqual(loggerErrors[0][0], "[app-host] project autosave failed");
      } finally {
        logger.error = originalLoggerError;
        failingStore.failProjectFileSaves = false;
        await manager.close();
        manager.dispose();
      }
    });

    it("recovers a stale active project when the flush write fails", async () => {
      const fastStore = new MemoryProjectStore();
      const manager = new ProjectManager(fastStore);
      try {
        await manager.init();
        const active = manager.activeProject!;
        await fastStore.deleteProject(active.manifest.id);
        manager.activeProject?.filesystem.applyLocalChange({
          action: "write",
          path: "src/main.ts",
          content: "stale",
          newEtag: "etag-1",
        });

        await manager.flushAutoSave();
        await waitForTimers();

        assert.notStrictEqual(manager.activeProject?.manifest.id, active.manifest.id);
        assert.strictEqual(manager.activeProject?.manifest.name, DEFAULT_PROJECT_NAME);
      } finally {
        await manager.close();
        manager.dispose();
      }
    });
  });

  describe("watched project lists", () => {
    it("refreshes in other tabs when a project is created or renamed", async () => {
      await pm.init("First");
      const tabB = new ProjectManager(memStore.cloneForNewTab());
      const calls: string[][] = [];
      await tabB.watchProjectListForCollection(DEFAULT_PROJECT_COLLECTION_ID, (projects) => {
        calls.push(projects.map((project) => project.name));
      });

      await pm.create("Second");
      await waitForTimers();
      await pm.updateActive({ name: "Renamed" });
      await waitForTimers();

      assert.deepStrictEqual(calls, [
        ["First", "Second"],
        ["First", "Renamed"],
      ]);
      tabB.dispose();
    });

    it("rejects a missing project collection", async () => {
      await assertRejectsWithCode(
        () => pm.watchProjectListForCollection("missing", () => {}),
        AppHostErrorCode.PROJECT_COLLECTION_NOT_FOUND
      );
    });

    it("sends one refreshed list for each project created, renamed, and deleted", async () => {
      await pm.init("Active");
      const calls: string[][] = [];
      const subscription = await pm.watchProjectListForCollection(DEFAULT_PROJECT_COLLECTION_ID, (projects) => {
        calls.push(projects.map((project) => project.name));
      });
      const active = pm.activeProject!.manifest;

      await pm.create("Second");
      await pm.updateActive({ name: "Renamed" });
      await pm.delete(active.id);
      subscription.unsubscribe();
      await pm.create("After Unsubscribe");
      await waitForTimers();

      assert.deepStrictEqual(
        subscription.initial.map((project) => project.name),
        ["Active"]
      );
      assert.deepStrictEqual(calls, [["Active", "Second"], ["Active", "Renamed"], ["Renamed"]]);
    });

    it("watches project lists for non-active collections and refreshes after tombstone broadcasts", async () => {
      await pm.init();
      const otherCollection = await memStore.getOrCreateProjectCollection("other");
      const otherProject = await memStore.createProject(otherCollection.projectCollectionId, "Other Project");
      const calls: string[][] = [];

      const subscription = await pm.watchProjectListForCollection(otherCollection.projectCollectionId, (projects) => {
        calls.push(projects.map((project) => project.id));
      });
      await memStore.deleteProject(otherProject.id);
      const broadcast = createProjectCollectionBroadcast("test-app");
      broadcast.post({
        type: "project-tombstoned",
        projectCollectionId: otherCollection.projectCollectionId,
        projectId: otherProject.id,
      });
      await waitForTimers();

      assert.deepStrictEqual(
        subscription.initial.map((project) => project.id),
        [otherProject.id]
      );
      assert.deepStrictEqual(calls, [[]]);
      assert.strictEqual(pm.activeProjectCollection?.projectCollectionId, DEFAULT_PROJECT_COLLECTION_ID);
      subscription.unsubscribe();
      broadcast.close();
    });
  });

  describe("changes of project run one after another", () => {
    /** Two tabs over one store and one lock, the second with `handler` following its open project. */
    async function openTwoTabs(loadOf: (tab: ProjectManager) => Partial<ProjectTransitionHandler> = () => ({})) {
      const lock = new MemoryProjectLock();
      await pm.close();
      pm.dispose();
      pm = new ProjectManager(memStore, { lock });
      await pm.init("In Tab A");
      const tabB = new ProjectManager(memStore.cloneForNewTab(), { lock });
      const { events, handler } = recordTransitions(tabB, loadOf(tabB));
      await tabB.init("Open In Tab B", handler);
      const opened = tabB.activeProject!.manifest;
      return { lock, tabB, events, opened };
    }

    it("replaces a project deleted while idle, without saving it", async () => {
      const { lock, tabB, events, opened } = await openTwoTabs();
      tabB.activeProject!.filesystem.applyLocalChange({
        action: "write",
        path: "src/main.ts",
        content: "not saved yet",
        newEtag: "etag-1",
      });

      await pm.delete(opened.id);
      await waitForTimers();
      await changesSettled(tabB);

      const replacement = tabB.activeProject!.manifest;
      assert.notStrictEqual(replacement.id, opened.id);
      assert.ok(await memStore.getProject(replacement.id));
      await tabB.flushAutoSave();
      assert.strictEqual((await memStore.loadProjectFiles(replacement.id))?.has("src/main.ts") ?? false, false);
      assert.deepStrictEqual(events.slice(1), [
        `save:${opened.id}`,
        `unload:${opened.id}`,
        `load:${replacement.id}:deleted`,
      ]);
      assert.deepStrictEqual(lock.heldIds(), [pm.activeProject!.manifest.id, replacement.id].sort());
      await tabB.close();
      tabB.dispose();
    });

    it("replaces the target of an open that is deleted while it loads", async () => {
      const loading = new Gate();
      const { lock, tabB, events } = await openTwoTabs(() => ({
        load: async (reason) => (reason === "requested" ? loading.pass() : undefined),
      }));
      const target = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "Target");

      const opening = tabB.open(target.id);
      await loading.reached;
      await pm.delete(target.id);
      await waitForTimers();
      assert.strictEqual(tabB.activeProject?.manifest.id, target.id);
      loading.open();
      await opening;
      await changesSettled(tabB);

      const replacement = tabB.activeProject!.manifest;
      assert.ok(await memStore.getProject(replacement.id));
      assert.deepStrictEqual(events.slice(-2), [`unload:${target.id}`, `load:${replacement.id}:deleted`]);
      assert.deepStrictEqual(lock.heldIds(), [pm.activeProject!.manifest.id, replacement.id].sort());
      await tabB.close();
      tabB.dispose();
    });

    it("replaces the replacement when that is deleted while it loads", async () => {
      const loading = new Gate();
      const { lock, tabB, events, opened } = await openTwoTabs((tab) => ({
        load: async () => (tab.activeProject?.manifest.name === "Next" ? loading.pass() : undefined),
      }));
      const next = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "Next");

      await pm.delete(opened.id);
      await loading.reached;
      await pm.delete(next.id);
      await waitForTimers();
      loading.open();
      await changesSettled(tabB);

      const replacement = tabB.activeProject!.manifest;
      assert.ok(await memStore.getProject(replacement.id));
      assert.deepStrictEqual(events.filter((event) => !event.startsWith("save:")).slice(1), [
        `unload:${opened.id}`,
        `load:${next.id}:deleted`,
        `unload:${next.id}`,
        `load:${replacement.id}:deleted`,
      ]);
      assert.deepStrictEqual(lock.heldIds(), [pm.activeProject!.manifest.id, replacement.id].sort());
      await tabB.close();
      tabB.dispose();
    });

    it("refuses to delete the project that an open under way is opening", async () => {
      const target = await memStore.getOrCreateProjectCollection(DEFAULT_PROJECT_COLLECTION_ID);
      const project = await memStore.createProject(target.projectCollectionId, "Target");
      await pm.init();

      const opening = pm.open(project.id);
      await assertRejectsWithCode(() => pm.delete(project.id), AppHostErrorCode.ACTIVE_PROJECT_DELETE_BLOCKED);

      assert.strictEqual((await opening).manifest.id, project.id);
    });

    it("holds the project open for work that awaits, and does not run it for another project", async () => {
      await pm.init("First");
      const first = pm.activeProject!.manifest;
      const second = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "Second");
      const working = new Gate();

      const work = pm.whileOpen(first.id, async () => {
        await working.pass();
        return pm.activeProject?.manifest.id;
      });
      await working.reached;
      const opening = pm.open(second.id);
      const late = pm.whileOpen(first.id, async () => "ran");
      working.open();

      assert.strictEqual(await work, first.id);
      await opening;
      assert.strictEqual(await late, undefined);
    });
  });

  describe("taking the open project to another project collection, leaving a copy", () => {
    /** What is stored of a project: its manifest without what tells a copy apart, its file paths and a value. */
    async function stored(id: string) {
      const { id: _id, projectCollectionId, ...rest } = (await memStore.getProject(id))!;
      const files = [...((await memStore.loadProjectFiles(id))?.keys() ?? [])];
      return { projectCollectionId, rest, files, brains: await memStore.loadAppData(id, "brains") };
    }

    it("keeps the project open with its id, lock and file system, and is no change of project", async () => {
      const lock = new MemoryProjectLock();
      const manager = new ProjectManager(memStore, { lock });
      const { events, handler } = recordTransitions(manager);
      await manager.init("Shared", handler);
      const { filesystem, manifest } = manager.activeProject!;
      await manager.saveAppData("brains", "{}");
      filesystem.applyLocalChange({ action: "write", path: "main.ts", content: "not saved yet", newEtag: "1" });

      assert.strictEqual(await manager.moveLeavingCopy("person"), true);

      assert.strictEqual(manager.activeProject!.filesystem, filesystem);
      assert.strictEqual(manager.activeProject!.manifest.id, manifest.id);
      assert.strictEqual(manager.activeProjectCollection?.projectCollectionId, "person");
      assert.deepStrictEqual(memStore.getProjectSession(), {
        projectCollectionId: "person",
        activeProjectId: manifest.id,
      });
      assert.deepStrictEqual(lock.heldIds(), [manifest.id]);
      assert.deepStrictEqual(events, [`load:${manifest.id}:started`, `save:${manifest.id}`]);

      const [copy, ...others] = await memStore.listProjects(DEFAULT_PROJECT_COLLECTION_ID);
      assert.deepStrictEqual(others, []);
      assert.notStrictEqual(copy.id, manifest.id);
      const moved = await stored(manifest.id);
      assert.deepStrictEqual([moved.projectCollectionId, moved.files, moved.brains], ["person", ["main.ts"], "{}"]);
      assert.deepStrictEqual(await stored(copy.id), {
        ...moved,
        projectCollectionId: DEFAULT_PROJECT_COLLECTION_ID,
      });
      await manager.close();
      manager.dispose();
    });

    it("refreshes the watched lists of both project collections, in this tab and in another", async () => {
      await pm.init();
      const { id } = pm.activeProject!.manifest;
      await memStore.getOrCreateProjectCollection("person");
      const tabB = new ProjectManager(memStore.cloneForNewTab());
      const lists: Record<string, string[]> = {};
      for (const [tab, manager] of [["a", pm] as const, ["b", tabB] as const]) {
        for (const collectionId of [DEFAULT_PROJECT_COLLECTION_ID, "person"]) {
          await manager.watchProjectListForCollection(collectionId, (projects) => {
            lists[`${tab}:${collectionId}`] = projects.map((project) => project.id);
          });
        }
      }

      await pm.moveLeavingCopy("person");
      await waitForTimers();

      const [copy] = await memStore.listProjects(DEFAULT_PROJECT_COLLECTION_ID);
      assert.deepStrictEqual(lists, {
        "a:default": [copy.id],
        "a:person": [id],
        "b:default": [copy.id],
        "b:person": [id],
      });
      tabB.dispose();
    });

    it("leaves everything as it was when the project cannot be saved", async () => {
      await pm.init();
      const active = pm.activeProject!;
      const { handler } = recordTransitions(pm, { save: () => Promise.reject(new Error("quota")) });
      await pm.init(undefined, handler);

      await assert.rejects(pm.moveLeavingCopy("person"), /quota/);

      assert.strictEqual(pm.activeProject, active);
      assert.strictEqual(pm.activeProjectCollection?.projectCollectionId, DEFAULT_PROJECT_COLLECTION_ID);
      assert.deepStrictEqual(await memStore.listProjects(DEFAULT_PROJECT_COLLECTION_ID), [active.manifest]);
      assert.strictEqual(await memStore.getProjectCollection("person"), undefined);
      await pm.init(undefined, recordTransitions(pm).handler);
    });

    it("opens a project of the target when the open one was deleted", async () => {
      const theirs = await projectIn("person", "Theirs");
      await pm.init();
      await memStore.deleteProject(pm.activeProject!.manifest.id);

      assert.strictEqual(await pm.moveLeavingCopy("person"), false);

      assert.strictEqual(pm.activeProject?.manifest.id, theirs.id);
    });

    it("is not undone by an update that read the project before it moved", async () => {
      await pm.init();
      const { id } = pm.activeProject!.manifest;
      const reading = new Gate();
      const getProject = memStore.getProject.bind(memStore);
      let isHeld = false;
      memStore.getProject = async (projectId) => {
        const read = await getProject(projectId);
        if (!isHeld) {
          isHeld = true;
          await reading.pass();
        }
        return read;
      };
      memStore.updateProject = async () => {};

      const updating = pm.updateActive({ description: "Described" });
      await reading.reached;
      await pm.moveLeavingCopy("person");
      reading.open();
      await updating;

      assert.strictEqual(pm.activeProject!.manifest.id, id);
      assert.strictEqual(pm.activeProject!.manifest.projectCollectionId, "person");
    });
  });

  describe("an app that allows no project open", () => {
    let lock: MemoryProjectLock;
    let events: string[];

    /** Replace `pm` with such an app's manager, as a page load in the same tab does, and initialize it. */
    async function start(collectionId?: string, overrides: Partial<ProjectTransitionHandler> = {}): Promise<void> {
      pm.dispose();
      pm = new ProjectManager(memStore, { lock, allowsNoProject: true });
      const recorded = recordTransitions(pm, overrides);
      events = recorded.events;
      await pm.init(undefined, recorded.handler, collectionId);
    }

    /** Assert that no project is open, and that a reload would open none. */
    function assertNoneOpen(collectionId = DEFAULT_PROJECT_COLLECTION_ID): void {
      assert.strictEqual(pm.activeProject, undefined);
      assert.strictEqual(pm.activeProjectCollection?.projectCollectionId, collectionId);
      assert.deepStrictEqual(memStore.getProjectSession(), { projectCollectionId: collectionId });
      assert.deepStrictEqual(lock.heldIds(), []);
    }

    beforeEach(() => {
      lock = new MemoryProjectLock();
    });

    it("starts with none open and creates none, with projects to open or without", async () => {
      await start();
      assertNoneOpen();
      assert.deepStrictEqual(await pm.listProjects(), []);

      const existing = await projectIn(DEFAULT_PROJECT_COLLECTION_ID, "Existing");
      memStore.setLastOpenedProject(DEFAULT_PROJECT_COLLECTION_ID, existing.id);
      await start();
      assertNoneOpen();
      assert.deepStrictEqual(events, []);
    });

    it("restores the project of the tab's session", async () => {
      const { id } = await projectIn("person", "Theirs");
      memStore.setProjectSession({ projectCollectionId: "person", activeProjectId: id });

      await start("person");

      assert.strictEqual(pm.activeProject?.manifest.id, id);
      assert.deepStrictEqual(events, [`load:${id}:started`]);
      assert.strictEqual(memStore.getLastOpenedProject("person"), undefined);
    });

    for (const [title, prepare] of [
      ["is gone", async (id: string) => memStore.deleteProject(id)],
      ["is open in another tab", async (id: string) => void (await lock.tryAcquire(id))],
      [
        "belongs to another collection than the session says",
        async (id: string) => void (await memStore.moveProjectLeavingCopy(id, "person")),
      ],
    ] as const) {
      it(`starts with none open when the session's project ${title}`, async () => {
        const { id } = await projectIn(DEFAULT_PROJECT_COLLECTION_ID, "In Session");
        memStore.setProjectSession({ projectCollectionId: DEFAULT_PROJECT_COLLECTION_ID, activeProjectId: id });
        await prepare(id);

        await start();

        assert.strictEqual(pm.activeProject, undefined);
        assert.deepStrictEqual(memStore.getProjectSession(), { projectCollectionId: DEFAULT_PROJECT_COLLECTION_ID });
        assert.deepStrictEqual(events, []);
      });
    }

    it("starts with none open when the session names another project collection", async () => {
      const { id } = await projectIn("person", "Theirs");
      memStore.setProjectSession({ projectCollectionId: "person", activeProjectId: id });
      await start();
      assertNoneOpen();
    });

    it("lets go of a project that does not load, at the start and later", async () => {
      const { id } = await projectIn(DEFAULT_PROJECT_COLLECTION_ID, "Unreadable");
      memStore.setProjectSession({ projectCollectionId: DEFAULT_PROJECT_COLLECTION_ID, activeProjectId: id });
      const originalLoggerError = logger.error.bind(logger);
      logger.error = () => {};
      try {
        await start(undefined, { load: () => Promise.reject(new Error("unreadable")) });
      } finally {
        logger.error = originalLoggerError;
      }
      assertNoneOpen();

      await assert.rejects(pm.open(id), /unreadable/);
      assertNoneOpen();
    });

    it("saves and closes the open project to none", async () => {
      await start();
      const { id } = await pm.create("Opened");
      pm.activeProject!.filesystem.applyLocalChange({ action: "write", path: "a.ts", content: "a", newEtag: "1" });

      await pm.close();

      assertNoneOpen();
      assert.deepStrictEqual(events.slice(1), [`save:${id}`, `unload:${id}`]);
      assert.ok((await memStore.loadProjectFiles(id))?.has("a.ts"));
    });

    it("has none open after a switch of project collection, whatever the other holds", async () => {
      await projectIn("person", "Theirs");
      await start();
      const { id } = await pm.create("Opened");
      const lists: string[][] = [];
      pm.onProjectListChange((projects) => lists.push(projects.map((project) => project.name)));

      assert.strictEqual(await pm.switchProjectCollection("person"), undefined);
      assertNoneOpen("person");
      assert.deepStrictEqual(events.slice(1), [`save:${id}`, `unload:${id}`]);

      await pm.switchProjectCollection("empty");
      assertNoneOpen("empty");
      assert.deepStrictEqual(lists, [["Theirs"], []]);
    });

    it("has none open once the open project was deleted in another tab, and says why it closed", async () => {
      const reasons: string[] = [];
      await start(undefined, { unload: (reason) => reasons.push(reason) });
      const { id } = await pm.create("Opened");
      const tabB = new ProjectManager(memStore.cloneForNewTab(), { allowsNoProject: true });
      await tabB.init();

      await tabB.delete(id);
      await waitForTimers();
      await changesSettled(pm);

      assertNoneOpen();
      assert.deepStrictEqual(reasons, ["deleted"]);
      assert.deepStrictEqual(await pm.listProjects(), []);
      tabB.dispose();
    });
  });

  /** A project of the project collection `projectCollectionId`, open in no tab. */
  async function projectIn(projectCollectionId: string, name: string) {
    await memStore.getOrCreateProjectCollection(projectCollectionId);
    return memStore.createProject(projectCollectionId, name);
  }

  describe("project collection management", () => {
    it("switches project collections, flushes the current project, and opens an existing target project", async () => {
      const source = await pm.create("Source");
      pm.activeProject?.filesystem.applyLocalChange({
        action: "write",
        path: "src/main.ts",
        content: "saved",
        newEtag: "etag-1",
      });
      const targetCollection = await memStore.getOrCreateProjectCollection("target");
      const targetProject = await memStore.createProject(targetCollection.projectCollectionId, "Target Project");
      const { events, handler } = recordTransitions(pm);
      await pm.init(undefined, handler);

      const result = await pm.switchProjectCollection(targetCollection.projectCollectionId);

      assert.deepStrictEqual(events.slice(1), [
        `save:${source.id}`,
        `unload:${source.id}`,
        `load:${targetProject.id}:requested`,
      ]);
      assert.strictEqual(result, pm.activeProject);
      assert.strictEqual(pm.activeProjectCollection?.projectCollectionId, targetCollection.projectCollectionId);
      assert.strictEqual(pm.activeProject?.manifest.id, targetProject.id);
      const savedEntry = (await memStore.loadProjectFiles(source.id))?.get("src/main.ts");
      assert.ok(savedEntry && savedEntry.kind === "file");
      assert.strictEqual(savedEntry.content, "saved");
    });

    it("keeps active project collection state independent across tab sessions", async () => {
      const tabAStore = memStore;
      const tabBStore = memStore.cloneForNewTab();
      const tabB = new ProjectManager(tabBStore);
      await pm.init();
      await tabB.init();
      const collectionA = await memStore.getOrCreateProjectCollection("tab-a");
      const collectionB = await memStore.getOrCreateProjectCollection("tab-b");

      await pm.switchProjectCollection(collectionA.projectCollectionId);
      await tabB.switchProjectCollection(collectionB.projectCollectionId);

      assert.strictEqual(pm.activeProjectCollection?.projectCollectionId, collectionA.projectCollectionId);
      assert.strictEqual(tabB.activeProjectCollection?.projectCollectionId, collectionB.projectCollectionId);
      assert.strictEqual(tabAStore.getProjectSession()?.projectCollectionId, collectionA.projectCollectionId);
      assert.strictEqual(tabBStore.getProjectSession()?.projectCollectionId, collectionB.projectCollectionId);
      await tabB.close();
      tabB.dispose();
    });

    it("preserves same-project locking across project managers", async () => {
      const lock = new MemoryProjectLock();
      await pm.close();
      pm.dispose();
      pm = new ProjectManager(memStore, { lock });
      const tabB = new ProjectManager(memStore.cloneForNewTab(), { lock });
      const active = await pm.create("Locked");

      await assertRejectsWithCode(() => tabB.open(active.id), AppHostErrorCode.PROJECT_ALREADY_OPEN_IN_ANOTHER_TAB);

      await tabB.close();
      tabB.dispose();
    });

    it("creates the project collection and a project in it when switching to one that does not exist", async () => {
      await pm.init();

      await pm.switchProjectCollection("empty");

      assert.strictEqual((await memStore.getProjectCollection("empty"))?.projectCollectionId, "empty");
      assert.strictEqual(pm.activeProject?.manifest.projectCollectionId, "empty");
      assert.strictEqual(pm.activeProject?.manifest.name, DEFAULT_PROJECT_NAME);
    });

    it("keeps the open project when switching to the active project collection", async () => {
      const active = await pm.create("Active");

      await pm.switchProjectCollection(DEFAULT_PROJECT_COLLECTION_ID);

      assert.strictEqual(pm.activeProject?.manifest.id, active.id);
    });

    it("keeps the open project and frees the target when closing the open project fails", async () => {
      await pm.close();
      pm.dispose();
      const lock = new MemoryProjectLock();
      const failingStore = new FailingSaveProjectStore();
      memStore = failingStore;
      pm = new ProjectManager(failingStore, { lock });
      const active = await pm.create("Source");
      const target = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "Target");

      failingStore.failProjectFileSaves = true;
      try {
        await assert.rejects(() => pm.open(target.id), /autosave failed/);
      } finally {
        failingStore.failProjectFileSaves = false;
      }

      assert.strictEqual(pm.activeProject?.manifest.id, active.id);
      const tabB = new ProjectManager(failingStore.cloneForNewTab(), { lock });
      await assertRejectsWithCode(() => tabB.open(active.id), AppHostErrorCode.PROJECT_ALREADY_OPEN_IN_ANOTHER_TAB);
      await tabB.open(target.id);
      await tabB.close();
      tabB.dispose();
    });

    it("does not fail a create when closing the previous project releases with an error", async () => {
      const lock = new FirstReleaseThrowsProjectLock();
      await pm.close();
      pm.dispose();
      pm = new ProjectManager(memStore, { lock });
      const originalLoggerError = logger.error.bind(logger);
      logger.error = () => {};
      try {
        await pm.create("Source");
        const created = await pm.create("Created");
        assert.strictEqual(pm.activeProject?.manifest.id, created.id);
      } finally {
        logger.error = originalLoggerError;
      }
    });

    it("broadcasts project tombstones and replaces active state in another manager", async () => {
      const tabB = new ProjectManager(memStore.cloneForNewTab());
      const first = await pm.create("First");
      const second = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "Second");
      await tabB.init();
      await tabB.open(second.id);
      const activeIds: Array<string | undefined> = [];
      tabB.onActiveProjectChange((project) => activeIds.push(project?.manifest.id));

      await pm.delete(second.id);
      await waitForTimers();

      assert.notStrictEqual(tabB.activeProject?.manifest.id, second.id);
      assert.strictEqual(tabB.activeProject?.manifest.id, first.id);
      assert.strictEqual(activeIds.at(-1), first.id);
      await tabB.close();
      tabB.dispose();
    });

    it("broadcasts project tombstones and creates a replacement when no project remains", async () => {
      const tabB = new ProjectManager(memStore.cloneForNewTab());
      await memStore.getOrCreateProjectCollection(DEFAULT_PROJECT_COLLECTION_ID);
      const deleted = await memStore.createProject(DEFAULT_PROJECT_COLLECTION_ID, "Only Project");
      await pm.init();
      await pm.close();
      await tabB.init();
      await tabB.open(deleted.id);
      const activeIds: Array<string | undefined> = [];
      tabB.onActiveProjectChange((project) => activeIds.push(project?.manifest.id));

      await pm.delete(deleted.id);
      await waitForTimers();

      assert.notStrictEqual(tabB.activeProject?.manifest.id, deleted.id);
      assert.strictEqual(tabB.activeProject?.manifest.name, DEFAULT_PROJECT_NAME);
      const projects = await tabB.listProjects();
      assert.deepStrictEqual(
        projects.map((project) => project.id),
        [tabB.activeProject?.manifest.id]
      );
      assert.strictEqual(activeIds.at(-1), tabB.activeProject?.manifest.id);
      await tabB.close();
      tabB.dispose();
    });

    it("ignores tombstone broadcasts from a different key prefix", async () => {
      const otherStore = new MemoryProjectStore("other-app");
      const other = new ProjectManager(otherStore);
      await other.init();
      const active = other.activeProject!;
      const activeIds: Array<string | undefined> = [];
      other.onActiveProjectChange((project) => activeIds.push(project?.manifest.id));

      const broadcast = createProjectCollectionBroadcast("test-app");
      broadcast.post({
        type: "project-tombstoned",
        projectCollectionId: DEFAULT_PROJECT_COLLECTION_ID,
        projectId: active.manifest.id,
      });
      await waitForTimers();

      assert.strictEqual(other.activeProject?.manifest.id, active.manifest.id);
      assert.strictEqual(activeIds.length, 0);
      broadcast.close();
      await other.close();
      other.dispose();
    });
  });
});

/** Records what a manager asks of its transition handler, then runs `overrides`. */
function recordTransitions(manager: ProjectManager, overrides: Partial<ProjectTransitionHandler> = {}) {
  const events: string[] = [];
  const id = () => manager.activeProject?.manifest.id;
  const handler: ProjectTransitionHandler = {
    async save() {
      events.push(`save:${id()}`);
      await overrides.save?.();
    },
    unload(reason) {
      events.push(`unload:${id()}`);
      overrides.unload?.(reason);
    },
    async load(reason) {
      events.push(`load:${id()}:${reason}`);
      await overrides.load?.(reason);
    },
  };
  return { events, handler };
}

/** Resolves once every change of project asked for so far has settled. */
async function changesSettled(manager: ProjectManager): Promise<void> {
  await manager.whileOpen("", async () => {});
}

/** A point one caller waits at until the test opens it. */
class Gate {
  /** Resolves when a caller has arrived. */
  readonly reached: Promise<void>;
  private arrive!: () => void;
  private readonly opened: Promise<void>;
  /** Let the caller through. */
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

type TestBroadcastListener = (event: MessageEvent<unknown>) => void;

class TestBroadcastChannel {
  private static readonly channels = new Map<string, Set<TestBroadcastChannel>>();
  private readonly listeners = new Set<TestBroadcastListener>();
  private closed = false;

  constructor(readonly name: string) {
    let channels = TestBroadcastChannel.channels.get(name);
    if (!channels) {
      channels = new Set();
      TestBroadcastChannel.channels.set(name, channels);
    }
    channels.add(this);
  }

  postMessage(message: unknown): void {
    const channels = TestBroadcastChannel.channels.get(this.name);
    if (!channels) {
      return;
    }
    for (const channel of channels) {
      if (channel !== this && !channel.closed) {
        setTimeout(() => {
          channel.dispatch(message);
        }, 0);
      }
    }
  }

  addEventListener(type: string, listener: TestBroadcastListener): void {
    if (type === "message") {
      this.listeners.add(listener);
    }
  }

  removeEventListener(type: string, listener: TestBroadcastListener): void {
    if (type === "message") {
      this.listeners.delete(listener);
    }
  }

  close(): void {
    this.closed = true;
    this.listeners.clear();
    TestBroadcastChannel.channels.get(this.name)?.delete(this);
  }

  unref(): void {}

  private dispatch(message: unknown): void {
    const event = { data: message } as MessageEvent<unknown>;
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}

class MemoryProjectLock {
  private readonly held = new Set<string>();

  heldIds(): string[] {
    return [...this.held].sort();
  }

  async tryAcquire(projectId: string): Promise<{ release(): void } | undefined> {
    if (this.held.has(projectId)) {
      return undefined;
    }
    this.held.add(projectId);
    return {
      release: () => {
        this.held.delete(projectId);
      },
    };
  }
}

class FirstReleaseThrowsProjectLock {
  private releaseCount = 0;

  async tryAcquire(_projectId: string): Promise<{ release(): void }> {
    return {
      release: () => {
        this.releaseCount += 1;
        if (this.releaseCount === 1) {
          throw new Error("release failed");
        }
      },
    };
  }
}

class FailingSaveProjectStore extends MemoryProjectStore {
  failProjectFileSaves = false;

  override async saveProjectFiles(id: string, snapshot: ProjectFileSnapshot): Promise<void> {
    if (this.failProjectFileSaves) {
      throw new Error("autosave failed");
    }
    await super.saveProjectFiles(id, snapshot);
  }
}

class CountingFileWriteStore extends MemoryProjectStore {
  saveProjectFilesCount = 0;
  appliedChangeBatches: ProjectFileChange[][] = [];
  private inChangeApply = false;

  override async saveProjectFiles(id: string, snapshot: ProjectFileSnapshot): Promise<void> {
    if (!this.inChangeApply) {
      this.saveProjectFilesCount += 1;
    }
    await super.saveProjectFiles(id, snapshot);
  }

  override async applyProjectFileChanges(id: string, changes: readonly ProjectFileChange[]): Promise<void> {
    this.appliedChangeBatches.push([...changes]);
    this.inChangeApply = true;
    try {
      await super.applyProjectFileChanges(id, changes);
    } finally {
      this.inChangeApply = false;
    }
  }
}

class CountingProjectSessionStore extends MemoryProjectStore {
  projectSessionWriteCount = 0;

  override setProjectSession(session: ProjectCollectionTabSession | undefined): void {
    this.projectSessionWriteCount += 1;
    super.setProjectSession(session);
  }
}

function installTestBroadcastChannel(): void {
  Object.defineProperty(globalThis, "BroadcastChannel", {
    configurable: true,
    writable: true,
    value: TestBroadcastChannel,
  });
}

function restoreBroadcastChannel(original: typeof BroadcastChannel | undefined): void {
  Object.defineProperty(globalThis, "BroadcastChannel", {
    configurable: true,
    writable: true,
    value: original,
  });
}

async function waitForTimers(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

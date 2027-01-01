import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  AppHostErrorCode,
  createIdbProjectStore,
  DEFAULT_PROJECT_COLLECTION_ID,
  type ProjectCollection,
  type ProjectManifest,
  type ProjectStore,
} from "@wendoo/app-host";
import type { DBSchema, IDBPDatabase } from "idb";
import type { ProjectFileSystemEntry } from "./project-file-snapshot.js";
import { assertRejectsWithCode } from "./test-support/error-assertions.js";

let testId = 0;
const originalSessionStorage: Storage | undefined = globalThis.sessionStorage;
const originalLocalStorage: Storage | undefined = globalThis.localStorage;

afterEach(() => {
  restoreStorage("sessionStorage", originalSessionStorage);
  restoreStorage("localStorage", originalLocalStorage);
});

function nextKeyPrefix(): string {
  testId += 1;
  return `idb-project-store-test-${testId}`;
}

type TestStoreInternals = ProjectStore & {
  db: IDBPDatabase<ProjectDbSchema>;
};

interface ProjectDbSchema extends DBSchema {
  projectCollections: {
    key: string;
    value: ProjectCollection;
  };
  projects: {
    key: string;
    value: ProjectManifest;
  };
  files: {
    key: string;
    value: Array<[string, ProjectFileSystemEntry]>;
  };
  appData: {
    key: string;
    value: string;
  };
}

describe("createIdbProjectStore project collections", () => {
  it("creates a project collection once and returns it afterwards", async () => {
    const store = await createIdbProjectStore(nextKeyPrefix());
    assert.strictEqual(await store.getProjectCollection("owned"), undefined);

    const created = await store.getOrCreateProjectCollection("owned");

    assert.strictEqual(created.projectCollectionId, "owned");
    assert.deepStrictEqual(await store.getOrCreateProjectCollection("owned"), created);
    assert.deepStrictEqual(await store.getProjectCollection("owned"), created);
  });

  it("gives concurrent callers in two tabs one project collection", async () => {
    const keyPrefix = nextKeyPrefix();
    const firstStore = await createIdbProjectStore(keyPrefix);
    const secondStore = await createIdbProjectStore(keyPrefix);

    const collections = await Promise.all([
      firstStore.getOrCreateProjectCollection("owned"),
      firstStore.getOrCreateProjectCollection("owned"),
      secondStore.getOrCreateProjectCollection("owned"),
    ]);

    const stored = await (firstStore as TestStoreInternals).db.getAll("projectCollections");
    assert.strictEqual(stored.length, 1);
    for (const collection of collections) {
      assert.deepStrictEqual(collection, stored[0]);
    }
  });

  it("scopes project collections by key prefix", async () => {
    const firstStore = await createIdbProjectStore(nextKeyPrefix());
    const secondStore = await createIdbProjectStore(nextKeyPrefix());

    await firstStore.getOrCreateProjectCollection("owned");

    assert.strictEqual(await secondStore.getProjectCollection("owned"), undefined);
  });
});

describe("createIdbProjectStore project collection membership", () => {
  it("creates projects only in existing project collections", async () => {
    const store = await createIdbProjectStore(nextKeyPrefix());

    await assertRejectsWithCode(
      () => store.createProject("missing", "No Collection"),
      AppHostErrorCode.PROJECT_COLLECTION_NOT_FOUND
    );

    assert.deepStrictEqual(await store.listProjects("missing"), []);
  });

  it("lists and reads only live projects of the given collection", async () => {
    const store = await createIdbProjectStore(nextKeyPrefix());
    const firstCollection = await store.getOrCreateProjectCollection(DEFAULT_PROJECT_COLLECTION_ID);
    const secondCollection = await store.getOrCreateProjectCollection("second");
    const firstProject = await store.createProject(firstCollection.projectCollectionId, "First");
    const secondProject = await store.createProject(secondCollection.projectCollectionId, "Second");

    assert.deepStrictEqual(
      (await store.listProjects(firstCollection.projectCollectionId)).map((project) => project.id),
      [firstProject.id]
    );
    assert.deepStrictEqual(
      (await store.listProjects(secondCollection.projectCollectionId)).map((project) => project.id),
      [secondProject.id]
    );

    await store.deleteProject(secondProject.id);
    assert.strictEqual(await store.getProject(secondProject.id), undefined);
    assert.deepStrictEqual(await store.listProjects(secondCollection.projectCollectionId), []);
  });

  it("tombstones projects without deleting files or app data", async () => {
    const store = await createIdbProjectStore(nextKeyPrefix());
    const collection = await store.getOrCreateProjectCollection(DEFAULT_PROJECT_COLLECTION_ID);
    const project = await store.createProject(collection.projectCollectionId, "Delete Me");
    const snapshot = new Map<string, ProjectFileSystemEntry>([
      ["src/main.ts", { kind: "file", content: "run", etag: "etag-1", isReadonly: false }],
    ]);
    await store.saveProjectFiles(project.id, snapshot);
    await store.saveAppData(project.id, "brains", '{"brain":true}');

    await store.deleteProject(project.id);
    await store.deleteProject(project.id);

    assert.strictEqual(await store.getProject(project.id), undefined);
    assert.deepStrictEqual(await store.listProjects(collection.projectCollectionId), []);
    assert.strictEqual((await store.loadProjectFiles(project.id))?.get("src/main.ts")?.kind, "file");
    assert.strictEqual(await store.loadAppData(project.id, "brains"), '{"brain":true}');

    const rawProject = await (store as TestStoreInternals).db.get("projects", project.id);
    assert.strictEqual(rawProject?.deleted, true);
  });

  it("rejects project delete and duplicate when the project is missing", async () => {
    const store = await createIdbProjectStore(nextKeyPrefix());
    const targetCollection = await store.getOrCreateProjectCollection(DEFAULT_PROJECT_COLLECTION_ID);

    await assertRejectsWithCode(() => store.deleteProject("missing"), AppHostErrorCode.PROJECT_NOT_FOUND);
    await assertRejectsWithCode(() => store.duplicateProject("missing", "Copy"), AppHostErrorCode.PROJECT_NOT_FOUND);
    await assertRejectsWithCode(
      () => store.copyProjectToCollection("missing", targetCollection.projectCollectionId, "Copy"),
      AppHostErrorCode.PROJECT_NOT_FOUND
    );
  });

  it("duplicates a project within the source collection", async () => {
    const store = await createIdbProjectStore(nextKeyPrefix());
    const collection = await store.getOrCreateProjectCollection("source-collection");
    const project = await store.createProject(collection.projectCollectionId, "Source");
    await store.saveProjectFiles(
      project.id,
      new Map([["src/main.ts", { kind: "file", content: "source", etag: "etag-1", isReadonly: false }]])
    );
    await store.saveAppData(project.id, "brains", '{"source":true}');
    await store.updateProject(project.id, {
      description: "source description",
      identity: "acme/source",
      thumbnailUrl: "data:image/png;base64,source",
      targets: { "wendoo-lang/trg-microbit-v2": { packageVersion: "^0.8.0" } },
    });

    const copy = await store.duplicateProject(project.id, "Copy");

    assert.strictEqual(copy.projectCollectionId, collection.projectCollectionId);
    assert.strictEqual(copy.description, "source description");
    assert.strictEqual(copy.identity, "acme/source");
    assert.strictEqual(copy.thumbnailUrl, "data:image/png;base64,source");
    assert.deepStrictEqual(copy.targets, { "wendoo-lang/trg-microbit-v2": { packageVersion: "^0.8.0" } });
    assert.strictEqual((await store.loadProjectFiles(copy.id))?.get("src/main.ts")?.kind, "file");
    assert.strictEqual(await store.loadAppData(copy.id, "brains"), '{"source":true}');
  });

  it("copies a project to another project collection without local metadata", async () => {
    const store = await createIdbProjectStore(nextKeyPrefix());
    const sourceCollection = await store.getOrCreateProjectCollection("source-collection");
    const targetCollection = await store.getOrCreateProjectCollection("target-collection");
    const project = await store.createProject(sourceCollection.projectCollectionId, "Source");
    await store.updateProject(project.id, {
      description: "source description",
      identity: "acme/source",
      thumbnailUrl: "data:image/png;base64,source",
      targets: { "wendoo-lang/trg-microbit-v2": { packageVersion: "^0.8.0" } },
    });
    await store.saveProjectFiles(
      project.id,
      new Map([["src/main.ts", { kind: "file", content: "source", etag: "etag-1", isReadonly: false }]])
    );
    await store.saveAppData(project.id, "brains", '{"source":true}');

    const copy = await store.copyProjectToCollection(project.id, targetCollection.projectCollectionId, "Copy");

    assert.notStrictEqual(copy.id, project.id);
    assert.strictEqual(copy.projectCollectionId, targetCollection.projectCollectionId);
    assert.strictEqual(copy.deleted, undefined);
    assert.strictEqual(copy.name, "Copy");
    assert.strictEqual(copy.description, "source description");
    assert.strictEqual(copy.identity, "acme/source");
    assert.strictEqual(copy.thumbnailUrl, "data:image/png;base64,source");
    assert.deepStrictEqual(copy.targets, { "wendoo-lang/trg-microbit-v2": { packageVersion: "^0.8.0" } });
    assert.strictEqual((await store.loadProjectFiles(copy.id))?.get("src/main.ts")?.kind, "file");
    assert.strictEqual(await store.loadAppData(copy.id, "brains"), '{"source":true}');
    await assertRejectsWithCode(
      () => store.copyProjectToCollection(project.id, "missing", "No Target"),
      AppHostErrorCode.PROJECT_COLLECTION_NOT_FOUND
    );
  });

  it("stores the current project session in sessionStorage only", async () => {
    installStorage("sessionStorage");
    const localStorage = installStorage("localStorage");
    const keyPrefix = nextKeyPrefix();
    localStorage.setItem(`${keyPrefix}:active-project`, "old-project");
    const store = await createIdbProjectStore(keyPrefix);

    assert.strictEqual(store.getProjectSession(), undefined);

    store.setProjectSession({
      projectCollectionId: DEFAULT_PROJECT_COLLECTION_ID,
      activeProjectId: "current-project",
    });

    assert.deepStrictEqual(store.getProjectSession(), {
      projectCollectionId: DEFAULT_PROJECT_COLLECTION_ID,
      activeProjectId: "current-project",
    });
    assert.strictEqual(localStorage.getItem(`${keyPrefix}:active-project`), "old-project");
    assert.strictEqual(localStorage.getItem(`${keyPrefix}:project-session`), null);

    store.setProjectSession(undefined);
    assert.strictEqual(store.getProjectSession(), undefined);
  });

  it("keeps the last opened project of each collection in localStorage so it survives the browser session", async () => {
    const sessionStorage = installStorage("sessionStorage");
    installStorage("localStorage");
    const store = await createIdbProjectStore(nextKeyPrefix());

    assert.strictEqual(store.getLastOpenedProject("first"), undefined);

    store.setLastOpenedProject("first", "project-in-first");
    store.setLastOpenedProject("second", "project-in-second");
    sessionStorage.clear();

    assert.strictEqual(store.getLastOpenedProject("first"), "project-in-first");
    assert.strictEqual(store.getLastOpenedProject("second"), "project-in-second");
  });

  it("rejects guarded project writes after project tombstone", async () => {
    const store = await createIdbProjectStore(nextKeyPrefix());
    const collection = await store.getOrCreateProjectCollection(DEFAULT_PROJECT_COLLECTION_ID);
    const project = await store.createProject(collection.projectCollectionId, "Stale");

    await store.deleteProject(project.id);

    await assertRejectsWithCode(
      () => store.updateProject(project.id, { name: "Nope" }),
      AppHostErrorCode.PROJECT_NOT_FOUND
    );
    await assertRejectsWithCode(
      () =>
        store.saveProjectFiles(
          project.id,
          new Map([["src/main.ts", { kind: "file", content: "x", etag: "etag-1", isReadonly: false }]])
        ),
      AppHostErrorCode.PROJECT_NOT_FOUND
    );
    await assertRejectsWithCode(
      () => store.saveAppData(project.id, "brains", "{}"),
      AppHostErrorCode.PROJECT_NOT_FOUND
    );
  });
});

describe("createIdbProjectStore concurrent writes", () => {
  it("keeps every field that concurrent updates of one project set", async () => {
    const keyPrefix = nextKeyPrefix();
    const store = await createIdbProjectStore(keyPrefix);
    const otherTab = await createIdbProjectStore(keyPrefix);
    const { projectCollectionId } = await store.getOrCreateProjectCollection(DEFAULT_PROJECT_COLLECTION_ID);
    const project = await store.createProject(projectCollectionId, "Before");

    await Promise.all([
      store.updateProject(project.id, { name: "After" }),
      store.updateProject(project.id, { description: "described" }),
      otherTab.updateProject(project.id, { version: "2.0.0" }),
      store.saveAppData(project.id, "brains", "{}"),
      store.saveProjectFiles(project.id, new Map()),
    ]);

    const updated = await store.getProject(project.id);
    assert.strictEqual(updated?.name, "After");
    assert.strictEqual(updated.description, "described");
    assert.strictEqual(updated.version, "2.0.0");
  });

  it("moves a project beside writes to it, which do not undo the move, and leaves a whole copy", async () => {
    const store = await createIdbProjectStore(nextKeyPrefix());
    const { projectCollectionId } = await store.getOrCreateProjectCollection(DEFAULT_PROJECT_COLLECTION_ID);
    const created = await store.createProject(projectCollectionId, "Before");
    const files = new Map([["a.ts", { kind: "file", content: "a", etag: "1", isReadonly: false }] as const]);
    await store.saveProjectFiles(created.id, files);
    await store.updateProject(created.id, { extensions: { "acme/beam": "gh:acme/beam@v1.0.0" } });

    const [, moved] = await Promise.all([
      store.saveAppData(created.id, "brains", "{}"),
      store.moveProjectLeavingCopy(created.id, "person"),
      store.updateProject(created.id, { name: "After" }),
      store.saveAppData(created.id, "counts", "{}"),
    ]);

    assert.deepStrictEqual(moved.projectCollection, await store.getProjectCollection("person"));
    const project = (await store.getProject(created.id))!;
    assert.deepStrictEqual([project.projectCollectionId, project.name], ["person", "After"]);
    assert.strictEqual(await store.loadAppData(created.id, "counts"), "{}");

    const [copy, ...others] = await store.listProjects(projectCollectionId);
    assert.deepStrictEqual(others, []);
    assert.notStrictEqual(copy.id, created.id);
    assert.deepStrictEqual(copy, { ...moved.manifest, id: copy.id, projectCollectionId });
    for (const { id } of [project, copy]) {
      assert.deepStrictEqual(await store.loadProjectFiles(id), files);
      assert.strictEqual(await store.loadAppData(id, "brains"), "{}");
    }
    assert.strictEqual(await store.loadAppData(copy.id, "counts"), undefined);
  });

  it("does not move a deleted project, nor create a project collection for it", async () => {
    const store = await createIdbProjectStore(nextKeyPrefix());
    const { projectCollectionId } = await store.getOrCreateProjectCollection(DEFAULT_PROJECT_COLLECTION_ID);
    const project = await store.createProject(projectCollectionId, "Deleted");
    await store.deleteProject(project.id);

    await assertRejectsWithCode(
      () => store.moveProjectLeavingCopy(project.id, "person"),
      AppHostErrorCode.PROJECT_NOT_FOUND
    );
    assert.strictEqual(await store.getProjectCollection("person"), undefined);
  });

  it("does not bring a project back when writes to it run beside its deletion", async () => {
    const store = await createIdbProjectStore(nextKeyPrefix());
    const { projectCollectionId } = await store.getOrCreateProjectCollection(DEFAULT_PROJECT_COLLECTION_ID);
    const project = await store.createProject(projectCollectionId, "Deleted");

    await Promise.allSettled([
      store.updateProject(project.id, { name: "Renamed" }),
      store.saveAppData(project.id, "brains", "{}"),
      store.deleteProject(project.id),
      store.saveProjectFiles(project.id, new Map()),
    ]);

    assert.strictEqual(await store.getProject(project.id), undefined);
  });

  it("keeps the files of concurrent change batches", async () => {
    const store = await createIdbProjectStore(nextKeyPrefix());
    const { projectCollectionId } = await store.getOrCreateProjectCollection(DEFAULT_PROJECT_COLLECTION_ID);
    const project = await store.createProject(projectCollectionId, "Files");

    await Promise.all([
      store.applyProjectFileChanges(project.id, [{ action: "write", path: "a.ts", content: "a", newEtag: "1" }]),
      store.applyProjectFileChanges(project.id, [{ action: "write", path: "b.ts", content: "b", newEtag: "2" }]),
    ]);

    const files = await store.loadProjectFiles(project.id);
    assert.deepStrictEqual([...(files?.keys() ?? [])].sort(), ["a.ts", "b.ts"]);
  });
});

class TestStorage {
  private readonly values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this.values.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

function installStorage(name: "sessionStorage" | "localStorage"): Storage {
  const storage = new TestStorage() as Storage;
  Object.defineProperty(globalThis, name, {
    configurable: true,
    writable: true,
    value: storage,
  });
  return storage;
}

function restoreStorage(name: "sessionStorage" | "localStorage", storage: Storage | undefined): void {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    writable: true,
    value: storage,
  });
}

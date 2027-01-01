import { type DBSchema, type IDBPDatabase, type IDBPObjectStore, type IDBPTransaction, openDB } from "idb";
import { type AppHostError, AppHostErrorCode, appHostError } from "./app-host-error.js";
import { applyProjectFileChangeToSnapshot } from "./in-memory-project-file-system.js";
import type { ProjectCollection } from "./project-collection.js";
import { INITIAL_CONTENT_VERSION } from "./project-content-version.js";
import type { ProjectFileChange, ProjectFileSnapshot, ProjectFileSystemEntry } from "./project-file-snapshot.js";
import type { ProjectManifest } from "./project-manifest.js";
import type { MovedProject, ProjectCollectionTabSession, ProjectStore } from "./project-store.js";
import { WENDOO_JSON_PATH } from "./wendoo-json.js";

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

type ProjectDbStoreName = "projectCollections" | "projects" | "files" | "appData";

const DB_VERSION = 1;

function dbName(keyPrefix: string): string {
  return `${keyPrefix}-project-store`;
}

function appDataKey(projectId: string, key: string): string {
  return `${projectId}:${key}`;
}

function lastOpenedProjectKey(keyPrefix: string, projectCollectionId: string): string {
  return `${keyPrefix}:last-opened-project:${projectCollectionId}`;
}

function isLiveProject(project: ProjectManifest): boolean {
  return project.deleted !== true;
}

/**
 * Read a live project inside a read-write transaction, so that nothing else
 * writes it before the transaction ends. Throws `PROJECT_NOT_FOUND` when the
 * project is missing or tombstoned.
 */
async function requireLiveProject<Stores extends ProjectDbStoreName[]>(
  tx: IDBPTransaction<ProjectDbSchema, ["projects", ...Stores], "readwrite">,
  id: string
): Promise<ProjectManifest> {
  const project = await tx.objectStore("projects").get(id);
  if (!project || !isLiveProject(project)) {
    throw appHostError(AppHostErrorCode.PROJECT_NOT_FOUND, `Project not found: ${id}`);
  }
  return project;
}

/** Read a project collection from the object store of a read-write transaction, adding it if absent. */
async function getOrAddProjectCollection<Stores extends ProjectDbStoreName[]>(
  collections: IDBPObjectStore<ProjectDbSchema, Stores, "projectCollections", "readwrite">,
  projectCollectionId: string
): Promise<ProjectCollection> {
  const existing = await collections.get(projectCollectionId);
  if (existing) {
    return existing;
  }
  const collection: ProjectCollection = { projectCollectionId, createdAt: Date.now() };
  await collections.add(collection);
  return collection;
}

/** Add `manifest` as a project that holds the files and app data of the project `sourceProjectId`. */
async function addCopy(
  tx: IDBPTransaction<ProjectDbSchema, ["projects", "projectCollections", "files", "appData"], "readwrite">,
  sourceProjectId: string,
  manifest: ProjectManifest
): Promise<void> {
  await tx.objectStore("projects").add(manifest);

  const files = await tx.objectStore("files").get(sourceProjectId);
  if (files) {
    await tx.objectStore("files").put(files, manifest.id);
  }

  const appData = tx.objectStore("appData");
  const prefix = appDataKey(sourceProjectId, "");
  for (const key of await appData.getAllKeys()) {
    if (key.startsWith(prefix)) {
      const data = await appData.get(key);
      if (data !== undefined) {
        await appData.put(data, appDataKey(manifest.id, key.slice(prefix.length)));
      }
    }
  }
}

function projectCollectionNotFound(projectCollectionId: string): AppHostError {
  return appHostError(
    AppHostErrorCode.PROJECT_COLLECTION_NOT_FOUND,
    `Project collection not found: ${projectCollectionId}`
  );
}

/**
 * Create a {@link ProjectStore} backed by IndexedDB.
 *
 * @param keyPrefix - Used to derive the IndexedDB database name, the
 *   `sessionStorage` key that tracks the current tab's project session, and
 *   the `localStorage` keys that track the project most recently opened in
 *   each project collection.
 */
export async function createIdbProjectStore(keyPrefix: string): Promise<ProjectStore> {
  const db = await openDB<ProjectDbSchema>(dbName(keyPrefix), DB_VERSION, {
    upgrade(db) {
      db.createObjectStore("projectCollections", { keyPath: "projectCollectionId" });
      db.createObjectStore("projects", { keyPath: "id" });
      db.createObjectStore("files");
      db.createObjectStore("appData");
    },
  });
  return new IdbProjectStore(keyPrefix, db);
}

class IdbProjectStore implements ProjectStore {
  readonly keyPrefix: string;
  private readonly db: IDBPDatabase<ProjectDbSchema>;

  constructor(keyPrefix: string, db: IDBPDatabase<ProjectDbSchema>) {
    this.keyPrefix = keyPrefix;
    this.db = db;
  }

  async getProjectCollection(projectCollectionId: string): Promise<ProjectCollection | undefined> {
    return this.db.get("projectCollections", projectCollectionId);
  }

  async getOrCreateProjectCollection(projectCollectionId: string): Promise<ProjectCollection> {
    const tx = this.db.transaction(["projectCollections"], "readwrite");
    const collection = await getOrAddProjectCollection(tx.objectStore("projectCollections"), projectCollectionId);
    await tx.done;
    return collection;
  }

  async listProjects(projectCollectionId: string): Promise<ProjectManifest[]> {
    const projects = await this.db.getAll("projects");
    return projects.filter((project) => project.projectCollectionId === projectCollectionId && isLiveProject(project));
  }

  async getProject(id: string): Promise<ProjectManifest | undefined> {
    const project = await this.db.get("projects", id);
    return project && isLiveProject(project) ? project : undefined;
  }

  async createProject(projectCollectionId: string, name: string): Promise<ProjectManifest> {
    if (!(await this.getProjectCollection(projectCollectionId))) {
      throw projectCollectionNotFound(projectCollectionId);
    }

    const now = Date.now();
    const manifest: ProjectManifest = {
      id: crypto.randomUUID(),
      projectCollectionId,
      name,
      version: INITIAL_CONTENT_VERSION,
      description: "",
      createdAt: now,
      updatedAt: now,
    };
    await this.db.add("projects", manifest);
    return manifest;
  }

  async deleteProject(id: string): Promise<void> {
    const tx = this.db.transaction("projects", "readwrite");
    const project = await tx.store.get(id);
    if (!project) {
      throw appHostError(AppHostErrorCode.PROJECT_NOT_FOUND, `Project not found: ${id}`);
    }
    if (isLiveProject(project)) {
      await tx.store.put({ ...project, deleted: true, updatedAt: Date.now() });
    }
    await tx.done;
  }

  async updateProject(
    id: string,
    updates: Partial<
      Pick<ProjectManifest, "name" | "version" | "identity" | "description" | "thumbnailUrl" | "extensions" | "targets">
    >
  ): Promise<void> {
    const tx = this.db.transaction(["projects"], "readwrite");
    const project = await requireLiveProject(tx, id);
    await tx.objectStore("projects").put({ ...project, ...updates, updatedAt: Date.now() });
    await tx.done;
  }

  async duplicateProject(id: string, newName: string): Promise<ProjectManifest> {
    return this.copyProject(id, undefined, newName);
  }

  async copyProjectToCollection(
    sourceProjectId: string,
    targetProjectCollectionId: string,
    newName: string
  ): Promise<ProjectManifest> {
    return this.copyProject(sourceProjectId, targetProjectCollectionId, newName);
  }

  async moveProjectLeavingCopy(id: string, targetProjectCollectionId: string): Promise<MovedProject> {
    const tx = this.db.transaction(["projects", "projectCollections", "files", "appData"], "readwrite");
    const project = await requireLiveProject(tx, id);
    const projectCollection = await getOrAddProjectCollection(
      tx.objectStore("projectCollections"),
      targetProjectCollectionId
    );
    const manifest: ProjectManifest = { ...project, projectCollectionId: targetProjectCollectionId };
    await tx.objectStore("projects").put(manifest);
    await addCopy(tx, id, { ...project, id: crypto.randomUUID() });
    await tx.done;
    return { manifest, projectCollection };
  }

  /** Copy a project with its files and app data, into its own project collection when no target is given. */
  private async copyProject(
    sourceProjectId: string,
    targetProjectCollectionId: string | undefined,
    newName: string
  ): Promise<ProjectManifest> {
    const tx = this.db.transaction(["projects", "projectCollections", "files", "appData"], "readwrite");
    const source = await requireLiveProject(tx, sourceProjectId);
    const projectCollectionId = targetProjectCollectionId ?? source.projectCollectionId;
    if (!(await tx.objectStore("projectCollections").get(projectCollectionId))) {
      throw projectCollectionNotFound(projectCollectionId);
    }

    const now = Date.now();
    const manifest: ProjectManifest = {
      id: crypto.randomUUID(),
      projectCollectionId,
      name: newName,
      version: source.version,
      ...(source.identity === undefined ? {} : { identity: source.identity }),
      description: source.description,
      ...(source.thumbnailUrl === undefined ? {} : { thumbnailUrl: source.thumbnailUrl }),
      ...(source.extensions === undefined ? {} : { extensions: source.extensions }),
      ...(source.targets === undefined ? {} : { targets: source.targets }),
      createdAt: now,
      updatedAt: now,
    };
    await addCopy(tx, sourceProjectId, manifest);
    await tx.done;
    return manifest;
  }

  async loadProjectFiles(id: string): Promise<ProjectFileSnapshot | undefined> {
    const entries = await this.db.get("files", id);
    if (!entries) {
      return undefined;
    }
    return new Map(entries);
  }

  async saveProjectFiles(id: string, snapshot: ProjectFileSnapshot): Promise<void> {
    await this.writeProjectFiles(id, () => snapshot);
  }

  async applyProjectFileChanges(id: string, changes: readonly ProjectFileChange[]): Promise<void> {
    await this.writeProjectFiles(id, (stored) => {
      for (const change of changes) {
        applyProjectFileChangeToSnapshot(stored, change);
      }
      return stored;
    });
  }

  /** Replace a project's stored files with what `compose` makes of them, in one transaction. */
  private async writeProjectFiles(
    id: string,
    compose: (stored: ProjectFileSnapshot) => ProjectFileSnapshot
  ): Promise<void> {
    const tx = this.db.transaction(["projects", "files"], "readwrite");
    const project = await requireLiveProject(tx, id);
    const files = tx.objectStore("files");
    const snapshot = compose(new Map(await files.get(id)));
    await files.put(
      [...snapshot].filter(([path]) => path !== WENDOO_JSON_PATH),
      id
    );
    await tx.objectStore("projects").put({ ...project, updatedAt: Date.now() });
    await tx.done;
  }

  async loadAppData(id: string, key: string): Promise<string | undefined> {
    return this.db.get("appData", appDataKey(id, key));
  }

  async saveAppData(id: string, key: string, data: string): Promise<void> {
    const tx = this.db.transaction(["projects", "appData"], "readwrite");
    const project = await requireLiveProject(tx, id);
    await tx.objectStore("appData").put(data, appDataKey(id, key));
    await tx.objectStore("projects").put({ ...project, updatedAt: Date.now() });
    await tx.done;
  }

  async deleteAppData(id: string, key: string): Promise<void> {
    await this.db.delete("appData", appDataKey(id, key));
  }

  getProjectSession(): ProjectCollectionTabSession | undefined {
    if (typeof sessionStorage === "undefined") {
      return undefined;
    }
    const raw = sessionStorage.getItem(`${this.keyPrefix}:project-session`);
    if (!raw) {
      return undefined;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<ProjectCollectionTabSession>;
      if (
        typeof parsed.projectCollectionId === "string" &&
        (parsed.activeProjectId === undefined || typeof parsed.activeProjectId === "string")
      ) {
        return {
          projectCollectionId: parsed.projectCollectionId,
          ...(parsed.activeProjectId === undefined ? {} : { activeProjectId: parsed.activeProjectId }),
        };
      }
    } catch {
      sessionStorage.removeItem(`${this.keyPrefix}:project-session`);
    }
    return undefined;
  }

  setProjectSession(session: ProjectCollectionTabSession | undefined): void {
    if (typeof sessionStorage === "undefined") {
      return;
    }
    const key = `${this.keyPrefix}:project-session`;
    if (session === undefined) {
      sessionStorage.removeItem(key);
      return;
    }
    sessionStorage.setItem(key, JSON.stringify(session));
  }

  getLastOpenedProject(projectCollectionId: string): string | undefined {
    if (typeof localStorage === "undefined") {
      return undefined;
    }
    return localStorage.getItem(lastOpenedProjectKey(this.keyPrefix, projectCollectionId)) ?? undefined;
  }

  setLastOpenedProject(projectCollectionId: string, projectId: string): void {
    if (typeof localStorage === "undefined") {
      return;
    }
    localStorage.setItem(lastOpenedProjectKey(this.keyPrefix, projectCollectionId), projectId);
  }
}

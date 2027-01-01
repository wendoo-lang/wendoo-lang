import { logger } from "@wendoo/core";
import { AppHostErrorCode, appHostError } from "./app-host-error.js";
import type { InMemoryProjectFileSystemOptions } from "./in-memory-project-file-system.js";
import { createInMemoryProjectFileSystem } from "./in-memory-project-file-system.js";
import { DEFAULT_PROJECT_COLLECTION_ID, type ProjectCollection } from "./project-collection.js";
import {
  createProjectCollectionBroadcast,
  type ProjectCollectionBroadcast,
  type ProjectCollectionBroadcastMessage,
} from "./project-collection-broadcast.js";
import type { ExtensionTarget } from "./project-content-manifest.js";
import type { ProjectFileChange, ProjectFileSnapshot } from "./project-file-snapshot.js";
import type { ProjectFileSystem } from "./project-file-system.js";
import type { ProjectLock, ProjectLockHandle } from "./project-lock.js";
import type { ProjectManifest } from "./project-manifest.js";
import type { ProjectCollectionTabSession, ProjectStore } from "./project-store.js";

/** Display name used when a project is created without an explicit name. */
export const DEFAULT_PROJECT_NAME = "Untitled Project";

/** The currently open project together with its in-memory project file system. */
export interface ActiveProject {
  readonly manifest: ProjectManifest;
  readonly filesystem: ProjectFileSystem;
}

/** Refreshed project list watcher registration result. */
export interface ProjectListSubscription {
  /** Project list captured immediately after the watcher was registered. */
  readonly initial: ProjectManifest[];
  /** Stop receiving project list updates. */
  readonly unsubscribe: () => void;
}

/** Non-fatal persistence failure observed by {@link ProjectManager}. */
export interface ProjectPersistenceError {
  /** ProjectManager operation that failed. */
  readonly operation: "autosave";
  /** Project collection containing the project being persisted. */
  readonly projectCollectionId: string;
  /** Project being persisted. */
  readonly projectId: string;
  /** Original error thrown by the persistence layer. */
  readonly error: unknown;
}

/**
 * Why the open project changes: `started` by {@link ProjectManager.init},
 * `requested` by a call that opens, creates, closes or switches, and `deleted`
 * because the open project was deleted.
 */
export type ProjectChangeReason = "started" | "requested" | "deleted";

/**
 * Keeps an app's state on the open project. The manager runs it as part of
 * every change of project, and runs changes one after another, so a change
 * waits until the `load` before it has settled. A handler method must not
 * await a call that changes the project.
 */
export interface ProjectTransitionHandler {
  /**
   * Save the state held for the open project. A rejection leaves the project
   * open, unless it was deleted. Also runs before
   * {@link ProjectManager.moveLeavingCopy}, which neither unloads nor loads the
   * project.
   */
  save(): Promise<void>;
  /**
   * Let go of the open project, which `activeProject` still names. It has been
   * saved, was deleted, or did not load.
   */
  unload(reason: ProjectChangeReason): void;
  /** Take up `activeProject`, the project just opened. */
  load(reason: ProjectChangeReason): Promise<void>;
}

/** Options for {@link ProjectManager}. */
export interface ProjectManagerOptions {
  /**
   * Whether no project open is an ordinary state of the app. The manager then
   * opens a project only when asked to, or to restore this tab's session, and
   * leaves none open where it would otherwise open or create one: at the start,
   * after a switch of project collection, and once the open project was deleted.
   * Defaults to false, where a project is always open after
   * {@link ProjectManager.init}.
   */
  allowsNoProject?: boolean;
  /** Options forwarded to the in-memory project file system created for the active project. */
  filesystemOptions?: InMemoryProjectFileSystemOptions;
  /** Cross-tab lock used to ensure a project is only open in one tab. */
  lock?: ProjectLock;
  /** Debounce delay before persisting project files after a change. Defaults to 2000 ms. */
  autoSaveDelayMs?: number;
  /**
   * Extension dependencies keyed by `<owner>/<repo>` coordinate, seeded into
   * every newly created project's manifest. Each value is an extension
   * reference string. Empty or omitted when the host designates no default
   * extensions.
   */
  defaultExtensions?: Readonly<Record<string, string>>;
}

/**
 * Coordinates project lifecycle on top of a {@link ProjectStore}: opening,
 * closing, creating, deleting, duplicating, and auto-saving the active
 * project's file system and app data.
 */
export class ProjectManager {
  private readonly store: ProjectStore;
  private readonly filesystemOptions: InMemoryProjectFileSystemOptions;
  private readonly lock: ProjectLock | undefined;
  private readonly autoSaveDelayMs: number;
  private readonly allowsNoProject: boolean;
  private readonly defaultExtensions: Readonly<Record<string, string>> | undefined;
  private readonly projectCollectionBroadcast: ProjectCollectionBroadcast;
  private readonly projectCollectionBroadcastUnsub: () => void;
  private readonly activeProjectListeners = new Set<(project: ActiveProject | undefined) => void>();
  private readonly projectListListeners = new Set<(projects: ProjectManifest[]) => void>();
  private readonly projectListWatchers = new Set<(projectCollectionId: string) => void>();
  private readonly projectPersistenceErrorListeners = new Set<(error: ProjectPersistenceError) => void>();
  private transitionHandler: ProjectTransitionHandler | undefined;
  /** Settles when every change of project asked for so far has. */
  private transitions: Promise<void> = Promise.resolve();
  private currentProjectCollection: ProjectCollection | undefined;
  private currentActive: ActiveProject | undefined;
  private currentLockHandle: ProjectLockHandle | undefined;
  private autoSaveUnsub: (() => void) | undefined;
  private autoSaveLocalUnsub: (() => void) | undefined;
  private autoSaveTimerId: ReturnType<typeof setTimeout> | undefined;
  private pendingLocalChanges: ProjectFileChange[] = [];
  private remoteChangesSinceFlush = false;
  private disposed = false;

  constructor(store: ProjectStore, options?: ProjectManagerOptions) {
    this.store = store;
    this.filesystemOptions = options?.filesystemOptions ?? {};
    this.lock = options?.lock;
    this.autoSaveDelayMs = options?.autoSaveDelayMs ?? 2000;
    this.allowsNoProject = options?.allowsNoProject ?? false;
    this.defaultExtensions =
      options?.defaultExtensions && Object.keys(options.defaultExtensions).length > 0
        ? options.defaultExtensions
        : undefined;
    this.projectCollectionBroadcast = createProjectCollectionBroadcast(store.keyPrefix);
    this.projectCollectionBroadcastUnsub = this.projectCollectionBroadcast.subscribe((message) => {
      this.handleProjectCollectionBroadcast(message);
    });
  }

  /**
   * Make the project collection `projectCollectionId` active, creating it if
   * absent, and open a project in it: the one this tab's session names, else
   * the collection's last opened one, else the first one no other tab has open,
   * else a new one named `defaultProjectName`. An app that allows no project
   * open gets the session's project or none. A project that is gone or open in
   * another tab is passed over. Keeps the open project when there is one. From
   * here on `handler`, when given, takes part in every change of project,
   * first by loading the one that is open now.
   */
  async init(
    defaultProjectName = DEFAULT_PROJECT_NAME,
    handler?: ProjectTransitionHandler,
    projectCollectionId = DEFAULT_PROJECT_COLLECTION_ID
  ): Promise<void> {
    return this.enqueue(async () => {
      this.transitionHandler = handler ?? this.transitionHandler;
      if (this.currentActive) {
        await handler?.load("started");
        return;
      }
      const collection = await this.store.getOrCreateProjectCollection(projectCollectionId);
      this.currentProjectCollection = collection;
      const session = this.store.getProjectSession();
      const sessionProjectId =
        session?.projectCollectionId === collection.projectCollectionId ? session.activeProjectId : undefined;
      if (this.allowsNoProject) {
        await this.restoreSessionProject(collection, sessionProjectId);
        return;
      }
      await this.openRestoredProject(collection, defaultProjectName, "started", sessionProjectId);
    });
  }

  /** Open the project `id` of `collection` as the page starts, or leave none open where that cannot be done. */
  private async restoreSessionProject(
    { projectCollectionId }: ProjectCollection,
    id: string | undefined
  ): Promise<void> {
    const manifest = id === undefined ? undefined : await this.store.getProject(id);
    if (manifest?.projectCollectionId === projectCollectionId) {
      try {
        await this.tryOpen(manifest, "started");
      } catch (error) {
        logger.error("[app-host] restoring the open project failed", error);
      }
    }
    this.updateProjectSession();
  }

  /**
   * Run `change` once every change of project before it has settled. All code
   * that sets `currentActive` to another project runs in here.
   */
  private enqueue<T>(change: () => Promise<T>): Promise<T> {
    const result = this.transitions.then(change);
    this.transitions = result.then(
      () => {},
      () => {}
    );
    return result;
  }

  /**
   * Run `work` with no change of project before it settles, for work that
   * awaits between touching the open project's state. Resolves with what
   * `work` returns, or with `undefined` without running it when `projectId` is
   * not open, or was deleted, by the time its turn comes. `work` must not await
   * a call that changes the project.
   */
  async whileOpen<T>(projectId: string, work: () => Promise<T>): Promise<T | undefined> {
    return this.enqueue(async () =>
      this.currentActive?.manifest.id === projectId && (await this.store.getProject(projectId)) ? work() : undefined
    );
  }

  async listProjects(): Promise<ProjectManifest[]> {
    const collection = await this.ensureActiveProjectCollection();
    return this.store.listProjects(collection.projectCollectionId);
  }

  get activeProject(): ActiveProject | undefined {
    return this.currentActive;
  }

  get activeProjectCollection(): ProjectCollection | undefined {
    return this.currentProjectCollection;
  }

  async create(name: string): Promise<ProjectManifest> {
    return this.enqueue(() => this.createInternal(name, "requested"));
  }

  private async createInternal(name: string, reason: ProjectChangeReason): Promise<ProjectManifest> {
    const collection = await this.ensureActiveProjectCollection();
    const created = await this.store.createProject(collection.projectCollectionId, name);
    const manifest = await this.seedDefaultExtensions(created);
    await this.announceProjectListChanged(collection.projectCollectionId);
    const active = await this.tryOpen(manifest, reason);
    if (!active) {
      throw appHostError(
        AppHostErrorCode.PROJECT_ALREADY_OPEN_IN_ANOTHER_TAB,
        "Project is already open in another tab"
      );
    }
    return manifest;
  }

  /**
   * Seed the host's default extensions into a freshly created project's
   * manifest. Returns the updated manifest, or the original when the host
   * designates no defaults.
   */
  private async seedDefaultExtensions(manifest: ProjectManifest): Promise<ProjectManifest> {
    if (!this.defaultExtensions) {
      return manifest;
    }
    await this.store.updateProject(manifest.id, { extensions: this.defaultExtensions });
    return { ...manifest, extensions: this.defaultExtensions };
  }

  /**
   * Create a project that holds what is given, in the active project
   * collection, without opening it. When storing any of it fails, deletes the
   * project again and rejects with that error.
   */
  async createFromSnapshot(
    name: string,
    description: string,
    snapshot: ProjectFileSnapshot,
    appData?: Record<string, string>,
    thumbnailUrl?: string,
    extensions?: Readonly<Record<string, string>>,
    version?: string,
    targets?: Readonly<Record<string, ExtensionTarget>>,
    identity?: string
  ): Promise<ProjectManifest> {
    const collection = this.currentProjectCollection;
    if (!collection) {
      throw appHostError(AppHostErrorCode.NO_ACTIVE_PROJECT_COLLECTION, "No active project collection");
    }
    const manifest = await this.store.createProject(collection.projectCollectionId, name);
    try {
      await this.store.updateProject(manifest.id, {
        description,
        thumbnailUrl,
        extensions,
        ...(version === undefined ? {} : { version }),
        ...(targets === undefined ? {} : { targets }),
        ...(identity === undefined ? {} : { identity }),
      });
      await this.store.saveProjectFiles(manifest.id, snapshot);
      if (appData) {
        for (const [key, value] of Object.entries(appData)) {
          await this.store.saveAppData(manifest.id, key, value);
        }
      }
    } catch (error) {
      await this.store.deleteProject(manifest.id).catch((deletionError: unknown) => {
        logger.error("[app-host] deleting a project that could not be stored whole failed", deletionError);
      });
      throw error;
    }
    await this.announceProjectListChanged(collection.projectCollectionId);
    return manifest;
  }

  async open(id: string): Promise<ActiveProject> {
    return this.enqueue(() => this.openById(id));
  }

  private async openById(id: string): Promise<ActiveProject> {
    const manifest = await this.store.getProject(id);
    if (!manifest) {
      throw appHostError(AppHostErrorCode.PROJECT_NOT_FOUND, `Project not found: ${id}`);
    }
    const collection = await this.ensureActiveProjectCollection();
    if (manifest.projectCollectionId !== collection.projectCollectionId) {
      throw appHostError(
        AppHostErrorCode.PROJECT_NOT_IN_ACTIVE_COLLECTION,
        `Project not found in the active project collection: ${id}`
      );
    }
    const result = await this.tryOpen(manifest, "requested");
    if (!result) {
      throw appHostError(
        AppHostErrorCode.PROJECT_ALREADY_OPEN_IN_ANOTHER_TAB,
        "Project is already open in another tab"
      );
    }
    return result;
  }

  /**
   * Open `manifest`, a project of the active project collection, in place of
   * the open project, and have the transition handler load it. Returns
   * `undefined` when another tab has it open. When opening it or closing the
   * open one fails, the open project stays open. When the handler fails to load
   * it, it is let go of again in an app that allows no project open.
   */
  private async tryOpen(manifest: ProjectManifest, reason: ProjectChangeReason): Promise<ActiveProject | undefined> {
    if (this.currentActive?.manifest.id === manifest.id) {
      return this.currentActive;
    }

    const handle = await this.acquireLock(manifest.id);
    if (!handle) {
      return undefined;
    }

    let active: ActiveProject;
    try {
      active = await this.openInternal(manifest);
      await this.saveAndLetGo(reason);
    } catch (error) {
      this.releaseLockHandle(handle);
      throw error;
    }

    this.currentLockHandle = handle;
    this.currentActive = active;
    this.startAutoSave(active.filesystem);
    this.updateProjectSession();
    this.notifyActiveProject();
    try {
      await this.unlessDeleted(manifest.id, async () => this.transitionHandler?.load(reason));
    } catch (error) {
      if (this.allowsNoProject) {
        this.letGo(reason);
        this.standWithNoProject();
      }
      throw error;
    }
    return active;
  }

  /**
   * Save and close the open project and leave none open. A failed save rejects
   * and leaves the project open. Does nothing when none is open.
   */
  async close(): Promise<void> {
    return this.enqueue(async () => {
      if (this.currentActive) {
        await this.saveAndLetGo("requested");
        this.standWithNoProject();
      }
    });
  }

  /** Name no project as the open one, once the one that was has been let go of. */
  private standWithNoProject(): void {
    this.currentActive = undefined;
    this.updateProjectSession();
    this.notifyActiveProject();
  }

  async delete(id: string): Promise<void> {
    return this.enqueue(() => this.deleteInternal(id));
  }

  private async deleteInternal(id: string): Promise<void> {
    if (this.currentActive?.manifest.id === id) {
      throw appHostError(AppHostErrorCode.ACTIVE_PROJECT_DELETE_BLOCKED, "Cannot delete the active project");
    }
    const manifest = await this.getProjectInActiveCollection(id);
    await this.store.deleteProject(id);
    this.projectCollectionBroadcast.post({
      type: "project-tombstoned",
      projectCollectionId: manifest.projectCollectionId,
      projectId: manifest.id,
    });
    await this.notifyProjectListChanged(manifest.projectCollectionId);
  }

  async duplicate(id: string, newName: string): Promise<ProjectManifest> {
    await this.getProjectInActiveCollection(id);
    const manifest = await this.store.duplicateProject(id, newName);
    await this.announceProjectListChanged(manifest.projectCollectionId);
    return manifest;
  }

  /**
   * Copy a project, with its files and app data, into another project
   * collection. The copy is not opened.
   */
  async copyProjectToCollection(
    sourceProjectId: string,
    targetProjectCollectionId: string,
    newName: string
  ): Promise<ProjectManifest> {
    const manifest = await this.store.copyProjectToCollection(sourceProjectId, targetProjectCollectionId, newName);
    await this.announceProjectListChanged(targetProjectCollectionId);
    return manifest;
  }

  async updateActive(
    updates: Partial<
      Pick<ProjectManifest, "name" | "version" | "identity" | "description" | "thumbnailUrl" | "extensions" | "targets">
    >
  ): Promise<void> {
    if (!this.currentActive) {
      throw appHostError(AppHostErrorCode.NO_ACTIVE_PROJECT, "No active project");
    }
    if (updates.name !== undefined && !updates.name.trim()) {
      return;
    }
    await this.updateManifest(this.currentActive.manifest.id, updates);
  }

  /** Store `updates` to the open project `id`, and take them into its manifest here if it is still open. */
  private async updateManifest(id: string, updates: Parameters<ProjectStore["updateProject"]>[1]): Promise<void> {
    try {
      await this.store.updateProject(id, updates);
    } catch (error) {
      this.leaveDeletedProject();
      throw error;
    }
    const updated = await this.store.getProject(id);
    if (updated && this.currentActive?.manifest.id === id) {
      // The project may have moved since the store was read.
      const { projectCollectionId } = this.currentActive.manifest;
      this.currentActive = {
        manifest: { ...updated, projectCollectionId },
        filesystem: this.currentActive.filesystem,
      };
      this.notifyActiveProject();
      await this.announceProjectListChanged(projectCollectionId);
    }
  }

  /**
   * Make a project collection active, creating it if absent. The open project
   * is saved and closed first; a failed save rejects and changes nothing. An app
   * that allows no project open is left with none. In any other, a project of
   * the collection opens: its last opened one, else the first one no other tab
   * has open, else a new one. Keeps the open project when the collection is
   * already active. Resolves with the project that is open then.
   */
  async switchProjectCollection(projectCollectionId: string): Promise<ActiveProject | undefined> {
    return this.enqueue(() => this.switchProjectCollectionInternal(projectCollectionId, "requested"));
  }

  private async switchProjectCollectionInternal(
    projectCollectionId: string,
    reason: ProjectChangeReason
  ): Promise<ActiveProject | undefined> {
    const target = await this.store.getOrCreateProjectCollection(projectCollectionId);
    if (this.currentActive && this.currentProjectCollection?.projectCollectionId === projectCollectionId) {
      return this.currentActive;
    }
    const hadProjectOpen = this.currentActive !== undefined;
    await this.saveAndLetGo(reason);
    this.currentProjectCollection = target;
    if (hadProjectOpen) {
      this.standWithNoProject();
    } else {
      this.updateProjectSession();
    }
    await this.notifyProjectList();
    return this.allowsNoProject ? undefined : this.openRestoredProject(target, DEFAULT_PROJECT_NAME, reason);
  }

  /**
   * Make a project collection active, creating it if absent, and take the open
   * project along, leaving a copy of it under a new id where it was. The open
   * project is saved, and stays open with its id, file system and lock. When
   * none is open, or the open one was deleted, this is
   * {@link switchProjectCollection}. Resolves with whether a project went along.
   * A failed save rejects and changes nothing.
   */
  async moveLeavingCopy(projectCollectionId: string): Promise<boolean> {
    return this.enqueue(async () => {
      const active = this.currentActive;
      if (!active || active.manifest.projectCollectionId === projectCollectionId) {
        await this.switchProjectCollectionInternal(projectCollectionId, "requested");
        return false;
      }
      const { id, projectCollectionId: from } = active.manifest;
      let hasMoved = false;
      await this.unlessDeleted(id, async () => {
        await this.transitionHandler?.save();
        await this.writePendingChanges(active);
        const moved = await this.store.moveProjectLeavingCopy(id, projectCollectionId);
        this.currentProjectCollection = moved.projectCollection;
        this.currentActive = { manifest: moved.manifest, filesystem: active.filesystem };
        hasMoved = true;
      });
      if (!hasMoved) {
        await this.switchProjectCollectionInternal(projectCollectionId, "deleted");
        return false;
      }
      this.updateProjectSession();
      this.notifyActiveProject();
      await this.announceProjectListChanged(from);
      await this.announceProjectListChanged(projectCollectionId);
      return true;
    });
  }

  /** Watch one project collection's project list and receive refreshed lists. */
  async watchProjectListForCollection(
    projectCollectionId: string,
    listener: (projects: ProjectManifest[]) => void
  ): Promise<ProjectListSubscription> {
    let active = true;
    let initializing = true;
    let changedWhileInitializing = false;
    const emitProjectList = async () => {
      const projects = await this.store.listProjects(projectCollectionId);
      if (active) {
        listener(projects);
      }
    };
    const watcher = (changedProjectCollectionId: string) => {
      if (changedProjectCollectionId !== projectCollectionId) {
        return;
      }
      if (initializing) {
        changedWhileInitializing = true;
        return;
      }
      void emitProjectList();
    };
    const unsubscribe = () => {
      active = false;
      this.projectListWatchers.delete(watcher);
    };
    this.projectListWatchers.add(watcher);
    try {
      if (!(await this.store.getProjectCollection(projectCollectionId))) {
        throw appHostError(
          AppHostErrorCode.PROJECT_COLLECTION_NOT_FOUND,
          `Project collection not found: ${projectCollectionId}`
        );
      }
      const initial = await this.store.listProjects(projectCollectionId);
      initializing = false;
      if (changedWhileInitializing) {
        setTimeout(() => void emitProjectList(), 0);
      }
      return { initial, unsubscribe };
    } catch (error) {
      unsubscribe();
      throw error;
    }
  }

  /**
   * Save an app-data value of the open project. The store receives the write
   * before this method returns, so a change of project right after the call
   * neither redirects the write nor overtakes it. A caller that awaited
   * something since it chose what to write gives the `projectId` the value
   * belongs to. Rejects with `PROJECT_NOT_FOUND` when that project was deleted.
   */
  async saveAppData(key: string, data: string, projectId = this.currentActive?.manifest.id): Promise<void> {
    if (projectId === undefined) {
      throw appHostError(AppHostErrorCode.NO_ACTIVE_PROJECT, "No active project");
    }
    try {
      await this.store.saveAppData(projectId, key, data);
    } catch (error) {
      this.leaveDeletedProject();
      throw error;
    }
  }

  /**
   * Load an app-data value of the project `projectId`, which need not be open;
   * the open one when omitted. Resolves with `undefined` when there is no such
   * value, or no project is named or open.
   */
  async loadAppData(key: string, projectId = this.currentActive?.manifest.id): Promise<string | undefined> {
    return projectId === undefined ? undefined : this.store.loadAppData(projectId, key);
  }

  /** Remove an app-data value of the project `projectId`, which may be deleted already; of the open one when omitted. */
  async deleteAppData(key: string, projectId = this.currentActive?.manifest.id): Promise<void> {
    if (projectId === undefined) {
      throw appHostError(AppHostErrorCode.NO_ACTIVE_PROJECT, "No active project");
    }
    try {
      await this.store.deleteAppData(projectId, key);
    } catch (error) {
      this.leaveDeletedProject();
      throw error;
    }
  }

  onActiveProjectChange(listener: (project: ActiveProject | undefined) => void): () => void {
    this.activeProjectListeners.add(listener);
    return () => {
      this.activeProjectListeners.delete(listener);
    };
  }

  /**
   * Subscribe to the project list of the active project collection: `listener`
   * is handed the list each time this tab changes it, and when another project
   * collection becomes the active one. Returns an unsubscribe function.
   */
  onProjectListChange(listener: (projects: ProjectManifest[]) => void): () => void {
    this.projectListListeners.add(listener);
    return () => {
      this.projectListListeners.delete(listener);
    };
  }

  /** Subscribe to non-fatal project persistence failures. */
  onProjectPersistenceError(listener: (error: ProjectPersistenceError) => void): () => void {
    this.projectPersistenceErrorListeners.add(listener);
    return () => {
      this.projectPersistenceErrorListeners.delete(listener);
    };
  }

  /**
   * Write the project file changes accumulated since the last auto-save
   * immediately, cancelling the pending debounce: local-only edits go through
   * the store's change-granular write path, and any remote change since the
   * last save falls back to a whole-snapshot write. Resolves when the write
   * settles. A write that fails keeps its changes pending for the next save
   * and reports through {@link onProjectPersistenceError}. Resolves without
   * writing when no project is open or nothing has changed.
   */
  async flushAutoSave(): Promise<void> {
    if (this.autoSaveTimerId !== undefined) {
      clearTimeout(this.autoSaveTimerId);
      this.autoSaveTimerId = undefined;
    }
    const active = this.currentActive;
    if (!active) {
      return;
    }
    try {
      await this.writePendingChanges(active);
    } catch (error) {
      void this.handleAutoSaveError(active.manifest.projectCollectionId, active.manifest.id, error);
    }
  }

  /**
   * Write the file changes of `active`, the open project, that are not saved
   * yet. A failed write rejects and keeps them pending while the project is open.
   */
  private async writePendingChanges({ manifest, filesystem }: ActiveProject): Promise<void> {
    const changes = this.pendingLocalChanges;
    const hadRemoteChanges = this.remoteChangesSinceFlush;
    this.pendingLocalChanges = [];
    this.remoteChangesSinceFlush = false;
    if (changes.length === 0 && !hadRemoteChanges) {
      return;
    }
    try {
      if (hadRemoteChanges) {
        await this.store.saveProjectFiles(manifest.id, filesystem.exportSnapshot());
      } else {
        await this.store.applyProjectFileChanges(manifest.id, changes);
      }
    } catch (error) {
      if (this.currentActive?.manifest.id === manifest.id) {
        this.pendingLocalChanges = [...changes, ...this.pendingLocalChanges];
        this.remoteChangesSinceFlush = this.remoteChangesSinceFlush || hadRemoteChanges;
      }
      throw error;
    }
  }

  /**
   * Start a {@link flushAutoSave} for any pending changes, then close the
   * cross-tab broadcast channel owned by this manager. The flush is
   * issued but not awaited: callers that need the write to settle await
   * {@link flushAutoSave} themselves before disposing.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    void this.flushAutoSave();
    this.projectCollectionBroadcastUnsub();
    this.projectCollectionBroadcast.close();
  }

  private async acquireLock(id: string): Promise<ProjectLockHandle | undefined> {
    if (!this.lock) {
      return { release() {} };
    }
    return this.lock.tryAcquire(id);
  }

  private async openInternal(manifest: ProjectManifest): Promise<ActiveProject> {
    if (!manifest.name.trim()) {
      manifest = { ...manifest, name: DEFAULT_PROJECT_NAME };
      await this.store.updateProject(manifest.id, { name: DEFAULT_PROJECT_NAME });
    }
    const snapshot = await this.store.loadProjectFiles(manifest.id);
    const filesystem = createInMemoryProjectFileSystem(this.filesystemOptions);

    if (snapshot) {
      filesystem.applyRemoteChange({
        action: "import",
        entries: Array.from(snapshot),
      });
    }

    return { manifest, filesystem };
  }

  /** Save the open project, if there is one, then let go of it. A failed save leaves it open, unless it was deleted. */
  private async saveAndLetGo(reason: ProjectChangeReason): Promise<void> {
    if (!this.currentActive) {
      return;
    }
    const { manifest, filesystem } = this.currentActive;
    await this.unlessDeleted(manifest.id, async () => {
      await this.transitionHandler?.save();
      filesystem.flush();
      await this.store.saveProjectFiles(manifest.id, filesystem.exportSnapshot());
    });
    this.letGo(reason);
  }

  /** Release what is held for the open project. The caller names what is open next. */
  private letGo(reason: ProjectChangeReason): void {
    this.transitionHandler?.unload(reason);
    this.stopAutoSave();
    if (this.currentLockHandle) {
      this.releaseLockHandle(this.currentLockHandle);
    }
    this.currentLockHandle = undefined;
  }

  private startAutoSave(filesystem: ProjectFileSystem): void {
    // applyLocalChange notifies local-change listeners before any-change
    // listeners, so an any-change event without a preceding local record is a
    // remote change.
    let lastChangeWasLocal = false;
    this.autoSaveLocalUnsub = filesystem.onLocalChange((change) => {
      lastChangeWasLocal = true;
      this.pendingLocalChanges.push(change);
    });
    this.autoSaveUnsub = filesystem.onAnyChange(() => {
      if (!lastChangeWasLocal) {
        this.remoteChangesSinceFlush = true;
      }
      lastChangeWasLocal = false;
      this.scheduleAutoSave();
    });
  }

  private stopAutoSave(): void {
    if (this.autoSaveTimerId !== undefined) {
      clearTimeout(this.autoSaveTimerId);
      this.autoSaveTimerId = undefined;
    }
    this.autoSaveUnsub?.();
    this.autoSaveUnsub = undefined;
    this.autoSaveLocalUnsub?.();
    this.autoSaveLocalUnsub = undefined;
    this.pendingLocalChanges = [];
    this.remoteChangesSinceFlush = false;
  }

  private scheduleAutoSave(): void {
    if (this.autoSaveTimerId !== undefined) {
      clearTimeout(this.autoSaveTimerId);
    }
    this.autoSaveTimerId = setTimeout(() => {
      this.autoSaveTimerId = undefined;
      void this.flushAutoSave();
    }, this.autoSaveDelayMs);
  }

  private notifyActiveProject(): void {
    for (const listener of this.activeProjectListeners) {
      listener(this.currentActive);
    }
  }

  private async notifyProjectList(): Promise<void> {
    const projects = await this.listProjects();
    for (const listener of this.projectListListeners) {
      listener(projects);
    }
  }

  private async notifyProjectListChanged(projectCollectionId: string): Promise<void> {
    if (this.currentProjectCollection?.projectCollectionId === projectCollectionId) {
      await this.notifyProjectList();
    }
    this.notifyProjectListWatchers(projectCollectionId);
  }

  /** Tell this tab's listeners and the other tabs that a project collection's list changed. */
  private async announceProjectListChanged(projectCollectionId: string): Promise<void> {
    if (!this.disposed) {
      this.projectCollectionBroadcast.post({ type: "project-list-changed", projectCollectionId });
    }
    await this.notifyProjectListChanged(projectCollectionId);
  }

  private notifyProjectListWatchers(projectCollectionId: string): void {
    for (const watcher of this.projectListWatchers) {
      watcher(projectCollectionId);
    }
  }

  private notifyProjectPersistenceError(error: ProjectPersistenceError): void {
    for (const listener of this.projectPersistenceErrorListeners) {
      listener(error);
    }
  }

  /** The active project collection, which is the default one until another is made active. */
  private async ensureActiveProjectCollection(): Promise<ProjectCollection> {
    this.currentProjectCollection ??= await this.store.getOrCreateProjectCollection(DEFAULT_PROJECT_COLLECTION_ID);
    return this.currentProjectCollection;
  }

  private async getProjectInActiveCollection(id: string): Promise<ProjectManifest> {
    const collection = await this.ensureActiveProjectCollection();
    const manifest = await this.store.getProject(id);
    if (!manifest || manifest.projectCollectionId !== collection.projectCollectionId) {
      throw appHostError(
        AppHostErrorCode.PROJECT_NOT_IN_ACTIVE_COLLECTION,
        `Project not found in the active project collection: ${id}`
      );
    }
    return manifest;
  }

  /**
   * Open a project of `collection`, the active project collection:
   * `preferredProjectId`, else the last opened one, else the first one that no
   * other tab has open, else a new one named `defaultProjectName`.
   */
  private async openRestoredProject(
    collection: ProjectCollection,
    defaultProjectName: string,
    reason: ProjectChangeReason,
    preferredProjectId?: string
  ): Promise<ActiveProject> {
    const { projectCollectionId } = collection;
    const projects = await this.store.listProjects(projectCollectionId);
    const pointers = [preferredProjectId, this.store.getLastOpenedProject(projectCollectionId)];
    const pointedAt = pointers.flatMap((id) => projects.find((project) => project.id === id) ?? []);
    for (const project of [...pointedAt, ...projects]) {
      const active = await this.tryOpen(project, reason);
      if (active) {
        return active;
      }
    }
    await this.createInternal(defaultProjectName, reason);
    return this.currentActive!;
  }

  private updateProjectSession(): void {
    if (!this.currentProjectCollection) {
      return;
    }
    const { projectCollectionId } = this.currentProjectCollection;
    const activeProjectId = this.currentActive?.manifest.id;
    if (activeProjectId !== undefined && !this.allowsNoProject) {
      this.store.setLastOpenedProject(projectCollectionId, activeProjectId);
    }
    const session: ProjectCollectionTabSession = {
      projectCollectionId,
      ...(activeProjectId === undefined ? {} : { activeProjectId }),
    };
    if (projectSessionsEqual(this.store.getProjectSession(), session)) {
      return;
    }
    this.store.setProjectSession(session);
  }

  private handleProjectCollectionBroadcast(message: ProjectCollectionBroadcastMessage): void {
    this.notifyProjectListWatchers(message.projectCollectionId);
    if (message.type === "project-tombstoned") {
      this.leaveDeletedProject();
    }
  }

  /**
   * Close the open project if it has been deleted, and open another in its
   * place unless the app allows none. Looks once the changes under way have
   * settled, at whichever project is open then.
   */
  private leaveDeletedProject(): void {
    this.enqueue(async () => {
      if (!this.currentActive || (await this.store.getProject(this.currentActive.manifest.id))) {
        return;
      }
      const collection = await this.ensureActiveProjectCollection();
      await this.notifyProjectListChanged(collection.projectCollectionId);
      if (this.allowsNoProject) {
        await this.saveAndLetGo("deleted");
        this.standWithNoProject();
        return;
      }
      await this.openRestoredProject(collection, DEFAULT_PROJECT_NAME, "deleted");
    }).catch((error: unknown) => {
      logger.error("[app-host] leaving a deleted project failed", error);
    });
  }

  /** Run `work` for a project, ignoring its failure when the project has been deleted. */
  private async unlessDeleted(projectId: string, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      if (await this.store.getProject(projectId)) {
        throw error;
      }
    }
  }

  private releaseLockHandle(handle: ProjectLockHandle): void {
    try {
      handle.release();
    } catch (error) {
      logger.error("[app-host] project lock release failed", error);
    }
  }

  private async handleAutoSaveError(projectCollectionId: string, projectId: string, error: unknown): Promise<void> {
    if (!(await this.store.getProject(projectId))) {
      this.leaveDeletedProject();
      return;
    }

    const persistenceError: ProjectPersistenceError = {
      operation: "autosave",
      projectCollectionId,
      projectId,
      error,
    };
    this.notifyProjectPersistenceError(persistenceError);
    logger.error("[app-host] project autosave failed", error);
  }
}

function projectSessionsEqual(
  left: ProjectCollectionTabSession | undefined,
  right: ProjectCollectionTabSession | undefined
): boolean {
  return left?.projectCollectionId === right?.projectCollectionId && left?.activeProjectId === right?.activeProjectId;
}

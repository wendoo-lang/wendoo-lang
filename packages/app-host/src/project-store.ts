import type { ProjectCollection } from "./project-collection.js";
import type { ProjectFileChange, ProjectFileSnapshot } from "./project-file-snapshot.js";
import type { ProjectManifest } from "./project-manifest.js";

/** Tab-scoped project collection and project restore state. */
export interface ProjectCollectionTabSession {
  /** Project collection selected in the current tab. */
  readonly projectCollectionId: string;
  /** Project selected in the current tab, when one is open. */
  readonly activeProjectId?: string;
}

/** Where {@link ProjectStore.moveProjectToCollection} left a project. */
export interface MovedProject {
  readonly manifest: ProjectManifest;
  readonly projectCollection: ProjectCollection;
}

/**
 * Persistence layer for project collections, project manifests, project file
 * snapshots, and app-specific data.
 */
export interface ProjectStore {
  /** Prefix used to scope this store's underlying storage keys. */
  readonly keyPrefix: string;

  /** Look up a project collection by id. */
  getProjectCollection(projectCollectionId: string): Promise<ProjectCollection | undefined>;
  /**
   * Return the project collection with the given id, creating it if absent.
   * Concurrent calls with one id, from any tab, resolve to one collection.
   */
  getOrCreateProjectCollection(projectCollectionId: string): Promise<ProjectCollection>;

  /** List all non-deleted project manifests in one project collection. */
  listProjects(projectCollectionId: string): Promise<ProjectManifest[]>;
  /** Look up a single non-deleted manifest by id. */
  getProject(id: string): Promise<ProjectManifest | undefined>;
  /** Create a new, empty project in the given project collection, with the `automatic` mark when `marks` carries it. */
  createProject(
    projectCollectionId: string,
    name: string,
    marks?: Pick<ProjectManifest, "automatic">
  ): Promise<ProjectManifest>;
  /** Tombstone the project manifest while preserving project files and app data. */
  deleteProject(id: string): Promise<void>;
  /**
   * Patch the mutable fields of a project's manifest. `version` is the
   * project's own content semver. Fields absent from `updates` keep the values
   * concurrent calls give them. An `automatic` of `undefined` takes the mark
   * off.
   */
  updateProject(
    id: string,
    updates: Partial<
      Pick<
        ProjectManifest,
        "name" | "version" | "description" | "thumbnailUrl" | "extensions" | "targets" | "automatic"
      >
    >
  ): Promise<void>;
  /** Create a copy of `id` (project files and app data) under `newName`. */
  duplicateProject(id: string, newName: string): Promise<ProjectManifest>;
  /** Copy project content into another project collection under `newName`. */
  copyProjectToCollection(
    sourceProjectId: string,
    targetProjectCollectionId: string,
    newName: string
  ): Promise<ProjectManifest>;
  /**
   * Put a project, with its id, files and app data, in another project
   * collection, which is created if absent, in one transaction. Rejects with
   * `PROJECT_NOT_FOUND` when the project is missing or tombstoned.
   */
  moveProjectToCollection(id: string, targetProjectCollectionId: string): Promise<MovedProject>;

  /** Load the persisted project file snapshot for `id`, or `undefined` if none. */
  loadProjectFiles(id: string): Promise<ProjectFileSnapshot | undefined>;
  /**
   * Persist `snapshot` as the project file contents of `id`. The
   * `wendoo.json` entry is not persisted; that file is derived from the
   * project manifest when the project is opened.
   */
  saveProjectFiles(id: string, snapshot: ProjectFileSnapshot): Promise<void>;
  /**
   * Apply an ordered batch of changes to the stored project files of `id`.
   * Equivalent to loading the stored snapshot, applying each change in order,
   * and saving the result. Changes to the `wendoo.json` entry are not
   * persisted; that file is derived from the project manifest.
   */
  applyProjectFileChanges(id: string, changes: readonly ProjectFileChange[]): Promise<void>;

  /** Load a per-project app-data value by key. */
  loadAppData(id: string, key: string): Promise<string | undefined>;
  /** Persist a per-project app-data value. */
  saveAppData(id: string, key: string, data: string): Promise<void>;
  /** Remove a per-project app-data entry. */
  deleteAppData(id: string, key: string): Promise<void>;

  /** Read the current tab's selected project collection and project. */
  getProjectSession(): ProjectCollectionTabSession | undefined;
  /** Store or clear the current tab's selected project collection and project. */
  setProjectSession(session: ProjectCollectionTabSession | undefined): void;

  /**
   * Read the id of the project most recently opened in a project collection,
   * or `undefined` when none has been. The record survives browser restarts
   * and may name a project that has since been deleted.
   */
  getLastOpenedProject(projectCollectionId: string): string | undefined;
  /** Record `projectId` as the project most recently opened in a project collection, or clear the record. */
  setLastOpenedProject(projectCollectionId: string, projectId: string | undefined): void;
}

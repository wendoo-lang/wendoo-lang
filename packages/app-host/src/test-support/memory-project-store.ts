import {
  AppHostErrorCode,
  appHostError,
  applyProjectFileChangeToSnapshot,
  type MovedProject,
  type ProjectCollection,
  type ProjectCollectionTabSession,
  type ProjectFileChange,
  type ProjectFileSnapshot,
  type ProjectManifest,
  type ProjectStore,
  WENDOO_JSON_PATH,
} from "@wendoo/app-host";
import { INITIAL_CONTENT_VERSION } from "../project-content-version.js";

interface MemoryProjectStoreData {
  projectCollections: ProjectCollection[];
  projects: ProjectManifest[];
  projectFiles: Map<string, ProjectFileSnapshot>;
  appData: Map<string, string>;
  /** Last opened project ids keyed by project collection id. */
  lastOpenedProjects: Map<string, string>;
}

function createMemoryProjectStoreData(): MemoryProjectStoreData {
  return {
    projectCollections: [],
    projects: [],
    projectFiles: new Map(),
    appData: new Map(),
    lastOpenedProjects: new Map(),
  };
}

/** In-memory ProjectStore implementation for app-host specs. */
export class MemoryProjectStore implements ProjectStore {
  readonly keyPrefix: string;
  private readonly data: MemoryProjectStoreData;
  private projectSession: ProjectCollectionTabSession | undefined;

  constructor(keyPrefix = "test-app", data: MemoryProjectStoreData = createMemoryProjectStoreData()) {
    this.keyPrefix = keyPrefix;
    this.data = data;
  }

  /** Create another tab-scoped store instance over the same project data. */
  cloneForNewTab(): MemoryProjectStore {
    return new MemoryProjectStore(this.keyPrefix, this.data);
  }

  async getProjectCollection(projectCollectionId: string): Promise<ProjectCollection | undefined> {
    return this.data.projectCollections.find((collection) => collection.projectCollectionId === projectCollectionId);
  }

  async getOrCreateProjectCollection(projectCollectionId: string): Promise<ProjectCollection> {
    const existing = this.data.projectCollections.find(
      (collection) => collection.projectCollectionId === projectCollectionId
    );
    if (existing) return existing;
    const collection: ProjectCollection = { projectCollectionId, createdAt: Date.now() };
    this.data.projectCollections.push(collection);
    return collection;
  }

  async listProjects(projectCollectionId: string): Promise<ProjectManifest[]> {
    return this.data.projects.filter(
      (project) => project.projectCollectionId === projectCollectionId && project.deleted !== true
    );
  }

  private async requireProjectCollection(projectCollectionId: string): Promise<void> {
    if (!(await this.getProjectCollection(projectCollectionId))) {
      throw appHostError(
        AppHostErrorCode.PROJECT_COLLECTION_NOT_FOUND,
        `Project collection not found: ${projectCollectionId}`
      );
    }
  }

  async getProject(id: string): Promise<ProjectManifest | undefined> {
    return this.data.projects.find((entry) => entry.id === id && entry.deleted !== true);
  }

  async createProject(
    projectCollectionId: string,
    name: string,
    marks?: Pick<ProjectManifest, "automatic">
  ): Promise<ProjectManifest> {
    await this.requireProjectCollection(projectCollectionId);
    const manifest: ProjectManifest = {
      id: `id-${this.data.projects.length + 1}`,
      projectCollectionId,
      name,
      version: INITIAL_CONTENT_VERSION,
      description: "",
      ...(marks?.automatic ? { automatic: true } : {}),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.data.projects.push(manifest);
    return manifest;
  }

  async deleteProject(id: string): Promise<void> {
    const idx = this.data.projects.findIndex((project) => project.id === id);
    if (idx === -1) {
      throw appHostError(AppHostErrorCode.PROJECT_NOT_FOUND, `Project not found: ${id}`);
    }
    const project = this.data.projects[idx];
    if (project.deleted === true) return;
    this.data.projects[idx] = { ...project, deleted: true, updatedAt: Date.now() };
  }

  async updateProject(
    id: string,
    updates: Partial<
      Pick<
        ProjectManifest,
        "name" | "version" | "description" | "thumbnailUrl" | "extensions" | "targets" | "automatic"
      >
    >
  ): Promise<void> {
    await this.requireLiveProject(id);
    const idx = this.data.projects.findIndex((project) => project.id === id);
    this.data.projects[idx] = { ...this.data.projects[idx], ...updates, updatedAt: Date.now() };
  }

  async duplicateProject(id: string, newName: string): Promise<ProjectManifest> {
    const source = await this.getProject(id);
    if (!source) {
      throw appHostError(AppHostErrorCode.PROJECT_NOT_FOUND, `Project not found: ${id}`);
    }
    const dup = await this.createProjectFromSource(source, source.projectCollectionId, newName);
    this.copyProjectContent(id, dup.id);
    return dup;
  }

  async copyProjectToCollection(
    sourceProjectId: string,
    targetProjectCollectionId: string,
    newName: string
  ): Promise<ProjectManifest> {
    const source = await this.requireLiveProject(sourceProjectId);
    await this.requireProjectCollection(targetProjectCollectionId);
    const copy = await this.createProjectFromSource(source, targetProjectCollectionId, newName);
    this.copyProjectContent(sourceProjectId, copy.id);
    return copy;
  }

  async moveProjectToCollection(id: string, targetProjectCollectionId: string): Promise<MovedProject> {
    await this.requireLiveProject(id);
    const projectCollection = await this.getOrCreateProjectCollection(targetProjectCollectionId);
    const idx = this.data.projects.findIndex((project) => project.id === id);
    const manifest: ProjectManifest = { ...this.data.projects[idx], projectCollectionId: targetProjectCollectionId };
    this.data.projects[idx] = manifest;
    return { manifest, projectCollection };
  }

  private async createProjectFromSource(
    source: ProjectManifest,
    targetProjectCollectionId: string,
    newName: string
  ): Promise<ProjectManifest> {
    const now = Date.now();
    const manifest: ProjectManifest = {
      id: `id-${this.data.projects.length + 1}`,
      projectCollectionId: targetProjectCollectionId,
      name: newName,
      version: source.version,
      description: source.description,
      ...(source.thumbnailUrl === undefined ? {} : { thumbnailUrl: source.thumbnailUrl }),
      ...(source.extensions === undefined ? {} : { extensions: source.extensions }),
      ...(source.targets === undefined ? {} : { targets: source.targets }),
      createdAt: now,
      updatedAt: now,
    };
    this.data.projects.push(manifest);
    return manifest;
  }

  private copyProjectContent(sourceProjectId: string, targetProjectId: string): void {
    const snapshot = this.data.projectFiles.get(sourceProjectId);
    if (snapshot) this.data.projectFiles.set(targetProjectId, new Map(snapshot));
    for (const [key, value] of this.data.appData) {
      if (key.startsWith(`${sourceProjectId}:`)) {
        this.data.appData.set(`${targetProjectId}:${key.slice(sourceProjectId.length + 1)}`, value);
      }
    }
  }

  async loadProjectFiles(id: string): Promise<ProjectFileSnapshot | undefined> {
    return this.data.projectFiles.get(id);
  }

  async saveProjectFiles(id: string, snapshot: ProjectFileSnapshot): Promise<void> {
    await this.requireLiveProject(id);
    snapshot.delete(WENDOO_JSON_PATH);
    this.data.projectFiles.set(id, snapshot);
  }

  async applyProjectFileChanges(id: string, changes: readonly ProjectFileChange[]): Promise<void> {
    const snapshot = (await this.loadProjectFiles(id)) ?? new Map();
    for (const change of changes) {
      applyProjectFileChangeToSnapshot(snapshot, change);
    }
    await this.saveProjectFiles(id, snapshot);
  }

  async loadAppData(id: string, key: string): Promise<string | undefined> {
    return this.data.appData.get(`${id}:${key}`);
  }

  async saveAppData(id: string, key: string, data: string): Promise<void> {
    await this.requireLiveProject(id);
    this.data.appData.set(`${id}:${key}`, data);
  }

  async deleteAppData(id: string, key: string): Promise<void> {
    this.data.appData.delete(`${id}:${key}`);
  }

  getProjectSession(): ProjectCollectionTabSession | undefined {
    return this.projectSession;
  }

  setProjectSession(session: ProjectCollectionTabSession | undefined): void {
    this.projectSession = session;
  }

  getLastOpenedProject(projectCollectionId: string): string | undefined {
    return this.data.lastOpenedProjects.get(projectCollectionId);
  }

  setLastOpenedProject(projectCollectionId: string, projectId: string | undefined): void {
    if (projectId === undefined) {
      this.data.lastOpenedProjects.delete(projectCollectionId);
      return;
    }
    this.data.lastOpenedProjects.set(projectCollectionId, projectId);
  }

  private async requireLiveProject(id: string): Promise<ProjectManifest> {
    const project = await this.getProject(id);
    if (!project) {
      throw appHostError(AppHostErrorCode.PROJECT_NOT_FOUND, `Project not found: ${id}`);
    }
    return project;
  }
}

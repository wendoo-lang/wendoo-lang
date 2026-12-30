import {
  createIdbProjectStore,
  createJsDelivrExtensionTransport,
  createProjectFromDocument,
  createWebLocksProjectLock,
  DEFAULT_PROJECT_NAME,
  followProjectCollection,
  type ImportAppChunkResult,
  type ImportResult,
  importProjectDocument,
  type ProjectChangeReason,
  type ProjectCollectionChange,
  type ProjectFileSystem,
  ProjectManager,
  type ProjectManifest,
  readProjectDocument,
  WENDOO_JSON_PATH,
} from "@wendoo/app-host";
import {
  type AppBridgeState,
  AppEnvironmentHost,
  type BrainDiagnosticEntry,
  type BridgeSessionErrorCode,
  collectBrainErrorDiagnostics,
  collectBrainTileCompileDiagnostics,
  createFolderCompileDiagnosticsPublisher,
  createVfsAssetUrlProvider,
  type FolderHostSession,
  type UserTileMetadata,
  type VfsAssetUrlProvider,
  type WorkspaceCompileDiagnostic,
} from "@wendoo/bridge-app";
import {
  type BrainDef,
  coreModule,
  createEntropySeededRng,
  logger,
  mkActionTileId,
  type TileActionKind,
  type WendooEnvironment,
} from "@wendoo/core/app";
import { createDefaultLocalizer } from "@wendoo/core/localization";
import type { TelemetryProvider } from "@wendoo/core/telemetry";
import type { DocsTileEntry } from "@wendoo/docs";
import type { CurrentIdentity } from "@wendoo/identity";
import { isCompilerControlledPath, type Mount } from "@wendoo/ts-compiler";
import type { PrintTransport } from "@wendoo/ui";
import type { BrainEditingState } from "@wendoo/ui/brain-editor/brain-editing-state";
import type { LiveBrainEdits } from "@wendoo/ui/brain-editor/live-brain-edits";
import { type EcosimEventArgs, type EcosimEventName, trackEcosimEvent } from "@/analytics";
import { createEcosimModule } from "@/brain";
import type { Archetype } from "@/brain/actor";
import { ARCHETYPES, createArchetypeFallbackBrain } from "@/brain/archetypes";
import type { Obstacle } from "@/brain/vision";
import type { SoundBlock, Speakers } from "@/game/sound-output";
import { name as simName } from "../../package.json";
import { type AppSettings, loadAppSettings, normalizeAppSettings, persistAppSettings } from "./app-settings";
import { loadBindingToken, saveBindingToken } from "./binding-token-persistence";
import { DesiredCounts } from "./desired-counts";
import { ecosimEmbeddedExtensions } from "./ecosim-embedded-extensions";
import { ecosimApprovedCatalogEntry, ecosimLibraryCatalogMoves } from "./ecosim-extension-browser";
import { type AppChrome, appChromeForMode, connectEcosimFolderSession, isFolderHostMode } from "./folder-host-mode";
import { personOf } from "./identity";
import { projectCollectionIdOf } from "./identity-projects";
import { createLiveBrainEdits } from "./live-brain-edits";
import {
  buildEcosimExportDocument,
  OBSTACLES_KEY,
  PICTURE_KEY,
  parseObstacles,
  translateEcosimAppChunk,
} from "./project-io";
import { freeProjectName, nextProjectName } from "./project-name";
import type { ShippedExample } from "./shipped-examples";
import { seedFolderProject, starterBrainJson, starterDocument } from "./starter-project";

/**
 * Platform content mounts for the sim, applied at the workspace root. Empty:
 * the layer ambient `.d.ts` are carried by the resolved layer extensions as
 * their own extension content.
 */
const ecosimMounts: readonly Mount[] = [];

// -- AppSettings --

type AppSettingsListener = (settings: AppSettings, prev: AppSettings) => void;

// -- UiPreferences (per-project, non-portable) --

const UI_PREFS_KEY_PREFIX = `${simName}:project-ui:`;

export interface UiPreferences {
  timeScale: number;
  bridgeEnabled: boolean;
  debugEnabled: boolean;
}

const DEFAULT_UI_PREFS: UiPreferences = {
  timeScale: 1,
  bridgeEnabled: false,
  debugEnabled: false,
};

// -- Collapsed Liveliness card (global, not per-project) --

const LIVELINESS_COLLAPSED_KEY = `${simName}:liveliness-collapsed`;

function loadLivelinessCollapsed(): boolean {
  try {
    return localStorage.getItem(LIVELINESS_COLLAPSED_KEY) === "true";
  } catch {
    return false;
  }
}

function persistLivelinessCollapsed(value: boolean): void {
  try {
    localStorage.setItem(LIVELINESS_COLLAPSED_KEY, String(value));
  } catch {
    // storage full or unavailable
  }
}

// -- Collapsed Dev Panel (global, not per-project) --

const DEV_PANEL_COLLAPSED_KEY = `${simName}:dev-panel-collapsed`;

/** Whether the Dev Panel is folded: the stored choice, or true with nothing stored. */
function loadDevPanelCollapsed(): boolean {
  try {
    return localStorage.getItem(DEV_PANEL_COLLAPSED_KEY) !== "false";
  } catch {
    return true;
  }
}

function persistDevPanelCollapsed(value: boolean): void {
  try {
    localStorage.setItem(DEV_PANEL_COLLAPSED_KEY, String(value));
  } catch {
    // storage full or unavailable
  }
}

// -- Paused world of the home screen (global, not per-project) --

const HOME_WORLD_PAUSED_KEY = `${simName}:home-world-paused`;

function loadHomeWorldPaused(): boolean {
  try {
    return localStorage.getItem(HOME_WORLD_PAUSED_KEY) === "true";
  } catch {
    return false;
  }
}

function persistHomeWorldPaused(value: boolean): void {
  try {
    localStorage.setItem(HOME_WORLD_PAUSED_KEY, String(value));
  } catch {
    // storage full or unavailable
  }
}

// -- Muted sounds of the simulation (per person, not per-project) --

const SOUNDS_MUTED_KEY = `${simName}:sounds-muted`;

/** The entry holding the choice of `person`, as {@link personOf} names them, or the shared one without a person. */
function soundsMutedKey(person: string | undefined): string {
  return person === undefined ? SOUNDS_MUTED_KEY : `${SOUNDS_MUTED_KEY}:${person}`;
}

/** Whether `person` has muted the sounds: their own choice, else the shared one, else false. */
function loadSoundsMuted(person: string | undefined): boolean {
  try {
    const choice = localStorage.getItem(soundsMutedKey(person)) ?? localStorage.getItem(SOUNDS_MUTED_KEY);
    return choice === "true";
  } catch {
    return false;
  }
}

function persistSoundsMuted(person: string | undefined, value: boolean): void {
  try {
    localStorage.setItem(soundsMutedKey(person), String(value));
  } catch {
    // storage full or unavailable
  }
}

function loadUiPreferences(projectId: string): UiPreferences {
  try {
    const raw = localStorage.getItem(`${UI_PREFS_KEY_PREFIX}${projectId}`);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UiPreferences>;
      return {
        timeScale: typeof parsed.timeScale === "number" ? parsed.timeScale : DEFAULT_UI_PREFS.timeScale,
        bridgeEnabled: parsed.bridgeEnabled === true,
        debugEnabled: parsed.debugEnabled === true,
      };
    }
  } catch {
    // corrupted data -- fall through to defaults
  }
  return { ...DEFAULT_UI_PREFS };
}

function persistUiPreferences(projectId: string, prefs: UiPreferences): void {
  try {
    localStorage.setItem(`${UI_PREFS_KEY_PREFIX}${projectId}`, JSON.stringify(prefs));
  } catch {
    // storage full or unavailable
  }
}

/** Project data an external `wendoo.json` edit changed, for the running scene to apply. */
export interface ExternalProjectDataChange {
  /** Archetypes whose stored brain the edit changed or removed. */
  readonly brains: readonly Archetype[];
  /** Whether the edit changed the stored obstacles. */
  readonly obstaclesChanged: boolean;
}

/** Options for {@link EcosimEnvironmentStore.create}. */
export interface EcosimEnvironmentStoreOptions {
  /** The provider the environment reports usage events through; omitted, events go nowhere. */
  readonly telemetry?: TelemetryProvider;
  /**
   * Who is signed in to the app, whose projects and mute choice the store
   * follows. Omitted, and in folder host mode, the store keeps to the shared ones.
   */
  readonly identity?: CurrentIdentity;
}

/** What the app shows: the home screen with the projects to choose from, or the open project. */
export type AppView = "home" | "project";

function sameObstacles(a: readonly Obstacle[] | undefined, b: readonly Obstacle[] | undefined): boolean {
  return JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
}

export class EcosimEnvironmentStore {
  readonly host: AppEnvironmentHost;
  /** The open project's brains as the editor edits them. */
  readonly brainEdits: LiveBrainEdits<Archetype>;

  userTileDocEntries: DocsTileEntry[] = [];

  private _appSettings: AppSettings = loadAppSettings();
  private readonly _appSettingsListeners = new Set<AppSettingsListener>();

  private _uiPreferences: UiPreferences = { ...DEFAULT_UI_PREFS };
  private readonly _uiPreferencesListeners = new Set<() => void>();
  private _livelinessCollapsed: boolean = loadLivelinessCollapsed();
  private _devPanelCollapsed: boolean = loadDevPanelCollapsed();
  private _homeWorldPaused: boolean = loadHomeWorldPaused();
  private _soundsMuted: boolean;
  private readonly _soundsMutedListeners = new Set<() => void>();
  private readonly _stopFollowingSoundsMuted: (() => void) | undefined;
  private _speakers: Speakers | undefined;
  private readonly _soundBlockListeners = new Set<() => void>();

  private readonly _desiredCounts: DesiredCounts;
  /** The creature whose brain the editor last showed, by the id of its project. */
  private readonly _lastShownBrains = new Map<string, Archetype>();

  private _obstacles: Obstacle[] | undefined;
  /** The project {@link _obstacles} was loaded from. */
  private _obstaclesProjectId: string | undefined;
  private _projectDataReloadPromise: Promise<void> = Promise.resolve();
  private _takePicture: (() => string | undefined) | undefined;

  private _view: AppView = "home";
  private readonly _viewListeners = new Set<() => void>();
  private _stopWatchingFiles: (() => void) | undefined;
  private readonly _vfsAssetUrlProvider: VfsAssetUrlProvider;
  private readonly _folderSession: FolderHostSession | undefined;
  private readonly _identity: CurrentIdentity | undefined;
  private _stopFollowingIdentity: (() => void) | undefined;
  private readonly _projectCollectionChangeListeners = new Set<(change: ProjectCollectionChange) => void>();
  private readonly _chrome: AppChrome;
  private readonly _printTransport: PrintTransport | undefined;
  private readonly _externalProjectDataListeners = new Set<(change: ExternalProjectDataChange) => void>();

  private constructor(
    host: AppEnvironmentHost,
    folderSession: FolderHostSession | undefined,
    identity: CurrentIdentity | undefined
  ) {
    this.host = host;
    this._identity = identity;
    let person = personOf(identity?.profile());
    this._soundsMuted = loadSoundsMuted(person);
    this._stopFollowingSoundsMuted = identity?.subscribe(() => {
      const next = personOf(identity.profile());
      if (next === person) return;
      person = next;
      this.setSoundsMuted(loadSoundsMuted(person));
    });
    this._desiredCounts = new DesiredCounts(host);
    this.brainEdits = createLiveBrainEdits(host, {
      onFirstShown: (archetype) => this.track("brain.edit", { archetype }),
      onFirstStored: (archetype) => this.track("brain.submit", { archetype }),
    });
    this._folderSession = folderSession;
    this._chrome = appChromeForMode(folderSession !== undefined);
    this._printTransport = folderSession
      ? (html) => {
          void folderSession.openExternalDocument(html);
        }
      : undefined;
    this._vfsAssetUrlProvider = createVfsAssetUrlProvider({
      getProjectFileSystem: () => (this.host.activeProjectManifest ? this.host.servedProjectFileSystem : undefined),
      getVfsRevision: () => this.host.getVfsRevisionSnapshot(),
    });

    this.host.onProjectUnloading(() => {
      this._stopWatchingFiles?.();
      this._stopWatchingFiles = undefined;
      this.setUiPreferences({ ...DEFAULT_UI_PREFS });
      this._obstacles = undefined;
      this.userTileDocEntries = [];
    });
    this.host.onProjectLoaded(() => {
      // Only a page load reconnects the bridge a project was left with.
      this.takeUpProject({ bridgeEnabled: false });
    });
    this.host.projectManager.onActiveProjectChange((project) => {
      if (!project) this.setView("home");
    });
    if (folderSession) {
      this.host.onCompilerControlledFilesChanged(() => {
        this.publishCompilerControlledFiles();
      });
    }
  }

  /**
   * Read what this store holds of the project just loaded, and show the project
   * once that is done. `overrides` stand in place of its stored preferences.
   */
  private takeUpProject(overrides: Partial<UiPreferences> = {}): void {
    const { id } = this.host.projectManager.activeProject!.manifest;
    this.setUiPreferences({ ...loadUiPreferences(id), ...overrides });
    this._stopWatchingFiles = this.projectFileSystem.onLocalChange(() => this.bumpVfsRevision());
    this.bumpVfsRevision();
    this._projectDataReloadPromise = this.reloadProjectData().then(() => {
      if (this.host.activeProjectManifest?.id === id) this.setView("project");
    });
  }

  private setView(view: AppView): void {
    if (view === this._view) {
      return;
    }
    this._view = view;
    for (const listener of this._viewListeners) {
      listener();
    }
  }

  /**
   * What to show now, for `useSyncExternalStore`. `project` from when a project
   * and its app data have loaded until none is open any more, so it stays while
   * one project takes the place of another.
   */
  getView = (): AppView => {
    return this._view;
  };

  /** Subscribe to {@link getView}. Returns an unsubscribe function. */
  subscribeToView = (listener: () => void): (() => void) => {
    this._viewListeners.add(listener);
    return () => {
      this._viewListeners.delete(listener);
    };
  };

  private async reloadProjectData(): Promise<void> {
    await Promise.all([this._desiredCounts.reload(), this.reloadObstaclesFromProject()]);
  }

  /**
   * Resolves once the most recent project-load reload of cached app data
   * (desired counts, obstacles) has finished. Consumers that depend on
   * cached project data after a project switch should await this before
   * reading {@link getObstacles} or {@link getDesiredCounts}.
   */
  waitForProjectDataReload(): Promise<void> {
    return this._projectDataReloadPromise;
  }

  private async reloadObstaclesFromProject(): Promise<void> {
    const projectId = this.host.projectManager.activeProject?.manifest.id;
    let next: Obstacle[] | undefined;
    try {
      const raw = await this.host.projectManager.loadAppData(OBSTACLES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        next = parseObstacles(parsed);
      }
    } catch {
      // corrupted or missing data -- the scene has no obstacles
    }
    this._obstacles = next;
    this._obstaclesProjectId = projectId;
  }

  /**
   * Creates the store. In folder host mode it first opens the folder session
   * and backs the project with the host's workspace folder; otherwise the
   * project lives in IndexedDB. `options.telemetry` becomes the environment's
   * telemetry provider; omitted, the environment's do-nothing provider
   * applies. Rejects with `FolderSessionError` when the folder host refuses
   * the session.
   */
  static async create(options: EcosimEnvironmentStoreOptions = {}): Promise<EcosimEnvironmentStore> {
    const appSettings = loadAppSettings();
    const folderSession = isFolderHostMode() ? await connectEcosimFolderSession() : undefined;
    const publishFolderDiagnostics = folderSession ? createFolderCompileDiagnosticsPublisher(folderSession) : undefined;
    const projectStore = folderSession ? folderSession.store : await createIdbProjectStore(simName);
    let instanceRef: EcosimEnvironmentStore | undefined;
    const host = new AppEnvironmentHost({
      projectManager: new ProjectManager(projectStore, {
        filesystemOptions: {
          shouldExclude: (path) => isCompilerControlledPath(path, ecosimMounts),
        },
        ...(folderSession ? {} : { lock: createWebLocksProjectLock(simName), allowsNoProject: true }),
      }),
      modules: [coreModule(), createEcosimModule()],
      localizer: createDefaultLocalizer(),
      telemetry: options.telemetry,
      mounts: ecosimMounts,
      embeddedExtensions: ecosimEmbeddedExtensions,
      extensionFetchTransport: createJsDelivrExtensionTransport(),
      catalogMoves: ecosimLibraryCatalogMoves,
      approvedCatalogEntry: ecosimApprovedCatalogEntry,
      ...(folderSession ? {} : { bridgeUrl: appSettings.vscodeBridgeUrl }),
      loadBindingToken,
      saveBindingToken,
      rng: createEntropySeededRng(),
      onDidCompile: (result, tileResult) => {
        if (tileResult && instanceRef) {
          instanceRef.userTileDocEntries = buildDocEntries(tileResult.metadata);
        }
        publishFolderDiagnostics?.(result.files);
      },
    });
    const instance = new EcosimEnvironmentStore(host, folderSession, folderSession ? undefined : options.identity);
    instanceRef = instance;
    instance._appSettings = appSettings;
    return instance;
  }

  get env(): WendooEnvironment {
    return this.host.env;
  }

  /** Report the analytics event `name` with its catalog properties through the environment's telemetry. */
  track<N extends EcosimEventName>(name: N, ...props: EcosimEventArgs<N>): void {
    trackEcosimEvent(this.env.telemetry, name, ...props);
  }

  get projectManager(): ProjectManager {
    return this.host.projectManager;
  }

  get projectFileSystem(): ProjectFileSystem {
    return this.host.projectFileSystem;
  }

  get servedProjectFileSystem(): ProjectFileSystem {
    return this.host.servedProjectFileSystem;
  }

  get activeProjectManifest(): ProjectManifest | undefined {
    return this.host.activeProjectManifest;
  }

  /**
   * Opens the project this tab had open before a reload, when it is among those
   * of whoever is signed in, and follows changes of who that is. In folder host
   * mode it opens the workspace folder's project, first giving one that holds no
   * brains, counts or obstacles those of the starter project, applies each change
   * the host observes in the folder and publishes the generated project files to
   * the host.
   * A page that shows no project does not call it.
   */
  async initialize(): Promise<void> {
    if (this._folderSession) {
      await seedFolderProject(this._folderSession.store, this._folderSession.projectId);
    }
    await this.host.initialize(DEFAULT_PROJECT_NAME, projectCollectionIdOf(this._identity?.profile()));
    if (this.host.activeProjectManifest) {
      this.takeUpProject();
      await this._projectDataReloadPromise;
      this.host.initBridge();
    }
    if (this._folderSession) {
      this._folderSession.onExternalChange((change) => {
        this.host.applyExternalProjectFileChange(change);
        if (change.action === "write" && change.path === WENDOO_JSON_PATH) {
          void this.refreshFromExternalManifest();
        }
      });
      this.publishCompilerControlledFiles();
      return;
    }
    this.onAppSettingsChange((settings, prev) => {
      if (settings.vscodeBridgeUrl !== prev.vscodeBridgeUrl) {
        this.host.updateBridgeUrl(settings.vscodeBridgeUrl);
      }
    });
    const identity = this._identity;
    if (identity) {
      this._stopFollowingIdentity = followProjectCollection(this.host.projectManager, {
        collectionId: () => projectCollectionIdOf(identity.profile()),
        subscribe: identity.subscribe,
        savePending: async () => {
          await Promise.all([this.saveProjectPicture(), this._desiredCounts.flush()]);
        },
        onChange: (change) => {
          for (const listener of this._projectCollectionChangeListeners) {
            listener(change);
          }
        },
      });
    }
  }

  /** Subscribe to what becomes of the open project as a person signs in or out. Returns an unsubscribe function. */
  onProjectCollectionChange(listener: (change: ProjectCollectionChange) => void): () => void {
    this._projectCollectionChangeListeners.add(listener);
    return () => {
      this._projectCollectionChangeListeners.delete(listener);
    };
  }

  /**
   * The id of the project collection the home screen offers, for
   * `useSyncExternalStore`: the active one, or `undefined` until the active one
   * is that of whoever is signed in.
   */
  getHomeCollectionId = (): string | undefined => {
    const active = this.projectManager.activeProjectCollection?.projectCollectionId;
    return active === projectCollectionIdOf(this._identity?.profile()) ? active : undefined;
  };

  /** Subscribe to {@link getHomeCollectionId}. Returns an unsubscribe function. */
  subscribeToHomeCollection = (listener: () => void): (() => void) => {
    const unsubProjects = this.projectManager.onProjectListChange(listener);
    const unsubIdentity = this._identity?.subscribe(listener);
    return () => {
      unsubProjects();
      unsubIdentity?.();
    };
  };

  /** Visibility of the app's top-level chrome sections for the current mode. */
  get chrome(): AppChrome {
    return this._chrome;
  }

  /**
   * Print sink for the current mode: a transport routing the printable
   * document to the host in folder mode, or undefined in browser mode (where
   * printing uses `window.print()`).
   */
  get printTransport(): PrintTransport | undefined {
    return this._printTransport;
  }

  /**
   * Registers a listener fired after an external `wendoo.json` edit has been
   * applied to the store: the brain cache and the desired counts and
   * obstacles are current when it runs. Fires only when the edit changed a
   * brain or the obstacles. Returns an unsubscribe function.
   */
  onExternalProjectDataChange(listener: (change: ExternalProjectDataChange) => void): () => void {
    this._externalProjectDataListeners.add(listener);
    return () => {
      this._externalProjectDataListeners.delete(listener);
    };
  }

  /**
   * Save the project changes still waiting out a save delay: brains, project
   * files and population counts. Resolves when the writes settle and does not
   * reject when one fails.
   */
  async flushPendingSaves(): Promise<void> {
    await Promise.all([this.brainEdits.flush(), this._desiredCounts.flush(), this.host.projectManager.flushAutoSave()]);
  }

  /** Start saving pending changes, then release the host resources owned by this store. */
  dispose(): void {
    void this._desiredCounts.flush();
    void this.brainEdits.flush();
    this._stopFollowingIdentity?.();
    this._stopFollowingSoundsMuted?.();
    this._folderSession?.dispose();
    this.host.dispose();
  }

  /**
   * Publishes the compiler-controlled file set and the installed
   * fetched-extension provenance to the folder-session host. A no-op outside
   * a folder session or before the compiler is wired.
   */
  private publishCompilerControlledFiles(): void {
    if (!this._folderSession) {
      return;
    }
    const files = this.host.getCompilerControlledFiles();
    if (!files) {
      return;
    }
    this._folderSession.publishCompilerControlledFiles(files, this.host.getInstalledExtensionMetadata());
  }

  /**
   * Applies an external `wendoo.json` edit to the live app state: the brain
   * cache reconciles against the stored brains, an archetype whose brain the
   * edit removed gets an empty one, the editing states take the new brains up,
   * the desired counts and obstacles reload (desired-count listeners fire), and
   * the external project-data listeners hear which brains and whether the
   * obstacles changed.
   */
  private async refreshFromExternalManifest(): Promise<void> {
    const { changed, removed } = await this.host.reconcileBrainsFromStore();
    const isArchetype = (key: string): key is Archetype => key in ARCHETYPES;
    const brains = [...changed, ...removed].filter(isArchetype);
    for (const archetype of removed.filter(isArchetype)) {
      this.saveBrainForArchetype(archetype, createArchetypeFallbackBrain(this.env, archetype)).catch((error) => {
        logger.error(`[ecosim] saving an empty ${archetype} brain failed`, error);
      });
    }
    for (const archetype of brains) {
      this.brainEdits.replaceFromOutside(archetype, this.host.getCachedBrain(archetype) as BrainDef);
    }
    const obstaclesBefore = this._obstacles;
    await this.reloadProjectData();
    const obstaclesChanged = !sameObstacles(obstaclesBefore, this._obstacles);
    if (brains.length === 0 && !obstaclesChanged) {
      return;
    }
    for (const listener of this._externalProjectDataListeners) {
      listener({ brains, obstaclesChanged });
    }
  }

  // -- Brain Persistence (archetype-typed wrappers) --

  async saveBrainForArchetype(archetype: Archetype, brainDef: BrainDef): Promise<void> {
    await this.host.saveBrainForKey(archetype, brainDef);
  }

  async loadBrainFromProject(archetype: Archetype): Promise<BrainDef | undefined> {
    return this.host.loadBrainFromProject(archetype) as Promise<BrainDef | undefined>;
  }

  /** A new copy of the starter project's brain for `archetype`, or undefined while no project is open. */
  getDefaultBrain(archetype: Archetype): BrainDef | undefined {
    const projectId = this.activeProjectManifest?.id;
    return projectId === undefined
      ? undefined
      : (this.env.deserializeBrainJsonFromPlain(starterBrainJson(archetype), projectId) as BrainDef);
  }

  /** Subscribes to brain-diagnostics revision changes for `useSyncExternalStore`. Returns an unsubscribe function. */
  subscribeToBrainDiagnostics = (listener: () => void): (() => void) => {
    return this.host.subscribeToBrainDiagnostics(listener);
  };

  /** Snapshot of the current brain-diagnostics revision for `useSyncExternalStore`. */
  getBrainDiagnosticsRevision = (): number => {
    return this.host.getBrainDiagnosticsRevision();
  };

  /** Subscribes to workspace-compile diagnostic changes for `useSyncExternalStore`. Returns an unsubscribe function. */
  subscribeToCompileDiagnostics = (listener: () => void): (() => void) => {
    return this.host.subscribeToCompileDiagnostics(listener);
  };

  /** Snapshot of the latest workspace compile's diagnostics for `useSyncExternalStore`; empty when clean. */
  getCompileDiagnosticsSnapshot = (): readonly WorkspaceCompileDiagnostic[] => {
    return this.host.getCompileDiagnosticsSnapshot();
  };

  /**
   * The state to edit the brain of `archetype` in, for an editor that opens on it
   * or turns to it. Undefined while the project holds no such brain.
   */
  showBrain(archetype: Archetype): BrainEditingState | undefined {
    const state = this.brainEdits.open(archetype);
    const projectId = this.activeProjectManifest?.id;
    if (state && projectId) this._lastShownBrains.set(projectId, archetype);
    return state;
  }

  /** The creature whose brain the editor last showed in the open project, and the herbivore where it has shown none. */
  getLastShownBrain(): Archetype {
    return this._lastShownBrains.get(this.activeProjectManifest?.id ?? "") ?? "herbivore";
  }

  /**
   * The verbatim error diagnostics an archetype brain surfaces: the stored
   * per-rule typecheck errors, followed by the compile diagnostics of any
   * broken user tile the brain uses (deduplicated per distinct tile key).
   * Empty when the brain is not cached or is clean.
   */
  getBrainDiagnostics(archetype: Archetype): readonly BrainDiagnosticEntry[] {
    const brain = this.host.getCachedBrain(archetype);
    if (!brain) {
      return [];
    }
    return [
      ...collectBrainErrorDiagnostics(brain),
      ...collectBrainTileCompileDiagnostics(brain, (key) => this.host.getTileCompileDiagnostics(key)),
    ];
  }

  // -- Project metadata --

  /** Rename or describe the open project. */
  async updateProjectMetadata(updates: Partial<Pick<ProjectManifest, "name" | "description">>): Promise<void> {
    await this.host.updateProjectMetadata(updates);
  }

  // -- Project lifecycle (delegate) --

  /** Subscribe to the open project's unload; the listener is told why it closes. */
  onProjectUnloading(listener: (reason: ProjectChangeReason) => void): () => void {
    return this.host.onProjectUnloading(listener);
  }

  /** Subscribe to each project load after the page's first; the listener is told why the project opened. */
  onProjectLoaded(listener: (reason: ProjectChangeReason) => void): () => void {
    return this.host.onProjectLoaded(listener);
  }

  // -- Project switching / creation --

  // Each of these resolves once the project it opens is shown.

  /** Create a copy of the starter project under the next free name and open it. */
  async createProject(): Promise<void> {
    await this.openCopyOfDocument(starterDocument, (_, taken) => nextProjectName(taken));
  }

  /** Create a copy of a shipped example, named as the example or by the next free number after it, and open it. */
  async openCopyOfExample({ document }: ShippedExample): Promise<void> {
    await this.openCopyOfDocument(document, freeProjectName);
  }

  /**
   * Create a project from the text of a shipped document and open it.
   * `nameOf` names it, from the document's name and the names already taken.
   */
  private async openCopyOfDocument(
    document: string,
    nameOf: (documentName: string, taken: readonly string[]) => string
  ): Promise<void> {
    const taken = (await this.projectManager.listProjects()).map((project) => project.name);
    const { content } = readProjectDocument(document, simName);
    const { projectId, diagnostics } = await createProjectFromDocument(document, simName, this.projectManager, {
      name: nameOf(content?.name ?? "", taken),
      appChunkCallback: translateEcosimAppChunk,
    });
    if (projectId === undefined) {
      throw new Error(`the shipped project was not created: ${diagnostics[0]?.message}`);
    }
    await this.switchProject(projectId);
  }

  /** Open a project of the active project collection. */
  async switchProject(id: string): Promise<void> {
    await this.host.switchProject(id);
    await this._projectDataReloadPromise;
  }

  /** Copy a project of another project collection into the active one, under `name`, and open the copy. */
  async openCopyOfProject(id: string, name: string): Promise<void> {
    const { projectCollectionId } = this.host.projectManager.activeProjectCollection!;
    const copy = await this.host.projectManager.copyProjectToCollection(id, projectCollectionId, name);
    await this.switchProject(copy.id);
  }

  /** Save and close the open project. Rejects, with the project still open, when it cannot be saved. */
  async closeProject(): Promise<void> {
    await this.host.closeProject();
  }

  /** Delete a project that is not open, with its picture. */
  async deleteProject(id: string): Promise<void> {
    await this.projectManager.delete(id);
    try {
      await this.projectManager.deleteAppData(PICTURE_KEY, id);
    } catch (error) {
      logger.error("[ecosim] deleting the picture of a deleted project failed", error);
    }
  }

  // -- Project pictures --

  /**
   * Set how a picture of the open project's world is taken: `take` returns it as
   * a data URL, or undefined when there is nothing to show. Returns the function
   * that withdraws `take`.
   */
  setPictureSource(take: () => string | undefined): () => void {
    this._takePicture = take;
    return () => {
      if (this._takePicture === take) this._takePicture = undefined;
    };
  }

  /**
   * Take a picture of the open project's world and store it with the project.
   * The picture is taken, and its write handed to the project store, before this
   * method returns. With nothing to show, the stored picture stays. Does nothing
   * in folder host mode. Resolves when the write settles; a failure is logged
   * and does not reject.
   */
  async saveProjectPicture(): Promise<void> {
    if (this._folderSession) return;
    try {
      const picture = this._takePicture?.();
      if (picture !== undefined) await this.projectManager.saveAppData(PICTURE_KEY, picture);
    } catch (error) {
      logger.error("[ecosim] saving the project's picture failed", error);
    }
  }

  /** The stored picture of a project, open or not, as a data URL; undefined when it has none or it cannot be read. */
  async loadProjectPicture(id: string): Promise<string | undefined> {
    try {
      return await this.projectManager.loadAppData(PICTURE_KEY, id);
    } catch (error) {
      logger.error("[ecosim] loading a project's picture failed", error);
      return undefined;
    }
  }

  // -- Project export / import --

  /**
   * The open project as the text of a `.wendoo` file, the edits still waiting
   * included. Rejects when those could not be saved.
   */
  async exportProject(): Promise<string> {
    if (!(await this.brainEdits.flush())) {
      throw new Error("the edited brains could not be saved, so an export would lack them");
    }
    return buildEcosimExportDocument(this.host.projectManager, this.getDesiredCounts(), this._obstacles);
  }

  async importProject(file: File): Promise<ImportResult> {
    return importProjectDocument(file, simName, this.host.projectManager, {
      appChunkCallback: translateEcosimAppChunk,
    });
  }

  async loadAppData(key: string): Promise<string | undefined> {
    return this.host.projectManager.loadAppData(key);
  }

  flushPendingBrainRebuilds(): void {
    this.host.flushPendingBrainRebuilds();
  }

  // -- Doc / VFS revision (delegate) --

  get docRevision(): number {
    return this.host.docRevision;
  }

  bumpDocRevision(): void {
    this.host.bumpDocRevision();
  }

  bumpVfsRevision(): void {
    this.host.bumpVfsRevision();
  }

  subscribeToDocRevision = (listener: () => void): (() => void) => {
    return this.host.subscribeToDocRevision(listener);
  };

  getDocRevisionSnapshot = (): number => {
    return this.host.getDocRevisionSnapshot();
  };

  subscribeToVfsRevision = (listener: () => void): (() => void) => {
    return this.host.subscribeToVfsRevision(listener);
  };

  getVfsRevisionSnapshot = (): number => {
    return this.host.getVfsRevisionSnapshot();
  };

  /**
   * Resolves a compiler-minted `/vfs/<path>` asset URL to an object URL over
   * the served project file system, cached per VFS revision. Other URLs pass
   * through unchanged.
   */
  resolveVfsAssetUrl(url: string): string {
    return this._vfsAssetUrlProvider.resolveAssetUrl(url);
  }

  // -- App Settings (sim-specific) --

  getAppSettings(): AppSettings {
    return this._appSettings;
  }

  updateAppSettings(patch: Partial<AppSettings>): void {
    const prev = this._appSettings;
    this._appSettings = normalizeAppSettings({ ...this._appSettings, ...patch });
    persistAppSettings(this._appSettings);
    for (const fn of this._appSettingsListeners) {
      fn(this._appSettings, prev);
    }
  }

  onAppSettingsChange(fn: AppSettingsListener): () => void {
    this._appSettingsListeners.add(fn);
    return () => {
      this._appSettingsListeners.delete(fn);
    };
  }

  // -- UI Preferences (sim-specific) --

  getUiPreferences(): UiPreferences {
    return this._uiPreferences;
  }

  /** Subscribe to {@link getUiPreferences}, for `useSyncExternalStore`. Returns an unsubscribe function. */
  subscribeToUiPreferences = (listener: () => void): (() => void) => {
    this._uiPreferencesListeners.add(listener);
    return () => {
      this._uiPreferencesListeners.delete(listener);
    };
  };

  private setUiPreferences(prefs: UiPreferences): void {
    this._uiPreferences = prefs;
    for (const listener of this._uiPreferencesListeners) {
      listener();
    }
  }

  updateUiPreferences(patch: Partial<UiPreferences>): void {
    this.setUiPreferences({ ...this._uiPreferences, ...patch });
    const projectId = this.host.projectManager.activeProject?.manifest.id;
    if (projectId) {
      persistUiPreferences(projectId, this._uiPreferences);
    }
  }

  // -- Collapsed Liveliness card (global) --

  getLivelinessCollapsed(): boolean {
    return this._livelinessCollapsed;
  }

  updateLivelinessCollapsed(value: boolean): void {
    this._livelinessCollapsed = value;
    persistLivelinessCollapsed(value);
  }

  // -- Collapsed Dev Panel (global) --

  getDevPanelCollapsed(): boolean {
    return this._devPanelCollapsed;
  }

  updateDevPanelCollapsed(value: boolean): void {
    this._devPanelCollapsed = value;
    persistDevPanelCollapsed(value);
  }

  // -- Paused world of the home screen (global) --

  getHomeWorldPaused(): boolean {
    return this._homeWorldPaused;
  }

  updateHomeWorldPaused(value: boolean): void {
    this._homeWorldPaused = value;
    persistHomeWorldPaused(value);
  }

  // -- Muted sounds of the simulation (per person) --

  /** Whether the person signed in, or whoever uses the browser while nobody is, has muted the sounds. */
  getSoundsMuted = (): boolean => {
    return this._soundsMuted;
  };

  /** Subscribe to {@link getSoundsMuted}, which a sign-in or sign-out changes too. Returns an unsubscribe function. */
  subscribeToSoundsMuted = (listener: () => void): (() => void) => {
    this._soundsMutedListeners.add(listener);
    return () => {
      this._soundsMutedListeners.delete(listener);
    };
  };

  private setSoundsMuted(value: boolean): void {
    this._soundsMuted = value;
    for (const listener of this._soundsMutedListeners) {
      listener();
    }
  }

  /** Mute the sounds or turn them on, and keep that as the choice of the person signed in, or as the shared one. */
  updateSoundsMuted(value: boolean): void {
    persistSoundsMuted(personOf(this._identity?.profile()), value);
    this.setSoundsMuted(value);
  }

  // -- Speakers of the running game --

  /** Set the speakers the open project's game plays on. Returns the function that withdraws them. */
  setSpeakers(speakers: Speakers): () => void {
    const tell = () => {
      for (const listener of this._soundBlockListeners) {
        listener();
      }
    };
    this._speakers = speakers;
    const unsubscribe = speakers.subscribe(tell);
    tell();
    return () => {
      unsubscribe();
      if (this._speakers !== speakers) return;
      this._speakers = undefined;
      tell();
    };
  }

  /** Whether the browser blocks the game's sounds, for `useSyncExternalStore`. `none` without a game. */
  getSoundBlock = (): SoundBlock => {
    return this._speakers?.block ?? "none";
  };

  /** Subscribe to {@link getSoundBlock}. Returns an unsubscribe function. */
  subscribeToSoundBlock = (listener: () => void): (() => void) => {
    this._soundBlockListeners.add(listener);
    return () => {
      this._soundBlockListeners.delete(listener);
    };
  };

  // -- Desired population counts (per-project) --

  getDesiredCounts(): Record<Archetype, number> {
    return this._desiredCounts.get();
  }

  setDesiredCount(archetype: Archetype, count: number): void {
    this._desiredCounts.set(archetype, count);
  }

  onDesiredCountsReloaded(listener: () => void): () => void {
    return this._desiredCounts.onReloaded(listener);
  }

  // -- Obstacles (per-project) --

  /** The open project's obstacles, empty when it has none. */
  getObstacles(): readonly Obstacle[] {
    return this._obstacles ?? [];
  }

  setObstacles(obstacles: ReadonlyArray<Obstacle>): void {
    const next = obstacles.map((o) => ({
      x: o.x,
      y: o.y,
      width: o.width,
      height: o.height,
      ...(o.rotation !== undefined ? { rotation: o.rotation } : {}),
    }));
    this._obstacles = next;
    void this.host.projectManager.saveAppData(OBSTACLES_KEY, JSON.stringify(next), this._obstaclesProjectId);
  }

  // -- Bridge (delegate) --

  connectBridge(): void {
    this.host.connectBridge();
  }

  /**
   * Ends the bridge's session on purpose -- VS Code is told it ended -- and
   * discards the bridge, so the next connect presents whatever binding token
   * is persisted then.
   */
  endBridge(): void {
    this.host.endBridge();
  }

  subscribeToBridgeStatus = (listener: () => void): (() => void) => {
    return this.host.subscribeToBridgeStatus(listener);
  };

  getBridgeStatusSnapshot = (): AppBridgeState => {
    return this.host.getBridgeStatusSnapshot();
  };

  subscribeToBridgeJoinCode = (listener: () => void): (() => void) => {
    return this.host.subscribeToBridgeJoinCode(listener);
  };

  getBridgeJoinCodeSnapshot = (): string | undefined => {
    return this.host.getBridgeJoinCodeSnapshot();
  };

  subscribeToBridgeErrorCode = (listener: () => void): (() => void) => {
    return this.host.subscribeToBridgeErrorCode(listener);
  };

  /** Stable code of the failure that ended the bridge's latest connection, or undefined when none did. */
  getBridgeErrorCodeSnapshot = (): BridgeSessionErrorCode | undefined => {
    return this.host.getBridgeErrorCodeSnapshot();
  };

  subscribeToBridgePaired = (listener: () => void): (() => void) => {
    return this.host.subscribeToBridgePaired(listener);
  };

  /** Whether the bridge's session is connected with VS Code: welcomed, and VS Code not away since. */
  getBridgePairedSnapshot = (): boolean => {
    return this.host.getBridgePairedSnapshot();
  };
}

/** Docs category label for each tile-bearing user-action kind. */
const kUserTileDocCategories: Record<TileActionKind, string> = {
  sensor: "Sensors",
  actuator: "Actuators",
  shaper: "Shapers",
};

function buildDocEntries(metadata: readonly UserTileMetadata[]): DocsTileEntry[] {
  const entries: DocsTileEntry[] = [];
  for (const entry of metadata) {
    entries.push({
      tileId: mkActionTileId(entry.kind, entry.key),
      tags: entry.tags ? [...entry.tags] : [],
      category: kUserTileDocCategories[entry.kind],
      content: entry.docsMarkdown ?? "",
    });
  }
  return entries;
}

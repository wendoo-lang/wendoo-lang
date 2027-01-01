import type {
  ActiveProject,
  ApprovedCatalogEntryLookup,
  ExtensionAddInputResolution,
  ExtensionCatalogMoves,
  ExtensionFetchResult,
  ExtensionFetchTransport,
  ExtensionUpdateApplication,
  ExtensionUpdateCheck,
  ProjectChangeReason,
  ProjectFileSystem,
  ProjectManifest,
  UnstableDependency,
} from "@wendoo/app-host";
import {
  AppHostError,
  AppHostErrorCode,
  appHostError,
  applyCatalogMove,
  checkExtensionReferenceUpdate,
  collectUnstableDependencies,
  diffWendooJsonToManifest,
  ExtensionFetchErrorCode,
  type FileContent,
  fetchExtensionSnapshot,
  fileContentText,
  highestListedRelease,
  type ProjectManager,
  parseCatalogMoveReference,
  parseExtensionAddInput,
  parseExtensionReference,
  parseProjectContentManifest,
  resolveExtensionAddInput,
  syncManifestToWendooJson,
  WENDOO_JSON_PATH,
} from "@wendoo/app-host";
import type { BridgeSessionErrorCode, FolderInstalledExtensionMetadata } from "@wendoo/bridge-protocol";
import type { IBrainDef, WendooEnvironment, WendooModule } from "@wendoo/core/app";
import {
  createWendooEnvironment,
  Dict,
  encodePersistedBrainJson,
  List,
  logger,
  renameBrainNamespaces,
} from "@wendoo/core/app";
import type { PersistedBrainJson } from "@wendoo/core/brain/model";
import type { Localizer } from "@wendoo/core/localization";
import type { ActionKey, IRngServices, ProfileNumerics } from "@wendoo/core/runtime";
import type { TelemetryProvider } from "@wendoo/core/telemetry";
import type { Mount, WorkspaceCompileResult, WorkspaceDiagnosticEntry } from "@wendoo/ts-compiler";
import type { AppBridge, AppBridgeState, ProjectFileChange } from "./app-bridge.js";
import type { BridgeProjectHandle, ProjectCompilerHandle } from "./compilation.js";
import { augmentProjectFileSystem, createBridgeProject, createProjectCompiler } from "./compilation.js";
import type {
  EmbeddedExtension,
  ExtensionResolutionWarning,
  FetchedExtensionContentMap,
  ResolvedExtensions,
} from "./embedded-extensions.js";
import {
  CatalogMoveWarningCode,
  createCatalogMoveVersionLookup,
  ExtensionResolutionCycleError,
  resolveProjectExtensions,
} from "./embedded-extensions.js";
import type { ExtensionCatalogEntry, ExtensionFetchFailures } from "./extension-catalog.js";
import type {
  ExtensionFetchClosureResult,
  ExtensionInstallReport,
  ProjectDiagnosticsState,
} from "./extension-install.js";
import {
  collectExtensionFetchClosure,
  diffProjectDiagnostics,
  floatingPinsFromSnapshots,
  movedClosureHasMissingContent,
  typecheckBrainProblems,
} from "./extension-install.js";
import type { ExtensionInstallLogEvent } from "./extension-install-log.js";
import {
  appendExtensionInstallLog,
  EXTENSION_INSTALL_LOG_APP_DATA_KEY,
  parseExtensionInstallLog,
} from "./extension-install-log.js";
import type { InstalledExtensionSnapshot, InstalledExtensionSnapshots } from "./fetched-extension-snapshots.js";
import {
  decodeInstalledSnapshotFiles,
  fetchedContentFromSnapshots,
  INSTALLED_EXTENSIONS_APP_DATA_KEY,
  installedExtensionMetadataFromSnapshots,
  parseInstalledExtensionSnapshots,
  serializeInstalledExtensionSnapshots,
} from "./fetched-extension-snapshots.js";
import type { ExtensionEventSource, ExtensionEventTrigger } from "./host-events.js";
import { trackHostEvent } from "./host-events.js";
import type { TileCompileDiagnostics, UserTileApplyResult, UserTileMetadata } from "./user-tile-registration.js";
import { applyCompiledUserTiles, collectTileSourceCompileErrors } from "./user-tile-registration.js";

// Project app-data keys.
const BRAINS_APP_DATA_KEY = "brains";

/**
 * Build the `BRAIN_RECORD_UNREADABLE` error for a stored brain record that
 * could not be read or parsed, carrying `cause`'s text as detail.
 */
function brainRecordUnreadable(cause: unknown): AppHostError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return appHostError(AppHostErrorCode.BRAIN_RECORD_UNREADABLE, `Stored brains could not be read: ${detail}`);
}

/**
 * Build the `EXTENSION_RECORD_UNREADABLE` error for a stored installed-extension
 * record that could not be read, carrying `cause`'s text as detail.
 */
function extensionRecordUnreadable(cause: unknown): AppHostError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return appHostError(
    AppHostErrorCode.EXTENSION_RECORD_UNREADABLE,
    `Stored installed libraries could not be read: ${detail}`
  );
}

/** A successful read of the active project's stored brains. */
interface StoredBrains {
  /** The stored text the record was parsed from; undefined when the project has never stored a record. */
  readonly raw: string | undefined;
  /** The parsed record, keyed by the app-defined brain key; empty when `raw` is undefined. */
  readonly record: Record<string, unknown>;
}

/** The outcome of one load's catalog-move application. */
export interface CatalogMovesOutcome {
  /** Reports of the per-move install transactions this load ran, in application order. */
  readonly reports: readonly ExtensionInstallReport[];
  /** Stable-coded findings for moves that could not be applied this load. */
  readonly warnings: readonly ExtensionResolutionWarning[];
}

/** One diagnostic of the latest workspace compile, located at its workspace path. */
export type WorkspaceCompileDiagnostic = WorkspaceDiagnosticEntry & {
  /** Workspace path of the file the diagnostic is located in. */
  readonly path: string;
};

const NO_COMPILE_DIAGNOSTICS: readonly WorkspaceCompileDiagnostic[] = [];

/**
 * Who started a change to a project's extensions map: `user` for the person
 * in the app, `sync` for a `wendoo.json` edit arriving from outside the app,
 * and `host` for a change the host makes on its own while loading a project
 * (catalog moves and the fetches that heal them).
 */
export type ExtensionChangeOrigin = "user" | "sync" | "host";

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

/** Options for {@link AppEnvironmentHost}. */
export interface AppEnvironmentHostOptions {
  projectManager: ProjectManager;
  /** Wendoo modules to register with the environment. */
  modules: readonly WendooModule[];
  /** Read-only content mounts supplied to the project compiler and remote VFS. */
  mounts: readonly Mount[];
  /**
   * Extensions bundled with the host application. A project's `embedded:<repo>`
   * dependency resolves against this record by the origin's repository segment,
   * delivering the extension's content to the compiler as a mounted dependency
   * keyed by its `<owner>/<repo>` coordinate. Empty when the app bundles none.
   */
  embeddedExtensions?: readonly EmbeddedExtension[];

  /**
   * Transport used to fetch remote (`gh:`) extension content at install time.
   * When omitted, an install transaction needing a fetch refuses as
   * unreachable; already-installed fetched extensions still load from their
   * stored snapshots.
   */
  extensionFetchTransport?: ExtensionFetchTransport;

  /**
   * Curated catalog moves from the host's catalog, keyed by source coordinate.
   * On project load a top-level manifest entry a move entry captures is
   * rewritten to the entry's destination through an install transaction, and a
   * transitive dependency reference an entry captures resolves through the
   * destination. Empty when the host declares none.
   */
  catalogMoves?: ExtensionCatalogMoves;

  /**
   * Resolves a coordinate to the approved pin the host's catalog entry offers.
   * An update check for a listed coordinate offers that pin and does not read
   * the source. When omitted, every update check reads the source.
   */
  approvedCatalogEntry?: ApprovedCatalogEntryLookup;

  /**
   * Host-supplied RNG. The bridge app forwards this to
   * {@link createWendooEnvironment} so brains pull randomness from the host
   * (e.g. the simulator's seeded RNG). When omitted, the environment falls back
   * to a default-seeded one, which draws the same sequence every run.
   */
  rng?: IRngServices;

  /**
   * Brain-observable numeric semantics for the host's device profile,
   * forwarded to {@link createWendooEnvironment}. When omitted, the
   * environment falls back to the f64 (native double-precision) default.
   */
  numerics?: ProfileNumerics;

  /**
   * Host-supplied display-time translation service, forwarded to
   * {@link createWendooEnvironment}. When omitted, the environment falls
   * back to the default localizer, which renders every source string as
   * authored.
   */
  localizer?: Localizer;

  /**
   * Host-supplied usage-event sink, forwarded to
   * {@link createWendooEnvironment} and reachable as `env.telemetry`. When
   * omitted, the environment falls back to a provider that reports nothing.
   */
  telemetry?: TelemetryProvider;

  /** When set, enables the optional bridge connection to a remote peer. */
  bridgeUrl?: string;
  /** Loads a previously persisted bridge binding token. */
  loadBindingToken?: () => string | undefined;
  /** Persists an updated bridge binding token. */
  saveBindingToken?: (token: string) => void;

  /** Invoked after every successful project compile. */
  onDidCompile?: (result: WorkspaceCompileResult, tileResult: UserTileApplyResult | undefined) => void;
}

// ---------------------------------------------------------------------------
// AppEnvironmentHost
// ---------------------------------------------------------------------------

/**
 * Glue layer that wires a {@link ProjectManager}, a {@link WendooEnvironment},
 * the project compiler, user-tile registration, and (optionally) the bridge
 * into a single host an app UI can drive.
 */
export class AppEnvironmentHost {
  readonly env: WendooEnvironment;
  readonly projectManager: ProjectManager;

  private readonly mounts: readonly Mount[];
  private readonly embeddedExtensions: readonly EmbeddedExtension[];
  private readonly extensionFetchTransport: ExtensionFetchTransport | undefined;
  private readonly catalogMoves: ExtensionCatalogMoves;
  private readonly approvedCatalogEntry: ApprovedCatalogEntryLookup | undefined;
  private readonly onDidCompileCallback?: (
    result: WorkspaceCompileResult,
    tileResult: UserTileApplyResult | undefined
  ) => void;

  // -- Installed fetched-extension snapshots (persisted in the project store) --
  private _installedSnapshots: InstalledExtensionSnapshots = {};
  private _installedContent: FetchedExtensionContentMap = new Map();

  // -- Latest resolved extension closure of the active project --
  private _lastResolution: ResolvedExtensions | undefined;
  private readonly _resolutionWarningsListeners = new Set<() => void>();

  // -- Last recorded fetch failure per reference (seeded from the install log) --
  private _fetchFailures = new Map<string, { code: string; message: string }>();

  // -- The loaded project's extensions map that the extension usage events have accounted for --
  private _accountedExtensions: Readonly<Record<string, string>> = {};

  // -- Latest workspace compile result --
  private _lastCompileResult: WorkspaceCompileResult | undefined;

  // -- Per-tile error compile diagnostics and source path, keyed by ActionKey; rebuilt from the latest compile --
  private _tileCompileDiagnostics: Map<ActionKey, TileCompileDiagnostics> = new Map();

  // -- Brain cache --
  private readonly _brainCache = new Map<string, IBrainDef>();
  /** Settles once every use of the stored brain record asked for so far has. */
  private _brainRecordUses: Promise<void> = Promise.resolve();

  // -- First stored-record read failure of the active project's load --
  private _projectRecordFailure: AppHostError | undefined;

  // -- Brain rebuild coordination --
  private _pendingBrainRebuild = false;

  // -- Doc / VFS revision counters (useSyncExternalStore pattern) --
  private _docRevision = 0;
  private _vfsRevision = 0;
  private readonly _docRevisionListeners = new Set<() => void>();
  private readonly _vfsRevisionListeners = new Set<() => void>();

  // -- Brain-diagnostics revision counter (useSyncExternalStore pattern) --
  private _brainDiagnosticsRevision = 0;
  private readonly _brainDiagnosticsListeners = new Set<() => void>();

  // -- Latest workspace-compile diagnostics (useSyncExternalStore pattern) --
  private _compileDiagnostics: readonly WorkspaceCompileDiagnostic[] = NO_COMPILE_DIAGNOSTICS;
  private readonly _compileDiagnosticsListeners = new Set<() => void>();

  // -- Project lifecycle --
  private readonly _projectSavingListeners = new Set<() => void>();
  private readonly _projectUnloadingListeners = new Set<(reason: ProjectChangeReason) => void>();
  private readonly _projectLoadedListeners = new Set<(reason: ProjectChangeReason) => void>();
  /** The project this host's state belongs to; undefined from an unload until the next load has finished. */
  private _loadedProjectId: string | undefined;

  // -- Bridge --
  private _bridge: BridgeProjectHandle | undefined;
  private _bridgeUrl: string | undefined;
  private _bridgeStatus: AppBridgeState = "disconnected";
  private _bridgeJoinCode: string | undefined;
  private _bridgeErrorCode: BridgeSessionErrorCode | undefined;
  private _bridgePaired = false;
  private _bridgePairingReported = false;
  private readonly _bridgeStatusListeners = new Set<() => void>();
  private readonly _bridgeJoinCodeListeners = new Set<() => void>();
  private readonly _bridgeErrorCodeListeners = new Set<() => void>();
  private readonly _bridgePairedListeners = new Set<() => void>();
  private _bridgeStateUnsub: (() => void) | undefined;
  private _bridgeWelcomeUnsub: (() => void) | undefined;
  private _remoteChangeUnsub: (() => void) | undefined;

  private readonly _loadBindingToken: () => string | undefined;
  private readonly _saveBindingToken: (token: string) => void;

  // -- User tile metadata (last known) --
  private _lastUserTileMetadata: readonly UserTileMetadata[] | undefined;

  // -- Compilation --
  private _compiler: ProjectCompilerHandle | undefined;

  // -- Served file system (raw project files plus compiler-controlled files) --
  private _servedFileSystem: ProjectFileSystem | undefined;

  // -- Compiler-controlled file set changes --
  private readonly _compilerControlledFilesListeners = new Set<(files: ReadonlyMap<string, FileContent>) => void>();

  constructor(options: AppEnvironmentHostOptions) {
    this.projectManager = options.projectManager;
    this.mounts = options.mounts;
    this.embeddedExtensions = options.embeddedExtensions ?? [];
    this.extensionFetchTransport = options.extensionFetchTransport;
    this.catalogMoves = options.catalogMoves ?? {};
    this.approvedCatalogEntry = options.approvedCatalogEntry;
    this.onDidCompileCallback = options.onDidCompile;
    this._bridgeUrl = options.bridgeUrl;
    this._loadBindingToken = options.loadBindingToken ?? (() => undefined);
    this._saveBindingToken = options.saveBindingToken ?? (() => {});

    this.env = createWendooEnvironment({
      modules: [...options.modules],
      rng: options.rng,
      numerics: options.numerics,
      localizer: options.localizer,
      telemetry: options.telemetry,
    });

    this.env.onBrainsInvalidated((event) => {
      if (event.invalidatedBrains.length > 0) {
        this._pendingBrainRebuild = true;
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Project file system
  // ---------------------------------------------------------------------------

  /** The open project. Throws `NO_ACTIVE_PROJECT` when none is open. */
  private get openProject(): ActiveProject {
    const { activeProject } = this.projectManager;
    if (!activeProject) {
      throw appHostError(AppHostErrorCode.NO_ACTIVE_PROJECT, "No project is open");
    }
    return activeProject;
  }

  /** The files of the open project. Throws `NO_ACTIVE_PROJECT` when none is open. */
  get projectFileSystem(): ProjectFileSystem {
    return this.openProject.filesystem;
  }

  /**
   * The file system whose exported snapshot carries both the raw project files
   * and the compiler-controlled files (ambient declarations, `tsconfig.json`,
   * and the installed-extensions tree), including extension-owned assets such
   * as tile icons. Each `exportSnapshot()` reads the live compiler, so
   * installing or uninstalling an extension is reflected without a rebuild.
   * Falls back to the raw project file system until the compiler is wired.
   * Throws `NO_ACTIVE_PROJECT` when no project is open.
   */
  get servedProjectFileSystem(): ProjectFileSystem {
    return this._servedFileSystem ?? this.projectFileSystem;
  }

  get activeProjectManifest(): ProjectManifest | undefined {
    return this.projectManager.activeProject?.manifest;
  }

  /** Release bridge and project-manager resources owned by this host. */
  dispose(): void {
    this.teardownBridge();
    this.projectManager.dispose();
  }

  // ---------------------------------------------------------------------------
  // Initialize
  // ---------------------------------------------------------------------------

  /**
   * Open a project of the project collection `projectCollectionId`, the default
   * one when omitted, and load it. A project created because there was none to
   * open is named `defaultProjectName`. Over a project manager that allows no
   * project open, it may end with none. From here on this host follows every
   * change of the open project.
   */
  async initialize(defaultProjectName: string, projectCollectionId?: string): Promise<void> {
    await this.projectManager.init(
      defaultProjectName,
      {
        save: () => this.saveOpenProject(),
        unload: (reason) => this.unloadProject(reason),
        load: (reason) => this.loadProject(reason),
      },
      projectCollectionId
    );
  }

  // ---------------------------------------------------------------------------
  // Compilation (while a project is open, independent of bridge)
  // ---------------------------------------------------------------------------

  /**
   * Resolve the active project's extension dependency graph against the host's
   * embed record and the project's stored fetched snapshots. Logs any conflict
   * warnings. On this load path a dependency cycle is logged and resolution
   * falls back to no extension dependencies, so the project still loads and
   * unresolved imports surface as ordinary compiler diagnostics; an install
   * transaction refuses on a cycle instead.
   */
  private resolveExtensions(): ResolvedExtensions {
    const { extensions, targets } = this.openProject.manifest;
    try {
      const resolved = resolveProjectExtensions(
        extensions,
        {
          embedded: this.embeddedExtensions,
          fetched: this._installedContent,
          moves: this.catalogMoves,
          floatingPins: floatingPinsFromSnapshots(this._installedSnapshots),
        },
        targets
      );
      for (const warning of resolved.warnings) {
        logger.warn(`[extension-resolution] ${warning.message}`);
      }
      return resolved;
    } catch (err) {
      if (err instanceof ExtensionResolutionCycleError) {
        logger.warn(`[extension-resolution] ${err.message}`);
        return { dependencies: [], dependencyMounts: [], origins: [], warnings: [] };
      }
      throw err;
    }
  }

  /** Replace the project's installed snapshot records, in memory and in the project store. */
  private async persistInstalledSnapshots(snapshots: InstalledExtensionSnapshots): Promise<void> {
    this._installedSnapshots = snapshots;
    this._installedContent = fetchedContentFromSnapshots(snapshots);
    await this.projectManager.saveAppData(
      INSTALLED_EXTENSIONS_APP_DATA_KEY,
      serializeInstalledExtensionSnapshots(snapshots)
    );
  }

  /**
   * Read the active project's stored extension records: the installed
   * snapshots and the install log. Both are empty when the project has stored
   * neither. Returns undefined when the store could not serve them, recording
   * the failure on {@link AppEnvironmentHost.projectRecordFailure}. On
   * undefined the caller must leave the stored records untouched.
   */
  private async readStoredExtensionRecordsForLoad(): Promise<
    { snapshots: InstalledExtensionSnapshots; log: readonly ExtensionInstallLogEvent[] } | undefined
  > {
    try {
      const snapshots = parseInstalledExtensionSnapshots(
        await this.projectManager.loadAppData(INSTALLED_EXTENSIONS_APP_DATA_KEY)
      );
      const log = parseExtensionInstallLog(await this.projectManager.loadAppData(EXTENSION_INSTALL_LOG_APP_DATA_KEY));
      return { snapshots, log };
    } catch (err) {
      const failure = extensionRecordUnreadable(err);
      logger.warn("Failed to load installed-library records:", failure);
      this._projectRecordFailure ??= failure;
      return undefined;
    }
  }

  private async initCompiler(): Promise<void> {
    const filesystem = this.projectFileSystem;
    // The installed-extensions tree regenerates from the stored snapshots;
    // loading a project never reaches the network.
    const stored = await this.readStoredExtensionRecordsForLoad();
    this._accountedExtensions = this.openProject.manifest.extensions ?? {};
    this._installedSnapshots = stored?.snapshots ?? {};
    this._installedContent = fetchedContentFromSnapshots(this._installedSnapshots);
    this._fetchFailures = new Map();
    for (const event of stored?.log ?? []) {
      if (event.kind === "fetch-refusal") {
        this._fetchFailures.set(event.reference, { code: event.code, message: event.message });
      }
    }
    const resolution = this.resolveExtensions();
    this.setLastResolution(resolution);
    const { dependencies, dependencyMounts } = resolution;
    this._compiler = createProjectCompiler({
      environment: this.env,
      filesystem,
      projectNamespace: this.openProject.manifest.id,
      publishedNamespace: () => this.declaredIdentity(filesystem),
      mounts: this.mounts,
      dependencies,
      dependencyMounts,
      onDidCompile: (result) => {
        this._lastCompileResult = result;
        this.persistMintedActionIds(result.projectResult.sourceRewrites);
        logWorkspaceCompile(result);
        const tileResult = applyCompiledUserTiles(this.env, result);
        if (tileResult) {
          this.resolveCachedBrainTiles();
        }
        this.setCompileDiagnostics(result);
        if (tileResult) {
          this._lastUserTileMetadata = tileResult.metadata;
          this.bumpDocRevision();
          if (tileResult.changedActionKeys.length > 0) {
            // A changed action bundle can make a previously unbuildable brain
            // buildable, including one born invalidated because its action was
            // missing at creation. Schedule the rebuild flush to retry the
            // invalidated set even when this compile invalidated no live brain.
            this._pendingBrainRebuild = true;
          }
        }
        this.onDidCompileCallback?.(result, tileResult);
        // A compile can change a tile's broken/clean status, which the per-brain
        // diagnostics feed reads through the tile-compile map. Refresh the feed's
        // subscribers so the brain-list badge tracks the newest compile.
        this.bumpBrainDiagnosticsRevision();
      },
    });
    this._servedFileSystem = augmentProjectFileSystem(filesystem, this._compiler.compiler, {
      onCompilerControlledFilesChanged: (files) => {
        for (const listener of this._compilerControlledFilesListeners) {
          listener(files);
        }
      },
    });
    syncManifestToWendooJson(filesystem, this.openProject.manifest);
    this._compiler.initialize();
  }

  /**
   * The `<owner>/<repo>` coordinate the `wendoo.json` of `filesystem`, the open
   * project's files, declares as the project's identity: the manifest's, where
   * the file is missing or does not parse.
   */
  private declaredIdentity(filesystem: ProjectFileSystem): string | undefined {
    const entry = filesystem.exportSnapshot().get(WENDOO_JSON_PATH);
    const text = entry?.kind === "file" ? fileContentText(entry.content) : undefined;
    const parsed = text === undefined ? undefined : parseProjectContentManifest(text);
    return parsed?.ok ? parsed.manifest.identity : this.projectManager.activeProject?.manifest.identity;
  }

  /**
   * Persist source files whose user-action declaration had a stable `id` minted
   * during compilation. Writes the updated text to the project file system and
   * to the compiler's in-memory view.
   */
  private persistMintedActionIds(sourceRewrites: ReadonlyMap<string, string>): void {
    if (sourceRewrites.size === 0) {
      return;
    }
    for (const [path, content] of sourceRewrites) {
      const newEtag = `idgen-${Date.now()}`;
      this.projectFileSystem.applyLocalChange({ action: "write", path, content, newEtag });
      this._compiler?.compiler.applyWorkspaceChange({ action: "write", path, content, newEtag });
    }
  }

  // ---------------------------------------------------------------------------
  // Brain persistence (keyed by app-defined string)
  // ---------------------------------------------------------------------------

  /**
   * Store a brain under `key` in the loaded project. It is cached, with its
   * diagnostics, before this method returns. Writes of brains run one after
   * another, so none loses what another stored. The write goes to that project
   * even when another opens meanwhile. Rejects with `PROJECT_NOT_FOUND` when the
   * project was deleted, and with `PROJECT_NOT_OPEN` while no project is loaded.
   */
  async saveBrainForKey(key: string, brainDef: IBrainDef): Promise<void> {
    const projectId = this.requireLoadedProject();
    const stored = this.serializeBrainForStorage(brainDef);
    typecheckBrainProblems(brainDef);
    this._brainCache.set(key, brainDef);
    this.bumpBrainDiagnosticsRevision();
    await this.updateBrainRecord(projectId, (record) => {
      record[key] = stored;
    });
  }

  /** Run `work`, which reads or writes the stored brain record, once every use of it before has settled. */
  private useBrainRecord<T>(work: () => Promise<T>): Promise<T> {
    const result = this._brainRecordUses.then(work);
    this._brainRecordUses = result.then(
      () => {},
      () => {}
    );
    return result;
  }

  /** Read the brain record of the project `projectId`, have `update` change it, and write it back whole. */
  private updateBrainRecord(projectId: string, update: (record: Record<string, unknown>) => void): Promise<void> {
    return this.useBrainRecord(async () => {
      const { record } = await this.readStoredBrains(projectId);
      update(record);
      await this.projectManager.saveAppData(BRAINS_APP_DATA_KEY, JSON.stringify(record), projectId);
    });
  }

  /**
   * Serialize a brain into its persisted form: identifiers qualified by the
   * active project's namespace are stored with the namespace absent.
   */
  serializeBrainForStorage(brainDef: IBrainDef): PersistedBrainJson {
    return encodePersistedBrainJson(brainDef, this.openProject.manifest.id);
  }

  /** Remove the brain stored under `key` from the loaded project. Rejects as {@link saveBrainForKey} does. */
  async removeBrain(key: string): Promise<void> {
    const projectId = this.requireLoadedProject();
    this._brainCache.delete(key);
    await this.updateBrainRecord(projectId, (record) => {
      delete record[key];
    });
  }

  private requireLoadedProject(): string {
    if (this._loadedProjectId === undefined) {
      throw appHostError(AppHostErrorCode.PROJECT_NOT_OPEN, "No project is loaded");
    }
    return this._loadedProjectId;
  }

  /** Load the brain stored under `key` in the open project, once the writes asked for before have settled. */
  async loadBrainFromProject(key: string): Promise<IBrainDef | undefined> {
    const projectId = this.projectManager.activeProject?.manifest.id;
    const { record } = await this.useBrainRecord(() => this.readStoredBrains(projectId));
    const json = record[key];
    if (!json) return undefined;
    return this.deserializeBrainForKey(key, json);
  }

  /**
   * Returns the active project's in-memory brain for `key`, or undefined when none is cached. The
   * cache is loaded on project load and updated by `saveBrainForKey` and `removeBrain`.
   */
  getCachedBrain(key: string): IBrainDef | undefined {
    return this._brainCache.get(key);
  }

  /** Returns the keys of the active project's cached brains, in cache order. */
  getCachedBrainKeys(): readonly string[] {
    return [...this._brainCache.keys()];
  }

  private async saveAllBrains(): Promise<void> {
    // Overlay the cache onto the stored record: an entry that failed to
    // deserialize on load has no cache slot, and its stored bytes must survive.
    await this.updateBrainRecord(this.openProject.manifest.id, (record) => {
      for (const [key, def] of this._brainCache) {
        record[key] = this.serializeBrainForStorage(def);
      }
    });
  }

  /**
   * Read the stored brain record of the project `projectId`, the open one when
   * omitted, together with the raw stored text it was parsed from. Both are empty
   * -- `raw` undefined, `record` `{}` -- when the project has never stored a
   * record. Throws {@link AppHostError} with code `BRAIN_RECORD_UNREADABLE` -- and
   * no other error -- when a stored record exists but cannot be read or parsed.
   */
  private async readStoredBrains(projectId?: string): Promise<StoredBrains> {
    let raw: string | undefined;
    try {
      raw = await this.projectManager.loadAppData(BRAINS_APP_DATA_KEY, projectId);
    } catch (err) {
      throw brainRecordUnreadable(err);
    }
    if (!raw) return { raw, record: {} };
    try {
      return { raw, record: JSON.parse(raw) as Record<string, unknown> };
    } catch (err) {
      throw brainRecordUnreadable(err);
    }
  }

  /**
   * Read the stored brains on a project-load path. Returns the record and the
   * raw stored text, or undefined when they could not be read, recording the
   * failure on {@link AppEnvironmentHost.projectRecordFailure}. On undefined the
   * caller must leave the stored brains untouched.
   */
  private async readStoredBrainsForLoad(): Promise<StoredBrains | undefined> {
    try {
      return await this.readStoredBrains();
    } catch (err) {
      if (!(err instanceof AppHostError)) {
        throw err;
      }
      logger.warn("Failed to load brain record:", err);
      this._projectRecordFailure ??= err;
      return undefined;
    }
  }

  /**
   * The first failure that stopped one of the active project's stored records
   * from loading, or undefined when they all loaded. Its `code` names the
   * record: `BRAIN_RECORD_UNREADABLE` for the saved brains,
   * `EXTENSION_RECORD_UNREADABLE` for the installed-library snapshots and the
   * install log. While it is set the brain cache is empty because a record
   * could not be read, not because the project has no brains, every brain
   * write refuses, and no write replaces a record that could not be read.
   * Cleared when the project unloads.
   */
  get projectRecordFailure(): AppHostError | undefined {
    return this._projectRecordFailure;
  }

  /** True while the active project's stored extension records could not be read. */
  private get extensionRecordUnreadable(): boolean {
    return this._projectRecordFailure?.code === AppHostErrorCode.EXTENSION_RECORD_UNREADABLE;
  }

  /**
   * Deserialize the project's stored brains into the cache. Call after the
   * load's catalog moves have applied: deserialization resolves saved tile
   * references against the current action bundle. Caches nothing when the load
   * already recorded a stored-record failure: the extension closure is then
   * unknown, so no saved tile reference resolves.
   */
  private async loadBrainsFromProject(): Promise<void> {
    if (this._projectRecordFailure) {
      return;
    }
    const stored = await this.readStoredBrainsForLoad();
    if (!stored) {
      return;
    }
    for (const [key, json] of Object.entries(stored.record)) {
      const def = this.deserializeBrainForKey(key, json);
      if (def) {
        this._brainCache.set(key, def);
      }
    }
  }

  /**
   * Reconcile the in-memory brain cache against the project store's current
   * brain record: cached brains absent from the record are dropped, and
   * record entries whose stored form differs from the cached brain are
   * deserialized into the cache. Writes asked for before settle first, so a
   * brain saved here is never taken for a change. Returns the changed and
   * removed brain keys.
   */
  async reconcileBrainsFromStore(): Promise<{ changed: readonly string[]; removed: readonly string[] }> {
    const projectId = this.projectManager.activeProject?.manifest.id;
    const { record } = await this.useBrainRecord(() => this.readStoredBrains(projectId));
    const changed: string[] = [];
    const removed: string[] = [];
    for (const key of [...this._brainCache.keys()]) {
      if (!(key in record)) {
        this._brainCache.delete(key);
        removed.push(key);
      }
    }
    for (const [key, json] of Object.entries(record)) {
      const cached = this._brainCache.get(key);
      if (cached && JSON.stringify(json) === JSON.stringify(this.serializeBrainForStorage(cached))) {
        continue;
      }
      const def = this.deserializeBrainForKey(key, json);
      if (!def) {
        continue;
      }
      this._brainCache.set(key, def);
      changed.push(key);
    }
    return { changed, removed };
  }

  private deserializeBrainForKey(key: string, json: unknown): IBrainDef | undefined {
    try {
      const brainDef = this.env.deserializeBrainJsonFromPlain(json, this.openProject.manifest.id);
      if (brainDef.pages().size() === 0) {
        brainDef.appendNewPage();
      }
      // Establish the stored typecheck state consumers of the loaded brain
      // read (badges, diagnostics baselines).
      typecheckBrainProblems(brainDef);
      return brainDef;
    } catch (err) {
      logger.warn(`Failed to load brain "${key}":`, err);
      return undefined;
    }
  }

  /**
   * Have every cached brain, in place, hold the tiles registered now, as a
   * project load would: a tile that is gone becomes a placeholder, and a
   * placeholder whose tile is back becomes that tile. The stored typecheck of a
   * brain this changes is made anew; any other brain is left alone.
   */
  private resolveCachedBrainTiles(): void {
    const catalogs = List.from(this.env.tileCatalogs());
    for (const brainDef of this._brainCache.values()) {
      if (brainDef.resolvePlacedTiles(catalogs)) {
        typecheckBrainProblems(brainDef);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Project metadata
  // ---------------------------------------------------------------------------

  /** Rename or describe the open project. Rejects with `NO_ACTIVE_PROJECT` when none is open. */
  async updateProjectMetadata(updates: Partial<Pick<ProjectManifest, "name" | "description">>): Promise<void> {
    await this.projectManager.updateActive(updates);
    this.resyncManifestFile();
  }

  /** The installed fetched-extension content available to the active project, keyed by reference. */
  get installedExtensionContent(): FetchedExtensionContentMap {
    return this._installedContent;
  }

  /**
   * The compiler-controlled file set of the active project's workspace: the
   * generated `tsconfig.json`, ambient declarations, and the materialized
   * installed-extensions tree. Undefined until the compiler is wired.
   */
  getCompilerControlledFiles(): ReadonlyMap<string, FileContent> | undefined {
    return this._compiler?.compiler.getCompilerControlledFiles();
  }

  /**
   * Subscribe to compiler-controlled file set changes. The listener receives
   * the full new set after each compile that changed it. Returns an
   * unsubscribe function.
   */
  onCompilerControlledFilesChanged(listener: (files: ReadonlyMap<string, FileContent>) => void): () => void {
    this._compilerControlledFilesListeners.add(listener);
    return () => {
      this._compilerControlledFilesListeners.delete(listener);
    };
  }

  /** Install provenance of every installed fetched dependency, keyed by `<owner>/<repo>` origin. */
  getInstalledExtensionMetadata(): Record<string, FolderInstalledExtensionMetadata> {
    return installedExtensionMetadataFromSnapshots(this._installedSnapshots);
  }

  /**
   * The installed libraries of the active project's resolved extension
   * closure: one record per resolved origin, carrying the coordinate a
   * compiled tile's identity namespace names and the display name the
   * library's own `wendoo.json` declares. Empty until the compiler is
   * wired.
   */
  get installedLibraries(): readonly Pick<ExtensionCatalogEntry, "coordinate" | "name">[] {
    const origins = this._lastResolution?.origins ?? [];
    return origins.map((origin) => ({ coordinate: origin.origin, name: origin.name }));
  }

  /** The last recorded fetch failure per reference, keyed by the reference string as written. */
  get extensionFetchFailures(): ExtensionFetchFailures {
    return this._fetchFailures;
  }

  /**
   * Non-fatal warnings of the active project's latest extension resolution,
   * including the stable-coded catalog-move findings the load's move
   * application recorded. Empty until the compiler is wired.
   */
  get resolutionWarnings(): readonly ExtensionResolutionWarning[] {
    return this._lastResolution?.warnings ?? NO_RESOLUTION_WARNINGS;
  }

  /**
   * Subscribe to resolution-warning changes for `useSyncExternalStore`. The
   * listener fires whenever the active project's latest resolution is
   * replaced: on project load and switch, and after each install transaction.
   * Returns an unsubscribe function.
   */
  subscribeToResolutionWarnings = (listener: () => void): (() => void) => {
    this._resolutionWarningsListeners.add(listener);
    return () => this._resolutionWarningsListeners.delete(listener);
  };

  /** Snapshot of {@link resolutionWarnings} for `useSyncExternalStore`. */
  getResolutionWarningsSnapshot = (): readonly ExtensionResolutionWarning[] => {
    return this.resolutionWarnings;
  };

  /** Record the latest resolution and notify resolution-warning subscribers. */
  private setLastResolution(resolution: ResolvedExtensions | undefined): void {
    this._lastResolution = resolution;
    for (const listener of this._resolutionWarningsListeners) {
      listener();
    }
  }

  /** Merge a load's catalog-move findings into the latest resolution's warnings, skipping duplicates. */
  private absorbCatalogMovesOutcome(outcome: CatalogMovesOutcome | undefined): void {
    if (outcome === undefined || outcome.warnings.length === 0 || this._lastResolution === undefined) {
      return;
    }
    const seen = new Set(this._lastResolution.warnings.map(resolutionWarningKey));
    const added = outcome.warnings.filter((warning) => !seen.has(resolutionWarningKey(warning)));
    if (added.length === 0) {
      return;
    }
    this.setLastResolution({
      ...this._lastResolution,
      warnings: [...this._lastResolution.warnings, ...added],
    });
  }

  /** Fetch one `gh:` reference's snapshot through the host's transport. */
  private fetchSnapshot(reference: string): Promise<ExtensionFetchResult> {
    if (!this.extensionFetchTransport) {
      return Promise.resolve({
        ok: false,
        error: {
          code: ExtensionFetchErrorCode.UNREACHABLE,
          reference,
          message: "The host application provides no extension fetch transport.",
        },
      });
    }
    return fetchExtensionSnapshot(reference, this.extensionFetchTransport);
  }

  /** Materialize a resolution: dependencies, `wendoo.json`, and a recompile of the whole workspace. */
  private applyResolution(resolution: ResolvedExtensions): void {
    if (!this._compiler) {
      return;
    }
    this.setLastResolution(resolution);
    this._compiler.compiler.setDependencies(resolution.dependencies, resolution.dependencyMounts);
    syncManifestToWendooJson(this.projectFileSystem, this.openProject.manifest);
    this._compiler.replaceProjectFiles();
  }

  /** Rewrite `wendoo.json` from the store manifest, restoring the file after a refused transaction. */
  private resyncManifestFile(): void {
    const active = this.projectManager.activeProject;
    if (active) {
      syncManifestToWendooJson(this.projectFileSystem, active.manifest);
    }
  }

  /**
   * The active project's diagnostic state: the latest workspace compile's
   * per-file diagnostics plus a fresh typecheck of every cached brain.
   */
  private captureProjectDiagnostics(): ProjectDiagnosticsState {
    const files = this._lastCompileResult?.files ?? new Map<string, never>();
    const brains = new Map<string, readonly string[]>();
    for (const [key, brain] of this._brainCache) {
      brains.set(key, typecheckBrainProblems(brain));
    }
    return { files, brains };
  }

  /**
   * Append the transaction's events to the project's install log. Appends
   * nothing while the stored extension records are unreadable: the log's
   * existing entries are unknown, so a write would replace them with these
   * events alone.
   */
  private async appendInstallLogEvents(events: readonly ExtensionInstallLogEvent[]): Promise<void> {
    if (events.length === 0 || this.extensionRecordUnreadable) {
      return;
    }
    const raw = await this.projectManager.loadAppData(EXTENSION_INSTALL_LOG_APP_DATA_KEY);
    await this.projectManager.saveAppData(EXTENSION_INSTALL_LOG_APP_DATA_KEY, appendExtensionInstallLog(raw, events));
  }

  /**
   * The install and remove events between two resolved closures, plus the new
   * resolution's warnings. An origin present in both closures records an
   * install event when its winning reference or installed specifier changed
   * (an update).
   */
  private installLogEventsForChange(
    previous: ResolvedExtensions,
    next: ResolvedExtensions,
    previousSnapshots: InstalledExtensionSnapshots,
    nextSnapshots: InstalledExtensionSnapshots
  ): ExtensionInstallLogEvent[] {
    const at = Date.now();
    const previousByOrigin = new Map(previous.origins.map((origin) => [origin.origin, origin]));
    const nextOrigins = new Set(next.origins.map((origin) => origin.origin));
    const events: ExtensionInstallLogEvent[] = [];
    for (const origin of next.origins) {
      const specifier = nextSnapshots[origin.origin]?.specifier;
      const before = previousByOrigin.get(origin.origin);
      if (
        before !== undefined &&
        before.reference === origin.reference &&
        previousSnapshots[origin.origin]?.specifier === specifier
      ) {
        continue;
      }
      events.push({
        kind: "install",
        at,
        origin: origin.origin,
        reference: origin.reference,
        ...(specifier !== undefined ? { specifier } : {}),
      });
    }
    for (const origin of previous.origins) {
      if (!nextOrigins.has(origin.origin)) {
        events.push({ kind: "remove", at, origin: origin.origin });
      }
    }
    for (const warning of next.warnings) {
      events.push({ kind: "resolution-warning", at, warning });
    }
    return events;
  }

  /**
   * Apply an extensions-map change to the active project as one transaction:
   * fetch, resolve, commit, recompile, log, report an extension event per changed
   * entry, and return the diagnostic difference.
   * Refuses, leaving the project unchanged, on an unreachable source, a bad
   * manifest or listed file, a cycle, unreadable stored extension records, or
   * the project no longer being open once the fetch is done.
   *
   * @param extensions - The active project's next extensions map, keyed by coordinate.
   * @param options.refetchReferences - References fetched fresh even when a stored snapshot matches.
   * @param options.origin - Who started the change, the events' trigger (`user` when omitted); `host` reports none.
   */
  async updateProjectExtensions(
    extensions: Readonly<Record<string, string>>,
    options?: { refetchReferences?: ReadonlySet<string>; origin?: ExtensionChangeOrigin }
  ): Promise<ExtensionInstallReport> {
    const projectId = this._loadedProjectId;
    const report =
      projectId === undefined
        ? undefined
        : await this.changeExtensions(extensions, options, (commit) =>
            this.projectManager.whileOpen(projectId, commit)
          );
    return (
      report ?? {
        committed: false,
        refusal: {
          kind: "store",
          code: AppHostErrorCode.PROJECT_NOT_OPEN,
          message: "The project is no longer open.",
        },
      }
    );
  }

  /**
   * The transaction of {@link updateProjectExtensions}. Everything after the
   * fetch runs in `hold`, which keeps the project open until it settles.
   */
  private async changeExtensions<Report extends ExtensionInstallReport | undefined>(
    extensions: Readonly<Record<string, string>>,
    options: { refetchReferences?: ReadonlySet<string>; origin?: ExtensionChangeOrigin } | undefined,
    hold: (commit: () => Promise<ExtensionInstallReport>) => Promise<Report>
  ): Promise<ExtensionInstallReport | Report> {
    if (this.extensionRecordUnreadable) {
      const failure = this._projectRecordFailure!;
      return { committed: false, refusal: { kind: "store", code: failure.code, message: failure.message } };
    }
    const previousSnapshots = this._installedSnapshots;
    const previousResolution = this.resolveExtensions();
    const baseline = this.captureProjectDiagnostics();

    const closure = await collectExtensionFetchClosure({
      extensions,
      embedded: this.embeddedExtensions,
      stored: previousSnapshots,
      refetch: options?.refetchReferences,
      moves: this.catalogMoves,
      fetchSnapshot: (reference) => this.fetchSnapshot(reference),
      ...(this.extensionFetchTransport !== undefined
        ? {
            listVersions: (owner: string, repo: string) => this.extensionFetchTransport!.listVersionTags(owner, repo),
          }
        : {}),
    });
    return hold(() =>
      this.commitExtensions(extensions, options?.origin ?? "user", closure, {
        previousSnapshots,
        previousResolution,
        baseline,
      })
    );
  }

  /**
   * Apply a fetched closure to the open project, or record why it was refused.
   * `before` is the project's state the outcome is measured against. No change
   * of project may happen until it settles.
   */
  private async commitExtensions(
    extensions: Readonly<Record<string, string>>,
    origin: ExtensionChangeOrigin,
    closure: ExtensionFetchClosureResult,
    before: {
      readonly previousSnapshots: InstalledExtensionSnapshots;
      readonly previousResolution: ResolvedExtensions;
      readonly baseline: ProjectDiagnosticsState;
    }
  ): Promise<ExtensionInstallReport> {
    const { previousSnapshots, previousResolution, baseline } = before;
    if (!closure.ok) {
      this.resyncManifestFile();
      this._fetchFailures.set(closure.error.reference, {
        code: closure.error.code,
        message: closure.error.message,
      });
      await this.appendInstallLogEvents([
        {
          kind: "fetch-refusal",
          at: Date.now(),
          reference: closure.error.reference,
          code: closure.error.code,
          message: closure.error.message,
        },
      ]);
      return { committed: false, refusal: { kind: "fetch", error: closure.error } };
    }

    const fetchedContent = new Map<string, ReadonlyMap<string, FileContent>>();
    for (const [reference, record] of closure.snapshotsByReference) {
      fetchedContent.set(reference, decodeInstalledSnapshotFiles(record));
    }
    let resolution: ResolvedExtensions;
    try {
      resolution = resolveProjectExtensions(
        extensions,
        {
          embedded: this.embeddedExtensions,
          fetched: fetchedContent,
          moves: this.catalogMoves,
          floatingPins: closure.floatingPins,
        },
        this.openProject.manifest.targets
      );
    } catch (err) {
      if (err instanceof ExtensionResolutionCycleError) {
        this.resyncManifestFile();
        return { committed: false, refusal: { kind: "cycle", cycle: err.cycle, message: err.message } };
      }
      throw err;
    }

    // Commit. Snapshot records persist for exactly the fetched origins in the
    // resolved closure; records for origins the change dropped are pruned.
    // Invariant: the installed content swaps in before the manifest commit,
    // and the commit's active-project notification observes the new closure's
    // content. A manifest commit failure restores the previous snapshots.
    const nextSnapshots: Record<string, InstalledExtensionSnapshot> = {};
    for (const origin of resolution.origins) {
      const record = closure.snapshotsByReference.get(origin.reference);
      if (record) {
        nextSnapshots[origin.origin] = record;
      }
    }
    await this.persistInstalledSnapshots(nextSnapshots);
    try {
      await this.projectManager.updateActive({ extensions });
    } catch (err) {
      await this.persistInstalledSnapshots(previousSnapshots);
      throw err;
    }
    // Diff, report, and record in one synchronous step, so of overlapping
    // commits of the same map only the first to resolve finds a change.
    if (origin !== "host") {
      this.reportExtensionChanges(this._accountedExtensions, extensions, origin);
    }
    this._accountedExtensions = extensions;
    for (const reference of closure.snapshotsByReference.keys()) {
      this._fetchFailures.delete(reference);
    }
    this.applyResolution(resolution);

    const outcome = diffProjectDiagnostics(baseline, this.captureProjectDiagnostics());
    this.bumpBrainDiagnosticsRevision();
    await this.appendInstallLogEvents(
      this.installLogEventsForChange(previousResolution, resolution, previousSnapshots, nextSnapshots)
    );

    for (const warning of closure.warnings) {
      logger.warn(
        `[catalog-moves] ${warning.kind === "catalog-move-failed" ? warning.code : warning.kind}: ${warning.message}`
      );
    }
    const warnings = [...resolution.warnings, ...closure.warnings];
    return { committed: true, outcome, warnings };
  }

  /**
   * Report an extension event for each entry `next` adds to, removes from, or
   * re-references in `previous`, both maps keyed by coordinate.
   */
  private reportExtensionChanges(
    previous: Readonly<Record<string, string>>,
    next: Readonly<Record<string, string>>,
    trigger: ExtensionEventTrigger
  ): void {
    const before = new Map(Object.entries(previous));
    const after = new Map(Object.entries(next));
    for (const [id, reference] of after) {
      const previousReference = before.get(id);
      if (previousReference === reference) {
        continue;
      }
      const event = previousReference === undefined ? "extension.install" : "extension.update";
      trackHostEvent(this.env.telemetry, event, { id, source: this.extensionEventSource(reference), trigger });
    }
    for (const [id, reference] of before) {
      if (!after.has(id)) {
        trackHostEvent(this.env.telemetry, "extension.uninstall", {
          id,
          source: this.extensionEventSource(reference),
          trigger,
        });
      }
    }
  }

  /**
   * The source of an extensions-map entry's `reference`: `embedded` for an
   * `embedded:` reference, `catalog` for a `gh:` reference whose coordinate
   * the host's approved catalog lists, `reference` otherwise.
   */
  private extensionEventSource(reference: string): ExtensionEventSource {
    const parsed = parseExtensionReference(reference);
    if (parsed?.transport === "embedded") {
      return "embedded";
    }
    if (parsed?.transport === "gh" && this.approvedCatalogEntry?.(`${parsed.owner}/${parsed.repo}`) !== undefined) {
      return "catalog";
    }
    return "reference";
  }

  /** Version lookup over the embed record and the project's persisted snapshot content. */
  private moveVersionLookup(): ReturnType<typeof createCatalogMoveVersionLookup> {
    return createCatalogMoveVersionLookup({
      embedded: this.embeddedExtensions,
      contentForReference: (reference) => this._installedContent.get(reference),
    });
  }

  /**
   * Resolve a floating catalog-move destination for a coordinate to a pinned
   * `gh:` reference: the coordinate's persisted snapshot pin when one exists,
   * otherwise the highest stable published version listed by the host's
   * transport. Returns undefined when no pin can be produced.
   */
  private async resolveFloatingMoveReference(coordinate: string): Promise<string | undefined> {
    const known = floatingPinsFromSnapshots(this._installedSnapshots).get(coordinate.toLowerCase());
    if (known !== undefined) {
      return known;
    }
    if (!this.extensionFetchTransport) {
      return undefined;
    }
    const slash = coordinate.indexOf("/");
    const listed = await this.extensionFetchTransport.listVersionTags(
      coordinate.slice(0, slash),
      coordinate.slice(slash + 1)
    );
    const version = listed.ok ? highestListedRelease(listed.versions) : undefined;
    return version === undefined ? undefined : `gh:${coordinate}@${version}`;
  }

  /**
   * Apply the host's curated catalog moves to the active project. Each
   * captured top-level manifest entry is one move-application unit: its
   * manifest rewrite, its saved-brain namespace rewrite (when the entry's
   * final coordinate differs), and the fetches its chain requires run as one
   * install transaction, rolled back together when the transaction refuses. A
   * failed unit writes nothing, surfaces a stable-coded warning, and is
   * retried on the next load, while other units proceed independently.
   *
   * Application interleaves apply, fetch, and re-apply: after each committed
   * transaction the entries are re-applied with the versions the new content
   * determines, and a transitive moved dependency whose content the project
   * never persisted is healed by a fetch transaction, until nothing changes.
   * A floating destination is resolved to a pin before its transaction runs;
   * the pin is what the manifest receives. Returns undefined when the host
   * declares no moves or the project is a true no-op; otherwise the
   * transactions' reports and the load's stable-coded move warnings. Returns
   * undefined without applying anything while the stored extension records are
   * unreadable, so no move writes over a record the store could not serve. Part
   * of loading a project: no change of project may happen until it settles.
   */
  async applyCatalogMoves(): Promise<CatalogMovesOutcome | undefined> {
    if (Object.keys(this.catalogMoves).length === 0 || this.extensionRecordUnreadable) {
      return undefined;
    }
    const reports: ExtensionInstallReport[] = [];
    const warnings: ExtensionResolutionWarning[] = [];
    const warned = new Set<string>();
    const warn = (reference: string, code: CatalogMoveWarningCode, message: string): void => {
      const key = `${reference} ${code}`;
      if (warned.has(key)) {
        return;
      }
      warned.add(key);
      warnings.push({
        kind: "catalog-move-failed",
        origin: parseCatalogMoveReference(reference)?.coordinate ?? reference,
        reference,
        code,
        message,
      });
    };
    // Entries whose unit failed this load; they are not retried until the next load.
    const failedEntries = new Set<string>();

    let progressed = true;
    while (progressed) {
      progressed = false;

      // Top-level entries: each captured entry is its own transaction.
      const lookup = this.moveVersionLookup();
      const current = this.projectManager.activeProject?.manifest.extensions ?? {};
      for (const [coordinate, reference] of Object.entries(current)) {
        if (failedEntries.has(coordinate)) {
          continue;
        }
        const applied = applyCatalogMove(reference, this.catalogMoves, lookup);
        if (!applied.ok) {
          warn(reference, applied.code, applied.message);
          failedEntries.add(coordinate);
          continue;
        }
        if (!applied.moved) {
          continue;
        }
        let finalReference = applied.reference;
        const parts = parseCatalogMoveReference(finalReference);
        if (parts === undefined) {
          continue;
        }
        if (parts.floating) {
          const pin = await this.resolveFloatingMoveReference(parts.coordinate);
          if (pin === undefined) {
            warn(
              reference,
              CatalogMoveWarningCode.FLOATING_UNRESOLVED,
              `Catalog move for "${reference}" resolves to the floating "${finalReference}" and no stable ` +
                "published version could be pinned; the move is skipped this load."
            );
            failedEntries.add(coordinate);
            continue;
          }
          finalReference = pin;
        }
        const finalCoordinate = parts.coordinate;

        const next: Record<string, string> = {};
        for (const [key, value] of Object.entries(current)) {
          if (key !== coordinate) {
            next[key] = value;
          }
        }
        next[finalCoordinate] = finalReference;

        // A rename rewrites saved-brain namespaces in the same unit, restored
        // together when the transaction refuses. A brain record the store
        // cannot serve fails the unit before any write.
        let brainsBeforeRename: string | undefined;
        let brainsRewritten = false;
        if (finalCoordinate !== coordinate) {
          const stored = await this.readStoredBrainsForLoad();
          if (stored === undefined) {
            warn(
              reference,
              CatalogMoveWarningCode.BRAINS_UNREADABLE,
              `Catalog move for "${reference}" renames the coordinate to "${finalCoordinate}", and the project's ` +
                "stored brains could not be read to rewrite their references; the move is skipped this load."
            );
            failedEntries.add(coordinate);
            continue;
          }
          brainsBeforeRename = stored.raw;
          brainsRewritten = await this.renameBrainNamespaces(stored.record, [
            { from: coordinate, to: finalCoordinate },
          ]);
        }
        const report = await this.changeExtensions(next, { origin: "host" }, (commit) => commit());
        reports.push(report);
        if (!report.committed) {
          if (brainsRewritten) {
            await this.restoreBrains(brainsBeforeRename);
          }
          const detail =
            report.refusal.kind === "fetch"
              ? `${report.refusal.error.code}: ${report.refusal.error.message}`
              : report.refusal.message;
          warn(
            reference,
            CatalogMoveWarningCode.FETCH_FAILED,
            `Catalog move for "${reference}" to "${finalReference}" was refused (${detail}); the move is ` +
              "skipped this load."
          );
          failedEntries.add(coordinate);
          continue;
        }
        progressed = true;
        break;
      }
      if (progressed) {
        continue;
      }

      // Transitive heal: a moved dependency at any depth may lack content on
      // this load -- a dependency installed while the moved library was
      // bundled has no persisted snapshot, and a floating destination may not
      // be pinned yet. The fetch transaction fetches and persists exactly the
      // missing content; content it learns can enable further captures.
      const extensions = this.projectManager.activeProject?.manifest.extensions ?? {};
      const needsHeal = await movedClosureHasMissingContent({
        extensions,
        embedded: this.embeddedExtensions,
        stored: this._installedSnapshots,
        moves: this.catalogMoves,
      });
      if (needsHeal) {
        const before = new Set(Object.values(this._installedSnapshots).map((record) => record.reference));
        const report = await this.changeExtensions(extensions, { origin: "host" }, (commit) => commit());
        reports.push(report);
        if (report.committed) {
          if (Object.values(this._installedSnapshots).some((record) => !before.has(record.reference))) {
            progressed = true;
          }
        } else if (report.refusal.kind === "fetch") {
          warn(report.refusal.error.reference, CatalogMoveWarningCode.FETCH_FAILED, report.refusal.error.message);
        }
      }
    }

    // A version-scoped capture still unevaluable at the end of the loop is a
    // loud skip, retried on the next load.
    const lookup = this.moveVersionLookup();
    for (const reference of Object.values(this.projectManager.activeProject?.manifest.extensions ?? {})) {
      const applied = applyCatalogMove(reference, this.catalogMoves, lookup);
      if (applied.ok && applied.pendingVersion) {
        warn(
          reference,
          CatalogMoveWarningCode.VERSION_UNKNOWN,
          `The version of "${reference}" could not be determined, so its version-scoped catalog move cannot be ` +
            "evaluated; the move is skipped this load."
        );
      }
    }
    for (const warning of warnings) {
      if (warning.kind === "catalog-move-failed") {
        logger.warn(`[catalog-moves] ${warning.code}: ${warning.message}`);
      }
    }
    if (reports.length === 0 && warnings.length === 0) {
      return undefined;
    }
    return { reports, warnings };
  }

  /**
   * Rewrite every saved brain's foreign-namespace references from each rename's
   * source coordinate to its target, persisting the rewritten brains record and
   * re-deserializing the changed brains into the cache. Returns true when at
   * least one brain changed.
   *
   * @param record - The stored brain record to rewrite, read by the caller; mutated in place.
   * @param renames - The coordinate renames to apply, each a source and its target.
   */
  private async renameBrainNamespaces(
    record: Record<string, unknown>,
    renames: readonly { from: string; to: string }[]
  ): Promise<boolean> {
    const rewrite = (namespace: string): string => {
      for (const rename of renames) {
        if (rename.from === namespace) {
          return rename.to;
        }
      }
      return namespace;
    };
    const changedKeys: string[] = [];
    for (const [key, json] of Object.entries(record)) {
      const result = renameBrainNamespaces(json, rewrite);
      if (result.changed) {
        record[key] = result.brain;
        changedKeys.push(key);
      }
    }
    if (changedKeys.length === 0) {
      return false;
    }
    await this.projectManager.saveAppData(BRAINS_APP_DATA_KEY, JSON.stringify(record));
    for (const key of changedKeys) {
      const def = this.deserializeBrainForKey(key, record[key]);
      if (def) {
        this._brainCache.set(key, def);
      }
    }
    return true;
  }

  /** Restore the brains record and cache to a pre-rewrite snapshot after a refused migration. */
  private async restoreBrains(raw: string | undefined): Promise<void> {
    if (raw === undefined) {
      return;
    }
    await this.projectManager.saveAppData(BRAINS_APP_DATA_KEY, raw);
    const record = JSON.parse(raw) as Record<string, unknown>;
    for (const [key, json] of Object.entries(record)) {
      const def = this.deserializeBrainForKey(key, json);
      if (def) {
        this._brainCache.set(key, def);
      }
    }
  }

  /**
   * Normalize add-by-reference input to an installable extension reference: a
   * complete reference, an `<owner>/<repo>` coordinate, or a GitHub repository
   * URL. Input naming a repository without a version resolves to the
   * repository's latest published version through the host's transport. Fails
   * with a stable code when the input is unrecognized, no version can be
   * resolved, or the host has no transport to resolve one through.
   *
   * @param input - The pasted add-field text.
   */
  async resolveExtensionInstallInput(input: string): Promise<ExtensionAddInputResolution> {
    if (this.extensionFetchTransport) {
      return resolveExtensionAddInput(input, this.extensionFetchTransport);
    }
    const parsed = parseExtensionAddInput(input);
    switch (parsed.kind) {
      case "reference":
        return { ok: true, reference: parsed.reference };
      case "coordinate":
        return {
          ok: false,
          code: ExtensionFetchErrorCode.UNREACHABLE,
          message: "The host application provides no extension fetch transport.",
        };
      case "invalid":
        return { ok: false, code: parsed.code, message: parsed.message };
    }
  }

  /**
   * Check one installed fetched dependency of the active project for newer
   * content: a `@<pin>` reference against the host catalog's approved pin when
   * the catalog lists the coordinate and against the source's published
   * versions when it does not, a `#<branch>` reference against the branch's
   * head commit. The check runs on request, reaches the source through the
   * host's transport, and changes nothing.
   *
   * @param coordinate - The dependency's `<owner>/<repo>` coordinate in the project's extensions map.
   */
  async checkExtensionUpdate(coordinate: string): Promise<ExtensionUpdateCheck> {
    const reference = this.projectManager.activeProject?.manifest.extensions?.[coordinate];
    const record = this._installedSnapshots[coordinate];
    if (reference === undefined || record === undefined || record.reference !== reference) {
      return {
        ok: false,
        error: {
          code: ExtensionFetchErrorCode.INVALID_REFERENCE,
          reference: reference ?? coordinate,
          message: `"${coordinate}" is not an installed fetched dependency of the active project.`,
        },
      };
    }
    if (!this.extensionFetchTransport) {
      return {
        ok: false,
        error: {
          code: ExtensionFetchErrorCode.UNREACHABLE,
          reference,
          message: "The host application provides no extension fetch transport.",
        },
      };
    }
    const manifestEntry = decodeInstalledSnapshotFiles(record).get(`/${WENDOO_JSON_PATH}`);
    const manifestContent = manifestEntry === undefined ? undefined : fileContentText(manifestEntry);
    const parsed = manifestContent !== undefined ? parseProjectContentManifest(manifestContent) : undefined;
    return checkExtensionReferenceUpdate({
      reference,
      installedSpecifier: record.specifier,
      installedVersion: parsed?.ok ? parsed.manifest.version : "0.0.0",
      transport: this.extensionFetchTransport,
      ...(this.approvedCatalogEntry !== undefined ? { approvedEntry: this.approvedCatalogEntry } : {}),
    });
  }

  /**
   * Apply one or more dependency updates to the active project as a single
   * install transaction with one outcome: each update's coordinate takes its
   * new reference in the extensions map, and each updated reference is fetched
   * fresh, never satisfied from its stored snapshot. The report and the
   * install log are those of {@link updateProjectExtensions}.
   *
   * @param updates - The updates to apply, as returned by update checks.
   */
  async applyExtensionUpdates(updates: readonly ExtensionUpdateApplication[]): Promise<ExtensionInstallReport> {
    const next: Record<string, string> = { ...this.projectManager.activeProject?.manifest.extensions };
    const refetchReferences = new Set<string>();
    for (const update of updates) {
      next[update.coordinate] = update.reference;
      refetchReferences.add(update.reference);
    }
    return this.updateProjectExtensions(next, { refetchReferences });
  }

  /**
   * Collect the active project's dependencies that are not stable for
   * consumers: branch references, and pinned references whose content the
   * project has no installed snapshot for. Exporting or publishing such a
   * project should ask for confirmation first.
   */
  async collectUnstableProjectDependencies(): Promise<readonly UnstableDependency[]> {
    const extensions = this.projectManager.activeProject?.manifest.extensions ?? {};
    return collectUnstableDependencies(extensions, async (owner, repo, pin) =>
      this._installedContent.has(`gh:${owner}/${repo}@${pin}`)
    );
  }

  // ---------------------------------------------------------------------------
  // Project lifecycle events
  // ---------------------------------------------------------------------------

  /**
   * Subscribe to the open project being about to be saved: before it closes, and
   * before it moves to another project collection, where it stays open. What a
   * listener hands to {@link saveBrainForKey} before it returns is part of that
   * save. A save that fails leaves the project open. A project that was deleted in
   * another tab is not saved. Returns an unsubscribe function.
   */
  onProjectSaving(listener: () => void): () => void {
    this._projectSavingListeners.add(listener);
    return () => this._projectSavingListeners.delete(listener);
  }

  /**
   * Subscribe to the loaded project's unload. Listeners run once it has been
   * saved, or was deleted, while it is still the active project, and are told
   * why: `requested` by the app, or `deleted` in another tab. A brain they save
   * still goes to that project. Fires once per loaded project, whether or not
   * another opens in its place. Returns an unsubscribe function.
   */
  onProjectUnloading(listener: (reason: ProjectChangeReason) => void): () => void {
    this._projectUnloadingListeners.add(listener);
    return () => this._projectUnloadingListeners.delete(listener);
  }

  /**
   * Subscribe to the end of each project load after {@link initialize}'s. The
   * listener is told why the project opened: `requested` by the app, or
   * `deleted` when it took the place of an open project deleted in another tab.
   * Returns an unsubscribe function.
   */
  onProjectLoaded(listener: (reason: ProjectChangeReason) => void): () => void {
    this._projectLoadedListeners.add(listener);
    return () => this._projectLoadedListeners.delete(listener);
  }

  // ---------------------------------------------------------------------------
  // Project switching / creation
  // ---------------------------------------------------------------------------

  /** Create a project, open it, and load it. */
  async createProject(name: string): Promise<ProjectManifest> {
    return this.projectManager.create(name);
  }

  /** Open a project of the active project collection and load it. */
  async switchProject(id: string): Promise<void> {
    await this.projectManager.open(id);
  }

  /**
   * Save and close the open project and leave none open. A failed save rejects
   * and leaves it open and loaded.
   */
  async closeProject(): Promise<void> {
    await this.projectManager.close();
  }

  private async saveOpenProject(): Promise<void> {
    // A deleted project has nothing to save to, and a write to it may still be under way.
    const { id } = this.openProject.manifest;
    if (!(await this.projectManager.listProjects()).some((project) => project.id === id)) {
      return;
    }
    for (const listener of this._projectSavingListeners) {
      listener();
    }
    // A project whose load hit an unreadable record has an empty brain cache,
    // and flushing it would write over brains the store still holds.
    if (!this._projectRecordFailure) {
      await this.saveAllBrains();
    }
  }

  private unloadProject(reason: ProjectChangeReason): void {
    if (this._loadedProjectId !== undefined) {
      for (const listener of this._projectUnloadingListeners) {
        listener(reason);
      }
      this._loadedProjectId = undefined;
    }
    this._brainCache.clear();
    this._projectRecordFailure = undefined;
    this._pendingBrainRebuild = false;
    this.env.replaceActionBundle({ revision: "", tiles: [], actions: Dict.empty(), roots: [] });
    // Compiles invalidate types per project namespace, so the outgoing
    // project's registrations must be cleared here or they outlive it.
    this.env.brainServices.runtime.types.removeUserTypes();
    this._lastUserTileMetadata = undefined;
    this._installedSnapshots = {};
    this._installedContent = new Map();
    this._fetchFailures = new Map();
    this._lastCompileResult = undefined;
    this.setCompileDiagnostics(undefined);
    this.setLastResolution(undefined);
    this._accountedExtensions = {};
    this._compiler = undefined;
    this._servedFileSystem = undefined;
    this.bumpDocRevision();
    this.teardownBridge();
  }

  private async loadProject(reason: ProjectChangeReason): Promise<void> {
    await this.initCompiler();
    this.absorbCatalogMovesOutcome(await this.applyCatalogMoves());
    await this.loadBrainsFromProject();
    this._loadedProjectId = this.openProject.manifest.id;
    if (reason === "started") {
      return;
    }
    for (const listener of this._projectLoadedListeners) {
      listener(reason);
    }
  }

  // ---------------------------------------------------------------------------
  // Brain rebuild flush
  // ---------------------------------------------------------------------------

  flushPendingBrainRebuilds(): void {
    if (!this._pendingBrainRebuild) {
      return;
    }
    this._pendingBrainRebuild = false;
    try {
      this.env.rebuildInvalidatedBrains();
    } catch (err) {
      logger.warn("Failed to rebuild invalidated brains:", err);
    }
  }

  // ---------------------------------------------------------------------------
  // User tile metadata
  // ---------------------------------------------------------------------------

  get lastUserTileMetadata(): readonly UserTileMetadata[] | undefined {
    return this._lastUserTileMetadata;
  }

  /**
   * Error compile diagnostics of the user tile registered under `key` together
   * with the defining source file's path, from the latest workspace compile.
   * Undefined when the tile compiled cleanly, produced only warnings or infos,
   * or is absent from the latest compile. Each stored diagnostic is the
   * compiler's verbatim object, exposing `message`, `severity`, and
   * `line`/`column`.
   */
  getTileCompileDiagnostics(key: ActionKey): TileCompileDiagnostics | undefined {
    return this._tileCompileDiagnostics.get(key);
  }

  // ---------------------------------------------------------------------------
  // Doc / VFS revision (useSyncExternalStore pattern)
  // ---------------------------------------------------------------------------

  /** A number that changes with the registered tiles and their documentation. */
  get docRevision(): number {
    return this._docRevision;
  }

  bumpDocRevision(): void {
    this._docRevision++;
    for (const listener of this._docRevisionListeners) {
      listener();
    }
  }

  bumpVfsRevision(): void {
    this._vfsRevision++;
    for (const listener of this._vfsRevisionListeners) {
      listener();
    }
  }

  /**
   * Subscribe to {@link docRevision}, for `useSyncExternalStore` and for whoever
   * keeps what depends on the registered tiles. The revision bumps after each
   * compile that applied its tiles, whether or not one of them changed, and as a
   * project unloads. The environment's tile catalogs and the cached brains are
   * current when the listeners are called, which is in the order they
   * subscribed; bring a brain kept elsewhere up to date here with
   * `IBrainDef.resolvePlacedTiles`. Returns an unsubscribe function.
   */
  subscribeToDocRevision = (listener: () => void): (() => void) => {
    this._docRevisionListeners.add(listener);
    return () => this._docRevisionListeners.delete(listener);
  };

  /**
   * Subscribe to brain-diagnostics revision changes for
   * `useSyncExternalStore`. The revision bumps whenever the diagnostics a brain
   * surfaces may have changed: after each extension transaction, after each brain
   * save, and after each workspace compile (which can change a used tile's
   * broken/clean status). Returns an unsubscribe function.
   */
  subscribeToBrainDiagnostics = (listener: () => void): (() => void) => {
    this._brainDiagnosticsListeners.add(listener);
    return () => this._brainDiagnosticsListeners.delete(listener);
  };

  /** Snapshot of the current brain-diagnostics revision for `useSyncExternalStore`. */
  getBrainDiagnosticsRevision = (): number => {
    return this._brainDiagnosticsRevision;
  };

  private bumpBrainDiagnosticsRevision(): void {
    this._brainDiagnosticsRevision++;
    for (const listener of this._brainDiagnosticsListeners) {
      listener();
    }
  }

  /**
   * Subscribe to workspace-compile diagnostic changes for
   * `useSyncExternalStore`. The listener fires after every workspace compile
   * and on project unload. Returns an unsubscribe function.
   */
  subscribeToCompileDiagnostics = (listener: () => void): (() => void) => {
    this._compileDiagnosticsListeners.add(listener);
    return () => this._compileDiagnosticsListeners.delete(listener);
  };

  /** Snapshot of the latest workspace compile's diagnostics for `useSyncExternalStore`; empty when clean. */
  getCompileDiagnosticsSnapshot = (): readonly WorkspaceCompileDiagnostic[] => {
    return this._compileDiagnostics;
  };

  /** Record a compile's per-file diagnostics as one flat located list and notify subscribers. */
  private setCompileDiagnostics(result: WorkspaceCompileResult | undefined): void {
    // Rebuilt from the latest compile so a fixed tile drops out and a newly
    // broken tile appears; cleared to empty when a project unloads.
    this._tileCompileDiagnostics = result ? collectTileSourceCompileErrors(result) : new Map();

    const diagnostics: WorkspaceCompileDiagnostic[] = [];
    for (const [path, entries] of result?.files ?? []) {
      for (const entry of entries) {
        diagnostics.push({ ...entry, path });
      }
    }
    if (diagnostics.length === 0 && this._compileDiagnostics.length === 0) {
      return;
    }
    this._compileDiagnostics = diagnostics.length === 0 ? NO_COMPILE_DIAGNOSTICS : diagnostics;
    for (const listener of this._compileDiagnosticsListeners) {
      listener();
    }
  }

  getDocRevisionSnapshot = (): number => {
    return this._docRevision;
  };

  subscribeToVfsRevision = (listener: () => void): (() => void) => {
    this._vfsRevisionListeners.add(listener);
    return () => this._vfsRevisionListeners.delete(listener);
  };

  getVfsRevisionSnapshot = (): number => {
    return this._vfsRevision;
  };

  // ---------------------------------------------------------------------------
  // Bridge (optional -- only available if bridgeUrl was provided)
  // ---------------------------------------------------------------------------

  initBridge(): void {
    if (!this._bridgeUrl || !this._compiler) {
      return;
    }

    this.teardownBridge();

    this._bridge = createBridgeProject({
      projectCompiler: this._compiler,
      servedFileSystem: this.servedProjectFileSystem,
      bridgeUrl: this._bridgeUrl,
      bindingToken: this._loadBindingToken(),
      onBindingTokenChange: (token) => {
        this._saveBindingToken(token);
      },
    });

    this.wireBridgeState(this._bridge.bridge);
  }

  connectBridge(): void {
    if (!this._bridge) {
      this.initBridge();
    }

    if (!this._bridge || this._bridge.bridge.snapshot().status !== "disconnected") {
      return;
    }

    this._bridge.bridge.start();
  }

  disconnectBridge(): void {
    this._bridge?.bridge.stop();
  }

  /**
   * Ends the bridge's session on purpose, as `AppBridge.end()` does, and
   * discards the bridge, so the next `connectBridge()` opens a new one
   * presenting the token `loadBindingToken` returns then.
   */
  endBridge(): void {
    this._bridge?.bridge.end();
    this.teardownBridge();
  }

  private teardownBridge(): void {
    this._bridgeStateUnsub?.();
    this._bridgeStateUnsub = undefined;
    this._bridgeWelcomeUnsub?.();
    this._bridgeWelcomeUnsub = undefined;
    this._remoteChangeUnsub?.();
    this._remoteChangeUnsub = undefined;
    this._bridge?.bridge.stop();
    this._bridge = undefined;

    if (this._bridgeStatus !== "disconnected") {
      this._bridgeStatus = "disconnected";
      for (const listener of this._bridgeStatusListeners) {
        listener();
      }
    }

    if (this._bridgeJoinCode !== undefined) {
      this._bridgeJoinCode = undefined;
      for (const listener of this._bridgeJoinCodeListeners) {
        listener();
      }
    }

    this.setBridgeErrorCode(undefined);
    this.setBridgePaired(false);
  }

  updateBridgeUrl(bridgeUrl: string): void {
    this._bridgeUrl = bridgeUrl;
    if (!this._bridge) {
      return;
    }
    const shouldStart = this._bridgeStatus !== "disconnected";
    this._bridgeStateUnsub?.();
    this._bridgeStateUnsub = undefined;
    this._bridge.recreateBridge(bridgeUrl);
    this.wireBridgeState(this._bridge.bridge);
    if (shouldStart) {
      this._bridge.bridge.start();
    }
  }

  subscribeToBridgeStatus = (listener: () => void): (() => void) => {
    this._bridgeStatusListeners.add(listener);
    return () => this._bridgeStatusListeners.delete(listener);
  };

  getBridgeStatusSnapshot = (): AppBridgeState => {
    return this._bridgeStatus;
  };

  subscribeToBridgeJoinCode = (listener: () => void): (() => void) => {
    this._bridgeJoinCodeListeners.add(listener);
    return () => this._bridgeJoinCodeListeners.delete(listener);
  };

  getBridgeJoinCodeSnapshot = (): string | undefined => {
    return this._bridgeJoinCode;
  };

  /** Subscribes to changes of {@link getBridgeErrorCodeSnapshot}. Returns an unsubscribe function. */
  subscribeToBridgeErrorCode = (listener: () => void): (() => void) => {
    this._bridgeErrorCodeListeners.add(listener);
    return () => this._bridgeErrorCodeListeners.delete(listener);
  };

  /**
   * Stable code of the failure that ended the bridge's latest connection, or
   * `undefined` when none did. Cleared when the bridge connects again.
   */
  getBridgeErrorCodeSnapshot = (): BridgeSessionErrorCode | undefined => {
    return this._bridgeErrorCode;
  };

  /** Subscribes to changes of {@link getBridgePairedSnapshot}. Returns an unsubscribe function. */
  subscribeToBridgePaired = (listener: () => void): (() => void) => {
    this._bridgePairedListeners.add(listener);
    return () => this._bridgePairedListeners.delete(listener);
  };

  /**
   * `true` while the bridge's session is connected with its counterpart:
   * from each welcome the bridge accepts until the counterpart is reported
   * away or the bridge's connection is no longer open.
   */
  getBridgePairedSnapshot = (): boolean => {
    return this._bridgePaired;
  };

  /**
   * Apply a project file change observed outside the app (a folder-session
   * external edit): applies it to the project file system and the workspace
   * compiler, recompiles, and absorbs any `wendoo.json` manifest change.
   */
  applyExternalProjectFileChange(change: ProjectFileChange): void {
    this.projectFileSystem.applyRemoteChange(change);
    if (this._compiler) {
      this._compiler.compiler.applyWorkspaceChange(change);
      this._compiler.compiler.compile();
    }
    this.handleRemoteProjectFileChange(change);
  }

  /**
   * Absorb a project file change made by a remote peer: bumps the VFS
   * revision, and a `wendoo.json` write is diffed against the active
   * manifest -- an extensions change runs through the install transaction and
   * the remaining synced fields patch the manifest. The change itself must
   * already be applied to the project file system.
   */
  handleRemoteProjectFileChange(change: ProjectFileChange): void {
    this.bumpVfsRevision();
    if (change.action === "write" && change.path === WENDOO_JSON_PATH && this.projectManager.activeProject) {
      const manifestText = fileContentText(change.content);
      const patch =
        manifestText === undefined
          ? undefined
          : diffWendooJsonToManifest(manifestText, this.projectManager.activeProject.manifest);
      if (patch) {
        // An extensions change flows through the install transaction, the
        // same pipeline the extension browser uses; the remaining synced
        // fields patch the manifest directly.
        const { extensions, ...rest } = patch;
        if (extensions !== undefined) {
          void this.updateProjectExtensions(extensions, { origin: "sync" });
        }
        if (Object.keys(rest).length > 0) {
          void this.projectManager.updateActive(rest);
        }
      }
    }
  }

  private wireBridgeState(bridge: AppBridge): void {
    this._bridgeStateUnsub?.();
    this._bridgeWelcomeUnsub?.();
    this._remoteChangeUnsub?.();
    this._bridgeStateUnsub = bridge.onStateChange(() => {
      this.applyBridgeSnapshot(bridge);
    });
    this._bridgeWelcomeUnsub = bridge.onWelcome(() => {
      this.setBridgePaired(true);
      if (!this._bridgePairingReported) {
        this._bridgePairingReported = true;
        trackHostEvent(this.env.telemetry, "bridge.paired");
      }
    });
    this._remoteChangeUnsub = bridge.onRemoteChange((change: ProjectFileChange) => {
      this.handleRemoteProjectFileChange(change);
    });
    this.applyBridgeSnapshot(bridge);
  }

  private applyBridgeSnapshot(bridge: AppBridge): void {
    const snapshot = bridge.snapshot();

    if (snapshot.status !== this._bridgeStatus) {
      this._bridgeStatus = snapshot.status;
      for (const listener of this._bridgeStatusListeners) {
        listener();
      }
    }

    if (snapshot.joinCode !== this._bridgeJoinCode) {
      this._bridgeJoinCode = snapshot.joinCode;
      for (const listener of this._bridgeJoinCodeListeners) {
        listener();
      }
    }

    this.setBridgeErrorCode(snapshot.errorCode);
    if (snapshot.status !== "connected" || snapshot.counterpartAway) {
      this.setBridgePaired(false);
    }
  }

  private setBridgeErrorCode(errorCode: BridgeSessionErrorCode | undefined): void {
    if (errorCode === this._bridgeErrorCode) {
      return;
    }
    this._bridgeErrorCode = errorCode;
    if (errorCode !== undefined) {
      trackHostEvent(this.env.telemetry, "bridge.fail", { code: errorCode });
    }
    for (const listener of this._bridgeErrorCodeListeners) {
      listener();
    }
  }

  private setBridgePaired(paired: boolean): void {
    if (paired === this._bridgePaired) {
      return;
    }
    this._bridgePaired = paired;
    for (const listener of this._bridgePairedListeners) {
      listener();
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Stable empty warnings array, the snapshot value while no resolution is recorded. */
const NO_RESOLUTION_WARNINGS: readonly ExtensionResolutionWarning[] = [];

/** Identity key of a resolution warning: the fields that name the same finding across sources. */
function resolutionWarningKey(warning: ExtensionResolutionWarning): string {
  const reference = "reference" in warning ? warning.reference : "";
  const code = warning.kind === "catalog-move-failed" ? warning.code : "";
  return `${warning.kind} ${warning.origin} ${reference} ${code}`;
}

function logWorkspaceCompile(result: WorkspaceCompileResult): void {
  const resultsByPath = result.projectResult.results;

  for (const [path, diagnostics] of result.files) {
    if (diagnostics.length > 0) {
      logger.warn(`[user-tile-compiler] ${path}: ${diagnostics.length} diagnostic(s)`);
      for (const diagnostic of diagnostics) {
        const range = diagnostic.range;
        logger.warn(`  ${path}:${range.startLine}:${range.startColumn} - ${diagnostic.message}`);
      }
      continue;
    }

    const program = resultsByPath.get(path)?.program;
    if (program) {
      logger.debug(`[user-tile-compiler] ${path}: compiled ${program.kind} "${program.name}"`);
    }
  }
}

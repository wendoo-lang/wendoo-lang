import {
  createAssistant,
  createBrowserProviderStorage,
  createEditedBrainWorkspaces,
  createPersonActivity,
  initialPanelStanding,
} from "@wendoo/assistant-panel";
import type { ITileCatalog } from "@wendoo/core/brain";
import { DocsSidebar, DocsSidebarProvider } from "@wendoo/docs";
import { kOpeningPanelShare, Toaster } from "@wendoo/ui";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { name as simName } from "../package.json";
import { dataTypeIconMap, dataTypeNameMap } from "./brain/editor/data-type-icons";
import { createVfsAwareVisualProvider } from "./brain/editor/visual-provider";
import { useEcosimEnvironment } from "./contexts/ecosim-environment";
import { appTileDocContent, createDocsRegistry } from "./docs/docs-registry";
import { HomeView } from "./HomeView";
import { openingEditorZoom } from "./hooks/use-editor-place";
import { useProjectActions } from "./hooks/use-project-actions";
import { useProjectNotices } from "./hooks/use-project-notices";
import { useSignOutNotice } from "./hooks/use-sign-out-notice";
import { ProjectView } from "./ProjectView";
import { assistantProviders } from "./services/assistant-providers";
import { ecosimEmbeddedExtensions } from "./services/ecosim-embedded-extensions";
import {
  addEcosimLibrary,
  buildEcosimLibraryShelf,
  ecosimFeaturedNamespaces,
} from "./services/ecosim-extension-browser";
import { ecosimTargetFacts } from "./services/ecosim-target-facts";
import { isFolderHostMode } from "./services/folder-host-mode";
import { storageSignIn, watchForLeaving } from "./services/identity";
import { ecosimLibraryOfferToasts } from "./services/library-offer-toasts";
import { pageIdentity } from "./services/page-identity";

/** The app: the home screen or the open project, with the documentation panel and the notices over both. */
function App() {
  const store = useEcosimEnvironment();
  const { assistant, assistantWorkspaces } = useMemo(() => {
    const target = ecosimTargetFacts(appTileDocContent);
    const activity = createPersonActivity();
    const workspaces = createEditedBrainWorkspaces({
      environment: store.env,
      tileDocs: target.tileDocs(),
      activity,
      featuring: () => ({
        featured: ecosimFeaturedNamespaces,
        ...(store.activeProjectManifest ? { hostNamespace: store.activeProjectManifest.id } : {}),
      }),
      libraryShelf: () => buildEcosimLibraryShelf(store.activeProjectManifest?.extensions, ecosimEmbeddedExtensions),
      installLibrary: (coordinate) =>
        addEcosimLibrary(
          store.host,
          store.activeProjectManifest?.extensions,
          ecosimEmbeddedExtensions,
          coordinate,
          ecosimLibraryOfferToasts
        ),
    });
    return {
      assistantWorkspaces: workspaces,
      assistant: createAssistant({
        providers: assistantProviders(isFolderHostMode(), pageIdentity),
        storage: createBrowserProviderStorage({
          appName: simName,
          signIn: isFolderHostMode() || !pageIdentity ? undefined : storageSignIn(pageIdentity.current),
        }),
        manifest: target.manifest(),
        workspace: workspaces.workspaceFor,
        scope: () => store.activeProjectManifest?.id,
        activity,
        telemetry: store.env.telemetry,
      }),
    };
  }, [store]);
  useEffect(
    () => pageIdentity && watchForLeaving(pageIdentity.current, () => assistant.forgetConversations()),
    [assistant]
  );
  useEffect(() => store.brainEdits.followTurns(assistant), [store, assistant]);
  const [panelStanding, setPanelStanding] = useState(initialPanelStanding);
  const [editorZoom, setEditorZoom] = useState(openingEditorZoom);
  const [panelShare, setPanelShare] = useState(kOpeningPanelShare);
  const [seenTurns] = useState(() => new Set<string>());
  const projectActions = useProjectActions();
  useProjectNotices();
  useSignOutNotice();
  const view = useSyncExternalStore(store.subscribeToView, store.getView);
  const arrivalRef = useRef<HTMLElement>(null);
  const shownViewRef = useRef(view);
  useEffect(() => {
    if (shownViewRef.current === view) return;
    shownViewRef.current = view;
    arrivalRef.current?.focus();
  }, [view]);

  const docRevision = useSyncExternalStore(store.subscribeToDocRevision, store.getDocRevisionSnapshot);
  const vfsRevision = useSyncExternalStore(store.subscribeToVfsRevision, store.getVfsRevisionSnapshot);
  const docsResolveTileVisual = useMemo(() => {
    // A VFS revision bump re-creates the resolver so docs tiles re-resolve
    // their asset URLs against the new generation.
    void vfsRevision;
    return createVfsAwareVisualProvider((url) => store.resolveVfsAssetUrl(url));
  }, [store, vfsRevision]);
  const docsRegistry = useMemo(() => {
    void docRevision;
    return createDocsRegistry(store.userTileDocEntries);
  }, [docRevision, store]);
  const docsLibraries = useMemo(() => {
    void docRevision;
    return store.host.installedLibraries;
  }, [docRevision, store]);
  const docsTileCatalog = useMemo<ITileCatalog>(() => {
    return {
      get: (tileId: string) => {
        for (const catalog of store.env.tileCatalogs()) {
          const def = catalog.get(tileId);
          if (def) return def;
        }
        return undefined;
      },
    } as ITileCatalog;
  }, [store]);

  return (
    <DocsSidebarProvider
      registry={docsRegistry}
      tileCatalog={docsTileCatalog}
      brainServices={store.env.brainServices}
      libraries={docsLibraries}
      dataTypeNames={dataTypeNameMap}
      dataTypeIcons={dataTypeIconMap}
      showDocsPageLinks={store.chrome.showDocsPageLinks}
      printTransport={store.printTransport}
      resolveTileVisual={docsResolveTileVisual}
    >
      {view === "home" ? (
        <HomeView assistant={assistant} projectActions={projectActions} arrivalRef={arrivalRef} />
      ) : (
        <ProjectView
          assistant={assistant}
          assistantWorkspaces={assistantWorkspaces}
          projectActions={projectActions}
          panelStanding={panelStanding}
          onPanelStandingChange={setPanelStanding}
          seenTurns={seenTurns}
          editorZoom={{ value: editorZoom, onChange: setEditorZoom }}
          panelShare={{ value: panelShare, onChange: setPanelShare }}
          arrivalRef={arrivalRef}
        />
      )}

      {/* Docs sidebar -- fixed overlay, sibling to main layout */}
      <DocsSidebar />
      <Toaster />
    </DocsSidebarProvider>
  );
}

export default App;

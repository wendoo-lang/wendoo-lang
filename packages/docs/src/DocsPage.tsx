import type { BrainServices, IBrainTileDef, ITileCatalog } from "@wendoo/core/brain";
import type { CustomLiteralType } from "@wendoo/ui/brain-editor/BrainEditorContext";
import type { TileSourceLibrary } from "@wendoo/ui/brain-editor/tile-library-groups";
import type { TileVisual } from "@wendoo/ui/brain-editor/types";
import { BookOpen, ChevronLeft, Printer } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { DocsPrintView } from "./DocsPrintView";
import type { DocsRegistry } from "./DocsRegistry";
import { DocsPanelContent, tileEntryVisual } from "./DocsSidebar";
import { DocsSidebarProvider, type DocTab, useDocsSidebar } from "./DocsSidebarContext";
import { type DocsPageTab, docsPagePath } from "./docs-path";
import { type DocsSite, docsPageSummary, setCanonicalUrl } from "./page-head";
import { useDocsPrint } from "./useDocsPrint";

// ---------------------------------------------------------------------------
// URL <-> docs state mapping
// ---------------------------------------------------------------------------

/**
 * The tabs the standalone route can land on. `keyboard` is absent: it reads the
 * editor's current mode, and no editor stands on this route.
 */
const VALID_TABS = new Set<string>(["tiles", "patterns", "concepts"]);

function parseDocsUrl(pathname: string): { tab: DocsPageTab; key: string | null } {
  const stripped = pathname.replace(/^\/docs\/?/, "");
  const parts = stripped.split("/").filter(Boolean);
  const tab = (VALID_TABS.has(parts[0]) ? parts[0] : "tiles") as DocsPageTab;
  const key = parts[1] ? decodeURIComponent(parts[1]) : null;
  return { tab, key };
}

/** The page tab `tab` stands for on this route, where the keyboard tab is never shown. */
function pageTab(tab: DocTab): DocsPageTab {
  return tab === "keyboard" ? "tiles" : tab;
}

// ---------------------------------------------------------------------------
// URL sync hook -- pushes state changes to the URL and handles popstate
// ---------------------------------------------------------------------------

function useDocsUrlSync(): void {
  const { activeTab, navKey, navTab, setTab, navigateToEntry, navigateBack } = useDocsSidebar();
  const prevPath = useRef(window.location.pathname);

  // Push URL when docs state changes
  useEffect(() => {
    const path = docsPagePath(pageTab(navTab ?? activeTab), navKey);
    if (path !== prevPath.current) {
      prevPath.current = path;
      history.pushState(null, "", path);
    }
  }, [activeTab, navKey, navTab]);

  // Handle browser back/forward
  const handlePopState = useCallback(() => {
    const { tab, key } = parseDocsUrl(window.location.pathname);
    prevPath.current = window.location.pathname;
    if (key) {
      navigateToEntry(tab, key);
    } else {
      navigateBack();
      setTab(tab);
    }
  }, [setTab, navigateToEntry, navigateBack]);

  useEffect(() => {
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [handlePopState]);
}

// ---------------------------------------------------------------------------
// Document head -- title, description and canonical address of the open page
// ---------------------------------------------------------------------------

/**
 * Keeps the document's title, description and canonical address those of the
 * page shown, and does nothing without a `site`. A page with no description of
 * its own shows the one the document loaded with, and an address naming no
 * entry of the registry counts as the list it falls under.
 */
function useDocsPageHead(site: DocsSite | undefined): void {
  const { activeTab, navKey, navTab, registry, tileCatalog, resolveTileVisual } = useDocsSidebar();
  const siteUrl = site?.url;
  const siteName = site?.name;
  const loadedDescription = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (siteUrl === undefined || siteName === undefined) return;
    const tab = pageTab(navTab ?? activeTab);
    const key = navKey !== null && registry[tab].has(navKey) ? navKey : null;
    const tileLabel = (tileId: string) =>
      tileEntryVisual(tileCatalog, resolveTileVisual, tileId, registry.tiles.get(tileId)).label;
    const { title, description } = docsPageSummary(registry, tab, key, tileLabel);
    document.title = `${title} | ${siteName}`;
    setCanonicalUrl(new URL(docsPagePath(tab, key), siteUrl).href);
    const meta = document.head.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (meta) {
      loadedDescription.current ??= meta.content;
      meta.content = description ?? loadedDescription.current;
    }
  }, [siteUrl, siteName, activeTab, navKey, navTab, registry, tileCatalog, resolveTileVisual]);
}

// ---------------------------------------------------------------------------
// Layout -- full-page docs view
// ---------------------------------------------------------------------------

export interface DocsPageLayoutProps {
  /** Label displayed in the back link (top-left). Defaults to "Home". */
  backLabel?: string;
  /** URL the back link navigates to. Defaults to "/". */
  backHref?: string;
  /** The site this page is served from. Without one, the document's title and canonical address are left alone. */
  site?: DocsSite;
}

function DocsPageLayout({ backLabel = "Home", backHref = "/", site }: DocsPageLayoutProps) {
  useDocsUrlSync();
  useDocsPageHead(site);
  const searchRef = useRef<HTMLInputElement>(null);
  const { navKey, navTab, registry } = useDocsSidebar();
  const { printContent, triggerPrint, getPrintRoot } = useDocsPrint();

  const detailContent = useMemo(() => {
    if (!navKey || !navTab) return null;
    if (navTab === "tiles") return registry.tiles.get(navKey)?.content ?? null;
    if (navTab === "patterns") return registry.patterns.get(navKey)?.content ?? null;
    if (navTab === "concepts") return registry.concepts.get(navKey)?.content ?? null;
    return null;
  }, [navKey, navTab, registry]);

  const canPrint = detailContent !== null;

  return (
    <div className="h-screen p-safe-area flex flex-col bg-background text-foreground">
      {/* Header */}
      <header className="flex items-center gap-3 px-4 py-3 border-b border-border shrink-0">
        <a
          href={backHref}
          className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          {backLabel}
        </a>
        <div className="flex items-center gap-2 text-foreground">
          <BookOpen className="w-4 h-4" aria-hidden="true" />
          <span className="text-sm font-semibold tracking-tight">Documentation</span>
        </div>
        {canPrint && (
          <button
            type="button"
            onClick={() => triggerPrint(detailContent)}
            className="ml-auto flex items-center justify-center w-7 h-7 rounded text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
            aria-label="Print this page"
            title="Print this page"
          >
            <Printer className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </header>

      {/* Content */}
      <div className="flex-1 min-h-0 flex flex-col max-w-3xl mx-auto w-full">
        <DocsPanelContent tabBarClassName="py-2.5 text-sm" scrollClassName="p-4 md:p-6" searchRef={searchRef} />
      </div>

      {printContent && createPortal(<DocsPrintView content={printContent} />, getPrintRoot())}
    </div>
  );
}

// ---------------------------------------------------------------------------
// DocsPage -- standalone entry point
// ---------------------------------------------------------------------------

export interface DocsPageProps {
  /** The docs registry to use. */
  registry: DocsRegistry;
  /** Optional tile catalog for label/icon resolution without global brain services. */
  tileCatalog?: ITileCatalog;
  /** Optional BrainServices instance for direct access. */
  brainServices?: BrainServices;
  /** Installed libraries of the active project; the tiles tab subgroups entries attributed to them. */
  libraries?: readonly TileSourceLibrary[];
  /** App-supplied friendly type names keyed by type id. */
  dataTypeNames?: ReadonlyMap<string, string>;
  /** App-supplied type icon URLs keyed by type id. */
  dataTypeIcons?: ReadonlyMap<string, string>;
  /** App-defined literal types, the ones the app gives its brain editor (default none). */
  customLiteralTypes?: readonly CustomLiteralType[];
  /** Optional tile visual resolver for app-provided labels, icons, and colors. */
  resolveTileVisual?: (tileDef: IBrainTileDef) => TileVisual | undefined;
  /** Label displayed in the back link (top-left). Defaults to "Home". */
  backLabel?: string;
  /** URL the back link navigates to. Defaults to "/". */
  backHref?: string;
  /** The site this page is served from. Without one, the document's title and canonical address are left alone. */
  site?: DocsSite;
  /** Optional extra children rendered alongside the layout (e.g. a Toaster). */
  children?: React.ReactNode;
}

export function DocsPage({
  registry,
  tileCatalog,
  brainServices,
  libraries,
  dataTypeNames,
  dataTypeIcons,
  customLiteralTypes,
  resolveTileVisual,
  backLabel,
  backHref,
  site,
  children,
}: DocsPageProps) {
  const { tab, key } = useMemo(() => parseDocsUrl(window.location.pathname), []);

  return (
    <DocsSidebarProvider
      registry={registry}
      tileCatalog={tileCatalog}
      brainServices={brainServices}
      libraries={libraries}
      dataTypeNames={dataTypeNames}
      dataTypeIcons={dataTypeIcons}
      customLiteralTypes={customLiteralTypes}
      resolveTileVisual={resolveTileVisual}
      initialTab={tab}
      initialNavKey={key}
      initialNavTab={key ? tab : null}
    >
      <DocsPageLayout backLabel={backLabel} backHref={backHref} site={site} />
      {children}
    </DocsSidebarProvider>
  );
}

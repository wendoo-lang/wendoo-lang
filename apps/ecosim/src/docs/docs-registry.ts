// ---------------------------------------------------------------------------
// Docs registry builder -- thin wrapper that passes sim-specific manifests
// and Vite-globbed content to the shared buildDocsRegistry() factory.
// ---------------------------------------------------------------------------

import type { TileDocContent } from "@wendoo/assistant-bridge";
import type { DocsConceptEntry, DocsTileEntry } from "@wendoo/docs";
import { buildDocsRegistry } from "@wendoo/docs";
import { appPatternDocs, appTileDocs } from "./manifest";

// -- App English content via Vite eager glob --------------------------------

const appTileModules = import.meta.glob<string>("./content/en/tiles/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

const appPatternModules = import.meta.glob<string>("./content/en/patterns/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

const appConceptModules = import.meta.glob<string>("./content/en/concepts/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Extract the filename stem from a glob path like "./content/en/tiles/see.md". */
function contentKeyFromPath(p: string): string {
  const filename = p.split("/").pop() ?? "";
  return filename.replace(/\.md$/, "");
}

/** Turn a Vite glob result into a simple key -> content map. */
function buildContentMap(modules: Record<string, string>): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [path, content] of Object.entries(modules)) {
    map[contentKeyFromPath(path)] = content;
  }
  return map;
}

/** The app's tile documentation as the page bundles it: raw markdown keyed by content key. */
export const appTileDocContent: TileDocContent = buildContentMap(appTileModules);

// ---------------------------------------------------------------------------
// Build the registry
// ---------------------------------------------------------------------------

const APP_CONCEPT_TITLES: Record<string, string> = {
  vscode: "Connect VS Code",
  about: "About This App",
  assistant: "The AI Assistant",
  "world-details": "World Details",
};

const APP_CONCEPT_TAGS: Record<string, string[]> = {
  vscode: ["vscode", "bridge", "typescript"],
  about: [],
  assistant: ["ai", "provider", "key", "hugging face", "anthropic", "openai", "local model"],
  "world-details": ["energy", "population", "liveliness", "score", "obstacle", "wall", "debug draw"],
};

/** The app concepts listed before the core concepts, in order. */
const LEADING_CONCEPTS = ["about", "assistant"];

/** The order of the app concepts listed after the core concepts; any other id follows them. */
const APP_CONCEPT_ORDER = ["world-details", "vscode"];

const appConceptContent = buildContentMap(appConceptModules);

function conceptEntry(id: string): DocsConceptEntry {
  return {
    id,
    title: APP_CONCEPT_TITLES[id] ?? id,
    tags: APP_CONCEPT_TAGS[id] ?? [],
    content: appConceptContent[id],
  };
}

export function createDocsRegistry(userTileDocEntries: readonly DocsTileEntry[]) {
  const registry = buildDocsRegistry({
    leadingConcepts: LEADING_CONCEPTS.map(conceptEntry),
    appTiles: {
      meta: appTileDocs,
      content: appTileDocContent,
    },
    appPatterns: {
      meta: appPatternDocs,
      content: buildContentMap(appPatternModules),
    },
  });

  const otherConcepts = Object.keys(appConceptContent).filter(
    (id) => !LEADING_CONCEPTS.includes(id) && !APP_CONCEPT_ORDER.includes(id)
  );
  registry.register({ concepts: [...APP_CONCEPT_ORDER, ...otherConcepts].map(conceptEntry) });

  const userTileDocs = userTileDocEntries;
  if (userTileDocs.length > 0) {
    registry.register({ tiles: [...userTileDocs] });
  }

  return registry;
}

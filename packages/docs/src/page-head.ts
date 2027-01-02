import type { DocsRegistry } from "./DocsRegistry";
import type { DocsPageTab } from "./docs-path";

/** The site a standalone docs page is served from, as search engines see it. */
export interface DocsSite {
  /** Origin of the site, e.g. "https://ecosim.playwendoo.com". */
  url: string;
  /** Name that ends every docs page title, e.g. "Wendoo Ecosystem docs". */
  name: string;
}

/** What a docs page tells a search engine about itself. */
export interface DocsPageSummary {
  title: string;
  /** Plain text of the page's first paragraph, or undefined for a list and for a page that has none. */
  description: string | undefined;
}

const LIST_TITLES: Readonly<Record<DocsPageTab, string>> = {
  tiles: "Tiles",
  patterns: "Patterns",
  concepts: "Concepts",
};

/** The text of the level-one heading of `content`, or undefined when it has none. */
function headingOf(content: string | undefined): string | undefined {
  return content ? /^# +(.+)$/m.exec(content)?.[1]?.trim() : undefined;
}

/** `markdown` without its fenced blocks. */
function withoutFences(markdown: string): string {
  return markdown.replace(/^```[\s\S]*?^```[^\S\n]*$/gm, "");
}

/** Resolves the label a tile shows, from its tile id. */
type TileLabel = (tileId: string) => string;

/** The plain text of one markdown paragraph, each reference replaced by the title of the page it names. */
function plainText(paragraph: string, registry: DocsRegistry, tileLabel: TileLabel): string {
  return paragraph
    .replace(/`(tile|concept|tag):([^`]+)`/g, (_match, kind: string, id: string) => {
      if (kind === "tag") return "";
      if (kind === "concept") return registry.concepts.get(id)?.title ?? id;
      return headingOf(registry.tiles.get(id)?.content) ?? tileLabel(id);
    })
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The first paragraph of running text in `content`, as plain text. */
function firstParagraph(content: string, registry: DocsRegistry, tileLabel: TileLabel): string | undefined {
  for (const block of withoutFences(content).split(/\n\s*\n/)) {
    const trimmed = block.trim();
    if (!trimmed || /^(#|\||>|[-*+] |\d+\. |---)/.test(trimmed)) continue;
    const text = plainText(trimmed, registry, tileLabel);
    if (text) return text;
  }
  return undefined;
}

/**
 * The title and description of the docs page showing the entry `key` names on
 * `tab`, or the list of `tab` when `key` is null. An entry is titled by its
 * level-one heading. One without a heading is titled by its registered title,
 * or by `tileLabel` for a tile.
 */
export function docsPageSummary(
  registry: DocsRegistry,
  tab: DocsPageTab,
  key: string | null,
  tileLabel: TileLabel
): DocsPageSummary {
  if (key === null) return { title: LIST_TITLES[tab], description: undefined };
  const content = registry[tab].get(key)?.content;
  const registeredTitle = tab === "tiles" ? tileLabel(key) : (registry[tab].get(key)?.title ?? key);
  return {
    title: headingOf(content) ?? registeredTitle,
    description: content ? firstParagraph(content, registry, tileLabel) : undefined,
  };
}

/** Sets the address search engines list the current page under, adding the document's canonical link if it has none. */
export function setCanonicalUrl(url: string): void {
  let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "canonical";
    document.head.append(link);
  }
  link.href = url;
}

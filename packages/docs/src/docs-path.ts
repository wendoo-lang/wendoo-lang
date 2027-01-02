/** The tabs that have standalone docs pages. */
export type DocsPageTab = "tiles" | "patterns" | "concepts";

/**
 * Path of a standalone docs page: the page of the entry `key` names on `tab`,
 * or the list `tab` shows when `key` is null or absent.
 */
export function docsPagePath(tab: DocsPageTab, key?: string | null): string {
  return key ? `/docs/${tab}/${encodeURIComponent(key)}` : `/docs/${tab}`;
}

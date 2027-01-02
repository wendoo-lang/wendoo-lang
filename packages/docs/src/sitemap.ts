import { type DocsPageTab, docsPagePath } from "./docs-path.ts";

/** Entry keys a sitemap lists, by the tab their standalone docs pages belong to. */
export type SitemapDocsKeys = Readonly<Record<DocsPageTab, readonly string[]>>;

/** Options for {@link docsSitemap}. */
export interface DocsSitemapOptions {
  /** Origin the app is served from, e.g. "https://ecosim.playwendoo.com". */
  siteUrl: string;
  docs: SitemapDocsKeys;
}

/**
 * Sitemap XML listing the app's home page, the three docs lists, and the
 * standalone page of every entry in `docs`.
 */
export function docsSitemapXml({ siteUrl, docs }: DocsSitemapOptions): string {
  const tabs: readonly DocsPageTab[] = ["tiles", "patterns", "concepts"];
  const paths = ["/", ...tabs.flatMap((tab) => [docsPagePath(tab), ...docs[tab].map((key) => docsPagePath(tab, key))])];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...paths.map((path) => `  <url><loc>${new URL(path, siteUrl).href}</loc></url>`),
    "</urlset>",
    "",
  ].join("\n");
}

/** The part of a Vite plugin's build context {@link docsSitemap} uses. */
interface AssetEmitter {
  emitFile(file: { type: "asset"; fileName: string; source: string }): string;
}

/** Vite plugin that writes {@link docsSitemapXml} to `sitemap.xml` at the root of the build. */
export function docsSitemap(options: DocsSitemapOptions) {
  return {
    name: "wendoo-docs-sitemap",
    generateBundle(this: AssetEmitter) {
      this.emitFile({ type: "asset", fileName: "sitemap.xml", source: docsSitemapXml(options) });
    },
  };
}

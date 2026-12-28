import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const pluginDir = dirname(fileURLToPath(import.meta.url));
const fontsDir = resolve(pluginDir, "assets/fonts");
const preloadedFont = "latinmodern-math.woff2";

/** Every font and font license of the package, as a path under `assets/fonts` with forward slashes. */
const fontFiles = readdirSync(fontsDir, { recursive: true, encoding: "utf8" })
  .map((file) => file.replace(/\\/g, "/"))
  .filter((file) => /\.(woff2|txt)$/.test(file));

/** Points every `url()` in `css` that names a font of the package at that font under `fontsUrl`. */
function rewriteFontUrls(css: string, fontsUrl: string): string {
  return css.replace(/url\(["']?[^"'()]*?assets\/fonts\/([^"'()]+)["']?\)/g, (url, file: string) =>
    fontFiles.includes(file) ? `url("${fontsUrl}/${file}")` : url
  );
}

/**
 * Vite plugin for @wendoo/ui.
 *
 * Handles the fonts under `assets/fonts`, which live in the ui package but must
 * be served as static assets by each consuming app:
 *
 * - transform: rewrites each relative font url() in CSS modules to an absolute
 *   path (covers dev mode where each CSS file is a separate Vite module).
 * - configureServer: serves the fonts from the package source during dev.
 * - transformIndexHtml: injects a <link rel="preload"> tag so the browser
 *   fetches the Latin Modern Math font immediately, before any CSS or JS is
 *   parsed. The pages named in `pagesWithoutFont`, for example
 *   "/sign-in.html", get no such tag.
 * - generateBundle: emits the fonts, with the licenses beside them, into the
 *   build output and rewrites each font url() in all assembled CSS assets
 *   (covers production where @import inlining happens before transform runs).
 */
export function uiPlugin({ pagesWithoutFont = [] }: { pagesWithoutFont?: readonly string[] } = {}) {
  let resolvedBase = "/";
  return {
    name: "wendoo-ui",

    // biome-ignore lint/suspicious/noExplicitAny: Vite types not available in source-only package
    configResolved(config: any) {
      resolvedBase = typeof config.base === "string" && config.base.length > 0 ? config.base : "/";
    },

    transform(code: string, id: string) {
      if (!id.endsWith(".css")) return;
      const rewritten = rewriteFontUrls(code, "/assets/fonts");
      if (rewritten !== code) return { code: rewritten, map: null };
    },

    // biome-ignore lint/suspicious/noExplicitAny: Vite types not available in source-only package
    configureServer(server: any) {
      // biome-ignore lint/suspicious/noExplicitAny: Vite types not available in source-only package
      server.middlewares.use((req: any, res: any, next: () => void) => {
        const file = fontFiles.find((candidate) => req.url === `/assets/fonts/${candidate}`);
        if (file !== undefined) {
          res.setHeader("Content-Type", file.endsWith(".woff2") ? "font/woff2" : "text/plain; charset=utf-8");
          res.end(readFileSync(resolve(fontsDir, file)));
          return;
        }
        next();
      });
    },

    transformIndexHtml(_html: string, { path }: { path: string }) {
      if (pagesWithoutFont.includes(path)) return [];
      const baseWithSlash = resolvedBase.endsWith("/") ? resolvedBase : `${resolvedBase}/`;
      return [
        {
          tag: "link",
          attrs: {
            rel: "preload",
            as: "font",
            type: "font/woff2",
            href: `${baseWithSlash}assets/fonts/${preloadedFont}`,
            crossorigin: "anonymous",
          },
          injectTo: "head" as const,
        },
      ];
    },

    // biome-ignore lint/suspicious/noExplicitAny: Rollup types not available in source-only package
    generateBundle(this: any, _options: any, bundle: Record<string, any>) {
      for (const file of fontFiles) {
        this.emitFile({
          type: "asset",
          fileName: `assets/fonts/${file}`,
          source: readFileSync(resolve(fontsDir, file)),
        });
      }

      // Rewrite the font url()s in all assembled CSS assets. This is the
      // reliable production-build fix: @import inlining happens before
      // transform runs, so the URL must be rewritten here instead. The URL is
      // relative to the CSS asset (both live under assets/), which keeps it
      // valid for any build base.
      for (const asset of Object.values(bundle)) {
        if (asset.type === "asset" && asset.fileName.endsWith(".css") && typeof asset.source === "string") {
          asset.source = rewriteFontUrls(asset.source, "fonts");
        }
      }
    },
  };
}

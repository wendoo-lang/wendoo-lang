/**
 * Lets Node load the modules only Vite provides: `virtual:wendoo-embedded-extensions`,
 * as the empty stub bundle, any `?raw` import, as the file's text, and any `.webp`
 * import, as the file's URL. Import this module first, then the module under test with `await import(...)`.
 */

import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

const VIRTUAL_EMBEDDED_EXTENSIONS = "virtual:wendoo-embedded-extensions";
const RAW_SUFFIX = "?raw";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === VIRTUAL_EMBEDDED_EXTENSIONS) {
      return { url: new URL("./embedded-extensions-stub.mjs", import.meta.url).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith(RAW_SUFFIX)) {
      const text = readFileSync(new URL(url.slice(0, -RAW_SUFFIX.length)), "utf8");
      return { format: "module", source: `export default ${JSON.stringify(text)};`, shortCircuit: true };
    }
    if (url.endsWith(".webp")) {
      return { format: "module", source: `export default ${JSON.stringify(url)};`, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

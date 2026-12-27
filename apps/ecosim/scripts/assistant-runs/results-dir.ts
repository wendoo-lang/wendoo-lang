import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The folder the runner's results, its spending files and the key page's address stand in. */
export const resultsDir = join(
  fileURLToPath(new URL("../../../..", import.meta.url)),
  "generated-docs",
  "assistant-results"
);

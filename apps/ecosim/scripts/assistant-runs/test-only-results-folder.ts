import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";

/** A new empty folder that goes when `context`'s test ends. */
export function resultsFolder(context: TestContext): string {
  const folder = mkdtempSync(join(tmpdir(), "assistant-runs-"));
  context.after(() => rmSync(folder, { recursive: true }));
  return folder;
}

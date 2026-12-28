import { type ProjectStore, readProjectDocument } from "@wendoo/app-host";
import { logger } from "@wendoo/core/app";
import type { Archetype } from "@/brain/actor";
import { name as simName } from "../../package.json";
import starterDocument from "../../projects/starter.wendoo?raw";
import { BRAINS_KEY, DESIRED_COUNTS_KEY, OBSTACLES_KEY, translateEcosimAppChunk } from "./project-io";

/** Text of the `.wendoo` document a new project is a copy of. */
export { starterDocument };

/** What {@link seedFolderProject} gives a folder project. */
const SEEDED_KEYS = [BRAINS_KEY, DESIRED_COUNTS_KEY, OBSTACLES_KEY] as const;

/** The starter project's app-data entries, keyed by app-data key. */
function starterAppData(): Readonly<Record<string, string>> {
  const { content, diagnostics } = readProjectDocument(starterDocument, simName, {
    appChunkCallback: translateEcosimAppChunk,
  });
  if (!content) {
    throw new Error(`the starter project is invalid: ${diagnostics[0]?.message}`);
  }
  return content.appData;
}

/** The persisted JSON of the starter project's brain for `archetype`, a new copy on each call. */
export function starterBrainJson(archetype: Archetype): unknown {
  return (JSON.parse(starterAppData()[BRAINS_KEY]!) as Record<Archetype, unknown>)[archetype];
}

/**
 * Give a folder project that stores no brains, no population counts and no
 * obstacles the starter project's. A project that stores any of the three is
 * left as it is. Call before the project opens. A write that fails is logged,
 * and `store` still serves the seeded entries.
 */
export async function seedFolderProject(store: ProjectStore, projectId: string): Promise<void> {
  const stored = await Promise.all(SEEDED_KEYS.map((key) => store.loadAppData(projectId, key)));
  if (stored.some((entry) => entry !== undefined)) {
    return;
  }
  const appData = starterAppData();
  for (const key of SEEDED_KEYS) {
    try {
      await store.saveAppData(projectId, key, appData[key]!);
    } catch (error) {
      logger.error("[ecosim] saving the starter project to the folder failed", error);
    }
  }
}

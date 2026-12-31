import type { AppEnvironmentHost } from "@wendoo/bridge-app";
import type { BrainDef } from "@wendoo/core/app";
import { LiveBrainEdits } from "@wendoo/ui/brain-editor/live-brain-edits";
import type { Archetype } from "@/brain/actor";

/** What is told once for each creature and opening of the editor. */
export interface BrainEditingEvents {
  /** The creature's brain is shown. */
  readonly onFirstShown: (archetype: Archetype) => void;
  /** The first edit of the creature's brain is stored. */
  readonly onFirstStored: (archetype: Archetype) => void;
}

type EditsHost = Pick<
  AppEnvironmentHost,
  "env" | "getCachedBrain" | "saveBrainForKey" | "subscribeToDocRevision" | "onProjectSaving" | "onProjectUnloading"
>;

/**
 * The live edits of the creatures' brains, over the project `host` has open:
 * they hold the tiles of the latest compile, what waits is handed over as the
 * project is saved, and everything is forgotten and the assistant stopped as it
 * unloads.
 */
export function createLiveBrainEdits(host: EditsHost, events: BrainEditingEvents): LiveBrainEdits<Archetype> {
  const edits = new LiveBrainEdits<Archetype>({
    sourceOf: (archetype) => host.getCachedBrain(archetype) as BrainDef | undefined,
    tileCatalogs: () => host.env.tileCatalogs(),
    save: (archetype, brain) => host.saveBrainForKey(archetype, brain),
    ...events,
  });
  host.subscribeToDocRevision(() => edits.resolveTiles());
  host.onProjectSaving(() => void edits.flush());
  host.onProjectUnloading((reason) => {
    // Edits made since the save began are handed over here.
    if (reason !== "deleted") void edits.flush();
    edits.forgetAll();
  });
  return edits;
}

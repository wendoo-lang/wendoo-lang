import type { AppEnvironmentHost } from "@wendoo/bridge-app";
import type { BrainDef } from "@wendoo/core/app";
import { LiveBrainEdits } from "@wendoo/ui/brain-editor/live-brain-edits";
import type { Archetype } from "@/brain/actor";

type EditsHost = Pick<
  AppEnvironmentHost,
  "env" | "getCachedBrain" | "saveBrainForKey" | "onProjectSaving" | "onProjectUnloading"
>;

/**
 * The live edits of the creatures' brains, over the project `host` has open:
 * what waits is handed over as the project is saved, and everything is forgotten
 * and the assistant stopped as it unloads.
 *
 * @param onFirstStored - Called once for each creature and opening of the
 *   editor, when the first edit is stored.
 */
export function createLiveBrainEdits(
  host: EditsHost,
  onFirstStored: (archetype: Archetype) => void
): LiveBrainEdits<Archetype> {
  const edits = new LiveBrainEdits<Archetype>({
    sourceOf: (archetype) => host.getCachedBrain(archetype) as BrainDef | undefined,
    tileCatalogs: () => host.env.tileCatalogs(),
    save: (archetype, brain) => host.saveBrainForKey(archetype, brain),
    onFirstStored,
  });
  host.onProjectSaving(() => void edits.flush());
  host.onProjectUnloading((reason) => {
    // Edits made since the save began are handed over here.
    if (reason !== "deleted") void edits.flush();
    edits.forgetAll();
  });
  return edits;
}

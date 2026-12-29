import type { TargetFacts, TargetManifest, TileDocContent } from "@wendoo/assistant-bridge";
import { pairTileDocs } from "@wendoo/assistant-bridge";
import { createEcosimModule } from "@/brain/index";
import { appTileDocs } from "@/docs/manifest";

const manifest: TargetManifest = {
  target: "ecosim, a top-down world of creatures",
  thing: "their creature",
  provides: [
    "A creature can see other creatures in front of it and can feel a bump when one touches it.",
    "A creature can play a short sound, such as happy or scared, and can hear the sounds other creatures play.",
    "A creature can move, turn, eat, shoot, and say something out loud.",
    "Creatures come in three kinds: carnivores, herbivores, and plants.",
  ],
};

/**
 * What an assistant has to know of ecosim to author brains for it.
 *
 * @param tileDocContent The app's tile documentation: `appTileDocContent` in the
 *   page, `sourceTileDocContent()` in Node.
 */
export function ecosimTargetFacts(tileDocContent: TileDocContent): TargetFacts {
  return {
    manifest: () => manifest,
    modules: () => [createEcosimModule()],
    tileDocs: () => pairTileDocs(tileDocContent, appTileDocs),
  };
}

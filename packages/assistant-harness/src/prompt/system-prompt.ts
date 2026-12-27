import type { TargetManifest } from "@wendoo/assistant-bridge";
import { languageGrammarLegend } from "@wendoo/assistant-bridge";
import { instructions } from "./instructions.js";
import type { StatedTiles } from "./request-message.js";

/**
 * The system prompt of a conversation: the assistant's instructions, then what
 * the target is, the rules of the tile language, and a line for every tile the
 * target offers. Equal inputs give equal bytes, and nothing in it depends on
 * the brain being edited.
 *
 * @param tiles The target's tiles, as `tileLines` renders them.
 */
export function systemPrompt(manifest: TargetManifest, tiles: StatedTiles): string {
  return `${instructions(manifest.thing)}

# What you are working with

Target: ${manifest.target}

${manifest.provides.map((fact) => `- ${fact}`).join("\n")}

# Tiles available

Each line is a JSON object with the fields \`read_catalog\` reports for one tile. A tile a person
wrote is listed like any other and is just as good to use.

${languageGrammarLegend()}

${[...tiles.values()].join("\n")}`;
}

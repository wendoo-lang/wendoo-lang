import { type AppTileDocMeta, buildDocsRegistry } from "@wendoo/docs";
import { BUTTON_TILE_ID, LIGHT_TILE_ID } from "./lamp";

const meta: readonly AppTileDocMeta[] = [
  { tileId: BUTTON_TILE_ID, tags: ["input"], category: "Sensors", contentKey: "button" },
  { tileId: LIGHT_TILE_ID, tags: ["output"], category: "Actuators", contentKey: "light" },
];

const content = {
  button: "# Button\n\nTrue while the button is held down.",
  light: "# Light Up\n\nLights the lamp for the current frame.",
};

/** The core language documentation, with pages for the lamp's own tiles. */
export const docsRegistry = buildDocsRegistry({ appTiles: { meta, content } });

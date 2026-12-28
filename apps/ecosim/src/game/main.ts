import { AUTO, Game, Scale } from "phaser";
import { WORLD_FPS, WORLD_GRAVITY, WORLD_HEIGHT, WORLD_WIDTH } from "@/brain/world-definition";
import type { EcosimEnvironmentStore } from "@/services/ecosim-environment-store";
import { keepCanvasFitted } from "./canvas-fit";
import { Boot } from "./scenes/Boot";
import { Playground, SCENE_BRAIN_STATE_KEY, type SceneBrainState } from "./scenes/Playground";

export { SCENE_BRAIN_STATE_KEY };

export const STORE_REGISTRY_KEY = "__simStore";

/** Configuration of the game: its size, its physics and its scenes. */
export const gameConfig: Phaser.Types.Core.GameConfig = {
  type: AUTO,
  width: WORLD_WIDTH,
  height: WORLD_HEIGHT,
  parent: "game-container",
  backgroundColor: "#2d3561",
  fps: { target: WORLD_FPS },
  scale: {
    mode: Scale.NONE,
    autoCenter: Scale.CENTER_BOTH,
    // Look at the size of the parent element on every step.
    resizeInterval: 0,
  },
  callbacks: { postBoot: keepCanvasFitted },
  // For the generated textures, which are drawn several times smaller than they are.
  render: { mipmapFilter: "LINEAR_MIPMAP_LINEAR" },
  physics: {
    default: "matter",
    matter: {
      gravity: WORLD_GRAVITY,
      debug: false,
    },
  },
  scene: [Boot, Playground],
};

const StartGame = (
  parent: string,
  store: EcosimEnvironmentStore,
  onSceneBrainState?: (state: SceneBrainState) => void
) => {
  const game = new Game({ ...gameConfig, parent });
  game.registry.set(STORE_REGISTRY_KEY, store);
  if (onSceneBrainState) {
    game.registry.set(SCENE_BRAIN_STATE_KEY, onSceneBrainState);
  }
  return game;
};

export default StartGame;

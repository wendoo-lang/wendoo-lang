import { AUTO, Game, Scale } from "phaser";
import { WORLD_FPS, WORLD_GRAVITY, WORLD_HEIGHT, WORLD_WIDTH } from "@/brain/world-definition";
import type { EcosimEnvironmentStore } from "@/services/ecosim-environment-store";
import { keepCanvasFitted } from "./canvas-fit";
import { Boot } from "./scenes/Boot";
import { Playground, SCENE_BRAIN_STATE_KEY, type SceneBrainState } from "./scenes/Playground";
import { openSpeakers } from "./sound-output";
import { worldLook } from "./world-look";

export { SCENE_BRAIN_STATE_KEY };

export const STORE_REGISTRY_KEY = "__simStore";

/** Registry key of the `SoundOutput` the sounds of the creatures are heard from. A game without one is silent. */
export const SOUND_OUTPUT_REGISTRY_KEY = "__soundOutput";

/** Configuration of the game: its size, its physics and its scenes. */
export const gameConfig: Phaser.Types.Core.GameConfig = {
  type: AUTO,
  width: WORLD_WIDTH,
  height: WORLD_HEIGHT,
  parent: "game-container",
  ...worldLook,
  // The sounds are played by `SoundPlayer`, not by Phaser.
  audio: { noAudio: true },
  fps: { target: WORLD_FPS },
  scale: {
    mode: Scale.NONE,
    autoCenter: Scale.CENTER_BOTH,
    // Look at the size of the parent element on every step.
    resizeInterval: 0,
  },
  callbacks: { postBoot: keepCanvasFitted },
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
  const speakers = openSpeakers();
  game.registry.set(SOUND_OUTPUT_REGISTRY_KEY, speakers);
  const withdrawSpeakers = store.setSpeakers(speakers);
  game.events.once("destroy", () => {
    withdrawSpeakers();
    speakers.close();
  });
  if (onSceneBrainState) {
    game.registry.set(SCENE_BRAIN_STATE_KEY, onSceneBrainState);
  }
  return game;
};

export default StartGame;

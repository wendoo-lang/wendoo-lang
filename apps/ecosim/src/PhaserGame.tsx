import { useLayoutEffect, useRef } from "react";
import type { EcosimEnvironmentStore } from "@/services/ecosim-environment-store";
import StartGame from "./game/main";
import type { SceneBrainState } from "./game/scenes/Playground";

interface PhaserGameProps {
  store: EcosimEnvironmentStore;
  /** Called each time the playground scene's brain availability changes. */
  onSceneBrainState?: (state: SceneBrainState) => void;
}

/**
 * Destroy a game with its canvas, at its next step, and give its WebGL context
 * back at once. A browser keeps only so many contexts, and frees that of a
 * canvas that is gone in its own time.
 */
function destroyGame(game: Phaser.Game): void {
  const { renderer } = game;
  const gl = renderer && "gl" in renderer ? renderer.gl : null;
  game.events.once("destroy", () => gl?.getExtension("WEBGL_lose_context")?.loseContext());
  game.destroy(true);
}

/** The simulation of the open project. The game is created with this component and destroyed with it. */
export function PhaserGame({ store, onSceneBrainState }: PhaserGameProps) {
  const game = useRef<Phaser.Game | null>(null);
  const callbackRef = useRef(onSceneBrainState);
  callbackRef.current = onSceneBrainState;

  useLayoutEffect(() => {
    void store;
    if (game.current === null) {
      game.current = StartGame("game-container", store, (state) => {
        callbackRef.current?.(state);
      });
    }

    return () => {
      if (game.current) {
        destroyGame(game.current);
        game.current = null;
      }
    };
  }, [store]);

  return <div id="game-container"></div>;
}

import type { Game } from "phaser";

/**
 * Destroy a game with its canvas and give its WebGL context back at once. A
 * browser keeps only so many contexts, and frees that of a canvas that is gone
 * in its own time. A game whose loop runs or has yet to start goes at its next
 * step, one whose loop sleeps before this returns.
 */
export function destroyGame(game: Game): void {
  const { renderer } = game;
  const gl = renderer && "gl" in renderer ? renderer.gl : null;
  game.events.once("destroy", () => gl?.getExtension("WEBGL_lose_context")?.loseContext());
  game.destroy(true);
  if (game.isRunning && !game.loop.running) game.step(0, 0);
}

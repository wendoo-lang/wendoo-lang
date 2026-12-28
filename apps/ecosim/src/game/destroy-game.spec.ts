/**
 * A game that is asked to go goes at its next step. One whose loop sleeps, as
 * that of a paused home screen does, takes no step by itself, and would keep
 * its canvas and its WebGL context for good.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { type HeadlessGame, startHeadlessGame } from "./test-only-headless-game";

const { destroyGame } = await import("./destroy-game");

async function startedGame(): Promise<{ headless: HeadlessGame; isGone: () => boolean }> {
  const headless = await startHeadlessGame({
    brains: () => ({}),
    counts: { carnivore: 0, herbivore: 0, plant: 0 },
  });
  let isGone = false;
  headless.scene.game.events.once("destroy", () => {
    isGone = true;
  });
  return { headless, isGone: () => isGone };
}

test("a game whose loop runs is destroyed at its next step", async () => {
  const { headless, isGone } = await startedGame();
  destroyGame(headless.scene.game);
  assert.equal(isGone(), false);
  headless.refresh(60, 1);
  assert.equal(isGone(), true);
});

test("a game whose loop sleeps is destroyed at once", async () => {
  const { headless, isGone } = await startedGame();
  headless.scene.game.loop.sleep();
  destroyGame(headless.scene.game);
  assert.equal(isGone(), true);
});

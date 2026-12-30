/** What the Playground scene has its sound output play and hold. */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { findSound } from "@/brain/sounds";
import { type HeadlessGame, startHeadlessGame } from "../test-only-headless-game";
import { FakeSoundOutput } from "../test-only-sound-output";

describe("the sounds of the creatures", () => {
  let game: HeadlessGame;
  let output: FakeSoundOutput;
  let soundsMuted: boolean;

  beforeEach(async () => {
    output = new FakeSoundOutput();
    soundsMuted = false;
    game = await startHeadlessGame({
      brains: () => ({}),
      counts: { carnivore: 0, herbivore: 1, plant: 0 },
      sound: { output, isMuted: () => soundsMuted },
    });
    while (!game.engine().getActorsByArchetype("herbivore")[0]) game.refresh(60, 1);
    game.engine().playSound(game.engine().getActorsByArchetype("herbivore")[0]!, findSound("soar")!);
    game.refresh(60, 1);
    assert.equal(output.heard.length, 1);
  });

  afterEach(() => game.destroy());

  test("a sound stops when its time in the simulation is over", () => {
    game.refresh(60, 60);
    assert.equal(output.heard.length, 1);
    game.refresh(60, 20);
    assert.equal(output.heard.length, 0);
  });

  test("are held while the simulation is paused, and at a time scale of 0", () => {
    const { scene } = game;
    for (const [hold, release] of [
      [() => scene.setPaused(true), () => scene.setPaused(false)],
      [() => scene.setTimeSpeed(0), () => scene.setTimeSpeed(1)],
    ] as const) {
      hold();
      game.refresh(60, 120);
      assert.equal(output.isHeld, true);
      assert.equal(output.heard.length, 1);
      release();
      game.refresh(60, 1);
      assert.equal(output.isHeld, false);
      assert.equal(output.heard.length, 1);
    }
  });

  test("stop when they are muted, and the creature goes on making its sound", () => {
    soundsMuted = true;
    game.refresh(60, 1);
    assert.equal(output.heard.length, 0);
    assert.equal([...game.engine().soundsPlaying()].length, 1);
  });

  test("are at their full level behind a brain editor that stands over the world", () => {
    game.scene.setBrainEditorPlace("over-world");
    game.refresh(60, 1);
    assert.equal(output.isMuffled, false);
    assert.equal(output.heard.length, 1);
  });

  test("are muffled while the brain editor is a dialog, and held or muted then as at any time", () => {
    const { scene } = game;
    scene.setBrainEditorPlace("dialog");
    game.refresh(60, 1);
    assert.equal(output.isMuffled, true);
    assert.equal(output.heard.length, 1);
    scene.setPaused(true);
    game.refresh(60, 1);
    assert.equal(output.isHeld, true);
    scene.setPaused(false);
    soundsMuted = true;
    game.refresh(60, 1);
    assert.equal(output.isHeld, false);
    assert.equal(output.heard.length, 0);
    scene.setBrainEditorPlace("closed");
    game.refresh(60, 1);
    assert.equal(output.isMuffled, false);
  });
});

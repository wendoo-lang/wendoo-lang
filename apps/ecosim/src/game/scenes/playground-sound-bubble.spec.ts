/** A creature that makes a sound has a bubble with its picture beside it, for as long as the sound lasts. */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { Actor } from "@/brain/actor";
import { findSound } from "@/brain/sounds";
import { WORLD_HEIGHT, WORLD_WIDTH } from "@/brain/world-definition";
import { type HeadlessGame, startHeadlessGame } from "../test-only-headless-game";

// The bubble's module imports `phaser`, which Node finds only once the headless game has loaded.
const { SOUND_BUBBLE_NAME } = await import("../sound-bubble");

describe("the sound bubble of a creature", () => {
  let game: HeadlessGame;
  let creature: Actor;

  beforeEach(async () => {
    game = await startHeadlessGame({ brains: () => ({}), counts: { carnivore: 0, herbivore: 1, plant: 0 } });
    while (!game.engine().getActorsByArchetype("herbivore")[0]) game.refresh(60, 1);
    creature = game.engine().getActorsByArchetype("herbivore")[0]!;
    placeAt(500, 400);
  });

  afterEach(() => game.destroy());

  function placeAt(x: number, y: number): void {
    creature.sprite.setPosition(x, y).setVelocity(0, 0);
  }

  const bubbles = () =>
    game.scene.children.list.filter(({ name }) => name === SOUND_BUBBLE_NAME) as Phaser.GameObjects.Container[];

  /** The bubble in sight, which there must be one of. */
  function shownBubble(): Phaser.GameObjects.Container {
    const shown = bubbles().filter(({ visible }) => visible);
    assert.equal(shown.length, 1);
    return shown[0]!;
  }

  /** The texture of the picture in the bubble. */
  const pictureKey = () => (shownBubble().list[1] as Phaser.GameObjects.Image).texture.key;

  const play = (name: string) => game.engine().playSound(creature, findSound(name)!);

  test("comes with the sound and goes with it, each sound with a picture of its own", () => {
    game.refresh(60, 1);
    assert.equal(bubbles().filter(({ visible }) => visible).length, 0);
    const pictures = ["ouch", "yum"].map((name) => {
      play(name);
      game.refresh(60, 1);
      const picture = pictureKey();
      assert.ok(game.scene.textures.exists(picture), picture);
      game.refresh(60, 60);
      assert.equal(bubbles().filter(({ visible }) => visible).length, 0, name);
      return picture;
    });
    assert.notEqual(pictures[0], pictures[1]);
  });

  test("stands at the upper right and goes along with the creature, in the same frame", () => {
    play("soar");
    creature.sprite.setVelocity(3, 2);
    for (let frame = 0; frame < 5; frame++) {
      game.refresh(60, 1);
      const { x, y } = shownBubble();
      assert.ok(x > creature.sprite.x && y < creature.sprite.y);
      assert.ok(Math.abs(x - creature.sprite.x - (creature.sprite.y - y)) < 1e-6);
    }
    assert.notEqual(creature.sprite.x, 500);
  });

  test("stands lower while the creature speaks, under its chat bubble", () => {
    play("soar");
    game.refresh(60, 1);
    const alone = shownBubble().y;
    creature.displayString("hi");
    game.refresh(60, 1);
    assert.ok(shownBubble().y > alone);
    assert.ok(shownBubble().x > creature.sprite.x);
  });

  test("is whole inside the world in its corners, on the left at the right edge", () => {
    const half = 16.5;
    play("soar");
    for (const speaks of [false, true]) {
      creature.displayString(speaks ? "hi" : undefined);
      for (const x of [20, WORLD_WIDTH - 20]) {
        for (const y of [20, WORLD_HEIGHT - 20]) {
          placeAt(x, y);
          game.engine().placeSoundBubbles();
          const bubble = shownBubble();
          assert.equal(bubble.x < x, x > WORLD_WIDTH / 2);
          assert.ok(bubble.x >= half && bubble.x <= WORLD_WIDTH - half, `x ${bubble.x}`);
          assert.ok(bubble.y >= half && bubble.y <= WORLD_HEIGHT - half, `y ${bubble.y}`);
        }
      }
    }
  });

  test("goes when its creature dies", () => {
    play("soar");
    game.refresh(60, 1);
    creature.energy = 0;
    game.refresh(60, 2);
    assert.equal(bubbles().filter(({ visible }) => visible).length, 0);
  });
});

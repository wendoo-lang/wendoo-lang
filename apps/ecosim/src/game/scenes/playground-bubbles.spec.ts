/**
 * The bubbles beside the creatures are drawn with textures. Bubbles that need
 * the same one share it, and a texture is made anew only for new words, a new
 * size of balloon or a new density of the canvas.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { Actor } from "@/brain/actor";
import { findSound } from "@/brain/sounds";
import { type HeadlessGame, pageScreen, startHeadlessGame } from "../test-only-headless-game";

// The bubble's module imports `phaser`, which Node finds only once the headless game has loaded.
const { SOUND_BUBBLE_NAME } = await import("../sound-bubble");

/** The depth of chat bubbles, over everything else in the scene. */
const CHAT_BUBBLE_DEPTH = 100;

describe("the textures of the bubbles", () => {
  let game: HeadlessGame;

  beforeEach(async () => {
    Object.assign(pageScreen, { width: 1024, height: 768, devicePixelRatio: 1 });
    game = await startHeadlessGame({ brains: () => ({}), counts: { carnivore: 0, herbivore: 2, plant: 0 } });
    populate();
  });

  afterEach(() => {
    game.destroy();
    Object.assign(pageScreen, { width: 1024, height: 768, devicePixelRatio: 1 });
  });

  function populate(): void {
    while (herbivores().length < 2) game.refresh(60, 1);
  }

  const herbivores = (): readonly Actor[] => game.engine().getActorsByArchetype("herbivore");

  const textureKeys = () => game.scene.textures.getTextureKeys().sort();

  /** The balloon and the words of each open chat bubble. */
  const chatBubbles = () =>
    (game.scene.children.list as Phaser.GameObjects.Container[])
      .filter(({ depth }) => depth === CHAT_BUBBLE_DEPTH)
      .map(({ list }) => list as [Phaser.GameObjects.Image, Phaser.GameObjects.Image]);

  /** Have the first herbivore say `words`, and draw a frame. Returns its bubble, the one there is. */
  function say(words: string): [Phaser.GameObjects.Image, Phaser.GameObjects.Image] {
    herbivores()[0]!.displayString(words);
    game.refresh(60, 1);
    const open = chatBubbles();
    assert.equal(open.length, 1);
    return open[0]!;
  }

  test("a balloon is as much larger than its words, whatever their size", () => {
    // Every line is 10 pixels wide on the headless page, so lines alone make a difference.
    const [low, high] = ["one", "one\ntwo\nthree"].map((words) => {
      const [balloon, text] = say(words);
      // A texture is shown whole, from its first pixel to its last.
      assert.deepEqual([text.frame.u0, text.frame.v0, text.frame.u1, text.frame.v1], [0, 0, 1, 1]);
      return { text: text.displayHeight, around: balloon.displayHeight - text.displayHeight };
    });
    assert.ok(high!.text > 2 * low!.text);
    assert.ok(low!.around > 0);
    assert.ok(Math.abs(high!.around - low!.around) < 1);
  });

  test("the size of a bubble in the world does not follow the canvas, whose density its textures have", () => {
    const sizes = () => chatBubbles()[0]!.map(({ displayWidth }) => displayWidth);
    const [, before] = say("hello");
    const [widths, pixels] = [sizes(), before.frame.realWidth];
    Object.assign(pageScreen, { width: 2048, height: 1536 });
    game.refresh(60, 1);
    for (const [i, width] of sizes().entries()) assert.ok(Math.abs(width - widths[i]!) < 1);
    assert.equal(chatBubbles()[0]![1].frame.realWidth, 2 * pixels);
  });

  test("two creatures that say the same share the textures, and so do the same words said again", () => {
    for (const creature of herbivores()) creature.displayString("hello");
    game.refresh(60, 1);
    const [first, second] = chatBubbles().map((images) => images.map(({ texture }) => texture.key));
    assert.deepEqual(first, second);

    const made = textureKeys();
    for (const creature of herbivores()) creature.displayString();
    game.refresh(60, 1);
    assert.equal(chatBubbles().length, 0);
    assert.deepEqual(
      say("hello").map(({ texture }) => texture.key),
      first
    );
    assert.deepEqual(textureKeys(), made);
  });

  test("the textures of words not said for long are let go of, never those in sight", () => {
    const [speaker, other] = herbivores();
    other!.displayString("still here", 1000);
    game.refresh(60, 1);
    const shown = chatBubbles()[0]!.map(({ texture }) => texture.key);
    const count = () => textureKeys().length;
    const sayNumbers = (from: number) => {
      for (let i = from; i < from + 100; i++) {
        speaker!.displayString(`number ${i}`);
        game.refresh(60, 1);
      }
    };
    sayNumbers(0);
    const kept = count();
    sayNumbers(100);
    assert.equal(count(), kept);
    for (const key of shown) assert.ok(game.scene.textures.exists(key), key);
  });

  test("a restart of the scene makes none of them again", async () => {
    const show = () => {
      game.engine().playSound(herbivores()[1]!, findSound("soar")!);
      say("hello");
      const sound = game.scene.children.list.find(
        ({ name, visible }: Phaser.GameObjects.GameObject & { visible?: boolean }) =>
          name === SOUND_BUBBLE_NAME && visible
      ) as Phaser.GameObjects.Container;
      return [...chatBubbles()[0]!, ...(sound.list as Phaser.GameObjects.Image[])].map(({ texture }) => texture.key);
    };
    const shown = show();
    const made = textureKeys();
    game.scene.scene.restart();
    game.refresh(60, 2);
    await game.settle();
    populate();
    assert.deepEqual(show(), shown);
    assert.deepEqual(textureKeys(), made);
  });
});

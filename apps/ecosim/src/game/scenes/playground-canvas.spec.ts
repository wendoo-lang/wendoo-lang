/**
 * The canvas has one pixel for each pixel of the screen it is shown on, and the
 * world stays 1024 by 768 whatever that comes to: the camera alone knows of the
 * difference. The page's screen is `pageScreen`, which the game looks at on
 * each refresh.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { WORLD_HEIGHT, WORLD_WIDTH } from "@/brain/world-definition";
import { type HeadlessGame, pageScreen, startHeadlessGame } from "../test-only-headless-game";

/** The part of a mouse event Phaser's input manager reads. */
interface PageMouse {
  onMouseDown(event: object): void;
}

describe("the canvas of the world", () => {
  let game: HeadlessGame;

  beforeEach(async () => {
    Object.assign(pageScreen, { width: 1024, height: 768, devicePixelRatio: 1 });
    game = await startHeadlessGame({ brains: () => ({}), counts: { carnivore: 0, herbivore: 1, plant: 0 } });
  });

  afterEach(() => {
    game.destroy();
    Object.assign(pageScreen, { width: 1024, height: 768, devicePixelRatio: 1 });
  });

  function show(width: number, height: number, devicePixelRatio: number): void {
    Object.assign(pageScreen, { width, height, devicePixelRatio });
    game.refresh(60, 1);
  }

  const canvas = () => game.scene.game.canvas;

  /** The place on the page, in CSS pixels, a fraction of the way across and down the canvas. */
  function pagePlace(across: number, down: number): { pageX: number; pageY: number } {
    const { x, y, width, height } = canvas().getBoundingClientRect();
    return { pageX: x + across * width, pageY: y + down * height };
  }

  function worldPlace({ pageX, pageY }: { pageX: number; pageY: number }): [number, number] {
    const { scale, cameras } = game.scene;
    const { x, y } = cameras.main.getWorldPoint(scale.transformX(pageX), scale.transformY(pageY));
    return [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000];
  }

  for (const { screen, shown, pixels } of [
    { screen: [1024, 768, 1], shown: [1024, 768], pixels: [1024, 768] },
    { screen: [1184, 900, 2], shown: [1184, 888], pixels: [2368, 1776] },
    { screen: [390, 700, 3], shown: [389 + 1 / 3, 292], pixels: [1168, 876] },
    // A step of 4 by 3 pixels is 3.2 by 2.4 CSS pixels here, so the canvas falls short of its space by part of one.
    { screen: [801, 1000, 1.25], shown: [800, 600], pixels: [1000, 750] },
    // Three pixels to a pixel of the world is the most.
    { screen: [2000, 1500, 2], shown: [2000, 1500], pixels: [3072, 2304] },
  ] as const) {
    test(`fills ${screen[0]} by ${screen[1]} at a pixel ratio of ${screen[2]}, and the world does not follow`, () => {
      show(screen[0], screen[1], screen[2]);
      const { width, height } = canvas().getBoundingClientRect();
      assert.ok(Math.abs(width - shown[0]) < 1e-6 && Math.abs(height - shown[1]) < 1e-6, `${width} by ${height}`);
      assert.deepEqual([canvas().width, canvas().height], pixels);

      const engine = game.engine();
      assert.deepEqual([engine.worldWidth, engine.worldHeight], [WORLD_WIDTH, WORLD_HEIGHT]);
      assert.deepEqual(worldPlace(pagePlace(0, 0)), [0, 0]);
      assert.deepEqual(worldPlace(pagePlace(0.25, 0.75)), [256, 576]);
      assert.deepEqual(worldPlace(pagePlace(1, 1)), [WORLD_WIDTH, WORLD_HEIGHT]);
    });
  }

  test("is grabbed by the mouse where it is seen, and a resting mouse holds its place as the canvas changes", () => {
    while (game.engine().getActorsByArchetype("herbivore").length === 0) game.refresh(60, 1);
    const [herbivore] = game.engine().getActorsByArchetype("herbivore");
    show(1184, 900, 2);
    // By the right edge, 10 pixels in from the middle of the creature.
    herbivore!.sprite.setPosition(1000, 384).setVelocity(0, 0);
    const event = { ...pagePlace(1010 / WORLD_WIDTH, 0.5), button: 0, buttons: 1, target: canvas() };
    (game.scene.game.input as unknown as PageMouse).onMouseDown(event);
    game.refresh(60, 3);
    assert.ok(herbivore!.isBeingDragged);

    const pointer = game.scene.input.mousePointer;
    const held = () => {
      const { x, y } = game.scene.cameras.main.getWorldPoint(pointer.x, pointer.y);
      return [Math.round(x), Math.round(y)];
    };
    assert.deepEqual(held(), [1010, 384]);
    show(700, 900, 1);
    assert.deepEqual(held(), [1010, 384]);
  });

  test("keeps its size and its camera when the scene restarts", () => {
    show(1184, 900, 2);
    game.scene.scene.restart();
    game.refresh(60, 1);
    assert.equal(game.scene.cameras.main.zoom, 2368 / WORLD_WIDTH);
    show(1024, 768, 1);
    assert.equal(game.scene.cameras.main.zoom, 1);
  });
});

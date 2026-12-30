/**
 * What the steps down of the drawing do to the scene: a canvas with fewer
 * pixels in the same place on the page, and a world drawn 30 times a second that
 * takes the same physics steps. The steps themselves are decided in
 * `drawing-steps.ts`, which has its own cases; here one that is told what to do
 * stands in for it.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { WORLD_WIDTH } from "@/brain/world-definition";
import { type DrawingConditions, type DrawingEffort, DrawingSteps } from "../drawing-steps";
import { type HeadlessGame, pageScreen, startHeadlessGame } from "../test-only-headless-game";

const FULL: DrawingEffort = { mostDensity: Number.POSITIVE_INFINITY, isHalfRate: false };

/** Steps that take the effort they are given, and keep what they are told. */
class GivenSteps extends DrawingSteps {
  given = FULL;
  /** The conditions of the last frame. */
  told?: DrawingConditions;

  override get effort(): DrawingEffort {
    return this.given;
  }

  override addFrame(_time: number, conditions: DrawingConditions | undefined): void {
    this.told = conditions;
  }
}

describe("drawing the world with less effort", () => {
  let game: HeadlessGame;
  let steps: GivenSteps;

  beforeEach(async () => {
    Object.assign(pageScreen, { width: 1184, height: 900, devicePixelRatio: 2 });
    steps = new GivenSteps();
    game = await startHeadlessGame({
      brains: () => ({}),
      counts: { carnivore: 0, herbivore: 2, plant: 0 },
      drawingSteps: steps,
    });
    while (herbivores().length < 2) game.refresh(60, 1);
  });

  afterEach(() => {
    game.destroy();
    Object.assign(pageScreen, { width: 1024, height: 768, devicePixelRatio: 1 });
  });

  const herbivores = () => game.engine().getActorsByArchetype("herbivore");

  /** Draw with an effort from the next refresh on. */
  function draw(effort: Partial<DrawingEffort>): void {
    steps.given = { ...FULL, ...effort };
  }

  /** The canvas in its own pixels, and its box on the page in CSS pixels. */
  function canvas() {
    const { canvas } = game.scene.game;
    const box = canvas.getBoundingClientRect();
    return { pixels: [canvas.width, canvas.height], box: [box.x, box.y, box.width, box.height].map(Math.round) };
  }

  test("the canvas has the pixels of its step, and stays where it is on the page", () => {
    game.refresh(60, 1);
    const { pixels, box } = canvas();
    assert.deepEqual(pixels, [2368, 1776]);
    for (const [mostDensity, held] of [
      [1.5, [1536, 1152]],
      [1, [1024, 768]],
      [Number.POSITIVE_INFINITY, pixels],
    ] as const) {
      draw({ mostDensity });
      game.refresh(60, 1);
      assert.deepEqual(canvas(), { pixels: held, box });
      assert.equal(game.scene.cameras.main.zoom, held[0] / WORLD_WIDTH);
    }
  });

  test("a canvas with fewer pixels than its step allows stays as it is", () => {
    Object.assign(pageScreen, { width: 800, height: 600, devicePixelRatio: 1 });
    draw({ mostDensity: 1 });
    game.refresh(60, 1);
    assert.deepEqual(canvas().pixels, [800, 600]);
  });

  test("a bubble keeps its place and size, in the frame its textures are made anew in too", () => {
    herbivores()[0]!.displayString("hello", 1e6);
    game.scene.setPaused(true);
    game.scene.matter.world.pause();
    game.refresh(60, 1);
    const bubble = () =>
      (game.scene.children.list as Phaser.GameObjects.Container[])
        .filter(({ depth }) => depth === 100)
        .flatMap(({ x, y, list }) => [
          x,
          y,
          ...(list as Phaser.GameObjects.Image[]).map(({ displayWidth }) => displayWidth),
        ]);
    const before = bubble();
    assert.ok(before.length > 2);
    draw({ mostDensity: 1 });
    game.refresh(60, 1);
    for (const [i, value] of bubble().entries()) assert.ok(Math.abs(value - before[i]!) < 1);
  });

  /** Physics steps taken before each drawing of `count` refreshes, `hz` a second. */
  function stepsByDrawing(hz: number, count: number): number[] {
    const taken: number[] = [];
    let since = 0;
    const onStep = () => {
      since++;
    };
    const onDrawn = () => {
      taken.push(since);
      since = 0;
    };
    game.scene.matter.world.on("afterupdate", onStep);
    game.scene.game.events.on("postrender", onDrawn);
    game.refresh(hz, count);
    game.scene.matter.world.off("afterupdate", onStep);
    game.scene.game.events.off("postrender", onDrawn);
    return taken;
  }

  for (const hz of [60, 120]) {
    test(`at half the rate, a ${hz} Hz screen shows 30 drawings a second, each two physics steps on`, () => {
      game.refresh(hz, 100);
      draw({ isHalfRate: true });
      // The first refresh is still drawn as it comes.
      game.refresh(hz, 1);
      assert.deepEqual([...new Set(stepsByDrawing(hz, hz))], [2]);
      assert.equal(stepsByDrawing(hz, hz).length, 30);
    });
  }

  test("the world keeps its pace from the first drawing at another rate", () => {
    game.refresh(60, 100);
    for (const isHalfRate of [true, false]) {
      draw({ isHalfRate });
      const taken = stepsByDrawing(60, 60).reduce((sum, each) => sum + each, 0);
      assert.ok(Math.abs(taken - 60) <= 2, `${taken} steps in a second`);
    }
  });

  test("tells of a load that changes with the editor and with much of the population, and of none while loading", async () => {
    const before = steps.told?.load;
    assert.equal(steps.told?.density, 2368 / WORLD_WIDTH);
    game.scene.setDesiredCount("herbivore", 60);
    game.refresh(60, 1);
    const crowded = steps.told?.load;
    assert.notEqual(crowded, before);
    game.scene.setDesiredCount("herbivore", 61);
    game.refresh(60, 1);
    assert.equal(steps.told?.load, crowded);
    game.scene.setBrainEditorPlace("over-world");
    game.refresh(60, 1);
    assert.notEqual(steps.told?.load, crowded);

    game.scene.scene.restart();
    game.refresh(60, 2);
    assert.equal(steps.told?.load, undefined);
    await game.settle();
    game.refresh(60, 2);
    assert.notEqual(steps.told?.load, undefined);
  });
});

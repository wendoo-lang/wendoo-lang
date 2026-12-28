/**
 * An obstacle is a sharp rectangle to the physics and a solid block to the eye:
 * a top face that stands exactly on the body, and a side that goes straight down
 * the screen from it. The top turns with the body. The side keeps its direction
 * and takes a new outline.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { CollisionCategory } from "@/brain/world-definition";
import { type HeadlessGame, startHeadlessGame } from "../test-only-headless-game";

// These import `phaser`, which Node finds only once the headless game has loaded.
const { ENERGY_GAUGE_NAME } = await import("../energy-gauge");
const { GROUND_NAME } = await import("../ground");
const { BLOCK_PART_NAMES } = await import("../obstacle-block");

const OBSTACLES = [
  { x: 300, y: 240, width: 110, height: 36, rotation: 0 },
  { x: 600, y: 400, width: 80, height: 80, rotation: 0.78 },
  { x: 850, y: 300, width: 4, height: 160, rotation: -0.5 },
  { x: 850, y: 600, width: 6, height: 6, rotation: 2 },
];

const assertClose = (actual: number, expected: number, message: string) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} is not ${expected}`);

/** The box around some points. */
function boxAround(points: readonly { x: number; y: number }[]) {
  const [xs, ys] = [points.map(({ x }) => x), points.map(({ y }) => y)];
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

describe("an obstacle on the screen", () => {
  let game: HeadlessGame;

  beforeEach(async () => {
    const counts = { carnivore: 0, herbivore: 1, plant: 0 };
    game = await startHeadlessGame({ brains: () => ({}), counts, obstacles: OBSTACLES });
  });

  afterEach(() => game.destroy());

  const parts = (name: string) =>
    game.scene.children.list.filter((object) => object.name === name) as Phaser.GameObjects.Polygon[];

  const bodies = () => game.engine().obstacleBodies;

  /** The box around a part as it stands in the world. */
  function boxOf({ x, y, rotation, displayOriginX, displayOriginY, geom }: Phaser.GameObjects.Polygon) {
    const [cos, sin] = [Math.cos(rotation), Math.sin(rotation)];
    return boxAround(
      geom.points.map((point: { x: number; y: number }) => {
        const [across, down] = [point.x - displayOriginX, point.y - displayOriginY];
        return { x: x + across * cos - down * sin, y: y + across * sin + down * cos };
      })
    );
  }

  /** Look for one solid block over each body: the parts of a block are made in the order of the obstacles. */
  function assertSolid(): void {
    const [tops, sides] = [parts(BLOCK_PART_NAMES.top), parts(BLOCK_PART_NAMES.side)];
    for (const [i, body] of bodies().entries()) {
      const face = tops[i]!;
      assert.deepEqual([face.x, face.y], [body.position.x, body.position.y], `top of ${i}`);
      assertClose(Math.cos(face.rotation - body.angle), 1, `turn of the top of ${i}`);

      const [top, side] = [boxOf(face), boxOf(sides[i]!)];
      assertClose(side.left, top.left, `left of ${i}`);
      assertClose(side.right, top.right, `right of ${i}`);
      assertClose(side.top, top.top, `far edge of ${i}`);
      assert.ok(side.bottom > top.bottom, `the side of ${i} shows below its top`);
    }
  }

  test("has the body of a sharp rectangle of its stored size", () => {
    for (const [i, { x, y, width, height, rotation }] of OBSTACLES.entries()) {
      const body = bodies()[i]!;
      assert.equal(body.vertices!.length, 4);
      assertClose(body.area, width * height, `area of ${i}`);
      assert.deepEqual([body.position.x, body.position.y, body.angle], [x, y, rotation]);
      assert.equal(body.isStatic, true);
      assert.equal(body.collisionFilter.category, CollisionCategory.Wall);
    }
  });

  test("has a top face as large as its body", () => {
    const [body] = bodies();
    const top = boxOf(parts(BLOCK_PART_NAMES.top)[0]!);
    const box = boxAround(body!.vertices!);
    for (const edge of ["left", "right", "top", "bottom"] as const) assertClose(top[edge], box[edge], edge);
  });

  test("is one solid block at every angle, in the frame it moves and turns in", () => {
    assertSolid();
    const { body } = game.scene.matter;
    for (const obstacle of bodies()) {
      body.setStatic(obstacle, false);
      body.setVelocity(obstacle, { x: -3, y: 2 });
      body.setAngularVelocity(obstacle, 0.3);
    }
    const turned = bodies().map(({ angle }) => angle);
    for (let frame = 0; frame < 12; frame++) {
      game.refresh(60, 1);
      assertSolid();
    }
    for (const [i, { angle }] of bodies().entries()) assert.notEqual(angle, turned[i]);
  });

  test("lies over the ground and under the gauges, the creatures and their bubbles", () => {
    while (game.engine().getActorsByArchetype("herbivore").length === 0) game.refresh(60, 1);
    const [herbivore] = game.engine().getActorsByArchetype("herbivore");
    herbivore!.displayString("hello");
    const { children } = game.scene;
    const bubble = children.list[children.length - 1]!;
    children.queueDepthSort();
    children.depthSort();

    /** The places in the drawing order, the undermost first, of the objects that match. */
    const places = (matches: (object: Phaser.GameObjects.GameObject) => boolean) =>
      children.list.flatMap((object, i) => (matches(object) ? [i] : []));
    const layers = [
      places(({ name }) => name === GROUND_NAME),
      places(({ name }) => name === BLOCK_PART_NAMES.side),
      places(({ name }) => name === BLOCK_PART_NAMES.top),
      places(({ name }) => name === ENERGY_GAUGE_NAME),
      places(({ type }) => type === "Image" || type === "Sprite"),
      places((object) => object === bubble),
    ];
    for (const [i, layer] of layers.entries()) {
      assert.ok(layer.length > 0, `layer ${i} has something in it`);
      if (i > 0) assert.ok(Math.max(...layers[i - 1]!) < Math.min(...layer), `layer ${i} lies over the one before`);
    }
  });
});

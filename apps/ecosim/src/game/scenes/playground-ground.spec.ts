/**
 * The ground is the one object of the scene that everything else is drawn over.
 * It moves by itself, by the time of the simulation, and stops with it.
 * Its places come from fixed numbers: a draw from the scene's random source
 * would shift every place drawn after it. The game has no renderer here, so the
 * dots of the ground stand for all of it, but for the last case, which hands the
 * blobs a WebGL context that takes every call and draws nothing.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { type HeadlessGame, startHeadlessGame } from "../test-only-headless-game";

// The ground imports `phaser`, which Node finds only once the headless game has loaded.
const { Ground, GROUND_NAME } = await import("../ground");
const { GroundBlobs } = await import("../ground-blobs");
const { BLOCK_PART_NAMES } = await import("../obstacle-block");

describe("the ground of the world", () => {
  let game: HeadlessGame;

  beforeEach(async () => {
    game = await startHeadlessGame({
      brains: () => ({}),
      counts: { carnivore: 1, herbivore: 1, plant: 1 },
      obstacles: [{ x: 500, y: 400, width: 100, height: 50, rotation: 0 }],
    });
  });

  afterEach(() => game.destroy());

  /** The scene's objects in the order they are drawn in, the undermost first. */
  function drawn(): Phaser.GameObjects.GameObject[] {
    const { children } = game.scene;
    children.queueDepthSort();
    children.depthSort();
    return children.list;
  }

  const groundOf = (objects: Phaser.GameObjects.GameObject[]) =>
    objects.find(({ name }) => name === GROUND_NAME) as Phaser.GameObjects.Container;

  /** Wait for the creatures, then look for the ground under them, the obstacle and the debug drawing. */
  function assertUnderAll(): void {
    while (game.engine().getActorsByArchetype("herbivore").length === 0) game.refresh(60, 1);
    game.scene.toggleDebugMode();
    game.refresh(60, 1);
    const [undermost, ...others] = drawn();
    assert.equal(undermost?.name, GROUND_NAME);
    assert.ok(others.some(({ name }) => name === BLOCK_PART_NAMES.top));
    assert.ok(others.every(({ name }) => name !== GROUND_NAME));
  }

  /** Where each dot of the ground is. */
  const places = () =>
    (groundOf(drawn()).list as Phaser.GameObjects.Image[]).map(({ x, y }): [number, number] => [x, y]);

  function assertNear(actual: [number, number][], expected: [number, number][], tolerance: number): void {
    assert.equal(actual.length, expected.length);
    for (const [i, [x, y]] of actual.entries()) {
      const [toX, toY] = expected[i]!;
      const distance = Math.hypot(x - toX, y - toY);
      assert.ok(distance < tolerance, `dot ${i} is ${distance} off`);
    }
  }

  test("lies under everything, after a restart too", async () => {
    assertUnderAll();
    game.scene.scene.restart();
    game.refresh(60, 1);
    // The brains load before anything spawns.
    await game.settle();
    assertUnderAll();
  });

  test("moves, and stands still while the simulation is paused", () => {
    const start = places();
    game.refresh(60, 30);
    const moved = places();
    assert.notDeepEqual(moved, start);

    game.scene.setPaused(true);
    game.refresh(60, 30);
    assert.deepEqual(places(), moved);

    game.scene.setPaused(false);
    game.refresh(60, 1);
    assert.notDeepEqual(places(), moved);
  });

  test("moves by simulated time, whatever the time scale", () => {
    const run = (timeScale: number, frames: number) => {
      game.scene.scene.restart();
      game.refresh(60, 1);
      game.scene.scene.resume();
      game.scene.setTimeSpeed(timeScale);
      game.refresh(60, frames);
      return places();
    };
    const expected = run(1, 60);
    assertNear(run(2, 30), expected, 1e-6);
    assertNear(run(0.5, 120), expected, 1e-6);
  });

  test("goes on from where it is at a new speed when the time scale changes", () => {
    /** How far each dot goes on the next frame. */
    const step = () => {
      const before = places();
      game.refresh(60, 1);
      return places().map(([x, y], i): [number, number] => [x - before[i]![0], y - before[i]![1]]);
    };
    // A ground whose whole time was scaled anew would jump by all it has moved so far.
    game.refresh(60, 600);
    const slow = step();
    game.scene.setTimeSpeed(2);
    const doubled = slow.map(([x, y]): [number, number] => [2 * x, 2 * y]);
    assertNear(step(), doubled, 1e-3);
  });

  test("takes no draw from the random sources of the scene", (t) => {
    const random = t.mock.method(Math, "random");
    const phaserState = Phaser.Math.RND.state();
    new Ground(game.scene).advance(16, 1);
    assert.equal(random.mock.callCount(), 0);
    assert.equal(Phaser.Math.RND.state(), phaserState);
  });

  test("draws the blobs anew in every frame, and finds the squares they lie in again only now and then", () => {
    const calls: string[] = [];
    const gl = new Proxy({} as Record<string, unknown>, {
      get: (_target, name: string) =>
        name === name.toUpperCase()
          ? 0
          : () => {
              calls.push(name);
            },
    });
    const events = new Phaser.Events.EventEmitter();
    const renderer = Object.assign(events, {
      gl,
      width: 1024,
      height: 768,
      createProgram: () => ({}),
      createVertexBuffer: () => ({}),
      deleteProgram: () => {},
      deleteBuffer: () => {},
    });
    Object.assign(game.scene, { renderer });
    const blobs = new GroundBlobs(game.scene);
    Object.assign(game.scene, { renderer: null });

    /** Draw the frame of a time, at a size of the canvas. Returns how often the squares were stored. */
    const draw = (seconds: number, zoom = 1): number => {
      calls.length = 0;
      blobs.moveTo(seconds);
      const matrix = new Phaser.GameObjects.Components.TransformMatrix(zoom, 0, 0, zoom, 0, 0);
      blobs.render(renderer as unknown as Phaser.Renderer.WebGL.WebGLRenderer, game.scene.cameras.main, matrix);
      assert.ok(calls.includes("drawArrays"));
      return calls.filter((name) => name === "bufferData").length;
    };

    assert.equal(draw(0), 1);
    let stored = 0;
    for (let frame = 1; frame <= 120; frame++) stored += draw(frame / 60);
    // Two seconds, in which each of the 12 rows is found again before half of one is over, a row in a frame.
    assert.ok(stored >= 36 && stored < 72, `${stored} times`);
    assert.equal(draw(2), 0);
    assert.equal(draw(2, 2), 1, "for another size of the canvas");
    renderer.emit("restorewebgl");
    assert.equal(draw(2, 2), 1, "for a context that came back");

    blobs.destroy();
    assert.equal(renderer.listenerCount("restorewebgl"), 0);
  });
});

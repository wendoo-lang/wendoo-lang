/**
 * The world advances in physics steps of 1/60 second, and each step has one
 * gameplay tick ahead of it, however often the screen refreshes. The steps are
 * taken by Phaser's own Matter runner, which takes two on some refreshes and
 * none on others, so what a creature does is compared step by step: where it
 * stands after each, and ahead of which its `bump` fires.
 */

import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";
import { createSeededRng } from "@wendoo/assistant-bridge/kit";
import type { WendooEnvironment } from "@wendoo/core/app";
import { mkModifierTileId } from "@wendoo/core/brain";
import { ARCHETYPES } from "@/brain/archetypes";
import type { Engine } from "@/brain/engine";
import { Mover } from "@/brain/movement";
import { TileIds } from "@/brain/tileids";
import { buildBrain, word } from "@/rehearsal/test-only-creature-stage";
import { type HeadlessGame, startHeadlessGame } from "../test-only-headless-game";

/** The refresh rates compared, in refreshes per second. */
const RATES = [30, 60, 120] as const;

/** Physics steps of each compared run: 4 seconds. */
const STEPS = 240;

/** Milliseconds of simulation time a physics step covers at time scale 1. */
const STEP_MS = 1000 / 60;

/** A herbivore that goes straight ahead, and asks on every tick whether it touches a plant. */
function straightAhead(environment: WendooEnvironment) {
  return {
    herbivore: buildBrain(environment, [
      { when: [word.bump, mkModifierTileId(TileIds.Modifier.ActorKindPlant)], do: [word.move, word.forward] },
      { do: [word.move, word.forward] },
    ]),
  };
}

const ONE_OF_EACH = { carnivore: 0, herbivore: 1, plant: 1 };

/** What a run did, by physics step. */
interface Run {
  /** Where the herbivore stood after each step. */
  readonly positions: readonly number[];
  /** The steps ahead of which the herbivore's `bump` was true, one entry for each time it was asked. */
  readonly bumps: readonly number[];
}

/** Send a herbivore from x = 200 at a plant that stands at x = 500, refreshing `hz` times a second. */
async function runAtPlant(hz: number): Promise<Run> {
  // The scene spawns at random; the last digits of a position keep a trace of where.
  const random = mock.method(Math, "random", createSeededRng(20261227));
  const game = await startHeadlessGame({ brains: straightAhead, counts: ONE_OF_EACH });
  try {
    const engine = game.engine();
    while (engine.getActorsByArchetype("herbivore").length === 0) game.refresh(hz, 1);
    const [herbivore] = engine.getActorsByArchetype("herbivore");
    const [plant] = engine.getActorsByArchetype("plant");
    plant!.sprite.setPosition(500, 384);
    plant!.plantComp!.springAnchor = { x: 500, y: 384 };
    herbivore!.sprite.setPosition(200, 384).setVelocity(0, 0).setRotation(0);
    herbivore!.mover = new Mover(ARCHETYPES.herbivore!.mover);

    const positions: number[] = [];
    const bumps: number[] = [];
    // Only the rule with `bump` has a condition, so only it reports one.
    herbivore!.brain.events().on("rule_when_evaluated", ({ fired }) => {
      if (fired) bumps.push(positions.length);
    });
    game.scene.matter.world.on("afterupdate", () => {
      positions.push(herbivore!.sprite.x);
    });
    while (positions.length < STEPS) game.refresh(hz, 1);
    return { positions: positions.slice(0, STEPS), bumps: bumps.filter((step) => step < STEPS) };
  } finally {
    random.mock.restore();
    game.destroy();
  }
}

/** Count the calls of `engine.tick`, and the simulation time each is handed. */
function watchTicks(engine: Engine): { readonly dts: number[] } {
  const dts: number[] = [];
  const tick = engine.tick.bind(engine);
  mock.method(engine, "tick", (time: number, dt: number) => {
    dts.push(dt);
    tick(time, dt);
  });
  return { dts };
}

/** Run `body` over a game of one herbivore and one plant, and take the game down. */
async function withGame(timeScale: number, body: (game: HeadlessGame) => void | Promise<void>): Promise<void> {
  const game = await startHeadlessGame({ brains: straightAhead, counts: ONE_OF_EACH, timeScale });
  try {
    await body(game);
  } finally {
    game.destroy();
  }
}

describe("gameplay runs in step with the physics", () => {
  test("a creature covers the same way and bumps on the same steps at every refresh rate", async () => {
    const [at30, at60, at120] = [await runAtPlant(30), await runAtPlant(60), await runAtPlant(120)];

    assert.ok(at60.positions[STEPS - 1]! > 400, "the creature reached the plant");
    assert.ok(at60.bumps.length > 0, "the creature bumped the plant");
    assert.deepEqual(at30, at60);
    assert.deepEqual(at120, at60);
  });

  for (const hz of RATES) {
    test(`two seconds of ${hz} refreshes a second pass two seconds of simulation time, in ticks of one step`, () =>
      withGame(1, (game) => {
        // Phaser smooths the time between refreshes over the last hundred.
        game.refresh(hz, 100);
        const { dts } = watchTicks(game.engine());
        const before = game.engine().simTime;
        game.refresh(hz, 2 * hz);

        // The runner may owe a step at either end.
        const passed = game.engine().simTime - before;
        assert.ok(Math.abs(passed - 2000) < 2.5 * STEP_MS, `${passed} ms passed`);
        assert.deepEqual([...new Set(dts)], [STEP_MS]);
      }));
  }

  test("twice the time scale passes twice the simulation time", async () => {
    const passed: number[] = [];
    for (const timeScale of [1, 2]) {
      await withGame(timeScale, (game) => {
        const before = game.engine().simTime;
        game.refresh(60, 120);
        passed.push(game.engine().simTime - before);
      });
    }
    assert.ok(passed[0]! > 0);
    assert.ok(Math.abs(passed[1]! - 2 * passed[0]!) < 1e-6, `${passed}`);
  });

  test("no gameplay runs while it is paused", () =>
    withGame(1, (game) => {
      game.scene.setPaused(true);
      const { dts } = watchTicks(game.engine());
      game.refresh(60, 30);
      assert.equal(dts.length, 0);

      game.scene.setPaused(false);
      game.refresh(60, 30);
      assert.ok(dts.length > 0);
    }));

  test("no gameplay runs before the brains have loaded", async () => {
    let makeReadable = () => {};
    const brainsReadable = new Promise<void>((resolve) => {
      makeReadable = resolve;
    });
    const game = await startHeadlessGame({ brains: straightAhead, counts: ONE_OF_EACH, brainsReadable });
    try {
      const { dts } = watchTicks(game.engine());
      game.refresh(60, 30);
      assert.equal(dts.length, 0);

      makeReadable();
      await game.settle();
      game.refresh(60, 30);
      assert.ok(dts.length > 0);
    } finally {
      game.destroy();
    }
  });

  test("a restarted scene ticks its new engine alone, at the project's time scale", () =>
    withGame(2, async (game) => {
      const outgoing = game.engine();
      const outgoingTicks = watchTicks(outgoing);
      game.scene.scene.restart();
      game.refresh(60, 2);
      await game.settle();
      assert.notEqual(game.engine(), outgoing);
      const ticksAtRestart = outgoingTicks.dts.length;

      const { dts } = watchTicks(game.engine());
      let steps = 0;
      game.scene.matter.world.on("afterupdate", () => {
        steps++;
      });
      game.refresh(60, 30);
      assert.equal(outgoingTicks.dts.length, ticksAtRestart);
      assert.ok(steps > 0);
      assert.equal(dts.length, steps);
      assert.deepEqual([...new Set(dts)], [2 * STEP_MS]);
    }));

  test("the world drives no gameplay once the scene shuts down or the game is destroyed", async () => {
    for (const end of ["shutdown", "destroy"] as const) {
      const game = await startHeadlessGame({ brains: straightAhead, counts: ONE_OF_EACH });
      const { world } = game.scene.matter;
      assert.ok(world.listenerCount("beforeupdate") > 0);
      if (end === "shutdown") game.scene.scene.stop();
      else game.destroy();
      game.refresh(60, 1);

      assert.equal(world.listenerCount("beforeupdate"), 0, end);
      if (end === "shutdown") game.destroy();
    }
  });
});

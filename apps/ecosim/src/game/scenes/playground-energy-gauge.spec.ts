/**
 * Each creature has a gauge that shows its energy, and shows itself only once
 * the creature is hungry. An animal gets hungry at a higher energy than a plant.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { Actor, Archetype } from "@/brain/actor";
import { type HeadlessGame, startHeadlessGame } from "../test-only-headless-game";

// The gauge imports `phaser`, which Node finds only once the headless game has loaded.
const { ENERGY_GAUGE_NAME } = await import("../energy-gauge");

const KINDS: readonly Archetype[] = ["carnivore", "herbivore", "plant"];

describe("the energy gauge of a creature", () => {
  let game: HeadlessGame;

  beforeEach(async () => {
    game = await startHeadlessGame({ brains: () => ({}), counts: { carnivore: 1, herbivore: 1, plant: 1 } });
    while (KINDS.some((kind) => !creature(kind))) game.refresh(60, 1);
    // Paused, so that energy stays as a case sets it. The screen is still drawn.
    game.scene.setPaused(true);
  });

  afterEach(() => game.destroy());

  const creature = (kind: Archetype): Actor => game.engine().getActorsByArchetype(kind)[0]!;

  const gauges = () =>
    game.scene.children.list.filter(({ name }) => name === ENERGY_GAUGE_NAME) as Phaser.GameObjects.Container[];

  const shownGauges = () => gauges().filter(({ visible, alpha }) => visible && alpha > 0);

  /** Give each kind its energy, and wait until the gauges have come or gone. */
  function setEnergy(energy: Record<Archetype, number>): void {
    for (const kind of KINDS) creature(kind).energy = energy[kind];
    game.refresh(60, 120);
  }

  function assertGaugesAt(...kinds: Archetype[]): void {
    const places = (objects: { x: number; y: number }[]) => objects.map(({ x, y }) => `${x},${y}`).sort();
    assert.deepEqual(places(shownGauges()), places(kinds.map((kind) => creature(kind).sprite)));
  }

  test("shows under a hungry creature and not under a fed one", () => {
    setEnergy({ carnivore: 100, herbivore: 100, plant: 100 });
    assertGaugesAt();
    setEnergy({ carnivore: 100, herbivore: 20, plant: 20 });
    assertGaugesAt("herbivore", "plant");
    setEnergy({ carnivore: 20, herbivore: 100, plant: 100 });
    assertGaugesAt("carnivore");
  });

  test("shows at an energy between the two limits under the animals alone", () => {
    setEnergy({ carnivore: 54, herbivore: 54, plant: 54 });
    assertGaugesAt("carnivore", "herbivore");
  });

  test("stays where it is while energy wavers about the limit", () => {
    setEnergy({ carnivore: 100, herbivore: 61, plant: 100 });
    assertGaugesAt();
    setEnergy({ carnivore: 100, herbivore: 59, plant: 100 });
    assertGaugesAt("herbivore");
    setEnergy({ carnivore: 100, herbivore: 61, plant: 100 });
    assertGaugesAt("herbivore");
  });

  test("is filled from the left, and less when energy is lower", () => {
    const fillAt = (energy: number) => {
      setEnergy({ carnivore: 100, herbivore: energy, plant: 100 });
      const fill = shownGauges()[0]!.list[1] as Phaser.GameObjects.Polygon;
      const xs = fill.geom.points.map(({ x }: { x: number }) => x);
      return { left: Math.min(...xs), right: Math.max(...xs) };
    };
    const [half, low] = [fillAt(50), fillAt(10)];
    assert.ok(Math.abs(low.left - half.left) < 1e-6);
    assert.ok(low.left < low.right && low.right < half.right);
  });

  test("comes in and goes little by little when energy jumps", () => {
    setEnergy({ carnivore: 100, herbivore: 100, plant: 100 });
    const alphaOverFrames = () =>
      Array.from({ length: 60 }, () => {
        game.refresh(60, 1);
        return shownGauges()[0]?.alpha ?? 0;
      });
    for (const [energy, end] of [
      [20, 1],
      [100, 0],
    ] as const) {
      creature("herbivore").energy = energy;
      const alphas = alphaOverFrames();
      assert.equal(alphas[alphas.length - 1], end);
      for (const [i, alpha] of alphas.slice(1).entries()) assert.ok(Math.abs(alpha - alphas[i]!) < 0.2, `frame ${i}`);
    }
  });

  test("goes with its creature in the same frame, and stays upright", () => {
    setEnergy({ carnivore: 100, herbivore: 40, plant: 100 });
    creature("herbivore").sprite.setPosition(300, 300).setVelocity(3, 2).setAngularVelocity(0.2);
    for (let frame = 0; frame < 5; frame++) {
      game.refresh(60, 1);
      assertGaugesAt("herbivore");
      assert.equal(shownGauges()[0]!.rotation, 0);
    }
    assert.notEqual(creature("herbivore").sprite.x, 300);
  });

  test("goes when its creature dies and when its world does", () => {
    assert.equal(gauges().length, 3);
    const actor = creature("carnivore");
    actor.energy = 0;
    game.scene.setPaused(false);
    while (creature("carnivore") === actor) game.refresh(60, 1);
    assert.equal(gauges().length, 2);
    game.engine().shutdown();
    assert.equal(gauges().length, 0);
  });
});

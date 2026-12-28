/**
 * Each creature has a ring that shows its energy, and shows itself only once
 * the creature is hungry. An animal gets hungry at a higher energy than a plant.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { Actor, Archetype } from "@/brain/actor";
import { type HeadlessGame, startHeadlessGame } from "../test-only-headless-game";

// The ring imports `phaser`, which Node finds only once the headless game has loaded.
const { ENERGY_RING_NAME } = await import("../energy-ring");

const KINDS: readonly Archetype[] = ["carnivore", "herbivore", "plant"];

describe("the energy ring of a creature", () => {
  let game: HeadlessGame;

  beforeEach(async () => {
    game = await startHeadlessGame({ brains: () => ({}), counts: { carnivore: 1, herbivore: 1, plant: 1 } });
    while (KINDS.some((kind) => !creature(kind))) game.refresh(60, 1);
    // Paused, so that energy stays as a case sets it. The screen is still drawn.
    game.scene.setPaused(true);
  });

  afterEach(() => game.destroy());

  const creature = (kind: Archetype): Actor => game.engine().getActorsByArchetype(kind)[0]!;

  const rings = () =>
    game.scene.children.list.filter(({ name }) => name === ENERGY_RING_NAME) as Phaser.GameObjects.Container[];

  const shownRings = () => rings().filter(({ visible, alpha }) => visible && alpha > 0);

  /** Give each kind its energy, and wait until the rings have come or gone. */
  function setEnergy(energy: Record<Archetype, number>): void {
    for (const kind of KINDS) creature(kind).energy = energy[kind];
    game.refresh(60, 120);
  }

  function assertRingsAround(...kinds: Archetype[]): void {
    const places = (objects: { x: number; y: number }[]) => objects.map(({ x, y }) => `${x},${y}`).sort();
    assert.deepEqual(places(shownRings()), places(kinds.map((kind) => creature(kind).sprite)));
  }

  test("shows around a hungry creature and not around a fed one", () => {
    setEnergy({ carnivore: 100, herbivore: 100, plant: 100 });
    assertRingsAround();
    setEnergy({ carnivore: 100, herbivore: 20, plant: 20 });
    assertRingsAround("herbivore", "plant");
    setEnergy({ carnivore: 20, herbivore: 100, plant: 100 });
    assertRingsAround("carnivore");
  });

  test("shows at an energy between the two limits around the animals alone", () => {
    setEnergy({ carnivore: 54, herbivore: 54, plant: 54 });
    assertRingsAround("carnivore", "herbivore");
  });

  test("comes in and goes little by little when energy jumps", () => {
    setEnergy({ carnivore: 100, herbivore: 100, plant: 100 });
    const alphaOverFrames = () =>
      Array.from({ length: 60 }, () => {
        game.refresh(60, 1);
        return shownRings()[0]?.alpha ?? 0;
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
      assertRingsAround("herbivore");
      assert.equal(shownRings()[0]!.rotation, 0);
    }
    assert.notEqual(creature("herbivore").sprite.x, 300);
  });

  test("goes when its creature dies and when its world does", () => {
    assert.equal(rings().length, 3);
    const actor = creature("carnivore");
    actor.energy = 0;
    game.scene.setPaused(false);
    while (creature("carnivore") === actor) game.refresh(60, 1);
    assert.equal(rings().length, 2);
    game.engine().shutdown();
    assert.equal(rings().length, 0);
  });
});

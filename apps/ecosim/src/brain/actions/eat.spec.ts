/**
 * `eat` bites its target only within reach: when the gap between the two
 * bodies -- the distance between their centers less both body radii, each the
 * archetype's physics radius times its scale -- is 10 pixels or less. Farther
 * than that the call returns false as it does for a target it cannot eat: no
 * energy moves and the call site's 1-second wait does not start. These tests
 * call eat as the host does, for a carnivore with an herbivore in its actor
 * slot, at a call site whose wait has never run.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  type ExecutionContext,
  FALSE_VALUE,
  getSlotId,
  mkParameterTileId,
  NIL_VALUE,
  TRUE_VALUE,
  type Value,
} from "@wendoo/core/runtime";
import eatAction, { execEat } from "@/brain/actions/eat";
import type { Actor, Archetype } from "@/brain/actor";
import { ARCHETYPES } from "@/brain/archetypes";
import { Barrier, type Referent, wallBarriers } from "@/brain/barrier";
import { TileIds } from "@/brain/tileids";
import { mkActorRefDirect } from "@/brain/type-system";

/** The radius in pixels the archetype's body is drawn and collides at. */
function radiusOf(archetype: Archetype): number {
  const physics = ARCHETYPES[archetype].physics;
  return physics.radius * physics.scale;
}

/** An actor of `archetype` at (`x`, 0) holding `energy`. */
function actorAt(actorId: number, archetype: Archetype, x: number, energy: number): Actor {
  const actor = {
    actorId,
    archetype,
    isDying: false,
    energy,
    maxEnergy: 100,
    sprite: { x, y: 0 },
    animalComp: archetype === "plant" ? undefined : {},
    drainEnergy(amount: number): number {
      const actual = Math.min(actor.energy, amount);
      actor.energy -= actual;
      return actual;
    },
    gainEnergy(amount: number): void {
      actor.energy = Math.min(actor.maxEnergy, actor.energy + amount);
    },
  };
  return actor as unknown as Actor;
}

/** What one eat call did. */
interface Bite {
  readonly result: Value;
  readonly eaterEnergy: number;
  readonly targetEnergy: number;
  /** The time on the brain's clock the call left its wait running until; 0 when it started none. */
  readonly waitUntil: number;
}

/** A carnivore at x = 0 with 40 energy calls eat on an herbivore with 60 energy whose body edge is `gap` pixels from its own. */
function biteAcross(gap: number): Bite {
  const eater = actorAt(1, "carnivore", 0, 40);
  const target = actorAt(2, "herbivore", radiusOf("carnivore") + radiusOf("herbivore") + gap, 60);
  const { result, waitUntil } = eat(eater, target);
  return { result, eaterEnergy: eater.energy, targetEnergy: target.energy, waitUntil };
}

/** `eater` calls eat with `target` in its actor slot, at a call site whose wait has never run. */
function eat(eater: Actor, target: Referent): { result: Value; waitUntil: number } {
  const state = { nextEatTime: 0 };
  const ctx = {
    data: eater,
    time: 5000,
    currentCallSiteId: 0,
    services: { brain: { callsite: { getHostState: () => state } } },
  } as unknown as ExecutionContext;
  const slot = getSlotId(eatAction.callDef, mkParameterTileId(TileIds.Parameter.AnonymousActorRef));
  const args = eatAction.callDef.argSlots.map(
    (_, index): Value => (index === slot ? mkActorRefDirect(target) : NIL_VALUE)
  );
  return { result: execEat(ctx, args), waitUntil: state.nextEatTime };
}

describe("eat reaches 10 pixels past the edge of the eater's body", () => {
  test("bodies touching: the bite lands", () => {
    const bite = biteAcross(0);

    assert.deepEqual(bite.result, TRUE_VALUE);
    assert.equal(bite.eaterEnergy, 70, "the eater gains the 30-energy bite");
    assert.equal(bite.targetEnergy, 30);
    assert.equal(bite.waitUntil, 6000, "the 1-second wait starts");
  });

  test("bodies exactly 10 pixels apart: the bite lands", () => {
    const bite = biteAcross(10);

    assert.deepEqual(bite.result, TRUE_VALUE);
    assert.equal(bite.eaterEnergy, 70);
    assert.equal(bite.targetEnergy, 30);
    assert.equal(bite.waitUntil, 6000);
  });

  for (const gap of [10.5, 200]) {
    test(`bodies ${gap} pixels apart: eat returns false, moves no energy and starts no wait`, () => {
      const bite = biteAcross(gap);

      assert.deepEqual(bite.result, FALSE_VALUE);
      assert.equal(bite.eaterEnergy, 40);
      assert.equal(bite.targetEnergy, 60);
      assert.equal(bite.waitUntil, 0);
    });
  }
});

describe("eat does nothing to a barrier", () => {
  const touching = { position: { x: radiusOf("carnivore") + 20, y: 0 }, angle: 0 };
  const barriers = [
    ["an obstacle", new Barrier("obstacle", 1, touching, 40, 40)],
    ["a wall", wallBarriers(1024, 768)[0]],
  ] as const;
  for (const [name, barrier] of barriers) {
    test(`touching ${name}, eat returns false, moves no energy and starts no wait`, () => {
      const eater = actorAt(1, "carnivore", 0, 40);

      assert.deepEqual(eat(eater, barrier), { result: FALSE_VALUE, waitUntil: 0 });
      assert.equal(eater.energy, 40);
    });
  }
});

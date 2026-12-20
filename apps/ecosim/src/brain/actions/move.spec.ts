/**
 * `move toward`, `move away from` and `move avoid` turn the actor while they
 * move it. Toward and away from aim for a direction and turn the shorter way
 * round toward it; avoid aims directly away from a target within 120 pixels.
 * When the aim is exactly behind the actor, each turns clockwise (a positive
 * turn). "Exactly" holds within a tolerance far below a millionth of a
 * radian, so a difference that rounding leaves a hair to either side of half
 * a turn counts as exactly half a turn.
 *
 * These tests call move as the host does for a carnivore at (0, 0) with a
 * herbivore in its actor slot, and read the steering it queues; toward and
 * away from turn by the angle left to the aim over a quarter turn, clamped to
 * -1..1, and avoid at full strength turns by exactly 1 or -1.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  type ExecutionContext,
  getSlotId,
  mkModifierTileId,
  mkParameterTileId,
  NIL_VALUE,
  TRUE_VALUE,
  type Value,
} from "@wendoo/core/runtime";
import moveAction from "@/brain/actions/move";
import type { Actor } from "@/brain/actor";
import type { Steering } from "@/brain/movement";
import { TileIds } from "@/brain/tileids";
import { mkActorRefDirect } from "@/brain/type-system";

/**
 * Calls move with the modifier `modifierId` and a herbivore `distance` pixels
 * from (0, 0) in the direction `targetAngle` radians, for a carnivore at
 * (0, 0) heading `rotation` radians; returns the turn it queued.
 */
function moveTurn(modifierId: string, rotation: number, targetAngle: number, distance = 200): number {
  const steeringQueue: Steering[] = [];
  const self = {
    actorId: 1,
    archetype: "carnivore",
    sprite: { x: 0, y: 0, rotation },
    animalComp: { steeringQueue },
  };
  const target = {
    actorId: 2,
    archetype: "herbivore",
    isDying: false,
    sprite: { x: distance * Math.cos(targetAngle), y: distance * Math.sin(targetAngle) },
  } as unknown as Actor;
  const ctx = { data: self, currentCallSiteId: 0 } as unknown as ExecutionContext;
  const modifierSlot = getSlotId(moveAction.callDef, mkModifierTileId(modifierId));
  const actorSlot = getSlotId(moveAction.callDef, mkParameterTileId(TileIds.Parameter.AnonymousActorRef));
  const args = moveAction.callDef.argSlots.map((_, index): Value => {
    if (index === modifierSlot) return TRUE_VALUE;
    if (index === actorSlot) return mkActorRefDirect(target);
    return NIL_VALUE;
  });
  moveAction.fn.exec(ctx, args);
  assert.equal(steeringQueue.length, 1, "move queues one steering");
  return steeringQueue[0].turn;
}

/**
 * Headings paired with the heading exactly opposite. Each pair is listed both
 * ways round, because the subtraction of one heading from the other comes out
 * as plus or minus half a turn depending on which is which.
 */
const OPPOSITES = [
  { name: "east", heading: 0, behind: Math.PI },
  { name: "west", heading: Math.PI, behind: 0 },
  { name: "down-right", heading: Math.atan2(1, 1), behind: Math.atan2(-1, -1) },
  { name: "up-left", heading: Math.atan2(-1, -1), behind: Math.atan2(1, 1) },
] as const;

describe("move with its aim exactly behind the actor turns clockwise", () => {
  for (const { name, heading, behind } of OPPOSITES) {
    test(`facing ${name}, move toward a target exactly behind turns clockwise`, () => {
      assert.equal(moveTurn(TileIds.Modifier.MovementToward, heading, behind), 1);
    });

    test(`facing ${name}, move away from a target exactly ahead turns clockwise`, () => {
      assert.equal(moveTurn(TileIds.Modifier.MovementAwayFrom, heading, heading), 1);
    });

    test(`facing ${name}, move avoid a target exactly ahead within 40 pixels turns clockwise`, () => {
      assert.equal(moveTurn(TileIds.Modifier.MovementAvoid, heading, heading, 20), 1);
    });
  }

  for (const hair of [1e-12, -1e-12]) {
    test(`facing ${hair} radians off east, move toward a target due west counts as exactly behind and turns clockwise`, () => {
      assert.equal(moveTurn(TileIds.Modifier.MovementToward, hair, Math.PI), 1);
    });
  }

  test("facing 0.1 radians clockwise of east, move toward a target due west turns the shorter way, clockwise", () => {
    assert.equal(moveTurn(TileIds.Modifier.MovementToward, 0.1, Math.PI), 1);
  });

  test("facing 0.1 radians counterclockwise of east, move toward a target due west turns the shorter way, counterclockwise", () => {
    assert.equal(moveTurn(TileIds.Modifier.MovementToward, -0.1, Math.PI), -1);
  });

  test("move avoid turns away from a target 0.1 radians to either side of straight ahead", () => {
    assert.equal(
      moveTurn(TileIds.Modifier.MovementAvoid, 0, 0.1, 20),
      -1,
      "a target clockwise of ahead turns counterclockwise"
    );
    assert.equal(
      moveTurn(TileIds.Modifier.MovementAvoid, 0, -0.1, 20),
      1,
      "a target counterclockwise of ahead turns clockwise"
    );
  });
});

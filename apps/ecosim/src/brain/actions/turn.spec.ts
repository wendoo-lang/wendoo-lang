/**
 * `turn` aims for a direction and turns the shorter way round toward it; when
 * the aim is exactly behind the actor it turns clockwise (a positive turn).
 * "Exactly" holds within a tolerance far below a millionth of a radian, so a
 * difference that rounding leaves a hair to either side of half a turn counts
 * as exactly half a turn.
 *
 * `turn around` turns half a turn and holds. Each placed tile keeps its own
 * goal: on the first frame of a run of frames on which the tile is evaluated
 * one after the other, it stores the heading opposite the actor's heading on
 * that frame; on the following frames of the run it turns toward that stored
 * heading and, once the actor faces it, holds it. A frame on which the tile is
 * not evaluated ends the run. The stored goal is exactly behind the actor on
 * the first frame, so that frame turns clockwise.
 *
 * These tests call turn as the host does, one call per engine tick, and read
 * the steering it queues; a steering's turn is the angle left to the aim over
 * a quarter turn, clamped to -1..1, so an aim a quarter turn or more away
 * reads as exactly 1 (clockwise) or -1 (counterclockwise).
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ReadonlyList } from "@wendoo/core/app";
import {
  type ExecutionContext,
  getSlotId,
  mkModifierTileId,
  mkParameterTileId,
  NIL_VALUE,
  TRUE_VALUE,
  type Value,
} from "@wendoo/core/runtime";
import turnAction from "@/brain/actions/turn";
import type { Actor } from "@/brain/actor";
import type { Steering } from "@/brain/movement";
import { TileIds } from "@/brain/tileids";
import { mkActorRefDirect } from "@/brain/type-system";

/** One placed `turn` tile with one modifier on one carnivore at (0, 0), driven a tick at a time. */
class TurnSite {
  private readonly steeringQueue: Steering[] = [];
  private readonly actor = {
    actorId: 1,
    archetype: "carnivore",
    engine: { tickCount: 0 },
    sprite: { x: 0, y: 0, rotation: 0 },
    animalComp: { steeringQueue: this.steeringQueue },
  };
  private state: unknown;
  private readonly ctx = {
    data: this.actor,
    currentCallSiteId: 0,
    services: {
      brain: {
        callsite: {
          getHostState: () => this.state,
          setHostState: (_id: number, value: unknown) => {
            this.state = value;
          },
        },
      },
    },
  } as unknown as ExecutionContext;
  private readonly args: ReadonlyList<Value>;

  /** A `turn` with the modifier `modifierId`, and `target` in its actor slot when one is given. */
  constructor(modifierId: string, target?: Actor) {
    const modifierSlot = getSlotId(turnAction.callDef, mkModifierTileId(modifierId));
    const actorSlot = getSlotId(turnAction.callDef, mkParameterTileId(TileIds.Parameter.AnonymousActorRef));
    this.args = turnAction.callDef.argSlots.map((_, index): Value => {
      if (index === modifierSlot) return TRUE_VALUE;
      if (target && index === actorSlot) return mkActorRefDirect(target);
      return NIL_VALUE;
    });
    turnAction.fn.onInitialized?.(this.ctx);
  }

  /** Evaluate the tile on engine tick `tick` with the actor heading `rotation` radians; returns the turn it queued. */
  evaluate(tick: number, rotation: number): number {
    this.actor.engine.tickCount = tick;
    this.actor.sprite.rotation = rotation;
    this.steeringQueue.length = 0;
    turnAction.fn.exec(this.ctx, this.args);
    assert.equal(this.steeringQueue.length, 1, "turn queues one steering");
    return this.steeringQueue[0].turn;
  }
}

/** A live herbivore 200 pixels from (0, 0) in the direction `angle` radians. */
function targetToward(angle: number): Actor {
  return {
    actorId: 2,
    archetype: "herbivore",
    isDying: false,
    sprite: { x: 200 * Math.cos(angle), y: 200 * Math.sin(angle) },
  } as unknown as Actor;
}

/**
 * Headings paired with the heading exactly opposite. East and west, and north
 * and south, are the compass headings `turn` aims for; the diagonal pair lies
 * off the axes. Each pair is listed both ways round, because the subtraction
 * of one heading from the other comes out as plus or minus half a turn
 * depending on which is which.
 */
const OPPOSITES = [
  { name: "east", heading: 0, behind: Math.PI },
  { name: "west", heading: Math.PI, behind: 0 },
  { name: "north", heading: -Math.PI / 2, behind: Math.PI / 2 },
  { name: "south", heading: Math.PI / 2, behind: -Math.PI / 2 },
  { name: "down-right", heading: Math.atan2(1, 1), behind: Math.atan2(-1, -1) },
  { name: "up-left", heading: Math.atan2(-1, -1), behind: Math.atan2(1, 1) },
] as const;

/** The compass modifier that aims for each axis heading. */
const COMPASS: Record<string, string> = {
  east: TileIds.Modifier.DirectionEast,
  west: TileIds.Modifier.DirectionWest,
  north: TileIds.Modifier.DirectionNorth,
  south: TileIds.Modifier.DirectionSouth,
};

/** The name of the compass heading opposite the one named `name`. */
const OPPOSITE_NAME: Record<string, string> = { east: "west", west: "east", north: "south", south: "north" };

describe("turn with its aim exactly behind the actor turns clockwise", () => {
  for (const { name, heading, behind } of OPPOSITES) {
    const behindName = OPPOSITE_NAME[name];
    if (behindName) {
      test(`facing ${name}, turn ${behindName} turns clockwise`, () => {
        assert.equal(new TurnSite(COMPASS[behindName]).evaluate(1, heading), 1);
      });
    }

    test(`facing ${name}, turn toward a target exactly behind turns clockwise`, () => {
      const site = new TurnSite(TileIds.Modifier.MovementToward, targetToward(behind));
      assert.equal(site.evaluate(1, heading), 1);
    });

    test(`facing ${name}, turn away from a target exactly ahead turns clockwise`, () => {
      const site = new TurnSite(TileIds.Modifier.MovementAwayFrom, targetToward(heading));
      assert.equal(site.evaluate(1, heading), 1);
    });
  }

  for (const hair of [1e-12, -1e-12]) {
    test(`facing ${hair} radians off east, turn west counts as exactly behind and turns clockwise`, () => {
      assert.equal(new TurnSite(TileIds.Modifier.DirectionWest).evaluate(1, hair), 1);
    });
  }

  test("facing 0.1 radians clockwise of east, turn west turns the shorter way, clockwise", () => {
    assert.equal(new TurnSite(TileIds.Modifier.DirectionWest).evaluate(1, 0.1), 1);
  });

  test("facing 0.1 radians counterclockwise of east, turn west turns the shorter way, counterclockwise", () => {
    assert.equal(new TurnSite(TileIds.Modifier.DirectionWest).evaluate(1, -0.1), -1);
  });
});

describe("turn around turns half a turn and holds", () => {
  for (const heading of [0, 0.1, 1, 2.5, -3, 4.2, 100]) {
    test(`from heading ${heading}, the first frame turns clockwise`, () => {
      assert.equal(new TurnSite(TileIds.Modifier.TurnAround).evaluate(1, heading), 1);
    });
  }

  test("the following frames of the run turn toward the stored heading, then hold it", () => {
    const site = new TurnSite(TileIds.Modifier.TurnAround);

    assert.equal(site.evaluate(1, 0), 1, "the goal is pi, half a turn away");
    assert.ok(Math.abs(site.evaluate(2, Math.PI - 0.1) - 0.1 / (Math.PI / 2)) < 1e-9, "0.1 radians from the goal");
    assert.ok(Math.abs(site.evaluate(3, Math.PI)) < 1e-9, "facing the goal, it holds");
    assert.ok(Math.abs(site.evaluate(4, Math.PI)) < 1e-9, "and keeps holding while the run lasts");
  });

  test("a frame on which the tile is not evaluated ends the run, and the next evaluation starts a new half turn", () => {
    const site = new TurnSite(TileIds.Modifier.TurnAround);

    site.evaluate(1, 0);
    assert.ok(Math.abs(site.evaluate(2, Math.PI)) < 1e-9, "facing the goal, it holds");
    assert.equal(site.evaluate(4, Math.PI), 1, "after tick 3 passes unevaluated, it turns from pi toward 2 pi");
    assert.ok(Math.abs(site.evaluate(5, 2 * Math.PI)) < 1e-9, "and holds there");
  });
});

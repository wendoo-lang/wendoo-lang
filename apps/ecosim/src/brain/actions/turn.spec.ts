/**
 * `turn around` turns half a turn and holds. Each placed tile keeps its own
 * goal: on the first frame of a run of frames on which the tile is evaluated
 * one after the other, it stores the heading opposite the actor's heading on
 * that frame; on the following frames of the run it turns toward that stored
 * heading and, once the actor faces it, holds it. A frame on which the tile is
 * not evaluated ends the run. A goal exactly opposite the heading turns
 * clockwise (a positive turn). These tests call turn as the host does, one
 * call per engine tick, and read the steering it queues; a steering's turn is
 * the angle left to the goal over a quarter turn, clamped to -1..1.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ReadonlyList } from "@wendoo/core/app";
import {
  type ExecutionContext,
  getSlotId,
  mkModifierTileId,
  NIL_VALUE,
  TRUE_VALUE,
  type Value,
} from "@wendoo/core/runtime";
import turnAction from "@/brain/actions/turn";
import type { Steering } from "@/brain/movement";
import { TileIds } from "@/brain/tileids";

/** One placed `turn around` tile on one carnivore, driven a tick at a time. */
class TurnAroundSite {
  private readonly steeringQueue: Steering[] = [];
  private readonly actor = {
    actorId: 1,
    archetype: "carnivore",
    engine: { tickCount: 0 },
    sprite: { rotation: 0 },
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

  constructor() {
    const slot = getSlotId(turnAction.callDef, mkModifierTileId(TileIds.Modifier.TurnAround));
    this.args = turnAction.callDef.argSlots.map((_, index): Value => (index === slot ? TRUE_VALUE : NIL_VALUE));
    turnAction.fn.onInitialized?.(this.ctx);
  }

  /** Evaluate the tile on engine tick `tick` with the actor heading `rotation` radians; returns the turn it queued. */
  evaluate(tick: number, rotation: number): number {
    this.actor.engine.tickCount = tick;
    this.actor.sprite.rotation = rotation;
    this.steeringQueue.length = 0;
    turnAction.fn.exec(this.ctx, this.args);
    assert.equal(this.steeringQueue.length, 1, "turn around queues one steering");
    return this.steeringQueue[0].turn;
  }
}

describe("turn around turns half a turn and holds", () => {
  for (const heading of [0, 0.1, 1, 2.5, -3, 4.2, 100]) {
    test(`from heading ${heading}, the first frame turns clockwise`, () => {
      assert.equal(new TurnAroundSite().evaluate(1, heading), 1);
    });
  }

  test("the following frames of the run turn toward the stored heading, then hold it", () => {
    const site = new TurnAroundSite();

    assert.equal(site.evaluate(1, 0), 1, "the goal is pi, half a turn away");
    assert.ok(Math.abs(site.evaluate(2, Math.PI - 0.1) - 0.1 / (Math.PI / 2)) < 1e-9, "0.1 radians from the goal");
    assert.ok(Math.abs(site.evaluate(3, Math.PI)) < 1e-9, "facing the goal, it holds");
    assert.ok(Math.abs(site.evaluate(4, Math.PI)) < 1e-9, "and keeps holding while the run lasts");
  });

  test("a frame on which the tile is not evaluated ends the run, and the next evaluation starts a new half turn", () => {
    const site = new TurnAroundSite();

    site.evaluate(1, 0);
    assert.ok(Math.abs(site.evaluate(2, Math.PI)) < 1e-9, "facing the goal, it holds");
    assert.equal(site.evaluate(4, Math.PI), 1, "after tick 3 passes unevaluated, it turns from pi toward 2 pi");
    assert.ok(Math.abs(site.evaluate(5, 2 * Math.PI)) < 1e-9, "and holds there");
  });
});

/**
 * The shipped `detect` library, compiled and run in a brain. The creature
 * stands at (500, 384) heading 0, so +x is ahead of it and +y to its right, in
 * a still world of creatures, obstacles and the four walls.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { mkModifierTileId, mkOperatorTileId } from "@wendoo/core/brain";
import { CoreOpId, mkActuatorTileId, mkSensorTileId } from "@wendoo/core/runtime";
import { EcosimHostActions } from "./abi-ids";
import type { Actor } from "./actor";
import type { Barrier } from "./barrier";
import {
  creatureAt,
  DETECT_TILE as detect,
  type LibraryRule,
  libraryEnvironment,
  NOTE_TARGET_TILE as noteTarget,
  obstacleAt,
  placeInWorld,
  runRules,
} from "./test-only-library-stage";
import { TileIds } from "./tileids";

const { Modifier } = TileIds;
const see = mkSensorTileId(EcosimHostActions.See.key);
const move = mkActuatorTileId(EcosimHostActions.Move.key);
const not = mkOperatorTileId(CoreOpId.Not);
const carnivore = mkModifierTileId(Modifier.ActorKindCarnivore);
const plant = mkModifierTileId(Modifier.ActorKindPlant);
const obstacle = mkModifierTileId(Modifier.BarrierKindObstacle);
const wall = mkModifierTileId(Modifier.BarrierKindWall);
const inFront = mkModifierTileId(Modifier.SightSideFront);
const onLeft = mkModifierTileId(Modifier.SightSideLeft);
const onRight = mkModifierTileId(Modifier.SightSideRight);
const farAway = mkModifierTileId(Modifier.DistanceFarAway);
const nearby = mkModifierTileId(Modifier.DistanceNearby);
const awayFrom = mkModifierTileId(Modifier.MovementAwayFrom);

const environment = libraryEnvironment();

/** The brain of a herbivore standing in the world with `others` and `obstacles`. */
function brainOf(rules: readonly LibraryRule[], others: readonly Actor[], obstacles: readonly Barrier[] = []) {
  const self = creatureAt(1, "herbivore", 500, 384);
  placeInWorld(self, others, obstacles);
  return { self, think: runRules(environment, self, rules) };
}

/** What `WHEN [detect ...modifiers] DO [note target]` finds: undefined when detect returns false. */
function detected(modifiers: readonly string[], others: readonly Actor[], obstacles: readonly Barrier[] = []) {
  const { fired, found } = brainOf([{ when: [detect, ...modifiers], do: [noteTarget] }], others, obstacles).think();
  assert.equal(fired[0], found !== undefined, "it returns true exactly when it has a target");
  return found;
}

describe("what detect finds", () => {
  test("with no kind the nearest creature, though an obstacle is nearer", () => {
    const far = creatureAt(2, "plant", 700, 384);
    const near = creatureAt(3, "carnivore", 500, 500);
    const rock = obstacleAt(1, 560, 384, 40, 40);
    assert.equal(detected([], [far, near], [rock]), near);
    assert.equal(detected([], [], [rock]), undefined);
  });

  test("with a kind the nearest of that kind", () => {
    const far = creatureAt(2, "plant", 700, 384);
    const near = creatureAt(3, "carnivore", 500, 500);
    const rock = obstacleAt(1, 300, 384, 40, 40);
    const nearerRock = obstacleAt(2, 620, 384, 40, 40);
    assert.equal(detected([plant], [far, near], [rock]), far);
    assert.equal(detected([obstacle], [far, near], [rock, nearerRock]), nearerRock);
    const found = detected([wall], [far, near], [rock]) as Barrier;
    assert.deepEqual([found.kind, found.ordinal], ["wall", 3], "the top wall, 384 pixels away, first of two as near");
  });

  test("a creature behind it, 700 pixels away and hidden by an obstacle", () => {
    const hidden = creatureAt(2, "plant", 50, 384);
    const { self, think } = brainOf(
      [{ when: [detect, plant], do: [noteTarget] }],
      [hidden],
      [obstacleAt(1, 400, 384, 40, 400)]
    );
    self.sprite.x = 750;
    assert.equal(think().found, hidden);
  });
});

describe("in front, left and right", () => {
  test("the nearest on that side, though another is nearer elsewhere", () => {
    const ahead = creatureAt(2, "plant", 550, 384);
    const left = creatureAt(3, "plant", 480, 184);
    const behindOnRight = creatureAt(4, "plant", 200, 400);
    const others = [ahead, left, behindOnRight];
    assert.equal(detected([plant, inFront], others), ahead);
    assert.equal(detected([onLeft, plant], others), left);
    assert.equal(detected([onRight], others), behindOnRight, "the sides reach to the back");
    assert.equal(detected([onRight], [ahead, left]), undefined);
  });

  // Its face is 80 pixels ahead, and passes 45 degrees 113 pixels away.
  test("an obstacle is as far as its part on that side", () => {
    const rock = [obstacleAt(1, 590, 384, 20, 400)];
    assert.equal(detected([obstacle, nearby, inFront], [], rock), rock[0]);
    assert.equal(detected([obstacle, nearby, onLeft], [], rock), undefined);
    assert.equal(detected([obstacle, onLeft], [], rock), rock[0]);
  });

  test("a wall behind it is on its left and its right", () => {
    for (const [side, ordinal] of [
      [inFront, undefined],
      [onLeft, 1],
      [onRight, 1],
    ] as const) {
      const { self, think } = brainOf([{ when: [detect, wall, nearby, side], do: [noteTarget] }], []);
      self.sprite.x = 60;
      assert.equal((think().found as Barrier | undefined)?.ordinal, ordinal);
    }
  });
});

describe("nearby and far away", () => {
  test("each keeps its distance, and more of the same is stricter", () => {
    const at = (distance: number) => [creatureAt(2, "plant", 500 + distance, 384)];
    assert.ok(detected([nearby], at(100)));
    assert.equal(detected([nearby], at(101)), undefined);
    assert.equal(detected([nearby, nearby], at(71)), undefined);
    assert.ok(detected([farAway], at(300)));
    assert.equal(detected([farAway], at(299)), undefined);
    assert.equal(detected([farAway, farAway], at(424)), undefined);
  });

  test("far away takes the nearest of those far enough", () => {
    const near = creatureAt(2, "plant", 550, 384);
    const farther = creatureAt(3, "plant", 950, 384);
    const far = creatureAt(4, "plant", 850, 384);
    assert.equal(detected([farAway], [near, farther, far]), far);
  });
});

describe("the target detect leaves for its rule", () => {
  test("a child rule flees what detect found, not what the rule above saw", () => {
    const seen = creatureAt(2, "carnivore", 500, 284);
    const { self, think } = brainOf(
      [{ when: [see, carnivore], do: [], children: [{ when: [detect, plant], do: [move, awayFrom] }] }],
      [seen, creatureAt(3, "plant", 500, 484)]
    );
    self.sightQueue = [{ actor: seen, distanceSq: 100 * 100 }];
    const { fired, steering } = think();

    assert.deepEqual(fired, [true, true]);
    assert.deepEqual(
      steering.map(({ turn }) => turn),
      [-1],
      "to the left, away from the plant on its right"
    );
  });

  test("a detect that finds nothing leaves no target from the frame before", () => {
    const near = creatureAt(2, "plant", 550, 384);
    const { think } = brainOf([{ when: [not, detect, plant, nearby], do: [noteTarget] }], [near]);
    assert.deepEqual(think().fired, [false], "the plant is nearby");

    near.sprite.x = 800;
    const { fired, found } = think();
    assert.deepEqual(fired, [true]);
    assert.equal(found, undefined);
  });

  // The plants stand 100 pixels to the left and 120 behind, their middle at (440, 334).
  test("move away from flees everything it found, by the two nearest", () => {
    const { think } = brainOf(
      [{ when: [detect, plant], do: [move, awayFrom] }],
      [creatureAt(2, "plant", 500, 284), creatureAt(3, "plant", 380, 384)]
    );
    assert.ok(Math.abs(think().steering[0].turn - Math.atan2(50, 60) / (Math.PI / 2)) < 1e-9);
  });

  test("move away from flees the nearest point of an obstacle it found", () => {
    const { think } = brainOf(
      [{ when: [detect, obstacle], do: [move, awayFrom] }],
      [],
      [obstacleAt(1, 700, 300, 400, 40)]
    );
    assert.equal(think().steering[0].turn, 1, "to the right, away from its point straight to the left");
  });
});

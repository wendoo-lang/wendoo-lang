/**
 * `see` with `in front`, `left` or `right`: the three parts of a creature's
 * sight. In front is every direction within 45 degrees of its heading, that
 * edge included; left and right are the rest of its sight on either side, 117
 * degrees out for a herbivore and all the way to the back for a plant.
 *
 * A creature lies where its center does. An obstacle or a wall lies on every
 * side that any part of it reaches, and `see` then reads the distance and the
 * clear line to the nearest point of that part, which can be farther than the
 * nearest point of the whole. Every case runs a herbivore in a headless world,
 * except where it says a plant. Heading 0 faces +x, and +y is to its right.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { StructValue } from "@wendoo/core/runtime";
import type { Archetype } from "@/brain/actor";
import type { ObstaclePlacement } from "@/brain/world-definition";
import { type CreatureStage, type StagedRule, stageCreature, word } from "./test-only-creature-stage";

const { see, obstacle, wall, plant, herbivore, carnivore, nearby, farAway, inFront, onLeft, onRight } = word;
const { move, toward, it, assign } = word;

/** `WHEN [see ...] DO [$aFound = it]`. */
function finding(...modifiers: string[]): StagedRule {
  return { when: [see, ...modifiers], do: ["$aFound", assign, it] };
}

/** One rule for each side, in front, left and right, looking for `modifiers`. */
function eachSide(...modifiers: string[]): StagedRule[] {
  return [inFront, onLeft, onRight].map((side) => finding(...modifiers, side));
}

/** An obstacle centered on (`x`, `y`). */
function block(x: number, y: number, width: number, height: number, rotation = 0): ObstaclePlacement {
  return { x, y, width, height, rotation };
}

/** Stage a creature at (500, 384) heading 0, unless `stage` says otherwise, and let it look. */
async function look(stage: Partial<CreatureStage> & Pick<CreatureStage, "rules">) {
  const creature = await stageCreature({ x: 500, y: 384, facing: 0, ...stage });
  // Sight of creatures is refreshed on one step in three.
  creature.step(3);
  assert.deepEqual(creature.faults, []);
  const found = (creature.variable("aFound") as StructValue | undefined)?.native;
  return { creature, fired: creature.fired, found };
}

describe("the side a creature is seen on", () => {
  /** A carnivore 200 pixels from the looking creature, `degrees` clockwise of its heading. */
  const at = (degrees: number) => {
    const angle = (degrees * Math.PI) / 180;
    return { archetype: "carnivore" as Archetype, x: 500 + 200 * Math.cos(angle), y: 384 + 200 * Math.sin(angle) };
  };
  const FRONT = [true, false, false];
  const LEFT = [false, true, false];
  const RIGHT = [false, false, true];
  const UNSEEN = [false, false, false];

  for (const [degrees, sides] of [
    [0, FRONT],
    [44.9, FRONT],
    [45.1, RIGHT],
    [116, RIGHT],
    [118, UNSEEN],
    [-44.9, FRONT],
    [-45.1, LEFT],
    [-116, LEFT],
    [-118, UNSEEN],
  ] as const) {
    test(`a herbivore looks for a carnivore ${degrees} degrees clockwise of its heading`, async () => {
      assert.deepEqual((await look({ rules: eachSide(), others: [at(degrees)] })).fired, sides);
    });
  }

  test("exactly 45 degrees to either side is in front", async () => {
    for (const y of [284, 484]) {
      const { fired } = await look({ rules: eachSide(), others: [{ archetype: "carnivore", x: 600, y }] });
      assert.deepEqual(fired, FRONT);
    }
  });

  for (const [degrees, sides] of [
    [30, FRONT],
    [135, RIGHT],
    [179, RIGHT],
    [-179, LEFT],
    [-135, LEFT],
  ] as const) {
    test(`a plant looks for a carnivore ${degrees} degrees clockwise of its heading`, async () => {
      const { fired } = await look({ archetype: "plant", rules: eachSide(), others: [at(degrees)] });
      assert.deepEqual(fired, sides);
    });
  }

  test("exactly behind a plant is its right", async () => {
    const { fired } = await look({
      archetype: "plant",
      rules: eachSide(),
      others: [{ archetype: "carnivore", x: 300, y: 384 }],
    });
    assert.deepEqual(fired, RIGHT);
  });

  test("the side turns with the creature", async () => {
    const { creature } = await look({ rules: eachSide(), others: [at(0)] });
    creature.place(500, 384, Math.PI / 2);
    creature.step(3);
    assert.deepEqual(creature.fired, LEFT);
  });
});

describe("a side together with the other modifiers", () => {
  const others = [
    { archetype: "plant", x: 500, y: 334 },
    { archetype: "carnivore", x: 560, y: 384 },
    { archetype: "plant", x: 590, y: 400 },
    { archetype: "plant", x: 820, y: 384 },
  ] as const;

  test("the target is the nearest on that side, though another is nearer elsewhere", async () => {
    const whole = await look({ rules: [finding(plant)], others });
    assert.equal(whole.found, whole.creature.others[0], "with no side, the nearest of all");
    const front = await look({ rules: [finding(plant, inFront)], others });
    assert.equal(front.found, front.creature.others[2], "past the plant at the side and the carnivore ahead");
    const left = await look({ rules: [finding(plant, onLeft)], others });
    assert.equal(left.found, left.creature.others[0]);
  });

  test("kind, side and distance combine, in any order", async () => {
    for (const order of [
      [plant, inFront, farAway],
      [farAway, plant, inFront],
      [inFront, farAway, plant],
    ]) {
      const { creature, found } = await look({ rules: [finding(...order)], others });
      assert.equal(found, creature.others[3], "the plant 320 pixels ahead");
    }
    const { fired } = await look({
      rules: [
        finding(plant, inFront, nearby),
        finding(plant, onLeft, farAway),
        finding(plant, onRight),
        finding(herbivore, inFront),
        finding(carnivore, inFront, nearby),
      ],
      others,
    });
    assert.deepEqual(fired, [true, false, false, false, true]);
  });

  test("a creature behind an obstacle is seen on no side", async () => {
    const { fired } = await look({ rules: eachSide(plant), others: [others[3]], obstacles: [block(700, 384, 40, 80)] });
    assert.deepEqual(fired, [false, false, false]);
  });
});

describe("the sides an obstacle or a wall is seen on", () => {
  // The right wall is 74 pixels away, square on at heading 0. Its nearest
  // point in front lies on the left edge of the front, 45 degrees short of
  // the heading.
  test("a creature running at a wall on a slant sees it in front, though its nearest point is at the side", async () => {
    const rules = [...eachSide(wall, nearby), finding(wall, inFront)];
    const { fired, creature, found } = await look({ rules, x: 950, facing: 1.4 });
    assert.deepEqual(fired, [true, true, false, true], "91 pixels away in front");
    assert.equal(found, creature.barrier("wall", 2));

    const steeper = await look({ rules, x: 950, facing: 1.55 });
    assert.deepEqual(steeper.fired, [false, true, false, true], "103 pixels away in front");
  });

  test("the actions still steer by the nearest point of the whole wall", async () => {
    const creature = await stageCreature({
      rules: [{ when: [see, wall, inFront], do: [move, toward] }],
      x: 950,
      y: 384,
      facing: 1,
    });
    creature.step();
    assert.ok(Math.abs(creature.self.lastIntent!.turn + 1 / (Math.PI / 2)) < 1e-9, "back to heading 0");
  });

  test("a long obstacle is seen on every side it reaches, each at the distance of its part there", async () => {
    const { creature, fired } = await look({ rules: eachSide(obstacle), obstacles: [block(560, 384, 20, 400)] });
    assert.deepEqual(fired, [true, true, true]);

    const distanceTo = (side?: "front" | "left" | "right") =>
      Math.sqrt(creature.engine.queryVisibleBarriers(creature.self, "obstacle", side)[0].distanceSq);
    assert.equal(distanceTo(), 50);
    assert.ok(Math.abs(distanceTo("front") - 50) < 1e-9);
    assert.ok(Math.abs(distanceTo("left") - 50 * Math.SQRT2) < 1e-9, "where it passes 45 degrees");
    assert.ok(Math.abs(distanceTo("right") - 50 * Math.SQRT2) < 1e-9);
  });

  // Turned an eighth of a turn, the square stands on a corner 40 pixels from
  // its center. Its upright box would reach the front; its own shape does not.
  test("a turned obstacle lies where its own shape does", async () => {
    const side = 40 * Math.SQRT2;
    const { fired } = await look({ rules: eachSide(obstacle), obstacles: [block(580, 510, side, side, Math.PI / 4)] });
    assert.deepEqual(fired, [false, false, true]);

    const upright = await look({ rules: eachSide(obstacle), obstacles: [block(580, 510, 80, 80)] });
    assert.deepEqual(upright.fired, [true, false, true]);
  });

  test("an obstacle that only touches the edge of the front is not at the side", async () => {
    const { fired } = await look({ rules: eachSide(obstacle), obstacles: [block(630, 454, 60, 60)] });
    assert.deepEqual(fired, [true, false, false], "one corner is exactly 45 degrees to the right");
  });

  test("a part hidden behind another obstacle is not seen, while a part on another side is", async () => {
    const screen = block(800, 384, 20, 700);
    const rules = eachSide(obstacle, farAway);
    const clear = await look({ rules, x: 480, obstacles: [screen] });
    assert.deepEqual(clear.fired, [true, true, true], "310 pixels ahead, 438 at the edges of the front");

    const hidden = await look({ rules, x: 480, obstacles: [screen, block(650, 384, 20, 60)] });
    assert.deepEqual(hidden.fired, [false, true, true]);
  });

  // The obstacle's nearest point is straight behind. One end reaches into
  // sight, 104 degrees to the right.
  test("a side counts the part inside the sight cone, though the nearest point is outside it", async () => {
    const { fired } = await look({
      rules: [finding(obstacle), ...eachSide(obstacle)],
      obstacles: [block(440, 450, 20, 260)],
    });
    assert.deepEqual(fired, [false, false, false, true]);
  });

  test("a plant sees an obstacle behind it on the sides it reaches", async () => {
    const across = await look({
      archetype: "plant",
      rules: eachSide(obstacle),
      obstacles: [block(400, 384, 40, 80)],
    });
    assert.deepEqual(across.fired, [false, true, true]);

    const left = await look({ archetype: "plant", rules: eachSide(obstacle), obstacles: [block(400, 330, 40, 80)] });
    assert.deepEqual(left.fired, [false, true, false]);
  });
});

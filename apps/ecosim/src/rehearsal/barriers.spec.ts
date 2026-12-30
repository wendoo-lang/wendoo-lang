/**
 * How a creature's brain senses and acts on the barriers of the world: the
 * obstacles, which are rectangles that may stand turned at an angle, and the
 * four walls. Every case runs one creature in a headless world, on the physics
 * and the engine the page runs.
 *
 * The distance to a barrier runs from the creature's center to the nearest
 * point of the barrier's own shape, and that point is what the creature steers
 * by and shoots at. The world is 1024 by 768 pixels; heading 0 faces +x and
 * positive turns are clockwise. A creature sees 117 degrees to either side of
 * its heading, 600 pixels far.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Vector2 } from "@wendoo/core/app";
import { mkNumberValue, mkStringValue, NIL_VALUE, type StructValue, type Value } from "@wendoo/core/runtime";
import MatterBodyModule from "phaser/src/physics/matter-js/lib/body/Body.js";
import MatterCollisionModule from "phaser/src/physics/matter-js/lib/collision/Collision.js";
import { steerToward, steerWander } from "@/brain/movement";
import type { ObstaclePlacement } from "@/brain/world-definition";
import { type StagedCreature, type StagedRule, stageCreature, word } from "./test-only-creature-stage";

const MatterBody = MatterBodyModule as typeof MatterJS.Body;
const MatterCollision = MatterCollisionModule as {
  collides(a: MatterJS.BodyType, b: MatterJS.BodyType): { collided: boolean } | null;
};

const { see, bump, move, turn, shoot, obstacle, wall, nearby, farAway, it, assign } = word;

/** `WHEN [sensor...] DO [$aFound = it]`: the variable holds what the sensor found, and the gate is the reading. */
function finding(...sensor: string[]): StagedRule {
  return { when: sensor, do: ["$aFound", assign, it] };
}

/** An obstacle centered on (`x`, `y`). */
function block(x: number, y: number, width: number, height: number, rotation = 0): ObstaclePlacement {
  return { x, y, width, height, rotation };
}

/** The barrier or actor an actor variable's value refers to. */
function referentOf(value: Value | undefined): unknown {
  return (value as StructValue | undefined)?.native;
}

/** The turn the creature's steering asked for on the latest step; undefined when nothing steered it. */
function turnOf(creature: StagedCreature): number | undefined {
  return creature.self.lastIntent?.turn;
}

/** Assert that `actual` is `expected` to within rounding. */
function assertNear(actual: number | undefined, expected: number, message?: string): void {
  assert.ok(
    actual !== undefined && Math.abs(actual - expected) < 1e-9,
    `${message ?? "value"}: ${actual} is not ${expected}`
  );
}

describe("see obstacle", () => {
  const seeing = [finding(see, obstacle), finding(see, obstacle, nearby), finding(see, obstacle, farAway)];

  test("nearby and far away read the distance to the obstacle's surface, not to its center", async () => {
    const at = async (surface: number) => {
      const creature = await stageCreature({
        rules: seeing,
        x: 100,
        y: 384,
        facing: 0,
        obstacles: [block(100 + surface + 50, 384, 100, 60)],
      });
      creature.step();
      return creature.fired;
    };

    assert.deepEqual(await at(99), [true, true, false], "the center is 149 pixels away");
    assert.deepEqual(await at(101), [true, false, false]);
    assert.deepEqual(await at(299), [true, false, false], "the center is 349 pixels away");
    assert.deepEqual(await at(301), [true, false, true]);
    assert.deepEqual(await at(599), [true, false, true]);
    assert.deepEqual(await at(601), [false, false, false], "past the reach of sight");
  });

  // Both bars have the same upright enclosing box, whose nearest point is 84
  // pixels from the creature. One points its end at the creature, the other
  // lies crosswise with its surface 184 pixels away.
  test("a turned obstacle is as near as its own shape, not as the upright box around it", async () => {
    const at = async (rotation: number) => {
      const creature = await stageCreature({
        rules: seeing,
        x: 400,
        y: 384,
        facing: 0,
        obstacles: [block(540, 250, 200, 20, rotation)],
      });
      creature.step();
      return creature.fired;
    };

    assert.deepEqual(await at(-Math.PI / 4), [true, true, false]);
    assert.deepEqual(await at(Math.PI / 4), [true, false, false]);
  });

  test("an obstacle behind another is not seen, and is once the way is clear", async () => {
    const at = async (nearY: number) => {
      const creature = await stageCreature({
        rules: [finding(see, obstacle, farAway)],
        x: 100,
        y: 384,
        facing: 0,
        obstacles: [block(250, nearY, 40, 80), block(500, 384, 60, 60)],
      });
      creature.step();
      return { fired: creature.fired, found: referentOf(creature.variable("aFound")), creature };
    };

    assert.deepEqual((await at(384)).fired, [false]);
    const clear = await at(300);
    assert.deepEqual(clear.fired, [true]);
    assert.equal(clear.found, clear.creature.barrier("obstacle", 2));
  });

  // The bar's enclosing box covers the line of sight; the bar itself passes above it.
  test("a turned obstacle blocks the sight of another only where its own shape stands", async () => {
    const creature = await stageCreature({
      rules: [finding(see, obstacle, farAway)],
      x: 100,
      y: 384,
      facing: 0,
      obstacles: [block(250, 330, 200, 10, 0.5), block(500, 384, 40, 40)],
    });
    creature.step();
    assert.deepEqual(creature.fired, [true]);
  });

  test("an obstacle outside the sight cone is not seen, however near", async () => {
    const creature = await stageCreature({
      rules: [finding(see, obstacle)],
      x: 400,
      y: 384,
      facing: Math.PI,
      obstacles: [block(480, 384, 60, 60)],
    });
    creature.step();
    assert.deepEqual(creature.fired, [false]);

    creature.place(400, 384, Math.PI / 2);
    creature.step();
    assert.deepEqual(creature.fired, [true]);
  });

  test("the nearest surface is the target, though another obstacle's center is nearer", async () => {
    const creature = await stageCreature({
      rules: [finding(see, obstacle)],
      x: 400,
      y: 384,
      facing: 0,
      obstacles: [block(500, 300, 20, 20), block(560, 430, 200, 60)],
    });
    creature.step();
    assert.equal(referentOf(creature.variable("aFound")), creature.barrier("obstacle", 2));
  });

  test("an obstacle that has been moved and turned is seen where it stands", async () => {
    const creature = await stageCreature({
      rules: seeing,
      x: 400,
      y: 384,
      facing: 0,
      obstacles: [block(750, 384, 200, 20)],
    });
    creature.step();
    assert.deepEqual(creature.fired, [true, false, false], "end on, it is 250 pixels away");

    const [body] = creature.engine.obstacleBodies;
    MatterBody.setPosition(body, { x: 505, y: 384 });
    MatterBody.setAngle(body, Math.PI / 2);
    creature.think();
    assert.deepEqual(creature.fired, [true, true, false], "crosswise, its surface is 95 pixels away");
  });
});

describe("see wall", () => {
  test("the nearest wall in the sight cone is the target", async () => {
    const creature = await stageCreature({ rules: [finding(see, wall)], x: 200, y: 300, facing: Math.PI });
    const found = () => referentOf(creature.variable("aFound"));
    creature.step();
    assert.equal(found(), creature.barrier("wall", 1), "200 pixels ahead");

    creature.place(200, 300, 0);
    creature.step();
    assert.equal(found(), creature.barrier("wall", 3), "300 pixels to the side, the nearer one being behind");
  });

  test("nearby reads the distance to the wall", async () => {
    const creature = await stageCreature({ rules: [finding(see, wall, nearby)], x: 99, y: 384, facing: Math.PI });
    creature.step();
    assert.deepEqual(creature.fired, [true]);

    creature.place(101, 384, Math.PI);
    creature.step();
    assert.deepEqual(creature.fired, [false]);
  });

  test("an obstacle in the way hides the wall", async () => {
    const creature = await stageCreature({
      rules: [finding(see, wall, nearby)],
      x: 90,
      y: 384,
      facing: Math.PI,
      obstacles: [block(40, 384, 20, 60)],
    });
    creature.step();
    assert.deepEqual(creature.fired, [false]);
  });
});

describe("bump obstacle and bump wall", () => {
  const bumping = [
    finding(bump, obstacle),
    finding(bump, wall),
    finding(bump),
    finding(see),
    { do: [move, word.forward] },
  ];

  for (const archetype of ["herbivore", "carnivore"] as const) {
    test(`a ${archetype} that walks into an obstacle bumps it at every think the bodies touch at`, async () => {
      const creature = await stageCreature({
        archetype,
        rules: bumping,
        x: 400,
        y: 384,
        facing: 0,
        obstacles: [block(500, 384, 60, 200, 0.2)],
      });
      const [rock] = creature.engine.obstacleBodies;
      let touchingThinks = 0;
      for (let frame = 0; frame < 300; frame++) {
        const touching = MatterCollision.collides(creature.self.sprite.body as MatterJS.BodyType, rock)?.collided;
        const thoughtBefore = creature.thinks;
        creature.step();
        if (creature.thinks === thoughtBefore) continue;
        const [bumpsObstacle, bumpsWall, bumpsCreature, seesCreature] = creature.fired;
        if (touching) {
          touchingThinks++;
          assert.equal(bumpsObstacle, true, `touching on frame ${frame}`);
        }
        if (frame < 10) assert.equal(bumpsObstacle, false, "still on its way");
        assert.deepEqual([bumpsWall, bumpsCreature, seesCreature], [false, false, false]);
      }
      assert.ok(touchingThinks > 0, "the creature reached the obstacle");
      assert.equal(referentOf(creature.variable("aFound")), creature.barrier("obstacle", 1));
      assert.deepEqual(creature.faults, []);
    });

    test(`a ${archetype} that walks into a wall bumps it at every think it is up against it at`, async () => {
      const creature = await stageCreature({ archetype, rules: bumping, x: 100, y: 384, facing: Math.PI });
      let touchingThinks = 0;
      for (let frame = 0; frame < 300; frame++) {
        const touching = (creature.self.sprite.body as MatterJS.BodyType).vertices!.some((corner) => corner.x <= 0);
        const thoughtBefore = creature.thinks;
        creature.step();
        if (creature.thinks === thoughtBefore) continue;
        const [bumpsObstacle, bumpsWall, bumpsCreature, seesCreature] = creature.fired;
        if (touching) {
          touchingThinks++;
          assert.equal(bumpsWall, true, `touching on frame ${frame}`);
        }
        if (frame < 10) assert.equal(bumpsWall, false, "still on its way");
        assert.deepEqual([bumpsObstacle, bumpsCreature, seesCreature], [false, false, false]);
      }
      assert.ok(touchingThinks > 0, "the creature reached the wall");
      assert.equal(referentOf(creature.variable("aFound")), creature.barrier("wall", 1));
    });
  }

  test("a body two pixels clear of an obstacle and of a wall bumps neither", async () => {
    const creature = await stageCreature({
      rules: bumping.slice(0, 2),
      x: 17,
      y: 384,
      facing: 0,
      obstacles: [block(74, 384, 80, 80)],
    });
    creature.step();
    assert.deepEqual(creature.fired, [false, false]);
  });
});

describe("a barrier as the target of an action", () => {
  const { toward, awayFrom, avoid, forward } = word;

  // The bar's center is far to the creature's right, and its nearest point straight ahead or 40 pixels off.
  const bar = block(600, 500, 60, 260);

  for (const [name, action] of [
    ["move toward", [move, toward]],
    ["move away from", [move, awayFrom]],
    ["move avoid", [move, avoid]],
    ["turn toward", [turn, toward]],
    ["turn away from", [turn, awayFrom]],
  ] as const) {
    test(`${name} steers the same by the rule's target and by it, placed`, async () => {
      const run = async (...placed: string[]) => {
        const creature = await stageCreature({
          rules: [{ when: [see, obstacle], do: [...action, ...placed] }],
          x: 490,
          y: 340,
          facing: 0.4,
          obstacles: [bar],
        });
        const turns: (number | undefined)[] = [];
        for (let frame = 0; frame < 60; frame++) {
          creature.step();
          turns.push(turnOf(creature));
        }
        return { turns, x: creature.self.sprite.x, y: creature.self.sprite.y, faults: creature.faults };
      };

      const byDefault = await run();
      assert.ok(byDefault.turns[0] !== undefined && byDefault.turns[0] !== 0, "the target steers the creature");
      assert.deepEqual(byDefault.faults, []);
      assert.deepEqual(await run(it), byDefault);
    });
  }

  test("move toward and turn toward aim at the nearest point of the surface", async () => {
    for (const action of [move, turn]) {
      const creature = await stageCreature({
        rules: [{ when: [see, obstacle], do: [action, toward] }],
        x: 400,
        y: 400,
        facing: 0,
        obstacles: [bar],
      });
      creature.step();
      assertNear(turnOf(creature), 0, "the surface is straight ahead");

      creature.place(400, 400, 0.3);
      creature.step();
      assertNear(turnOf(creature), -0.3 / (Math.PI / 2), "turning back to it");
    }
  });

  test("move away from a wall heads straight away from it", async () => {
    const creature = await stageCreature({
      rules: [{ when: [see, wall, nearby], do: [move, awayFrom] }],
      x: 60,
      y: 384,
      facing: 1.5,
    });
    creature.step();
    assertNear(turnOf(creature), -1.5 / (Math.PI / 2), "toward heading 0");
  });

  // The nearer obstacle is ahead and to the left, so away from it alone is a
  // turn to the right. The point midway between the two is to the right.
  test("move away from with no actor placed steers by the point midway between the two nearest found", async () => {
    const run = async (...placed: string[]) => {
      const creature = await stageCreature({
        rules: [{ when: [see, obstacle], do: [move, awayFrom, ...placed] }],
        x: 400,
        y: 384,
        facing: 0,
        obstacles: [block(440, 320, 20, 20), block(440, 514, 20, 20), block(800, 200, 20, 20)],
      });
      creature.step();
      return turnOf(creature);
    };

    assert.equal(await run(), -1);
    assert.equal(await run(it), 1);
  });

  test("a barrier stored in a variable stays the same one out of sight, and is steered by where it then stands", async () => {
    const creature = await stageCreature({
      rules: [
        { when: [see, obstacle], do: ["$aRock", assign, it] },
        { when: ["$aRock"], do: [turn, toward, "$aRock"] },
      ],
      x: 400,
      y: 384,
      facing: 0,
      obstacles: [block(600, 384, 60, 60)],
    });
    creature.step();
    const rock = creature.barrier("obstacle", 1);
    assert.equal(referentOf(creature.variable("aRock")), rock);

    creature.place(400, 384, Math.PI - 0.1);
    MatterBody.setPosition(creature.engine.obstacleBodies[0], { x: 600, y: 584 });
    creature.step();
    assert.deepEqual(creature.fired, [false, true], "the obstacle is out of sight");
    assert.equal(referentOf(creature.variable("aRock")), rock);
    const aim = Math.atan2(554 - 384, 570 - 400);
    assertNear(turnOf(creature), Math.max(-1, (aim - (Math.PI - 0.1)) / (Math.PI / 2)));
    assert.deepEqual(creature.faults, []);
  });

  test("shoot aims at the nearest point of the surface", async () => {
    for (const placed of [[], [it]]) {
      const creature = await stageCreature({
        rules: [{ when: [see, obstacle], do: [shoot, ...placed] }],
        x: 400,
        y: 340,
        facing: 1,
        obstacles: [bar],
      });
      const aims: number[] = [];
      const spawnBlip = creature.engine.spawnBlip.bind(creature.engine);
      creature.engine.spawnBlip = (shooter, x, y, dirX, dirY) => {
        aims.push(Math.atan2(dirY, dirX));
        return spawnBlip(shooter, x, y, dirX, dirY);
      };
      creature.step();
      assert.equal(aims.length, 1);
      assertNear(aims[0], Math.atan2(370 - 340, 570 - 400));
    }
  });

  test("move forward, a turn, and a brain with no move steer by nothing but themselves beside a barrier", async () => {
    const beside = async (rules: readonly StagedRule[]) => {
      const creature = await stageCreature({
        rules,
        x: 400,
        y: 384,
        facing: 0,
        obstacles: [block(400, 420, 300, 20)],
      });
      creature.step();
      return creature;
    };

    assert.equal(turnOf(await beside([{ do: [move, forward] }])), 0);
    assert.equal(turnOf(await beside([{ do: [turn, word.toward, "$aNone"] }])), undefined);
    const still = await beside([finding(see)]);
    still.step(60);
    assert.equal(turnOf(still), undefined);
    assert.deepEqual([still.self.sprite.x, still.self.sprite.y], [400, 384]);
  });

  test("move toward something past a barrier does not turn from the barrier beside it", async () => {
    const creature = await stageCreature({
      rules: [{ when: [see, wall], do: ["$aWall", assign, it] }, { do: [move, toward, "$aWall"] }],
      x: 200,
      y: 384,
      facing: Math.PI,
      obstacles: [block(120, 420, 160, 20)],
    });
    creature.step();
    assertNear(turnOf(creature), 0, "straight at the wall, 26 pixels from the obstacle's side");
  });
});

describe("what a brain reads from a barrier", () => {
  const { id, position, energyPct, x, y } = word;
  const reading = (kind: string): StagedRule[] => [
    { when: [see, kind], do: ["$nAsNumber", assign, it] },
    { when: [see, kind], do: ["$nId", assign, it, id] },
    { when: [see, kind], do: ["$tText", assign, it] },
    { when: [see, kind], do: ["$nPct", assign, it, energyPct] },
    { when: [see, kind], do: ["$nX", assign, it, position, x] },
    { when: [see, kind], do: ["$nY", assign, it, position, y] },
  ];
  const readings = (creature: StagedCreature) =>
    ["nAsNumber", "nId", "tText", "nPct", "nX", "nY"].map((name) => creature.variable(name));

  test("an obstacle reads as its number, its text and its center, with no energy", async () => {
    const creature = await stageCreature({
      rules: reading(obstacle),
      x: 400,
      y: 384,
      facing: 0,
      obstacles: [block(700, 100, 40, 40), block(500, 420, 100, 200, 0.3)],
    });
    creature.step();

    const rock = creature.barrier("obstacle", 2);
    assert.ok(rock.id < 0, "an actor's id is never negative");
    assert.deepEqual(readings(creature), [
      mkNumberValue(rock.id),
      mkNumberValue(rock.id),
      mkStringValue("obstacle 2"),
      NIL_VALUE,
      mkNumberValue(500),
      mkNumberValue(420),
    ]);
    assert.deepEqual(creature.faults, []);
  });

  test("a wall reads as its number, its text and its point nearest the reading creature", async () => {
    const creature = await stageCreature({ rules: reading(wall), x: 900, y: 250, facing: 0 });
    creature.step();

    const right = creature.barrier("wall", 2);
    assert.ok(right.id < 0, "an actor's id is never negative");
    assert.deepEqual(readings(creature), [
      mkNumberValue(right.id),
      mkNumberValue(right.id),
      mkStringValue("wall 2"),
      NIL_VALUE,
      mkNumberValue(1024),
      mkNumberValue(250),
    ]);
  });

  test("every barrier of a world has an id of its own", async () => {
    const creature = await stageCreature({
      rules: [finding(see)],
      x: 400,
      y: 384,
      facing: 0,
      obstacles: [block(200, 200, 40, 40), block(700, 200, 40, 40), block(200, 600, 40, 40)],
    });
    assert.equal(new Set(creature.engine.barriers.map((barrier) => barrier.id)).size, 7);
  });

  test("writing a barrier's position changes nothing and raises no fault", async () => {
    const creature = await stageCreature({
      rules: [
        { when: [see, obstacle], do: ["$aRock", assign, it] },
        { when: ["$aRock"], do: ["$aRock", position, x, assign, "#5"] },
      ],
      x: 400,
      y: 384,
      facing: 0,
      obstacles: [block(500, 420, 100, 60)],
    });
    creature.step(3);
    assert.deepEqual(creature.fired, [true, true]);
    assert.deepEqual(creature.faults, []);
    const { position: standing } = creature.engine.obstacleBodies[0];
    assertNear(standing.x, 500);
    assertNear(standing.y, 420);
  });
});

describe("move wander steers away from barriers", () => {
  /** A creature at (`x`, 384) heading at the left wall, in a world with no obstacles. */
  const nearWall = (x: number) =>
    stageCreature({ rules: [{ do: [move, word.wander] }], x, y: 384, facing: Math.PI - 0.2 });

  test("within 60 pixels it blends the pull toward its place with a push off the surface, whole at its own priority and speed", async () => {
    const { self, engine } = await nearWall(30);
    const place = new Vector2(0, 384);
    const pull = steerToward(self, place, 1);
    const steering = steerWander(self, place, engine.barriers, 0.7, 2);

    // Half the radius away the push is half strength: weight 1 against 1 for
    // the pull, so the turn and the thrust are the mean of the two.
    const push = { turn: (0.2 - Math.PI) / Math.PI, forward: 0.3 * 0.5 };
    assertNear(steering.turn, (pull.turn + push.turn) / 2, "turn");
    assertNear(steering.forward, (pull.forward + push.forward) / 2, "forward");
    assert.equal(steering.weight, 0.7);
    assert.equal(steering.speedMultiplier, 2);
  });

  test("60 pixels from a barrier it steers by its place alone", async () => {
    const { self, engine } = await nearWall(60);
    const place = new Vector2(500, 100);
    const pull = steerToward(self, place, 0.7, 2);
    const steering = steerWander(self, place, engine.barriers, 0.7, 2);

    assertNear(steering.turn, pull.turn);
    assertNear(steering.forward, pull.forward);
  });

  test("beside a turned obstacle it reads the obstacle's own shape", async () => {
    const creature = await stageCreature({
      rules: [{ do: [move, word.wander] }],
      x: 400,
      y: 384,
      facing: 0,
      // Its enclosing box holds the creature; its surface is over 60 pixels away.
      obstacles: [block(470, 314, 240, 20, Math.PI / 4)],
    });
    const place = new Vector2(1000, 384);
    assertNear(steerWander(creature.self, place, creature.engine.barriers, 1).turn, 0);
  });

  test("a wandering creature turns from the wall ahead of it, where one moving forward runs into it", async () => {
    const closest = async (...how: string[]) => {
      const creature = await stageCreature({
        rules: [{ do: [move, ...how] }],
        x: 150,
        y: 384,
        facing: Math.PI,
      });
      let least = Number.POSITIVE_INFINITY;
      for (let frame = 0; frame < 600; frame++) {
        creature.step();
        least = Math.min(least, creature.self.sprite.x);
      }
      return least;
    };

    assert.ok((await closest(word.wander)) > 16, "never up against the wall");
    assert.ok((await closest(word.forward)) < 16, "up against the wall");
  });
});

/**
 * What user TypeScript reads of the world: `getObstacles` and `getWalls` of
 * `ctx.engine`, and `kind`, `energy pct`, `current page` and `nearestPointOn`
 * of an `ActorRef`. The creature that looks stands at (500, 384) heading 0, so
 * +x is ahead of it and +y to its right.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List } from "@wendoo/core/app";
import { mkModifierTileId } from "@wendoo/core/brain";
import { BrainDef, type BrainPageDef } from "@wendoo/core/brain/model";
import {
  type ExecutionContext,
  extractStringValue,
  type HostSyncFn,
  mkActuatorTileId,
  mkStringValue,
  NIL_VALUE,
  type StructValue,
} from "@wendoo/core/runtime";
import { EcosimHostActions } from "./abi-ids";
import type { Actor } from "./actor";
import type { Barrier, Referent } from "./barrier";
import {
  creatureAt,
  libraryEnvironment,
  obstacleAt,
  placeInWorld,
  projectSensorTile,
  runRules,
} from "./test-only-library-stage";
import { TileIds } from "./tileids";
import { extractVector2, mkActorRefDirect } from "./type-system";

/** A sensor that reads the world, puts what it read in the brain variable `report`, and takes everything as found. */
const SURVEY = `import { type ActorRef, type Context, Sensor } from "wendoo";
export default Sensor({
  name: "survey",
  id: "surveyStageTile1",
  headOnly: true,
  onExecute(ctx: Context): boolean {
    const all: ActorRef[] = ctx.engine.getActorsByArchetype("plant").concat(ctx.engine.getObstacles());
    let report = "";
    for (const each of all.concat(ctx.engine.getWalls())) {
      const energy = each["energy pct"];
      report += each.kind + (energy === undefined ? "" : energy === 0.5 ? " half full" : " wrong") + ", ";
    }
    const gone = ctx.engine.getActorById(99);
    report += gone === null ? "nobody" : gone.kind;
    const behind = ctx.self.nearestPointOn(all[0], "left");
    report += behind === null ? ", not left" : ", left";
    ctx.brain.setVariable("report", report);
    ctx.brain.setTargetActor(all[0], all);
    return true;
  },
});
`;

/** A sensor that puts the pages of the first plant and the first obstacle in the brain variable `pages`. */
const PAGES = `import { type Context, Sensor } from "wendoo";
export default Sensor({
  name: "pages",
  id: "pagesStageTile01",
  onExecute(ctx: Context): boolean {
    const plant = ctx.engine.getActorsByArchetype("plant")[0];
    const obstacle = ctx.engine.getObstacles()[0];
    const name = plant["current page"]?.name ?? "none";
    const number = plant["current page"]?.number ?? 0;
    const missing = obstacle["current page"]?.name ?? "none";
    ctx.brain.setVariable("pages", name + (number === 1 ? ", first, " : ", later, ") + missing);
    return true;
  },
});
`;

const environment = libraryEnvironment({ "survey.ts": SURVEY, "pages.ts": PAGES });

describe("a sensor in user TypeScript", () => {
  // The plant is 100 pixels to the right and the rock's nearest point 100 ahead, their middle at (550, 434).
  test("reads creatures, obstacles and walls alike, and may take them all as found", () => {
    const self = creatureAt(1, "herbivore", 500, 384);
    placeInWorld(self, [creatureAt(2, "plant", 500, 484)], [obstacleAt(1, 620, 384, 40, 40)]);
    const think = runRules(environment, self, [
      {
        when: [projectSensorTile("surveyStageTile1")],
        do: [mkActuatorTileId(EcosimHostActions.Move.key), mkModifierTileId(TileIds.Modifier.MovementAwayFrom)],
      },
    ]);
    const { variable, steering } = think();

    assert.equal(
      extractStringValue(variable("report")),
      "plant half full, obstacle, wall, wall, wall, wall, nobody, not left"
    );
    assert.equal(steering[0].turn, -1, "away from the middle of the two, 135 degrees to the left");
  });
});

describe("current page in user TypeScript", () => {
  test("is a page with a name and a number, and undefined for an obstacle", () => {
    const def = BrainDef.emptyBrainDef(environment.brainServices, "Paged Brain");
    (def.pages().get(0) as BrainPageDef).setName("Grow");
    const plant = creatureAt(2, "plant", 500, 484);
    plant.brain = environment.createBrain(def, { context: plant });
    plant.brain.startup();
    const self = creatureAt(1, "herbivore", 500, 384);
    placeInWorld(self, [plant], [obstacleAt(1, 620, 384, 40, 40)]);

    const { variable } = runRules(environment, self, [{ when: [projectSensorTile("pagesStageTile01")], do: [] }])();

    assert.equal(extractStringValue(variable("pages")), "Grow, first, none");
  });
});

describe("nearestPointOn", () => {
  const nearestPointOn = environment.brainServices.runtime.functions.get("ActorRef.nearestPointOn")!.fn as HostSyncFn;

  /** The point `looker` gets for `target` on `side`, rounded to a millionth of a pixel. */
  function pointOf(looker: Referent, target: Referent, side?: string): number[] | null {
    const ctx = { data: looker, services: environment.brainServices } as unknown as ExecutionContext;
    const args = [
      mkActorRefDirect(looker),
      mkActorRefDirect(target),
      side === undefined ? NIL_VALUE : mkStringValue(side),
    ];
    const value = nearestPointOn.exec(ctx, List.from(args));
    if (value === NIL_VALUE) return null;
    const { X, Y } = extractVector2(ctx, value as StructValue)!;
    return [X, Y].map((n) => Math.round(n * 1e6) / 1e6);
  }

  const looker = creatureAt(1, "herbivore", 500, 384);

  /** The points for no side, front, left and right. */
  const points = (target: Referent, from: Actor = looker) => [
    pointOf(from, target),
    pointOf(from, target, "front"),
    pointOf(from, target, "left"),
    pointOf(from, target, "right"),
  ];

  test("a creature is its center, on the one side it lies on", () => {
    assert.deepEqual(points(creatureAt(2, "plant", 600, 384)), [[600, 384], [600, 384], null, null]);
    assert.deepEqual(
      points(creatureAt(2, "plant", 600, 284)),
      [[600, 284], [600, 284], null, null],
      "exactly 45 degrees"
    );
    assert.deepEqual(points(creatureAt(2, "plant", 600, 283)), [[600, 283], null, [600, 283], null]);
    assert.deepEqual(points(creatureAt(2, "plant", 300, 384)), [[300, 384], null, null, [300, 384]], "exactly behind");
  });

  test("a barrier is the nearest point of its part on each side", () => {
    const across: Barrier = obstacleAt(1, 560, 384, 20, 400);
    assert.deepEqual(points(across), [
      [550, 384],
      [550, 384],
      [550, 334],
      [550, 434],
    ]);
  });

  test("the sides reach behind a herbivore, where it sees nothing", () => {
    const behind = obstacleAt(1, 400, 334, 40, 80);
    assert.deepEqual(points(behind), [[420, 374], null, [420, 374], null]);
  });

  test("the sides turn with the one that looks", () => {
    const facingDown = creatureAt(1, "herbivore", 500, 384, Math.PI / 2);
    assert.deepEqual(points(creatureAt(2, "plant", 600, 384), facingDown), [[600, 384], null, [600, 384], null]);
  });

  test("null for an unknown side, for one that has died, and when a barrier looks", () => {
    const plant = creatureAt(2, "plant", 600, 384);
    const dead = Object.assign(creatureAt(3, "plant", 600, 384), { isDying: true });
    const rock = obstacleAt(1, 560, 384, 20, 400);
    assert.equal(pointOf(looker, plant, "behind"), null);
    assert.equal(pointOf(looker, rock, ""), null);
    assert.equal(pointOf(looker, dead), null);
    assert.equal(pointOf(dead, plant), null);
    assert.equal(pointOf(rock, plant), null);
  });
});

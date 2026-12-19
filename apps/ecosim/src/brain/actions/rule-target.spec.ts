/**
 * The target a `see` or `bump` sensor stores for its rule holds only while the
 * sensor returns true. A sensor that returns false stores nothing as the
 * rule's target, so in a rule that fires while its sensor is false (`WHEN not
 * see`, `WHEN not bump`) the `it` tile is nothing and `move toward` with no
 * actor placed has no target -- even when the sensor found an actor on the
 * frame before. These tests run two thinks of a compiled brain on the VM: the
 * first with an herbivore sensed, the second with nothing sensed.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coreModule, createWendooEnvironment } from "@wendoo/core";
import type { IBrainTileDef } from "@wendoo/core/brain";
import { mkLiteralTileId, mkModifierTileId, mkOperatorTileId } from "@wendoo/core/brain";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  CoreOpId,
  CoreTypeIds,
  type ErrorValue,
  mkActuatorTileId,
  mkNumberValue,
  mkSensorTileId,
  NIL_VALUE,
  type Value,
} from "@wendoo/core/runtime";
import { EcosimHostActions } from "@/brain/abi-ids";
import type { Actor } from "@/brain/actor";
import { createEcosimModule } from "@/brain/index";
import type { Steering } from "@/brain/movement";
import { TileIds } from "@/brain/tileids";
import { EcosimTypeIds } from "@/brain/type-system";

/** The herbivore the first think senses, its sprite at (200, 0). */
const TARGET = {
  actorId: 3,
  archetype: "herbivore",
  isDying: false,
  sprite: { body: {}, x: 200, y: 0, rotation: 0 },
} as unknown as Actor;

/** The sensor the brain under test reads. */
type Sensor = "see" | "bump";

/** What the two thinks of {@link thinkTwice}'s brain observed. */
interface TwoThinks {
  /** The value `sensed` holds after the first think: `WHEN [sensor] DO [sensed = it]`. */
  readonly sensed: Value | undefined;
  /** The value `stale` holds after the second think: `WHEN [not sensor] DO [stale = it]`. */
  readonly stale: Value | undefined;
  /** The steering `WHEN [not sensor] DO [move toward]` queued on the second think. */
  readonly steering: readonly Steering[];
  /** Every fault the VM raised. */
  readonly faults: readonly ErrorValue[];
}

/**
 * Runs a brain of three rules -- `WHEN [sensor] DO [sensed = it]`,
 * `WHEN [not sensor] DO [stale = it]` and `WHEN [not sensor] DO [move toward]`
 * -- for two thinks: the first with {@link TARGET} in sight (for `see`) or
 * bumped (for `bump`), the second with nothing in sight and nothing bumped.
 */
function thinkTwice(sensor: Sensor): TwoThinks {
  const environment = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
  const tiles = environment.brainServices.edit.tiles;
  const brainDef = BrainDef.emptyBrainDef(environment.brainServices, "Rule Target Brain");
  const page = brainDef.pages().get(0) as BrainPageDef;
  const variable = (name: string): IBrainTileDef => {
    const tile = new BrainTileVariableDef(
      `variable:targetspec.${name}`,
      name,
      CoreTypeIds.Number,
      `targetspec.${name}`
    );
    brainDef.catalog().registerTileDef(tile);
    return tile;
  };
  const key = sensor === "see" ? EcosimHostActions.See.key : EcosimHostActions.Bump.key;
  const sensorTile = tiles.get(mkSensorTileId(key))!;
  const not = tiles.get(mkOperatorTileId(CoreOpId.Not))!;
  const assign = tiles.get(mkOperatorTileId(CoreOpId.Assign))!;
  const it = tiles.get(mkLiteralTileId(EcosimTypeIds.ActorRef, "it"))!;
  const move = tiles.get(mkActuatorTileId(EcosimHostActions.Move.key))!;
  const toward = tiles.get(mkModifierTileId(TileIds.Modifier.MovementToward))!;
  const rules = [
    { when: [sensorTile], do: [variable("sensed"), assign, it] },
    { when: [not, sensorTile], do: [variable("stale"), assign, it] },
    { when: [not, sensorTile], do: [move, toward] },
  ];
  rules.forEach((sections, index) => {
    const rule = (index === 0 ? page.children().get(0) : page.appendNewRule()) as BrainRuleDef;
    for (const tile of sections.when) rule.when().appendTile(tile);
    for (const tile of sections.do) rule.do().appendTile(tile);
  });

  const steeringQueue: Steering[] = [];
  const self = {
    actorId: 1,
    archetype: "carnivore",
    isDying: false,
    engine: { getActorById: (actorId: number) => (actorId === TARGET.actorId ? TARGET : undefined) },
    sprite: { body: {}, x: 0, y: 0, rotation: 0 },
    animalComp: { steeringQueue },
    sightQueue: [{ actor: TARGET, distanceSq: 200 * 200 }],
    bumpQueue: new Set([TARGET.actorId]),
    debugTargetPositions: new Map(),
  } as unknown as Actor;

  const faults: ErrorValue[] = [];
  const brain = environment.createBrain(brainDef, {
    context: self,
    vmEvents: {
      onFiberFault: ({ err }) => {
        faults.push(err);
      },
    },
  });
  brain.startup();
  brain.think(16);
  const sensed = brain.getVariable("sensed");

  self.sightQueue = [];
  self.bumpQueue.clear();
  steeringQueue.length = 0;
  brain.think(32);

  return { sensed, stale: brain.getVariable("stale"), steering: [...steeringQueue], faults };
}

describe("a sensor that returns false leaves its rule with no target", () => {
  for (const sensor of ["see", "bump"] as const) {
    test(`after ${sensor} sensed an actor, WHEN [not ${sensor}] reads it as nothing and move toward has no target`, () => {
      const run = thinkTwice(sensor);

      assert.deepEqual(run.sensed, mkNumberValue(TARGET.actorId), `${sensor} sensed the herbivore on the first think`);
      assert.deepEqual(run.stale, NIL_VALUE, "it is nothing on the think the sensor returned false");
      assert.deepEqual(run.steering, [], "move toward queued no steering");
      assert.deepEqual(run.faults, []);
    });
  }
});

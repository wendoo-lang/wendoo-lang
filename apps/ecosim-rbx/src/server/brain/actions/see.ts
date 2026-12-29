import {
  bag,
  CoreTypeIds,
  type CreateHostSensorOptions,
  choice,
  type ExecutionContext,
  FALSE_VALUE,
  getSlotId,
  logger,
  type ModifierTileInput,
  mkCallDef,
  mod,
  optional,
  type ReadonlyList,
  TRUE_VALUE,
  type Value,
} from "@wendoo/core/app";
import { EcosimHostActions } from "../abi-ids";
import type { Actor, Archetype } from "../actor";
import type { BarrierKind } from "../barrier";
import { getSelf } from "../execution-context-types";
import { type SightSide, sightSideOf } from "../sight-side";
import { SeeSensorCapabilityBitSet, TileIds } from "../tileids";
import { distanceSpec, FarAway, type Finding, Nearby, targetNearest } from "./distance";
import { clearRuleTarget, hasArg } from "./utils";

const Carnivore = mod(TileIds.Modifier.ActorKindCarnivore);
const Herbivore = mod(TileIds.Modifier.ActorKindHerbivore);
const Plant = mod(TileIds.Modifier.ActorKindPlant);
const Obstacle = mod(TileIds.Modifier.BarrierKindObstacle);
const Wall = mod(TileIds.Modifier.BarrierKindWall);
const Front = mod(TileIds.Modifier.SightSideFront);
const Left = mod(TileIds.Modifier.SightSideLeft);
const Right = mod(TileIds.Modifier.SightSideRight);

const callDef = mkCallDef(
  bag(optional(choice(Carnivore, Herbivore, Plant, Obstacle, Wall)), distanceSpec, optional(choice(Front, Left, Right)))
);

const kActorKindCarnivoreSlotId = getSlotId(callDef, Carnivore);
const kActorKindHerbivoreSlotId = getSlotId(callDef, Herbivore);
const kActorKindPlantSlotId = getSlotId(callDef, Plant);
const kBarrierKindObstacleSlotId = getSlotId(callDef, Obstacle);
const kBarrierKindWallSlotId = getSlotId(callDef, Wall);
const kDistanceNearbySlotId = getSlotId(callDef, Nearby);
const kDistanceFarAwaySlotId = getSlotId(callDef, FarAway);
const kSightSideFrontSlotId = getSlotId(callDef, Front);
const kSightSideLeftSlotId = getSlotId(callDef, Left);
const kSightSideRightSlotId = getSlotId(callDef, Right);

/**
 * The living actors in `selfActor`'s sight queue that pass the call's kind filter
 * and stand on the side it looks on, whole sight when `side` is undefined.
 * The queue persists between vision refreshes, so it can hold actors the
 * engine has killed since; those are left out.
 */
function sightedActors(selfActor: Actor, args: ReadonlyList<Value>, side: SightSide | undefined): Finding<Actor>[] {
  let archetype: Archetype | undefined;

  if (hasArg(args, kActorKindCarnivoreSlotId)) {
    archetype = "carnivore";
  } else if (hasArg(args, kActorKindHerbivoreSlotId)) {
    archetype = "herbivore";
  } else if (hasArg(args, kActorKindPlantSlotId)) {
    archetype = "plant";
  }

  const sightings: Finding<Actor>[] = [];
  for (const { actor, distanceSq } of selfActor.sightQueue) {
    if (actor.isDying) continue;
    if (archetype !== undefined && actor.archetype !== archetype) continue;
    if (side !== undefined && sightSideOf(selfActor, actor.sprite.x, actor.sprite.y) !== side) continue;
    sightings.push({ target: actor, distanceSq });
  }
  return sightings;
}

/** The kind of barrier the call looks for; undefined when it looks for actors. */
function barrierKindOf(args: ReadonlyList<Value>): BarrierKind | undefined {
  if (hasArg(args, kBarrierKindObstacleSlotId)) return "obstacle";
  if (hasArg(args, kBarrierKindWallSlotId)) return "wall";
  return undefined;
}

/** The side of its sight the call looks on; undefined when it looks on all of it. */
function sightSideArg(args: ReadonlyList<Value>): SightSide | undefined {
  if (hasArg(args, kSightSideFrontSlotId)) return "front";
  if (hasArg(args, kSightSideLeftSlotId)) return "left";
  if (hasArg(args, kSightSideRightSlotId)) return "right";
  return undefined;
}

function execSee(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  try {
    const selfActor = getSelf(ctx);
    if (!selfActor) {
      logger.warn("See sensor invoked without an actor in context");
    }
    if (selfActor) {
      const barrierKind = barrierKindOf(args);
      const side = sightSideArg(args);
      const sightings: readonly Finding[] =
        barrierKind === undefined
          ? sightedActors(selfActor, args, side)
          : selfActor.engine.queryVisibleBarriers(selfActor, barrierKind, side);
      if (targetNearest(ctx, args, kDistanceNearbySlotId, kDistanceFarAwaySlotId, sightings)) return TRUE_VALUE;
    }
  } catch (error) {
    logger.error("Error executing see sensor:", error);
  }
  clearRuleTarget(ctx);
  return FALSE_VALUE;
}

export default {
  ...EcosimHostActions.See,
  callDef,
  fn: {
    exec: execSee,
  },
  isAsync: false,
  outputType: CoreTypeIds.Boolean,
  headOnly: true,
  metadata: { label: "see" },
  capabilities: SeeSensorCapabilityBitSet,
} satisfies CreateHostSensorOptions;

/** Modifier tiles the `see` sensor accepts. */
export const modifiers: ModifierTileInput[] = [
  {
    id: TileIds.Modifier.ActorKindCarnivore,
    label: "carnivore",
  },
  {
    id: TileIds.Modifier.ActorKindHerbivore,
    label: "herbivore",
  },
  {
    id: TileIds.Modifier.ActorKindPlant,
    label: "plant",
  },
  {
    id: TileIds.Modifier.BarrierKindObstacle,
    label: "obstacle",
  },
  {
    id: TileIds.Modifier.BarrierKindWall,
    label: "wall",
  },
  { id: TileIds.Modifier.DistanceNearby, label: "nearby" },
  { id: TileIds.Modifier.DistanceFarAway, label: "far away" },
  { id: TileIds.Modifier.SightSideFront, label: "in front" },
  { id: TileIds.Modifier.SightSideLeft, label: "left" },
  { id: TileIds.Modifier.SightSideRight, label: "right" },
];

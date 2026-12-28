import {
  bag,
  CoreTypeIds,
  type CreateHostSensorOptions,
  choice,
  type ExecutionContext,
  extractNumberValue,
  FALSE_VALUE,
  getSlotId,
  logger,
  type ModifierTileInput,
  mkCallDef,
  mod,
  optional,
  type ReadonlyList,
  repeated,
  TRUE_VALUE,
  type Value,
} from "@wendoo/core/app";
import { EcosimHostActions } from "@/brain/abi-ids";
import { clearRuleTarget, hasArg, setRuleTarget } from "@/brain/actions/utils";
import type { Actor, Archetype } from "@/brain/actor";
import type { BarrierKind, Referent } from "@/brain/barrier";
import { getSelf } from "@/brain/execution-context-types";
import { ICON_BASE } from "@/brain/icon-base";
import { type SightSide, sightSideOf } from "@/brain/sight-side";
import { SeeSensorCapabilityBitSet, TileIds } from "@/brain/tileids";

const Carnivore = mod(TileIds.Modifier.ActorKindCarnivore);
const Herbivore = mod(TileIds.Modifier.ActorKindHerbivore);
const Plant = mod(TileIds.Modifier.ActorKindPlant);
const Obstacle = mod(TileIds.Modifier.BarrierKindObstacle);
const Wall = mod(TileIds.Modifier.BarrierKindWall);
const Nearby = mod(TileIds.Modifier.DistanceNearby);
const FarAway = mod(TileIds.Modifier.DistanceFarAway);
const Front = mod(TileIds.Modifier.SightSideFront);
const Left = mod(TileIds.Modifier.SightSideLeft);
const Right = mod(TileIds.Modifier.SightSideRight);

const callDef = mkCallDef(
  bag(
    optional(choice(Carnivore, Herbivore, Plant, Obstacle, Wall)),
    optional(choice(repeated(Nearby, { max: 3 }), repeated(FarAway, { max: 3 }))),
    optional(choice(Front, Left, Right))
  )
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

const kNearbyDistanceThresholdSq = 100 * 100; // 100 pixels
const kFarAwayDistanceThresholdSq = 300 * 300; // 300 pixels

/** Something in sight, and the squared distance to it in pixels. */
interface Sighting<T extends Referent> {
  readonly target: T;
  readonly distanceSq: number;
}

/**
 * The living actors in `self`'s sight queue that pass the call's kind filter
 * and stand on the side it looks on, whole sight when `side` is undefined.
 * The queue persists between vision refreshes, so it can hold actors the
 * engine has killed since; those are left out.
 */
function sightedActors(self: Actor, args: ReadonlyList<Value>, side: SightSide | undefined): Sighting<Actor>[] {
  let archetype: Archetype | undefined;

  if (hasArg(args, kActorKindCarnivoreSlotId)) {
    archetype = "carnivore";
  } else if (hasArg(args, kActorKindHerbivoreSlotId)) {
    archetype = "herbivore";
  } else if (hasArg(args, kActorKindPlantSlotId)) {
    archetype = "plant";
  }

  const sightings: Sighting<Actor>[] = [];
  for (const { actor, distanceSq } of self.sightQueue) {
    if (actor.isDying) continue;
    if (archetype !== undefined && actor.archetype !== archetype) continue;
    if (side !== undefined && sightSideOf(self, actor.sprite.x, actor.sprite.y) !== side) continue;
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

/**
 * Keep the sightings that pass the call's distance filter and store the
 * nearest as the rule's target. Returns whether any passed; when none did, the
 * rule's target is left as it was.
 */
function targetNearest<T extends Referent>(
  ctx: ExecutionContext,
  args: ReadonlyList<Value>,
  sightings: readonly Sighting<T>[]
): boolean {
  let nearbyThresholdSq = kNearbyDistanceThresholdSq;
  let farAwayThresholdSq = kFarAwayDistanceThresholdSq;
  const nearbyCount = extractNumberValue(args.at(kDistanceNearbySlotId)) ?? 0;
  const farAwayCount = extractNumberValue(args.at(kDistanceFarAwaySlotId)) ?? 0;
  if (nearbyCount > 0) {
    // decrease nearby threshold for each additional nearby modifier (e.g., "see herbivore nearby nearby" is more restrictive than "see herbivore nearby")
    nearbyThresholdSq = kNearbyDistanceThresholdSq / nearbyCount;
  }
  if (farAwayCount > 0) {
    // increase far away threshold for each additional far away modifier (e.g., "see herbivore far away far away" is more restrictive than "see herbivore far away")
    farAwayThresholdSq = kFarAwayDistanceThresholdSq * farAwayCount;
  }

  const needsNearby = nearbyCount > 0;
  const needsFarAway = !needsNearby && farAwayCount > 0;

  let nearest: Sighting<T> | undefined;
  const passed: T[] = [];
  for (const sighting of sightings) {
    if (needsNearby && sighting.distanceSq > nearbyThresholdSq) continue;
    if (needsFarAway && sighting.distanceSq < farAwayThresholdSq) continue;
    passed.push(sighting.target);
    if (!nearest || sighting.distanceSq < nearest.distanceSq) nearest = sighting;
  }
  if (!nearest) return false;

  setRuleTarget(ctx, nearest.target, passed);
  return true;
}

function execSee(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  try {
    const self = getSelf(ctx);
    if (!self) {
      console.warn("See sensor invoked without an actor in context");
    }
    if (self) {
      const barrierKind = barrierKindOf(args);
      const side = sightSideArg(args);
      const found =
        barrierKind === undefined
          ? targetNearest(ctx, args, sightedActors(self, args, side))
          : targetNearest(ctx, args, self.engine.queryVisibleBarriers(self, barrierKind, side));
      if (found) return TRUE_VALUE;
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
  metadata: { label: "see", iconUrl: `${ICON_BASE}/see.svg` },
  capabilities: SeeSensorCapabilityBitSet,
} satisfies CreateHostSensorOptions;

export const modifiers: ModifierTileInput[] = [
  {
    id: TileIds.Modifier.ActorKindCarnivore,
    label: "carnivore",
    iconUrl: `${ICON_BASE}/carnivore.svg`,
  },
  {
    id: TileIds.Modifier.ActorKindHerbivore,
    label: "herbivore",
    iconUrl: `${ICON_BASE}/herbivore.svg`,
  },
  {
    id: TileIds.Modifier.ActorKindPlant,
    label: "plant",
    iconUrl: `${ICON_BASE}/plant.svg`,
  },
  {
    id: TileIds.Modifier.BarrierKindObstacle,
    label: "obstacle",
    iconUrl: `${ICON_BASE}/obstacle.svg`,
  },
  {
    id: TileIds.Modifier.BarrierKindWall,
    label: "wall",
    iconUrl: `${ICON_BASE}/wall.svg`,
  },
  { id: TileIds.Modifier.DistanceNearby, label: "nearby", iconUrl: `${ICON_BASE}/nearby.svg` },
  { id: TileIds.Modifier.DistanceFarAway, label: "far away", iconUrl: `${ICON_BASE}/faraway.svg` },
  { id: TileIds.Modifier.SightSideFront, label: "in front", iconUrl: `${ICON_BASE}/side_front.svg` },
  { id: TileIds.Modifier.SightSideLeft, label: "left", iconUrl: `${ICON_BASE}/side_left.svg` },
  { id: TileIds.Modifier.SightSideRight, label: "right", iconUrl: `${ICON_BASE}/side_right.svg` },
];

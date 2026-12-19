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
import { getSelf } from "@/brain/execution-context-types";
import { ICON_BASE } from "@/brain/icon-base";
import { SeeSensorCapabilityBitSet, TileIds } from "@/brain/tileids";
import type { SightResult } from "@/brain/vision";

const Carnivore = mod(TileIds.Modifier.ActorKindCarnivore);
const Herbivore = mod(TileIds.Modifier.ActorKindHerbivore);
const Plant = mod(TileIds.Modifier.ActorKindPlant);
const Nearby = mod(TileIds.Modifier.DistanceNearby);
const FarAway = mod(TileIds.Modifier.DistanceFarAway);

const callDef = mkCallDef(
  bag(
    optional(choice(Carnivore, Herbivore, Plant)),
    optional(choice(repeated(Nearby, { max: 3 }), repeated(FarAway, { max: 3 })))
  )
);

const kActorKindCarnivoreSlotId = getSlotId(callDef, Carnivore);
const kActorKindHerbivoreSlotId = getSlotId(callDef, Herbivore);
const kActorKindPlantSlotId = getSlotId(callDef, Plant);
const kDistanceNearbySlotId = getSlotId(callDef, Nearby);
const kDistanceFarAwaySlotId = getSlotId(callDef, FarAway);

const kNearbyDistanceThresholdSq = 100 * 100; // 100 pixels
const kFarAwayDistanceThresholdSq = 300 * 300; // 300 pixels

/**
 * The sighting `see` senses in `self`'s sight queue under the call's filters,
 * and every sighting that passed them; undefined when none passed.
 */
function findSighting(
  self: Actor,
  args: ReadonlyList<Value>
): { nearest: SightResult; passed: SightResult[] } | undefined {
  if (self.sightQueue.length === 0) {
    return undefined;
  }

  const bHasCarnivoreFilter = hasArg(args, kActorKindCarnivoreSlotId);
  const bHasHerbivoreFilter = hasArg(args, kActorKindHerbivoreSlotId);
  const bHasPlantFilter = hasArg(args, kActorKindPlantSlotId);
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

  let archetype: Archetype | undefined;

  if (bHasCarnivoreFilter) {
    archetype = "carnivore";
  } else if (bHasHerbivoreFilter) {
    archetype = "herbivore";
  } else if (bHasPlantFilter) {
    archetype = "plant";
  }

  // Build the filtered list in a single pass, avoiding redundant getActorById
  // lookups and distance recomputations.  Uses distanceSq already present on
  // each SightResult (populated by queryVisibleActors).  The sight queue
  // persists between vision refreshes, so it can hold actors the engine has
  // killed since; those are skipped.
  const filteredSightQueue: SightResult[] = [];

  const needsArchetypeFilter = archetype !== undefined;
  const needsNearby = nearbyCount > 0;
  const needsFarAway = !needsNearby && farAwayCount > 0;

  for (let i = 0; i < self.sightQueue.length; i++) {
    const sr = self.sightQueue[i];
    if (sr.actor.isDying) continue;
    if (needsArchetypeFilter && sr.actor.archetype !== archetype) continue;
    if (needsNearby && sr.distanceSq > nearbyThresholdSq) continue;
    if (needsFarAway && sr.distanceSq < farAwayThresholdSq) continue;
    filteredSightQueue.push(sr);
  }

  if (filteredSightQueue.length === 0) {
    return undefined;
  }

  // Find the nearest actor in the (unsorted) filtered list -- O(n) scan
  let nearestIdx = 0;
  let nearestDistSq = filteredSightQueue[0].distanceSq;
  for (let i = 1; i < filteredSightQueue.length; i++) {
    if (filteredSightQueue[i].distanceSq < nearestDistSq) {
      nearestDistSq = filteredSightQueue[i].distanceSq;
      nearestIdx = i;
    }
  }
  return { nearest: filteredSightQueue[nearestIdx], passed: filteredSightQueue };
}

function execSee(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  try {
    const self = getSelf(ctx);
    if (!self) {
      console.warn("See sensor invoked without an actor in context");
    }
    const sighting = self ? findSighting(self, args) : undefined;
    if (sighting) {
      setRuleTarget(
        ctx,
        sighting.nearest.actor,
        sighting.passed.map((sr) => sr.actor)
      );
      return TRUE_VALUE;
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
  { id: TileIds.Modifier.DistanceNearby, label: "nearby", iconUrl: `${ICON_BASE}/nearby.svg` },
  { id: TileIds.Modifier.DistanceFarAway, label: "far away", iconUrl: `${ICON_BASE}/faraway.svg` },
];

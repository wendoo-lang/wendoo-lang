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
  type ParameterTileInput,
  param,
  type ReadonlyList,
  TRUE_VALUE,
  type Value,
} from "@wendoo/core/app";
import { EcosimHostActions } from "@/brain/abi-ids";
import { distanceSpec, FarAway, type Finding, Nearby, targetNearest } from "@/brain/actions/distance";
import { clearRuleTarget, hasArg } from "@/brain/actions/utils";
import type { Actor, Archetype } from "@/brain/actor";
import { getSelf } from "@/brain/execution-context-types";
import { ICON_BASE } from "@/brain/icon-base";
import { TargetActorCapabilityBitSet, TileIds } from "@/brain/tileids";
import { EcosimTypeIds, extractSoundName } from "@/brain/type-system";

const AnonSound = param(TileIds.Parameter.AnonymousSound, { anonymous: true, name: "sound" });
const Carnivore = mod(TileIds.Modifier.ActorKindCarnivore);
const Herbivore = mod(TileIds.Modifier.ActorKindHerbivore);
const Plant = mod(TileIds.Modifier.ActorKindPlant);

const callDef = mkCallDef(bag(optional(AnonSound), optional(choice(Carnivore, Herbivore, Plant)), distanceSpec));

const kSoundSlotId = getSlotId(callDef, AnonSound);
const kActorKindCarnivoreSlotId = getSlotId(callDef, Carnivore);
const kActorKindHerbivoreSlotId = getSlotId(callDef, Herbivore);
const kActorKindPlantSlotId = getSlotId(callDef, Plant);
const kDistanceNearbySlotId = getSlotId(callDef, Nearby);
const kDistanceFarAwaySlotId = getSlotId(callDef, FarAway);

/** Farthest a sound carries, in pixels between the centers of two creatures. */
const HEARING_RANGE_PX = 600;

/** The other creatures `self` hears making a sound that passes the call's filters on the sound and on the kind. */
function heardActors(self: Actor, args: ReadonlyList<Value>): Finding<Actor>[] {
  let archetype: Archetype | undefined;

  if (hasArg(args, kActorKindCarnivoreSlotId)) {
    archetype = "carnivore";
  } else if (hasArg(args, kActorKindHerbivoreSlotId)) {
    archetype = "herbivore";
  } else if (hasArg(args, kActorKindPlantSlotId)) {
    archetype = "plant";
  }

  const anySound = !hasArg(args, kSoundSlotId);
  const soundName = extractSoundName(args.at(kSoundSlotId));

  const heard: Finding<Actor>[] = [];
  for (const { actor, sound } of self.engine.audibleVoices()) {
    if (actor === self) continue;
    if (!anySound && sound.name !== soundName) continue;
    if (archetype !== undefined && actor.archetype !== archetype) continue;
    const dx = actor.sprite.x - self.sprite.x;
    const dy = actor.sprite.y - self.sprite.y;
    const distanceSq = dx * dx + dy * dy;
    if (distanceSq > HEARING_RANGE_PX * HEARING_RANGE_PX) continue;
    heard.push({ target: actor, distanceSq });
  }
  return heard;
}

function execHear(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  try {
    const self = getSelf(ctx);
    if (!self) {
      logger.warn("Hear sensor called without Actor in execution context");
    } else if (targetNearest(ctx, args, kDistanceNearbySlotId, kDistanceFarAwaySlotId, heardActors(self, args))) {
      return TRUE_VALUE;
    }
  } catch (error) {
    logger.error("Error executing hear sensor:", error);
  }
  clearRuleTarget(ctx);
  return FALSE_VALUE;
}

export default {
  ...EcosimHostActions.Hear,
  callDef,
  fn: { exec: execHear },
  isAsync: false,
  outputType: CoreTypeIds.Boolean,
  headOnly: true,
  metadata: { label: "hear", iconUrl: `${ICON_BASE}/hear.svg` },
  capabilities: TargetActorCapabilityBitSet,
} satisfies CreateHostSensorOptions;

export const modifiers: ModifierTileInput[] = [
  { id: TileIds.Modifier.ActorKindCarnivore, label: "carnivore", iconUrl: `${ICON_BASE}/carnivore.svg` },
  { id: TileIds.Modifier.ActorKindHerbivore, label: "herbivore", iconUrl: `${ICON_BASE}/herbivore.svg` },
  { id: TileIds.Modifier.ActorKindPlant, label: "plant", iconUrl: `${ICON_BASE}/plant.svg` },
  { id: TileIds.Modifier.DistanceNearby, label: "nearby", iconUrl: `${ICON_BASE}/nearby.svg` },
  { id: TileIds.Modifier.DistanceFarAway, label: "far away", iconUrl: `${ICON_BASE}/faraway.svg` },
];

export const parameters: ParameterTileInput[] = [
  { id: TileIds.Parameter.AnonymousSound, dataType: EcosimTypeIds.Sound, hidden: true },
];

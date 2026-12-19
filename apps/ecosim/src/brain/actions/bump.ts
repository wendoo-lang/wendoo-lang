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
import { EcosimHostActions } from "@/brain/abi-ids";
import { clearRuleTarget, hasArg, setRuleTarget } from "@/brain/actions/utils";
import type { Actor, Archetype } from "@/brain/actor";
import { getSelf } from "@/brain/execution-context-types";
import { ICON_BASE } from "@/brain/icon-base";
import { TargetActorCapabilityBitSet, TileIds } from "@/brain/tileids";

const Carnivore = mod(TileIds.Modifier.ActorKindCarnivore);
const Herbivore = mod(TileIds.Modifier.ActorKindHerbivore);
const Plant = mod(TileIds.Modifier.ActorKindPlant);

const callDef = mkCallDef(bag(optional(choice(Carnivore, Herbivore, Plant))));

const kActorKindCarnivoreSlotId = getSlotId(callDef, Carnivore);
const kActorKindHerbivoreSlotId = getSlotId(callDef, Herbivore);
const kActorKindPlantSlotId = getSlotId(callDef, Plant);

/**
 * The actor `bump` senses among those `self` touched this frame: the first
 * the engine still holds that passes the call's kind filter; undefined when
 * none does.
 */
function findBumpedActor(self: Actor, args: ReadonlyList<Value>): Actor | undefined {
  let archetypeFilter: Archetype | undefined;

  if (hasArg(args, kActorKindCarnivoreSlotId)) {
    archetypeFilter = "carnivore";
  } else if (hasArg(args, kActorKindHerbivoreSlotId)) {
    archetypeFilter = "herbivore";
  } else if (hasArg(args, kActorKindPlantSlotId)) {
    archetypeFilter = "plant";
  }

  for (const otherActorId of self.bumpQueue) {
    const otherActor = self.engine.getActorById(otherActorId);
    if (!otherActor) continue;
    if (archetypeFilter !== undefined && otherActor.archetype !== archetypeFilter) continue;
    return otherActor;
  }
  return undefined;
}

function execBump(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  try {
    const self = getSelf(ctx);
    const bumped = self ? findBumpedActor(self, args) : undefined;
    if (bumped) {
      setRuleTarget(ctx, bumped, [bumped]);
      return TRUE_VALUE;
    }
  } catch (error) {
    logger.error("Error executing bump sensor:", error);
  }
  clearRuleTarget(ctx);
  return FALSE_VALUE;
}

export default {
  ...EcosimHostActions.Bump,
  callDef,
  fn: {
    exec: execBump,
  },
  isAsync: false,
  outputType: CoreTypeIds.Boolean,
  headOnly: true,
  metadata: { label: "bump", iconUrl: `${ICON_BASE}/bump.svg` },
  capabilities: TargetActorCapabilityBitSet,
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
];

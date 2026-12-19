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
import { getSelf } from "../execution-context-types";
import { TargetActorCapabilityBitSet, TileIds } from "../tileids";
import { clearRuleTarget, hasArg, setRuleTarget } from "./utils";

const Carnivore = mod(TileIds.Modifier.ActorKindCarnivore);
const Herbivore = mod(TileIds.Modifier.ActorKindHerbivore);
const Plant = mod(TileIds.Modifier.ActorKindPlant);

const callDef = mkCallDef(bag(optional(choice(Carnivore, Herbivore, Plant))));

const kActorKindCarnivoreSlotId = getSlotId(callDef, Carnivore);
const kActorKindHerbivoreSlotId = getSlotId(callDef, Herbivore);
const kActorKindPlantSlotId = getSlotId(callDef, Plant);

/**
 * The actor `bump` senses among those `selfActor` touched this frame: the first
 * the engine still holds that passes the call's kind filter; undefined when
 * none does.
 */
function findBumpedActor(selfActor: Actor, args: ReadonlyList<Value>): Actor | undefined {
  let archetypeFilter: Archetype | undefined;

  if (hasArg(args, kActorKindCarnivoreSlotId)) {
    archetypeFilter = "carnivore";
  } else if (hasArg(args, kActorKindHerbivoreSlotId)) {
    archetypeFilter = "herbivore";
  } else if (hasArg(args, kActorKindPlantSlotId)) {
    archetypeFilter = "plant";
  }

  for (const otherActorId of selfActor.bumpQueue) {
    const otherActor = selfActor.engine.getActorById(otherActorId);
    if (!otherActor) continue;
    if (archetypeFilter !== undefined && otherActor.archetype !== archetypeFilter) continue;
    return otherActor;
  }
  return undefined;
}

function execBump(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  try {
    const selfActor = getSelf(ctx);
    const bumped = selfActor ? findBumpedActor(selfActor, args) : undefined;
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
  metadata: { label: "bump" },
  capabilities: TargetActorCapabilityBitSet,
} satisfies CreateHostSensorOptions;

/** Modifier tiles the `bump` sensor accepts. */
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
];

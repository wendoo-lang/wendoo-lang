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
import { actorBodyRadius } from "../archetypes";
import type { Barrier, BarrierKind, Referent } from "../barrier";
import { getSelf } from "../execution-context-types";
import { TargetActorCapabilityBitSet, TileIds } from "../tileids";
import { clearRuleTarget, hasArg, setRuleTarget } from "./utils";

const Carnivore = mod(TileIds.Modifier.ActorKindCarnivore);
const Herbivore = mod(TileIds.Modifier.ActorKindHerbivore);
const Plant = mod(TileIds.Modifier.ActorKindPlant);
const Obstacle = mod(TileIds.Modifier.BarrierKindObstacle);
const Wall = mod(TileIds.Modifier.BarrierKindWall);

const callDef = mkCallDef(bag(optional(choice(Carnivore, Herbivore, Plant, Obstacle, Wall))));

const kActorKindCarnivoreSlotId = getSlotId(callDef, Carnivore);
const kActorKindHerbivoreSlotId = getSlotId(callDef, Herbivore);
const kActorKindPlantSlotId = getSlotId(callDef, Plant);
const kBarrierKindObstacleSlotId = getSlotId(callDef, Obstacle);
const kBarrierKindWallSlotId = getSlotId(callDef, Wall);

/**
 * The actor `bump` senses among those `selfActor` touched since its last think: the first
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

/** Widest gap in pixels between a creature's body and a barrier at which the two touch. */
const TOUCH_GAP_PX = 1;

/** The barrier of `kind` that `selfActor`'s body touches, the nearest when it touches several; undefined when none. */
function findBumpedBarrier(selfActor: Actor, kind: BarrierKind): Barrier | undefined {
  const reach = actorBodyRadius(selfActor.archetype) + TOUCH_GAP_PX;
  let nearest: Barrier | undefined;
  let nearestDistSq = reach * reach;
  for (const barrier of selfActor.engine.barriers) {
    if (barrier.kind !== kind) continue;
    const point = barrier.nearestPoint(selfActor.sprite.x, selfActor.sprite.y);
    const dx = point.X - selfActor.sprite.x;
    const dy = point.Y - selfActor.sprite.y;
    const distSq = dx * dx + dy * dy;
    if (distSq > nearestDistSq) continue;
    nearestDistSq = distSq;
    nearest = barrier;
  }
  return nearest;
}

/** What `bump` senses under the call's kind filter: a barrier for `obstacle` and `wall`, else an actor. */
function findBumped(selfActor: Actor, args: ReadonlyList<Value>): Referent | undefined {
  if (hasArg(args, kBarrierKindObstacleSlotId)) return findBumpedBarrier(selfActor, "obstacle");
  if (hasArg(args, kBarrierKindWallSlotId)) return findBumpedBarrier(selfActor, "wall");
  return findBumpedActor(selfActor, args);
}

function execBump(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  try {
    const selfActor = getSelf(ctx);
    const bumped = selfActor ? findBumped(selfActor, args) : undefined;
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
  {
    id: TileIds.Modifier.BarrierKindObstacle,
    label: "obstacle",
  },
  {
    id: TileIds.Modifier.BarrierKindWall,
    label: "wall",
  },
];

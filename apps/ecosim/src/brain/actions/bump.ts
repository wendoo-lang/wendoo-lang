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
import { actorBodyRadius } from "@/brain/archetypes";
import type { Barrier, BarrierKind, Referent } from "@/brain/barrier";
import { getSelf } from "@/brain/execution-context-types";
import { ICON_BASE } from "@/brain/icon-base";
import { TargetActorCapabilityBitSet, TileIds } from "@/brain/tileids";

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
 * The actor `bump` senses among those `self` touched since its last think: the first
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

/** Widest gap in pixels between a creature's body and a barrier at which the two touch. */
const TOUCH_GAP_PX = 1;

/** The barrier of `kind` that `self`'s body touches, the nearest when it touches several; undefined when none. */
function findBumpedBarrier(self: Actor, kind: BarrierKind): Barrier | undefined {
  const reach = actorBodyRadius(self.archetype) + TOUCH_GAP_PX;
  let nearest: Barrier | undefined;
  let nearestDistSq = reach * reach;
  for (const barrier of self.engine.barriers) {
    if (barrier.kind !== kind) continue;
    const point = barrier.nearestPoint(self.sprite.x, self.sprite.y);
    const dx = point.X - self.sprite.x;
    const dy = point.Y - self.sprite.y;
    const distSq = dx * dx + dy * dy;
    if (distSq > nearestDistSq) continue;
    nearestDistSq = distSq;
    nearest = barrier;
  }
  return nearest;
}

/** What `bump` senses under the call's kind filter: a barrier for `obstacle` and `wall`, else an actor. */
function findBumped(self: Actor, args: ReadonlyList<Value>): Referent | undefined {
  if (hasArg(args, kBarrierKindObstacleSlotId)) return findBumpedBarrier(self, "obstacle");
  if (hasArg(args, kBarrierKindWallSlotId)) return findBumpedBarrier(self, "wall");
  return findBumpedActor(self, args);
}

function execBump(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  try {
    const self = getSelf(ctx);
    const bumped = self ? findBumped(self, args) : undefined;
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
];

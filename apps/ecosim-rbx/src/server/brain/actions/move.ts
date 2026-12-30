import {
  type BrainActionCallChoiceSpec,
  bag,
  CoreTypeIds,
  type CreateHostActuatorOptions,
  choice,
  conditional,
  type ExecutionContext,
  extractListValue,
  extractNumberValue,
  getCallSiteState,
  getRuleVariable,
  getSlotId,
  isListValue,
  List,
  type ListValue,
  logger,
  type ModifierTileInput,
  mkCallDef,
  mkNumberValue,
  mod,
  type NumberValue,
  optional,
  type ParameterTileInput,
  param,
  type ReadonlyList,
  repeated,
  type StructValue,
  setCallSiteState,
  type Value,
  Vector2,
  VOID_VALUE,
} from "@wendoo/core/app";
import { EcosimHostActions } from "../abi-ids";
import type { Actor } from "../actor";
import { aimPoint } from "../barrier";
import { getReferent, getSelf } from "../execution-context-types";
import { type Steering, steerAvoid, steerAwayFrom, steerForward, steerToward, steerWander } from "../movement";
import { TileIds } from "../tileids";
import { EcosimTypeIds, extractVector2, mkVector2Value } from "../type-system";
import { DEFAULT_STEERING_PRIORITY, hasArg, resolveTargetPosition } from "./utils";

// ---------------------------------------------------------------------------
// Call definition & slot IDs
// ---------------------------------------------------------------------------

const Forward = mod(TileIds.Modifier.MovementForward);
const Toward = mod(TileIds.Modifier.MovementToward);
const AwayFrom = mod(TileIds.Modifier.MovementAwayFrom);
const Avoid = mod(TileIds.Modifier.MovementAvoid);
const Wander = mod(TileIds.Modifier.MovementWander);
const Quickly = mod(TileIds.Modifier.Quickly);
const Slowly = mod(TileIds.Modifier.Slowly);
const Priority = param(TileIds.Parameter.Priority, {
  default: mkNumberValue(DEFAULT_STEERING_PRIORITY),
});
const AnonActorRef = param(TileIds.Parameter.AnonymousActorRef, {
  anonymous: true,
  name: "target",
  derived: true,
});

// Named choice so the conditional can check if a targeted modifier was selected
const TargetedModifier: BrainActionCallChoiceSpec = {
  type: "choice",
  name: "targeted",
  options: [Toward, AwayFrom, Avoid],
};

const callDef = mkCallDef(
  bag(
    optional(
      choice(
        // Mutually exclusive directional modifiers
        Forward,
        TargetedModifier,
        // Wander is exclusive with directional modifiers (default if none provided)
        Wander
      )
    ),
    // Optional anonymous actorRef, available only when a targeted modifier is selected
    optional(conditional("targeted", optional(AnonActorRef))),
    // Mutually exclusive speed modifiers, each repeatable up to 3 times
    optional(choice(repeated(Quickly, { max: 3 }), repeated(Slowly, { max: 3 }))),
    optional(Priority)
  )
);

const kTowardSlotId = getSlotId(callDef, Toward);
const kAwayFromSlotId = getSlotId(callDef, AwayFrom);
const kAvoidSlotId = getSlotId(callDef, Avoid);
const kWanderSlotId = getSlotId(callDef, Wander);
const kQuicklySlotId = getSlotId(callDef, Quickly);
const kSlowlySlotId = getSlotId(callDef, Slowly);
const kPrioritySlotId = getSlotId(callDef, Priority);
const kAnonActorRefSlotId = getSlotId(callDef, AnonActorRef);

// ---------------------------------------------------------------------------
// Wander state (persisted across thinks via call-site state)
// ---------------------------------------------------------------------------

type MoveState = {
  wanderTargetPos: StructValue;
  wanderTargetExpiresAt: number;
};

// ---------------------------------------------------------------------------
// Speed & weight helpers
// ---------------------------------------------------------------------------

const kQuicklyMultiplier = 0.5; // each Quickly increases speed by 50%
const kSlowlyMultiplier = 1; // each Slowly decreases speed by 100% of base (50% of previous)

/** Compute speed multiplier from quickly/slowly repeat counts. */
function getSpeedMultiplier(args: ReadonlyList<Value>): number {
  const quicklyCount = extractNumberValue(args.at(kQuicklySlotId)) ?? 0;
  const slowlyCount = extractNumberValue(args.at(kSlowlySlotId)) ?? 0;
  if (quicklyCount > 0) return 1 + quicklyCount * kQuicklyMultiplier; // 1.5x, 2x, 2.5x
  if (slowlyCount > 0) return 1 / (1 + slowlyCount * kSlowlyMultiplier); // ~0.5x, 0.33x, 0.25x
  return 1;
}

/** Extract priority weight (default 0.5). */
function getWeight(args: ReadonlyList<Value>): number {
  return extractNumberValue(args.at(kPrioritySlotId)) ?? DEFAULT_STEERING_PRIORITY;
}

/**
 * The positions of everything the rule's sensor found: its `targetPositions`
 * list variable when it holds one, else the points to aim at of the barriers
 * its `targetActors` list variable names. Undefined when neither holds a list.
 */
function foundPositions(ctx: ExecutionContext, selfActor: Actor): List<Vector2> | undefined {
  const positions = getRuleVariable<ListValue>(ctx, "targetPositions");
  if (isListValue(positions)) {
    return (extractListValue(positions) as List<StructValue>).map((posVal) => extractVector2(posVal)!);
  }
  const found = getRuleVariable<ListValue>(ctx, "targetActors");
  if (!isListValue(found)) return undefined;
  const points = List.empty<Vector2>();
  (extractListValue(found) as List<NumberValue>).forEach((id) => {
    const referent = getReferent(ctx, id.v);
    if (referent) points.push(aimPoint(selfActor, referent));
  });
  return points;
}

/**
 * Resolve target position for "away from" mode.
 *
 * When no explicit actor-ref argument is provided, prefers everything the
 * rule's sensor found (computing center of mass of up to 2 positions) over a
 * single target position.
 */
function resolveAwayFromTarget(
  ctx: ExecutionContext,
  args: ReadonlyList<Value>,
  selfActor: Actor
): Vector2 | undefined {
  // If an explicit actor-ref was provided, use it directly
  if (hasArg(args, kAnonActorRefSlotId)) {
    return resolveTargetPosition(ctx, args, kAnonActorRefSlotId);
  }

  // Try everything the sensor found -> center of mass of the 2 nearest
  const allPositions = foundPositions(ctx, selfActor);
  if (allPositions) {
    const sx = selfActor.sprite.x;
    const sy = selfActor.sprite.y;

    // Pick the 2 nearest positions (list may be unsorted)
    let best1Idx = -1;
    let best1Dist = math.huge;
    let best2Idx = -1;
    let best2Dist = math.huge;
    for (let i = 0; i < allPositions.size(); i++) {
      const pos = allPositions.get(i);
      const dx = pos.X - sx;
      const dy = pos.Y - sy;
      const distSq = dx * dx + dy * dy;
      if (distSq < best1Dist) {
        best2Idx = best1Idx;
        best2Dist = best1Dist;
        best1Idx = i;
        best1Dist = distSq;
      } else if (distSq < best2Dist) {
        best2Idx = i;
        best2Dist = distSq;
      }
    }

    let sum = new Vector2(0, 0);
    let count = 0;
    if (best1Idx >= 0) {
      sum = sum.add(allPositions.get(best1Idx));
      count++;
    }
    if (best2Idx >= 0) {
      sum = sum.add(allPositions.get(best2Idx));
      count++;
    }
    if (count > 0) return sum.mul(1 / count);
  }

  // Fall back to standard resolution (rule variables)
  return resolveTargetPosition(ctx, args);
}

// ---------------------------------------------------------------------------
// Steering computation
// ---------------------------------------------------------------------------

function computeWanderSteering(
  ctx: ExecutionContext,
  selfActor: Actor,
  weight: number,
  speedMultiplier: number
): Steering {
  const now = selfActor.engine.simTime;
  let state = getCallSiteState<MoveState>(ctx);
  if (!state || state.wanderTargetExpiresAt < now) {
    state = {
      wanderTargetPos: mkVector2Value(selfActor.randomPosition()),
      wanderTargetExpiresAt: now + ctx.services.app.rng.next() * 5000 + 2000, // 2-7 seconds
    } satisfies MoveState;
    setCallSiteState(ctx, state);
  }
  const targetPos = extractVector2(state.wanderTargetPos)!;
  return steerWander(selfActor, targetPos, selfActor.engine.barriers, weight, speedMultiplier);
}

function computeSteering(ctx: ExecutionContext, args: ReadonlyList<Value>, selfActor: Actor): Steering | undefined {
  const speedMultiplier = getSpeedMultiplier(args);
  const weight = getWeight(args);

  if (hasArg(args, kWanderSlotId)) {
    return computeWanderSteering(ctx, selfActor, weight, speedMultiplier);
  }

  if (hasArg(args, kTowardSlotId)) {
    const targetPos = resolveTargetPosition(ctx, args, kAnonActorRefSlotId);
    return targetPos ? steerToward(selfActor, targetPos, weight, speedMultiplier) : undefined;
  }

  if (hasArg(args, kAwayFromSlotId)) {
    const targetPos = resolveAwayFromTarget(ctx, args, selfActor);
    return targetPos ? steerAwayFrom(selfActor, targetPos, weight, speedMultiplier) : undefined;
  }

  if (hasArg(args, kAvoidSlotId)) {
    const targetPos = resolveTargetPosition(ctx, args, kAnonActorRefSlotId);
    return targetPos ? steerAvoid(selfActor, targetPos, weight, speedMultiplier) : undefined;
  }

  // Default: move forward (includes explicit Forward modifier or no directional modifier)
  return steerForward(selfActor, weight, speedMultiplier);
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

function execMove(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  try {
    const selfActor = getSelf(ctx);
    if (!selfActor) {
      return VOID_VALUE;
    }

    const animalComp = selfActor.animalComp;
    if (!animalComp) return VOID_VALUE; // only animals move

    const steering = computeSteering(ctx, args, selfActor);
    if (steering) {
      animalComp.steeringQueue.push(steering);
    }
  } catch (error) {
    logger.error("Error executing move actuator:", error);
  }

  return VOID_VALUE;
}

export default {
  ...EcosimHostActions.Move,
  callDef,
  fn: { exec: execMove },
  isAsync: false,
  metadata: { label: "move" },
} satisfies CreateHostActuatorOptions;

/** Modifier tiles the `move` actuator accepts. */
export const modifiers: ModifierTileInput[] = [
  { id: TileIds.Modifier.MovementForward, label: "forward" },
  { id: TileIds.Modifier.MovementToward, label: "toward" },
  { id: TileIds.Modifier.MovementAwayFrom, label: "away from" },
  {
    id: TileIds.Modifier.MovementAvoid,
    label: "avoid",
  },
  {
    id: TileIds.Modifier.MovementWander,
    label: "wander",
  },
  { id: TileIds.Modifier.Quickly, label: "quickly" },
  { id: TileIds.Modifier.Slowly, label: "slowly" },
];

/** Parameter tiles the `move` actuator accepts. */
export const parameters: ParameterTileInput[] = [
  { id: TileIds.Parameter.AnonymousActorRef, dataType: EcosimTypeIds.ActorRef, hidden: true },
  {
    id: TileIds.Parameter.Priority,
    dataType: CoreTypeIds.Number,
    label: "priority",
  },
];

import {
  type BrainActionCallChoiceSpec,
  bag,
  CoreTypeIds,
  type CreateHostActuatorOptions,
  choice,
  conditional,
  type ExecutionContext,
  extractNumberValue,
  getCallSiteState,
  getSlotId,
  logger,
  type ModifierTileInput,
  mkCallDef,
  mkNumberValue,
  mod,
  optional,
  type ParameterTileInput,
  param,
  type ReadonlyList,
  repeated,
  setCallSiteState,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/app";
import { EcosimHostActions } from "@/brain/abi-ids";
import { DEFAULT_STEERING_PRIORITY, hasArg, resolveTargetPosition } from "@/brain/actions/utils";
import type { Actor } from "@/brain/actor";
import { getSelf } from "@/brain/execution-context-types";
import { ICON_BASE } from "@/brain/icon-base";
import { type Steering, turnAwayFrom, turnToAngle, turnToward } from "@/brain/movement";
import { TileIds } from "@/brain/tileids";
import { EcosimTypeIds } from "@/brain/type-system";

// ---------------------------------------------------------------------------
// Call definition & slot IDs
// ---------------------------------------------------------------------------

const Toward = mod(TileIds.Modifier.MovementToward);
const AwayFrom = mod(TileIds.Modifier.MovementAwayFrom);
const Around = mod(TileIds.Modifier.TurnAround);
const Left = mod(TileIds.Modifier.TurnLeft);
const Right = mod(TileIds.Modifier.TurnRight);
const North = mod(TileIds.Modifier.DirectionNorth);
const South = mod(TileIds.Modifier.DirectionSouth);
const East = mod(TileIds.Modifier.DirectionEast);
const West = mod(TileIds.Modifier.DirectionWest);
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
  options: [Toward, AwayFrom],
};

const callDef = mkCallDef(
  bag(
    optional(
      choice(
        // Targeted modifiers (toward / away from a target)
        TargetedModifier,
        // Fixed-direction modifiers (mutually exclusive with each other and targeted)
        Around,
        Left,
        Right,
        North,
        South,
        East,
        West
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
const kAroundSlotId = getSlotId(callDef, Around);
const kLeftSlotId = getSlotId(callDef, Left);
const kRightSlotId = getSlotId(callDef, Right);
const kNorthSlotId = getSlotId(callDef, North);
const kSouthSlotId = getSlotId(callDef, South);
const kEastSlotId = getSlotId(callDef, East);
const kWestSlotId = getSlotId(callDef, West);
const kQuicklySlotId = getSlotId(callDef, Quickly);
const kSlowlySlotId = getSlotId(callDef, Slowly);
const kPrioritySlotId = getSlotId(callDef, Priority);
const kAnonActorRefSlotId = getSlotId(callDef, AnonActorRef);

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

/** Extract priority weight. */
function getWeight(args: ReadonlyList<Value>): number {
  return extractNumberValue(args.at(kPrioritySlotId)) ?? DEFAULT_STEERING_PRIORITY;
}

// ---------------------------------------------------------------------------
// Compass direction angles (screen coordinates: +Y is down)
// ---------------------------------------------------------------------------

const ANGLE_NORTH = -Math.PI / 2; // up
const ANGLE_SOUTH = Math.PI / 2; // down
const ANGLE_EAST = 0; // right
const ANGLE_WEST = Math.PI; // left

// ---------------------------------------------------------------------------
// Steering computation
// ---------------------------------------------------------------------------

/** Per-call-site state of `turn around`: the half turn under way. */
type TurnState = {
  /** Heading in radians the half turn aims at; undefined before the first one. */
  aroundGoal: number | undefined;
  /** Engine tick on which this call site last ran a half turn. */
  aroundTick: number;
};

function initTurn(ctx: ExecutionContext): void {
  setCallSiteState(ctx, { aroundGoal: undefined, aroundTick: -1 } satisfies TurnState);
}

/** Headings closer than this to exactly opposite count as exactly opposite. */
const kOppositeTolerance = 1e-9;

/**
 * Steering for `turn around`. The first tick of an unbroken run of ticks on
 * which this call site runs stores the heading opposite the actor's own; every
 * tick of the run turns toward that heading and holds it once reached. A
 * heading exactly opposite turns clockwise.
 */
function turnAround(ctx: ExecutionContext, self: Actor, weight: number, speedMultiplier: number): Steering {
  const state = getCallSiteState<TurnState>(ctx)!;
  const tick = self.engine.tickCount;
  if (state.aroundGoal === undefined || tick - state.aroundTick > 1) {
    state.aroundGoal = self.sprite.rotation + Math.PI;
  }
  state.aroundTick = tick;
  const steering = turnToAngle(self, state.aroundGoal, weight, speedMultiplier);
  const offset = state.aroundGoal - self.sprite.rotation;
  const remaining = Math.atan2(Math.sin(offset), Math.cos(offset));
  if (Math.PI - Math.abs(remaining) < kOppositeTolerance) {
    steering.turn = 1;
  }
  return steering;
}

function computeSteering(ctx: ExecutionContext, args: ReadonlyList<Value>, self: Actor): Steering | undefined {
  const speedMultiplier = getSpeedMultiplier(args);
  const weight = getWeight(args);

  if (hasArg(args, kTowardSlotId)) {
    const targetPos = resolveTargetPosition(ctx, args, kAnonActorRefSlotId);
    return targetPos ? turnToward(self, targetPos, weight, speedMultiplier) : undefined;
  }

  if (hasArg(args, kAwayFromSlotId)) {
    const targetPos = resolveTargetPosition(ctx, args, kAnonActorRefSlotId);
    return targetPos ? turnAwayFrom(self, targetPos, weight, speedMultiplier) : undefined;
  }

  if (hasArg(args, kAroundSlotId)) {
    return turnAround(ctx, self, weight, speedMultiplier);
  }

  if (hasArg(args, kLeftSlotId)) {
    // Pure left turn (counterclockwise): turn = -1, no forward
    return { turn: -1, forward: 0, weight, speedMultiplier, label: "turnLeft" };
  }

  if (hasArg(args, kRightSlotId)) {
    // Pure right turn (clockwise): turn = +1, no forward
    return { turn: 1, forward: 0, weight, speedMultiplier, label: "turnRight" };
  }

  // Compass directions
  if (hasArg(args, kNorthSlotId)) return turnToAngle(self, ANGLE_NORTH, weight, speedMultiplier);
  if (hasArg(args, kSouthSlotId)) return turnToAngle(self, ANGLE_SOUTH, weight, speedMultiplier);
  if (hasArg(args, kEastSlotId)) return turnToAngle(self, ANGLE_EAST, weight, speedMultiplier);
  if (hasArg(args, kWestSlotId)) return turnToAngle(self, ANGLE_WEST, weight, speedMultiplier);

  // Default: spin in place continuously (clockwise)
  return { turn: 1, forward: 0, weight, speedMultiplier, label: "turnContinuous" };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

function execTurn(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  try {
    const self = getSelf(ctx);
    if (!self) return VOID_VALUE;

    const animalComp = self.animalComp;
    if (!animalComp) return VOID_VALUE; // only animals turn

    const steering = computeSteering(ctx, args, self);
    if (steering) {
      animalComp.steeringQueue.push(steering);
    }
  } catch (error) {
    logger.error("Error executing turn action:", error);
  }

  return VOID_VALUE;
}

export default {
  ...EcosimHostActions.Turn,
  callDef,
  fn: { onInitialized: initTurn, exec: execTurn },
  isAsync: false,
  metadata: { label: "turn", iconUrl: `${ICON_BASE}/turn.svg` },
} satisfies CreateHostActuatorOptions;

export const modifiers: ModifierTileInput[] = [
  { id: TileIds.Modifier.MovementToward, label: "toward", iconUrl: `${ICON_BASE}/toward.svg` },
  { id: TileIds.Modifier.MovementAwayFrom, label: "away from", iconUrl: `${ICON_BASE}/awayfrom.svg` },
  { id: TileIds.Modifier.TurnAround, label: "around", iconUrl: `${ICON_BASE}/turn_around.svg` },
  { id: TileIds.Modifier.TurnLeft, label: "left", iconUrl: `${ICON_BASE}/turn_left.svg` },
  { id: TileIds.Modifier.TurnRight, label: "right", iconUrl: `${ICON_BASE}/turn_right.svg` },
  { id: TileIds.Modifier.DirectionNorth, label: "north", iconUrl: `${ICON_BASE}/direction_north.svg` },
  { id: TileIds.Modifier.DirectionSouth, label: "south", iconUrl: `${ICON_BASE}/direction_south.svg` },
  { id: TileIds.Modifier.DirectionEast, label: "east", iconUrl: `${ICON_BASE}/direction_east.svg` },
  { id: TileIds.Modifier.DirectionWest, label: "west", iconUrl: `${ICON_BASE}/direction_west.svg` },
  { id: TileIds.Modifier.Quickly, label: "quickly", iconUrl: `${ICON_BASE}/quickly.svg` },
  { id: TileIds.Modifier.Slowly, label: "slowly", iconUrl: `${ICON_BASE}/slowly.svg` },
];

export const parameters: ParameterTileInput[] = [
  { id: TileIds.Parameter.AnonymousActorRef, dataType: EcosimTypeIds.ActorRef, hidden: true },
  {
    id: TileIds.Parameter.Priority,
    dataType: CoreTypeIds.Number,
    label: "priority",
    iconUrl: `${ICON_BASE}/priority.svg`,
  },
];

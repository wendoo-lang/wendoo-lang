import {
  type BrainTileOutputDef,
  bag,
  buildDescriptorOutputTiles,
  CoreTypeIds,
  type CreateHostActuatorOptions,
  type ExecutionContext,
  FALSE_VALUE,
  getCallSiteState,
  getSlotId,
  isNumberValue,
  logger,
  mkCallDef,
  mkNumberValue,
  type NumberValue,
  optional,
  type ParameterTileInput,
  param,
  type ReadonlyList,
  setCallSiteState,
  setSensorOutput,
  TRUE_VALUE,
  type Value,
} from "@wendoo/core/app";
import { EcosimHostActions } from "../abi-ids";
import { aimPoint } from "../barrier";
import { getSelf } from "../execution-context-types";
import { THINK_INTERVAL_MS } from "../think-turn";
import { TileIds } from "../tileids";
import { EcosimTypeIds } from "../type-system";
import { resolveTarget } from "./utils";

/** Shots per second a call-site fires at when its call names no rate. */
const DEFAULT_SHOOT_RATE = 2;
/** Highest shots per second a call-site fires at. */
const MAX_SHOOT_RATE = 5;
/** Lowest shots per second a call-site fires at. */
const MIN_SHOOT_RATE = 0;

const AnonActorRef = param(TileIds.Parameter.AnonymousActorRef, {
  anonymous: true,
  name: "target",
  derived: true,
});
const Rate = param(TileIds.Parameter.Rate, {
  unit: "per-second",
  default: mkNumberValue(DEFAULT_SHOOT_RATE),
  range: { min: MIN_SHOOT_RATE, max: MAX_SHOOT_RATE, onExceed: "clamp" },
});

const callDef = mkCallDef(bag(optional(AnonActorRef), optional(Rate)));

const kAnonActorRefSlotId = getSlotId(callDef, AnonActorRef);
const kRateSlotId = getSlotId(callDef, Rate);

/** Energy cost to fire a single blip. */
const SHOOT_ENERGY_COST = 5;

/**
 * Recoil impulse magnitude (mass * px/s) applied to the shooter opposite the blip.
 * Divided by body mass to get the resulting velocity change, so heavier actors
 * recoil less. Plants route this through PlantComp.applyImpulse() so the spring
 * integrator picks it up (PlantComp.physicsTick() zeros horizontal velocity each frame).
 */
const SHOOT_KICKBACK_IMPULSE = 1.5;

/** Output name reporting whether the call just made put a blip into flight. */
const SHOT_FIRED_OUTPUT = "shot fired";

/** The named outputs the `shoot` actuator exposes. */
const outputs = [
  {
    name: SHOT_FIRED_OUTPUT,
    type: CoreTypeIds.Boolean,
    label: "shot fired",
  },
] satisfies NonNullable<CreateHostActuatorOptions["outputs"]>;

/** Inline output value-tiles the `shoot` actuator exposes; register them alongside it. */
export const outputTiles: readonly BrainTileOutputDef[] = buildDescriptorOutputTiles(outputs);

type ShootState = {
  /** Time on the brain's clock, in ms, from which the call fires again. */
  nextShootTime: number;
};

function initShoot(ctx: ExecutionContext): void {
  setCallSiteState(ctx, { nextShootTime: -math.huge } satisfies ShootState);
}

/**
 * Put one blip into flight, or decline to. Declines when there is no acting
 * actor, when the call's rate is 0 or less, while the call-site's wait is
 * still running, when the resolved target sits on top of the shooter, when
 * the shooter cannot pay the shot's energy, and when the world's blip pool is
 * exhausted. Only a blip put into flight takes the energy, applies the
 * kickback and starts the wait.
 */
function launchBlip(ctx: ExecutionContext, args: ReadonlyList<Value>): boolean {
  try {
    const selfActor = getSelf(ctx);
    if (!selfActor) return false;

    let rate = DEFAULT_SHOOT_RATE;
    const rateValue = args.at(kRateSlotId) as NumberValue | undefined;
    if (rateValue && isNumberValue(rateValue)) {
      rate = math.max(MIN_SHOOT_RATE, math.min(MAX_SHOOT_RATE, rateValue.v));
    }
    if (rate <= 0) return false;

    const now = ctx.time;
    const state = getCallSiteState<ShootState>(ctx)!;

    if (now < state.nextShootTime) return false;

    const target = resolveTarget(ctx, args, kAnonActorRefSlotId);

    // Compute direction: toward the target if one exists, otherwise shoot forward.
    let dirX: number;
    let dirY: number;
    if (target) {
      const aim = aimPoint(selfActor, target);
      const dx = aim.X - selfActor.sprite.x;
      const dy = aim.Y - selfActor.sprite.y;
      const dist = math.sqrt(dx * dx + dy * dy);
      if (dist < 1) return false;
      dirX = dx / dist;
      dirY = dy / dist;
    } else {
      const angle = selfActor.sprite.rotation;
      dirX = math.cos(angle);
      dirY = math.sin(angle);
    }

    if (selfActor.energy < SHOOT_ENERGY_COST) return false;

    // Delegate the actual blip creation to the engine (may fail at cap)
    const blip = selfActor.engine.spawnBlip(selfActor.actorId, selfActor.sprite.x, selfActor.sprite.y, dirX, dirY);
    if (!blip) return false;

    selfActor.drainEnergy(SHOOT_ENERGY_COST);

    // Apply kickback: velocity impulse in the opposite direction of the blip.
    const body = selfActor.sprite.body;
    if (body) {
      const dv = SHOOT_KICKBACK_IMPULSE / body.mass;
      const kickX = -dirX * dv;
      const kickY = -dirY * dv;
      if (selfActor.plantComp) {
        // Plant spring integrator zeroes horizontal velocity every tick; inject
        // the kickback directly into the spring velocity instead.
        selfActor.plantComp.applyImpulse(kickX * 10, kickY * 10);
      } else {
        selfActor.sprite.setVelocity(body.velocity.x + kickX, body.velocity.y + kickY);
      }
    }

    // A shot at the first think after the wait counts from the end of the wait, which keeps the rate over several shots.
    const late = now - state.nextShootTime;
    state.nextShootTime = (late < THINK_INTERVAL_MS ? state.nextShootTime : now) + 1000 / rate;

    return true;
  } catch (error) {
    logger.error("Error executing shoot action:", error);
    return false;
  }
}

/**
 * Fire a blip and report whether it went out. Returns TRUE when a blip was put
 * into flight and FALSE otherwise, and writes the same verdict to the
 * actuator's `shot fired` output, which the rule holding the call and every
 * rule below it can read.
 */
export function execShoot(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  const fired = launchBlip(ctx, args) ? TRUE_VALUE : FALSE_VALUE;
  setSensorOutput(ctx, CoreTypeIds.Boolean, SHOT_FIRED_OUTPUT, fired);
  return fired;
}

export default {
  ...EcosimHostActions.Shoot,
  callDef,
  fn: { onInitialized: initShoot, exec: execShoot },
  isAsync: false,
  outputs,
  metadata: { label: "shoot" },
} satisfies CreateHostActuatorOptions;

/** Parameter tiles the `shoot` actuator accepts. */
export const parameters: ParameterTileInput[] = [
  { id: TileIds.Parameter.AnonymousActorRef, dataType: EcosimTypeIds.ActorRef, hidden: true },
  {
    id: TileIds.Parameter.Rate,
    dataType: CoreTypeIds.Number,
    label: "per/sec",
  },
];

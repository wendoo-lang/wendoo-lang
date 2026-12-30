// Locomotion mover for the Roblox projection of ecosim.
// - Steering intents are blended by weighted average. An `exclusive` intent
//   overrides all others (highest-weight exclusive wins if multiple are present).
// - Thrust drives the part's horizontal velocity toward a cruise speed rather
//   than accumulating Matter forces; the returned force magnitude keeps the
//   energy economy on ecosim's numbers.

import type { Vector2 } from "@wendoo/core/app";
import type { CreatureSprite } from "../world/sprite";
import type { Actor } from "./actor";
import type { Barrier } from "./barrier";

/** One movement request contributed by an actuator during a think. */
export type Steering = {
  turn: number; // -1..+1
  // The turn from another heading in radians, for a course that aims somewhere: the body
  // turns on while the course is held. A course without it keeps its `turn`.
  turnFrom?: (heading: number) => number;
  forward: number; // 0..1
  weight: number; // > 0, blending influence (higher = more pull)
  exclusive?: boolean; // if true, this intent is the sole consideration
  label?: string; // debug tag
  speedMultiplier?: number; // multiplier on thrust (default 1). <1 = slower, >1 = faster
};

/** Tuning for a single {@link Mover}. */
export type MoverConfig = {
  // Turning + thrust
  maxTurnRate: number; // rad/sec, e.g. 3..10
  thrustForce: number; // force magnitude, e.g. 0.001..0.01

  // Turning reduces forward thrust (pond-like)
  forwardWhenTurning: number; // throttle multiplier at abs(turn)=1 (e.g. 0.25)

  // Smoothing (0 disables)
  smoothingHz: number; // e.g. 12

  // Lateral damping: kills sideways velocity relative to facing direction.
  // 0 = no damping (ice/water), 1 = instant kill (perfect traction).
  lateralDamping: number; // e.g. 0.92

  // Max speed cap (pixels/step). 0 = no cap.
  maxSpeed: number;

  // Weight exponent for priority blending. Steering weights are raised to
  // this power before averaging, so higher-priority intents dominate more
  // aggressively. 1 = linear blend, 2 = quadratic (default).
  weightExponent: number;
};

/**
 * Fraction of horizontal speed shed per 60 Hz frame. Sets both the decay of
 * external shoves and, with {@link CRUISE_ACCEL_HZ}, the steady-state cruise
 * speed a full-throttle actor settles at.
 */
const AIR_DRAG_PER_FRAME = 0.08;

/**
 * Acceleration constant, in reciprocal seconds, applied to the gap between the
 * current speed and the commanded cruise speed. Equal to
 * `AIR_DRAG_PER_FRAME * 60` so a full-throttle actor settles at exactly
 * `maxSpeed * speedMultiplier`.
 */
const CRUISE_ACCEL_HZ = AIR_DRAG_PER_FRAME * 60;

function clamp(x: number, lo: number, hi: number): number {
  return math.max(lo, math.min(hi, x));
}

/** The turn `steering` asks for, from `heading` in radians when it is given. */
function turnOf(steering: Steering, heading: number | undefined): number {
  return heading === undefined ? steering.turn : (steering.turnFrom?.(heading) ?? steering.turn);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Blends steering contributions into a heading and velocity for one actor. */
export class Mover {
  private cfg: MoverConfig;

  private smoothedTurn = 0;
  private smoothedThrottle = 0;

  /**
   * @param cfg - Overrides merged over the default configuration.
   */
  constructor(cfg?: Partial<MoverConfig>) {
    this.cfg = {
      maxTurnRate: 6.0,
      thrustForce: 0.005,

      forwardWhenTurning: 0.25,

      smoothingHz: 12,
      lateralDamping: 0.92,
      maxSpeed: 5,
      weightExponent: 2,

      ...cfg,
    };
  }

  /**
   * Call per creature per frame. Turns the sprite and drives its horizontal
   * velocity from the blended steering intent.
   *
   * @param sprite - The creature being moved.
   * @param dtSec - Elapsed simulation time in seconds.
   * @param contributions - Steering requests gathered this tick.
   * @returns The thrust force magnitude applied this frame (0 if none), on
   *   ecosim's force scale so the energy drain keeps its numbers.
   */
  step(sprite: CreatureSprite, dtSec: number, contributions: Steering[]): number {
    const body = sprite.body;
    if (!body) return 0;

    // Guard dt (avoids NaNs if delta=0)
    const dt = math.max(dtSec, 1e-6);

    // 1) Arbitration -> intent
    const intent = this.buildIntent(contributions, sprite.rotation);

    // 2) Optional smoothing (EMA)
    if (this.cfg.smoothingHz > 0) {
      const alpha = clamp(dt * this.cfg.smoothingHz, 0, 1);
      this.smoothedTurn = lerp(this.smoothedTurn, intent.turn, alpha);
      this.smoothedThrottle = lerp(this.smoothedThrottle, intent.throttle, alpha);
    } else {
      this.smoothedTurn = intent.turn;
      this.smoothedThrottle = intent.throttle;
    }

    // Final per-frame command values
    const turn = clamp(this.smoothedTurn, -1, 1);
    let throttle = clamp(this.smoothedThrottle, 0, 1);

    // 3) Reduce throttle when turning hard
    throttle *= lerp(1.0, this.cfg.forwardWhenTurning, math.abs(turn));
    throttle = clamp(throttle, 0, 1);

    // Speed multiplier from quickly/slowly modifiers (applies to both
    // turn rate and forward thrust so "turn slowly" and "move quickly"
    // affect all aspects of locomotion uniformly).
    const speedMul = math.max(0, intent.speedMultiplier);

    // 4) Directly set the heading; the part's yaw follows it.
    const omega = turn * this.cfg.maxTurnRate * speedMul;
    const newAngle = sprite.rotation + omega * dt;
    sprite.setRotation(newAngle);

    // 5) Accelerate toward the commanded cruise speed along the heading, then
    //    shed drag. Both terms build on the live velocity, so an external shove
    //    persists and decays instead of being overwritten.
    const retain = (1 - AIR_DRAG_PER_FRAME) ** (dt * 60);
    let appliedForceMag = 0;
    if (throttle > 1e-3) {
      appliedForceMag = throttle * this.cfg.thrustForce * speedMul;
      const angle = sprite.rotation;
      const cruise = this.cfg.maxSpeed * speedMul * throttle;
      const accel = cruise * CRUISE_ACCEL_HZ * dt;
      sprite.setVelocity(
        (body.velocity.x + math.cos(angle) * accel) * retain,
        (body.velocity.y + math.sin(angle) * accel) * retain
      );
    } else {
      sprite.setVelocity(body.velocity.x * retain, body.velocity.y * retain);
    }

    // 6) Lateral damping: decompose velocity into forward/lateral components
    //    relative to heading, then dampen the lateral part. This prevents
    //    sideways sliding when turning, giving land-like traction.
    if (this.cfg.lateralDamping > 0) {
      const heading = sprite.rotation;
      const cosH = math.cos(heading);
      const sinH = math.sin(heading);

      const vx = body.velocity.x;
      const vy = body.velocity.y;

      // Project velocity onto heading (forward) and perpendicular (lateral)
      const forwardSpeed = vx * cosH + vy * sinH;
      const lateralSpeed = -vx * sinH + vy * cosH;

      // Dampen lateral component per frame, scaled by dt
      const dampPerFrame = 1 - this.cfg.lateralDamping;
      const lateralRetain = dampPerFrame ** (dt * 60); // 60 fps baseline
      const dampedLateral = lateralSpeed * lateralRetain;

      // Reconstruct velocity from forward (unchanged) + dampened lateral
      const newVx = forwardSpeed * cosH - dampedLateral * sinH;
      const newVy = forwardSpeed * sinH + dampedLateral * cosH;
      sprite.setVelocity(newVx, newVy);
    }

    // 7) Enforce max speed cap
    if (this.cfg.maxSpeed > 0) {
      const vx = body.velocity.x;
      const vy = body.velocity.y;
      const speedSq = vx * vx + vy * vy;
      const maxSpeedSq = this.cfg.maxSpeed * this.cfg.maxSpeed;
      if (speedSq > maxSpeedSq) {
        const scale = this.cfg.maxSpeed / math.sqrt(speedSq);
        sprite.setVelocity(vx * scale, vy * scale);
      }
    }

    return appliedForceMag;
  }

  /**
   * Build the final movement intent from a set of steering contributions.
   *
   * @param contribs - Steering requests of the last think.
   * @param heading - Where the body faces now, in radians; when absent, each turn is as it was computed.
   * @returns The blended turn (-1..1), throttle (0..1), and speed multiplier.
   */
  buildIntent(
    contribs: Steering[],
    heading?: number
  ): {
    turn: number;
    throttle: number;
    speedMultiplier: number;
  } {
    if (contribs.size() === 0) return { turn: 0, throttle: 0, speedMultiplier: 1 };

    // Filter out zero/negative weight intents
    const valid = contribs.filter((s) => s.weight > 0);
    if (valid.size() === 0) return { turn: 0, throttle: 0, speedMultiplier: 1 };

    // If any exclusive intents exist, pick the one with highest weight
    const exclusives = valid.filter((s) => s.exclusive === true);
    if (exclusives.size() > 0) {
      let best = exclusives[0];
      for (let i = 1; i < exclusives.size(); i++) {
        if (exclusives[i].weight > best.weight) best = exclusives[i];
      }
      return {
        turn: clamp(turnOf(best, heading), -1, 1),
        throttle: clamp(best.forward, 0, 1),
        speedMultiplier: best.speedMultiplier ?? 1,
      };
    }

    // Weighted average blend using exponentiated weights.
    // Raising weights to a power > 1 makes high-priority intents dominate
    // much more aggressively, preventing low-priority noise (e.g. wander at
    // priority 0.5) from visibly perturbing high-priority goals (priority 10).
    const exp = this.cfg.weightExponent;
    let sumW = 0;
    let turnAcc = 0;
    let fwdAcc = 0;
    let speedAcc = 0;

    for (const s of valid) {
      const w = s.weight ** exp;
      sumW += w;
      turnAcc += clamp(turnOf(s, heading), -1, 1) * w;
      fwdAcc += clamp(s.forward, 0, 1) * w;
      speedAcc += (s.speedMultiplier ?? 1) * w;
    }

    return {
      turn: clamp(turnAcc / sumW, -1, 1),
      throttle: clamp(fwdAcc / sumW, 0, 1),
      speedMultiplier: speedAcc / sumW,
    };
  }
}

/** Radians within which a difference of headings counts as exactly half a turn. */
const HALF_TURN_TOLERANCE = 1e-9;

/**
 * Signed angle in radians from heading `from` to heading `to` the shorter way
 * round, in -PI..PI; positive is clockwise. A `to` exactly behind `from`
 * (within `HALF_TURN_TOLERANCE`) returns +PI, so every steering helper turns
 * clockwise toward an aim exactly behind the actor.
 */
function angleDiff(from: number, to: number): number {
  let diff = to - from;
  while (diff > math.pi) diff -= 2 * math.pi;
  while (diff < -math.pi) diff += 2 * math.pi;
  return math.pi - math.abs(diff) < HALF_TURN_TOLERANCE ? math.pi : diff;
}

/** The turn toward `angle` from a heading, both in radians: in proportion to the difference, full from a quarter turn on. */
function turningTo(angle: number): (heading: number) => number {
  return (heading) => clamp(angleDiff(heading, angle) / (math.pi / 2), -1, 1);
}

/**
 * Generates a Steering contribution to move toward a target position.
 * Non-exclusive, so it blends with other intents (e.g. steerAvoid -> orbiting).
 *
 * @param selfActor - The moving actor.
 * @param targetPos - Target position in simulation pixels.
 * @param weight - Blending influence.
 * @param speedMultiplier - Multiplier on turn rate and thrust.
 */
export function steerToward(
  selfActor: Actor,
  targetPos: Vector2,
  weight: number,
  speedMultiplier: number = 1
): Steering {
  const dx = targetPos.X - selfActor.sprite.x;
  const dy = targetPos.Y - selfActor.sprite.y;
  const dist = math.sqrt(dx * dx + dy * dy);

  if (dist < 1e-4) {
    return { turn: 0, forward: 0, weight: 0, label: "steerToward" };
  }

  const angleToTarget = math.atan2(dy, dx);
  const diff = angleDiff(selfActor.sprite.rotation, angleToTarget);
  const turnFrom = turningTo(angleToTarget);
  const turn = turnFrom(selfActor.sprite.rotation);

  // More forward thrust when roughly facing the target
  const forward = clamp(1 - math.abs(diff) / math.pi, 0, 1);

  return { turn, turnFrom, forward, weight, speedMultiplier, label: "steerToward" };
}

/**
 * Generates a Steering contribution to move away from a target position.
 * Non-exclusive, so it blends with other intents.
 *
 * @param selfActor - The moving actor.
 * @param targetPos - Position to flee, in simulation pixels.
 * @param weight - Blending influence.
 * @param speedMultiplier - Multiplier on turn rate and thrust.
 */
export function steerAwayFrom(
  selfActor: Actor,
  targetPos: Vector2,
  weight: number,
  speedMultiplier: number = 1
): Steering {
  const dx = targetPos.X - selfActor.sprite.x;
  const dy = targetPos.Y - selfActor.sprite.y;
  const dist = math.sqrt(dx * dx + dy * dy);

  if (dist < 1e-4) {
    return {
      turn: 0,
      forward: 1,
      weight,
      speedMultiplier,
      label: "steerAwayFrom",
    };
  }

  // Desired direction is directly away from target
  const awayAngle = math.atan2(-dy, -dx);
  const diff = angleDiff(selfActor.sprite.rotation, awayAngle);
  const turnFrom = turningTo(awayAngle);
  const turn = turnFrom(selfActor.sprite.rotation);
  const forward = clamp(1 - math.abs(diff) / math.pi, 0, 1);

  return { turn, turnFrom, forward, weight, speedMultiplier, label: "steerAwayFrom" };
}

/**
 * Generates a Steering contribution to avoid a target position (strong turn
 * away when close, fading to no effect at distance). Non-exclusive, so it
 * blends with approach behaviors to create orbiting.
 *
 * Strength ramps linearly with proximity: zero at the outer radius, maximum
 * at the inner radius. Inside the inner radius a reverse-thrust component is
 * added so the actor actively pushes away instead of just turning.
 *
 * @param selfActor - The moving actor.
 * @param targetPos - Position to avoid, in simulation pixels.
 * @param weight - Maximum blending influence.
 * @param speedMultiplier - Multiplier on turn rate and thrust.
 */
export function steerAvoid(
  selfActor: Actor,
  targetPos: Vector2,
  weight: number,
  speedMultiplier: number = 1
): Steering {
  const dx = targetPos.X - selfActor.sprite.x;
  const dy = targetPos.Y - selfActor.sprite.y;
  const dist = math.sqrt(dx * dx + dy * dy);

  // Fade zone: full strength inside innerRadius, zero at outerRadius
  const innerRadius = 40;
  const outerRadius = 120;

  if (dist >= outerRadius) {
    return { turn: 0, forward: 0, weight: 0, label: "steerAvoid" };
  }

  // Proximity in [0,1]: 0 at outerRadius, 1 at innerRadius and below.
  const linearT = clamp((outerRadius - dist) / (outerRadius - innerRadius), 0, 1);

  // Turn toward the direction directly away from the target, at full proximity strength
  const awayAngle = math.atan2(-dy, -dx);
  const awayDiff = angleDiff(selfActor.sprite.rotation, awayAngle);
  // Keep turn on the steeper linear curve so it reacts early
  const turnFrom = (heading: number) => (angleDiff(heading, awayAngle) >= 0 ? linearT : -linearT);

  // Inside innerRadius, add a "back away" forward component so the actor
  // doesn't just spin in place but actually retreats.
  // forward > 0 only when roughly facing away from the target
  const forwardEscape = dist < innerRadius ? clamp(1 - math.abs(awayDiff) / math.pi, 0, 1) * linearT : 0;

  return {
    turn: turnFrom(selfActor.sprite.rotation),
    turnFrom,
    forward: forwardEscape,
    weight: linearT * weight, // linear weight so blending kicks in early
    speedMultiplier,
    label: "steerAvoid",
  };
}

// -- Wandering --------------------------------------------------------------

/** Distance in pixels to a barrier's nearest point within which {@link steerWander} steers away from it. */
const WANDER_AVOID_RADIUS = 60;

/** Weight of steering away from barriers at its strongest, against 1 for the pull toward the chosen place. */
const WANDER_AVOID_WEIGHT = 2;

/**
 * Steering away from every barrier within {@link WANDER_AVOID_RADIUS}. Each
 * pushes straight away from its nearest point, with a strength that ramps
 * linearly from 0 at the radius to 1 at contact, and the pushes add up. The
 * weight is 0 when nothing pushes.
 */
function steerFromBarriers(selfActor: Actor, barriers: ReadonlyArray<Barrier>): Steering {
  const px = selfActor.sprite.x;
  const py = selfActor.sprite.y;

  let repX = 0;
  let repY = 0;
  for (const barrier of barriers) {
    const near = barrier.nearestPoint(px, py);
    const dx = px - near.X;
    const dy = py - near.Y;
    const dist = math.sqrt(dx * dx + dy * dy);
    if (dist >= WANDER_AVOID_RADIUS || dist < 1e-4) continue;

    const strength = 1 - dist / WANDER_AVOID_RADIUS;
    repX += (dx / dist) * strength;
    repY += (dy / dist) * strength;
  }

  const repMag = math.sqrt(repX * repX + repY * repY);
  if (repMag < 1e-4) {
    return { turn: 0, forward: 0, weight: 0, label: "steerFromBarriers" };
  }

  const awayAngle = math.atan2(repY, repX);
  const turnFrom = (heading: number) => clamp(angleDiff(heading, awayAngle) / math.pi, -1, 1);
  return {
    turn: turnFrom(selfActor.sprite.rotation),
    turnFrom,
    // Small forward nudge so the actor slides along walls instead of stopping
    forward: clamp(0.3 * repMag, 0, 0.5),
    weight: clamp(repMag, 0, 1) * WANDER_AVOID_WEIGHT,
    label: "steerFromBarriers",
  };
}

/**
 * Generates a Steering contribution to move toward a wander's chosen place
 * while steering away from the barriers close by. The two are blended into one
 * contribution, which carries `weight` and `speedMultiplier` whole.
 */
export function steerWander(
  selfActor: Actor,
  targetPos: Vector2,
  barriers: ReadonlyArray<Barrier>,
  weight: number,
  speedMultiplier: number = 1
): Steering {
  const parts = [steerToward(selfActor, targetPos, 1), steerFromBarriers(selfActor, barriers)];
  const { turn, throttle } = selfActor.mover.buildIntent(parts);
  const turnFrom = (heading: number) => selfActor.mover.buildIntent(parts, heading).turn;
  return { turn, turnFrom, forward: throttle, weight, speedMultiplier, label: "steerWander" };
}

/**
 * Generates a Steering contribution to move forward along current facing direction.
 * Non-exclusive, blends with other intents. Use as a default "cruise" behavior
 * or for simple forward movement without a specific target.
 *
 * @param selfActor - The moving actor.
 * @param weight - Blending influence.
 * @param speedMultiplier - Multiplier on turn rate and thrust.
 */
export function steerForward(selfActor: Actor, weight: number, speedMultiplier: number = 1): Steering {
  return {
    turn: 0,
    forward: 1,
    weight,
    speedMultiplier,
    label: "steerForward",
  };
}

/**
 * Generates a Steering contribution that rotates to face a target position
 * without producing any forward thrust. Useful for tracking or aiming.
 *
 * @param selfActor - The turning actor.
 * @param targetPos - Target position in simulation pixels.
 * @param weight - Blending influence.
 * @param speedMultiplier - Multiplier on turn rate.
 */
export function turnToward(
  selfActor: Actor,
  targetPos: Vector2,
  weight: number,
  speedMultiplier: number = 1
): Steering {
  const dx = targetPos.X - selfActor.sprite.x;
  const dy = targetPos.Y - selfActor.sprite.y;
  const dist = math.sqrt(dx * dx + dy * dy);

  if (dist < 1e-4) {
    return { turn: 0, forward: 0, weight: 0, label: "turnToward" };
  }

  const angleToTarget = math.atan2(dy, dx);
  const turnFrom = turningTo(angleToTarget);

  return {
    turn: turnFrom(selfActor.sprite.rotation),
    turnFrom,
    forward: 0,
    weight,
    speedMultiplier,
    label: "turnToward",
  };
}

/**
 * Generates a Steering contribution that rotates to face away from a target
 * position without producing any forward thrust. Useful for orienting an
 * escape direction before committing to movement.
 *
 * @param selfActor - The turning actor.
 * @param targetPos - Position to face away from, in simulation pixels.
 * @param weight - Blending influence.
 * @param speedMultiplier - Multiplier on turn rate.
 */
export function turnAwayFrom(
  selfActor: Actor,
  targetPos: Vector2,
  weight: number,
  speedMultiplier: number = 1
): Steering {
  const dx = targetPos.X - selfActor.sprite.x;
  const dy = targetPos.Y - selfActor.sprite.y;
  const dist = math.sqrt(dx * dx + dy * dy);

  if (dist < 1e-4) {
    return { turn: 0, forward: 0, weight: 0, label: "turnAwayFrom" };
  }

  const awayAngle = math.atan2(-dy, -dx);
  const turnFrom = turningTo(awayAngle);

  return {
    turn: turnFrom(selfActor.sprite.rotation),
    turnFrom,
    forward: 0,
    weight,
    speedMultiplier,
    label: "turnAwayFrom",
  };
}

/**
 * Generates a Steering contribution that rotates to face a specific world
 * angle (radians) without producing any forward thrust. Useful for compass
 * directions (north/south/east/west) or turning around (180 degrees).
 *
 * @param selfActor - The turning actor.
 * @param targetAngle - Absolute heading to face, in radians.
 * @param weight - Blending influence.
 * @param speedMultiplier - Multiplier on turn rate.
 */
export function turnToAngle(
  selfActor: Actor,
  targetAngle: number,
  weight: number,
  speedMultiplier: number = 1
): Steering {
  const turnFrom = turningTo(targetAngle);

  return {
    turn: turnFrom(selfActor.sprite.rotation),
    turnFrom,
    forward: 0,
    weight,
    speedMultiplier,
    label: "turnToAngle",
  };
}

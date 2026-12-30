// Phaser 3 Matter.js locomotion mover.
// - Works with Phaser.Physics.Matter.Sprite and MatterJS bodies.
// - Uses Matter's native force/torque system for physically accurate movement.
// - Steering intents are blended by weighted average. An `exclusive` intent
//   overrides all others (highest-weight exclusive wins if multiple are present).

import type { Vector2 } from "@wendoo/core/app";
import type { Actor } from "./actor";
import type { Barrier } from "./barrier";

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

  // Max speed cap (pixels/sec). 0 = no cap.
  maxSpeed: number;

  // Weight exponent for priority blending. Steering weights are raised to
  // this power before averaging, so higher-priority intents dominate more
  // aggressively. 1 = linear blend (old behavior), 2 = quadratic (default).
  // With exponent 2, priority 10 vs 0.5 becomes 100:0.25 (400:1) instead of
  // 20:1, virtually eliminating low-priority noise.
  weightExponent: number;
};

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

/** The turn `steering` asks for, from `heading` in radians when it is given. */
function turnOf(steering: Steering, heading: number | undefined): number {
  return heading === undefined ? steering.turn : (steering.turnFrom?.(heading) ?? steering.turn);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Linearly interpolate between two 0xRRGGBB colors. */
function lerpColor(a: number, b: number, t: number): number {
  const ar = (a >> 16) & 0xff;
  const ag = (a >> 8) & 0xff;
  const ab = a & 0xff;
  const br = (b >> 16) & 0xff;
  const bg = (b >> 8) & 0xff;
  const bb = b & 0xff;
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return (r << 16) | (g << 8) | bl;
}

export class Mover {
  private cfg: MoverConfig;

  private smoothedTurn = 0;
  private smoothedThrottle = 0;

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
   * Call per creature per frame.
   * Applies steering to a Matter body via angular velocity and force.
   * Returns the magnitude of thrust force applied this frame (0 if none).
   */
  step(sprite: Phaser.Physics.Matter.Sprite, dtSec: number, contributions: Steering[]): number {
    const body = sprite.body as MatterJS.BodyType | null;
    if (!body) return 0;

    // Guard dt (avoids NaNs if delta=0)
    const dt = Math.max(dtSec, 1e-6);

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
    throttle *= lerp(1.0, this.cfg.forwardWhenTurning, Math.abs(turn));
    throttle = clamp(throttle, 0, 1);

    // Speed multiplier from quickly/slowly modifiers (applies to both
    // turn rate and forward thrust so "turn slowly" and "move quickly"
    // affect all aspects of locomotion uniformly).
    const speedMul = Math.max(0, intent.speedMultiplier);

    // 4) Directly set the body angle for turning (we use setFixedRotation,
    //    so physics won't rotate the body -- we have full control).
    const omega = turn * this.cfg.maxTurnRate * speedMul;
    const newAngle = sprite.rotation + omega * dt;
    sprite.setRotation(newAngle);

    // 5) Apply forward thrust force along heading, scaled by speed multiplier
    let appliedForceMag = 0;
    if (throttle > 1e-3) {
      appliedForceMag = throttle * this.cfg.thrustForce * speedMul;
      const angle = sprite.rotation;
      const fx = Math.cos(angle) * appliedForceMag;
      const fy = Math.sin(angle) * appliedForceMag;
      // Matter reads only `x` and `y` off the force vector.
      sprite.applyForce({ x: fx, y: fy } as Phaser.Math.Vector2);
    }

    // 6) Lateral damping: decompose velocity into forward/lateral components
    //    relative to heading, then dampen the lateral part. This prevents
    //    sideways sliding when turning, giving land-like traction.
    if (this.cfg.lateralDamping > 0) {
      const heading = sprite.rotation;
      const cosH = Math.cos(heading);
      const sinH = Math.sin(heading);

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
        const scale = this.cfg.maxSpeed / Math.sqrt(speedSq);
        sprite.setVelocity(vx * scale, vy * scale);
      }
    }

    return appliedForceMag;
  }

  /**
   * Build the final movement intent from a set of steering contributions.
   *
   * @param heading - Where the body faces now, in radians; when absent, each turn is as it was computed.
   */
  buildIntent(
    contribs: Steering[],
    heading?: number
  ): {
    turn: number;
    throttle: number;
    speedMultiplier: number;
  } {
    if (!contribs.length) return { turn: 0, throttle: 0, speedMultiplier: 1 };

    // Filter out zero/negative weight intents
    const valid = contribs.filter((s) => s.weight > 0);
    if (!valid.length) return { turn: 0, throttle: 0, speedMultiplier: 1 };

    // If any exclusive intents exist, pick the one with highest weight
    const exclusives = valid.filter((s) => s.exclusive);
    if (exclusives.length > 0) {
      let best = exclusives[0];
      for (let i = 1; i < exclusives.length; i++) {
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
  while (diff > Math.PI) diff -= 2 * Math.PI;
  while (diff < -Math.PI) diff += 2 * Math.PI;
  return Math.PI - Math.abs(diff) < HALF_TURN_TOLERANCE ? Math.PI : diff;
}

/** The turn toward `angle` from a heading, both in radians: in proportion to the difference, full from a quarter turn on. */
function turningTo(angle: number): (heading: number) => number {
  return (heading) => clamp(angleDiff(heading, angle) / (Math.PI / 2), -1, 1);
}

/**
 * Generates a Steering contribution to move toward a target position.
 * Non-exclusive, so it blends with other intents (e.g. steerAvoid -> orbiting).
 */
export function steerToward(self: Actor, targetPos: Vector2, weight: number, speedMultiplier: number = 1): Steering {
  const dx = targetPos.X - self.sprite.x;
  const dy = targetPos.Y - self.sprite.y;
  const dist = Math.sqrt(dx * dx + dy * dy);

  if (dist < 1e-4) {
    return { turn: 0, forward: 0, weight: 0, label: "steerToward" };
  }

  const angleToTarget = Math.atan2(dy, dx);
  const diff = angleDiff(self.sprite.rotation, angleToTarget);
  const turnFrom = turningTo(angleToTarget);
  const turn = turnFrom(self.sprite.rotation);

  // More forward thrust when roughly facing the target
  const forward = clamp(1 - Math.abs(diff) / Math.PI, 0, 1);

  return { turn, turnFrom, forward, weight, speedMultiplier, label: "steerToward" };
}

/**
 * Generates a Steering contribution to move away from a target position.
 * Non-exclusive, so it blends with other intents.
 */
export function steerAwayFrom(self: Actor, targetPos: Vector2, weight: number, speedMultiplier: number = 1): Steering {
  const dx = targetPos.X - self.sprite.x;
  const dy = targetPos.Y - self.sprite.y;
  const dist = Math.sqrt(dx * dx + dy * dy);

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
  const awayAngle = Math.atan2(-dy, -dx);
  const diff = angleDiff(self.sprite.rotation, awayAngle);
  const turnFrom = turningTo(awayAngle);
  const turn = turnFrom(self.sprite.rotation);
  const forward = clamp(1 - Math.abs(diff) / Math.PI, 0, 1);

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
 */
export function steerAvoid(self: Actor, targetPos: Vector2, weight: number, speedMultiplier: number = 1): Steering {
  const dx = targetPos.X - self.sprite.x;
  const dy = targetPos.Y - self.sprite.y;
  const dist = Math.sqrt(dx * dx + dy * dy);

  // Fade zone: full strength inside innerRadius, zero at outerRadius
  const innerRadius = 40;
  const outerRadius = 120;

  if (dist >= outerRadius) {
    return { turn: 0, forward: 0, weight: 0, label: "steerAvoid" };
  }

  // Proximity in [0,1]: 0 at outerRadius, 1 at innerRadius and below.
  const linearT = clamp((outerRadius - dist) / (outerRadius - innerRadius), 0, 1);

  // Turn toward the direction directly away from the target, at full proximity strength
  const awayAngle = Math.atan2(-dy, -dx);
  const awayDiff = angleDiff(self.sprite.rotation, awayAngle);
  // Keep turn on the steeper linear curve so it reacts early
  const turnFrom = (heading: number) => (angleDiff(heading, awayAngle) >= 0 ? linearT : -linearT);

  // Inside innerRadius, add a "back away" forward component so the actor
  // doesn't just spin in place but actually retreats.
  // forward > 0 only when roughly facing away from the target
  const forwardEscape = dist < innerRadius ? clamp(1 - Math.abs(awayDiff) / Math.PI, 0, 1) * linearT : 0;

  return {
    turn: turnFrom(self.sprite.rotation),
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
function steerFromBarriers(self: Actor, barriers: ReadonlyArray<Barrier>): Steering {
  const px = self.sprite.x;
  const py = self.sprite.y;

  let repX = 0;
  let repY = 0;
  for (const barrier of barriers) {
    const near = barrier.nearestPoint(px, py);
    const dx = px - near.X;
    const dy = py - near.Y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist >= WANDER_AVOID_RADIUS || dist < 1e-4) continue;

    const strength = 1 - dist / WANDER_AVOID_RADIUS;
    repX += (dx / dist) * strength;
    repY += (dy / dist) * strength;
  }

  const repMag = Math.sqrt(repX * repX + repY * repY);
  if (repMag < 1e-4) {
    return { turn: 0, forward: 0, weight: 0, label: "steerFromBarriers" };
  }

  const awayAngle = Math.atan2(repY, repX);
  const turnFrom = (heading: number) => clamp(angleDiff(heading, awayAngle) / Math.PI, -1, 1);
  return {
    turn: turnFrom(self.sprite.rotation),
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
  self: Actor,
  targetPos: Vector2,
  barriers: ReadonlyArray<Barrier>,
  weight: number,
  speedMultiplier: number = 1
): Steering {
  const parts = [steerToward(self, targetPos, 1), steerFromBarriers(self, barriers)];
  const { turn, throttle } = self.mover.buildIntent(parts);
  const turnFrom = (heading: number) => self.mover.buildIntent(parts, heading).turn;
  return { turn, turnFrom, forward: throttle, weight, speedMultiplier, label: "steerWander" };
}

/**
 * Generates a Steering contribution to move forward along current facing direction.
 * Non-exclusive, blends with other intents. Use as a default "cruise" behavior
 * or for simple forward movement without a specific target.
 */
export function steerForward(self: Actor, weight: number, speedMultiplier: number = 1): Steering {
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
 */
export function turnToward(self: Actor, targetPos: Vector2, weight: number, speedMultiplier: number = 1): Steering {
  const dx = targetPos.X - self.sprite.x;
  const dy = targetPos.Y - self.sprite.y;
  const dist = Math.sqrt(dx * dx + dy * dy);

  if (dist < 1e-4) {
    return { turn: 0, forward: 0, weight: 0, label: "turnToward" };
  }

  const angleToTarget = Math.atan2(dy, dx);
  const turnFrom = turningTo(angleToTarget);

  return { turn: turnFrom(self.sprite.rotation), turnFrom, forward: 0, weight, speedMultiplier, label: "turnToward" };
}

/**
 * Generates a Steering contribution that rotates to face away from a target
 * position without producing any forward thrust. Useful for orienting an
 * escape direction before committing to movement.
 */
export function turnAwayFrom(self: Actor, targetPos: Vector2, weight: number, speedMultiplier: number = 1): Steering {
  const dx = targetPos.X - self.sprite.x;
  const dy = targetPos.Y - self.sprite.y;
  const dist = Math.sqrt(dx * dx + dy * dy);

  if (dist < 1e-4) {
    return { turn: 0, forward: 0, weight: 0, label: "turnAwayFrom" };
  }

  const awayAngle = Math.atan2(-dy, -dx);
  const turnFrom = turningTo(awayAngle);

  return { turn: turnFrom(self.sprite.rotation), turnFrom, forward: 0, weight, speedMultiplier, label: "turnAwayFrom" };
}

/**
 * Generates a Steering contribution that rotates to face a specific world
 * angle (radians) without producing any forward thrust. Useful for compass
 * directions (north/south/east/west) or turning around (180 degrees).
 */
export function turnToAngle(self: Actor, targetAngle: number, weight: number, speedMultiplier: number = 1): Steering {
  const turnFrom = turningTo(targetAngle);

  return { turn: turnFrom(self.sprite.rotation), turnFrom, forward: 0, weight, speedMultiplier, label: "turnToAngle" };
}

/**
 * Draw movement intent visualization showing the actor's intended movement direction
 * and force magnitude.
 *
 * @param graphics The graphics object to draw on (won't clear it)
 * @param actor The actor whose movement intent to visualize
 * @param intent The calculated movement intent (turn, throttle, speedMultiplier)
 * @param baseLength Base arrow length in pixels
 * @param color Arrow color (overridden when speedMultiplier != 1)
 * @param alpha Arrow opacity
 */
export function drawMovementIntent(
  graphics: Phaser.GameObjects.Graphics,
  actor: Actor,
  intent: { turn: number; throttle: number; speedMultiplier?: number },
  baseLength: number = 80,
  color: number = 0x00ff00,
  alpha: number = 0.5
): void {
  const ox = actor.sprite.x;
  const oy = actor.sprite.y;

  const speed = intent.speedMultiplier ?? 1;

  // Shift color when speedMultiplier deviates from 1:
  //   <1 -> lerp green toward red (slow)
  //   >1 -> lerp green toward cyan (fast)
  if (speed < 1) {
    const t = clamp(1 - speed, 0, 1); // 0 at speed=1, 1 at speed=0
    color = lerpColor(color, 0xff4400, t);
  } else if (speed > 1) {
    const t = clamp((speed - 1) / 2, 0, 1); // 0 at speed=1, 1 at speed=3+
    color = lerpColor(color, 0x00ffff, t);
  }

  // Calculate the intended direction based on current facing + turn
  // turn is -1 to +1, representing angular velocity, but for visualization
  // we'll show the current heading direction
  const currentHeading = actor.sprite.rotation;

  // Arrow length scaled by throttle and speedMultiplier
  const arrowLength = baseLength * intent.throttle * speed;

  if (arrowLength < 1) {
    // No significant movement intent
    return;
  }

  // Arrow endpoint
  const ex = ox + Math.cos(currentHeading) * arrowLength;
  const ey = oy + Math.sin(currentHeading) * arrowLength;

  // Draw main arrow shaft
  graphics.lineStyle(3, color, alpha);
  graphics.beginPath();
  graphics.moveTo(ox, oy);
  graphics.lineTo(ex, ey);
  graphics.strokePath();

  // Draw arrowhead
  const arrowHeadLength = 12;
  const arrowHeadAngle = Math.PI / 6; // 30 degrees

  const headAngle1 = currentHeading + Math.PI - arrowHeadAngle;
  const headAngle2 = currentHeading + Math.PI + arrowHeadAngle;

  const hx1 = ex + Math.cos(headAngle1) * arrowHeadLength;
  const hy1 = ey + Math.sin(headAngle1) * arrowHeadLength;
  const hx2 = ex + Math.cos(headAngle2) * arrowHeadLength;
  const hy2 = ey + Math.sin(headAngle2) * arrowHeadLength;

  graphics.fillStyle(color, alpha);
  graphics.beginPath();
  graphics.moveTo(ex, ey);
  graphics.lineTo(hx1, hy1);
  graphics.lineTo(hx2, hy2);
  graphics.closePath();
  graphics.fillPath();

  // Draw turn indicator (arc showing turn direction)
  if (Math.abs(intent.turn) > 0.05) {
    const turnRadius = 30;
    const turnArcLength = (Math.abs(intent.turn) * Math.PI) / 4; // Max 45 degrees
    const turnDirection = intent.turn > 0 ? 1 : -1;

    graphics.lineStyle(2, color, alpha * 0.6);
    graphics.beginPath();
    graphics.arc(ox, oy, turnRadius, currentHeading, currentHeading + turnArcLength * turnDirection, turnDirection < 0);
    graphics.strokePath();
  }
}

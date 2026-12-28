import { Vector2 } from "@wendoo/core/app";
import type { Actor } from "./actor";

/**
 * One of the three parts of what a creature can see. `front` is every
 * direction within 45 degrees of the way it faces, both edges included; `left`
 * and `right` are the other directions on that side. Directly behind counts as
 * `right`.
 */
export type SightSide = "front" | "left" | "right";

/** Whether `name` names a {@link SightSide}. */
export function isSightSide(name: string): name is SightSide {
  return name === "front" || name === "left" || name === "right";
}

/**
 * How far past the edge of `front`, in pixels, a shape must reach to lie in
 * `left` or `right`, which do not include that edge.
 */
const OPEN_EDGE_TOLERANCE = 1e-9;

/** A point in a creature's own frame, in pixels: `ahead` of it, and to its `right`. */
interface FramePoint {
  readonly ahead: number;
  readonly right: number;
}

/** (`x`, `y`) in the frame of `selfActor`. */
function toFrame(selfActor: Actor, x: number, y: number): FramePoint {
  const dx = x - selfActor.sprite.x;
  const dy = y - selfActor.sprite.y;
  const facingX = math.cos(selfActor.sprite.rotation);
  const facingY = math.sin(selfActor.sprite.rotation);
  return { ahead: dx * facingX + dy * facingY, right: dy * facingX - dx * facingY };
}

/** The side of `selfActor` the point (`x`, `y`) lies on. */
export function sightSideOf(selfActor: Actor, x: number, y: number): SightSide {
  const { ahead, right } = toFrame(selfActor, x, y);
  if (ahead > 0 && math.abs(right) <= ahead) return "front";
  return right < 0 ? "left" : "right";
}

/**
 * The part of the convex `shape` where `a * ahead + b * right` is 0 or more:
 * its corners in order, none when the shape has no such part.
 */
function clip(shape: readonly FramePoint[], a: number, b: number): FramePoint[] {
  const kept: FramePoint[] = [];
  for (let i = 0; i < shape.size(); i++) {
    const p = shape[i];
    const q = shape[(i + 1) % shape.size()];
    const depthP = a * p.ahead + b * p.right;
    const depthQ = a * q.ahead + b * q.right;
    if (depthP >= 0) kept.push(p);
    if (depthP >= 0 !== depthQ >= 0) {
      const t = depthP / (depthP - depthQ);
      kept.push({ ahead: p.ahead + (q.ahead - p.ahead) * t, right: p.right + (q.right - p.right) * t });
    }
  }
  return kept;
}

/** The point of the segment from `p` to `q` nearest to the frame's origin. */
function nearestOnSegment(p: FramePoint, q: FramePoint): FramePoint {
  const da = q.ahead - p.ahead;
  const dr = q.right - p.right;
  const lengthSq = da * da + dr * dr;
  const along = lengthSq > 0 ? -(p.ahead * da + p.right * dr) / lengthSq : 0;
  const t = math.max(0, math.min(1, along));
  return { ahead: p.ahead + da * t, right: p.right + dr * t };
}

/**
 * The point nearest to `selfActor` of the part of a shape that lies on `side` and
 * inside the sight cone; undefined when no part does.
 *
 * @param corners - The corners of a convex shape, in order around it.
 * @param halfAngle - Half-angle of the sight cone in radians, from a quarter
 *   of PI to PI.
 */
export function nearestPointOnSide(
  selfActor: Actor,
  corners: readonly Vector2[],
  side: SightSide,
  halfAngle: number
): Vector2 | undefined {
  // The left side is worked out as the right side of the mirrored shape.
  const mirror = side === "left" ? -1 : 1;
  let part: FramePoint[] = corners.map((corner) => {
    const { ahead, right } = toFrame(selfActor, corner.X, corner.Y);
    return { ahead, right: right * mirror };
  });

  if (side === "front") {
    part = clip(clip(part, 1, 1), 1, -1);
  } else {
    part = clip(part, math.sin(halfAngle), -math.cos(halfAngle));
    if (!part.some(({ ahead, right }) => right - ahead > OPEN_EDGE_TOLERANCE)) return undefined;
    part = clip(part, -1, 1);
  }

  let nearest: FramePoint | undefined;
  let nearestDistSq = math.huge;
  for (let i = 0; i < part.size(); i++) {
    const point = nearestOnSegment(part[i], part[(i + 1) % part.size()]);
    const distSq = point.ahead * point.ahead + point.right * point.right;
    if (distSq >= nearestDistSq) continue;
    nearestDistSq = distSq;
    nearest = point;
  }
  if (!nearest) return undefined;

  const ahead = nearest.ahead;
  const right = nearest.right * mirror;
  const facingX = math.cos(selfActor.sprite.rotation);
  const facingY = math.sin(selfActor.sprite.rotation);
  return new Vector2(
    selfActor.sprite.x + ahead * facingX - right * facingY,
    selfActor.sprite.y + ahead * facingY + right * facingX
  );
}

import { Vector2 } from "@wendoo/core/app";
import type { Actor, Archetype } from "./actor";
import { nearestPointOnSide, type SightSide, sightSideOf } from "./sight-side";
import { isLineOfSightBlocked, type PrecomputedObstacle, precomputeObstacles } from "./vision";

/** The two kinds of barrier: a rectangle standing in the world, and an edge of the world. */
export type BarrierKind = "obstacle" | "wall";

/**
 * Where a barrier's rectangle stands: its center in pixels and its turn in
 * radians. A barrier reads its pose on every call, so a live Matter body can
 * serve as one.
 */
export interface BarrierPose {
  readonly position: { readonly x: number; readonly y: number };
  readonly angle: number;
}

/** Walls enclosing the world. */
const WALL_COUNT = 4;

/**
 * A thing that stops creatures and that a brain can sense and aim at: an
 * obstacle, or one of the world's walls. Its shape is a rectangle turned to
 * its pose's angle; a wall's rectangle has no thickness.
 */
export class Barrier {
  /** Negative, and unique among a world's barriers. Actor ids are never negative. */
  readonly id: number;
  /** The rectangle in its own frame: centered on the origin and not turned. */
  private readonly box: readonly PrecomputedObstacle[];

  /**
   * @param ordinal - Which of its kind it is, counted from 1.
   * @param width - Size in pixels along the rectangle's own x axis.
   * @param height - Size in pixels along the rectangle's own y axis.
   */
  constructor(
    readonly kind: BarrierKind,
    readonly ordinal: number,
    readonly pose: BarrierPose,
    width: number,
    height: number
  ) {
    this.id = kind === "wall" ? -ordinal : -(WALL_COUNT + ordinal);
    this.box = precomputeObstacles([{ x: 0, y: 0, width, height }]);
  }

  /** The point of the barrier nearest to (`x`, `y`): that point itself when it lies inside the rectangle. */
  nearestPoint(x: number, y: number): Vector2 {
    const box = this.box[0];
    const own = this.toLocal(x, y);
    return this.toWorld(Math.max(box.minX, Math.min(own.X, box.maxX)), Math.max(box.minY, Math.min(own.Y, box.maxY)));
  }

  /** The rectangle's four corners, in order around it. */
  corners(): Vector2[] {
    const { minX, minY, maxX, maxY } = this.box[0];
    return [this.toWorld(minX, minY), this.toWorld(maxX, minY), this.toWorld(maxX, maxY), this.toWorld(minX, maxY)];
  }

  /** The barrier's position as a reader at (`x`, `y`) has it: an obstacle's center, or a wall's nearest point. */
  positionFrom(x: number, y: number): Vector2 {
    if (this.kind === "wall") return this.nearestPoint(x, y);
    return new Vector2(this.pose.position.x, this.pose.position.y);
  }

  /** Whether the line from (`ax`, `ay`) to (`bx`, `by`) meets the rectangle. */
  crossesLine(ax: number, ay: number, bx: number, by: number): boolean {
    const a = this.toLocal(ax, ay);
    const b = this.toLocal(bx, by);
    return isLineOfSightBlocked(a.X, a.Y, b.X, b.Y, this.box);
  }

  /** The world position of (`x`, `y`) of the rectangle's own frame. */
  private toWorld(x: number, y: number): Vector2 {
    const cos = Math.cos(this.pose.angle);
    const sin = Math.sin(this.pose.angle);
    return new Vector2(this.pose.position.x + x * cos - y * sin, this.pose.position.y + x * sin + y * cos);
  }

  /** (`x`, `y`) in the rectangle's own frame. */
  private toLocal(x: number, y: number): Vector2 {
    const dx = x - this.pose.position.x;
    const dy = y - this.pose.position.y;
    const cos = Math.cos(this.pose.angle);
    const sin = Math.sin(this.pose.angle);
    return new Vector2(dx * cos + dy * sin, dy * cos - dx * sin);
  }
}

/** What an `ActorRef` value or a rule's target can stand for. */
export type Referent = Actor | Barrier;

/** The number that names `referent`: an actor's id, or a barrier's. */
export function referentId(referent: Referent): number {
  return referent instanceof Barrier ? referent.id : referent.actorId;
}

/** The word for what `referent` is: an actor's archetype, or a barrier's kind. */
export function referentKind(referent: Referent): Archetype | BarrierKind {
  return referent instanceof Barrier ? referent.kind : referent.archetype;
}

/** The point `self` steers by or shoots at when it acts on `target`: an actor's center, or a barrier's nearest point. */
export function aimPoint(self: Actor, target: Referent): Vector2 {
  if (target instanceof Barrier) return target.nearestPoint(self.sprite.x, self.sprite.y);
  return new Vector2(target.sprite.x, target.sprite.y);
}

/**
 * The point of `target` nearest to `self`: an actor's center, or the nearest
 * point of a barrier's surface. With `side`, the nearest point of the part of
 * `target` on that side of `self`, all the way to the back; undefined when no
 * part is on it.
 */
export function nearestPointOn(self: Actor, target: Referent, side?: SightSide): Vector2 | undefined {
  if (side === undefined) return aimPoint(self, target);
  if (target instanceof Barrier) return nearestPointOnSide(self, target.corners(), side, Math.PI);
  const { x, y } = target.sprite;
  return sightSideOf(self, x, y) === side ? new Vector2(x, y) : undefined;
}

/** One barrier per obstacle body, in order. Each follows its body as the body moves and turns. */
export function obstacleBarriers(bodies: ReadonlyArray<MatterJS.BodyType>): Barrier[] {
  return bodies.map((body, index) => {
    const cos = Math.cos(body.angle);
    const sin = Math.sin(body.angle);
    let halfWidth = 0;
    let halfHeight = 0;
    for (const vertex of body.vertices ?? []) {
      const dx = vertex.x - body.position.x;
      const dy = vertex.y - body.position.y;
      halfWidth = Math.max(halfWidth, Math.abs(dx * cos + dy * sin));
      halfHeight = Math.max(halfHeight, Math.abs(dy * cos - dx * sin));
    }
    return new Barrier("obstacle", index + 1, body, halfWidth * 2, halfHeight * 2);
  });
}

/** The four edges of a world of the given size, in left, right, top, bottom order. */
export function wallBarriers(worldWidth: number, worldHeight: number): Barrier[] {
  const midX = worldWidth / 2;
  const midY = worldHeight / 2;
  return [
    new Barrier("wall", 1, { position: { x: 0, y: midY }, angle: 0 }, 0, worldHeight),
    new Barrier("wall", 2, { position: { x: worldWidth, y: midY }, angle: 0 }, 0, worldHeight),
    new Barrier("wall", 3, { position: { x: midX, y: 0 }, angle: 0 }, worldWidth, 0),
    new Barrier("wall", 4, { position: { x: midX, y: worldHeight }, angle: 0 }, worldWidth, 0),
  ];
}

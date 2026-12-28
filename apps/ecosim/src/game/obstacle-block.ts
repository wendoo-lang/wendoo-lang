import type { Scene } from "phaser";
import type { ObstaclePlacement } from "@/brain/world-definition";

/** Names of the parts of a block among the objects of its scene. */
export const BLOCK_PART_NAMES = { top: "obstacle-top", side: "obstacle-side" } as const;

/**
 * Where the parts lie among the objects of the scene, under the creatures at 0.
 * All tops are at one height, so none is ever behind the side of another block.
 */
const DEPTHS = { side: -4, top: -3 } as const;

const TOP_COLOR = 0x8f9abb;
const SIDE_COLOR = 0x4e5878;

/** How far the side reaches down the screen from the top face, in world pixels. */
const HEIGHT = 8;

const CORNER_RADIUS = 3;
/** Most of the shorter side that one rounded corner takes. */
const MAX_CORNER_PART = 0.25;
/** Straight pieces a rounded corner is drawn with. */
const CORNER_PIECES = 4;

interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * An obstacle drawn as a solid block: a top face and the side below it. Give
 * {@link top} the obstacle's physics body, which then moves and turns it. The
 * side takes no part in physics; call {@link follow} before each drawing of the
 * scene to keep it with the top. The scene destroys both on a restart.
 */
export class ObstacleBlock {
  /** The top face, as large as the obstacle and standing where it does. */
  readonly top: Phaser.GameObjects.Polygon;
  private readonly side: Phaser.GameObjects.Polygon;
  /** The outline of the top face, clockwise about its center and not turned. */
  private readonly outline: readonly Point[];
  /** The turn of the top face that the side is drawn for. */
  private drawnRotation?: number;

  constructor(scene: Scene, { x, y, width, height, rotation }: ObstaclePlacement) {
    this.outline = roundedRectangle(width, height);
    this.side = scene.add.polygon(x, y, this.outline, SIDE_COLOR).setOrigin(0, 0);
    this.side.setName(BLOCK_PART_NAMES.side).setDepth(DEPTHS.side);

    // A polygon counts its points from the corner of the box around them.
    const points = this.outline.map((point) => ({ x: point.x + width / 2, y: point.y + height / 2 }));
    this.top = scene.add.polygon(x, y, points, TOP_COLOR).setRotation(rotation);
    this.top.setName(BLOCK_PART_NAMES.top).setDepth(DEPTHS.top);
    this.follow();
  }

  /** Put the side where the top face stands, with the outline it has at the top's turn. */
  follow(): void {
    const { x, y, rotation } = this.top;
    this.side.setPosition(x, y);
    if (rotation === this.drawnRotation) return;
    this.drawnRotation = rotation;
    this.side.setTo(sweepDown(turn(this.outline, rotation), HEIGHT));
  }
}

/** The outline of a rectangle with rounded corners, clockwise about its center. */
function roundedRectangle(width: number, height: number): Point[] {
  const radius = Math.min(CORNER_RADIUS, MAX_CORNER_PART * Math.min(width, height));
  return [
    { across: -1, down: -1 },
    { across: 1, down: -1 },
    { across: 1, down: 1 },
    { across: -1, down: 1 },
  ].flatMap(({ across, down }, corner) =>
    Array.from({ length: CORNER_PIECES + 1 }, (_, i) => {
      const angle = Math.PI + (corner + i / CORNER_PIECES) * (Math.PI / 2);
      return {
        x: across * (width / 2 - radius) + radius * Math.cos(angle),
        y: down * (height / 2 - radius) + radius * Math.sin(angle),
      };
    })
  );
}

function turn(points: readonly Point[], angle: number): Point[] {
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return points.map(({ x, y }) => ({ x: x * cos - y * sin, y: x * sin + y * cos }));
}

/**
 * The outline of the area a convex shape covers as it slides `distance` down the
 * screen. The edges that face down are taken at the end of the slide, the others
 * at its start, and upright lines join them. `points` go clockwise and are all
 * different.
 */
function sweepDown(points: readonly Point[], distance: number): Point[] {
  const { length } = points;
  const facesDown = points.map((point, i) => points[(i + 1) % length]!.x < point.x);
  return points.flatMap((point, i) => {
    const end = { x: point.x, y: point.y + distance };
    const before = facesDown[(i + length - 1) % length];
    if (before === facesDown[i]) return [before ? end : point];
    return before ? [end, point] : [point, end];
  });
}

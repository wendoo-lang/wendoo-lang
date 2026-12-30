import { WORLD_HEIGHT, WORLD_WIDTH } from "@/brain/world-definition";

/** A place or a way in the world, in world pixels. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** A blob of the ground: the place it wanders about, and its radius when it is round and alone. In world pixels. */
interface Blob extends Point {
  readonly radius: number;
}

const LIGHT_BLOBS: readonly Blob[] = [
  { x: 180, y: 200, radius: 125 },
  { x: 500, y: 250, radius: 135 },
  { x: 840, y: 190, radius: 115 },
  { x: 330, y: 570, radius: 130 },
  { x: 720, y: 590, radius: 140 },
];
const DARK_BLOBS: readonly Blob[] = [
  { x: 160, y: 430, radius: 105 },
  { x: 600, y: 420, radius: 110 },
  { x: 880, y: 430, radius: 100 },
];
/** The blobs of the ground: the light ones, {@link LIGHT_BLOB_COUNT} of them, then the dark ones. */
export const BLOBS = [...LIGHT_BLOBS, ...DARK_BLOBS];
export const LIGHT_BLOB_COUNT = LIGHT_BLOBS.length;
/** Waves a blob moves by: two for each way it wanders, one for its stretch and one for its turn. */
const WAVES_PER_BLOB = 6;
const SHORTEST_PERIOD = 80;
const LONGEST_PERIOD = 170;

/** How the edges of the world push the fields down: by this much at an edge, and e times less each `reach` further in. */
export const EDGE_PUSH = { strength: 5, reach: 0.02 * WORLD_WIDTH };

/** The part after the point of `index` steps along a sequence that spreads evenly between 0 and 1. */
export const spread = (index: number, step: number) => (0.5 + index * step) % 1;

/** Slow wave number `index`, from -1 to 1. Each has its own period and its own start. */
function wave(index: number, seconds: number): number {
  const period = SHORTEST_PERIOD + (LONGEST_PERIOD - SHORTEST_PERIOD) * spread(index, 0.618034);
  return Math.sin(2 * Math.PI * (seconds / period + spread(index, 0.754878)));
}

/** How far blob `index` is from the place it wanders about, in world pixels. */
export function driftOf(index: number, seconds: number): Point {
  const first = index * WAVES_PER_BLOB;
  return {
    x: 50 * wave(first, seconds) + 30 * wave(first + 1, seconds),
    y: 50 * wave(first + 2, seconds) + 30 * wave(first + 3, seconds),
  };
}

/** Where a blob is and the ellipse it is. */
export interface BlobShape {
  readonly center: Point;
  /**
   * The matrix [[a, b], [b, c]] that takes a point of the outline, from the
   * center, to 1. Returned as [a, b, c], in 1 / (world pixels squared).
   */
  readonly matrix: readonly [number, number, number];
  /** Half the width of the ellipse where it is narrowest, in world pixels. */
  readonly narrowest: number;
}

/** Every blob of {@link BLOBS} as it is at a time. */
export function blobShapesAt(seconds: number): BlobShape[] {
  return BLOBS.map(({ x, y, radius }, index) => {
    const drift = driftOf(index, seconds);
    const first = index * WAVES_PER_BLOB;
    const stretch = 1.2 + 0.15 * wave(first + 4, seconds);
    const angle = 0.7 * wave(first + 5, seconds);
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const along = 1 / (radius * stretch) ** 2;
    const across = (stretch / radius) ** 2;
    return {
      center: { x: x + drift.x, y: y + drift.y },
      matrix: [
        along * cos ** 2 + across * sin ** 2,
        (along - across) * cos * sin,
        along * sin ** 2 + across * cos ** 2,
      ],
      narrowest: radius / stretch,
    };
  });
}

/** Most world pixels a blob drifts in a second. */
const MOST_DRIFT = (Math.SQRT2 * (50 + 30) * 2 * Math.PI) / SHORTEST_PERIOD;
/**
 * Most the distance of a point from the center of a blob, measured by its
 * ellipse, changes in a second as that stretches and turns, as a part of it.
 */
const MOST_RESHAPE = 0.05;

/** Sides in world pixels of the largest and the smallest squares of {@link GroundSquares}. Each size is half the one before. */
const LARGEST_SQUARE = 64;
const SMALLEST_SQUARE = 8;

/** Height in world pixels of the rows {@link groundSquaresIn} takes the world in. */
export const ROW_HEIGHT = LARGEST_SQUARE;
export const ROW_COUNT = WORLD_HEIGHT / ROW_HEIGHT;

/** How the tints cover a part of the world: both, one, or an outline may pass through it. */
export const COVERS = ["edge", "light", "dark", "both"] as const;
export type GroundCover = (typeof COVERS)[number];

/**
 * A part of the world in squares, by {@link COVERS}. Each list holds the left, the
 * top and the side of its squares, one after another, in world pixels. A square
 * in none of them has no tint.
 */
export type GroundSquares = Readonly<Record<GroundCover, number[]>>;

/** What is known of a tint in a square. */
type Cover = "none" | "all" | "unsure";

/** What a blob adds to its field at most in a square where it is left out. The sums below leave room for that. */
const NEGLIGIBLE = 0.002;
/** Further in than this from the edges of the world, in world pixels, their push is less than that. */
const PUSHED_WIDTH = 9 * EDGE_PUSH.reach;

/**
 * Find the squares of row `row` of the ground at a time. They hold for `within`
 * seconds before and after it, and an outline stays `clearance` world pixels away
 * from every square that is not in `edge`.
 */
export function groundSquaresIn(row: number, seconds: number, within: number, clearance: number): GroundSquares {
  const squares: GroundSquares = { edge: [], light: [], dark: [], both: [] };
  /** The blobs of `blobs` that count in the square last asked about. */
  let near: BlobShape[] = [];

  /** How the tint of `blobs` covers the square around (`x`, `y`) whose corners are `reach` from there, clearance included. */
  const coverOf = (blobs: readonly BlobShape[], x: number, y: number, reach: number): Cover => {
    let least = 0;
    let most = 0;
    if (Math.min(x, WORLD_WIDTH - x, y, WORLD_HEIGHT - y) - reach < PUSHED_WIDTH) {
      least -= pushAt(x, y, reach);
      most -= pushAt(x, y, -reach);
    }
    near = [];
    for (const blob of blobs) {
      const awayX = x - blob.center.x;
      const awayY = y - blob.center.y;
      const [a, b, c] = blob.matrix;
      const distance = Math.sqrt(a * awayX * awayX + 2 * b * awayX * awayY + c * awayY * awayY);
      const change = (reach + within * MOST_DRIFT) / blob.narrowest + within * MOST_RESHAPE * distance;
      const nearest = Math.max(0, distance - change);
      const mostOfBlob = Math.exp(1 - nearest * nearest);
      if (mostOfBlob < NEGLIGIBLE) continue;
      near.push(blob);
      most += mostOfBlob;
      least += Math.exp(1 - (distance + change) * (distance + change));
    }
    if (least > 1 + BLOBS.length * NEGLIGIBLE) return "all";
    return most < 1 - BLOBS.length * NEGLIGIBLE ? "none" : "unsure";
  };

  const sort = (
    left: number,
    top: number,
    side: number,
    knownLight: Cover,
    knownDark: Cover,
    lightBlobs: readonly BlobShape[],
    darkBlobs: readonly BlobShape[]
  ): void => {
    const x = left + side / 2;
    const y = top + side / 2;
    const reach = side * Math.SQRT1_2 + clearance;
    let light = knownLight;
    let nearLight = lightBlobs;
    if (light === "unsure") {
      light = coverOf(lightBlobs, x, y, reach);
      nearLight = near;
    }
    let dark = knownDark;
    let nearDark = darkBlobs;
    if (dark === "unsure") {
      dark = coverOf(darkBlobs, x, y, reach);
      nearDark = near;
    }
    if (light !== "unsure" && dark !== "unsure") {
      if (light === "all") (dark === "all" ? squares.both : squares.light).push(left, top, side);
      else if (dark === "all") squares.dark.push(left, top, side);
    } else if (side > SMALLEST_SQUARE) {
      const half = side / 2;
      sort(left, top, half, light, dark, nearLight, nearDark);
      sort(left + half, top, half, light, dark, nearLight, nearDark);
      sort(left, top + half, half, light, dark, nearLight, nearDark);
      sort(left + half, top + half, half, light, dark, nearLight, nearDark);
    } else {
      squares.edge.push(left, top, side);
    }
  };

  const blobs = blobShapesAt(seconds);
  const lightBlobs = blobs.slice(0, LIGHT_BLOB_COUNT);
  const darkBlobs = blobs.slice(LIGHT_BLOB_COUNT);
  for (let left = 0; left < WORLD_WIDTH; left += LARGEST_SQUARE) {
    sort(left, row * ROW_HEIGHT, LARGEST_SQUARE, "unsure", "unsure", lightBlobs, darkBlobs);
  }
  return squares;
}

/** The push of the edges of the world at (`x`, `y`), as if each were `nearer` world pixels nearer. */
function pushAt(x: number, y: number, nearer: number): number {
  const by = (distance: number) => Math.exp((nearer - distance) / EDGE_PUSH.reach);
  return EDGE_PUSH.strength * (by(x) + by(WORLD_WIDTH - x) + by(y) + by(WORLD_HEIGHT - y));
}

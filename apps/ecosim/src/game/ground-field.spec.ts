/**
 * The ground is drawn by squares: an outline is worked out only in the squares
 * said to be at an edge, and the others get one color or none. So an outline that
 * passed through another square would be cut off there. The cases compare the
 * squares with the fields themselves, which are sums of `exp(1 - d * d)` over the
 * blobs of a tint, d the distance from the center in radii of the ellipse, less
 * the push of the edges of the world. A tint covers where its sum is over 1.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { WORLD_HEIGHT, WORLD_WIDTH } from "@/brain/world-definition";
import {
  blobShapesAt,
  COVERS,
  EDGE_PUSH,
  type GroundCover,
  groundSquaresIn,
  LIGHT_BLOB_COUNT,
  ROW_COUNT,
} from "./ground-field";

/** Side in world pixels of the smallest squares, which every other one is made up of. */
const CELL = 8;
const COLUMNS = WORLD_WIDTH / CELL;

const HOLD = 0.5;
const CLEARANCE = 1.5;

/** Which tints cover (`x`, `y`) at a time. */
function coverAt(x: number, y: number, seconds: number): GroundCover | "none" {
  const push = [x, WORLD_WIDTH - x, y, WORLD_HEIGHT - y]
    .map((distance) => EDGE_PUSH.strength * Math.exp(-distance / EDGE_PUSH.reach))
    .reduce((sum, each) => sum + each, 0);
  const fields = blobShapesAt(seconds).map(({ center, matrix: [a, b, c] }) => {
    const [dx, dy] = [x - center.x, y - center.y];
    return Math.exp(1 - (a * dx * dx + 2 * b * dx * dy + c * dy * dy));
  });
  const isIn = (blobs: number[]) => blobs.reduce((sum, field) => sum + field, -push) > 1;
  const isLight = isIn(fields.slice(0, LIGHT_BLOB_COUNT));
  const isDark = isIn(fields.slice(LIGHT_BLOB_COUNT));
  return isLight ? (isDark ? "both" : "light") : isDark ? "dark" : "none";
}

/** What is said of each cell of the world, by row and column. Fails where two squares share one. */
function cellsAt(seconds: number): (GroundCover | "none")[] {
  const cells = new Array<GroundCover | "none">((WORLD_HEIGHT / CELL) * COLUMNS).fill("none");
  for (let row = 0; row < ROW_COUNT; row++) {
    const squares = groundSquaresIn(row, seconds, HOLD, CLEARANCE);
    for (const cover of COVERS) {
      const list = squares[cover];
      for (let i = 0; i < list.length; i += 3) {
        const [left, top, side] = list.slice(i, i + 3).map((length) => length / CELL) as [number, number, number];
        for (let y = top; y < top + side; y++) {
          for (let x = left; x < left + side; x++) {
            assert.equal(cells[y * COLUMNS + x], "none", `two squares at ${x}, ${y}`);
            cells[y * COLUMNS + x] = cover;
          }
        }
      }
    }
  }
  return cells;
}

describe("the squares of the ground", () => {
  for (const seconds of [0, 41.3, 137.4, 611.7]) {
    test(`hold every outline of ${seconds} seconds, and of half a second to either side`, () => {
      const cells = cellsAt(seconds);
      for (const [i, cover] of cells.entries()) {
        if (cover === "edge") continue;
        const [left, top] = [(i % COLUMNS) * CELL, Math.floor(i / COLUMNS) * CELL];
        for (const [x, y] of [
          [left - CLEARANCE, top + CELL / 2],
          [left + CELL + CLEARANCE, top + CELL / 2],
          [left + CELL / 2, top - CLEARANCE],
          [left + CELL / 2, top + CELL + CLEARANCE],
        ] as const) {
          for (const time of [seconds - HOLD, seconds, seconds + HOLD]) {
            assert.equal(coverAt(x, y, time), cover, `at ${x}, ${y} after ${time} seconds`);
          }
        }
      }
      // They are worth it only while they are few.
      const share = cells.filter((cover) => cover === "edge").length / cells.length;
      assert.ok(share > 0.1 && share < 0.3, `${share}`);
    });
  }
});

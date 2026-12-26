import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { scrollDistance } from "./scroll-into-scroller";

/** Every case is read against a view that runs from 100 to 300, whose first 80 pixels a long thing may start in. */
const cases: readonly (readonly [string, readonly [number, number], number])[] = [
  ["stands in view already", [120, 280], 0],
  ["fills the view exactly", [100, 300], 0],
  ["is cut off at the end", [250, 350], 50],
  ["is cut off at the start", [40, 140], -60],
  ["is past the end", [500, 600], 300],
  ["is past the start", [-200, -100], -300],
  ["is longer than the view and past the end", [400, 900], 300],
  ["is longer than the view and starts too late in it", [181, 900], 81],
  ["is longer than the view and starts early in it", [180, 900], 0],
  ["is longer than the view with its start scrolled away", [0, 900], -100],
];

describe("how far to scroll for something that", () => {
  for (const [name, [start, end], distance] of cases) {
    test(name, () => assert.equal(scrollDistance({ start, end }, { start: 100, end: 300 }, 80), distance));
  }
});

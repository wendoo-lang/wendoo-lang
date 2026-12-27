import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type AcrossNeed, acrossOffset, scrollDistance } from "./scroll-into-scroller";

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

/** Every case is read against a view 200 long: what is held, where the view stands, and where it goes. */
const acrossCases: readonly (readonly [string, AcrossNeed, readonly [number, number], number, number])[] = [
  ["tiles in view of a view at its start", "whole", [20, 180], 0, 0],
  ["tiles in view of a view scrolled across", "whole", [120, 180], 100, 100],
  ["tiles past the end", "whole", [500, 600], 0, 400],
  ["tiles cut off at the end", "whole", [250, 350], 100, 150],
  ["the next tile of a step just shown", "whole", [350, 450], 150, 250],
  ["tiles before the view that its start shows too", "whole", [20, 120], 300, 0],
  ["tiles before the view that its start does not show", "whole", [150, 250], 300, 150],
  ["tiles longer than the view, past the end", "whole", [300, 700], 0, 300],
  ["tiles longer than the view, shown from the first", "whole", [300, 700], 300, 300],
  ["a rule at the start of a view that never moved", "start", [0, 150], 0, 0],
  ["a longer rule at the start of a view that never moved", "start", [0, 900], 0, 0],
  ["a longer rule of a view scrolled across", "start", [0, 900], 400, 0],
  ["a nested rule whose start is in view of a view scrolled across", "start", [60, 180], 40, 0],
  ["a longer nested rule starting early in the view", "start", [90, 900], 60, 0],
  ["a rule nested too deep for the start of the view", "start", [250, 350], 0, 150],
];

describe("where a view scrolls across to for", () => {
  for (const [name, need, [start, end], offset, goesTo] of acrossCases) {
    test(name, () => assert.equal(acrossOffset({ start, end }, 200, offset, need), goesTo));
  }
});

/**
 * Pins the windows the brain editor stands over the world in. The query is read
 * with the two limits it holds, a rem being 16 px as in a browser left as it comes.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { ROOM_OVER_WORLD_QUERY } from "./use-editor-place";

function matches(width: number, height: number): boolean {
  const limits = /^\(width >= (\d+)rem\) and \(height >= (\d+)px\)$/.exec(ROOM_OVER_WORLD_QUERY);
  assert.ok(limits, "the query is a least width and a least height");
  return width >= Number(limits[1]) * 16 && height >= Number(limits[2]);
}

for (const [width, height, place] of [
  [1440, 900, "over the world"],
  [1024, 768, "over the world"],
  [768, 1024, "over the world"],
  [768, 560, "over the world"],
  [767, 1024, "a dialog"],
  [1440, 559, "a dialog"],
  [390, 844, "a dialog"],
  [844, 390, "a dialog"],
] as const) {
  test(`in a window of ${width} x ${height} the editor is ${place}`, () => {
    assert.equal(matches(width, height), place === "over the world");
  });
}

/**
 * Pins which windows fold the side panel away, and in which the assistant is part of
 * the brain editor. The queries are read with the two limits each holds, a rem being
 * 16 px as in a browser left as it comes.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { ROOM_QUERIES } from "./use-editor-place";

function matches(query: string, width: number, height: number): boolean {
  const limits = /^\(width >= (\d+)rem\) and \(height >= (\d+)px\)$/.exec(query);
  assert.ok(limits, "the query is a least width and a least height");
  return width >= Number(limits[1]) * 16 && height >= Number(limits[2]);
}

for (const [width, height, room] of [
  [1440, 900, "beside"],
  [1120, 560, "beside"],
  [1119, 800, "folded"],
  [1024, 768, "folded"],
  [768, 1024, "folded"],
  [640, 560, "folded"],
  [639, 1024, "tight"],
  [1440, 559, "tight"],
  [390, 844, "tight"],
  [844, 390, "tight"],
] as const) {
  test(`a window of ${width} x ${height} is ${room}`, () => {
    assert.equal(matches(ROOM_QUERIES.beside, width, height), room === "beside");
    assert.equal(matches(ROOM_QUERIES.folded, width, height), room !== "tight");
  });
}

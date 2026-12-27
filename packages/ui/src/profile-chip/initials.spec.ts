import assert from "node:assert/strict";
import { test } from "node:test";
import { initialsOf } from "./initials";

const cases: [string, string][] = [
  ["Ada Lovelace", "AL"],
  ["  ada  king  lovelace ", "AL"],
  ["ada-42", "A"],
  ["(Ada) *Lovelace*", "AL"],
  // Letters outside the Basic Multilingual Plane take two code units each.
  ["\u{10428}da", "\u{10400}"],
  ["--", ""],
];

for (const [name, initials] of cases) {
  test(`"${name}" has the initials "${initials}"`, () => {
    assert.equal(initialsOf(name), initials);
  });
}

/**
 * Pins the decision the editor's history shortcut makes of one press: whether the
 * editor steps its history or leaves the press to the surface holding the
 * keyboard. The same chords step it wherever in the editor the keyboard is, on a
 * marked rule as well.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { decideHistoryShortcut } from "./history-shortcut";
import { decideMarkedRuleKey } from "./page-grid-model";

describe("history shortcut", () => {
  test("Z with the command modifier and no shift undoes", () => {
    assert.equal(decideHistoryShortcut({ key: "z", withCommand: true }), "undo");
    assert.equal(decideHistoryShortcut({ key: "z", withCommand: true, withShift: false }), "undo");
  });

  test("both redo bindings redo", () => {
    assert.equal(decideHistoryShortcut({ key: "z", withCommand: true, withShift: true }), "redo");
    assert.equal(decideHistoryShortcut({ key: "Z", withCommand: true }), "redo");
    assert.equal(decideHistoryShortcut({ key: "y", withCommand: true }), "redo");
  });

  test("the keys without the command modifier take no step", () => {
    for (const key of ["z", "Z", "y"]) {
      assert.equal(decideHistoryShortcut({ key, withCommand: false }), undefined, key);
    }
  });

  test("every other press with the modifier takes no step", () => {
    for (const key of ["a", "c", "x", "v", "Enter", "Escape", "ArrowUp", " "]) {
      assert.equal(decideHistoryShortcut({ key, withCommand: true }), undefined, key);
    }
  });

  test("a marked rule leaves the chords to the history", () => {
    for (const key of ["z", "Z", "y"]) {
      for (const on of ["number", "bar"] as const) {
        assert.equal(decideMarkedRuleKey({ key, withCommand: true }, on), undefined, `${key} on the ${on}`);
      }
    }
  });
});

/**
 * Pins the two decisions behind the editor's history shortcut: which step a press
 * asks for, and whether the element it is pressed on keeps it. The same chords step
 * the editor's history wherever the keyboard is, on a marked rule as well, except in
 * a text field, whose undo is its own.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { decideHistoryShortcut, kEditorHistoryWhenEmptyAttribute, keepsHistoryKeys } from "./history-shortcut";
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

/** A stand-in for the element a key is pressed on, with what the rule reads of it. */
function element(tagName: string, facts: Partial<HTMLInputElement> = {}, attributes: readonly string[] = []) {
  return { tagName, hasAttribute: (name: string) => attributes.includes(name), ...facts } as unknown as EventTarget;
}

describe("who undo and redo belong to", () => {
  test("a text field keeps them, with text in it and without", () => {
    for (const value of ["", "abc"]) {
      assert.equal(keepsHistoryKeys(element("INPUT", { type: "search", value })), true, `search "${value}"`);
      assert.equal(keepsHistoryKeys(element("INPUT", { type: "text", value })), true, `text "${value}"`);
      assert.equal(keepsHistoryKeys(element("INPUT", { type: "number", value })), true, `number "${value}"`);
      assert.equal(keepsHistoryKeys(element("TEXTAREA", { value })), true, `textarea "${value}"`);
    }
    assert.equal(keepsHistoryKeys(element("DIV", { isContentEditable: true })), true);
  });

  test("the tile picker's kind of field keeps them only while it holds text", () => {
    const box = (value: string) => element("INPUT", { type: "text", value }, [kEditorHistoryWhenEmptyAttribute]);
    assert.equal(keepsHistoryKeys(box("abc")), true);
    assert.equal(keepsHistoryKeys(box("")), false);
  });

  test("everything else leaves them to the editor", () => {
    for (const type of ["checkbox", "radio", "range"]) {
      assert.equal(keepsHistoryKeys(element("INPUT", { type, value: "on" })), false, type);
    }
    assert.equal(keepsHistoryKeys(element("BUTTON", { type: "button", value: "" })), false);
    assert.equal(keepsHistoryKeys(element("DIV", { isContentEditable: false })), false);
    assert.equal(keepsHistoryKeys(null), false);
  });
});

/**
 * Pins the one derived value naming the editor's keyboard context: which mode
 * each combination of arming, box and marked rule stands in.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { deriveEditorMode, kEditorModes } from "./editor-mode";

describe("editor mode", () => {
  test("nothing armed and no rule marked is the page's selection", () => {
    assert.equal(deriveEditorMode({}), "grid-selection");
    assert.equal(deriveEditorMode({ ruleIsMarked: false }), "grid-selection");
  });

  test("a marked rule is its own mode", () => {
    assert.equal(deriveEditorMode({ ruleIsMarked: true }), "rule-marked");
  });

  test("an armed picker with its box hidden is picker-armed", () => {
    const mode = deriveEditorMode({ arming: { boxIsShown: false }, ruleIsMarked: true });
    assert.equal(mode, "picker-armed");
  });

  test("an armed picker with its box shown is picker-searching", () => {
    const mode = deriveEditorMode({ arming: { boxIsShown: true } });
    assert.equal(mode, "picker-searching");
  });

  test("an arming decides the mode whether or not a rule is marked", () => {
    const arming = { boxIsShown: true } as const;
    assert.equal(deriveEditorMode({ arming, ruleIsMarked: true }), deriveEditorMode({ arming, ruleIsMarked: false }));
  });

  test("every mode the type names is reachable and listed once", () => {
    const reached = new Set([
      deriveEditorMode({}),
      deriveEditorMode({ ruleIsMarked: true }),
      deriveEditorMode({ arming: { boxIsShown: false } }),
      deriveEditorMode({ arming: { boxIsShown: true } }),
    ]);
    assert.deepEqual([...reached].sort(), [...kEditorModes].sort());
    assert.equal(new Set(kEditorModes).size, kEditorModes.length);
  });
});

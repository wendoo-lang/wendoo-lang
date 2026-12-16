/**
 * Pins the one derived value naming the editor's keyboard context: which mode
 * each combination of arming, box and held rule stands in.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { deriveEditorMode, kEditorModes } from "./editor-mode";

describe("editor mode", () => {
  test("nothing armed and no rule held is the page's selection", () => {
    assert.equal(deriveEditorMode({}), "grid-selection");
    assert.equal(deriveEditorMode({ ruleIsHeld: false }), "grid-selection");
  });

  test("a rule picked up is its own mode", () => {
    assert.equal(deriveEditorMode({ ruleIsHeld: true }), "rule-held");
  });

  test("a tray arming with its box hidden is tray-armed", () => {
    const mode = deriveEditorMode({ arming: { boxIsShown: false }, ruleIsHeld: true });
    assert.equal(mode, "tray-armed");
  });

  test("a tray arming with its box shown is tray-filtering", () => {
    const mode = deriveEditorMode({ arming: { boxIsShown: true } });
    assert.equal(mode, "tray-filtering");
  });

  test("an arming decides the mode whether or not a rule is held", () => {
    const arming = { boxIsShown: true } as const;
    assert.equal(deriveEditorMode({ arming, ruleIsHeld: true }), deriveEditorMode({ arming, ruleIsHeld: false }));
  });

  test("every mode the type names is reachable and listed once", () => {
    const reached = new Set([
      deriveEditorMode({}),
      deriveEditorMode({ ruleIsHeld: true }),
      deriveEditorMode({ arming: { boxIsShown: false } }),
      deriveEditorMode({ arming: { boxIsShown: true } }),
    ]);
    assert.deepEqual([...reached].sort(), [...kEditorModes].sort());
    assert.equal(new Set(kEditorModes).size, kEditorModes.length);
  });
});

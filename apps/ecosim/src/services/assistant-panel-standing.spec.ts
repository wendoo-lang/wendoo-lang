/**
 * Pins when the assistant's panel stands open in the brain editor: by default
 * where a provider is in use as the editor opens, and as the person left it for
 * a brain they opened or closed it for. `opensByPerson` is what the app reports
 * `assistant.open` from and what moves the keyboard into the panel, so only an
 * open the person made may raise it.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  brainKeyOf,
  initialPanelStanding,
  isPanelOpen,
  panelAtBrainChange,
  panelAtEditorOpening,
  panelToggledByPerson,
} from "./assistant-panel-standing";

describe("the assistant panel's standing", () => {
  test("follows whether a provider is in use at each opening of an untouched brain", () => {
    const withProvider = panelAtEditorOpening(initialPanelStanding, true);
    assert.equal(isPanelOpen(withProvider, "a"), true);
    const withoutProvider = panelAtEditorOpening(withProvider, false);
    assert.equal(isPanelOpen(withoutProvider, "a"), false);
    assert.equal(isPanelOpen(panelAtEditorOpening(withoutProvider, true), "a"), true);
  });

  test("a panel the person closed stays closed for that brain alone", () => {
    const closed = panelToggledByPerson(panelAtEditorOpening(initialPanelStanding, true), "a");
    assert.equal(isPanelOpen(closed, "a"), false);
    const reopened = panelAtEditorOpening(closed, true);
    assert.equal(isPanelOpen(reopened, "a"), false);
    assert.equal(isPanelOpen(reopened, "b"), true);
  });

  test("a panel the person opened stays open for that brain alone", () => {
    const opened = panelToggledByPerson(panelAtEditorOpening(initialPanelStanding, false), "a");
    assert.equal(isPanelOpen(opened, "a"), true);
    const reopened = panelAtEditorOpening(opened, false);
    assert.equal(isPanelOpen(reopened, "a"), true);
    assert.equal(isPanelOpen(reopened, "b"), false);
  });

  test("a project and its copy, whose brains share their ids, have standings of their own", () => {
    const original = brainKeyOf("original", "a");
    const closed = panelToggledByPerson(panelAtEditorOpening(initialPanelStanding, true), original);
    assert.equal(isPanelOpen(closed, brainKeyOf("copy", "a")), true);
    assert.equal(isPanelOpen(panelAtEditorOpening(closed, true), original), false);
  });

  // The editor holds no brain while it is closing, so a default that reached
  // that state would open a panel the person had closed.
  test("the default does not open the panel while the editor holds no brain", () => {
    assert.equal(isPanelOpen(panelAtEditorOpening(initialPanelStanding, true), undefined), false);
  });

  test("only an open the person made counts as theirs", () => {
    const byDefault = panelAtEditorOpening(initialPanelStanding, true);
    assert.equal(byDefault.opensByPerson, undefined);
    const closed = panelToggledByPerson(byDefault, "a");
    assert.equal(closed.opensByPerson, undefined);
    const opened = panelToggledByPerson(closed, "a");
    assert.equal(opened.opensByPerson, 1);
    assert.equal(panelToggledByPerson(panelToggledByPerson(opened, "a"), "a").opensByPerson, 2);
  });

  test("the person's count ends with the opening and with the brain it was made in", () => {
    const opened = panelToggledByPerson(panelAtEditorOpening(initialPanelStanding, false), "a");
    assert.equal(panelAtEditorOpening(opened, true).opensByPerson, undefined);
    assert.equal(panelAtBrainChange(opened).opensByPerson, undefined);
    assert.equal(isPanelOpen(panelAtBrainChange(opened), "a"), true);
  });
});

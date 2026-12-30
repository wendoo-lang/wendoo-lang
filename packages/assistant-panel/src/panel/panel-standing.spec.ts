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
  isPanelOpenByDefault,
  panelAtBrainChange,
  panelAtBrainTurn,
  panelAtEditorOpening,
  panelSetByPerson,
} from "./panel-standing";

describe("the assistant panel's standing", () => {
  test("follows whether a provider is in use at each opening of an untouched brain", () => {
    const withProvider = panelAtEditorOpening(initialPanelStanding, true);
    assert.equal(isPanelOpen(withProvider, "a"), true);
    const withoutProvider = panelAtEditorOpening(withProvider, false);
    assert.equal(isPanelOpen(withoutProvider, "a"), false);
    assert.equal(isPanelOpen(panelAtEditorOpening(withoutProvider, true), "a"), true);
  });

  test("a panel the person closed stays closed for that brain alone", () => {
    const closed = panelSetByPerson(panelAtEditorOpening(initialPanelStanding, true), "a", false);
    assert.equal(isPanelOpen(closed, "a"), false);
    const reopened = panelAtEditorOpening(closed, true);
    assert.equal(isPanelOpen(reopened, "a"), false);
    assert.equal(isPanelOpen(reopened, "b"), true);
  });

  test("a panel the person opened stays open for that brain alone", () => {
    const opened = panelSetByPerson(panelAtEditorOpening(initialPanelStanding, false), "a", true);
    assert.equal(isPanelOpen(opened, "a"), true);
    const reopened = panelAtEditorOpening(opened, false);
    assert.equal(isPanelOpen(reopened, "a"), true);
    assert.equal(isPanelOpen(reopened, "b"), false);
  });

  test("a project and its copy, whose brains share their ids, have standings of their own", () => {
    const original = brainKeyOf("original", "a");
    const closed = panelSetByPerson(panelAtEditorOpening(initialPanelStanding, true), original, false);
    assert.equal(isPanelOpen(closed, brainKeyOf("copy", "a")), true);
    assert.equal(isPanelOpen(panelAtEditorOpening(closed, true), original), false);
  });

  test("stays as it is when the open editor turns to another brain, however that one was left", () => {
    const opened = panelSetByPerson(panelAtEditorOpening(initialPanelStanding, false), "a", true);
    assert.equal(isPanelOpen(panelAtBrainTurn(opened, "a", "b"), "b"), true);
    assert.equal(isPanelOpen(panelAtBrainTurn(opened, "b", "a"), "a"), false);

    const byDefault = panelSetByPerson(panelAtEditorOpening(initialPanelStanding, true), "b", false);
    const turned = panelAtBrainTurn(byDefault, "a", "b");
    assert.equal(isPanelOpen(turned, "b"), true);
    assert.equal(isPanelOpenByDefault(turned, "b"), true, "a turn is no open of the person's");
  });

  test("tells a panel open by default from one the person opened, and counts opening the first as an open", () => {
    const byDefault = panelAtEditorOpening(initialPanelStanding, true);
    assert.equal(isPanelOpenByDefault(byDefault, "a"), true);
    const asked = panelSetByPerson(byDefault, "a", true);
    assert.equal(isPanelOpen(asked, "a"), true);
    assert.equal(isPanelOpenByDefault(asked, "a"), false);
    assert.equal(asked.opensByPerson, 1);
    assert.equal(isPanelOpenByDefault(panelAtEditorOpening(initialPanelStanding, false), "a"), false);
  });

  // The editor holds no brain while it is closing, so a default that reached
  // that state would open a panel the person had closed.
  test("the default does not open the panel while the editor holds no brain", () => {
    assert.equal(isPanelOpen(panelAtEditorOpening(initialPanelStanding, true), undefined), false);
  });

  test("only an open the person made counts as theirs", () => {
    const byDefault = panelAtEditorOpening(initialPanelStanding, true);
    assert.equal(byDefault.opensByPerson, undefined);
    const closed = panelSetByPerson(byDefault, "a", false);
    assert.equal(closed.opensByPerson, undefined);
    const opened = panelSetByPerson(closed, "a", true);
    assert.equal(opened.opensByPerson, 1);
    assert.equal(panelSetByPerson(panelSetByPerson(opened, "a", false), "a", true).opensByPerson, 2);
  });

  test("an open made by touch is counted as such, and a close by touch is not", () => {
    const byKey = panelSetByPerson(panelAtEditorOpening(initialPanelStanding, false), "a", true);
    assert.equal(byKey.opensByTouch, 0);
    const closedByTouch = panelSetByPerson(byKey, "a", false, true);
    assert.equal(closedByTouch.opensByTouch, 0);
    const openedByTouch = panelSetByPerson(closedByTouch, "a", true, true);
    assert.deepEqual([openedByTouch.opensByPerson, openedByTouch.opensByTouch], [2, 1]);
    assert.equal(panelAtEditorOpening(openedByTouch, true).opensByTouch, 0);
    assert.equal(panelAtBrainChange(openedByTouch).opensByTouch, 0);
  });

  test("the person's count ends with the opening and with the brain it was made in", () => {
    const opened = panelSetByPerson(panelAtEditorOpening(initialPanelStanding, false), "a", true);
    assert.equal(panelAtEditorOpening(opened, true).opensByPerson, undefined);
    assert.equal(panelAtBrainChange(opened).opensByPerson, undefined);
    assert.equal(isPanelOpen(panelAtBrainChange(opened), "a"), true);
  });
});

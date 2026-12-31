/**
 * Pins the editor in an area of the page: its shape, what Escape does there and in
 * a dialog, where the keyboard is read to be, and which grounds let the page show
 * through. Placing the editor over the area and turning it into a dialog need a
 * browser and are not covered here.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { BrainRulesRegion } from "./BrainRulesRegion";
import { decideEditorEscape, type EscapeEffect, type EscapeFacts } from "./editor-escape";
import { type KeyboardPlace, keyboardPlace, kPressedOutsideAttribute } from "./editor-keyboard";
import { kEditorContentAttribute } from "./editor-return-focus";
import { areaSidePanelPlace, areaWindow } from "./hooks/useEditorShape";
import { kEditorPopupAttribute } from "./rule-elements";
import { kSeeThroughAttribute } from "./rules-region";

describe("the shape of an area", () => {
  const kCases = [
    { width: 1120, height: 900, window: "roomy", panel: "beside" },
    { width: 1023, height: 880, window: "roomy", panel: "below" },
    { width: 1023, height: 600, window: "roomy", panel: "below" },
    { width: 1023, height: 599, window: "roomy", panel: "in-rules-place" },
    { width: 640, height: 560, window: "roomy", panel: "in-rules-place" },
    { width: 639, height: 900, window: "narrow", panel: "below" },
    { width: 390, height: 664, window: "narrow", panel: "below" },
    { width: 320, height: 568, window: "narrow", panel: "in-rules-place" },
    { width: 844, height: 390, window: "low", panel: "in-rules-place" },
    { width: 1120, height: 559, window: "low", panel: "beside" },
    { width: 480, height: 400, window: "low", panel: "in-rules-place" },
  ];
  for (const { width, height, window, panel } of kCases) {
    test(`${width} x ${height} is ${window}, with a side panel ${panel}`, () => {
      assert.equal(areaWindow({ width, height }), window);
      assert.equal(areaSidePanelPlace({ width, height }), panel);
    });
  }
});

describe("Escape", () => {
  const kNothingOpen: EscapeFacts = {
    keyboard: "editor",
    isInNameField: false,
    isInPicker: false,
    pickerIsOpen: false,
    ruleIsMarked: false,
    docsAreOpen: false,
    isBesidePage: false,
    isUnderSurface: false,
    canClose: true,
    closeAsks: false,
  };
  const kCases: readonly { name: string; facts: Partial<EscapeFacts>; dialog: EscapeEffect; area: EscapeEffect }[] = [
    { name: "nothing open", facts: {}, dialog: "close-editor", area: "close-editor" },
    { name: "work to lose", facts: { closeAsks: true }, dialog: "ask-to-discard", area: "ask-to-discard" },
    {
      name: "a name being edited, with all else open",
      facts: { isInNameField: true, pickerIsOpen: true, docsAreOpen: true },
      dialog: "served",
      area: "served",
    },
    {
      name: "the keyboard in the picker",
      facts: { pickerIsOpen: true, isInPicker: true },
      dialog: "served",
      area: "served",
    },
    {
      name: "the picker open, before the documentation",
      facts: { pickerIsOpen: true, docsAreOpen: true },
      dialog: "close-picker",
      area: "close-picker",
    },
    { name: "a marked rule", facts: { ruleIsMarked: true, docsAreOpen: true }, dialog: "served", area: "served" },
    { name: "the documentation open", facts: { docsAreOpen: true }, dialog: "close-docs", area: "close-docs" },
    {
      name: "the keyboard outside, with the documentation and the picker open",
      facts: { keyboard: "outside", pickerIsOpen: true, docsAreOpen: true },
      dialog: "close-docs",
      area: "close-docs",
    },
    // A modal dialog leaves no page to be in, so there it is the editor's key still.
    { name: "the keyboard outside", facts: { keyboard: "outside" }, dialog: "close-editor", area: "leave" },
    {
      name: "the keyboard outside, with the picker open",
      facts: { keyboard: "outside", pickerIsOpen: true },
      dialog: "close-picker",
      area: "leave",
    },
    {
      name: "the keyboard outside, with a rule marked",
      facts: { keyboard: "outside", ruleIsMarked: true },
      dialog: "served",
      area: "leave",
    },
    { name: "the keyboard lost", facts: { keyboard: "nothing" }, dialog: "close-editor", area: "close-editor" },
  ];
  for (const { name, facts, dialog, area } of kCases) {
    test(`with ${name}: ${dialog} in a dialog, ${area} in an area`, () => {
      assert.equal(decideEditorEscape({ ...kNothingOpen, ...facts }), dialog);
      assert.equal(decideEditorEscape({ ...kNothingOpen, ...facts, isBesidePage: true }), area);
    });

    if (area === "ask-to-discard") continue;
    const effect = area === "close-editor" ? "leave" : area;
    test(`with ${name}: ${effect} in an area whose editor never closes`, () => {
      assert.equal(decideEditorEscape({ ...kNothingOpen, ...facts, isBesidePage: true, canClose: false }), effect);
    });
  }
});

describe("Escape under something the host stands over the editor in an area", () => {
  const kUnderSurface: EscapeFacts = {
    keyboard: "outside",
    isInNameField: false,
    isInPicker: false,
    pickerIsOpen: false,
    ruleIsMarked: false,
    docsAreOpen: false,
    isBesidePage: true,
    isUnderSurface: true,
    canClose: true,
    closeAsks: false,
  };
  const kCases: readonly { name: string; facts: Partial<EscapeFacts>; effect: EscapeEffect }[] = [
    { name: "nothing else open", facts: {}, effect: "close-surface" },
    { name: "nothing else open and the keyboard in the rules", facts: { keyboard: "editor" }, effect: "close-surface" },
    { name: "the keyboard lost", facts: { keyboard: "nothing" }, effect: "close-surface" },
    { name: "the documentation open", facts: { docsAreOpen: true }, effect: "close-docs" },
    { name: "the picker open", facts: { pickerIsOpen: true, docsAreOpen: true }, effect: "close-picker" },
    // The rule's own keys and the page's hear nothing from out there.
    { name: "a rule marked", facts: { ruleIsMarked: true, docsAreOpen: true }, effect: "put-rule-back" },
    {
      name: "a rule marked and the keyboard on it",
      facts: { ruleIsMarked: true, keyboard: "editor" },
      effect: "served",
    },
    { name: "a name being edited", facts: { isInNameField: true, keyboard: "editor" }, effect: "served" },
  ];
  for (const { name, facts, effect } of kCases) {
    test(`with ${name}: ${effect}`, () => {
      assert.equal(decideEditorEscape({ ...kUnderSurface, ...facts }), effect);
      assert.equal(decideEditorEscape({ ...kUnderSurface, ...facts, canClose: false }), effect);
    });
  }
});

describe("where the keyboard is", () => {
  /** An element standing inside one that carries `attribute`. */
  const within = (attribute: string) => ({
    closest: (selector: string) => (selector === `[${attribute}]` ? {} : null),
  });
  const kBody = { closest: () => null };
  const kCases: readonly { name: string; active: unknown; pressedOutside?: boolean; place: KeyboardPlace }[] = [
    { name: "in the editor", active: within(kEditorContentAttribute), place: "editor" },
    { name: "in a popup of it", active: within(kEditorPopupAttribute), place: "popup" },
    { name: "on a control of the page", active: { closest: () => null }, place: "outside" },
    { name: "on the body", active: kBody, place: "nothing" },
    { name: "on no element", active: null, place: "nothing" },
    { name: "on the body after a press outside", active: kBody, pressedOutside: true, place: "outside" },
  ];
  for (const { name, active, pressedOutside = false, place } of kCases) {
    test(`${name} reads as ${place}`, () => {
      const doc = {
        activeElement: active,
        body: kBody,
        querySelector: (selector: string) =>
          pressedOutside && selector === `[${kPressedOutsideAttribute}]` ? {} : null,
      };
      assert.equal(keyboardPlace(doc as unknown as Document), place);
    });
  }
});

describe("the rules' region", () => {
  const render = (isSeeThrough: boolean) =>
    renderToStaticMarkup(
      <BrainRulesRegion stand="rules" isSeeThrough={isSeeThrough}>
        {null}
      </BrainRulesRegion>
    );

  test("lets the page show through only where it is asked to, and casts no shadow over it", () => {
    assert.ok(!render(false).includes(kSeeThroughAttribute));
    assert.match(render(false), /box-shadow/);
    assert.ok(render(true).includes(kSeeThroughAttribute));
    assert.doesNotMatch(render(true), /box-shadow/);
  });
});

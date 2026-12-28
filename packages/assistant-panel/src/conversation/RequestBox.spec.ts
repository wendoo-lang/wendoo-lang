/**
 * Pins what a key pressed in the request box does, and which opens of the panel
 * land the keyboard there.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { intentKeyAction, landKeyboardInIntent } from "./RequestBox";

describe("a key pressed in the request box", () => {
  test("plain Enter sends what is typed", () => {
    assert.equal(intentKeyAction("Enter", false, false, "make a heart"), "send");
  });

  test("Shift+Enter falls through to the newline it types", () => {
    assert.equal(intentKeyAction("Enter", true, false, "make a heart"), "pass");
  });

  test("an Enter mid-composition belongs to the composition", () => {
    assert.equal(intentKeyAction("Enter", false, true, "make a heart"), "pass");
  });

  test("Enter over whitespace is swallowed, not sent", () => {
    assert.equal(intentKeyAction("Enter", false, false, "   "), "swallow");
  });

  test("any other key falls through to typing", () => {
    assert.equal(intentKeyAction("a", false, false, "make a heart"), "pass");
  });

  test("Escape leaves the box, whether or not it holds anything", () => {
    assert.equal(intentKeyAction("Escape", false, false, "make a heart"), "leave");
    assert.equal(intentKeyAction("Escape", false, false, ""), "leave");
  });

  test("an Escape mid-composition belongs to the composition", () => {
    assert.equal(intentKeyAction("Escape", false, true, "make a heart"), "pass");
  });
});

/** A box standing in no document, recording every way it was asked to take the keyboard. */
function boxTakingKeyboard(): { box: HTMLTextAreaElement; takes: FocusOptions[] } {
  const takes: FocusOptions[] = [];
  const box = {
    focus: (options?: FocusOptions) => {
      takes.push(options ?? {});
    },
  } as unknown as HTMLTextAreaElement;
  return { box, takes };
}

describe("the keyboard when the panel is opened", () => {
  test("an open the person asked for lands the keyboard in the box, scrolling nothing to do it", () => {
    const { box, takes } = boxTakingKeyboard();

    landKeyboardInIntent(box, 1);

    assert.deepEqual(takes, [{ preventScroll: true }]);
  });

  test("an open the person did not ask for lands the keyboard nowhere", () => {
    const { box, takes } = boxTakingKeyboard();

    landKeyboardInIntent(box, undefined);

    assert.deepEqual(takes, []);
  });
});

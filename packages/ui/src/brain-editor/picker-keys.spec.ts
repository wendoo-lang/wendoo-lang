/**
 * Pins what each key asks of the tile picker, as the table under "Keyboard" in
 * `docs/specs/dial-picker.md` lists it: with a ring standing and after a turn by
 * hand dropped it, on the full dial and over the matches of a search, and from
 * the dial, the search box and the picker's buttons.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type PickerEffect, type PickerFacts, type PickerPress, pickerKeyEffect } from "./picker-keys";

/** A dial of three parts, of three, four and two tiles, with the ring on the first tile. */
const fullDial: PickerFacts = {
  searchIsOpen: false,
  ringed: 0,
  firstWholeTile: 0,
  tileCount: 9,
  partStarts: [0, 3, 7],
  tileIsMarked: true,
};

/** A search that five tiles match. */
const matches: PickerFacts = { ...fullDial, searchIsOpen: true, tileCount: 5, partStarts: [0] };

/** What `key` asks for on the dial, or where `press` says. */
function effectOf(key: string, facts: PickerFacts = fullDial, press: Partial<PickerPress> = {}) {
  return pickerKeyEffect({ key, on: facts.searchIsOpen ? "search" : "dial", withCommand: false, ...press }, facts);
}

const nothing: PickerEffect = { kind: "none" };

describe("moving the ring", () => {
  test("left and right step it along the list, over the bounds of the parts, and stop at both ends", () => {
    assert.deepEqual(effectOf("ArrowRight", { ...fullDial, ringed: 2 }), { kind: "ring", index: 3 });
    assert.deepEqual(effectOf("ArrowLeft", { ...fullDial, ringed: 3 }), { kind: "ring", index: 2 });
    assert.deepEqual(effectOf("ArrowLeft"), nothing);
    assert.deepEqual(effectOf("ArrowRight", { ...fullDial, ringed: 8 }), nothing);
  });

  test("up and down ring the first tile of the part before and after, and turn the dial to it", () => {
    const inSecondPart = { ...fullDial, ringed: 5 };
    assert.deepEqual(effectOf("ArrowDown", inSecondPart), { kind: "ring", index: 7, part: 2 });
    assert.deepEqual(effectOf("ArrowUp", inSecondPart), { kind: "ring", index: 0, part: 0 });
    assert.deepEqual(effectOf("ArrowUp"), nothing);
    assert.deepEqual(effectOf("ArrowDown", { ...fullDial, ringed: 8 }), nothing);
  });

  test("over the matches of a search left and right step it, and up and down do nothing", () => {
    assert.deepEqual(effectOf("ArrowRight", matches), { kind: "ring", index: 1 });
    assert.deepEqual(effectOf("ArrowRight", { ...matches, ringed: 4 }), nothing);
    assert.deepEqual(effectOf("ArrowDown", matches), nothing);
    assert.deepEqual(effectOf("ArrowUp", matches), nothing);
  });

  test("an arrow held with Shift or Alt is left to the text being edited", () => {
    assert.equal(effectOf("ArrowLeft", matches, { withShiftOrAlt: true }), undefined);
  });
});

describe("placing", () => {
  test("Enter places the ringed tile, from the dial and from the search box", () => {
    assert.deepEqual(effectOf("Enter", { ...fullDial, ringed: 4 }), { kind: "place", index: 4 });
    assert.deepEqual(effectOf("Enter", matches), { kind: "place", index: 0 });
  });

  test("a held Enter places one tile alone", () => {
    assert.deepEqual(effectOf("Enter", fullDial, { isRepeat: true }), nothing);
  });

  test("after a turn by hand left, right and Enter ring the first whole tile in view, and place nothing", () => {
    for (const facts of [fullDial, matches]) {
      const turned = { ...facts, ringed: undefined, firstWholeTile: 3 };
      for (const key of ["ArrowLeft", "ArrowRight", "Enter"]) {
        assert.deepEqual(effectOf(key, turned), { kind: "ring", index: 3 }, key);
      }
      assert.deepEqual(effectOf("Enter", { ...turned, ringed: 3 }), { kind: "place", index: 3 });
    }
  });

  test("a dial with no tile rings and places nothing", () => {
    const empty = { ringed: undefined, firstWholeTile: undefined, tileCount: 0, partStarts: [] };
    for (const facts of [fullDial, matches]) {
      for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Enter"]) {
        assert.deepEqual(effectOf(key, { ...facts, ...empty }), nothing, key);
      }
    }
  });
});

describe("going to the other side", () => {
  test("Space on the dial goes there, once for a held key", () => {
    assert.deepEqual(effectOf(" "), { kind: "other-side" });
    assert.deepEqual(effectOf(" ", fullDial, { isRepeat: true }), nothing);
  });

  test("Space is text in the search box and presses the button it is on, held or not", () => {
    for (const isRepeat of [false, true]) {
      assert.equal(effectOf(" ", matches, { isRepeat }), undefined);
      assert.equal(effectOf(" ", fullDial, { on: "button", isRepeat }), undefined);
    }
  });
});

describe("searching", () => {
  test("a character opens the search from the dial and from a button, a symbol and a composed one included", () => {
    for (const key of ["s", "7", "<", "$", "Dead", "Process"]) {
      assert.deepEqual(effectOf(key), { kind: "open-search" }, key);
      assert.deepEqual(effectOf(key, fullDial, { on: "button" }), { kind: "open-search" }, key);
    }
  });

  test("the box edits its own text: characters, Delete, Backspace, Home and End", () => {
    for (const key of ["s", " ", "Dead", "Delete", "Backspace", "Home", "End"]) {
      assert.equal(effectOf(key, matches), undefined, key);
    }
  });

  test("Escape closes the search, and with none open the picker", () => {
    assert.deepEqual(effectOf("Escape", matches), { kind: "close-search" });
    assert.deepEqual(effectOf("Escape"), { kind: "close" });
  });
});

describe("deleting the marked tile", () => {
  test("Delete and Backspace take it out, one tile for a held key", () => {
    for (const key of ["Delete", "Backspace"]) {
      assert.deepEqual(effectOf(key), { kind: "delete-tile" }, key);
      assert.deepEqual(effectOf(key, fullDial, { isRepeat: true }), nothing, key);
    }
  });

  test("with no tile marked they do nothing, and with a search open they delete none", () => {
    assert.deepEqual(effectOf("Delete", { ...fullDial, tileIsMarked: false }), nothing);
    assert.equal(effectOf("Delete", matches, { on: "button" }), undefined);
  });
});

describe("the keys of the editor and the browser", () => {
  test("a command arrow moves the armed rule, whatever holds the keyboard", () => {
    for (const on of ["dial", "search", "button"] as const) {
      const effect = effectOf("ArrowUp", on === "search" ? matches : fullDial, { on, withCommand: true });
      assert.deepEqual(effect, { kind: "move-rule", direction: "up" }, on);
    }
  });

  test("every other command chord, Tab, and a button's own Enter and Space are left alone", () => {
    for (const key of ["Enter", "z", "c", "Backspace"]) {
      assert.equal(effectOf(key, fullDial, { withCommand: true }), undefined, key);
    }
    assert.equal(effectOf("Tab"), undefined);
    for (const key of ["Enter", " "]) assert.equal(effectOf(key, fullDial, { on: "button" }), undefined, key);
  });
});

/**
 * Pins which elements the editor reads as holding the keyboard, and which of
 * them stand in the tile picker. Only three landings count as nowhere -- no
 * element, the document body, and the editor's own dialog container -- and
 * everything else, including a popup a portal renders outside the editor's
 * subtree, is left holding what it has.
 *
 * Both predicates read the live document, so each case installs a stand-in
 * document whose elements they can only tell apart by identity.
 */

import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { kPageGridCellAttribute } from "./page-grid-model";
import { keyboardIsUnheld } from "./page-grid-selection";
import { keyboardIsInTilePicker } from "./TilePicker";

/** A stand-in element: identity, plus the one ancestor lookup the predicate makes. */
interface FakeElement {
  closest(selector: string): FakeElement | null;
}

/** The dialog container the editor's rules stand in. */
const dialogRoot: FakeElement = { closest: () => null };

/** A cell of the page's selection grid, which reports `dialogRoot` as its dialog. */
const gridCell: FakeElement = { closest: () => dialogRoot };

/** The document body. */
const body: FakeElement = { closest: () => null };

/** Content a portal renders outside the editor's subtree, such as a menu or a nested dialog. */
const portaledPopup: FakeElement = { closest: () => null };

/**
 * Make `active` the focused element of a document that renders the page grid
 * when `hasGrid`, and leave it installed for the predicate to read.
 */
function installDocument(active: FakeElement | null, hasGrid = true): void {
  const stand = {
    activeElement: active,
    body,
    querySelector: (selector: string) => (hasGrid && selector === `[${kPageGridCellAttribute}]` ? gridCell : null),
  };
  (globalThis as { document?: unknown }).document = stand;
}

afterEach(() => {
  (globalThis as { document?: unknown }).document = undefined;
});

describe("keyboard hold", () => {
  test("no focused element is nowhere", () => {
    installDocument(null);
    assert.equal(keyboardIsUnheld(), true);
  });

  test("the document body is nowhere", () => {
    installDocument(body);
    assert.equal(keyboardIsUnheld(), true);
  });

  test("the editor's dialog container is nowhere", () => {
    installDocument(dialogRoot);
    assert.equal(keyboardIsUnheld(), true);
  });

  test("a portaled popup holds the keyboard", () => {
    installDocument(portaledPopup);
    assert.equal(keyboardIsUnheld(), false);
  });

  test("a cell of the page's selection grid holds the keyboard", () => {
    installDocument(gridCell);
    assert.equal(keyboardIsUnheld(), false);
  });

  test("an element holds the keyboard while the document renders no page grid", () => {
    installDocument(portaledPopup, false);
    assert.equal(keyboardIsUnheld(), false);
  });
});

describe("the keyboard in the tile picker", () => {
  test("is read from what holds it, which nothing outside the picker is", () => {
    const inPicker: FakeElement = {
      closest: (selector) => (selector === "[data-tile-picker]" ? portaledPopup : null),
    };
    installDocument(inPicker);
    assert.equal(keyboardIsInTilePicker(), true);
    for (const elsewhere of [gridCell, body, null]) {
      installDocument(elsewhere === gridCell ? { closest: () => null } : elsewhere);
      assert.equal(keyboardIsInTilePicker(), false);
    }
  });
});

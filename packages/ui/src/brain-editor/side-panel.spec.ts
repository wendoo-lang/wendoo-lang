/**
 * Pins the editor's side region: when its content is put in, what a closed
 * region does with the space and the keyboard, and how an open one lays out in
 * each of its three places.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { sidePanelIsShown } from "./hooks/useShownSidePanel";
import {
  keyboardIsInOutsidePanel,
  keyboardIsInSidePanel,
  kInRulesPlaceAttribute,
  kOutsidePanelAttribute,
  kSidePanelRegionId,
  sidePanelLayoutClasses,
  sidePanelRegionClasses,
  sidePanelToggleLabel,
  standsSidePanelContent,
} from "./side-panel";
import { kPanelHeight } from "./split";

describe("what the side region holds", () => {
  test("holds nothing until it has stood open", () => {
    assert.equal(standsSidePanelContent(false, false), false);
  });

  test("takes its content in when it opens", () => {
    assert.equal(standsSidePanelContent(true, false), true);
  });

  test("keeps what it holds once it has stood open", () => {
    assert.equal(standsSidePanelContent(false, true), true);
  });
});

describe("the closed side region", () => {
  for (const place of ["beside", "below", "in-rules-place"] as const) {
    test(`is laid out nowhere rather than moved out of view, where an open one stands ${place}`, () => {
      const closed = sidePanelRegionClasses(false, place);
      assert.match(closed, /(^|\s)hidden(\s|$)/);
      assert.doesNotMatch(closed, /translate|opacity|invisible/);
      assert.doesNotMatch(closed, /(^|\s)(flex|absolute|basis-\[\S+|w-80)(\s|$)/);
    });
  }
});

describe("the open side region", () => {
  test("below the rules takes the height it is given, rather than growing with what it holds", () => {
    for (const stand of ["split", "title"] as const) {
      const open = sidePanelRegionClasses(true, "below", stand);
      assert.match(open, /(^|\s)flex(\s|$)/);
      assert.match(open, /(^|\s)grow-0(\s|$)/);
      assert.match(open, /(^|\s)shrink-0(\s|$)/);
    }
    // Between its least height and what leaves the rules theirs.
    assert.match(kPanelHeight, /^clamp\(\d+px, var\(--[\w-]+\), max\(\d+px, 100% - \d+px\)\)$/);
    assert.match(sidePanelLayoutClasses("below"), /(^|\s)flex-col(\s|$)/);
  });

  test("beside the rules takes a column of its own at their side", () => {
    const open = sidePanelRegionClasses(true, "beside");
    assert.match(open, /(^|\s)flex(\s|$)/);
    assert.match(open, /(^|\s)w-80(\s|$)/);
    assert.match(open, /(^|\s)order-first(\s|$)/);
    assert.doesNotMatch(open, /basis-/);
    assert.match(sidePanelLayoutClasses("beside"), /(^|\s)flex-row(\s|$)/);
  });

  test("in the rules' place fills the box it shares with them, which it is placed by", () => {
    const open = sidePanelRegionClasses(true, "in-rules-place");
    assert.match(open, /(^|\s)flex(\s|$)/);
    assert.match(open, /(^|\s)absolute inset-0(\s|$)/);
    assert.match(sidePanelLayoutClasses("in-rules-place"), /(^|\s)relative(\s|$)/);
  });

  test("below the rules covers them where it is given the whole place", () => {
    assert.match(sidePanelRegionClasses(true, "below", "panel"), /(^|\s)absolute inset-0(\s|$)/);
  });

  test("scrolls nothing of its own, and stands in a box that shrinks under what it holds", () => {
    for (const place of ["beside", "below", "in-rules-place"] as const) {
      assert.match(sidePanelRegionClasses(true, place), /(^|\s)overflow-hidden(\s|$)/);
      assert.match(sidePanelLayoutClasses(place), /(^|\s)grow(\s|$)/);
      assert.match(sidePanelLayoutClasses(place), /(^|\s)min-h-0(\s|$)/);
    }
  });
});

describe("which open side region is in sight", () => {
  const byPerson = { isOpen: true, isOpenByDefault: false };
  const byDefault = { isOpen: true, isOpenByDefault: true };

  test("every one, where there is room for the rules as well", () => {
    for (const place of ["beside", "below"] as const) {
      assert.equal(sidePanelIsShown(byDefault, place, undefined), true);
      assert.equal(sidePanelIsShown(byPerson, place, "rules"), true);
    }
  });

  test("in the rules' place, one the person opened and none that is open by default alone", () => {
    assert.equal(sidePanelIsShown(byPerson, "in-rules-place", undefined), true);
    assert.equal(sidePanelIsShown(byDefault, "in-rules-place", undefined), false);
  });

  test("in the rules' place, whichever of the two was settled to hold it, while the region is open", () => {
    assert.equal(sidePanelIsShown(byPerson, "in-rules-place", "rules"), false);
    assert.equal(sidePanelIsShown(byDefault, "in-rules-place", "panel"), true);
    assert.equal(sidePanelIsShown({ isOpen: false, isOpenByDefault: false }, "in-rules-place", "panel"), false);
  });
});

test("ui.css knows a region in the rules' place by the attribute it carries", () => {
  const css = readFileSync(fileURLToPath(new URL("../ui.css", import.meta.url)), "utf8");
  assert.ok(css.includes(`[${kInRulesPlaceAttribute}]`));
});

describe("what the control toggling the side region is called", () => {
  test("carries the name the host gave the region", () => {
    assert.match(sidePanelToggleLabel("Herbivore Brain"), /Herbivore Brain/);
  });

  test("names the region itself when the host named it nothing", () => {
    const generic = sidePanelToggleLabel(undefined);
    assert.equal(generic, sidePanelToggleLabel(""));
    assert.ok(generic.length > 0, "the control is never left unnamed");
  });
});

const regionSource = readFileSync(fileURLToPath(new URL("./BrainEditorSidePanel.tsx", import.meta.url)), "utf8");

describe("the side region and the keyboard", () => {
  test("moves the keyboard nowhere as it opens or closes", () => {
    assert.doesNotMatch(regionSource, /focus/i);
  });

  test("listens for no key of its own", () => {
    assert.doesNotMatch(regionSource, /addEventListener/);
  });
});

test("the keyboard in a panel the host stands outside the editor is told by the attribute it carries", () => {
  const holder = globalThis as { document?: unknown };
  for (const [selector, isIn] of [
    [`[${kOutsidePanelAttribute}]`, true],
    ["main", false],
  ] as const) {
    holder.document = { activeElement: { closest: (asked: string) => (asked === selector ? {} : null) } };
    assert.equal(keyboardIsInOutsidePanel(), isIn);
    assert.equal(keyboardIsInSidePanel(), false);
  }
  holder.document = undefined;
});

describe("the keyboard in the side region", () => {
  /** Stand a document whose focused element sits in the elements `ancestorIds` name, or none has the keyboard. */
  function installDocument(ancestorIds: readonly string[] | undefined): void {
    const activeElement = ancestorIds && {
      closest: (selector: string) => (ancestorIds.some((id) => selector === `#${id}`) ? {} : null),
    };
    (globalThis as { document?: unknown }).document = { activeElement: activeElement ?? null };
  }

  afterEach(() => {
    (globalThis as { document?: unknown }).document = undefined;
  });

  const cases: readonly (readonly [string, readonly string[] | undefined, boolean])[] = [
    ["rests in it on anything it holds", [kSidePanelRegionId], true],
    ["does not on a control elsewhere in the editor", ["header"], false],
    ["does not while nothing holds the keyboard", undefined, false],
  ];
  for (const [name, ancestorIds, isIn] of cases) {
    test(name, () => {
      installDocument(ancestorIds);
      assert.equal(keyboardIsInSidePanel(), isIn);
    });
  }
});

/**
 * The split of the editor's height between the rules and a side panel below them:
 * where its divider can go, what a key and a drag do to it, and what of the two
 * gives way when. How it looks, and that a drag follows a finger, need a browser and
 * are not covered here.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { SidePanelTitleRow } from "./SidePanelTitleRow";
import { kTakesEditorAttribute, kTitleAloneAttribute } from "./side-panel";
import { type DraggedSplit, draggedSplit, kSplitLeast, type SplitFacts, shareAfterKey, splitStand } from "./split";

/** The box of the two on a phone of 390 x 664. */
const kBox = 580;
const { rules, panel } = kSplitLeast;
const kMost = kBox - rules;

describe("a drag of the divider", () => {
  const cases: readonly (readonly [string, number, DraggedSplit])[] = [
    ["goes where it is taken", 300, { stand: "split", share: 300 / kBox }],
    ["stops at the panel's least", panel - 30, { stand: "split", share: panel / kBox }],
    ["stops at the rules' least", kMost + 30, { stand: "split", share: kMost / kBox }],
    ["well past the panel's least leaves its title alone", panel - 80, { stand: "title" }],
    ["well past the rules' least gives the panel the whole place", kMost + 80, { stand: "panel" }],
  ];
  for (const [name, panelHeight, to] of cases) {
    test(name, () => assert.deepEqual(draggedSplit(kBox, panelHeight), to));
  }

  test("asks for no more than the box in one with no room for both leasts", () => {
    const small = rules + panel - 20;
    assert.deepEqual(draggedSplit(small, panel), { stand: "split", share: panel / small });
  });
});

describe("a key on the divider", () => {
  /** The panel's height after `key`, or undefined where it moves nothing. */
  const after = (key: string, panelHeight: number) => {
    const share = shareAfterKey(key, kBox, panelHeight);
    return share === undefined ? undefined : Math.round(share * kBox);
  };

  test("moves it the way the arrow points, up giving the panel more", () => {
    assert.ok(after("ArrowUp", 300)! > 300);
    assert.ok(after("ArrowDown", 300)! < 300);
  });

  test("takes it to the top with Home and to the bottom with End", () => {
    assert.equal(after("Home", 300), kMost);
    assert.equal(after("End", 300), panel);
  });

  test("never takes it past an end", () => {
    assert.equal(after("ArrowUp", kMost - 1), kMost);
    assert.equal(after("ArrowDown", panel + 1), panel);
    assert.equal(after("ArrowUp", kMost), undefined);
    assert.equal(after("ArrowDown", panel), undefined);
  });

  test("brings the rules back from behind a panel that has the whole place, but for the one that asks for more of it", () => {
    assert.equal(after("ArrowUp", kBox), undefined);
    assert.equal(after("ArrowDown", kBox), kMost);
  });

  test("of another kind is left to the page", () => {
    assert.equal(after("Tab", 300), undefined);
  });
});

describe("a panel below the rules", () => {
  const atRest: SplitFacts = { keyboardIsFor: undefined, pickerIsOpen: false, isPanelAlone: false };
  const cases: readonly (readonly [string, Partial<SplitFacts>, ReturnType<typeof splitStand>])[] = [
    ["at rest", {}, "split"],
    ["with the tile picker open", { pickerIsOpen: true }, "title"],
    ["with a keyboard up for it", { keyboardIsFor: "panel" }, "panel"],
    ["with a keyboard up for a name in the header", { keyboardIsFor: "rest" }, "title"],
    ["given the whole place", { isPanelAlone: true }, "panel"],
    // The person cannot have asked for the picker without the rules.
    ["given the whole place, with a keyboard up for a name", { isPanelAlone: true, keyboardIsFor: "rest" }, "title"],
  ];
  for (const [name, facts, stand] of cases) {
    test(`${name} stands as ${stand}`, () => assert.equal(splitStand({ ...atRest, ...facts }), stand));
  }
});

test("ui.css knows what gives way by the attributes the panel's region carries", () => {
  const css = readFileSync(fileURLToPath(new URL("../ui.css", import.meta.url)), "utf8");
  for (const attribute of [kTakesEditorAttribute, kTitleAloneAttribute]) assert.ok(css.includes(`[${attribute}]`));
});

describe("the title row", () => {
  const render = (options: { share?: number; rulesAreAway?: boolean; onPress?: () => void }) =>
    renderToStaticMarkup(
      <SidePanelTitleRow
        label="Panel"
        share={0.5}
        rulesAreAway={false}
        isMovable
        onDrag={() => {}}
        onMoved={() => {}}
        onClose={() => {}}
        controlsRef={() => {}}
        {...options}
      />
    );

  test("is a separator that tells the part of the height the rules have", () => {
    const row = render({ share: 0.7 });
    assert.match(row, /role="separator"[^>]*aria-valuenow="30"/);
    assert.match(render({ share: 0.7, rulesAreAway: true }), /role="separator"[^>]*aria-valuenow="0"/);
    assert.equal(row.match(/<button/g)?.length, 1);
  });

  test("standing alone is a button in place of the separator, beside the one that closes", () => {
    const row = render({ onPress: () => {} });
    assert.doesNotMatch(row, /role="separator"/);
    assert.equal(row.match(/<button/g)?.length, 2);
  });
});

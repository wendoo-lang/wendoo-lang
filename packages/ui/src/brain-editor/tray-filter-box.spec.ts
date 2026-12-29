/**
 * Pins the tray's filter box as an opt-in: a position armed from the tile row
 * opens on its chips, with the box rendered but not shown and the position row
 * standing the control that shows it. Pins with it the on-screen keyboard the
 * box asks for, which follows whether the box is shown, and the keys the closed
 * box serves for the tray: Delete, and Backspace while it holds no text, each of
 * which takes out the marked tile.
 *
 * Structural assertions only: every value asserted here is a marker attribute,
 * an id reference, a state flag, or a class token carrying the box's
 * visibility. Labels and placeholders are display prose and are never asserted.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { BrainServices, IBrainTileDef } from "@wendoo/core/brain";
import { RuleSide } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainCommandHistory, type BrainRuleDef } from "@wendoo/core/brain/model";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { type ArmedTargetController, ArmedTargetProvider, type ArmedTileTarget } from "./ArmedTargetContext";
import { type BrainEditorConfig, BrainEditorProvider } from "./BrainEditorContext";
import { BrainRuleEditor } from "./BrainRuleEditor";
import type { PlacedTile } from "./edit-point";
import { filterBoxInputMode, stripTrayToken } from "./strip-input-model";
import { makeBrain as makeRuleBrain, makeSensor } from "./test-only-rule-fixtures";

let services: BrainServices;

const editorConfig: BrainEditorConfig = {
  dataTypeIcons: new Map(),
  dataTypeNames: new Map(),
  customLiteralTypes: [],
};

before(() => {
  services = __test__createBrainServices();
});

/** A brain whose first rule holds `whenTiles` on its WHEN side. */
function makeBrain(whenTiles: readonly IBrainTileDef[]) {
  return makeRuleBrain(services, whenTiles, []);
}

function renderRuleCard(ruleDef: BrainRuleDef, target: ArmedTileTarget | null): string {
  const controller: ArmedTargetController = {
    target,
    arm: () => {},
    disarm: () => {},
    mode: null,
    reportMode: () => {},
  };
  return renderToStaticMarkup(
    createElement(
      BrainEditorProvider,
      { config: editorConfig },
      createElement(
        ArmedTargetProvider,
        { value: controller },
        createElement(BrainRuleEditor, {
          ruleDef,
          lineNumber: 1,
          ruleCount: 1,
          revision: "",
          commandHistory: new BrainCommandHistory(),
        })
      )
    )
  );
}

/** The target a tap on the tile at `tileIndex` of `side` arms in the tile row. */
function tileTarget(ruleDef: BrainRuleDef, side: RuleSide, tileIndex: number): ArmedTileTarget {
  return {
    ruleDef,
    side,
    mode: "replace",
    tileIndex,
    anchorTileIndex: tileIndex,
    onTileSelected: () => true,
  };
}

/** The target the add-tile control arms at the end of `side`. */
function appendTarget(ruleDef: BrainRuleDef, side: RuleSide): ArmedTileTarget {
  return { ruleDef, side, mode: "append", onTileSelected: () => true };
}

/** How many times `pattern` occurs in `markup`. */
function countOf(markup: string, pattern: string): number {
  return markup.split(pattern).length - 1;
}

/** The opening tag of the control that shows the tray's filter box, or undefined when the panel stands none. */
function searchTag(markup: string): string | undefined {
  return /<button[^>]*data-strip-search=""[^>]*>/.exec(markup)?.[0];
}

/** The value of `attribute` on `tag`, or undefined when the tag does not carry it. */
function attributeOf(tag: string | undefined, attribute: string): string | undefined {
  return tag === undefined ? undefined : new RegExp(`\\s${attribute}="([^"]*)"`).exec(tag)?.[1];
}

/** The class tokens of the element wrapping the tray's filter box. */
function boxWrapperClasses(markup: string): string[] {
  const wrapper = /<div class="([^"]*)"><span[^>]*><input[^>]*data-strip-filter=""/.exec(markup);
  assert.ok(wrapper, "the tray renders its filter box inside a wrapper");
  return wrapper[1].split(" ");
}

/**
 * The on-screen keyboard the filter box asks for, or undefined when it asks for
 * none. Matched without regard to case, HTML attribute names being
 * case-insensitive however the renderer spells them.
 */
function inputModeOf(markup: string): string | undefined {
  const tag = /<input[^>]*data-strip-filter=""[^>]*>/.exec(markup)?.[0];
  return tag === undefined ? undefined : /\sinputmode="([^"]*)"/i.exec(tag)?.[1];
}

describe("the tray's filter box is opt-in", () => {
  test("a position armed on a placed tile stands the control, reporting the box closed", () => {
    const { ruleDef } = makeBrain([makeSensor(services, "tray-box-tile")]);
    const markup = renderRuleCard(ruleDef, tileTarget(ruleDef, RuleSide.When, 0));
    const search = searchTag(markup);
    assert.ok(search, "the position row stands the control");
    assert.equal(attributeOf(search, "aria-expanded"), "false");
  });

  test("a position armed at a side's end stands it too", () => {
    const { ruleDef } = makeBrain([]);
    assert.ok(searchTag(renderRuleCard(ruleDef, appendTarget(ruleDef, RuleSide.When))));
  });

  test("the control names the box it shows", () => {
    const { ruleDef } = makeBrain([makeSensor(services, "tray-box-controls")]);
    const markup = renderRuleCard(ruleDef, tileTarget(ruleDef, RuleSide.When, 0));
    const controls = attributeOf(searchTag(markup), "aria-controls");
    assert.ok(controls, "the control points at the box");
    assert.ok(
      new RegExp(`<input[^>]*\\sid="${controls}"[^>]*data-strip-filter=""`).test(markup),
      "and the box it points at is the tray's"
    );
  });

  test("the box is rendered while it is closed, so the keyboard has somewhere to type", () => {
    const { ruleDef } = makeBrain([makeSensor(services, "tray-box-rendered")]);
    const markup = renderRuleCard(ruleDef, tileTarget(ruleDef, RuleSide.When, 0));
    assert.equal(countOf(markup, 'data-strip-filter=""'), 1);
    assert.ok(boxWrapperClasses(markup).includes("sr-only"), "and it is out of sight until it is shown");
  });

  test("a box out of sight asks for no on-screen keyboard", () => {
    const { ruleDef } = makeBrain([makeSensor(services, "tray-box-inputmode")]);
    const markup = renderRuleCard(ruleDef, tileTarget(ruleDef, RuleSide.When, 0));
    assert.equal(inputModeOf(markup), "none");
  });

  test("the box asks for an on-screen keyboard exactly while it is shown", () => {
    assert.equal(filterBoxInputMode("tray-armed"), "none", "the hidden box asks for none");
    assert.equal(filterBoxInputMode("tray-filtering"), "text", "the shown box asks for a text keyboard");
  });

  test("no armed position stands it, since the panel it belongs to stands nowhere", () => {
    const { ruleDef } = makeBrain([makeSensor(services, "tray-box-unarmed")]);
    assert.equal(searchTag(renderRuleCard(ruleDef, null)), undefined);
  });
});

describe("the closed box serves Delete and Backspace for the tray", () => {
  const element: PlacedTile = { side: RuleSide.When, tileIndex: 1 };

  test("Backspace takes out the marked tile while the box is empty, and edits the text it holds", () => {
    assert.deepEqual(stripTrayToken("Backspace", "tray-armed", element, ""), { kind: "delete-tile", tile: element });
    assert.equal(stripTrayToken("Backspace", "tray-armed", element, "se"), undefined);
    assert.equal(stripTrayToken("Backspace", "tray-filtering", element, ""), undefined);
  });

  test("a held key takes out one tile: its repeats remove nothing", () => {
    for (const key of ["Delete", "Backspace"]) {
      assert.ok(stripTrayToken(key, "tray-armed", element, "", false), key);
      assert.equal(stripTrayToken(key, "tray-armed", element, "", true), undefined, key);
    }
  });

  test("Delete takes out the marked tile", () => {
    assert.deepEqual(stripTrayToken("Delete", "tray-armed", element, ""), { kind: "delete-tile", tile: element });
  });

  test("an open box keeps the key, which edits the text in it", () => {
    assert.equal(stripTrayToken("Delete", "tray-filtering", element, ""), undefined);
  });

  test("every mode but the tray's own leaves the key alone", () => {
    for (const mode of ["grid-selection", "rule-held", "tray-filtering"] as const) {
      assert.equal(stripTrayToken("Delete", mode, element, ""), undefined, `the tray takes Delete in ${mode}`);
    }
  });

  test("a position standing on no placed tile has no tile to take out", () => {
    assert.equal(stripTrayToken("Delete", "tray-armed", undefined, ""), undefined);
  });

  test("every other key is left alone", () => {
    for (const key of ["Enter", "d", " ", "ArrowDown", "Escape"]) {
      assert.equal(stripTrayToken(key, "tray-armed", element, ""), undefined, `the tray takes ${JSON.stringify(key)}`);
    }
  });
});

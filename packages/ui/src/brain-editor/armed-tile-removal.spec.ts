/**
 * Pins the offering's removal control: it stands in the bar at every armed
 * position, takes out the marked tile whichever position of it is armed, and is
 * disabled where the side holds no tile. Pins with it that the control is its
 * own, outside the pivot's set of positions, and stands ahead of the pivot.
 *
 * Structural assertions only: every value asserted here is a role, a marker
 * attribute, or the touch size of the control. Its label is display prose and
 * is never asserted.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { BrainServices, IBrainTileDef } from "@wendoo/core/brain";
import { RuleSide } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainCommandHistory, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { type ArmedTargetController, ArmedTargetProvider, type ArmedTileTarget } from "./ArmedTargetContext";
import { type BrainEditorConfig, BrainEditorProvider } from "./BrainEditorContext";
import { BrainRuleEditor } from "./BrainRuleEditor";
import { makeActuator, makeBrain as makeRuleBrain, makeSensor } from "./test-only-rule-fixtures";

let services: BrainServices;

const editorConfig: BrainEditorConfig = {
  dataTypeIcons: new Map(),
  dataTypeNames: new Map(),
  customLiteralTypes: [],
};

before(() => {
  services = __test__createBrainServices();
});

/** A brain whose first rule holds `whenTiles` and `doTiles`. */
function makeBrain(whenTiles: readonly IBrainTileDef[], doTiles: readonly IBrainTileDef[]) {
  return makeRuleBrain(services, whenTiles, doTiles);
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

/** The target the position pivot arms for the gap before the tile at `tileIndex`, opened on that tile. */
function pivotBeforeTarget(ruleDef: BrainRuleDef, side: RuleSide, tileIndex: number): ArmedTileTarget {
  return {
    ruleDef,
    side,
    mode: "insert",
    tileIndex,
    anchorTileIndex: tileIndex,
    onTileSelected: () => true,
  };
}

/** The target the position pivot arms past the last tile of `side`, opened on that tile. */
function pivotAfterLastTarget(ruleDef: BrainRuleDef, side: RuleSide): ArmedTileTarget {
  return {
    ruleDef,
    side,
    mode: "append",
    anchorTileIndex: ruleDef.side(side).tiles().size() - 1,
    onTileSelected: () => true,
  };
}

/** The target the add-tile button of an empty `side` arms. */
function endTarget(ruleDef: BrainRuleDef, side: RuleSide): ArmedTileTarget {
  return { ruleDef, side, mode: "append", onTileSelected: () => true };
}

/** How many times `pattern` occurs in `markup`. */
function countOf(markup: string, pattern: string): number {
  return markup.split(pattern).length - 1;
}

/** True when the panel stands its removal control and the control can be pressed. */
function offersRemoval(markup: string): boolean {
  const tag = removalTag(markup);
  return tag !== undefined && !tag.includes('disabled=""');
}

/** The opening tag of the removal control, or undefined when no panel stands. */
function removalTag(markup: string): string | undefined {
  return /<button[^>]*data-picker-delete=""[^>]*>/.exec(markup)?.[0];
}

describe("removing the tile the armed position stands on", () => {
  test("a position armed in the tile row offers the removal", () => {
    const { ruleDef } = makeBrain([makeSensor(services, "removal-marked-see")], []);
    const markup = renderRuleCard(ruleDef, tileTarget(ruleDef, RuleSide.When, 0));
    assert.ok(removalTag(markup), "the panel offers the removal");
  });

  test("a side holding no tile stands the removal disabled, and the pivot with it", () => {
    const { ruleDef } = makeBrain([], []);
    for (const side of [RuleSide.When, RuleSide.Do]) {
      const markup = renderRuleCard(ruleDef, endTarget(ruleDef, side));
      assert.ok(removalTag(markup), "the bar keeps the control in its place");
      assert.equal(offersRemoval(markup), false, "with no tile to take out");
      assert.equal(countOf(markup, "data-edit-point-pivot="), 1, "and the pivot stands beside it");
    }
  });

  test("it is a control of its own, outside the pivot's positions", () => {
    const { ruleDef } = makeBrain([makeSensor(services, "removal-not-a-pivot")], []);
    const markup = renderRuleCard(ruleDef, tileTarget(ruleDef, RuleSide.When, 0));
    assert.equal(countOf(markup, "data-edit-point-position="), 3, "the pivot keeps its three positions");
    assert.equal(countOf(removalTag(markup) ?? "", "data-edit-point-position="), 0);
  });

  test("it is rendered before the position pivot", () => {
    const { ruleDef } = makeBrain([makeSensor(services, "removal-before-pivot")], []);
    const markup = renderRuleCard(ruleDef, tileTarget(ruleDef, RuleSide.When, 0));
    const removal = markup.indexOf('data-picker-delete=""');
    const pivot = markup.indexOf("data-edit-point-pivot=");
    assert.ok(removal >= 0, "the panel offers the removal");
    assert.ok(pivot >= 0, "the panel shows the pivot");
    assert.ok(removal < pivot, "the removal stands ahead of the pivot");
  });

  test("every position of the edit point offers the removal of the marked tile", () => {
    const { ruleDef } = makeBrain(
      [makeSensor(services, "removal-gap-see"), makeSensor(services, "removal-gap-hear")],
      []
    );
    for (const target of [
      pivotBeforeTarget(ruleDef, RuleSide.When, 1),
      tileTarget(ruleDef, RuleSide.When, 1),
      pivotAfterLastTarget(ruleDef, RuleSide.When),
    ]) {
      assert.ok(offersRemoval(renderRuleCard(ruleDef, target)), target.mode);
    }
  });

  test("a rule nothing is armed on stands no removal", () => {
    const { ruleDef } = makeBrain([], []);
    assert.equal(removalTag(renderRuleCard(ruleDef, null)), undefined);
  });

  test("the control is finger-sized", () => {
    const { ruleDef } = makeBrain([makeSensor(services, "removal-touch-size")], []);
    const markup = renderRuleCard(ruleDef, tileTarget(ruleDef, RuleSide.When, 0));
    const tokens = /class="([^"]*)"/.exec(removalTag(markup) ?? "")?.[1].split(" ") ?? [];
    assert.ok(tokens.includes("min-h-11"), "the control keeps a touch-sized height");
  });
});

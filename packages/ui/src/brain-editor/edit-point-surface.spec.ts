/**
 * Pins the edit point's rendered surface: the position pivot the strip shows
 * for a target armed on a placed tile from the tile row and shows for no
 * other target, the pivot marking the armed position, each of its segments
 * naming itself so a glyph alone still reads, which of the two controls that
 * row stands for the anchor tile -- its documentation directly, or its menu --
 * and the ring staying on the anchor tile through every position.
 *
 * Structural assertions only: every value asserted here is a role, a state
 * flag, or a marker attribute. Pivot labels are display prose and are never
 * asserted.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { BrainServices, IBrainTileDef } from "@wendoo/core/brain";
import { RuleSide } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainCommandHistory, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef } from "@wendoo/core/brain/tiles";
import { CoreTypeIds } from "@wendoo/core/runtime";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { type ArmedTargetController, ArmedTargetProvider, type ArmedTileTarget } from "./ArmedTargetContext";
import { type BrainEditorConfig, BrainEditorProvider } from "./BrainEditorContext";
import { BrainRuleEditor } from "./BrainRuleEditor";
import {
  makeActuator as makeActuatorTile,
  makeBrain as makeRuleBrain,
  makeSensor as makeSensorTile,
} from "./test-only-rule-fixtures";

let services: BrainServices;

function makeSensor(sensorId: string) {
  return makeSensorTile(services, sensorId);
}

function makeActuator(actuatorId: string) {
  return makeActuatorTile(services, actuatorId);
}

/** A number literal tile, whose menu offers its display format alongside its documentation. */
function makeNumericLiteral(value: number) {
  return new BrainTileLiteralDef(CoreTypeIds.Number, value, {}, services);
}

const editorConfig: BrainEditorConfig = {
  dataTypeIcons: new Map(),
  dataTypeNames: new Map(),
  customLiteralTypes: [],
};

/** A host wiring up tile documentation, which every tile's menu then offers an entry of. */
const documentingConfig: BrainEditorConfig = { ...editorConfig, onTileDocs: () => {} };

/** Marks the control the position row stands to open the anchor tile's menu. */
const kTileMenuControl = "data-strip-tile-menu=";

/** Marks the control the position row stands to open the anchor tile's documentation directly. */
const kTileDocsControl = "data-strip-tile-docs=";

/** A brain whose first rule holds `whenTiles` and `doTiles`. */
function makeBrain(whenTiles: readonly IBrainTileDef[], doTiles: readonly IBrainTileDef[]) {
  return makeRuleBrain(services, whenTiles, doTiles);
}

function renderRuleCard(ruleDef: BrainRuleDef, target?: ArmedTileTarget): string {
  return renderCardWith(editorConfig, ruleDef, target);
}

/** The card as `config` renders it, with `target` armed. */
function renderCardWith(config: BrainEditorConfig, ruleDef: BrainRuleDef, target?: ArmedTileTarget): string {
  const controller: ArmedTargetController = {
    target: target ?? null,
    arm: () => {},
    disarm: () => {},
    mode: null,
    reportMode: () => {},
  };
  return renderToStaticMarkup(
    createElement(
      BrainEditorProvider,
      { config },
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

/** How many times `pattern` occurs in `markup`. */
function countOf(markup: string, pattern: string): number {
  return markup.split(pattern).length - 1;
}

/** The value of `attribute` on the element carrying `marker`. */
function attributeOf(markup: string, marker: string, attribute: string): string | undefined {
  const start = markup.indexOf(marker);
  if (start < 0) return undefined;
  const tagStart = markup.lastIndexOf("<", start);
  const tagEnd = markup.indexOf(">", start);
  return new RegExp(`${attribute}="([^"]+)"`).exec(markup.slice(tagStart, tagEnd))?.[1];
}

/** The opening tags of `markup` carrying `data-edit-point-position`, in document order. */
function pivotTags(markup: string): string[] {
  return [...markup.matchAll(/<button[^>]*data-edit-point-position="[a-z]+"[^>]*>/g)].map((match) => match[0]);
}

before(() => {
  services = __test__createBrainServices();
});

describe("the position pivot", () => {
  test("a target armed on a placed tile shows it", () => {
    const { ruleDef } = makeBrain([makeSensor("pivot-see")], []);
    const target: ArmedTileTarget = {
      ruleDef,
      side: RuleSide.When,
      mode: "replace",
      tileIndex: 0,
      anchorTileIndex: 0,
      onTileSelected: () => true,
    };
    assert.equal(countOf(renderRuleCard(ruleDef, target), "data-edit-point-pivot="), 1);
  });

  test("a target armed from the add-tile button shows none", () => {
    const { ruleDef } = makeBrain([makeSensor("pivot-hear")], []);
    const target: ArmedTileTarget = { ruleDef, side: RuleSide.When, mode: "append", onTileSelected: () => true };
    assert.equal(countOf(renderRuleCard(ruleDef, target), "data-edit-point-pivot="), 0);
  });

  test("it offers all three positions, one of them checked", () => {
    const { ruleDef } = makeBrain([makeSensor("pivot-smell")], []);
    const target: ArmedTileTarget = {
      ruleDef,
      side: RuleSide.When,
      mode: "replace",
      tileIndex: 0,
      anchorTileIndex: 0,
      onTileSelected: () => true,
    };
    const tags = pivotTags(renderRuleCard(ruleDef, target));
    assert.equal(tags.length, 3);
    assert.equal(tags.filter((tag) => tag.includes('aria-pressed="true"')).length, 1);
  });

  test("every position carries an accessible name, which the narrow row's glyph leaves as the only one", () => {
    const { ruleDef } = makeBrain([makeSensor("pivot-named")], []);
    const target: ArmedTileTarget = {
      ruleDef,
      side: RuleSide.When,
      mode: "replace",
      tileIndex: 0,
      anchorTileIndex: 0,
      onTileSelected: () => true,
    };
    const tags = pivotTags(renderRuleCard(ruleDef, target));
    assert.equal(tags.length, 3);
    assert.equal(tags.filter((tag) => /aria-label="[^"]+"/.test(tag)).length, 3);
  });

  test("an insert addressing the anchor reads as the before position", () => {
    const { ruleDef } = makeBrain([makeSensor("pivot-before-a"), makeSensor("pivot-before-b")], []);
    const target: ArmedTileTarget = {
      ruleDef,
      side: RuleSide.When,
      mode: "insert",
      tileIndex: 1,
      anchorTileIndex: 1,
      onTileSelected: () => true,
    };
    assert.equal(
      attributeOf(renderRuleCard(ruleDef, target), "data-edit-point-pivot=", "data-edit-point-pivot"),
      "before"
    );
  });

  test("an append armed on the last tile reads as the after position", () => {
    const { ruleDef } = makeBrain([makeSensor("pivot-after")], []);
    const target: ArmedTileTarget = {
      ruleDef,
      side: RuleSide.When,
      mode: "append",
      anchorTileIndex: 0,
      onTileSelected: () => true,
    };
    const markup = renderRuleCard(ruleDef, target);
    assert.equal(attributeOf(markup, "data-edit-point-pivot=", "data-edit-point-pivot"), "after");
  });

  test("a tile offering only its documentation stands the control opening it, and no menu", () => {
    const { ruleDef } = makeBrain([makeSensor("pivot-menu")], []);
    const target: ArmedTileTarget = {
      ruleDef,
      side: RuleSide.When,
      mode: "replace",
      tileIndex: 0,
      anchorTileIndex: 0,
      onTileSelected: () => true,
    };
    const markup = renderCardWith(documentingConfig, ruleDef, target);
    assert.equal(countOf(markup, kTileDocsControl), 1);
    assert.equal(countOf(markup, kTileMenuControl), 0);
  });

  test("a tile offering more than its documentation stands the menu instead", () => {
    const { ruleDef } = makeBrain([makeNumericLiteral(7)], []);
    const target: ArmedTileTarget = {
      ruleDef,
      side: RuleSide.When,
      mode: "replace",
      tileIndex: 0,
      anchorTileIndex: 0,
      onTileSelected: () => true,
    };
    const markup = renderCardWith(documentingConfig, ruleDef, target);
    assert.equal(countOf(markup, kTileMenuControl), 1);
    assert.equal(countOf(markup, kTileDocsControl), 0);
  });

  test("a tile whose menu offers nothing stands no such control", () => {
    const { ruleDef } = makeBrain([makeSensor("pivot-menu-empty")], []);
    const target: ArmedTileTarget = {
      ruleDef,
      side: RuleSide.When,
      mode: "replace",
      tileIndex: 0,
      anchorTileIndex: 0,
      onTileSelected: () => true,
    };
    const markup = renderRuleCard(ruleDef, target);
    assert.equal(countOf(markup, kTileMenuControl), 0);
    assert.equal(countOf(markup, kTileDocsControl), 0);
  });

  test("a target standing on no placed tile stands none either", () => {
    const { ruleDef } = makeBrain([makeSensor("pivot-menu-append")], []);
    const target: ArmedTileTarget = { ruleDef, side: RuleSide.When, mode: "append", onTileSelected: () => true };
    const markup = renderCardWith(documentingConfig, ruleDef, target);
    assert.equal(countOf(markup, kTileMenuControl), 0);
    assert.equal(countOf(markup, kTileDocsControl), 0);
  });

  test("the anchor tile carries the armed description through the position that appends", () => {
    const { ruleDef } = makeBrain([makeSensor("pivot-anchor")], []);
    const target: ArmedTileTarget = {
      ruleDef,
      side: RuleSide.When,
      mode: "append",
      anchorTileIndex: 0,
      onTileSelected: () => true,
    };
    const markup = renderRuleCard(ruleDef, target);
    const tileTag = /<button[^>]*data-scrollable[^>]*>/.exec(markup)?.[0];
    assert.ok(tileTag, "the card renders the placed tile");
    const describedBy = /aria-describedby="([^"]+)"/.exec(tileTag)?.[1];
    assert.ok(describedBy, "the armed tile names its description");
    assert.equal(countOf(markup, `id="${describedBy}"`), 1);
  });
});

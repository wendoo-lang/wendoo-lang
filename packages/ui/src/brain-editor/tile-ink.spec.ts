/**
 * Pins the label ink the tile surfaces render: a placed tile and a tile of the
 * picker both take their label color from `readableInk` applied to the gradient's
 * dark stop, so a dark tile color gets light text and a light one keeps dark
 * text. Assertions are on the rendered color values, never on label wording.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { BrainServices, IBrainTileDef } from "@wendoo/core/brain";
import { mkOperatorTileId, RuleSide } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { CoreOpId } from "@wendoo/core/runtime";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { contrastRatio, readableInk } from "../lib/color";
import type { ArmedTileTarget } from "./ArmedTargetContext";
import { type BrainEditorConfig, BrainEditorProvider } from "./BrainEditorContext";
import { BrainTile } from "./BrainTile";
import { type StripCandidate, tileCandidateGroup } from "./candidate-strip-model";
import { tileFace } from "./TileFace";
import { PickerSurface } from "./test-only-rule-fixtures";

/** The default tile color the editor falls back to when no visual supplies one. */
const kFallbackTileColor = "#475569";

/** A tile color light enough that dark ink reads better on it. */
const kLightTileColor = "#aa94eb";

let services: BrainServices;

before(() => {
  services = __test__createBrainServices();
});

function coreTile(tileId: string): IBrainTileDef {
  const tileDef = services.edit.tiles.get(tileId);
  assert.ok(tileDef, `core tile not registered: ${tileId}`);
  return tileDef;
}

/** An editor config whose tiles all carry `color` on both rule sides, or none when omitted. */
function configWithTileColor(color?: string): BrainEditorConfig {
  return {
    dataTypeIcons: new Map(),
    dataTypeNames: new Map(),
    customLiteralTypes: [],
    resolveTileVisual: color === undefined ? undefined : () => ({ label: "", colorDef: { when: color, do: color } }),
  };
}

/** Every `color:` declaration in the inline styles of `markup`, in document order. */
function inlineColors(markup: string): string[] {
  return [...markup.matchAll(/(?:^|[;"])color:([^;"]+)/g)].map((match) => match[1].trim());
}

function renderTile(color: string | undefined, tileDef: IBrainTileDef): string {
  return renderToStaticMarkup(
    createElement(
      BrainEditorProvider,
      { config: configWithTileColor(color) },
      createElement(BrainTile, { tileDef, side: RuleSide.When })
    )
  );
}

function candidate(tileDef: IBrainTileDef): StripCandidate {
  return {
    key: tileDef.tileId,
    tileDef,
    label: tileDef.tileId,
    group: tileCandidateGroup(tileDef),
    viaConversion: false,
  };
}

/** An append target on a real rule's WHEN side, the shape the picker is always rendered for. */
function whenAppendTarget(): ArmedTileTarget {
  const brainDef = BrainDef.emptyBrainDef(services);
  const ruleDef = brainDef.pages().get(0).children().get(0) as BrainRuleDef;
  return { ruleDef, side: RuleSide.When, mode: "append", onTileSelected: () => true };
}

function renderPicker(color: string | undefined, tileDef: IBrainTileDef): string {
  return renderToStaticMarkup(
    createElement(
      BrainEditorProvider,
      { config: configWithTileColor(color) },
      createElement(PickerSurface, {
        target: whenAppendTarget(),
        state: {
          sections: [{ key: "operators", group: "operator+controlFlow", entries: [{ candidate: candidate(tileDef) }] }],
        },
      })
    )
  );
}

describe("tile label ink", () => {
  const notTile = () => coreTile(mkOperatorTileId(CoreOpId.Not));

  test("a placed tile on the fallback color renders the ink that color calls for", () => {
    const markup = renderTile(undefined, notTile());
    assert.equal(readableInk(kFallbackTileColor), "#ffffff");
    assert.ok(inlineColors(markup).includes("#ffffff"));
  });

  test("a placed tile on a light color keeps dark ink", () => {
    const markup = renderTile(kLightTileColor, notTile());
    assert.equal(readableInk(kLightTileColor), "#000000");
    assert.ok(inlineColors(markup).includes("#000000"));
    assert.ok(!inlineColors(markup).includes("#ffffff"));
  });

  test("a tile of the picker on the fallback color renders the ink that color calls for", () => {
    const markup = renderPicker(undefined, notTile());
    assert.ok(inlineColors(markup).includes(readableInk(kFallbackTileColor)));
  });

  test("a tile of the picker on a light color keeps dark ink", () => {
    const markup = renderPicker(kLightTileColor, notTile());
    assert.ok(inlineColors(markup).includes(readableInk(kLightTileColor)));
  });

  test("a lit tile stands on a lighter ground, in ink that reads on it", () => {
    for (const color of [kFallbackTileColor, kLightTileColor]) {
      for (const side of [RuleSide.When, RuleSide.Do]) {
        const plain = tileFace(configWithTileColor(color), notTile(), side);
        const lit = tileFace(configWithTileColor(color), notTile(), side, true);
        const ground = String(lit.surface.background);
        assert.ok(contrastRatio(ground, "#000000") > contrastRatio(String(plain.surface.background), "#000000"));
        assert.ok(contrastRatio(lit.labelInk, ground) >= 4.5, `${color} reads on its lit ground`);
        assert.equal(lit.surface.borderColor, plain.surface.borderColor);
        assert.equal(lit.valueFill, plain.valueFill);
      }
    }
  });
});

/**
 * Pins that the label an offered and a placed tile show -- `resolveTileVisualFrom`
 * with no host override -- is core's `tileLabel` in the default locale, for a
 * tile of each kind and for each way a literal is named: by the name a user
 * gave it, by its value, by its value under a display format, and by the label
 * a host authored on it. Pins too the visual category a shaper renders as.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { BrainServices, IBrainTileDef } from "@wendoo/core/brain";
import { LiteralDisplayFormats, mkOperatorTileId, mkVariableTileId } from "@wendoo/core/brain";
import { __test__createBrainServices, __test__mkShaperTileDef } from "@wendoo/core/brain/__test__";
import {
  BrainTileAccessorDef,
  BrainTileLiteralDef,
  BrainTileOutputDef,
  BrainTilePageDef,
  BrainTileVariableDef,
  tileLabel,
} from "@wendoo/core/brain/tiles";
import type { Localizer } from "@wendoo/core/localization";
import { createDefaultLocalizer } from "@wendoo/core/localization";
import { CoreOpId, CoreTypeIds } from "@wendoo/core/runtime";
import { resolveTileVisualFrom, tileVisualCategory } from "./tile-visual-utils";

let services: BrainServices;
let localizer: Localizer;

before(() => {
  services = __test__createBrainServices();
  localizer = createDefaultLocalizer();
});

/** The label `tileDef` shows where the host overrides nothing. */
function shownLabel(tileDef: IBrainTileDef): string {
  return resolveTileVisualFrom(undefined, tileDef).label;
}

function assertReadsAsShown(tileDef: IBrainTileDef): void {
  assert.equal(tileLabel(tileDef, localizer), shownLabel(tileDef), tileDef.tileId);
}

describe("a literal reads as its tile shows it", () => {
  test("a named literal", () => {
    const literal = new BrainTileLiteralDef(CoreTypeIds.Number, 42, { displayName: "answer" }, services);
    assert.equal(shownLabel(literal), literal.displayName);
    assertReadsAsShown(literal);
  });

  test("an unnamed literal", () => {
    const literal = new BrainTileLiteralDef(CoreTypeIds.String, "go left", {}, services);
    assert.equal(shownLabel(literal), literal.value);
    assertReadsAsShown(literal);
  });

  test("a formatted literal", () => {
    const literal = new BrainTileLiteralDef(
      CoreTypeIds.Number,
      0.25,
      { displayFormat: LiteralDisplayFormats.Percent },
      services
    );
    assert.notEqual(shownLabel(literal), literal.valueLabel, "the tile shows the formatted value");
    assertReadsAsShown(literal);
  });

  test("a host literal carrying a metadata label", () => {
    const literal = new BrainTileLiteralDef(
      CoreTypeIds.Number,
      7,
      { valueLabel: "label-host-seven", metadata: { label: "label-host-word" } },
      services
    );
    assert.equal(shownLabel(literal), literal.metadata?.label);
    assertReadsAsShown(literal);
  });
});

describe("the other kinds read as their tiles show them", () => {
  test("a variable, a page, an accessor, an output, and a labelled core tile", () => {
    const operator = services.edit.tiles.get(mkOperatorTileId(CoreOpId.EqualTo));
    assert.ok(operator, "the core equal-to operator is registered");
    const tiles: IBrainTileDef[] = [
      new BrainTileVariableDef(mkVariableTileId("label-var"), "pace", CoreTypeIds.Number, "label-var"),
      new BrainTilePageDef("label-page", "home"),
      new BrainTileAccessorDef("struct:label-probe", "heading", CoreTypeIds.Number),
      new BrainTileOutputDef(CoreTypeIds.Number, "distance"),
      operator,
    ];
    for (const tileDef of tiles) {
      assertReadsAsShown(tileDef);
    }
  });
});

describe("a shaper's tile", () => {
  test("has the action category whatever its domains", () => {
    const bitToBit = __test__mkShaperTileDef("visual.once", { reads: "bit", produces: "bit" });
    const bitToValue = __test__mkShaperTileDef("visual.count", {
      reads: "bit",
      produces: "value",
      outputType: CoreTypeIds.Number,
    });
    assert.equal(tileVisualCategory(bitToBit), "action");
    assert.equal(tileVisualCategory(bitToValue), "action");
  });
});

/**
 * Pins that the label a chip and a placed tile show -- `resolveTileVisualFrom`
 * with no host override -- is core's `tileLabel` in the default locale, for a
 * tile of each kind and for each way a literal is named: by the name a user
 * gave it, by its value, by its value under a display format, and by the label
 * a host authored on it. Pins too the chip category a shaper renders as.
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

/** The label a chip of `tileDef` shows where the host overrides nothing. */
function chipLabel(tileDef: IBrainTileDef): string {
  return resolveTileVisualFrom(undefined, tileDef).label;
}

function assertReadsAsChip(tileDef: IBrainTileDef): void {
  assert.equal(tileLabel(tileDef, localizer), chipLabel(tileDef), tileDef.tileId);
}

describe("a literal reads as its chip does", () => {
  test("a named literal", () => {
    const literal = new BrainTileLiteralDef(CoreTypeIds.Number, 42, { displayName: "answer" }, services);
    assert.equal(chipLabel(literal), literal.displayName);
    assertReadsAsChip(literal);
  });

  test("an unnamed literal", () => {
    const literal = new BrainTileLiteralDef(CoreTypeIds.String, "go left", {}, services);
    assert.equal(chipLabel(literal), literal.value);
    assertReadsAsChip(literal);
  });

  test("a formatted literal", () => {
    const literal = new BrainTileLiteralDef(
      CoreTypeIds.Number,
      0.25,
      { displayFormat: LiteralDisplayFormats.Percent },
      services
    );
    assert.notEqual(chipLabel(literal), literal.valueLabel, "the chip shows the formatted value");
    assertReadsAsChip(literal);
  });

  test("a host literal carrying a metadata label", () => {
    const literal = new BrainTileLiteralDef(
      CoreTypeIds.Number,
      7,
      { valueLabel: "chip-host-seven", metadata: { label: "chip-host-word" } },
      services
    );
    assert.equal(chipLabel(literal), literal.metadata?.label);
    assertReadsAsChip(literal);
  });
});

describe("the other kinds read as their chips do", () => {
  test("a variable, a page, an accessor, an output, and a labelled core tile", () => {
    const operator = services.edit.tiles.get(mkOperatorTileId(CoreOpId.EqualTo));
    assert.ok(operator, "the core equal-to operator is registered");
    const tiles: IBrainTileDef[] = [
      new BrainTileVariableDef(mkVariableTileId("chip-var"), "pace", CoreTypeIds.Number, "chip-var"),
      new BrainTilePageDef("chip-page", "home"),
      new BrainTileAccessorDef("struct:chip-probe", "heading", CoreTypeIds.Number),
      new BrainTileOutputDef(CoreTypeIds.Number, "distance"),
      operator,
    ];
    for (const tileDef of tiles) {
      assertReadsAsChip(tileDef);
    }
  });
});

describe("a shaper's chip", () => {
  test("has the action chip category whatever its domains", () => {
    const bitToBit = __test__mkShaperTileDef("chip.once", { reads: "bit", produces: "bit" });
    const bitToValue = __test__mkShaperTileDef("chip.count", {
      reads: "bit",
      produces: "value",
      outputType: CoreTypeIds.Number,
    });
    assert.equal(tileVisualCategory(bitToBit), "action");
    assert.equal(tileVisualCategory(bitToValue), "action");
  });
});

/**
 * Pins `tileLabel`, the one name a tile goes by on every surface, one case per
 * kind and per step of its order: the authored `metadata.label`, else the
 * tile's own content, else its vocabulary term. Authored labels and vocabulary
 * terms localize under the tile-label context; a page's name, a variable's
 * name, a literal's value and a literal's user-given name are the author's text
 * and read as written. Also pins that the parser names tiles by it.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List } from "@wendoo/core";
import type { BrainServices, IBrainTileDef } from "@wendoo/core/brain";
import {
  CoreControlFlowId,
  CoreLiteralFactoryId,
  CoreVariableFactoryId,
  LiteralDisplayFormats,
  mkControlFlowTileId,
  mkLiteralFactoryTileId,
  mkOperatorTileId,
  mkVariableFactoryTileId,
  mkVariableTileId,
  RuleSide,
  TilePlacement,
} from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { ParseDiagCode, parseRule } from "@wendoo/core/brain/compiler";
import {
  applyDisplayFormat,
  BrainTileAccessorDef,
  BrainTileLiteralDef,
  BrainTileOutputDef,
  BrainTilePageDef,
  BrainTileSensorDef,
  BrainTileVariableDef,
  getCatalogFallbackLabel,
  tileDefaultLabel,
  tileLabel,
} from "@wendoo/core/brain/tiles";
import type { LocaleCatalog, Localizer } from "@wendoo/core/localization";
import { createDefaultLocalizer, createLocalizer, defaultPluralRule } from "@wendoo/core/localization";
import {
  type BrainActionCallSpec,
  bag,
  CoreOpId,
  CoreTypeIds,
  mkActionDescriptor,
  mkCallDef,
  NIL_VALUE,
} from "@wendoo/core/runtime";

let services: BrainServices;
let localizer: Localizer;
let nextFnId = 4700;

before(() => {
  services = __test__createBrainServices();
  localizer = createDefaultLocalizer();
});

/** A boolean sensor with no argument slot, built under a function name unique to this call. */
function makeSensor(
  sensorId: string,
  opts: ConstructorParameters<typeof BrainTileSensorDef>[2] = {}
): BrainTileSensorDef {
  const fnId = nextFnId;
  nextFnId += 1;
  const callSpec: BrainActionCallSpec = bag();
  const fnEntry = services.runtime.functions.register(
    fnId,
    `${sensorId}#${fnId}`,
    false,
    { exec: () => NIL_VALUE },
    mkCallDef(callSpec)
  );
  return new BrainTileSensorDef(sensorId, mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Boolean), opts);
}

/** A localizer whose tile-label context maps each key of `labels` to its value. */
function labelLocalizer(labels: Record<string, string>): Localizer {
  const catalog: LocaleCatalog = {
    locale: "xx",
    pluralRule: defaultPluralRule,
    entries: {},
    contexts: { "tile-label": labels },
  };
  return createLocalizer(catalog);
}

describe("the authored label", () => {
  test("a tile reads as its authored label", () => {
    const tileDef = makeSensor("label-authored", { metadata: { label: "label-authored-word" } });
    assert.equal(tileLabel(tileDef, localizer), tileDef.metadata?.label);
  });

  test("an authored label localizes through the active catalog", () => {
    const tileDef = makeSensor("label-localized", { metadata: { label: "label-localized-word" } });
    assert.equal(tileLabel(tileDef, labelLocalizer({ "label-localized-word": "XX-word" })), "XX-word");
  });

  test("an empty authored label reads as the step after it", () => {
    const tileDef = makeSensor("label.empty", { metadata: { label: "" } });
    assert.equal(tileLabel(tileDef, localizer), getCatalogFallbackLabel(tileDef));
  });

  test("a page reads as its name, which never localizes", () => {
    const page = new BrainTilePageDef("page-label", "home");
    assert.equal(tileLabel(page, localizer), "home");
    assert.equal(tileLabel(page, labelLocalizer({ home: "XX-home" })), "home");
  });

  test("a literal reads as the name a user gave it, which never localizes", () => {
    const named = new BrainTileLiteralDef(CoreTypeIds.Number, 42, { displayName: "answer" }, services);
    assert.equal(tileLabel(named, localizer), named.displayName);
    assert.equal(tileLabel(named, labelLocalizer({ answer: "XX-answer" })), named.displayName);
  });

  test("a host literal's authored label is vocabulary, and localizes", () => {
    const hostLiteral = new BrainTileLiteralDef(
      CoreTypeIds.Number,
      7,
      { valueLabel: "host-seven", metadata: { label: "host-literal-word" } },
      services
    );
    assert.equal(tileLabel(hostLiteral, localizer), hostLiteral.metadata?.label);
    assert.equal(tileLabel(hostLiteral, labelLocalizer({ "host-literal-word": "XX-host" })), "XX-host");
  });
});

describe("the tile's own content", () => {
  test("an unnamed literal reads as its value label", () => {
    const literal = new BrainTileLiteralDef(CoreTypeIds.Number, 42, { valueLabel: "forty-two" }, services);
    assert.equal(tileLabel(literal, localizer), literal.valueLabel);
  });

  test("a literal reads as its value as text where its value label is empty", () => {
    // The enum codec writes a symbol as its value, here empty text, so the
    // literal's value label is empty while its value -- the symbol's key -- is not.
    const blankTypeId = services.runtime.types.addEnumType("TileLabelSpecBlank", {
      atomId: 20000,
      symbols: List.from([{ key: "blank", label: "blank", value: "" }]),
      defaultKey: "blank",
    });
    const literal = new BrainTileLiteralDef(blankTypeId, "blank", {}, services);
    assert.equal(literal.valueLabel, "", "the codec writes the value as empty text");
    assert.equal(tileLabel(literal, localizer), literal.value);
  });

  test("a text literal reads as its raw value", () => {
    const literal = new BrainTileLiteralDef(CoreTypeIds.String, "go left", {}, services);
    assert.equal(tileLabel(literal, localizer), literal.value);
  });

  test("a formatted number literal reads as its value under its display format", () => {
    const literal = new BrainTileLiteralDef(
      CoreTypeIds.Number,
      0.25,
      { displayFormat: LiteralDisplayFormats.Percent },
      services
    );
    assert.equal(tileLabel(literal, localizer), applyDisplayFormat(0.25, LiteralDisplayFormats.Percent));
  });

  test("a literal's value never localizes", () => {
    const literal = new BrainTileLiteralDef(CoreTypeIds.String, "speedy", {}, services);
    assert.equal(tileLabel(literal, labelLocalizer({ speedy: "XX-speedy" })), "speedy");
  });

  test("a variable reads as its own name, which never localizes", () => {
    const variable = new BrainTileVariableDef(mkVariableTileId("speedy"), "speedy", CoreTypeIds.Number, "speedy");
    assert.equal(tileLabel(variable, localizer), variable.varName);
    assert.equal(tileLabel(variable, labelLocalizer({ speedy: "XX-speedy" })), variable.varName);
  });
});

describe("the vocabulary term", () => {
  test("an accessor reads as its field name, which localizes", () => {
    const accessor = new BrainTileAccessorDef("struct:label-probe", "heading", CoreTypeIds.Number);
    assert.equal(tileLabel(accessor, localizer), accessor.fieldName);
    assert.equal(tileLabel(accessor, labelLocalizer({ heading: "XX-heading" })), "XX-heading");
  });

  test("an output reads as its own name", () => {
    const output = new BrainTileOutputDef(CoreTypeIds.Number, "distance");
    assert.equal(tileLabel(output, localizer), output.outputName);
  });

  test("a tile with no label and no content reads as its catalog name", () => {
    const tileDef = makeSensor("label.unlabelled");
    assert.equal(tileLabel(tileDef, localizer), getCatalogFallbackLabel(tileDef));
  });
});

describe("the default label", () => {
  test("is the tile's own content, unlocalized, whatever label it authors", () => {
    const named = new BrainTileLiteralDef(CoreTypeIds.Number, 5, { displayName: "five" }, services);
    assert.equal(tileDefaultLabel(named), named.valueLabel);
    const variable = new BrainTileVariableDef(mkVariableTileId("pace"), "pace", CoreTypeIds.Number, "pace");
    assert.equal(tileDefaultLabel(variable), variable.varName);
  });

  test("is the vocabulary term where the tile has no content of its own", () => {
    const accessor = new BrainTileAccessorDef("struct:label-probe", "bearing", CoreTypeIds.Number);
    assert.equal(tileDefaultLabel(accessor), accessor.fieldName);
    const labelled = makeSensor("label.default", { metadata: { label: "label-default-word" } });
    assert.equal(tileDefaultLabel(labelled), getCatalogFallbackLabel(labelled));
  });
});

/** The registered core tiles of each vocabulary set: operators, parentheses, literal and variable factories. */
function coreVocabularyTiles(): IBrainTileDef[] {
  const tileIds = [
    ...Object.values(CoreOpId).map((opId) => mkOperatorTileId(opId)),
    mkControlFlowTileId(CoreControlFlowId.OpenParen),
    mkControlFlowTileId(CoreControlFlowId.CloseParen),
    mkLiteralFactoryTileId(CoreLiteralFactoryId.Number),
    mkLiteralFactoryTileId(CoreLiteralFactoryId.String),
    mkVariableFactoryTileId(CoreVariableFactoryId.Boolean),
    mkVariableFactoryTileId(CoreVariableFactoryId.Number),
    mkVariableFactoryTileId(CoreVariableFactoryId.String),
  ];
  return tileIds.map((tileId) => services.edit.tiles.get(tileId)).filter((tileDef) => !!tileDef) as IBrainTileDef[];
}

describe("core's vocabulary tiles", () => {
  test("core registers a label for every operator, parenthesis, and literal and variable factory", () => {
    const tiles = coreVocabularyTiles();
    assert.equal(tiles.length, 23);
    const unlabelled = tiles.filter((tileDef) => !tileDef.metadata?.label).map((tileDef) => tileDef.tileId);
    assert.deepEqual(unlabelled, [], `core tiles authoring no label: ${unlabelled.join(", ")}`);
  });

  test("each reads as the label it authors, never as its tile id", () => {
    for (const tileDef of coreVocabularyTiles()) {
      assert.equal(tileLabel(tileDef, localizer), tileDef.metadata?.label, tileDef.tileId);
      assert.notEqual(tileLabel(tileDef, localizer), getCatalogFallbackLabel(tileDef), tileDef.tileId);
    }
  });
});

describe("the parser's messages", () => {
  test("a catalog renames a tile in a message's tileLabel, and leaves a variable's and a literal's name as written", () => {
    const sensor = makeSensor("label-message-sensor", {
      placement: TilePlacement.WhenSide,
      metadata: { label: "label-message-word" },
    });
    const variable = new BrainTileVariableDef(
      mkVariableTileId("label-message-var"),
      "tally",
      CoreTypeIds.Number,
      "tally",
      {
        placement: TilePlacement.WhenSide,
      }
    );
    const literal = new BrainTileLiteralDef(
      CoreTypeIds.Number,
      3,
      { displayName: "three", placement: TilePlacement.WhenSide },
      services
    );
    const translated = labelLocalizer({ "label-message-word": "XX-word", tally: "XX-tally", three: "XX-three" });

    const rule = parseRule(
      List.empty<IBrainTileDef>(),
      List.from<IBrainTileDef>([sensor, variable, literal]),
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      translated
    );
    const diags = rule.doParseResult.diags.toArray().filter((d) => d.code === ParseDiagCode.TilePlacementSideMismatch);

    assert.equal(diags.length, 3);
    const byTile = new Map(diags.map((diag) => [diag.params?.tileId, diag]));
    const expected: readonly [IBrainTileDef, string][] = [
      [sensor, "XX-word"],
      [variable, variable.varName],
      [literal, literal.displayName ?? ""],
    ];
    for (const [tileDef, name] of expected) {
      const diag = byTile.get(tileDef.tileId);
      assert.ok(diag, `a diagnostic names ${tileDef.tileId}`);
      assert.equal(diag.params?.tileLabel, name, tileDef.tileId);
      assert.ok(diag.message.includes(name), `the message names ${tileDef.tileId} as ${name}`);
    }
  });
});

/**
 * Pins the icon a parameter, accessor or factory tile is drawn with, placed in
 * a rule and printed: the one the host's resolver or the tile itself names, else
 * the one the host maps the tile's type to, else the question mark. Each case
 * lists every image the tile draws, so an icon repeated in the corner fails it.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type IBrainTileDef, RuleSide } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  BrainTileAccessorDef,
  BrainTileFactoryDef,
  BrainTileOutputDef,
  BrainTileParameterDef,
} from "@wendoo/core/brain/tiles";
import { CoreTypeIds, mkTypeId, NativeType } from "@wendoo/core/runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { staticAssetUrl } from "../asset-url";
import { type BrainEditorConfig, BrainEditorProvider } from "./BrainEditorContext";
import { BrainPrintView } from "./BrainPrintView";
import { BrainTile } from "./BrainTile";
import { makeBrain } from "./test-only-rule-fixtures";

const kNumberIconUrl = "/icons/number.svg";
const kOwnIconUrl = "/icons/own.svg";
const kHostIconUrl = "/icons/host.svg";
const kQuestionMarkUrl = staticAssetUrl("assets/brain/icons/question_mark.svg");

const kPointTypeId = mkTypeId(NativeType.Struct, "Point");

/** A host mapping the number type to an icon, and no other type. */
const config: BrainEditorConfig = {
  dataTypeIcons: new Map([[CoreTypeIds.Number, kNumberIconUrl]]),
  dataTypeNames: new Map(),
  customLiteralTypes: [],
};

const services = __test__createBrainServices();

const own = { metadata: { label: "own", iconUrl: kOwnIconUrl } };
const parameter = (typeId: string, opts = {}) => new BrainTileParameterDef("spec.parameter", typeId, opts);
const accessor = (typeId: string, opts = {}) => new BrainTileAccessorDef(kPointTypeId, "field", typeId, opts);
const factory = (typeId: string, opts = {}) =>
  new BrainTileFactoryDef("spec.factory", "spec.factory", () => undefined, typeId, opts);

/** The `src` of every image `markup` draws, in order. */
const sources = (markup: string): string[] => [...markup.matchAll(/ src="([^"]*)"/g)].map((match) => match[1]);

/** The images `tileDef` draws placed in a rule. */
function placed(tileDef: IBrainTileDef, host = config): string[] {
  return sources(
    renderToStaticMarkup(
      <BrainEditorProvider config={host}>
        <BrainTile tileDef={tileDef} side={RuleSide.When} placed />
      </BrainEditorProvider>
    )
  );
}

/** The images a printed brain draws whose only tile is `tileDef`. */
function printed(tileDef: IBrainTileDef, host = config): string[] {
  const { brainDef } = makeBrain(services, [tileDef], []);
  return sources(
    renderToStaticMarkup(
      <BrainEditorProvider config={host}>
        <BrainPrintView brainDef={brainDef} />
      </BrainEditorProvider>
    )
  );
}

describe("a parameter tile", () => {
  test("is drawn with its own icon over its type's", () => {
    assert.deepEqual(placed(parameter(CoreTypeIds.Number, own)), [kOwnIconUrl]);
    assert.deepEqual(printed(parameter(CoreTypeIds.Number, own)), [kOwnIconUrl]);
  });

  test("is drawn with the icon the host's resolver names over its type's", () => {
    const host = { ...config, resolveTileVisual: () => ({ label: "host", iconUrl: kHostIconUrl }) };
    assert.deepEqual(placed(parameter(CoreTypeIds.Number), host), [kHostIconUrl]);
    assert.deepEqual(printed(parameter(CoreTypeIds.Number), host), [kHostIconUrl]);
  });

  test("with no icon is drawn with its type's, once", () => {
    assert.deepEqual(placed(parameter(CoreTypeIds.Number)), [kNumberIconUrl]);
    assert.deepEqual(printed(parameter(CoreTypeIds.Number)), [kNumberIconUrl]);
  });

  test("with no icon, of a type with none, is drawn with the question mark", () => {
    assert.deepEqual(placed(parameter(CoreTypeIds.String)), [kQuestionMarkUrl]);
    assert.deepEqual(printed(parameter(CoreTypeIds.String)), [kQuestionMarkUrl]);
  });
});

/** A printed accessor shows its field name in a value box and its type's icon, or its own, in the corner alone. */
describe("an accessor tile", () => {
  test("is drawn with its own icon, its field type's in the corner", () => {
    assert.deepEqual(placed(accessor(CoreTypeIds.Number, own)), [kNumberIconUrl, kOwnIconUrl]);
  });

  test("with no icon is drawn with its field type's, once", () => {
    assert.deepEqual(placed(accessor(CoreTypeIds.Number)), [kNumberIconUrl]);
    assert.deepEqual(printed(accessor(CoreTypeIds.Number)), [kNumberIconUrl]);
  });

  test("with no icon, of a field type with none, is drawn with the question mark", () => {
    assert.deepEqual(placed(accessor(CoreTypeIds.String)), [kQuestionMarkUrl]);
    assert.deepEqual(printed(accessor(CoreTypeIds.String)), [kQuestionMarkUrl]);
  });
});

describe("a factory tile", () => {
  test("is drawn with its own icon over that of the type it makes", () => {
    assert.deepEqual(placed(factory(CoreTypeIds.Number, own)), [kOwnIconUrl]);
    assert.deepEqual(printed(factory(CoreTypeIds.Number, own)), [kOwnIconUrl]);
  });

  test("with no icon is drawn with that of the type it makes, once", () => {
    assert.deepEqual(placed(factory(CoreTypeIds.Number)), [kNumberIconUrl]);
    assert.deepEqual(printed(factory(CoreTypeIds.Number)), [kNumberIconUrl]);
  });

  test("with no icon, making a type with none, is drawn with the question mark", () => {
    assert.deepEqual(placed(factory(CoreTypeIds.String)), [kQuestionMarkUrl]);
    assert.deepEqual(printed(factory(CoreTypeIds.String)), [kQuestionMarkUrl]);
  });
});

describe("an output tile drawn as its own art", () => {
  const host: BrainEditorConfig = {
    ...config,
    resolveTileVisual: () => ({ label: "output", iconUrl: kOwnIconUrl, drawsArt: true }),
  };

  test("of a type with no icon draws its art once", () => {
    const output = new BrainTileOutputDef(CoreTypeIds.String, "output");
    assert.deepEqual(placed(output, host), [kOwnIconUrl]);
    assert.deepEqual(printed(output, host), [kOwnIconUrl]);
  });
});

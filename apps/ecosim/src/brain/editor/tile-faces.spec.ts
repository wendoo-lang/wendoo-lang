/**
 * Pins the face the shared editor draws through this app's own tile visuals:
 * for a tile of user code whose icon is a `/vfs/` reference, that the reference
 * resolves to, and for a tile with no icon, or with a reference that resolves
 * to no file, its type's icon.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { IBrainTileDef } from "@wendoo/core/app";
import { CoreTypeIds, mkTypeId, NativeType } from "@wendoo/core/app";
import { RuleSide } from "@wendoo/core/brain";
import {
  BrainTileAccessorDef,
  BrainTileFactoryDef,
  BrainTileOutputDef,
  BrainTileParameterDef,
} from "@wendoo/core/brain/tiles";
import { type TileFace, tileFace } from "@wendoo/ui/brain-editor/TileFace";
import { ICON_BASE } from "../icon-base";
import { dataTypeIconMap } from "./data-type-icons";
import { createVfsAwareVisualProvider } from "./visual-provider";

const kServedReference = "/vfs/icons/own.svg";
const kServedUrl = "blob:own";
const kGoneReference = "/vfs/icons/gone.svg";

const kNumberIconUrl = dataTypeIconMap.get(CoreTypeIds.Number);
const kQuestionMarkUrl = `${ICON_BASE}/question_mark.svg`;

/** A type of user code, which the app maps to no icon. */
const kUserTypeId = mkTypeId(NativeType.Struct, "spec:/lib.ts::Point");

/** Resolves {@link kServedReference} alone, and returns any other URL unchanged. */
const resolveTileVisual = createVfsAwareVisualProvider((url) => (url === kServedReference ? kServedUrl : url));

function faceOf(tileDef: IBrainTileDef): TileFace {
  const config = {
    dataTypeIcons: dataTypeIconMap,
    dataTypeNames: new Map(),
    customLiteralTypes: [],
    resolveTileVisual,
  };
  return tileFace(config, tileDef, RuleSide.Do);
}

/** Creation options naming `iconUrl`, or no icon. */
const wearing = (iconUrl: string | undefined) => ({ metadata: { label: "spec", iconUrl } });

const parameter = (iconUrl: string | undefined, typeId: string = CoreTypeIds.Number) =>
  new BrainTileParameterDef(`spec.${typeId}`, typeId, wearing(iconUrl));
const accessor = (iconUrl: string | undefined) =>
  new BrainTileAccessorDef(kUserTypeId, "x", CoreTypeIds.Number, wearing(iconUrl));
const factory = (iconUrl: string | undefined) =>
  new BrainTileFactoryDef("spec.factory", "spec.factory", () => undefined, CoreTypeIds.Number, wearing(iconUrl));
const output = (iconUrl: string | undefined, typeId: string = CoreTypeIds.Number) =>
  new BrainTileOutputDef(typeId, "spec", { ...wearing(iconUrl), namespace: "spec" });

describe("a tile of user code with an icon file", () => {
  test("a parameter draws it", () => {
    assert.equal(faceOf(parameter(kServedReference)).iconUrl, kServedUrl);
  });

  test("an accessor draws it, its field type's icon in the corner", () => {
    const face = faceOf(accessor(kServedReference));
    assert.equal(face.iconUrl, kServedUrl);
    assert.equal(face.cornerIconUrl, kNumberIconUrl);
  });

  test("a factory draws it", () => {
    assert.equal(faceOf(factory(kServedReference)).iconUrl, kServedUrl);
  });

  test("an output draws it in place of a framed value, its type's icon in the corner", () => {
    const face = faceOf(output(kServedReference));
    assert.equal(face.showsValue, false);
    assert.equal(face.iconUrl, kServedUrl);
    assert.equal(face.cornerIconUrl, kNumberIconUrl);
  });

  test("an output of a type with no icon draws it once", () => {
    const face = faceOf(output(kServedReference, kUserTypeId));
    assert.equal(face.iconUrl, kServedUrl);
    assert.equal(face.cornerIconUrl, undefined);
  });
});

describe("a tile of user code whose icon file is gone", () => {
  test("a parameter, an accessor and a factory draw their type's icon", () => {
    for (const tileDef of [parameter(kGoneReference), accessor(kGoneReference), factory(kGoneReference)]) {
      const face = faceOf(tileDef);
      assert.equal(face.iconUrl, kNumberIconUrl, tileDef.kind);
      assert.equal(face.cornerIconUrl, undefined, tileDef.kind);
    }
  });

  test("an output shows its framed value, its type's icon in the corner", () => {
    const face = faceOf(output(kGoneReference));
    assert.equal(face.showsValue, true);
    assert.equal(face.cornerIconUrl, kNumberIconUrl);
  });
});

describe("a tile with no icon", () => {
  test("a parameter, an accessor and a factory draw their type's icon, and log no warning", (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    for (const tileDef of [parameter(undefined), accessor(undefined), factory(undefined)]) {
      assert.equal(faceOf(tileDef).iconUrl, kNumberIconUrl, tileDef.kind);
    }
    assert.equal(warn.mock.callCount(), 0);
  });

  test("an output shows its framed value, and logs no warning", (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    const face = faceOf(output(undefined));
    assert.equal(face.showsValue, true);
    assert.equal(face.cornerIconUrl, kNumberIconUrl);
    assert.equal(faceOf(output(undefined, kUserTypeId)).showsValue, true);
    assert.equal(warn.mock.callCount(), 0);
  });

  test("a parameter of a type with no icon draws the question mark, and logs a warning", (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    assert.equal(faceOf(parameter(undefined, kUserTypeId)).iconUrl, kQuestionMarkUrl);
    assert.equal(warn.mock.callCount(), 1);
  });
});

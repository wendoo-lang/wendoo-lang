/**
 * Pins that every docs surface drawing a catalog tile draws a parameter with no
 * icon with the icon the host maps its type to, and a tile with no icon of
 * either kind as that surface draws one: the question mark on a whole tile, no
 * image elsewhere. Pins too that a whole tile drawn as its own art repeats that
 * art in no corner.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type IBrainTileDef, type ITileCatalog, RuleSide } from "@wendoo/core/brain";
import { BrainTileFactoryDef, BrainTileOutputDef, BrainTileParameterDef } from "@wendoo/core/brain/tiles";
import { CoreTypeIds } from "@wendoo/core/runtime";
import { staticAssetUrl } from "@wendoo/ui";
import type { TileVisual } from "@wendoo/ui/brain-editor/types";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DocsPrintView } from "./DocsPrintView";
import { DocsRegistry } from "./DocsRegistry";
import { DocsTileChip, InlineTileIcon } from "./DocsRule";
import { DocsPanelContent, tileEntryVisual } from "./DocsSidebar";
import { DocsSidebarProvider } from "./DocsSidebarContext";

const kNumberIconUrl = "/icons/number.svg";
const kOwnIconUrl = "/icons/own.svg";
const kQuestionMarkUrl = staticAssetUrl("assets/brain/icons/question_mark.svg");

/** Icons the host maps types to: the number type alone. */
const kDataTypeIcons = new Map([[CoreTypeIds.Number, kNumberIconUrl]]);

/** Parameters with no icon: one of the number type, which the host maps to an icon, and one of a type it does not. */
const mapped = new BrainTileParameterDef("spec.mapped", CoreTypeIds.Number);
const unmapped = new BrainTileParameterDef("spec.unmapped", CoreTypeIds.String);

/** The images `element` draws for a host whose catalog and registry hold `tileDef` alone, in order. */
function sources(element: ReactElement, tileDef: IBrainTileDef, resolveTileVisual?: () => TileVisual): string[] {
  const registry = new DocsRegistry();
  registry.register({ tiles: [{ tileId: tileDef.tileId, tags: [], category: "Spec", content: "" }] });
  const tileCatalog = {
    get: (tileId: string) => (tileId === tileDef.tileId ? tileDef : undefined),
  } as unknown as ITileCatalog;
  const markup = renderToStaticMarkup(
    <DocsSidebarProvider
      registry={registry}
      tileCatalog={tileCatalog}
      dataTypeIcons={kDataTypeIcons}
      resolveTileVisual={resolveTileVisual}
    >
      {element}
    </DocsSidebarProvider>
  );
  return [...markup.matchAll(/<img src="([^"]*)"/g)].map((match) => match[1]);
}

describe("a parameter with no icon", () => {
  test("as a tile of an illustrated rule", () => {
    const chip = (tileDef: IBrainTileDef) => sources(<DocsTileChip tileDef={tileDef} side={RuleSide.Do} />, tileDef);
    assert.deepEqual(chip(mapped), [kNumberIconUrl]);
    assert.deepEqual(chip(unmapped), [kQuestionMarkUrl]);
  });

  test("as an inline chip", () => {
    const chip = (tileDef: IBrainTileDef) => sources(<InlineTileIcon tileDef={tileDef} />, tileDef);
    assert.deepEqual(chip(mapped), [kNumberIconUrl]);
    assert.deepEqual(chip(unmapped), []);
  });

  test("as an entry of the sidebar", () => {
    const entryIcon = (tileDef: IBrainTileDef) => {
      const catalog = { get: () => tileDef } as unknown as ITileCatalog;
      return tileEntryVisual(catalog, () => undefined, tileDef.tileId, undefined, kDataTypeIcons).iconUrl;
    };
    assert.equal(entryIcon(mapped), kNumberIconUrl);
    assert.equal(entryIcon(unmapped), undefined);
  });

  test("as an inline chip in print", () => {
    const print = (tileDef: IBrainTileDef) =>
      sources(<DocsPrintView content={`\`tile:${tileDef.tileId}\`\n`} />, tileDef);
    assert.deepEqual(print(mapped), [kNumberIconUrl]);
    assert.deepEqual(print(unmapped), []);
  });

  test("as a tile of a rule in print", () => {
    const print = (tileDef: IBrainTileDef) =>
      sources(
        <DocsPrintView content={`\`\`\`brain\n${JSON.stringify([{ when: [tileDef.tileId], do: [] }])}\n\`\`\`\n`} />,
        tileDef
      );
    assert.deepEqual(print(mapped), [kNumberIconUrl]);
    assert.deepEqual(print(unmapped), []);
  });
});

describe("a factory with no icon", () => {
  test("is listed in the sidebar with the icon of the type it makes", () => {
    const factory = new BrainTileFactoryDef("spec.factory", "spec.factory", () => undefined, CoreTypeIds.Number);
    assert.deepEqual(sources(<DocsPanelContent />, factory), [kNumberIconUrl]);
  });
});

describe("an output drawn as its own art", () => {
  const images = (typeId: string) => {
    const output = new BrainTileOutputDef(typeId, "spec");
    const visual = () => ({ label: "spec", iconUrl: kOwnIconUrl, drawsArt: true });
    return sources(<DocsTileChip tileDef={output} side={RuleSide.Do} />, output, visual);
  };

  test("has its type's icon in the corner, and no corner where its type has none", () => {
    assert.deepEqual(images(CoreTypeIds.Number), [kNumberIconUrl, kOwnIconUrl]);
    assert.deepEqual(images(CoreTypeIds.String), [kOwnIconUrl]);
  });
});

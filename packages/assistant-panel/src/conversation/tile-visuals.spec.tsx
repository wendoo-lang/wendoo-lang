/**
 * Pins the icon a tile's chip is drawn with against the surface a host's editor
 * config gives: a parameter with no icon wears the icon the config maps its type
 * to, and one of a type it maps none to wears no icon.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { IBrainTileDef, ITileCatalog } from "@wendoo/core/brain";
import { BrainTileParameterDef } from "@wendoo/core/brain/tiles";
import { CoreTypeIds } from "@wendoo/core/runtime";
import type { BrainEditorConfig } from "@wendoo/ui/brain-editor/BrainEditorContext";
import { renderToStaticMarkup } from "react-dom/server";
import { TileChip } from "./TileChip";
import { BrainSurfaceProvider, brainSurfaceOf, useTileLooks } from "./tile-visuals";

const kNumberIconUrl = "/icons/number.svg";

const config: BrainEditorConfig = {
  dataTypeIcons: new Map([[CoreTypeIds.Number, kNumberIconUrl]]),
  dataTypeNames: new Map(),
  customLiteralTypes: [],
};

function Chip({ tileId }: { tileId: string }) {
  const look = useTileLooks()(tileId);
  return look && <TileChip tileId={tileId} look={look} />;
}

/** The images the chip of `tileDef` draws, in a document minting it. */
function chipImages(tileDef: IBrainTileDef): string[] {
  const ownCatalog = {
    get: (tileId: string) => (tileId === tileDef.tileId ? tileDef : undefined),
  } as unknown as ITileCatalog;
  const markup = renderToStaticMarkup(
    <BrainSurfaceProvider value={brainSurfaceOf(config, ownCatalog)}>
      <Chip tileId={tileDef.tileId} />
    </BrainSurfaceProvider>
  );
  assert.ok(markup.includes("data-assistant-tile="), markup);
  return [...markup.matchAll(/<img src="([^"]*)"/g)].map((match) => match[1]);
}

describe("the chip of a parameter with no icon", () => {
  test("wears its type's icon, and none where its type has none", () => {
    assert.deepEqual(chipImages(new BrainTileParameterDef("spec.mapped", CoreTypeIds.Number)), [kNumberIconUrl]);
    assert.deepEqual(chipImages(new BrainTileParameterDef("spec.unmapped", CoreTypeIds.String)), []);
  });
});

/**
 * Pins that what the docs draw reads the token contract: the chips
 * documentation prose renders inline take their label ink from it and hold no
 * palette literal of their own, and an illustrated rule card wears the rule
 * card's shadow token. Also pins when an illustrated rule stands on two lines,
 * that each line of it is as tall as the largest tile, and that a sensor is
 * drawn larger than a shaper, how a value tile is drawn whose app has it
 * draw its own art, and that a literal of an app-defined type draws its value.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { type BrainServices, type IBrainTileDef, RuleSide, RuleTriggerMode } from "@wendoo/core/brain";
import { __test__createBrainServices, __test__mkShaperTileDef } from "@wendoo/core/brain/__test__";
import { BrainTileLiteralDef, BrainTileSensorDef } from "@wendoo/core/brain/tiles";
import { bag, CoreTypeIds, mkActionDescriptor, mkCallDef, NIL_VALUE } from "@wendoo/core/runtime";
import type { CustomLiteralType } from "@wendoo/ui/brain-editor/BrainEditorContext";
import { kActionTileSize, kStandardTileSize, kTileRowMinHeight } from "@wendoo/ui/brain-editor/tile-size";
import { renderToStaticMarkup } from "react-dom/server";
import { DocsRuleBlock, DocsTileChip, InlineTileIcon } from "./DocsRule";
import { DocsSidebarProvider } from "./DocsSidebarContext";

const INLINE_INK_TOKEN = "var(--color-brain-inline-ink)";

let services: BrainServices;

before(() => {
  services = __test__createBrainServices();
});

let nextFnId = 5900;

/** A sensor tile with no argument slot, enough for a chip to render. */
function sensorTile(tileId: string): BrainTileSensorDef {
  const fnId = nextFnId;
  nextFnId += 1;
  const fnEntry = services.runtime.functions.register(
    fnId,
    `${tileId}#${fnId}`,
    false,
    { exec: () => NIL_VALUE },
    mkCallDef(bag())
  );
  return new BrainTileSensorDef(tileId, mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Boolean), {
    metadata: { label: tileId },
  });
}

describe("the inline chip a tile reference renders as", () => {
  test("takes its label ink from the token contract", () => {
    const html = renderToStaticMarkup(
      <DocsSidebarProvider>
        <InlineTileIcon tileDef={sensorTile("token-inline-ink")} />
      </DocsSidebarProvider>
    );
    assert.ok(html.includes(INLINE_INK_TOKEN), html);
    assert.ok(!/#e2e8f0/i.test(html), html);
  });
});

describe("an illustrated rule card", () => {
  test("casts the rule card's shadow token", () => {
    const html = renderToStaticMarkup(
      <DocsSidebarProvider>
        <DocsRuleBlock
          rules={[{ trigger: RuleTriggerMode.When, whenTiles: [], doTiles: [], depth: 0, children: [] }]}
        />
      </DocsSidebarProvider>
    );
    assert.ok(html.includes("shadow-(--shadow-brain-rule)"), html);
  });
});

describe("the DO side of an illustrated rule", () => {
  const rowOf = (standalone?: boolean) =>
    renderToStaticMarkup(
      <DocsSidebarProvider>
        <DocsRuleBlock
          rules={[{ trigger: RuleTriggerMode.When, whenTiles: [], doTiles: [], depth: 0, children: [] }]}
          standalone={standalone}
        />
      </DocsSidebarProvider>
    );

  test("goes under the WHEN side only where the rule stands on its own, and each side keeps the height of a row of tiles", () => {
    const beside = rowOf();
    assert.ok(!/\bflex-wrap\b/.test(beside), beside);
    assert.equal(beside.split(kTileRowMinHeight).length - 1, 2, beside);
    const wrapping = rowOf(true);
    assert.ok(/\bflex-wrap\b/.test(wrapping), wrapping);
    assert.equal(wrapping.split(kTileRowMinHeight).length - 1, 2, wrapping);
  });
});

describe("the size a tile is drawn at", () => {
  const chipOf = (tileDef: IBrainTileDef) =>
    renderToStaticMarkup(
      <DocsSidebarProvider>
        <DocsTileChip tileDef={tileDef} side={RuleSide.When} />
      </DocsSidebarProvider>
    );

  test("a sensor takes the larger size, and a shaper the standard one", () => {
    const sensor = chipOf(sensorTile("docs-size-sensor"));
    assert.ok(sensor.includes(kActionTileSize.frame), sensor);
    const shaper = chipOf(__test__mkShaperTileDef("docs-size-shaper", { reads: "bit", produces: "bit" }));
    assert.ok(shaper.includes(kStandardTileSize.frame), shaper);
  });
});

describe("a value tile the app has draw its art", () => {
  const [typeIconUrl, ownIconUrl] = ["/icons/number.svg", "/icons/own.svg"];
  const sourcesOf = (drawsArt: boolean) => {
    const literal = new BrainTileLiteralDef(
      CoreTypeIds.Number,
      7,
      { metadata: { label: "seven", iconUrl: ownIconUrl } },
      services
    );
    const html = renderToStaticMarkup(
      <DocsSidebarProvider
        dataTypeIcons={new Map([[CoreTypeIds.Number, typeIconUrl]])}
        resolveTileVisual={() => ({ label: "seven", iconUrl: ownIconUrl, drawsArt })}
      >
        <DocsTileChip tileDef={literal} side={RuleSide.When} />
      </DocsSidebarProvider>
    );
    return [...html.matchAll(/ src="([^"]*)"/g)].map((match) => match[1]);
  };

  test("has its own icon and its type's in the corner, where another shows its value in a frame", () => {
    assert.deepEqual(sourcesOf(true), [typeIconUrl, ownIconUrl]);
    assert.deepEqual(sourcesOf(false), [typeIconUrl]);
  });
});

describe("a literal of a type the app defines", () => {
  const literal = () => new BrainTileLiteralDef(CoreTypeIds.Number, 7, { metadata: { label: "seven" } }, services);
  const chipOf = (tileDef: IBrainTileDef, customType?: Partial<CustomLiteralType>) =>
    renderToStaticMarkup(
      <DocsSidebarProvider
        customLiteralTypes={
          customType && [
            { typeId: CoreTypeIds.Number, description: "", formatValue: (value) => String(value), ...customType },
          ]
        }
      >
        <DocsTileChip tileDef={tileDef} side={RuleSide.Do} />
      </DocsSidebarProvider>
    );

  test("draws the node its type renders for its value, on the panel color", () => {
    const html = chipOf(literal(), { renderValue: (value) => <i data-drawn={String(value)} /> });
    assert.match(html, /<i data-drawn="7">/);
    assert.ok(html.includes("var(--color-panel)"), html);
    assert.ok(!html.includes("font-math"), html);
  });

  test("shows its value as text where its type renders none, or the app defines no such type", () => {
    for (const html of [chipOf(literal(), { renderValue: () => undefined }), chipOf(literal())]) {
      assert.ok(html.includes("font-math"), html);
      assert.ok(!html.includes("var(--color-panel)"), html);
    }
  });
});

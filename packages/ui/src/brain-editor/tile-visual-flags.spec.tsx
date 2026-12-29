/**
 * Pins what an app turns on for a tile through its visual. `drawsArt`: a value
 * tile draws its own icon as other tiles do, its value type's icon in the
 * corner, where any other value tile draws its value in a frame.
 * `waitsOnlyOnRequest`: an asynchronous action carries no clock badge.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type IBrainTileDef, RuleSide } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainTileActuatorDef, BrainTileLiteralDef, BrainTileModifierDef } from "@wendoo/core/brain/tiles";
import { bag, CoreTypeIds, mkCallDef } from "@wendoo/core/runtime";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { type BrainEditorConfig, BrainEditorProvider } from "./BrainEditorContext";
import { BrainPrintView } from "./BrainPrintView";
import { BrainTile } from "./BrainTile";
import { TileDial } from "./TileDial";
import { kTileCornerIconAttribute, kTileValueFrameAttribute } from "./TileFace";
import { makeBrain } from "./test-only-rule-fixtures";
import { dialLayout } from "./tile-dial-geometry";
import { tileCandidateGroup } from "./tile-offering-model";
import type { TileVisual } from "./types";

const kTypeIconUrl = "/icons/number.svg";
const kOwnIconUrl = "/icons/own.svg";

const services = __test__createBrainServices();
const literal = (value: number) =>
  new BrainTileLiteralDef(CoreTypeIds.Number, value, { metadata: { label: "n", iconUrl: kOwnIconUrl } }, services);
const [framed, drawn] = [literal(1), literal(2)];

/** `element` in an editor whose app adds `flags` to the visual of `flagged`. */
function render(element: ReactElement, flagged: IBrainTileDef, flags: Partial<TileVisual>): string {
  const config: BrainEditorConfig = {
    dataTypeIcons: new Map([[CoreTypeIds.Number, kTypeIconUrl]]),
    dataTypeNames: new Map(),
    customLiteralTypes: [],
    resolveTileVisual: (tileDef) =>
      ({ ...tileDef.metadata, ...(tileDef.tileId === flagged.tileId && flags) }) as TileVisual,
  };
  return renderToStaticMarkup(<BrainEditorProvider config={config}>{element}</BrainEditorProvider>);
}

/** The images `markup` draws, in order. */
const sources = (markup: string): string[] => [...markup.matchAll(/ src="([^"]*)"/g)].map((match) => match[1]);

const placed = (tileDef: IBrainTileDef, flags: Partial<TileVisual> = {}): string =>
  render(<BrainTile tileDef={tileDef} side={RuleSide.When} placed />, tileDef, flags);

describe("a value tile the app has draw its art", () => {
  test("in the editor has its own icon over its label, its type's icon in the corner and no frame", () => {
    const art = placed(drawn, { drawsArt: true });
    assert.deepEqual(sources(art), [kTypeIconUrl, kOwnIconUrl]);
    assert.ok(art.includes(kTileCornerIconAttribute));
    assert.ok(!art.includes(kTileValueFrameAttribute));

    const value = placed(framed);
    assert.deepEqual(sources(value), [kTypeIconUrl]);
    assert.ok(value.includes(kTileValueFrameAttribute));
  });

  test("in the editor is as wide as a tile with an icon", () => {
    const modifier = new BrainTileModifierDef("spec.art", { metadata: { label: "n", iconUrl: kOwnIconUrl } });
    const classes = (markup: string) => markup.match(/<button[^>]* class="([^"]*)"/)?.[1];
    assert.ok(classes(placed(modifier)));
    assert.equal(classes(placed(drawn, { drawsArt: true })), classes(placed(modifier)));
  });

  test("on the dial is drawn the same", () => {
    const entries = [framed, drawn].map((tileDef) => ({
      candidate: { key: tileDef.tileId, tileDef, label: "n", group: tileCandidateGroup(tileDef), viaConversion: false },
    }));
    const dial = (
      <TileDial
        id="dial"
        layout={dialLayout(390, 760)}
        parts={[{ key: "all", entries }]}
        side={RuleSide.When}
        onChoose={() => {}}
        onTurnedByHand={() => {}}
      />
    );
    const markup = render(dial, drawn, { drawsArt: true });
    assert.deepEqual(sources(markup), [kTypeIconUrl, kTypeIconUrl, kOwnIconUrl]);
    assert.equal(markup.split(`${kTileValueFrameAttribute}=`).length - 1, 1);
  });

  test("in print is drawn the same", () => {
    const { brainDef } = makeBrain(services, [framed, drawn], []);
    const markup = render(<BrainPrintView brainDef={brainDef} />, drawn, { drawsArt: true });
    assert.deepEqual(sources(markup), [kTypeIconUrl, kTypeIconUrl, kOwnIconUrl]);
    assert.equal(markup.split('class="brain-print-tile-value"').length - 1, 1);
  });
});

describe("the clock badge", () => {
  test("stands on an asynchronous action, but for one that waits only on request", () => {
    const key = "spec.async";
    const action = new BrainTileActuatorDef(key, { key, kind: "actuator", callDef: mkCallDef(bag()), isAsync: true });
    const hasBadge = (markup: string) => markup.includes("bg-brain-timed");
    assert.ok(hasBadge(placed(action)));
    assert.ok(!hasBadge(placed(action, { waitsOnlyOnRequest: true })));
  });
});

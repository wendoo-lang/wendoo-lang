/**
 * Pins which tiles stand larger in a rule: a sensor and an actuator, never a
 * shaper, though all three are calls. The printed brain draws each tile at the
 * scale of its size. No length is pinned.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { IBrainTileDef } from "@wendoo/core/brain";
import { __test__createBrainServices, __test__mkShaperTileDef } from "@wendoo/core/brain/__test__";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BrainEditorProvider } from "./BrainEditorContext";
import { BrainPrintView } from "./BrainPrintView";
import { makeActuator, makeBrain, makeSensor } from "./test-only-rule-fixtures";
import { kActionTileSize, kStandardTileSize, placedTileSize } from "./tile-size";

const services = __test__createBrainServices();
const sensor = makeSensor(services, "size-sensor");
const actuator = makeActuator(services, "size-actuator");
const shaper = __test__mkShaperTileDef("size-shaper", { reads: "bit", produces: "bit" });

test("a sensor and an actuator stand larger than a shaper", () => {
  assert.ok(kActionTileSize.scale > kStandardTileSize.scale);
  assert.equal(placedTileSize(sensor), kActionTileSize);
  assert.equal(placedTileSize(actuator), kActionTileSize);
  assert.equal(placedTileSize(shaper), kStandardTileSize);
});

describe("the printed brain", () => {
  /** The scale each tile of a rule holding `whenTiles` and `doTiles` is printed at, in order. */
  function printedScales(whenTiles: readonly IBrainTileDef[], doTiles: readonly IBrainTileDef[]): number[] {
    const { brainDef } = makeBrain(services, whenTiles, doTiles);
    const markup = renderToStaticMarkup(
      createElement(
        BrainEditorProvider,
        { config: { dataTypeIcons: new Map(), dataTypeNames: new Map(), customLiteralTypes: [] } },
        createElement(BrainPrintView, { brainDef })
      )
    );
    return [...markup.matchAll(/class="brain-print-tile" style="--tile-scale:([\d.]+)/g)].map((match) =>
      Number(match[1])
    );
  }

  test("prints a sensor and an actuator larger, and a shaper at the standard size", () => {
    assert.deepEqual(printedScales([sensor, shaper], [actuator]), [
      kActionTileSize.scale,
      kStandardTileSize.scale,
      kActionTileSize.scale,
    ]);
  });
});

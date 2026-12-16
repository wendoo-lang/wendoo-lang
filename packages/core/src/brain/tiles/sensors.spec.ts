/**
 * A sensor tile's class and its placement, and the class of every sensor core
 * registers.
 *
 * A sensor is inline unless it declares `headOnly`
 * (`docs/specs/sensor-composition.md`, "Declaring a sensor"): an inline
 * sensor tile carries `TilePlacement.EitherSide | TilePlacement.Inline`, a
 * head-only one `TilePlacement.WhenSide` alone. `BrainTileSensorDef` takes
 * the class, never a placement, so no other placement of a sensor tile can be
 * written down; the `@ts-expect-error` below fails the type check if a
 * placement is accepted.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coreModule, createWendooEnvironment } from "@wendoo/core";
import { isHeadOnlyTileDef, TilePlacement } from "@wendoo/core/brain";
import { BrainTileSensorDef } from "@wendoo/core/brain/tiles";
import { type ActionDescriptor, bag, CoreTypeIds, mkCallDef } from "@wendoo/core/runtime";

const kInline = TilePlacement.EitherSide | TilePlacement.Inline;

/** A sensor action descriptor with no argument and a number result. */
function sensorAction(key: string): ActionDescriptor {
  return { key, kind: "sensor", callDef: mkCallDef(bag()), isAsync: false, outputType: CoreTypeIds.Number };
}

describe("a sensor tile's class sets its placement", () => {
  test("a sensor tile that declares no class is inline", () => {
    const tile = new BrainTileSensorDef("class.none", sensorAction("class.none"));
    assert.equal(tile.placement, kInline);
    assert.equal(isHeadOnlyTileDef(tile), false);
  });

  test("headOnly false is inline", () => {
    const tile = new BrainTileSensorDef("class.inline", sensorAction("class.inline"), { headOnly: false });
    assert.equal(tile.placement, kInline);
    assert.equal(isHeadOnlyTileDef(tile), false);
  });

  test("headOnly true places the tile on the WHEN side alone", () => {
    const tile = new BrainTileSensorDef("class.head", sensorAction("class.head"), { headOnly: true });
    assert.equal(tile.placement, TilePlacement.WhenSide);
    assert.equal(isHeadOnlyTileDef(tile), true);
  });

  test("a sensor tile takes no placement", () => {
    const tile = new BrainTileSensorDef("class.placed", sensorAction("class.placed"), {
      // @ts-expect-error A sensor tile's placement follows from its class.
      placement: TilePlacement.EitherSide,
    });
    assert.equal(tile.placement, kInline);
  });
});

describe("the class of every sensor core registers", () => {
  /** Every sensor tile core's module registers, by tile id, and whether it is head-only. */
  const kCoreSensorClasses: Record<string, "inline" | "head-only"> = {
    "tile.sensor->random": "inline",
    "tile.sensor->on-page-entered": "inline",
    "tile.sensor->sensor.timeout": "inline",
    "tile.sensor->current-page": "inline",
    "tile.sensor->previous-page": "inline",
  };

  test("each is the class the spec's table gives it, and none is unnamed", () => {
    const catalog = createWendooEnvironment({ modules: [coreModule()] }).brainServices.edit.tiles;
    const registered: Record<string, "inline" | "head-only"> = {};
    for (const tile of catalog.getAll().toArray()) {
      if (tile.kind !== "sensor") continue;
      registered[tile.tileId] = isHeadOnlyTileDef(tile) ? "head-only" : "inline";
    }
    assert.deepEqual(registered, kCoreSensorClasses);
  });
});

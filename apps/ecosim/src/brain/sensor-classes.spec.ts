/**
 * The class of every sensor the ecosim module registers.
 *
 * A sensor is inline unless it declares `headOnly`
 * (`docs/specs/sensor-composition.md`). `see` and `bump` are head-only: each
 * writes rule variables that other tiles of its rule read (`see` the target
 * actor and its position, `bump` the target actor), so a second call or a
 * skipped one would leave those tiles reading another actor. The table names every sensor the module
 * registers, so a sensor added without a class stated here fails it.
 * `apps/ecosim-rbx` holds its module to this one through its parity test.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coreModule, createWendooEnvironment } from "@wendoo/core";
import { isActionTileDef, isHeadOnlyTileDef } from "@wendoo/core/brain";
import { EcosimHostActions } from "@/brain/abi-ids";
import { createEcosimModule } from "@/brain/index";

/** Every sensor of the module, by action key, and its class. */
const kSensorClasses: Record<string, "inline" | "head-only"> = {
  [EcosimHostActions.See.key]: "head-only",
  [EcosimHostActions.Bump.key]: "head-only",
};

describe("the class of every sensor the ecosim module registers", () => {
  test("each is the class the table states, and none is unnamed", () => {
    const core = createWendooEnvironment({ modules: [coreModule()] }).brainServices.edit.tiles;
    const catalog = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] }).brainServices.edit.tiles;
    const registered: Record<string, "inline" | "head-only"> = {};
    for (const tile of catalog.getAll().toArray()) {
      if (tile.kind !== "sensor" || !isActionTileDef(tile) || core.has(tile.tileId)) continue;
      registered[tile.action.key] = isHeadOnlyTileDef(tile) ? "head-only" : "inline";
    }
    assert.deepEqual(registered, kSensorClasses);
  });
});

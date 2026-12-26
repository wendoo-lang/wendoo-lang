/**
 * The class of every sensor the conformance profile registers.
 *
 * A sensor is inline unless it declares `headOnly`
 * (`docs/specs/sensor-composition.md`). The profile's one head-only sensor is
 * `point outputs`, which writes outputs other tiles of its rule read. Presence
 * gating (`signal`), asynchrony (`defer read` and the other deferred reads)
 * and per-call-site state (`counter`, `hook clock`) do not select a class;
 * those sensors declare none and are inline. The table names every sensor the
 * profile registers, so a sensor added without a class stated here fails it.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coreModule, createWendooEnvironment } from "@wendoo/core";
import { isActionTileDef, isHeadOnlyTileDef } from "@wendoo/core/brain";
import { ConformanceActionKeys, conformanceModule } from "./profile";

/** Every sensor of the profile, by action key, and its class. */
const kSensorClasses: Record<string, "inline" | "head-only"> = {
  [ConformanceActionKeys.Echo]: "inline",
  [ConformanceActionKeys.Signal]: "inline",
  [ConformanceActionKeys.Counter]: "inline",
  [ConformanceActionKeys.DeferRead]: "inline",
  [ConformanceActionKeys.DeferPoint]: "inline",
  [ConformanceActionKeys.DeferAnchor]: "inline",
  [ConformanceActionKeys.DeferTarget]: "inline",
  [ConformanceActionKeys.NotANumber]: "inline",
  [ConformanceActionKeys.PointOutputs]: "head-only",
  [ConformanceActionKeys.Marker]: "inline",
  [ConformanceActionKeys.Ring]: "inline",
  [ConformanceActionKeys.MountedRig]: "inline",
  [ConformanceActionKeys.ReplaceNext]: "inline",
  [ConformanceActionKeys.AnyZero]: "inline",
  [ConformanceActionKeys.AnyNotANumber]: "inline",
  [ConformanceActionKeys.AnyFalse]: "inline",
  [ConformanceActionKeys.AnyEmptyText]: "inline",
  [ConformanceActionKeys.EmptyList]: "inline",
  [ConformanceActionKeys.ReadWhen]: "inline",
  [ConformanceActionKeys.HookClock]: "inline",
};

describe("the class of every sensor the conformance profile registers", () => {
  test("each is the class the table states, and none is unnamed", () => {
    const core = createWendooEnvironment({ modules: [coreModule()] }).brainServices.edit.tiles;
    const catalog = createWendooEnvironment({ modules: [coreModule(), conformanceModule()] }).brainServices.edit.tiles;
    const registered: Record<string, "inline" | "head-only"> = {};
    for (const tile of catalog.getAll().toArray()) {
      if (tile.kind !== "sensor" || !isActionTileDef(tile) || core.has(tile.tileId)) continue;
      registered[tile.action.key] = isHeadOnlyTileDef(tile) ? "head-only" : "inline";
    }
    assert.deepEqual(registered, kSensorClasses);
  });
});

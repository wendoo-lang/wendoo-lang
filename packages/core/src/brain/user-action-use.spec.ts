/** Which user actions a brain uses, by the tiles its rules place (`brainUsesAction`). */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List } from "@wendoo/core";
import { brainUsesAction, coreModule, createWendooEnvironment, mkCallDef, mkShaperCallDef } from "@wendoo/core/app";
import type { IBrainTileDef } from "@wendoo/core/brain";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileActuatorDef, BrainTileSensorDef, BrainTileShaperDef } from "@wendoo/core/brain/tiles";
import { CoreTypeIds } from "@wendoo/core/runtime";

const KEY = "project:user.action";
const callDef = mkCallDef({ type: "bag", items: [] });

const tiles: { kind: string; tile: IBrainTileDef }[] = [
  {
    kind: "sensor",
    tile: new BrainTileSensorDef(KEY, {
      key: KEY,
      kind: "sensor",
      callDef,
      isAsync: false,
      outputType: CoreTypeIds.Number,
    }),
  },
  {
    kind: "actuator",
    tile: new BrainTileActuatorDef(KEY, { key: KEY, kind: "actuator", callDef, isAsync: false }),
  },
  {
    kind: "shaper",
    tile: new BrainTileShaperDef(KEY, {
      key: KEY,
      kind: "shaper",
      callDef: mkShaperCallDef({ type: "bag", items: [] }),
      isAsync: false,
      outputType: CoreTypeIds.Boolean,
      shaper: { reads: "bit", produces: "bit" },
    }),
  },
];

describe("a brain uses a user action", () => {
  for (const { kind, tile } of tiles) {
    test(`whose tile is a ${kind}, also while that is missing`, () => {
      const environment = createWendooEnvironment({ modules: [coreModule()] });
      const brain = BrainDef.emptyBrainDef(environment.brainServices, "Brain");
      assert.equal(brainUsesAction(brain, KEY), false);

      const when = brain.pages().get(0).children().get(0).when();
      when.appendTile(tile);
      assert.equal(brainUsesAction(brain, KEY), true);
      assert.equal(brainUsesAction(brain, "project:user.another"), false);

      brain.resolvePlacedTiles(List.empty());
      assert.equal(when.tiles().get(0).kind, "missing");
      assert.equal(brainUsesAction(brain, KEY), true);
    });
  }
});

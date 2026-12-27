import assert from "node:assert/strict";
import { test } from "node:test";
import { coreModule, createWendooEnvironment } from "@wendoo/core";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import { BrainDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { createEcosimModule } from "@/brain/index";
import { introductionRule } from "./introduction-rule";

// A tile the app does not have would be left out of the picture without a word.
test("the rule on the home screen is made of the app's own tiles and builds without problems", () => {
  const env = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
  const brain = BrainDef.emptyBrainDef(env.brainServices, "introduction");
  const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
  for (const [side, tileIds] of [
    [rule.when(), introductionRule.when],
    [rule.do(), introductionRule.do],
  ] as const) {
    for (const tileId of tileIds) {
      const tile = env.brainServices.edit.tiles.get(tileId);
      assert.ok(tile, tileId);
      __test__appendTile(side, tile);
    }
  }
  assert.deepEqual(env.linkBrain(brain).diagnostics.toArray(), []);
});

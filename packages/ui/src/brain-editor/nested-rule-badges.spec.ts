/**
 * A nested rule's tile badges follow an edit to a rule around it. The editor
 * paints a rule's badges from the typecheck result its tile sets store,
 * repainting a side on that side's `tileSet_typechecked` event, and the page
 * editor answers changes on the page with a typecheck of the page.
 * This test runs that path without rendering: it repaints the nested rule's
 * DO side the way `BrainRuleEditor` does (`buildNodeMap`, then
 * `computeTileBadges` over the side's parse result and the type diagnostics
 * of its nodes) on each event, edits the parent's DO side, and typechecks the
 * page.
 *
 * Fixture tiles: `provider` is an actuator providing the output key of
 * `signal`, a Number output tile.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List } from "@wendoo/core";
import { RuleSide } from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { TypecheckResult } from "@wendoo/core/brain/compiler";
import { BrainDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileActuatorDef, BrainTileOutputDef } from "@wendoo/core/brain/tiles";
import { bag, CoreTypeIds, mkActionDescriptor, mkCallDef, VOID_VALUE } from "@wendoo/core/runtime";
import { buildNodeMap, computeTileBadges, type TileBadge } from "./tile-badges";

/** The badges of `side` painted from `result`, as `BrainRuleEditor` derives them. */
function paint(result: TypecheckResult, side: RuleSide): Map<number, TileBadge> {
  const sideParseResult = side === RuleSide.When ? result.whenParseResult : result.doParseResult;
  const nodeMap = buildNodeMap(sideParseResult);
  const typeDiags = result.typeInfo.diags.toArray().filter((d) => nodeMap.has(d.nodeId));
  return computeTileBadges(sideParseResult, typeDiags, nodeMap);
}

describe("a nested rule's badges follow an edit to the rule around it", () => {
  test("the parent's DO side losing and regaining the only provider repaints the child's output tile", () => {
    const services = __test__createBrainServices();
    const signal = new BrainTileOutputDef(CoreTypeIds.Number, "nested-badge-signal");
    const providerFn = services.runtime.functions.register(
      4990,
      "nested-badge-provider",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag())
    );
    const provider = new BrainTileActuatorDef("nested-badge-provider", mkActionDescriptor("actuator", providerFn), {
      providedOutputs: List.from([signal.outputKey]),
    });
    const brain = BrainDef.emptyBrainDef(services, "nested-badges");
    const page = brain.pages().get(0);
    const parent = page.children().get(0) as BrainRuleDef;
    __test__appendTile(parent.do(), provider);
    const child = parent.appendNewRule();
    __test__appendTile(child.do(), signal);
    page.typecheck();

    const painted: Array<Map<number, TileBadge>> = [];
    const unsub = child
      .do()
      .events()
      .on("tileSet_typechecked", (data) => {
        painted.push(paint(data.typecheckResult as TypecheckResult, RuleSide.Do));
      });

    parent.do().removeTileAtIndex(0);
    page.typecheck();
    assert.equal(painted.length, 1, "the child's DO side is repainted once");
    assert.equal(painted[0]?.get(0)?.type, "error", "the output tile is badged once its only provider is gone");

    __test__appendTile(parent.do(), provider);
    page.typecheck();
    assert.equal(painted.length, 2, "the child's DO side is repainted when the provider comes back");
    assert.equal(painted[1]?.has(0), false, "the output tile's badge is gone");
    unsub();
  });
});

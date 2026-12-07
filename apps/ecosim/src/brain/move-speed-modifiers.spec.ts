import assert from "node:assert/strict";
import { test } from "node:test";
import { coreModule, createWendooEnvironment } from "@wendoo/core";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import { mkActuatorTileId, mkModifierTileId } from "@wendoo/core/runtime";
import { EcosimHostActions } from "./abi-ids";
import { createEcosimModule } from "./index";
import { TileIds } from "./tileids";

/** Type-checks a rule whose DO side holds `move` followed by the given modifiers and returns the DO parse result. */
function typecheckMoveWith(modifierIds: readonly string[]) {
  const environment = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
  const tiles = environment.brainServices.edit.tiles;
  const brainDef = BrainDef.emptyBrainDef(environment.brainServices, "Move Speed Brain");
  const rule = (brainDef.pages().get(0) as BrainPageDef).children().get(0) as BrainRuleDef;
  __test__appendTile(rule.do(), tiles.get(mkActuatorTileId(EcosimHostActions.Move.key))!);
  for (const id of modifierIds) {
    __test__appendTile(rule.do(), tiles.get(mkModifierTileId(id))!);
  }
  rule.typecheck();
  return rule.do().typecheckResult()!.doParseResult;
}

test("move with three quickly modifiers parses with no diagnostic", () => {
  const { Quickly } = TileIds.Modifier;
  const result = typecheckMoveWith([Quickly, Quickly, Quickly]);
  assert.deepEqual(result.diags.toArray(), []);
});

test("move with slowly then quickly reports a diagnostic covering each quickly tile", () => {
  const { Quickly, Slowly } = TileIds.Modifier;
  const result = typecheckMoveWith([Slowly, Quickly, Quickly]);
  const diags = result.diags.toArray();
  for (const index of [2, 3]) {
    assert.ok(
      diags.some((d) => d.span.from <= index && index < d.span.to),
      `a diagnostic covers the quickly tile at index ${index}`
    );
  }
  assert.ok(!diags.some((d) => d.span.from <= 1 && 1 < d.span.to), "no diagnostic covers the slowly tile");
});

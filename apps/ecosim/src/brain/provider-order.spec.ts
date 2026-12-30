/**
 * Provider order with the sim's own tiles. The `it` literal
 * (`tile.literal->struct:<ActorRef>->it`) requires the target-actor capability
 * bit, which the `see` sensor (`tile.sensor->sensor.see`) provides. A gated
 * tile sees a provider in a rule around it, on its own rule's WHEN side when
 * it stands on DO, or earlier on its own side once the provider's call has
 * ended; never one later on its own side.
 *
 * `see` is a head-only sensor: at the head of a WHEN side its result is the
 * left operand of `and` in `see plant and it energy pct < 50`, where `it`
 * stands after `see`'s finished call. As the right operand of `and`, in
 * `it energy pct < 50 and see plant`, `it` stands before `see`, and `see`,
 * off the head, reports its position as well.
 *
 * The output tile `heard sound` sees its provider, the `hear` sensor, by the
 * same order.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coreModule, createWendooEnvironment, List, type WendooEnvironment } from "@wendoo/core";
import type { IBrainTileDef, ITileCatalog } from "@wendoo/core/brain";
import { mkAccessorTileId, mkLiteralTileId, mkModifierTileId, mkOperatorTileId, RuleSide } from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import { ParseDiagCode } from "@wendoo/core/brain/compiler";
import { buildInsertionContext, suggestTiles } from "@wendoo/core/brain/language-service";
import { BrainDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef } from "@wendoo/core/brain/tiles";
import { CoreOpId, CoreTypeIds, mkActuatorTileId, mkOutputTileId, mkSensorTileId } from "@wendoo/core/runtime";
import { EcosimHostActions } from "./abi-ids";
import { createEcosimModule } from "./index";
import { TileIds } from "./tileids";
import { EcosimTypeIds } from "./type-system";

/** The sim's environment and the tiles the rules below are written with. */
function sim() {
  const env: WendooEnvironment = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
  const tiles = env.brainServices.edit.tiles;
  const fifty = new BrainTileLiteralDef(CoreTypeIds.Number, 50, {}, env.brainServices);
  return {
    env,
    see: tiles.get(mkSensorTileId(EcosimHostActions.See.key))!,
    hear: tiles.get(mkSensorTileId(EcosimHostActions.Hear.key))!,
    heardSound: tiles.get(mkOutputTileId(EcosimTypeIds.Sound, "heard sound"))!,
    playSound: tiles.get(mkActuatorTileId(EcosimHostActions.PlaySound.key))!,
    plant: tiles.get(mkModifierTileId(TileIds.Modifier.ActorKindPlant))!,
    move: tiles.get(mkActuatorTileId(EcosimHostActions.Move.key))!,
    toward: tiles.get(mkModifierTileId(TileIds.Modifier.MovementToward))!,
    it: tiles.get(mkLiteralTileId(EcosimTypeIds.ActorRef, "it"))!,
    energy: tiles.get(mkAccessorTileId(EcosimTypeIds.ActorRef, "energy pct"))!,
    and: tiles.get(mkOperatorTileId(CoreOpId.And))!,
    lessThan: tiles.get(mkOperatorTileId(CoreOpId.LessThan))!,
    fifty,
  };
}

/** A brain of one rule, `WHEN when DO doTiles`, in `env`; `fifty` joins its catalog. */
function oneRule(
  env: WendooEnvironment,
  fifty: IBrainTileDef,
  when: IBrainTileDef[],
  doTiles: IBrainTileDef[]
): { brain: BrainDef; rule: BrainRuleDef } {
  const brain = BrainDef.emptyBrainDef(env.brainServices, "provider order");
  brain.catalog().registerTileDef(fifty);
  const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
  for (const tile of when) __test__appendTile(rule.when(), tile);
  for (const tile of doTiles) __test__appendTile(rule.do(), tile);
  return { brain, rule };
}

/** The error diagnostics building `brain` gives, each as its code and the tile it names. */
function buildErrors(env: WendooEnvironment, brain: BrainDef): string[] {
  return env
    .linkBrain(brain)
    .diagnostics.toArray()
    .filter((d) => d.severity === "error")
    .map((d) => `${d.code}|${d.params?.tileId}`);
}

/** Whether the picker offers `tileId` at `positionIndex` of `side` of `rule`. */
function offers(env: WendooEnvironment, rule: BrainRuleDef, side: RuleSide, positionIndex: number, tileId: string) {
  const services = env.brainServices;
  const catalogs = List.from<ITileCatalog>([services.edit.tiles, rule.brain()!.catalog()]);
  const context = buildInsertionContext({
    side,
    ruleDef: rule,
    positionIndex,
    existingTiles: rule.side(side).tiles(),
  });
  const result = suggestTiles(context, catalogs, services);
  return [...result.exact.toArray(), ...result.withConversion.toArray()].some((s) => s.tileDef.tileId === tileId);
}

describe("provider order with the sim's tiles", () => {
  test("WHEN see plant DO move toward it builds, and `it` is offered on the DO side", () => {
    const { env, see, plant, move, toward, it, fifty } = sim();
    const { brain, rule } = oneRule(env, fifty, [see, plant], [move, toward, it]);
    assert.deepEqual(buildErrors(env, brain), []);
    assert.ok(offers(env, rule, RuleSide.Do, 2, it.tileId), "the WHEN side's see is seen from DO");
  });

  test("WHEN see plant and it energy pct < 50 builds: `it` stands after see's call", () => {
    const { env, see, plant, and, it, energy, lessThan, fifty } = sim();
    const { brain } = oneRule(env, fifty, [see, plant, and, it, energy, lessThan, fifty], []);
    assert.deepEqual(buildErrors(env, brain), []);
  });

  test("WHEN it energy pct < 50 and see plant reports the `it` tile and the off-head `see`, and `it` is not offered at WHEN index 0", () => {
    const { env, see, plant, and, it, energy, lessThan, fifty } = sim();
    const { brain, rule } = oneRule(env, fifty, [it, energy, lessThan, fifty, and, see, plant], []);
    assert.deepEqual(buildErrors(env, brain), [
      `${ParseDiagCode.HeadOnlySensorOutOfPosition}|${see.tileId}`,
      `${ParseDiagCode.TileRequirementsNotProvided}|${it.tileId}`,
    ]);
    assert.ok(!offers(env, rule, RuleSide.When, 0, it.tileId), "see stands after the position");
  });

  test("WHEN hear DO play sound heard sound builds, and the output is offered there and in a rule below", () => {
    const { env, hear, playSound, heardSound, fifty } = sim();
    const { brain, rule } = oneRule(env, fifty, [hear], [playSound, heardSound]);
    const child = rule.appendNewRule() as BrainRuleDef;
    assert.deepEqual(buildErrors(env, brain), []);
    assert.ok(offers(env, rule, RuleSide.Do, 1, heardSound.tileId), "after play sound");
    assert.ok(offers(env, child, RuleSide.When, 0, heardSound.tileId), "on the WHEN side of a child rule");
  });

  test("without a hear above it, `heard sound` is reported and not offered", () => {
    const { env, see, playSound, heardSound, fifty } = sim();
    const { brain, rule } = oneRule(env, fifty, [see], [playSound, heardSound]);
    assert.deepEqual(buildErrors(env, brain), [`${ParseDiagCode.OutputTileMissingProvider}|${heardSound.tileId}`]);
    assert.ok(!offers(env, rule, RuleSide.Do, 1, heardSound.tileId), "see provides no heard sound");
  });
});

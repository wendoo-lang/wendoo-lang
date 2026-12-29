/**
 * What a living creature keeps when its brain is updated. An edited brain, as OK
 * in the brain editor gives its kind, keeps its variables; the page it was on and
 * its timers start over, and a creature that spawns starts with nothing of
 * another's. The creature follows the pages of its brain through every update.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { coreModule, createWendooEnvironment, type WendooEnvironment } from "@wendoo/core/app";
import { type IBrainTileDef, mkOperatorTileId } from "@wendoo/core/brain";
import { BrainDef, type BrainPageDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  CoreHostActions,
  CoreOpId,
  CoreTypeIds,
  extractBooleanValue,
  extractNumberValue,
  isStructValue,
  mkNativeStructValue,
  mkNumberValue,
  mkSensorTileId,
  type TypeId,
} from "@wendoo/core/runtime";
import { createEcosimModule } from "@/brain";
import type { Playground } from "@/game/scenes/Playground";
import type { EcosimEnvironmentStore } from "@/services/ecosim-environment-store";
import { EcosimHostActions } from "./abi-ids";
import type { Actor } from "./actor";
import { Engine } from "./engine";
import { EcosimTypeIds } from "./type-system";

/** A two-page brain that reads `score` and `friend`, and sets `rang` when one second has passed on its first page. */
function timedBrain(environment: WendooEnvironment): BrainDef {
  const { brainServices } = environment;
  const def = BrainDef.emptyBrainDef(brainServices, "Timed Brain");
  def.appendNewPage();
  const page = def.pages().get(0) as BrainPageDef;
  const tile = (id: string) => brainServices.edit.tiles.get(id)!;
  const own = <T extends IBrainTileDef>(tileDef: T): T => {
    def.catalog().registerTileDef(tileDef);
    return tileDef;
  };
  const variable = (name: string, typeId: TypeId) =>
    own(new BrainTileVariableDef(`variable:${name}`, name, typeId, name));
  const rule = page.children().get(0)!;
  rule.when().appendTile(tile(mkSensorTileId(CoreHostActions.Timeout.key)));
  rule.do().appendTile(variable("rang", CoreTypeIds.Boolean));
  rule.do().appendTile(tile(mkOperatorTileId(CoreOpId.Assign)));
  rule.do().appendTile(own(new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, brainServices)));
  page.appendNewRule()!.when().appendTile(variable("score", CoreTypeIds.Number));
  page.appendNewRule()!.when().appendTile(variable("friend", EcosimTypeIds.ActorRef));
  return def;
}

const scoreOf = (actor: Actor) => extractNumberValue(actor.brain.getVariable("score"));
const hasRung = (actor: Actor) => extractBooleanValue(actor.brain.getVariable("rang"));

/** An engine whose creatures all run the brain `write` makes. */
async function newEngine(write: (environment: WendooEnvironment) => BrainDef) {
  const env = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
  const store = {
    env,
    getDesiredCounts: () => ({ carnivore: 0, herbivore: 0, plant: 0 }),
    loadBrainFromProject: async () => write(env),
  } as unknown as EcosimEnvironmentStore;
  const engine = new Engine({ spawn: () => ({}) } as unknown as Playground, [], store);
  await engine.loadBrains();
  return { env, engine };
}

test("an edited brain goes on with the variables of the creature, from its first page", async () => {
  const { env, engine } = await newEngine(timedBrain);
  const first = engine.spawn("herbivore")!;
  const second = engine.spawn("herbivore")!;
  const thinkFrom = (from: number, to: number) => {
    for (let time = from; time <= to; time += 100) first.brain.think(time);
  };

  const firstPage = first.brain.getCurrentPageId();
  first.brain.setVariable("score", mkNumberValue(7));
  second.brain.setVariable("score", mkNumberValue(3));
  first.brain.setVariable("friend", mkNativeStructValue(EcosimTypeIds.ActorRef, second));
  thinkFrom(100, 900);
  engine.updateBrainDef("herbivore", timedBrain(env));

  assert.equal(scoreOf(first), 7);
  assert.equal(scoreOf(second), 3, "each keeps its own");
  const friend = first.brain.getVariable("friend");
  assert.ok(isStructValue(friend));
  assert.equal(friend.native, second);

  // The new timer has not seen the 0.9 seconds before the edit.
  thinkFrom(1000, 1800);
  assert.equal(hasRung(first), false);
  thinkFrom(1900, 2200);
  assert.equal(hasRung(first), true);

  first.brain.requestPageChange(1);
  thinkFrom(2300, 2300);
  assert.notEqual(first.brain.getCurrentPageId(), firstPage);
  const edited = timedBrain(env);
  engine.updateBrainDef("herbivore", edited);
  assert.equal(first.brain.getCurrentPageId(), edited.pages().get(0)!.pageId());

  assert.equal(scoreOf(engine.spawn("herbivore")!), 0, "a new creature starts with none of another's");
});

test("a creature looks around on a page that sees, after its code is updated and after its brain is edited", async () => {
  /** Sees on its first page alone. */
  const seeingBrain = (environment: WendooEnvironment): BrainDef => {
    const def = BrainDef.emptyBrainDef(environment.brainServices, "Seeing Brain");
    const see = environment.brainServices.edit.tiles.get(mkSensorTileId(EcosimHostActions.See.key))!;
    def.pages().get(0)!.children().get(0)!.when().appendTile(see);
    def.appendNewPage();
    return def;
  };
  const { env, engine } = await newEngine(seeingBrain);
  const creature = engine.spawn("herbivore")!;
  const goToBlindPage = () => {
    creature.brain.requestPageChange(1);
    creature.brain.think(100);
    assert.equal(creature.hasVision, false);
  };
  assert.equal(creature.hasVision, true);

  goToBlindPage();
  creature.brain.rebuild();
  assert.equal(creature.hasVision, true, "a rebuilt brain is on its first page");
  goToBlindPage();

  engine.updateBrainDef("herbivore", seeingBrain(env));
  assert.equal(creature.hasVision, true, "so is an edited one");
  creature.brain.rebuild();
  goToBlindPage();
});

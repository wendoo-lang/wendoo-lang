/**
 * What a living creature keeps when its brain is updated. An edited brain, as
 * the brain editor gives its kind, keeps its variables and its page; its timers
 * start over, and a creature that spawns starts with nothing of another's. An edit
 * that leaves the program as it is does not reach the creature. The creature
 * follows the pages of its brain through every update.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { coreModule, createWendooEnvironment, type WendooEnvironment } from "@wendoo/core/app";
import { type IBrainTileDef, mkOperatorTileId } from "@wendoo/core/brain";
import { BrainDef, type BrainPageDef } from "@wendoo/core/brain/model";
import { BrainTileActuatorDef, BrainTileLiteralDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  bag,
  CoreHostActions,
  CoreOpId,
  CoreTypeIds,
  extractBooleanValue,
  extractNumberValue,
  isStructValue,
  mkCallDef,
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

test("an edited brain goes on with the variables of the creature, on the page it was on", async () => {
  const { env, engine } = await newEngine(timedBrain);
  const first = engine.spawn("herbivore")!;
  const second = engine.spawn("herbivore")!;
  const thinkFrom = (from: number, to: number) => {
    for (let time = from; time <= to; time += 100) first.brain.think(time);
  };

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
  const [firstPage, secondPage] = engine
    .getBrainDef("herbivore")!
    .pages()
    .toArray()
    .map((page) => page.pageId());
  assert.equal(first.brain.getCurrentPageId(), secondPage);
  const edited = engine.getBrainDef("herbivore")!.clone();
  edited.insertNewPageAtIndex(0);
  engine.updateBrainDef("herbivore", edited);
  assert.equal(first.brain.getCurrentPageId(), secondPage);
  assert.equal(second.brain.getCurrentPageId(), firstPage, "each stays on its own");

  const spawned = engine.spawn("herbivore")!;
  assert.equal(scoreOf(spawned), 0, "a new creature starts with none of another's");
  assert.equal(spawned.brain.getCurrentPageId(), edited.pages().get(0)!.pageId(), "and on the first page");
});

/** The changes of the brain the creatures run, each on a copy with the page ids kept. */
const edits: { title: string; edit: (def: BrainDef, environment: WendooEnvironment) => void; reaches: boolean }[] = [
  { title: "no change", edit: () => {}, reaches: false },
  { title: "another name of the brain", edit: (def) => def.setName("Chaser"), reaches: false },
  {
    title: "a rule added and taken away",
    edit: (def) => {
      const page = def.pages().get(0) as BrainPageDef;
      page.appendNewRule();
      page.removeRuleAtIndex(page.children().size() - 1);
    },
    reaches: false,
  },
  { title: "another name of a page", edit: (def) => def.pages().get(1).setName("Hunt"), reaches: true },
  {
    title: "an empty rule more",
    edit: (def) => void (def.pages().get(1) as BrainPageDef).appendNewRule(),
    reaches: true,
  },
  { title: "a page more", edit: (def) => void def.appendNewPage(), reaches: true },
  {
    title: "another value of a literal",
    edit: (def, { brainServices }) => {
      const literal = new BrainTileLiteralDef(CoreTypeIds.Boolean, false, {}, brainServices);
      def.catalog().registerTileDef(literal);
      def.pages().get(0).children().get(0).do().replaceTileAtIndex(2, literal);
    },
    reaches: true,
  },
];
for (const { title, edit, reaches } of edits) {
  test(`${title} ${reaches ? "reaches" : "does not disturb"} the living creatures, and a new one runs it`, async () => {
    const { env, engine } = await newEngine(timedBrain);
    const creature = engine.spawn("herbivore")!;
    const { brain } = creature;
    const edited = engine.getBrainDef("herbivore")!.workingCopy();
    edit(edited, env);

    engine.updateBrainDef("herbivore", edited);

    assert.equal(creature.brain !== brain, reaches);
    assert.ok(engine.getBrainDef("herbivore") === edited);
    assert.ok(engine.spawn("herbivore")!.brainDef === edited);
  });
}

/** Give a rule of `def` an actuator the environment has no action for, which keeps the brain from being built. */
function breakBrain(def: BrainDef): void {
  const key = "gone";
  const action = { key, kind: "actuator", callDef: mkCallDef(bag()), isAsync: false } as const;
  def.pages().get(0).children().get(1).do().appendTile(new BrainTileActuatorDef(key, action));
}

test("a brain that does not build stops the creatures, which go on with the next that does", async () => {
  const { engine } = await newEngine(timedBrain);
  const creature = engine.spawn("herbivore")!;
  creature.brain.setVariable("score", mkNumberValue(7));
  creature.brain.requestPageChange(1);
  creature.brain.think(100);
  const page = creature.brain.getCurrentPageId();
  const good = engine.getBrainDef("herbivore")!;
  const broken = good.workingCopy();
  breakBrain(broken);

  engine.updateBrainDef("herbivore", broken);
  assert.equal(creature.brain.status, "invalidated");
  const brokenOtherwise = good.workingCopy();
  breakBrain(brokenOtherwise);
  engine.updateBrainDef("herbivore", brokenOtherwise);
  assert.equal(creature.brain.status, "invalidated");

  engine.updateBrainDef("herbivore", good.workingCopy());
  assert.equal(creature.brain.status, "active");
  assert.equal(scoreOf(creature), 7);
  assert.equal(creature.brain.getCurrentPageId(), page);
});

test("a creature looks around on a page that sees, after its code is updated and after its brain is edited", async () => {
  /** Make the page of `def` at `index` one that sees. */
  const addSight = (environment: WendooEnvironment, def: BrainDef, index: number): void => {
    const see = environment.brainServices.edit.tiles.get(mkSensorTileId(EcosimHostActions.See.key))!;
    def.pages().get(index)!.children().get(0)!.when().appendTile(see);
  };
  /** Sees on its first page alone. */
  const seeingBrain = (environment: WendooEnvironment): BrainDef => {
    const def = BrainDef.emptyBrainDef(environment.brainServices, "Seeing Brain");
    def.appendNewPage();
    addSight(environment, def, 0);
    return def;
  };
  const { env, engine } = await newEngine(seeingBrain);
  const creature = engine.spawn("herbivore")!;
  const goToPage = (index: number) => {
    creature.brain.requestPageChange(index);
    creature.brain.think(100);
  };
  assert.equal(creature.hasVision, true);
  goToPage(1);
  assert.equal(creature.hasVision, false);

  creature.brain.rebuild();
  assert.equal(creature.hasVision, false, "a rebuilt brain is still on the page that does not see");
  goToPage(0);
  assert.equal(creature.hasVision, true);
  goToPage(1);
  assert.equal(creature.hasVision, false);

  const edited = engine.getBrainDef("herbivore")!.clone();
  addSight(env, edited, 1);
  engine.updateBrainDef("herbivore", edited);
  assert.equal(creature.hasVision, true, "the edit lets the page the creature is on see");

  engine.updateBrainDef("herbivore", seeingBrain(env));
  goToPage(1);
  assert.equal(creature.hasVision, false);
  creature.brain.rebuild();
  goToPage(0);
  assert.equal(creature.hasVision, true, "an edited brain is followed through a rebuild too");
});

/**
 * `current page` of an `ActorRef` reads the page that creature's brain is on,
 * as a `Page` value: a snapshot of the page's id, its name and its position
 * counting from 1. A `Page` compares with text (the id a page tile holds, or
 * the name), with a number (the position) and with another `Page` (the same
 * page, or one of the same name), in either order. Comparing with nothing or
 * with not-a-number is false for `equal to` and for `not equal to` alike, as
 * core's own comparisons are.
 *
 * Each case compiles a brain and runs it on the VM as one creature that holds
 * another in the variable `held`, whose brain runs too. Two kinds of brain are
 * used: `TAG`, with the pages Run and Frozen, and `REST`, with Eat, Sleep and
 * Frozen.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coreModule, createWendooEnvironment, List, type WendooBrain } from "@wendoo/core/app";
import type { IBrainTileDef, ITileCatalog } from "@wendoo/core/brain";
import {
  mkAccessorTileId,
  mkLiteralTileId,
  mkOperatorTileId,
  mkPageTileId,
  mkVariableFactoryTileId,
  RuleSide,
} from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import { buildInsertionContext, suggestTiles } from "@wendoo/core/brain/language-service";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  CoreOpId,
  CoreTypeIds,
  FALSE_VALUE,
  mkNumberValue,
  mkSensorTileId,
  mkStringValue,
  TRUE_VALUE,
  type Value,
} from "@wendoo/core/runtime";
import { EcosimHostActions } from "./abi-ids";
import type { Actor } from "./actor";
import { type Referent, wallBarriers } from "./barrier";
import { createEcosimModule } from "./index";
import { creatureAt } from "./test-only-library-stage";
import { EcosimTypeIds, mkActorRefDirect } from "./type-system";

const environment = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });

const TAG = ["Run", "Frozen"];
const REST = ["Eat", "Sleep", "Frozen"];

/** A brain with an empty page of each name in `names`. */
function brainWithPages(names: readonly string[]): BrainDef {
  const def = BrainDef.emptyBrainDef(environment.brainServices, "Paged Brain");
  names.forEach((name, index) => {
    if (index > 0) def.appendNewPage();
    (def.pages().get(index) as BrainPageDef).setName(name);
  });
  return def;
}

/** A creature whose brain runs `def` and is on its first page. */
function creatureRunning(def: BrainDef, actorId = 2): Actor {
  const creature = creatureAt(actorId, "herbivore", 0, 0);
  creature.brain = environment.createBrain(def, { context: creature });
  creature.brain.startup();
  return creature;
}

/** Move the brain of `creature` to the page at `index`. */
function goToPage(creature: Actor, index: number): void {
  creature.brain.requestPageChange(index);
  creature.brain.think(16);
}

/** A creature running a brain with the pages `names`, on the page at `index`. */
function creatureOnPage(names: readonly string[], index: number): Actor {
  const creature = creatureRunning(brainWithPages(names));
  goToPage(creature, index);
  return creature;
}

const tile = (tileId: string): IBrainTileDef => environment.brainServices.edit.tiles.get(tileId)!;
const op = (id: string): IBrainTileDef => tile(mkOperatorTileId(id));
const currentPage = tile(mkAccessorTileId(EcosimTypeIds.ActorRef, "current page"));
const text = (value: string) => new BrainTileLiteralDef(CoreTypeIds.String, value, {}, environment.brainServices);
const number = (value: number) => new BrainTileLiteralDef(CoreTypeIds.Number, value, {}, environment.brainServices);
const variable = (name: string, typeId: string) =>
  new BrainTileVariableDef(`variable:pagespec.${name}`, name, typeId, `pagespec.${name}`);

const held = variable("held", EcosimTypeIds.ActorRef);
const other = variable("other", EcosimTypeIds.ActorRef);

/** A rule: the tiles of its WHEN side and of its DO side. */
interface RuleSpec {
  readonly when?: readonly IBrainTileDef[];
  readonly do?: readonly IBrainTileDef[];
}

/** Write `rules` on the first page of `def` and check that they build without a problem. */
function writeRules(def: BrainDef, rules: readonly RuleSpec[]): BrainDef {
  const page = def.pages().get(0) as BrainPageDef;
  rules.forEach((spec, index) => {
    const rule = (index === 0 ? page.children().get(0) : page.appendNewRule()) as BrainRuleDef;
    const place = (side: BrainRuleDef["when"], tiles: readonly IBrainTileDef[] = []): void => {
      for (const each of tiles) {
        if (each.kind === "variable" || each.kind === "literal") def.catalog().registerTileDef(each);
        __test__appendTile(side.call(rule), each);
      }
    };
    place(rule.when, spec.when);
    place(rule.do, spec.do);
  });
  const problems = environment
    .linkBrain(def)
    .diagnostics.toArray()
    .filter(({ severity }) => severity !== "info");
  assert.deepEqual(problems, []);
  return def;
}

/** Start the brain `def` with `variables` written into it. */
function start(def: BrainDef, variables: Readonly<Record<string, Value>>): WendooBrain {
  const brain = environment.createBrain(def, {
    context: creatureAt(1, "carnivore", 0, 0),
    vmEvents: {
      onFiberFault: ({ err }) => assert.fail(JSON.stringify(err)),
    },
  });
  brain.startup();
  for (const [name, value] of Object.entries(variables)) brain.setVariable(name, value);
  return brain;
}

/** `equal to` with the page first, then second, and `not equal to` with the page first, then second. */
type Verdicts = readonly boolean[];
const SAME: Verdicts = [true, true, false, false];
const DIFFERENT: Verdicts = [false, false, true, true];
const INCOMPARABLE: Verdicts = [false, false, false, false];

/**
 * What a brain `asker` finds comparing `held`'s current page with `operand`.
 * `asker` is by default of neither kind of brain.
 */
function compare(
  referent: Referent,
  operand: readonly IBrainTileDef[],
  { asker = brainWithPages(["Ask"]), ...variables }: { asker?: BrainDef; other?: Value; n?: Value } = {}
): Verdicts {
  const page = [held, currentPage];
  const rules = [CoreOpId.EqualTo, CoreOpId.NotEqualTo].flatMap((id) => [
    { when: [...page, op(id), ...operand] },
    { when: [...operand, op(id), ...page] },
  ]);
  const brain = start(writeRules(asker, rules), { held: mkActorRefDirect(referent), ...variables });
  const verdicts: boolean[] = [];
  brain.events().on("rule_when_evaluated", ({ fired }) => {
    verdicts.push(fired);
  });
  brain.think(16);
  return verdicts;
}

describe("a creature's current page compares with", () => {
  test("a page tile, when it runs the same brain", () => {
    const def = brainWithPages(TAG);
    const friend = creatureRunning(def);
    goToPage(friend, 1);
    const [run, frozen] = [0, 1].map((index) => def.catalog().get(mkPageTileId(def.pages().get(index).pageId()))!);

    assert.deepEqual(compare(friend, [frozen], { asker: def.clone() }), SAME);
    assert.deepEqual(compare(friend, [run], { asker: def.clone() }), DIFFERENT);
  });

  test("a page tile of another brain as a different page, though the pages share a name", () => {
    const asker = brainWithPages(TAG);
    const frozen = asker.catalog().get(mkPageTileId(asker.pages().get(1).pageId()))!;

    assert.deepEqual(compare(creatureOnPage(REST, 2), [frozen], { asker }), DIFFERENT);
  });

  test("the page's name exactly as written, in any brain", () => {
    for (const friend of [creatureOnPage(TAG, 1), creatureOnPage(REST, 2)]) {
      assert.deepEqual(compare(friend, [text("Frozen")]), SAME);
      assert.deepEqual(compare(friend, [text("frozen")]), DIFFERENT);
    }
  });

  test("the page's position counting from 1", () => {
    assert.deepEqual(compare(creatureOnPage(TAG, 1), [number(2)]), SAME);
    assert.deepEqual(compare(creatureOnPage(REST, 2), [number(3)]), SAME);
    assert.deepEqual(compare(creatureOnPage(REST, 2), [number(2)]), DIFFERENT);
  });

  test("another creature's current page: the same page, or one of the same name", () => {
    const def = brainWithPages(TAG);
    const friend = creatureRunning(def);
    const others: readonly [Actor, Verdicts][] = [
      [creatureRunning(def, 3), SAME],
      [creatureOnPage(["Rest", "Run"], 1), SAME],
      [creatureOnPage(["Rest", "Run"], 0), DIFFERENT],
    ];
    for (const [creature, expected] of others) {
      assert.deepEqual(compare(friend, [other, currentPage], { other: mkActorRefDirect(creature) }), expected);
    }
  });

  test("nothing and not-a-number as neither equal nor unequal", () => {
    const [wall] = wallBarriers(1024, 768);
    const dead = creatureOnPage(TAG, 1);
    dead.isDying = true;
    const friend = creatureOnPage(TAG, 1);

    for (const pageless of [wall, dead]) {
      assert.deepEqual(compare(pageless, [text("Frozen")]), INCOMPARABLE);
      assert.deepEqual(compare(pageless, [number(2)]), INCOMPARABLE);
      assert.deepEqual(compare(friend, [other, currentPage], { other: mkActorRefDirect(pageless) }), INCOMPARABLE);
    }
    assert.deepEqual(
      compare(friend, [variable("n", CoreTypeIds.Number)], { n: mkNumberValue(Number.NaN) }),
      INCOMPARABLE
    );
  });
});

describe("the value of current page", () => {
  test("follows the creature from page to page, while a stored one stays", () => {
    const friend = creatureOnPage(TAG, 0);
    const kept = variable("kept", EcosimTypeIds.Page);
    const now = variable("now", CoreTypeIds.String);
    const then = variable("then", CoreTypeIds.String);
    const first = variable("first", CoreTypeIds.Boolean);
    const assign = op(CoreOpId.Assign);
    const def = writeRules(brainWithPages(["Ask"]), [
      { when: [first], do: [kept, assign, held, currentPage] },
      { do: [now, assign, held, currentPage] },
      { do: [then, assign, kept] },
    ]);

    const brain = start(def, { held: mkActorRefDirect(friend), first: TRUE_VALUE });
    brain.think(16);
    brain.setVariable("first", FALSE_VALUE);
    goToPage(friend, 1);
    brain.think(32);

    assert.deepEqual(brain.getVariable("now"), mkStringValue("Frozen"));
    assert.deepEqual(brain.getVariable("then"), mkStringValue("Run"));
  });

  test("converts to the page's name as text and to its position as a number", () => {
    const name = variable("name", CoreTypeIds.String);
    const position = variable("position", CoreTypeIds.Number);
    const def = writeRules(brainWithPages(["Ask"]), [
      { do: [name, op(CoreOpId.Assign), held, currentPage] },
      { do: [position, op(CoreOpId.Assign), held, currentPage] },
    ]);
    const brain = start(def, { held: mkActorRefDirect(creatureOnPage(REST, 2)) });
    brain.think(16);

    assert.deepEqual(brain.getVariable("name"), mkStringValue("Frozen"));
    assert.deepEqual(brain.getVariable("position"), mkNumberValue(3));
  });

  test("is read as text by a tile that takes text or a number", () => {
    const conversions = environment.brainServices.shared.conversions;
    const toText = conversions.get(EcosimTypeIds.Page, CoreTypeIds.String)!;
    const toNumber = conversions.get(EcosimTypeIds.Page, CoreTypeIds.Number)!;
    assert.ok(toText.cost < toNumber.cost);
  });
});

describe("the tile picker", () => {
  /** Whether each tile of `offered` is offered at the end of `WHEN [...when]`. */
  function offers(when: readonly IBrainTileDef[], offered: readonly string[], def = brainWithPages(TAG)): boolean[] {
    const rule = (def.pages().get(0) as BrainPageDef).children().get(0) as BrainRuleDef;
    for (const each of when) __test__appendTile(rule.when(), each);
    const context = buildInsertionContext({
      side: RuleSide.When,
      ruleDef: rule,
      existingTiles: rule.when().tiles(),
    });
    const catalogs = List.from<ITileCatalog>([environment.brainServices.edit.tiles, def.catalog()]);
    const result = suggestTiles(context, catalogs, environment.brainServices);
    const ids = [...result.exact.toArray(), ...result.withConversion.toArray()].map(({ tileDef }) => tileDef.tileId);
    return offered.map((tileId) => ids.includes(tileId));
  }

  const seeAndIt = [
    tile(mkSensorTileId(EcosimHostActions.See.key)),
    op(CoreOpId.And),
    tile(mkLiteralTileId(EcosimTypeIds.ActorRef, "it")),
  ];

  test("offers current page after it", () => {
    assert.deepEqual(offers(seeAndIt, [currentPage.tileId]), [true]);
  });

  test("offers equal to and not equal to after current page, and no way to assign it", () => {
    assert.deepEqual(
      offers(
        [...seeAndIt, currentPage],
        [CoreOpId.EqualTo, CoreOpId.NotEqualTo, CoreOpId.Assign].map((id) => mkOperatorTileId(id))
      ),
      [true, true, false]
    );
  });

  test("offers a page tile, text and a number after equal to", () => {
    const def = brainWithPages(TAG);
    const [word, position] = [text("Frozen"), number(2)];
    for (const literal of [word, position]) def.catalog().registerTileDef(literal);
    const pageTileId = mkPageTileId(def.pages().get(1).pageId());
    assert.deepEqual(
      offers([...seeAndIt, currentPage, op(CoreOpId.EqualTo)], [pageTileId, word.tileId, position.tileId], def),
      [true, true, true]
    );
  });

  test("holds no tile that makes a page variable", () => {
    assert.equal(tile(mkVariableFactoryTileId(EcosimTypeIds.Page)), undefined);
  });
});

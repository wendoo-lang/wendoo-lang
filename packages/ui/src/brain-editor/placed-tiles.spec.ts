/**
 * Pins which tiles an edit counts as placed: by comparing lists of tile ids, and
 * by running the editor's own commands through a watched history.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List } from "@wendoo/core";
import type { BrainServices, IBrainTileDef } from "@wendoo/core/brain";
import { CoreLiteralFactoryId, mkLiteralFactoryTileId, RuleSide } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  AddRuleCommand,
  AddTileCommand,
  type BrainCommand,
  BrainCommandHistory,
  type BrainDef,
  BrainEditOrigin,
  type BrainPageDef,
  type BrainRuleDef,
  DeleteRuleCommand,
  IndentRuleCommand,
  InsertTileCommand,
  MoveRuleDownCommand,
  MoveRuleUpCommand,
  OutdentRuleCommand,
  PasteRulesCommand,
  RemoveTileCommand,
  ReplaceTileCommand,
} from "@wendoo/core/brain/model";
import { type BrainTileFactoryDef, manufactureLiteralTile } from "@wendoo/core/brain/tiles";
import { replaceBrainContent } from "./editor-session";
import {
  addPlacement,
  findPlacedTiles,
  type PlacedRuleTile,
  placementWaitMs,
  type TileIdsByRule,
  type TilePlacement,
  watchPlacedTiles,
} from "./placed-tiles";
import { copyRuleToClipboard, deserializeAllRulesFromClipboard } from "./rule-clipboard";
import { makeActuator, makeBrain, makeSensor } from "./test-only-rule-fixtures";
import { EditPlacedLiteralCommand } from "./tile-menu-model";

/** Rules written as `{ ruleId: "when ids > do ids" }`, each id a single letter. */
function rules(spec: Record<string, string>): TileIdsByRule {
  return new Map(
    Object.entries(spec).map(([ruleId, sides]) => {
      const [whenIds, doIds] = sides.split(">");
      return [ruleId, { whenTileIds: [...whenIds], doTileIds: [...doIds] }];
    })
  );
}

/** Placed tiles as `rule:side:index` words, in the order they are reported. */
function spell(tiles: readonly PlacedRuleTile[]): string[] {
  return tiles.map(({ ruleId, side, tileIndex }) => `${ruleId}:${side === RuleSide.When ? "when" : "do"}:${tileIndex}`);
}

describe("tiles found placed between two states", () => {
  const cases: readonly {
    readonly name: string;
    readonly from: Record<string, string>;
    readonly to: Record<string, string>;
    readonly placed: readonly string[];
  }[] = [
    { name: "nothing changed", from: { r: "ab>c" }, to: { r: "ab>c" }, placed: [] },
    { name: "a tile added at the end", from: { r: "a>" }, to: { r: "ab>" }, placed: ["r:when:1"] },
    { name: "a tile added to the other side", from: { r: "a>" }, to: { r: "a>b" }, placed: ["r:do:0"] },
    {
      name: "a tile inserted before others, which only shift",
      from: { r: "ab>" },
      to: { r: "xab>" },
      placed: ["r:when:0"],
    },
    { name: "a tile inserted between others", from: { r: "ab>" }, to: { r: "axb>" }, placed: ["r:when:1"] },
    { name: "a tile put in the place of another", from: { r: "abc>" }, to: { r: "axc>" }, placed: ["r:when:1"] },
    { name: "a tile replaced by an equal one", from: { r: "abc>" }, to: { r: "abc>" }, placed: [] },
    { name: "a tile removed, the ones after it shifting", from: { r: "abc>" }, to: { r: "bc>" }, placed: [] },
    { name: "one of two equal tiles removed", from: { r: "aab>" }, to: { r: "ab>" }, placed: [] },
    {
      name: "another tile inserted between two equal ones",
      from: { r: "aa>" },
      to: { r: "axa>" },
      placed: ["r:when:1"],
    },
    // The states cannot say which of the equal tiles is the new one; the last is taken.
    { name: "an equal tile added beside its equal", from: { r: "ab>" }, to: { r: "aab>" }, placed: ["r:when:1"] },
    { name: "an equal tile added among two equal ones", from: { r: "aa>" }, to: { r: "aaa>" }, placed: ["r:when:2"] },
    {
      name: "several tiles in several rules",
      from: { r: "a>b", s: ">" },
      to: { r: "ax>by", s: "z>" },
      placed: ["r:when:1", "r:do:1", "s:when:0"],
    },
    {
      name: "a rule arriving with tiles",
      from: { r: "a>" },
      to: { r: "a>", n: "ab>c" },
      placed: ["n:when:0", "n:when:1", "n:do:0"],
    },
    { name: "an empty rule arriving", from: { r: "a>" }, to: { r: "a>", n: ">" }, placed: [] },
    { name: "rules changing places", from: { r: "a>b", s: "c>d" }, to: { s: "c>d", r: "a>b" }, placed: [] },
    { name: "a rule removed", from: { r: "a>b", s: "c>d" }, to: { s: "c>d" }, placed: [] },
  ];
  for (const { name, from, to, placed } of cases) {
    test(name, () => {
      assert.deepEqual(spell(findPlacedTiles(rules(from), rules(to))), placed);
    });
  }
});

let services: BrainServices;
let see: IBrainTileDef;
let hear: IBrainTileDef;
let move: IBrainTileDef;

before(() => {
  services = __test__createBrainServices();
  see = makeSensor(services, "placed-see");
  hear = makeSensor(services, "placed-hear");
  move = makeActuator(services, "placed-move");
  for (const tileDef of [see, hear, move]) services.edit.tiles.registerTileDef(tileDef);
});

/** A number literal registered in `brainDef`'s catalog. */
function numberLiteral(brainDef: BrainDef, value: number): IBrainTileDef {
  const factory = services.edit.tiles.get(mkLiteralFactoryTileId(CoreLiteralFactoryId.Number)) as BrainTileFactoryDef;
  const literal = manufactureLiteralTile(factory, brainDef.catalog(), value);
  assert.ok(literal);
  return literal;
}

/**
 * A page of a rule reading `see > move` and an empty rule below it, watched.
 * `placedBy` runs edits as one piece of code and answers what they placed, each
 * tile as `side:index`, or undefined when nothing was reported.
 */
function watchedPage() {
  const { brainDef, pageDef, ruleDef } = makeBrain(services, [see], [move]);
  const lower = pageDef.appendNewRule();
  const history = new BrainCommandHistory();
  let reported: PlacedRuleTile[] | undefined;
  const stop = watchPlacedTiles(history, brainDef, (tiles) => {
    reported = [...(reported ?? []), ...tiles];
  });
  const placedBy = async (edits: () => void): Promise<string[] | undefined> => {
    reported = undefined;
    edits();
    await Promise.resolve();
    return reported && spell(reported).map((word) => word.slice(word.indexOf(":") + 1));
  };
  return { brainDef, pageDef: pageDef as BrainPageDef, ruleDef, lower, history, placedBy, stop };
}

describe("tiles reported placed by an edit", () => {
  test("a tool's edit reports as the person's does", async () => {
    const { ruleDef, history, placedBy } = watchedPage();
    const add = () => history.executeCommand(new AddTileCommand(ruleDef, RuleSide.When, hear));
    assert.deepEqual(await placedBy(add), ["when:1"]);
    assert.deepEqual(await placedBy(() => history.runAs(BrainEditOrigin.Tool, add)), ["when:2"]);
  });

  test("undoing a removal and redoing a placement each report the tile they bring back", async () => {
    const { ruleDef, history, placedBy } = watchedPage();
    const removal = new RemoveTileCommand(ruleDef, RuleSide.When, 0);
    assert.deepEqual(await placedBy(() => history.executeCommand(removal)), undefined);
    assert.deepEqual(await placedBy(() => history.undo()), ["when:0"]);
    await placedBy(() => history.executeCommand(new InsertTileCommand(ruleDef, RuleSide.When, 0, hear)));
    assert.equal(await placedBy(() => history.undo()), undefined);
    assert.deepEqual(await placedBy(() => history.redo()), ["when:0"]);
  });

  test("each step of a batch reports as it lands, and its close reports nothing more", async () => {
    const { ruleDef, lower, history, placedBy } = watchedPage();
    history.beginBatch("Edit");
    const step = (command: BrainCommand) => placedBy(() => history.executeCommand(command));
    assert.deepEqual(await step(new AddTileCommand(ruleDef, RuleSide.When, hear)), ["when:1"]);
    assert.deepEqual(await step(new AddTileCommand(lower, RuleSide.Do, move)), ["do:0"]);
    assert.equal(await placedBy(() => history.endBatch()), undefined);
    assert.equal(await placedBy(() => history.undo()), undefined);
    assert.deepEqual(await placedBy(() => history.redo()), ["when:1", "do:0"]);
  });

  test("an aborted batch does not report the tiles it restores", async () => {
    // Aborting leaves the page as it stood before the batch, so nothing was placed.
    const { ruleDef, history, placedBy } = watchedPage();
    const replace = () => {
      history.beginBatch("Edit");
      history.executeCommand(new ReplaceTileCommand(ruleDef, RuleSide.When, 0, hear));
    };
    assert.deepEqual(await placedBy(replace), ["when:0"]);
    assert.equal(await placedBy(() => history.abortBatch()), undefined);
    const refusedAtOnce = await placedBy(() => {
      replace();
      history.abortBatch();
    });
    assert.equal(refusedAtOnce, undefined);
    assert.deepEqual(await placedBy(replace), ["when:0"]);
  });

  test("a rule held from the keyboard reports nothing as it moves, is set down, or is given back", async () => {
    const { pageDef, ruleDef, history, placedBy } = watchedPage();
    for (const release of [() => history.endBatch(), () => history.abortBatch()]) {
      history.beginBatch("Move rule");
      const from = pageDef.children().indexOf(ruleDef);
      const step = from === 0 ? new MoveRuleDownCommand(ruleDef) : new MoveRuleUpCommand(ruleDef);
      assert.equal(await placedBy(() => history.executeCommand(step)), undefined);
      assert.notEqual(pageDef.children().indexOf(ruleDef), from);
      assert.equal(await placedBy(release), undefined);
    }
  });

  test("a batch opened after a literal was edited in place reports its steps", async () => {
    // While a batch is open the newest history entry is still the literal's edit.
    const { brainDef, ruleDef, history, placedBy } = watchedPage();
    const [five, six] = [numberLiteral(brainDef, 5), numberLiteral(brainDef, 6)];
    history.executeCommand(new AddTileCommand(ruleDef, RuleSide.Do, five));
    history.executeCommand(new EditPlacedLiteralCommand(ruleDef, RuleSide.Do, 1, six));
    history.beginBatch("Edit");
    const step = () => history.executeCommand(new AddTileCommand(ruleDef, RuleSide.When, hear));
    assert.deepEqual(await placedBy(step), ["when:1"]);
  });

  test("an edit taken straight back reports no tile", async () => {
    // The assistant's rejected proposals run this way: undoing the replacement
    // puts the first tile back, which on its own would read as placing it.
    const { ruleDef, history, placedBy } = watchedPage();
    const placed = await placedBy(() => {
      history.executeCommand(new ReplaceTileCommand(ruleDef, RuleSide.When, 0, hear));
      history.undo();
    });
    assert.equal(placed, undefined);
  });

  test("moving, indenting and outdenting a rule report no tile", async () => {
    const { pageDef, ruleDef, history, placedBy } = watchedPage();
    history.executeCommand(new AddRuleCommand(pageDef));
    const last = pageDef.children().get(2) as BrainRuleDef;
    await placedBy(() => history.executeCommand(new AddTileCommand(last, RuleSide.When, see)));
    assert.deepEqual(await placedBy(() => history.executeCommand(new MoveRuleUpCommand(last))), undefined);
    assert.deepEqual(await placedBy(() => history.executeCommand(new IndentRuleCommand(last))), undefined);
    assert.equal(last.ancestor(), ruleDef);
    assert.deepEqual(await placedBy(() => history.executeCommand(new OutdentRuleCommand(last))), undefined);
  });

  test("a pasted rule reports every tile it holds, and so does a deleted rule brought back", async () => {
    const { ruleDef, history, placedBy } = watchedPage();
    copyRuleToClipboard(ruleDef);
    const paste = new PasteRulesCommand(ruleDef, "after", (destBrain) =>
      List.from(deserializeAllRulesFromClipboard(destBrain, [services.edit.tiles], services))
    );
    assert.deepEqual(await placedBy(() => history.executeCommand(paste)), ["when:0", "do:0"]);
    assert.deepEqual(await placedBy(() => history.executeCommand(new DeleteRuleCommand(ruleDef))), undefined);
    assert.deepEqual(await placedBy(() => history.undo()), ["when:0", "do:0"]);
  });

  test("a literal edited in place reports nothing, done, undone or redone, where a replacement reports", async () => {
    const { brainDef, ruleDef, history, placedBy } = watchedPage();
    const [five, six] = [numberLiteral(brainDef, 5), numberLiteral(brainDef, 6)];
    await placedBy(() => history.executeCommand(new AddTileCommand(ruleDef, RuleSide.Do, five)));
    const edit = new EditPlacedLiteralCommand(ruleDef, RuleSide.Do, 1, six);
    assert.equal(await placedBy(() => history.executeCommand(edit)), undefined);
    assert.equal(await placedBy(() => history.undo()), undefined);
    assert.equal(await placedBy(() => history.redo()), undefined);
    const replacement = new ReplaceTileCommand(ruleDef, RuleSide.Do, 1, five);
    assert.deepEqual(await placedBy(() => history.executeCommand(replacement)), ["do:1"]);
  });

  test("the editor's own changes and a whole-brain load report no tile", async () => {
    const { brainDef, ruleDef, history, placedBy } = watchedPage();
    const add = () => history.executeCommand(new AddTileCommand(ruleDef, RuleSide.When, hear));
    assert.equal(await placedBy(() => history.runAs(BrainEditOrigin.Editor, add)), undefined);
    const other = makeBrain(services, [hear], [move]).brainDef;
    assert.deepEqual(await placedBy(() => replaceBrainContent(history, brainDef, other)), undefined);
    assert.equal(await placedBy(() => history.undo()), undefined);
  });

  test("a stopped watcher reports nothing, a report already due included", async () => {
    const { ruleDef, history, placedBy, stop } = watchedPage();
    const placed = await placedBy(() => {
      history.executeCommand(new AddTileCommand(ruleDef, RuleSide.When, hear));
      stop();
    });
    assert.equal(placed, undefined);
  });
});

describe("placements still waiting to show", () => {
  const placed = (placedAt: number): TilePlacement => ({ tiles: [], placedAt });

  test("a placement joins those of the steps just before it", () => {
    const [first, second] = [placed(1000), placed(1120)];
    assert.deepEqual(addPlacement(addPlacement([], first), second), [first, second]);
  });

  test("a placement whose wait is over is dropped as another joins", () => {
    const first = placed(1000);
    const later = placed(first.placedAt + placementWaitMs(first, first.placedAt));
    assert.deepEqual(addPlacement([first], later), [later]);
  });
});

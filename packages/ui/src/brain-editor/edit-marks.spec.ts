/**
 * Pins what an edit counts as placed and as removed: by comparing two states of
 * a page, and by running the editor's own commands through a watched history.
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
import {
  addEditMarks,
  type EditMark,
  type EditMarks,
  editMarkHolds,
  editMarksWaitMs,
  findEditMarks,
  type PageSnapshot,
  watchEditMarks,
} from "./edit-marks";
import { replaceBrainContent } from "./editor-session";
import { copyRuleToClipboard, deserializeAllRulesFromClipboard } from "./rule-clipboard";
import { makeActuator, makeBrain, makeSensor } from "./test-only-rule-fixtures";
import { EditPlacedLiteralCommand } from "./tile-menu-model";

/**
 * A page written as `{ ruleId: "when ids > do ids" }`, top rule first, each tile
 * id a single letter. A rule id is a path: `r/c` is nested under `r`.
 */
type PageSpec = Readonly<Record<string, string>>;

/** The page `pageId` that `spec` writes. */
function page(spec: PageSpec, pageId = "page"): PageSnapshot {
  const rules = Object.entries(spec).map(([ruleId, sides]) => {
    const [whenIds, doIds] = sides.split(">");
    const parentId = ruleId.includes("/") ? ruleId.slice(0, ruleId.lastIndexOf("/")) : undefined;
    return { ruleId, parentId, whenTileIds: [...whenIds], doTileIds: [...doIds] };
  });
  return { pageId, rules };
}

/**
 * Marks as words: `+rule:side:index` for a placed tile, `-rule:side:index` for
 * the gap ahead of that index, and `-rule after|before neighbor` for a rule.
 */
function spell(marks: readonly EditMark[]): string[] {
  return marks.map((mark) => {
    if (mark.kind === "rule-removed") {
      return `-${mark.ruleId} ${mark.neighbor ? `${mark.neighbor.edge} ${mark.neighbor.ruleId}` : "alone"}`;
    }
    const place = `${mark.ruleId}:${mark.side === RuleSide.When ? "when" : "do"}:${mark.tileIndex}`;
    return `${mark.kind === "tile-placed" ? "+" : "-"}${place}`;
  });
}

describe("marks found between two states of a page", () => {
  const cases: readonly (readonly [string, PageSpec, PageSpec, readonly string[]])[] = [
    ["nothing changed", { r: "ab>c" }, { r: "ab>c" }, []],

    ["a tile added at the end", { r: "a>" }, { r: "ab>" }, ["+r:when:1"]],
    ["a tile added to the other side", { r: "a>" }, { r: "a>b" }, ["+r:do:0"]],
    ["a tile inserted before others, which only shift", { r: "ab>" }, { r: "xab>" }, ["+r:when:0"]],
    ["a tile inserted between others", { r: "ab>" }, { r: "axb>" }, ["+r:when:1"]],
    ["another tile inserted between two equal ones", { r: "aa>" }, { r: "axa>" }, ["+r:when:1"]],
    // The states alone cannot say which of the equal tiles is the new one; the last is taken.
    ["an equal tile added beside its equal", { r: "ab>" }, { r: "aab>" }, ["+r:when:1"]],
    ["an equal tile added among two equal ones", { r: "aa>" }, { r: "aaa>" }, ["+r:when:2"]],
    [
      "several tiles in several rules",
      { r: "a>b", s: ">" },
      { r: "ax>by", s: "z>" },
      ["+r:when:1", "+r:do:1", "+s:when:0"],
    ],
    ["a rule arriving with tiles", { r: "a>" }, { r: "a>", n: "ab>c" }, ["+n:when:0", "+n:when:1", "+n:do:0"]],
    ["an empty rule arriving", { r: "a>" }, { r: "a>", n: ">" }, []],

    ["a tile put in the place of another, which leaves no gap", { r: "abc>" }, { r: "axc>" }, ["+r:when:1"]],
    ["two tiles replaced by one", { r: "abc>" }, { r: "xc>" }, ["+r:when:0"]],
    ["a tile replaced by an equal one", { r: "abc>" }, { r: "abc>" }, []],
    ["one tile replaced and another removed", { r: "abc>" }, { r: "xb>" }, ["+r:when:0", "-r:when:2"]],

    ["the first tile removed, the ones after it shifting", { r: "abc>" }, { r: "bc>" }, ["-r:when:0"]],
    ["a tile removed between others", { r: "abc>" }, { r: "ac>" }, ["-r:when:1"]],
    ["the last tile removed", { r: "a>bc" }, { r: "a>b" }, ["-r:do:1"]],
    ["the only tile of a side removed", { r: "a>b" }, { r: ">b" }, ["-r:when:0"]],
    ["tiles removed side by side, which leave one gap", { r: "abcd>" }, { r: "ad>" }, ["-r:when:1"]],
    ["tiles removed on either side of one that stays", { r: "abc>" }, { r: "b>" }, ["-r:when:0", "-r:when:1"]],
    // The states alone cannot say which of the equal tiles went; the last is taken.
    ["one of two equal tiles removed", { r: "aab>" }, { r: "ab>" }, ["-r:when:1"]],

    ["rules changing places", { r: "a>b", s: "c>d" }, { s: "c>d", r: "a>b" }, []],
    ["a rule removed below another, whatever it held", { r: "a>b", s: "cc>d" }, { r: "a>b" }, ["-s after r"]],
    ["the first rule removed", { r: "a>b", s: "c>d" }, { s: "c>d" }, ["-r before s"]],
    ["the only rule removed", { r: "a>b" }, {}, ["-r alone"]],
    [
      "a rule removed with those nested under it",
      { q: ">", r: "a>", "r/c": "b>", "r/c/d": "c>", s: ">" },
      { q: ">", s: ">" },
      ["-r after q"],
    ],
    ["a nested rule removed", { r: "a>", "r/c": "b>", "r/d": ">" }, { r: "a>", "r/d": ">" }, ["-r/c after r"]],
    [
      "a rule removed below a family that stays",
      { r: ">", "r/c": ">", s: ">" },
      { r: ">", "r/c": ">" },
      ["-s after r/c"],
    ],
  ];
  for (const [name, from, to, marks] of cases) {
    test(name, () => assert.deepEqual(spell(findEditMarks([page(from)], [page(to)])), marks));
  }

  // Each case reads one change of the tiles of `r`'s WHEN side at the place the edit touched.
  const touchedCases: readonly (readonly [string, string, string, number, readonly string[]])[] = [
    ["the first of three equal tiles removed", "aaa", "aa", 0, ["-r:when:0"]],
    ["the middle one of three equal tiles removed", "aaa", "aa", 1, ["-r:when:1"]],
    ["the last of three equal tiles removed", "aaa", "aa", 2, ["-r:when:2"]],
    ["an equal tile inserted ahead of a run", "baa", "baaa", 1, ["+r:when:1"]],
    ["an equal tile inserted inside a run", "aab", "aaab", 1, ["+r:when:1"]],
    ["a tile replaced by one equal to the run after it", "abb", "bbb", 0, ["+r:when:0"]],
    ["a tile replaced by an equal one", "aaa", "aaa", 1, []],
    // One tile at the touched place accounts for neither change, so the states alone are read.
    ["two equal tiles removed", "aaa", "a", 0, ["-r:when:1"]],
    ["a tile placed elsewhere than at the touched place", "ab", "abc", 0, ["+r:when:2"]],
  ];
  for (const [name, from, to, tileIndex, marks] of touchedCases) {
    test(`at a known place: ${name}`, () => {
      const touched = { ruleId: "r", side: RuleSide.When, tileIndex };
      const [earlier, later] = [page({ r: `${from}>` }), page({ r: `${to}>` })];
      assert.deepEqual(spell(findEditMarks([earlier], [later], touched)), marks);
    });
  }

  test("a page removed with its rules leaves none, and neither does the page taking its place", () => {
    const [first, second] = [page({ r: "a>b" }, "first"), page({ s: "c>d" }, "second")];
    assert.deepEqual(findEditMarks([first, second], [first]), []);
    assert.deepEqual(findEditMarks([first], [page({ n: ">" }, "blank")]), []);
  });

  test("a rule moved to a page of its own leaves none", () => {
    const [first, second] = [page({ r: "a>b", s: "c>d" }, "first"), page({}, "second")];
    assert.deepEqual(findEditMarks([first, second], [page({ r: "a>b" }, "first"), page({ s: "c>d" }, "second")]), []);
  });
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
 * `marksOf` runs edits as one piece of code and answers the marks they left, a
 * tile or a gap spelled without its rule, or undefined when nothing was reported.
 */
function watchedPage() {
  const { brainDef, pageDef, ruleDef } = makeBrain(services, [see], [move]);
  const lower = pageDef.appendNewRule();
  const history = new BrainCommandHistory();
  let reported: EditMark[] | undefined;
  const stop = watchEditMarks(history, brainDef, (marks) => {
    reported = [...(reported ?? []), ...marks];
  });
  const marksOf = async (edits: () => void): Promise<string[] | undefined> => {
    reported = undefined;
    edits();
    await Promise.resolve();
    return reported && spell(reported).map((word) => word.replace(/^(.)[^:]*:/, "$1").replace(/^-.* /, "-rule "));
  };
  return { brainDef, pageDef: pageDef as BrainPageDef, ruleDef, lower, history, marksOf, stop };
}

describe("marks an edit reports", () => {
  test("a tool's edit reports as the person's does", async () => {
    const { ruleDef, history, marksOf } = watchedPage();
    const add = () => history.executeCommand(new AddTileCommand(ruleDef, RuleSide.When, hear));
    assert.deepEqual(await marksOf(add), ["+when:1"]);
    assert.deepEqual(await marksOf(() => history.runAs(BrainEditOrigin.Tool, add)), ["+when:2"]);
  });

  test("a removal and an undone placement leave a gap; their undo and redo place the tile again", async () => {
    const { ruleDef, history, marksOf } = watchedPage();
    const removal = new RemoveTileCommand(ruleDef, RuleSide.When, 0);
    assert.deepEqual(await marksOf(() => history.executeCommand(removal)), ["-when:0"]);
    assert.deepEqual(await marksOf(() => history.undo()), ["+when:0"]);
    await marksOf(() => history.executeCommand(new InsertTileCommand(ruleDef, RuleSide.When, 0, hear)));
    assert.deepEqual(await marksOf(() => history.undo()), ["-when:0"]);
    assert.deepEqual(await marksOf(() => history.redo()), ["+when:0"]);
  });

  test("each step of a batch reports as it lands, and its close reports nothing more", async () => {
    const { ruleDef, lower, history, marksOf } = watchedPage();
    history.beginBatch("Edit");
    const step = (command: BrainCommand) => marksOf(() => history.executeCommand(command));
    assert.deepEqual(await step(new AddTileCommand(ruleDef, RuleSide.When, hear)), ["+when:1"]);
    assert.deepEqual(await step(new AddTileCommand(lower, RuleSide.Do, move)), ["+do:0"]);
    assert.equal(await marksOf(() => history.endBatch()), undefined);
    assert.deepEqual(await marksOf(() => history.undo()), ["-when:1", "-do:0"]);
    assert.deepEqual(await marksOf(() => history.redo()), ["+when:1", "+do:0"]);
  });

  test("an aborted batch reports neither the tiles it restores nor those it takes away", async () => {
    // Aborting leaves the page as it stood before the batch, so nothing was placed or removed.
    const { ruleDef, history, marksOf } = watchedPage();
    const replace = () => {
      history.beginBatch("Edit");
      history.executeCommand(new ReplaceTileCommand(ruleDef, RuleSide.When, 0, hear));
    };
    assert.deepEqual(await marksOf(replace), ["+when:0"]);
    assert.equal(await marksOf(() => history.abortBatch()), undefined);
    const refusedAtOnce = await marksOf(() => {
      replace();
      history.abortBatch();
    });
    assert.equal(refusedAtOnce, undefined);
    assert.deepEqual(await marksOf(replace), ["+when:0"]);
  });

  test("a rule held from the keyboard reports nothing as it moves, is set down, or is given back", async () => {
    const { pageDef, ruleDef, history, marksOf } = watchedPage();
    for (const release of [() => history.endBatch(), () => history.abortBatch()]) {
      history.beginBatch("Move rule");
      const from = pageDef.children().indexOf(ruleDef);
      const step = from === 0 ? new MoveRuleDownCommand(ruleDef) : new MoveRuleUpCommand(ruleDef);
      assert.equal(await marksOf(() => history.executeCommand(step)), undefined);
      assert.notEqual(pageDef.children().indexOf(ruleDef), from);
      assert.equal(await marksOf(release), undefined);
    }
  });

  test("a batch opened after a literal was edited in place reports its steps", async () => {
    const { brainDef, ruleDef, history, marksOf } = watchedPage();
    const [five, six] = [numberLiteral(brainDef, 5), numberLiteral(brainDef, 6)];
    history.executeCommand(new AddTileCommand(ruleDef, RuleSide.Do, five));
    history.executeCommand(new EditPlacedLiteralCommand(ruleDef, RuleSide.Do, 1, six));
    history.beginBatch("Edit");
    const step = () => history.executeCommand(new AddTileCommand(ruleDef, RuleSide.When, hear));
    assert.deepEqual(await marksOf(step), ["+when:1"]);
    const edit = new EditPlacedLiteralCommand(ruleDef, RuleSide.Do, 1, five);
    assert.equal(await marksOf(() => history.executeCommand(edit)), undefined);
  });

  describe("among equal tiles", () => {
    /** A watched page whose upper rule reads `see see see > move`. */
    function threeEqual() {
      const watched = watchedPage();
      watched.ruleDef.when().appendTile(see);
      watched.ruleDef.when().appendTile(see);
      const history = new BrainCommandHistory();
      watched.stop();
      let reported: EditMark[] = [];
      watchEditMarks(history, watched.brainDef, (marks) => {
        reported = [...marks];
      });
      const marksOf = async (edits: () => void): Promise<string[]> => {
        reported = [];
        edits();
        await Promise.resolve();
        return spell(reported).map((word) => word.replace(/^(.)[^:]*:/, "$1"));
      };
      return { ruleDef: watched.ruleDef, history, marksOf };
    }

    for (const tileIndex of [0, 1]) {
      test(`a removal at ${tileIndex} marks that place, done, undone and redone`, async () => {
        const { ruleDef, history, marksOf } = threeEqual();
        const removal = new RemoveTileCommand(ruleDef, RuleSide.When, tileIndex);
        assert.deepEqual(await marksOf(() => history.executeCommand(removal)), [`-when:${tileIndex}`]);
        assert.deepEqual(await marksOf(() => history.undo()), [`+when:${tileIndex}`]);
        assert.deepEqual(await marksOf(() => history.redo()), [`-when:${tileIndex}`]);
      });
    }

    test("an insertion ahead of the run marks that place, done, undone and redone", async () => {
      const { ruleDef, history, marksOf } = threeEqual();
      const insertion = new InsertTileCommand(ruleDef, RuleSide.When, 0, see);
      assert.deepEqual(await marksOf(() => history.executeCommand(insertion)), ["+when:0"]);
      assert.deepEqual(await marksOf(() => history.undo()), ["-when:0"]);
      assert.deepEqual(await marksOf(() => history.redo()), ["+when:0"]);
    });

    test("each step of a batch marks its own place, and undoing them together marks the end of the run", async () => {
      const { ruleDef, history, marksOf } = threeEqual();
      const removeFirst = () => history.executeCommand(new RemoveTileCommand(ruleDef, RuleSide.When, 0));
      history.beginBatch("Edit");
      assert.deepEqual(await marksOf(removeFirst), ["-when:0"]);
      assert.deepEqual(await marksOf(removeFirst), ["-when:0"]);
      history.endBatch();
      assert.deepEqual(await marksOf(() => history.undo()), ["+when:1", "+when:2"]);
    });

    test("a batch of one command run at once marks its place, and so does its undo", async () => {
      // The assistant places a single tile this way.
      const { ruleDef, history, marksOf } = threeEqual();
      const placed = await marksOf(() => {
        history.beginBatch("Edit");
        history.executeCommand(new InsertTileCommand(ruleDef, RuleSide.When, 0, see));
        history.endBatch();
      });
      assert.deepEqual(placed, ["+when:0"]);
      assert.deepEqual(await marksOf(() => history.undo()), ["-when:0"]);
    });

    test("two removals run at once mark the end of the run", async () => {
      const { ruleDef, history, marksOf } = threeEqual();
      const removeFirst = () => history.executeCommand(new RemoveTileCommand(ruleDef, RuleSide.When, 0));
      const marks = await marksOf(() => {
        removeFirst();
        removeFirst();
      });
      assert.deepEqual(marks, ["-when:1"]);
    });
  });

  test("an edit taken straight back reports no tile", async () => {
    // The assistant's rejected proposals run this way: undoing the replacement
    // puts the first tile back, which on its own would read as placing it.
    const { ruleDef, history, marksOf } = watchedPage();
    const placed = await marksOf(() => {
      history.executeCommand(new ReplaceTileCommand(ruleDef, RuleSide.When, 0, hear));
      history.undo();
    });
    assert.equal(placed, undefined);
  });

  test("moving, indenting and outdenting a rule report no tile", async () => {
    const { pageDef, ruleDef, history, marksOf } = watchedPage();
    history.executeCommand(new AddRuleCommand(pageDef));
    const last = pageDef.children().get(2) as BrainRuleDef;
    await marksOf(() => history.executeCommand(new AddTileCommand(last, RuleSide.When, see)));
    assert.deepEqual(await marksOf(() => history.executeCommand(new MoveRuleUpCommand(last))), undefined);
    assert.deepEqual(await marksOf(() => history.executeCommand(new IndentRuleCommand(last))), undefined);
    assert.equal(last.ancestor(), ruleDef);
    assert.deepEqual(await marksOf(() => history.executeCommand(new OutdentRuleCommand(last))), undefined);
  });

  test("a rule pasted or brought back reports every tile it holds, and one taken away reports once", async () => {
    const { ruleDef, lower, history, marksOf } = watchedPage();
    copyRuleToClipboard(ruleDef);
    const paste = new PasteRulesCommand(ruleDef, "after", (destBrain) =>
      List.from(deserializeAllRulesFromClipboard(destBrain, [services.edit.tiles], services))
    );
    assert.deepEqual(await marksOf(() => history.executeCommand(paste)), ["+when:0", "+do:0"]);
    assert.equal((await marksOf(() => history.undo()))?.length, 1);
    const removal = await marksOf(() => history.executeCommand(new DeleteRuleCommand(ruleDef)));
    assert.deepEqual(removal, [`-rule ${lower.ruleId()}`]);
    assert.deepEqual(await marksOf(() => history.undo()), ["+when:0", "+do:0"]);
  });

  test("a literal edited in place reports nothing, done, undone or redone, where a replacement reports", async () => {
    const { brainDef, ruleDef, history, marksOf } = watchedPage();
    const [five, six] = [numberLiteral(brainDef, 5), numberLiteral(brainDef, 6)];
    await marksOf(() => history.executeCommand(new AddTileCommand(ruleDef, RuleSide.Do, five)));
    const edit = new EditPlacedLiteralCommand(ruleDef, RuleSide.Do, 1, six);
    assert.equal(await marksOf(() => history.executeCommand(edit)), undefined);
    assert.equal(await marksOf(() => history.undo()), undefined);
    assert.equal(await marksOf(() => history.redo()), undefined);
    const replacement = new ReplaceTileCommand(ruleDef, RuleSide.Do, 1, five);
    assert.deepEqual(await marksOf(() => history.executeCommand(replacement)), ["+do:1"]);
  });

  test("the editor's own changes and a whole-brain load report no tile", async () => {
    const { brainDef, ruleDef, history, marksOf } = watchedPage();
    const add = () => history.executeCommand(new AddTileCommand(ruleDef, RuleSide.When, hear));
    assert.equal(await marksOf(() => history.runAs(BrainEditOrigin.Editor, add)), undefined);
    const other = makeBrain(services, [hear], [move]).brainDef;
    assert.deepEqual(await marksOf(() => replaceBrainContent(history, brainDef, other)), undefined);
    assert.equal(await marksOf(() => history.undo()), undefined);
  });

  test("a stopped watcher reports nothing, a report already due included", async () => {
    const { ruleDef, history, marksOf, stop } = watchedPage();
    const placed = await marksOf(() => {
      history.executeCommand(new AddTileCommand(ruleDef, RuleSide.When, hear));
      stop();
    });
    assert.equal(placed, undefined);
  });
});

describe("marks still waiting to show", () => {
  const landed = (landedAt: number): EditMarks => ({ marks: [], landedAt });

  test("an edit joins those of the steps just before it", () => {
    const [first, second] = [landed(1000), landed(1120)];
    assert.deepEqual(addEditMarks(addEditMarks([], first), second), [first, second]);
  });

  test("an edit whose wait is over is dropped as another joins", () => {
    const first = landed(1000);
    const later = landed(first.landedAt + editMarksWaitMs(first, first.landedAt));
    assert.deepEqual(addEditMarks([first], later), [later]);
  });

  test("a mark holds until what it points out changes", () => {
    const { pageDef, ruleDef } = makeBrain(services, [see, hear], [move]);
    const ruleById = (ruleId: string) =>
      pageDef
        .children()
        .toArray()
        .find((rule) => rule.ruleId() === ruleId);
    const ruleId = ruleDef.ruleId();
    const placed: EditMark = { kind: "tile-placed", ruleId, side: RuleSide.When, tileIndex: 1, tileId: hear.tileId };
    const gap: EditMark = {
      kind: "tiles-removed",
      ruleId,
      side: RuleSide.When,
      tileIndex: 2,
      previousTileId: hear.tileId,
    };
    const removed: EditMark = { kind: "rule-removed", ruleId };
    const holding = () => [placed, gap, removed].map((mark) => editMarkHolds(mark, ruleById));

    assert.deepEqual(holding(), [true, true, false]);
    ruleDef.when().insertTileAtIndex(0, see);
    assert.deepEqual(holding(), [false, false, false]);
    new DeleteRuleCommand(ruleDef).execute();
    assert.deepEqual(holding(), [false, false, true]);
  });
});

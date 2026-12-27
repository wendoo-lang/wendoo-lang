/**
 * What the change list says of a turn's edits. Each case proposes real edits to
 * a real brain of the bridge's fake target, so the outcomes read here are the
 * ones a turn reports.
 *
 * Every brain opens with one page holding rule `a`, with rule `b` under it, and
 * rule `c`, then a blank rule. The first three wait for the signal and do
 * nothing yet.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { AuthoringWorkspace, ProposeEditInput } from "@wendoo/assistant-bridge";
import { createAuthoringWorkspace, proposeEdit, proposeEditBatch, readProject } from "@wendoo/assistant-bridge";
import { createTargetAdapter } from "@wendoo/assistant-bridge/testing";
import type { LandedCommand } from "@wendoo/assistant-harness";
import type { ChangeList } from "./change-list";
import { changeList } from "./change-list";
import { emitTile, loudlyTile, signalTile } from "./test-only-stand";

/** A turn over one brain, whose edits are kept as a turn's events carry them. */
class Turn {
  readonly workspace: AuthoringWorkspace = createAuthoringWorkspace(createTargetAdapter(), "signaller");
  readonly a: string;
  readonly b: string;
  readonly c: string;
  readonly blank: string;
  readonly pageId: string;
  private readonly before;
  private readonly landed: (readonly LandedCommand[])[] = [];

  constructor() {
    const page = readProject(this.workspace).pages[0]!;
    this.pageId = page.pageId;
    this.a = page.rules[0]!.ruleId;
    this.b = this.rule({ op: "addChildRule", parentRuleId: this.a });
    this.c = this.rule({ op: "addRule", pageIndex: 0 });
    for (const ruleId of [this.a, this.b, this.c]) this.edit(place(ruleId, "when", signalTile));
    this.blank = this.rule({ op: "addRule", pageIndex: 0 });
    this.landed.length = 0;
    this.before = readProject(this.workspace);
  }

  /** Land one edit as a proposal of its own. */
  edit(command: ProposeEditInput): LandedCommand {
    const outcome = proposeEdit(this.workspace, command);
    assert.ok(outcome.ok, JSON.stringify(outcome));
    this.landed.push([{ command, outcome }]);
    return { command, outcome };
  }

  /** Land one edit and answer the id of the rule it left. */
  rule(command: ProposeEditInput): string {
    return this.edit(command).outcome.rule!.ruleId;
  }

  /** Land several edits as one proposal. */
  async batch(...commands: ProposeEditInput[]): Promise<void> {
    const result = await proposeEditBatch(this.workspace, { commands });
    assert.ok(result.ok, JSON.stringify(result));
    this.landed.push(result.results.map((outcome, at) => ({ command: commands[at]!, outcome })));
  }

  changes(): ChangeList | undefined {
    return changeList(this.before, this.landed);
  }

  /** Each change as its kind, its rule and how far that stands in, page by page. */
  rows(): (readonly [string, string, number])[] {
    return (this.changes()?.pages ?? []).flatMap(({ rules }) =>
      rules.map(({ kind, rule }) => [kind, rule.ruleId, rule.depth] as const)
    );
  }
}

function place(ruleId: string, side: "when" | "do", ...tileIds: string[]): ProposeEditInput {
  return { op: "placeTiles", ruleId, side, tileIds };
}

function take(ruleId: string, side: "when" | "do", position: number): ProposeEditInput {
  return { op: "deleteTile", ruleId, side, position };
}

const ids = (tiles: readonly { readonly tileId: string }[]) => tiles.map(({ tileId }) => tileId);

describe("a rule that stood before the turn", () => {
  test("is changed once however many edits it took, and drawn as they left it", () => {
    const turn = new Turn();
    turn.edit(place(turn.a, "do", emitTile));
    turn.edit(place(turn.a, "do", loudlyTile));
    turn.edit(take(turn.a, "when", 0));

    assert.deepEqual(turn.rows(), [["changed", turn.a, 0]]);
    const { rule } = turn.changes()!.pages[0]!.rules[0]!;
    assert.deepEqual([ids(rule.when), ids(rule.do)], [[], [emitTile, loudlyTile]]);
  });

  test("is changed by a new trigger alone", () => {
    const turn = new Turn();
    turn.edit({ op: "setRuleTrigger", ruleId: turn.c, trigger: "otherwise" });

    assert.deepEqual(turn.rows(), [["changed", turn.c, 0]]);
    assert.equal(turn.changes()!.pages[0]!.rules[0]!.rule.trigger, "otherwise");
  });

  test("is not listed when it was changed and changed back", () => {
    const turn = new Turn();
    turn.edit(place(turn.a, "do", emitTile));
    turn.edit(take(turn.a, "do", 0));

    assert.equal(turn.changes(), undefined);
  });

  test("is not listed when only a rule under it changed", () => {
    const turn = new Turn();
    turn.edit(place(turn.b, "do", emitTile));

    assert.deepEqual(turn.rows(), [["changed", turn.b, 1]]);
  });

  test("is removed once it was changed and then taken out, drawn as the person knew it", () => {
    const turn = new Turn();
    turn.edit(place(turn.c, "do", emitTile));
    turn.edit({ op: "deleteRule", ruleId: turn.c });

    assert.deepEqual(turn.rows(), [["removed", turn.c, 0]]);
    const { rule } = turn.changes()!.pages[0]!.rules[0]!;
    assert.deepEqual([ids(rule.when), ids(rule.do)], [[signalTile], []]);
  });

  test("takes the rules under it along, each listed under it", () => {
    const turn = new Turn();
    turn.edit(place(turn.b, "do", emitTile));
    turn.edit({ op: "deleteRule", ruleId: turn.a });

    assert.deepEqual(turn.rows(), [
      ["removed", turn.a, 0],
      ["removed", turn.b, 1],
    ]);
    assert.deepEqual(turn.changes()!.rules, { added: 0, changed: 0, removed: 2 });
  });

  test("deleted and built again the same is a removal and an addition, because another rule stands elsewhere now", () => {
    const turn = new Turn();
    turn.edit({ op: "deleteRule", ruleId: turn.a });
    const rebuilt = turn.rule({ op: "addRule", pageIndex: 0 });
    turn.edit(place(rebuilt, "when", signalTile));

    assert.deepEqual(turn.rows(), [
      ["removed", turn.a, 0],
      ["removed", turn.b, 1],
      ["added", rebuilt, 0],
    ]);
  });
});

describe("a rule the turn moved", () => {
  const move = (ruleId: string, place: "before" | "after" | "under", targetRuleId: string): ProposeEditInput => ({
    op: "moveRule",
    ruleId,
    place,
    targetRuleId,
  });

  test("is changed, and neither the rules under it nor those it passed are", () => {
    const turn = new Turn();
    turn.edit(move(turn.a, "after", turn.c));

    assert.deepEqual(turn.rows(), [["changed", turn.a, 0]]);
    assert.deepEqual(turn.changes()!.rules, { added: 0, changed: 1, removed: 0 });
  });

  test("stands in as far as the rules it is under now", () => {
    const turn = new Turn();
    turn.edit(move(turn.c, "under", turn.b));
    turn.edit(move(turn.b, "before", turn.a));

    assert.deepEqual(turn.rows(), [
      ["changed", turn.c, 1],
      ["changed", turn.b, 0],
    ]);
  });

  test("is not listed when it was moved back, or moved to where it stood", () => {
    const turn = new Turn();
    turn.edit(move(turn.b, "after", turn.c));
    turn.edit(move(turn.b, "under", turn.a));
    turn.edit(move(turn.c, "after", turn.a));

    assert.equal(turn.changes(), undefined);
  });

  test("is not listed when the only rule it passed was taken out", () => {
    const turn = new Turn();
    turn.edit(move(turn.a, "after", turn.c));
    turn.edit({ op: "deleteRule", ruleId: turn.c });

    assert.deepEqual(turn.rows(), [["removed", turn.c, 0]]);
  });

  test("is added when the turn added it, and makes a blank rule it goes under count", async () => {
    const turn = new Turn();
    await turn.batch(
      { op: "addRule", pageIndex: 0 },
      { op: "addRule", pageIndex: 0 },
      place("#1", "when", signalTile),
      move("#1", "under", "#0")
    );

    assert.deepEqual(
      turn.rows().map(([kind, , depth]) => [kind, depth]),
      [
        ["added", 0],
        ["added", 1],
      ]
    );
  });
});

describe("a rule the turn added", () => {
  test("is added, not changed, whatever edits follow", () => {
    const turn = new Turn();
    const added = turn.rule({ op: "addRule", pageIndex: 0 });
    turn.edit(place(added, "when", signalTile));
    turn.edit(place(added, "do", emitTile));

    assert.deepEqual(turn.rows(), [["added", added, 0]]);
    assert.deepEqual(ids(turn.changes()!.pages[0]!.rules[0]!.rule.do), [emitTile]);
  });

  test("and took out again is not listed, with what stood under it", () => {
    const turn = new Turn();
    const added = turn.rule({ op: "addRule", pageIndex: 0 });
    turn.edit(place(turn.rule({ op: "addChildRule", parentRuleId: added }), "do", emitTile));
    turn.edit({ op: "deleteRule", ruleId: added });

    assert.equal(turn.changes(), undefined);
  });

  test("under a rule taken out since goes unlisted, and the rule it stood under is removed", () => {
    const turn = new Turn();
    turn.edit(place(turn.rule({ op: "addChildRule", parentRuleId: turn.c }), "do", emitTile));
    turn.edit({ op: "deleteRule", ruleId: turn.c });

    assert.deepEqual(turn.rows(), [["removed", turn.c, 0]]);
  });

  test("stands in as far as the rules it is under, those of its own proposal included", async () => {
    const turn = new Turn();
    const under = turn.rule({ op: "addChildRule", parentRuleId: turn.b });
    turn.edit(place(under, "do", emitTile));
    await turn.batch(
      { op: "addRule", pageIndex: 0 },
      { op: "addChildRule", parentRuleId: "#0" },
      { op: "addChildRule", parentRuleId: "#1" },
      place("#2", "do", emitTile)
    );

    assert.deepEqual(
      turn.rows().map(([kind, , depth]) => [kind, depth]),
      [
        ["added", 2],
        ["added", 0],
        ["added", 1],
        ["added", 2],
      ]
    );
    assert.equal(turn.rows()[0]![1], under);
  });
});

describe("a blank rule counts as no rule", () => {
  test("so filling in one that stood there adds a rule", () => {
    const turn = new Turn();
    turn.edit(place(turn.blank, "when", signalTile));

    assert.deepEqual(turn.rows(), [["added", turn.blank, 0]]);
  });

  test("so deleting one that stood there changes nothing", () => {
    const turn = new Turn();
    turn.edit({ op: "deleteRule", ruleId: turn.blank });

    assert.equal(turn.changes(), undefined);
  });

  test("so one that stood there and was left blank is not listed", () => {
    const turn = new Turn();
    turn.edit(place(turn.blank, "do", emitTile));
    turn.edit(take(turn.blank, "do", 0));

    assert.equal(turn.changes(), undefined);
  });

  test("so one the turn added and left blank is not listed", () => {
    const turn = new Turn();
    turn.rule({ op: "addRule", pageIndex: 0 });

    assert.equal(turn.changes(), undefined);
  });

  test("but one emptied by the turn held something, so it changed", () => {
    const turn = new Turn();
    turn.edit(take(turn.c, "when", 0));

    assert.deepEqual(turn.rows(), [["changed", turn.c, 0]]);
  });

  test("and one that a later edit put a rule under is not blank", () => {
    const turn = new Turn();
    const added = turn.rule({ op: "addRule", pageIndex: 0 });
    const under = turn.rule({ op: "addChildRule", parentRuleId: added });
    turn.edit(place(under, "do", emitTile));

    assert.deepEqual(turn.rows(), [
      ["added", added, 0],
      ["added", under, 1],
    ]);
    turn.edit({ op: "deleteRule", ruleId: under });
    assert.equal(turn.changes(), undefined, "until that rule is taken out again");
  });
});

describe("pages", () => {
  /** Add a page and answer its id and the rule it arrived holding. */
  function addNight(turn: Turn): { pageId: string; opening: string } {
    const { outcome } = turn.edit({ op: "addPage", name: "Night" });
    return { pageId: outcome.page!.pageId, opening: outcome.rule!.ruleId };
  }

  const outline = (turn: Turn) =>
    turn.changes()?.pages.map(({ kind, page, rules, rulesGone }) => ({
      kind,
      name: page.name,
      rules: rules.map((change) => change.kind),
      rulesGone,
    }));

  test("an added page is listed without the empty rule it arrives with", () => {
    const turn = new Turn();
    addNight(turn);

    assert.deepEqual(outline(turn), [{ kind: "added", name: "Night", rules: [], rulesGone: 0 }]);
    assert.deepEqual(turn.changes()!.rules, { added: 0, changed: 0, removed: 0 });
  });

  test("the rule a page arrives with is added once it holds something", () => {
    const turn = new Turn();
    const { opening } = addNight(turn);
    turn.edit(place(opening, "do", emitTile));

    assert.deepEqual(outline(turn), [{ kind: "added", name: "Night", rules: ["added"], rulesGone: 0 }]);
  });

  test("changes stand under the page each is on, in the order the turn came to the pages", () => {
    const turn = new Turn();
    const { opening } = addNight(turn);
    turn.edit(place(turn.c, "do", emitTile));
    turn.edit(place(opening, "do", emitTile));

    assert.deepEqual(outline(turn), [
      { kind: "added", name: "Night", rules: ["added"], rulesGone: 0 },
      { kind: undefined, name: turn.changes()!.pages[1]!.page.name, rules: ["changed"], rulesGone: 0 },
    ]);
  });

  test("a page added and removed again is not listed, with the rules made on it", () => {
    const turn = new Turn();
    const { opening, pageId } = addNight(turn);
    turn.edit(place(opening, "do", emitTile));
    turn.edit({ op: "deletePage", pageId });

    assert.equal(turn.changes(), undefined);
  });

  test("a removed page is one row, which counts the rules it had and swallows what was done to them", () => {
    const turn = new Turn();
    addNight(turn);
    turn.edit(place(turn.c, "do", emitTile));
    turn.edit({ op: "deleteRule", ruleId: turn.a });
    turn.edit({ op: "deletePage", pageId: turn.pageId });

    const removed = outline(turn)!.find(({ kind }) => kind === "removed")!;
    assert.deepEqual([removed.rules, removed.rulesGone], [[], 3]);
    assert.deepEqual(turn.changes()!.rules, { added: 0, changed: 0, removed: 0 });
  });
});

test("a turn that landed nothing has no list", () => {
  assert.equal(new Turn().changes(), undefined);
});

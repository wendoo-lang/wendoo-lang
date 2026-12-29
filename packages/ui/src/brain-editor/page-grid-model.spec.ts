/**
 * Pins the page's selection grid: the cells a real brain's rules stand, in
 * reading order, and the steps the arrow keys take across them. The rules are
 * built through the real brain model and their add-tile controls answered by
 * the real suggestion oracle.
 *
 * Structural assertions only: every value asserted here is a cell, a cell key, a
 * column index, or a decision.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List, type ReadonlyList } from "@wendoo/core";
import type { BrainServices, ITileCatalog } from "@wendoo/core/brain";
import { RuleSide, RuleTriggerMode } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { availableTriggerModes } from "@wendoo/core/brain/language-service";
import { BrainDef, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import {
  decideMarkedRuleKey,
  decidePageGridKey,
  decidePageKey,
  kAppendRuleCell,
  type PageGridCell,
  type PageGridCursor,
  type PageGridKeyPress,
  pageGridCellKey,
  pageGridRows,
  type RuleCellDescriptor,
  resolvePageGridCursor,
  ruleMoveDirections,
} from "./page-grid-model";
import { makeActuator, makeSensor, removeShapers } from "./test-only-rule-fixtures";
import { sideOffersAppendedTile } from "./tile-offering";
import { triggerSwitchState } from "./trigger-mode";

let services: BrainServices;
let catalogs: ReadonlyList<ITileCatalog>;

before(() => {
  services = __test__createBrainServices();
  // A complete WHEN side then offers nothing, as a complete DO side does.
  removeShapers(services);
  catalogs = List.from<ITileCatalog>([services.edit.tiles]).asReadonly();
});

/** A brain page holding `count` rules, none of them holding a tile yet. */
function makePage(count: number): { pageDef: BrainPageDef; rules: BrainRuleDef[] } {
  const brainDef = BrainDef.emptyBrainDef(services);
  const pageDef = brainDef.pages().get(0) as BrainPageDef;
  const rules = [pageDef.children().get(0) as BrainRuleDef];
  while (rules.length < count) rules.push(pageDef.appendNewRule());
  return { pageDef, rules };
}

/** What `ruleDef` contributes to the grid, with both add-tile answers taken from the oracle. */
function describeRule(ruleDef: BrainRuleDef): RuleCellDescriptor {
  return {
    ruleId: ruleDef.ruleId(),
    whenTileCount: ruleDef.when().tiles().size(),
    doTileCount: ruleDef.do().tiles().size(),
    whenAppendable: sideOffersAppendedTile({ ruleDef, side: RuleSide.When, catalogs, services }),
    doAppendable: sideOffersAppendedTile({ ruleDef, side: RuleSide.Do, catalogs, services }),
    triggerSwitchable: triggerSwitchState(ruleDef.trigger(), availableTriggerModes(ruleDef)) !== "fixed",
  };
}

/**
 * A page of three rules: one complete on both sides, one complete on WHEN with
 * an empty DO, and one holding no tiles at all.
 */
function makeMixedPage() {
  const { rules } = makePage(3);
  const [both, whenOnly, bare] = rules;
  both.when().appendTile(makeSensor(services, "grid-both-see"));
  both.do().appendTile(makeActuator(services, "grid-both-move"));
  both.typecheck();
  whenOnly.when().appendTile(makeSensor(services, "grid-when-see"));
  whenOnly.typecheck();
  return { both, whenOnly, bare, rows: pageGridRows(rules.map(describeRule)) };
}

/** The cursor resting on `cell`, which the grid must hold. */
function cursorAt(rows: readonly (readonly PageGridCell[])[], cell: PageGridCell): PageGridCursor {
  const cursor = resolvePageGridCursor(rows, cell);
  assert.ok(cursor !== undefined && pageGridCellKey(cursor.cell) === pageGridCellKey(cell));
  return cursor;
}

/** Where `key` takes `cursor`, or undefined when the grid refuses the key. */
function step(
  rows: readonly (readonly PageGridCell[])[],
  cursor: PageGridCursor,
  key: string
): PageGridCursor | undefined {
  const result = decidePageGridKey(rows, cursor, key, "on-cell");
  return result.kind === "move" ? result.cursor : undefined;
}

describe("the cells a page stands", () => {
  test("a rule reads its handle and trigger switch, then each side's tiles and add-tile control", () => {
    const { bare, rows } = makeMixedPage();
    assert.deepEqual(rows[2], [
      { kind: "handle", ruleId: bare.ruleId() },
      { kind: "trigger", ruleId: bare.ruleId() },
      { kind: "append", ruleId: bare.ruleId(), side: RuleSide.When },
      { kind: "append", ruleId: bare.ruleId(), side: RuleSide.Do },
    ]);
  });

  test("a side the oracle offers nothing at stands no cell, and neither does a capsule with no choice of mode", () => {
    const { both, rows } = makeMixedPage();
    assert.deepEqual(rows[0], [
      { kind: "handle", ruleId: both.ruleId() },
      { kind: "tile", ruleId: both.ruleId(), side: RuleSide.When, tileIndex: 0 },
      { kind: "tile", ruleId: both.ruleId(), side: RuleSide.Do, tileIndex: 0 },
    ]);
  });

  test("a capsule whose mode its position rejects stands a cell, as one offering another mode does", () => {
    const { rules } = makePage(2);
    rules[1].setTrigger(RuleTriggerMode.Then);
    assert.ok(rules[1].indent(), "the second rule indents under the first");
    const rows = pageGridRows(rules.map(describeRule));

    assert.equal(triggerSwitchState(rules[1].trigger(), availableTriggerModes(rules[1])), "invalid");
    assert.deepEqual(rows[1][1], { kind: "trigger", ruleId: rules[1].ruleId() });
  });

  test("the two sides answer independently", () => {
    const { whenOnly, rows } = makeMixedPage();
    assert.deepEqual(rows[1], [
      { kind: "handle", ruleId: whenOnly.ruleId() },
      { kind: "trigger", ruleId: whenOnly.ruleId() },
      { kind: "tile", ruleId: whenOnly.ruleId(), side: RuleSide.When, tileIndex: 0 },
      { kind: "append", ruleId: whenOnly.ruleId(), side: RuleSide.Do },
    ]);
  });

  test("a rule contributes one row", () => {
    const { rules } = makePage(1);
    const rows = pageGridRows([describeRule(rules[0])]);
    assert.equal(rows.length, 2);
    assert.equal(rows[0][0].kind, "handle");
    assert.deepEqual(rows[1], [kAppendRuleCell]);
  });

  test("every cell of the page is addressed by its own key", () => {
    const { rows } = makeMixedPage();
    const keys = rows.flat().map(pageGridCellKey);
    assert.equal(new Set(keys).size, keys.length);
  });
});

describe("the row the page's add-rule control stands", () => {
  test("a page holding no rules stands it alone", () => {
    assert.deepEqual(pageGridRows([]), [[kAppendRuleCell]]);
  });

  test("a page of one rule stands it past that rule's row", () => {
    const { rules } = makePage(1);
    const rows = pageGridRows([describeRule(rules[0])]);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[1], [kAppendRuleCell]);
  });

  test("a page of several rules stands one row for each rule and one of it, at the end", () => {
    const { rules } = makePage(3);
    const rows = pageGridRows(rules.map(describeRule));
    assert.equal(rows.length, 4);
    assert.deepEqual(
      rows.slice(0, 3).map((row) => row[0]),
      rules.map((ruleDef) => ({ kind: "handle", ruleId: ruleDef.ruleId() }))
    );
    assert.deepEqual(rows[3], [kAppendRuleCell]);
    assert.equal(rows.filter((row) => row[0].kind === "append-rule").length, 1);
  });
});

describe("stepping across the page", () => {
  test("right and left walk the row the cursor stands in", () => {
    const { whenOnly, rows } = makeMixedPage();
    const handle = cursorAt(rows, { kind: "handle", ruleId: whenOnly.ruleId() });
    const trigger = step(rows, handle, "ArrowRight") as PageGridCursor;
    assert.deepEqual(trigger.cell, { kind: "trigger", ruleId: whenOnly.ruleId() });
    const whenTile = step(rows, trigger, "ArrowRight");
    assert.deepEqual(whenTile?.cell, { kind: "tile", ruleId: whenOnly.ruleId(), side: RuleSide.When, tileIndex: 0 });
    assert.deepEqual(step(rows, whenTile as PageGridCursor, "ArrowLeft")?.cell, trigger.cell);
    assert.deepEqual(step(rows, trigger, "ArrowLeft")?.cell, handle.cell);
  });

  test("right steps a capsule with no choice of mode over, reaching the WHEN tiles from the handle", () => {
    const { both, rows } = makeMixedPage();
    const handle = cursorAt(rows, { kind: "handle", ruleId: both.ruleId() });
    assert.deepEqual(step(rows, handle, "ArrowRight")?.cell, {
      kind: "tile",
      ruleId: both.ruleId(),
      side: RuleSide.When,
      tileIndex: 0,
    });
  });

  test("right steps over the side whose add-tile control stands no cell", () => {
    const { both, rows } = makeMixedPage();
    const whenTile = cursorAt(rows, { kind: "tile", ruleId: both.ruleId(), side: RuleSide.When, tileIndex: 0 });
    assert.deepEqual(step(rows, whenTile, "ArrowRight")?.cell, {
      kind: "tile",
      ruleId: both.ruleId(),
      side: RuleSide.Do,
      tileIndex: 0,
    });
  });

  test("down steps from a rule to the next rule", () => {
    const { both, whenOnly, bare, rows } = makeMixedPage();
    const handle = cursorAt(rows, { kind: "handle", ruleId: both.ruleId() });
    const next = step(rows, handle, "ArrowDown");
    assert.deepEqual(next?.cell, { kind: "handle", ruleId: whenOnly.ruleId() });
    assert.deepEqual(step(rows, next as PageGridCursor, "ArrowDown")?.cell, { kind: "handle", ruleId: bare.ruleId() });
  });

  test("up steps from a rule to the rule before it", () => {
    const { whenOnly, both, rows } = makeMixedPage();
    const nextHandle = cursorAt(rows, { kind: "handle", ruleId: whenOnly.ruleId() });
    assert.deepEqual(step(rows, nextHandle, "ArrowUp")?.cell, { kind: "handle", ruleId: both.ruleId() });
  });

  test("a step off either end of a row is refused", () => {
    const { both, rows } = makeMixedPage();
    const handle = cursorAt(rows, { kind: "handle", ruleId: both.ruleId() });
    assert.equal(step(rows, handle, "ArrowLeft"), undefined);
    const lastTile = cursorAt(rows, { kind: "tile", ruleId: both.ruleId(), side: RuleSide.Do, tileIndex: 0 });
    assert.equal(step(rows, lastTile, "ArrowRight"), undefined);
  });

  test("a step off the top or the bottom of the page is refused", () => {
    const { both, rows } = makeMixedPage();
    assert.equal(step(rows, cursorAt(rows, { kind: "handle", ruleId: both.ruleId() }), "ArrowUp"), undefined);
    assert.equal(step(rows, cursorAt(rows, kAppendRuleCell), "ArrowDown"), undefined);
  });

  test("down from the last rule reaches the add-rule control, and up returns", () => {
    const { bare, rows } = makeMixedPage();
    const lastHandle = cursorAt(rows, { kind: "handle", ruleId: bare.ruleId() });
    const appendRule = step(rows, lastHandle, "ArrowDown") as PageGridCursor;
    assert.deepEqual(appendRule.cell, kAppendRuleCell);
    assert.deepEqual(step(rows, appendRule, "ArrowUp")?.cell, lastHandle.cell);
  });

  test("the add-rule control stands its row alone, so neither side step moves", () => {
    const { rows } = makeMixedPage();
    const appendRule = cursorAt(rows, kAppendRuleCell);
    assert.equal(step(rows, appendRule, "ArrowLeft"), undefined);
    assert.equal(step(rows, appendRule, "ArrowRight"), undefined);
  });

  test("a key the grid does not walk by is refused", () => {
    const { both, rows } = makeMixedPage();
    const handle = cursorAt(rows, { kind: "handle", ruleId: both.ruleId() });
    for (const key of ["Enter", " ", "Home", "Tab", "a"]) {
      assert.equal(decidePageGridKey(rows, handle, key, "on-cell").kind, "inert");
    }
  });
});

describe("the column vertical movement holds", () => {
  test("a shorter row rests at its last cell and gives the column back on the next step", () => {
    const { both, whenOnly, rows } = makeMixedPage();
    const doEnd = cursorAt(rows, { kind: "append", ruleId: whenOnly.ruleId(), side: RuleSide.Do });
    assert.equal(doEnd.desiredColumn, 3);
    const shorter = step(rows, doEnd, "ArrowUp") as PageGridCursor;
    assert.deepEqual(shorter.cell, { kind: "tile", ruleId: both.ruleId(), side: RuleSide.Do, tileIndex: 0 });
    assert.equal(shorter.desiredColumn, 3);
    const returned = step(rows, shorter, "ArrowDown") as PageGridCursor;
    assert.deepEqual(returned.cell, doEnd.cell);
    assert.equal(returned.desiredColumn, 3);
  });

  test("a step along a row takes the column it lands in", () => {
    const { both, rows } = makeMixedPage();
    const lastTile = cursorAt(rows, { kind: "tile", ruleId: both.ruleId(), side: RuleSide.Do, tileIndex: 0 });
    const back = step(rows, lastTile, "ArrowLeft") as PageGridCursor;
    assert.equal(back.desiredColumn, 1);
    assert.equal((step(rows, back, "ArrowDown") as PageGridCursor).desiredColumn, 1);
  });
});

describe("what the grid leaves alone", () => {
  test("a key pressed inside a cell belongs to the control there", () => {
    const { whenOnly, rows } = makeMixedPage();
    const handle = cursorAt(rows, { kind: "handle", ruleId: whenOnly.ruleId() });
    for (const key of ["ArrowUp", "ArrowDown"]) {
      assert.equal(decidePageGridKey(rows, handle, key, "inside-cell").kind, "inert");
      assert.equal(decidePageGridKey(rows, handle, key, "on-cell").kind, "move");
    }
  });

  test("a cursor the page no longer holds moves nothing", () => {
    const { rows } = makeMixedPage();
    const gone: PageGridCursor = { cell: { kind: "handle", ruleId: "gone" }, desiredColumn: 0 };
    assert.equal(decidePageGridKey(rows, gone, "ArrowDown", "on-cell").kind, "inert");
  });
});

describe("where the selection rests", () => {
  test("the editor opens on the first rule's handle, whatever that rule holds", () => {
    const { both, rows } = makeMixedPage();
    assert.deepEqual(resolvePageGridCursor(rows).cell, { kind: "handle", ruleId: both.ruleId() });

    const { rules } = makePage(1);
    const bareRows = pageGridRows([describeRule(rules[0])]);
    assert.deepEqual(resolvePageGridCursor(bareRows).cell, { kind: "handle", ruleId: rules[0].ruleId() });
  });

  test("a cell the page has lost falls back to its own rule's handle", () => {
    const { whenOnly, rows } = makeMixedPage();
    const lost: PageGridCell = { kind: "tile", ruleId: whenOnly.ruleId(), side: RuleSide.Do, tileIndex: 4 };
    assert.deepEqual(resolvePageGridCursor(rows, lost).cell, { kind: "handle", ruleId: whenOnly.ruleId() });
  });

  test("a rule the page has lost falls back to the first cell", () => {
    const { both, rows } = makeMixedPage();
    assert.deepEqual(resolvePageGridCursor(rows, { kind: "trigger", ruleId: "gone" }).cell, {
      kind: "handle",
      ruleId: both.ruleId(),
    });
  });

  test("a page holding no rules rests on its add-rule control, the only cell it stands", () => {
    const rows = pageGridRows([]);
    assert.deepEqual(resolvePageGridCursor(rows).cell, kAppendRuleCell);
    assert.deepEqual(rows.flat(), [kAppendRuleCell]);
  });

  test("the add-rule control the page still stands keeps the selection", () => {
    const { rows } = makeMixedPage();
    assert.deepEqual(resolvePageGridCursor(rows, kAppendRuleCell).cell, kAppendRuleCell);
  });
});

describe("the steps a rule can take", () => {
  test("each move the model would carry out reads as one direction, in reading order", () => {
    assert.deepEqual(ruleMoveDirections({ canMoveUp: true, canMoveDown: true, canIndent: true, canOutdent: true }), [
      "up",
      "down",
      "outdent",
      "indent",
    ]);
  });

  test("the page's first rule offers neither up nor indent, having nothing above it", () => {
    const { rules } = makePage(3);
    const first = rules[0];
    assert.deepEqual(
      ruleMoveDirections({
        canMoveUp: first.canMoveUp(),
        canMoveDown: first.canMoveDown(),
        canIndent: first.canIndent(),
        canOutdent: first.canOutdent(),
      }),
      ["down"]
    );
  });

  test("the page's last rule offers no down", () => {
    const { rules } = makePage(3);
    const last = rules[2];
    assert.deepEqual(
      ruleMoveDirections({
        canMoveUp: last.canMoveUp(),
        canMoveDown: last.canMoveDown(),
        canIndent: last.canIndent(),
        canOutdent: last.canOutdent(),
      }),
      ["up", "indent"]
    );
  });

  test("a rule at the outermost indent offers no outdent, and offers one once nested", () => {
    const { rules } = makePage(3);
    const nested = rules[2];
    assert.equal(nested.canOutdent(), false);
    nested.indent();
    assert.equal(nested.canOutdent(), true);
    assert.deepEqual(
      ruleMoveDirections({
        canMoveUp: nested.canMoveUp(),
        canMoveDown: nested.canMoveDown(),
        canIndent: nested.canIndent(),
        canOutdent: nested.canOutdent(),
      }),
      ["outdent"]
    );
  });
});

describe("who the arrow keys belong to", () => {
  const onCell = (key: string, withCommand = false): PageGridKeyPress => ({ key, withCommand, placement: "on-cell" });

  /** The four arrow keys and the step each one takes a rule by. */
  const arrowMoves = [
    ["ArrowUp", "up"],
    ["ArrowDown", "down"],
    ["ArrowLeft", "outdent"],
    ["ArrowRight", "indent"],
  ] as const;

  /** The three rules of a page, and the cursor resting on the second one's handle. */
  function handleCursor() {
    const { rules } = makePage(3);
    const rows = pageGridRows(rules.map(describeRule));
    return { rules, rows, cursor: cursorAt(rows, { kind: "handle", ruleId: rules[1].ruleId() }) };
  }

  test("the arrows move the selection", () => {
    const { rows, cursor } = handleCursor();
    for (const key of ["ArrowUp", "ArrowDown", "ArrowRight"]) {
      assert.equal(decidePageKey(rows, cursor, onCell(key)).kind, "select");
    }
  });

  test("the modified arrows move the rule the selection stands on", () => {
    const { rules, rows, cursor } = handleCursor();
    for (const [key, direction] of arrowMoves) {
      assert.deepEqual(decidePageKey(rows, cursor, onCell(key, true)), {
        kind: "move-rule",
        ruleId: rules[1].ruleId(),
        direction,
      });
    }
  });

  test("every cell of a rule moves that one rule", () => {
    const { rules, rows } = handleCursor();
    for (const cell of [
      { kind: "handle", ruleId: rules[2].ruleId() },
      { kind: "append", ruleId: rules[2].ruleId(), side: RuleSide.When },
      { kind: "trigger", ruleId: rules[2].ruleId() },
    ] satisfies PageGridCell[]) {
      assert.deepEqual(decidePageKey(rows, cursorAt(rows, cell), onCell("ArrowUp", true)), {
        kind: "move-rule",
        ruleId: rules[2].ruleId(),
        direction: "up",
      });
    }
  });

  test("every arrow on a trigger capsule moves the selection and nothing else", () => {
    const { rules, rows } = handleCursor();
    const capsule = cursorAt(rows, { kind: "trigger", ruleId: rules[1].ruleId() });

    for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
      assert.equal(decidePageKey(rows, capsule, onCell(key)).kind, "select");
    }
  });

  test("every arrow on a capsule whose mode its position rejects moves the selection too", () => {
    const { rules } = makePage(3);
    rules[1].setTrigger(RuleTriggerMode.Then);
    assert.ok(rules[1].indent(), "the second rule indents under the first");
    const rows = pageGridRows(rules.map(describeRule));
    const capsule = cursorAt(rows, { kind: "trigger", ruleId: rules[1].ruleId() });

    assert.equal(triggerSwitchState(rules[1].trigger(), availableTriggerModes(rules[1])), "invalid");
    for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
      assert.equal(decidePageKey(rows, capsule, onCell(key)).kind, "select");
    }
  });

  test("a modified arrow held over the add-rule control is consumed, moving nothing", () => {
    const { rows } = handleCursor();
    const appendRule = cursorAt(rows, kAppendRuleCell);
    for (const [key] of arrowMoves) {
      assert.deepEqual(decidePageKey(rows, appendRule, onCell(key, true)), { kind: "consume" });
    }
  });

  test("a step the rule cannot take is refused by the capabilities the move reads", () => {
    const { rules, rows } = handleCursor();
    const first = cursorAt(rows, { kind: "handle", ruleId: rules[0].ruleId() });
    assert.deepEqual(decidePageKey(rows, first, onCell("ArrowUp", true)), {
      kind: "move-rule",
      ruleId: rules[0].ruleId(),
      direction: "up",
    });
    assert.equal(
      ruleMoveDirections({
        canMoveUp: rules[0].canMoveUp(),
        canMoveDown: rules[0].canMoveDown(),
        canIndent: rules[0].canIndent(),
        canOutdent: rules[0].canOutdent(),
      }).includes("up"),
      false
    );
  });

  test("Enter and Escape do nothing", () => {
    const { rows, cursor } = handleCursor();
    for (const key of ["Enter", "Escape"]) {
      assert.equal(decidePageKey(rows, cursor, onCell(key)).kind, "inert");
    }
  });

  test("a key arriving from inside a cell reaches no selection and no rule", () => {
    const { rows, cursor } = handleCursor();
    for (const withCommand of [false, true]) {
      const inside: PageGridKeyPress = { key: "ArrowUp", withCommand, placement: "inside-cell" };
      assert.equal(decidePageKey(rows, cursor, inside).kind, "inert");
    }
  });
});

describe("the keys of the marked rule", () => {
  const press = (key: string, withCommand = false) => ({ key, withCommand });
  const places = ["number", "bar"] as const;

  test("the arrows step it from its number and from the bar, with the modifier or without", () => {
    const steps = [
      ["ArrowUp", "up"],
      ["ArrowDown", "down"],
      ["ArrowLeft", "outdent"],
      ["ArrowRight", "indent"],
    ] as const;
    for (const on of places) {
      for (const [key, direction] of steps) {
        assert.deepEqual(decideMarkedRuleKey(press(key), on), { kind: "step", direction });
        assert.deepEqual(decideMarkedRuleKey(press(key, true), on), { kind: "step", direction });
      }
    }
  });

  test("the editing keys operate on the whole rule, a paste and a new rule going below it", () => {
    const operations = [
      [press("Delete"), "delete"],
      [press("Backspace"), "delete"],
      [press("c", true), "copy"],
      [press("x", true), "cut"],
      [press("v", true), "paste-below"],
      [press("Enter", true), "insert-below"],
    ] as const;
    for (const on of places) {
      for (const [pressed, operation] of operations) {
        assert.deepEqual(decideMarkedRuleKey(pressed, on), { kind: "operate", operation });
      }
    }
  });

  test("Escape puts it back", () => {
    for (const on of places) assert.deepEqual(decideMarkedRuleKey(press("Escape"), on), { kind: "put-back" });
  });

  test("Enter and Space let it go from its number, and are the control's own on the bar", () => {
    for (const key of ["Enter", " "]) {
      assert.deepEqual(decideMarkedRuleKey(press(key), "number"), { kind: "let-go" });
      assert.equal(decideMarkedRuleKey(press(key), "bar"), undefined);
    }
  });

  test("a held key repeats a step and nothing else", () => {
    const held = (key: string) => decideMarkedRuleKey({ key, withCommand: false, isRepeat: true }, "number");
    assert.deepEqual(held("ArrowDown"), { kind: "step", direction: "down" });
    for (const key of ["Delete", "Enter", " ", "Escape"]) assert.deepEqual(held(key), { kind: "none" });
  });

  test("Tab and typed characters are left to the browser", () => {
    for (const on of places) {
      for (const key of ["Tab", "a"]) assert.equal(decideMarkedRuleKey(press(key), on), undefined);
    }
  });
});

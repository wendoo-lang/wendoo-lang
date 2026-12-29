/**
 * Pins the keys that act on the page's selection: which subject each cell
 * stands for, which verb each key asks of it, where the selection lands once
 * that subject leaves the page, and what the suggestion oracle answers about a
 * tile pasted onto the other side of a rule.
 *
 * Structural assertions only: every value asserted here is a cell, an
 * operation, a column index, or a decision. The rules are built through the
 * real brain model and every oracle answer comes from the real suggestion
 * oracle over the real core catalog.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List, type ReadonlyList } from "@wendoo/core";
import type { BrainServices, IBrainTileDef, ITileCatalog } from "@wendoo/core/brain";
import { RuleSide, RuleTriggerMode } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { availableTriggerModes } from "@wendoo/core/brain/language-service";
import {
  AddRuleCommand,
  BrainCommandHistory,
  BrainDef,
  type BrainPageDef,
  type BrainRuleDef,
  InsertRuleCommand,
} from "@wendoo/core/brain/model";
import { CoreHostActions, mkActuatorTileId } from "@wendoo/core/runtime";
import { insertedRuleArmingSide } from "./PageGridContext";
import {
  decidePageGridOperation,
  kAppendRuleCell,
  type PageGridCell,
  type PageGridKeyPress,
  type PageGridOperation,
  type PageGridPosition,
  pageGridCellPosition,
  pageGridRows,
  type RuleCellDescriptor,
  resolvePageGridCursor,
} from "./page-grid-model";
import { makeBrain, makeSensor } from "./test-only-rule-fixtures";
import { positionOffersTile, sideOffersAppendedTile } from "./tile-offering";

let services: BrainServices;
let catalogs: ReadonlyList<ITileCatalog>;
let headOnlySensor: IBrainTileDef;

before(() => {
  services = __test__createBrainServices();
  catalogs = List.from<ITileCatalog>([services.edit.tiles]).asReadonly();
  headOnlySensor = makeSensor(services, "grid-head-only", true);
  services.edit.tiles.registerTileDef(headOnlySensor);
});

/** A core tile def by id, failing loudly when the catalog does not hold it. */
function coreTile(tileId: string): IBrainTileDef {
  const tileDef = services.edit.tiles.get(tileId);
  assert.ok(tileDef, `core tile not registered: ${tileId}`);
  return tileDef;
}

/** A head-only sensor, which the WHEN side of an empty rule takes and the DO side refuses. */
function whenSideTile(): IBrainTileDef {
  return headOnlySensor;
}

/** An actuator the DO side of an empty rule takes. */
function doSideTile(): IBrainTileDef {
  return coreTile(mkActuatorTileId(CoreHostActions.SwitchPage.key));
}

const onCell = (key: string, withCommand = false): PageGridKeyPress => ({ key, withCommand, placement: "on-cell" });
const insideCell = (key: string, withCommand = false): PageGridKeyPress => ({
  key,
  withCommand,
  placement: "inside-cell",
});

const kRuleId = "r7";
const handleCell: PageGridCell = { kind: "handle", ruleId: kRuleId };
const tileCell: PageGridCell = { kind: "tile", ruleId: kRuleId, side: RuleSide.When, tileIndex: 2 };
const appendCell: PageGridCell = { kind: "append", ruleId: kRuleId, side: RuleSide.Do };
const triggerCell: PageGridCell = { kind: "trigger", ruleId: kRuleId };

/** What `press` asks of `cell`. */
function asked(cell: PageGridCell, press: PageGridKeyPress): PageGridOperation | undefined {
  return decidePageGridOperation(cell, press);
}

describe("the subject a cell stands for", () => {
  test("a tile cell stands its own tile", () => {
    assert.deepEqual(asked(tileCell, onCell("Delete")), {
      verb: "delete",
      subject: { kind: "tile", ruleId: kRuleId, side: RuleSide.When, tileIndex: 2 },
    });
  });

  test("a handle stands its whole rule", () => {
    assert.deepEqual(asked(handleCell, onCell("Delete")), {
      verb: "delete",
      subject: { kind: "rule", ruleId: kRuleId },
    });
  });

  test("an add-tile control stands the end of its side, which only a paste acts on", () => {
    assert.deepEqual(asked(appendCell, onCell("v", true)), {
      verb: "paste",
      subject: { kind: "side-end", ruleId: kRuleId, side: RuleSide.Do },
    });
    for (const key of ["Delete", "Backspace"]) assert.equal(asked(appendCell, onCell(key)), undefined);
    for (const key of ["c", "x"]) assert.equal(asked(appendCell, onCell(key, true)), undefined);
  });

  test("the trigger-mode switch stands no subject at all", () => {
    for (const press of [onCell("Delete"), onCell("c", true), onCell("x", true), onCell("v", true)]) {
      assert.equal(asked(triggerCell, press), undefined);
    }
  });

  test("the page's add-rule control stands no subject at all", () => {
    for (const press of [onCell("Delete"), onCell("c", true), onCell("x", true), onCell("v", true)]) {
      assert.equal(asked(kAppendRuleCell, press), undefined);
    }
  });
});

describe("the clipboard keys act on the selected cell", () => {
  test("one key asks one verb, whichever subject the cell stands", () => {
    for (const [key, verb] of [
      ["c", "copy"],
      ["x", "cut"],
      ["v", "paste"],
    ] as const) {
      assert.deepEqual(asked(tileCell, onCell(key, true)), {
        verb,
        subject: { kind: "tile", ruleId: kRuleId, side: RuleSide.When, tileIndex: 2 },
      });
      assert.deepEqual(asked(handleCell, onCell(key, true)), { verb, subject: { kind: "rule", ruleId: kRuleId } });
    }
  });

  test("the same letters without the modifier are left alone", () => {
    for (const key of ["c", "x", "v"]) {
      assert.equal(asked(tileCell, onCell(key)), undefined);
      assert.equal(asked(handleCell, onCell(key)), undefined);
    }
  });

  test("both delete keys take the subject out", () => {
    for (const key of ["Delete", "Backspace"]) {
      assert.equal(asked(tileCell, onCell(key))?.verb, "delete");
      assert.equal(asked(handleCell, onCell(key))?.verb, "delete");
    }
  });
});

describe("the insertion chord", () => {
  test("every cell of a rule inserts after that one rule", () => {
    for (const cell of [handleCell, tileCell, appendCell]) {
      assert.deepEqual(asked(cell, onCell("Enter", true)), {
        verb: "insert-rule",
        at: { kind: "after-rule", ruleId: kRuleId },
      });
    }
  });

  test("the page's add-rule control inserts at the page's end", () => {
    assert.deepEqual(asked(kAppendRuleCell, onCell("Enter", true)), {
      verb: "insert-rule",
      at: { kind: "page-end" },
    });
  });

  test("the cell an insertion counts from is not the subject the other keys act on", () => {
    // Delete reads the tile cell as its tile; the chord reads the same cell as
    // the rule around it.
    assert.deepEqual(asked(tileCell, onCell("Delete")), {
      verb: "delete",
      subject: { kind: "tile", ruleId: kRuleId, side: RuleSide.When, tileIndex: 2 },
    });
    assert.deepEqual(asked(tileCell, onCell("Enter", true)), {
      verb: "insert-rule",
      at: { kind: "after-rule", ruleId: kRuleId },
    });
    // The handle reads as its whole rule either way.
    assert.deepEqual(asked(handleCell, onCell("Delete")), {
      verb: "delete",
      subject: { kind: "rule", ruleId: kRuleId },
    });
  });

  test("Enter without the modifier is left alone", () => {
    for (const cell of [handleCell, triggerCell, tileCell, appendCell, kAppendRuleCell]) {
      assert.equal(asked(cell, onCell("Enter")), undefined);
    }
  });
});

describe("the rule an insertion makes", () => {
  test("is armed at the end of its WHEN side", () => {
    assert.equal(insertedRuleArmingSide("r2", "r2"), RuleSide.When);
  });

  test("no other rule is armed by the request, and no rule while none is pending", () => {
    assert.equal(insertedRuleArmingSide("r2", "r1"), undefined);
    assert.equal(insertedRuleArmingSide(undefined, "r1"), undefined);
  });
});

describe("a new rule beside a THEN rule", () => {
  for (const { placement, place } of [
    { placement: "before", place: 1 },
    { placement: "after", place: 2 },
  ] as const) {
    test(`${placement} it is an empty WHEN rule at its level, and leaves it a THEN rule`, () => {
      const { pageDef } = makeBrain(services, [whenSideTile()], [doSideTile()]);
      const thenRule = pageDef.appendNewRule() as BrainRuleDef;
      thenRule.setTrigger(RuleTriggerMode.Then);
      const history = new BrainCommandHistory();

      const command = new InsertRuleCommand(thenRule, placement);
      history.executeCommand(command);

      const inserted = command.insertedRule();
      assert.ok(inserted);
      assert.equal(pageDef.children().size(), 3);
      assert.equal(pageDef.children().get(place), inserted);
      assert.equal(inserted.trigger(), RuleTriggerMode.When);
      assert.equal(inserted.when().tiles().size() + inserted.do().tiles().size(), 0);
      assert.equal(thenRule.trigger(), RuleTriggerMode.Then);
      assert.ok(availableTriggerModes(thenRule).toArray().includes(RuleTriggerMode.Then));

      history.undo();
      assert.equal(pageDef.children().size(), 2);
      assert.equal(pageDef.children().get(1), thenRule);
    });
  }
});

describe("what the keyboard resting inside a cell keeps", () => {
  test("every operating key belongs to the control there", () => {
    for (const cell of [handleCell, tileCell, appendCell, kAppendRuleCell]) {
      for (const press of [
        insideCell("Delete"),
        insideCell("Backspace"),
        insideCell("c", true),
        insideCell("x", true),
        insideCell("v", true),
        insideCell("Enter", true),
      ]) {
        assert.equal(decidePageGridOperation(cell, press), undefined);
      }
    }
  });

  test("the same keys on the cell itself act", () => {
    for (const press of [onCell("Delete"), onCell("c", true), onCell("x", true), onCell("v", true)]) {
      assert.notEqual(asked(tileCell, press), undefined);
    }
  });
});

/** What `ruleDef` contributes to the grid, both add-tile answers taken from the oracle. */
function describeRule(ruleDef: BrainRuleDef): RuleCellDescriptor {
  return {
    ruleId: ruleDef.ruleId(),
    whenTileCount: ruleDef.when().tiles().size(),
    doTileCount: ruleDef.do().tiles().size(),
    whenAppendable: sideOffersAppendedTile({ ruleDef, side: RuleSide.When, catalogs, services }),
    doAppendable: sideOffersAppendedTile({ ruleDef, side: RuleSide.Do, catalogs, services }),
    triggerSwitchable: availableTriggerModes(ruleDef).size() > 1,
  };
}

/** A page of three rules, the first holding one tile on each side. */
function makeThreeRulePage(): { rules: BrainRuleDef[]; pageDef: BrainPageDef } {
  const brainDef = BrainDef.emptyBrainDef(services);
  const pageDef = brainDef.pages().get(0) as BrainPageDef;
  const rules = [pageDef.children().get(0) as BrainRuleDef, pageDef.appendNewRule(), pageDef.appendNewRule()];
  rules[0].when().appendTile(whenSideTile());
  rules[0].do().appendTile(doSideTile());
  rules[0].typecheck();
  return { rules, pageDef };
}

/** The rows of every rule but `dropped`, which stands for a rule taken out of the page. */
function rowsWithout(rules: readonly BrainRuleDef[], dropped?: BrainRuleDef) {
  return pageGridRows(rules.filter((ruleDef) => ruleDef !== dropped).map(describeRule));
}

describe("where the selection lands once its subject leaves", () => {
  test("a deleted tile hands the selection to whatever takes its place in the row", () => {
    const { rules } = makeThreeRulePage();
    const before = rowsWithout(rules);
    const gone: PageGridCell = { kind: "tile", ruleId: rules[0].ruleId(), side: RuleSide.When, tileIndex: 0 };
    const place = pageGridCellPosition(before, gone) as PageGridPosition;

    rules[0].when().removeTileAtIndex(0);
    rules[0].typecheck();
    const after = rowsWithout(rules);

    const landed = resolvePageGridCursor(after, gone, place);
    assert.deepEqual(landed?.cell, { kind: "append", ruleId: rules[0].ruleId(), side: RuleSide.When });
    assert.equal(landed?.desiredColumn, place.column);
    // Without the place held the selection falls back to the rule's handle.
    assert.deepEqual(resolvePageGridCursor(after, gone).cell, { kind: "handle", ruleId: rules[0].ruleId() });
  });

  test("a deleted rule hands the selection to the rule that takes its row", () => {
    const { rules } = makeThreeRulePage();
    const before = rowsWithout(rules);
    const gone: PageGridCell = { kind: "handle", ruleId: rules[1].ruleId() };
    const place = pageGridCellPosition(before, gone) as PageGridPosition;
    const after = rowsWithout(rules, rules[1]);

    assert.deepEqual(resolvePageGridCursor(after, gone, place).cell, { kind: "handle", ruleId: rules[2].ruleId() });
  });

  test("the same deletion without a place held falls back to the page's first cell", () => {
    const { rules } = makeThreeRulePage();
    const gone: PageGridCell = { kind: "handle", ruleId: rules[1].ruleId() };
    const after = rowsWithout(rules, rules[1]);

    assert.deepEqual(resolvePageGridCursor(after, gone).cell, { kind: "handle", ruleId: rules[0].ruleId() });
  });

  test("the page's last rule hands the selection to the add-rule control that takes its row", () => {
    const { rules } = makeThreeRulePage();
    const before = rowsWithout(rules);
    const gone: PageGridCell = { kind: "handle", ruleId: rules[2].ruleId() };
    const place = pageGridCellPosition(before, gone) as PageGridPosition;
    const after = rowsWithout(rules, rules[2]);

    assert.deepEqual(resolvePageGridCursor(after, gone, place).cell, kAppendRuleCell);
  });

  test("a place stands for nothing while the cell the selection rests on is still on the page", () => {
    const { rules } = makeThreeRulePage();
    const before = rowsWithout(rules);
    const kept: PageGridCell = { kind: "handle", ruleId: rules[1].ruleId() };
    const place = pageGridCellPosition(before, kept) as PageGridPosition;
    const after = rowsWithout(rules, rules[0]);

    // The rule above it left, so the place it held now stands another rule's
    // cell; the selection follows the cell it rests on, not the place.
    assert.notDeepEqual(pageGridCellPosition(after, kept), place);
    assert.deepEqual(resolvePageGridCursor(after, kept, place).cell, kept);
  });
});

describe("the empty rule standing last on a page", () => {
  test("it is deleted and cut like any other rule", () => {
    const { rules } = makeThreeRulePage();
    const last = rules[rules.length - 1];
    assert.equal(last.isEmpty(true), true);
    const cell: PageGridCell = { kind: "handle", ruleId: last.ruleId() };

    assert.equal(asked(cell, onCell("Delete"))?.verb, "delete");
    assert.equal(asked(cell, onCell("x", true))?.verb, "cut");
  });
});

describe("the page's add-rule control", () => {
  test("its command appends an empty rule at the end, and one undo takes it back", () => {
    const { rules, pageDef } = makeThreeRulePage();
    const history = new BrainCommandHistory();
    const before = pageDef.children().size();

    history.executeCommand(new AddRuleCommand(pageDef));
    assert.equal(pageDef.children().size(), before + 1);
    const appended = pageDef.children().get(before) as BrainRuleDef;
    assert.equal(appended.isEmpty(true), true);
    assert.equal(
      rules.some((ruleDef) => ruleDef.ruleId() === appended.ruleId()),
      false
    );

    history.undo();
    assert.equal(pageDef.children().size(), before);
  });

  test("the grid it appends to reads one more rule row", () => {
    const { rules, pageDef } = makeThreeRulePage();
    const before = rowsWithout(rules).length;
    new AddRuleCommand(pageDef).execute();
    const after = pageGridRows((pageDef.children().toArray() as BrainRuleDef[]).map(describeRule));
    assert.equal(after.length, before + 1);
    assert.deepEqual(after[after.length - 1], [kAppendRuleCell]);
  });
});

describe("a tile pasted onto the rule's other side", () => {
  test("the oracle offers each side's tile at that side and refuses it at the other", () => {
    const { ruleDef } = makeBrain(services, [], []);
    ruleDef.typecheck();
    const ask = (tileDef: IBrainTileDef, side: RuleSide) =>
      positionOffersTile({ ruleDef, side, tileIndex: 0, tileDef, catalogs, services });

    assert.equal(ask(whenSideTile(), RuleSide.When), true);
    assert.equal(ask(whenSideTile(), RuleSide.Do), false);
    assert.equal(ask(doSideTile(), RuleSide.Do), true);
    assert.equal(ask(doSideTile(), RuleSide.When), false);
  });

  test("a refused paste leaves the rule holding exactly what it held", () => {
    const { ruleDef } = makeBrain(services, [whenSideTile()], []);
    ruleDef.typecheck();
    const held = ruleDef
      .do()
      .tiles()
      .toArray()
      .map((tileDef) => tileDef.tileId);

    assert.equal(
      positionOffersTile({
        ruleDef,
        side: RuleSide.Do,
        tileIndex: 0,
        tileDef: whenSideTile(),
        catalogs,
        services,
      }),
      false
    );
    assert.deepEqual(
      ruleDef
        .do()
        .tiles()
        .toArray()
        .map((tileDef) => tileDef.tileId),
      held
    );
  });
});

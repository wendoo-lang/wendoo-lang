/**
 * Pins where the picker stands after everything that places or removes a tile:
 * which tile is marked, and at which position of it. The picker is driven
 * through its real targets, over a real rule and history; only the create
 * dialog is stood in for, by the action a factory tile hands to it, which
 * submitting the dialog runs and abandoning it drops.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { BrainServices, IBrainTileDef } from "@wendoo/core/brain";
import { CoreLiteralFactoryId, mkLiteralFactoryTileId, RuleSide } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  AddRuleCommand,
  AddTileCommand,
  BrainCommandHistory,
  type BrainPageDef,
  type BrainRuleDef,
  RemoveTileCommand,
  ReplaceTileCommand,
} from "@wendoo/core/brain/model";
import { type BrainTileFactoryDef, BrainTileLiteralDef } from "@wendoo/core/brain/tiles";
import { CoreTypeIds } from "@wendoo/core/runtime";
import { type ArmedTileTarget, type LiteralCreationSeed, markedTile } from "./ArmedTargetContext";
import { type EditPointPosition, editPointPositionOf, type PlacedTile } from "./edit-point";
import { routeTileSelection } from "./hooks/useTileSelection";
import { armRuleGap, armRuleSide, armRuleSideEnd, followRuleEdits, type RuleArming } from "./rule-arming";
import { makeBrain } from "./test-only-rule-fixtures";

let services: BrainServices;
const kSide = RuleSide.When;

before(() => {
  services = __test__createBrainServices();
});

/** The literal of `value`. */
function literal(value: number): IBrainTileDef {
  return new BrainTileLiteralDef(CoreTypeIds.Number, value, {}, services);
}

/** A picker over a rule whose WHEN side holds the literals of `values`. */
class Picker {
  readonly history = new BrainCommandHistory();
  readonly rule;
  armed: ArmedTileTarget | undefined;
  /** What the open create dialog runs on submission, and the seed it opened on; undefined while none is open. */
  dialog: { submit(tileDef: IBrainTileDef): void; seed: LiteralCreationSeed | undefined } | undefined;
  readonly arming: RuleArming;

  constructor(...values: number[]) {
    const { brainDef, ruleDef } = makeBrain(services, values.map(literal), []);
    this.rule = ruleDef;
    // The literals the tests place, which a rule takes from its brain's own catalog.
    for (const value of [7, 8, 9]) brainDef.catalog().registerTileDef(literal(value));
    this.arming = {
      ruleDef: this.rule,
      commandHistory: this.history,
      arm: (target) => {
        this.armed = target;
      },
      select: (tileDef, place, seed) => {
        const defer = (_factory: BrainTileFactoryDef, submit: (tileDef: IBrainTileDef) => void) => {
          this.dialog = { submit, seed };
        };
        routeTileSelection(tileDef, place, { deferLiteralCreation: defer, deferVariableCreation: defer }, seed);
      },
    };
  }

  armEnd(): this {
    armRuleSideEnd(this.arming, kSide);
    return this;
  }

  armAt(tileIndex: number, position: EditPointPosition): this {
    armRuleSide(this.arming, kSide, { tileIndex, position });
    return this;
  }

  /** Choose the tile `tileDef` from the offering. */
  choose(tileDef: IBrainTileDef, seed?: LiteralCreationSeed): void {
    assert.ok(this.armed);
    this.armed.onTileSelected(tileDef, seed);
  }

  /** Take out the marked tile as the picker does: the removal, then the gap it left. */
  deleteMarked(): void {
    const tile: PlacedTile | undefined = markedTile(this.armed ?? null);
    assert.ok(tile, "a tile is marked");
    this.history.executeCommand(new RemoveTileCommand(this.rule, tile.side, tile.tileIndex));
    armRuleGap(this.arming, tile);
  }

  /** The values the side holds, in order. */
  values(): unknown[] {
    return this.rule
      .side(kSide)
      .tiles()
      .toArray()
      .map((tileDef) => (tileDef as BrainTileLiteralDef).value);
  }

  /** The value of the marked tile and the position on it, or undefined with no tile marked. */
  mark(): [unknown, EditPointPosition] | undefined {
    assert.ok(this.armed, "the picker is armed");
    const tile = markedTile(this.armed);
    return tile && [this.values()[tile.tileIndex], editPointPositionOf(this.armed, tile.tileIndex)];
  }
}

/** The number literal factory, whose choice opens the create dialog. */
function numberFactory(): IBrainTileDef {
  const factory = services.edit.tiles.get(mkLiteralFactoryTileId(CoreLiteralFactoryId.Number));
  assert.ok(factory);
  return factory;
}

describe("arming a side's end", () => {
  test("marks its last tile at after", () => {
    assert.deepEqual(new Picker(1, 2).armEnd().mark(), [2, "after"]);
  });

  test("marks nothing on an empty side", () => {
    assert.equal(new Picker().armEnd().mark(), undefined);
  });

  test("leaves the middle of the same side for its end", () => {
    assert.deepEqual(new Picker(1, 2, 3).armAt(0, "replace").armEnd().mark(), [3, "after"]);
  });

  test("goes to the other side, where a placement then lands", () => {
    const picker = new Picker(1, 2).armAt(0, "replace");
    armRuleSideEnd(picker.arming, RuleSide.Do);
    assert.equal(picker.armed?.side, RuleSide.Do);
    assert.equal(picker.armed?.mode, "append");
    assert.equal(markedTile(picker.armed ?? null), undefined);
    picker.choose(literal(7));
    assert.deepEqual(picker.values(), [1, 2]);
    assert.equal(picker.rule.side(RuleSide.Do).tiles().size(), 1);
    assert.deepEqual(markedTile(picker.armed ?? null), { side: RuleSide.Do, tileIndex: 0 });
  });
});

describe("a placement leaves the picker armed on the tile placed", () => {
  test("an append marks it at after, on an empty side and past a tile", () => {
    const picker = new Picker().armEnd();
    picker.choose(literal(7));
    assert.deepEqual(picker.mark(), [7, "after"]);
    picker.choose(literal(8));
    assert.deepEqual(picker.mark(), [8, "after"]);
    assert.deepEqual(picker.values(), [7, 8]);
  });

  test("an insert before a tile marks it at after, so the next one follows it", () => {
    const picker = new Picker(1, 2).armAt(1, "before");
    picker.choose(literal(7));
    assert.deepEqual(picker.mark(), [7, "after"]);
    picker.choose(literal(8));
    assert.deepEqual(picker.values(), [1, 7, 8, 2]);
    assert.deepEqual(picker.mark(), [8, "after"]);
  });

  test("an insert after a tile marks it at after", () => {
    const picker = new Picker(1, 2).armAt(0, "after");
    picker.choose(literal(7));
    assert.deepEqual(picker.values(), [1, 7, 2]);
    assert.deepEqual(picker.mark(), [7, "after"]);
  });

  test("a replace marks it at replace, so another choice takes its place again", () => {
    const picker = new Picker(1, 2).armAt(0, "replace");
    picker.choose(literal(7));
    assert.deepEqual(picker.mark(), [7, "replace"]);
    picker.choose(literal(8));
    assert.deepEqual(picker.values(), [8, 2]);
    assert.deepEqual(picker.mark(), [8, "replace"]);
  });
});

describe("a tile made in a create dialog", () => {
  test("is marked as a chosen one is, at each position", () => {
    const cases: readonly [EditPointPosition, number[], EditPointPosition][] = [
      ["before", [1, 7, 2], "after"],
      ["replace", [1, 7], "replace"],
      ["after", [1, 2, 7], "after"],
    ];
    for (const [position, values, left] of cases) {
      const picker = new Picker(1, 2).armAt(1, position);
      picker.choose(numberFactory());
      picker.dialog?.submit(literal(7));
      assert.deepEqual(picker.values(), values, position);
      assert.deepEqual(picker.mark(), [7, left], position);
    }
  });

  test("abandoned, places nothing and leaves the picker armed where it was", () => {
    const picker = new Picker(1, 2).armAt(1, "before");
    const armed = picker.armed;
    picker.choose(numberFactory());
    assert.ok(picker.dialog, "the dialog opened");
    assert.equal(picker.armed, armed);
    assert.deepEqual(picker.values(), [1, 2]);
    assert.equal(picker.history.canUndo(), false);
  });
});

describe("a target tells whether a placement armed it", () => {
  test("a chosen tile and a created one each leave a target that says so, at every position", () => {
    for (const position of ["before", "replace", "after"] as const) {
      const picker = new Picker(1, 2).armAt(1, position);
      picker.choose(literal(7));
      assert.equal(picker.armed?.followsPlacement, true, `${position}, chosen`);
      picker.armAt(1, position);
      picker.choose(numberFactory());
      assert.equal(picker.armed?.followsPlacement, false, `${position}, while the dialog stands open`);
      picker.dialog?.submit(literal(8));
      assert.equal(picker.armed?.followsPlacement, true, `${position}, created`);
    }
  });

  test("arming by hand and deleting leave one that says no placement did", () => {
    const picker = new Picker(1, 2).armEnd();
    assert.equal(picker.armed?.followsPlacement, false);
    picker.deleteMarked();
    assert.equal(picker.armed?.followsPlacement, false);
  });
});

describe("deleting the marked tile", () => {
  test("in the middle marks the tile before the gap at after, from every position", () => {
    for (const position of ["before", "replace", "after"] as const) {
      const picker = new Picker(1, 2, 3).armAt(1, position);
      picker.deleteMarked();
      assert.deepEqual(picker.values(), [1, 3], position);
      assert.deepEqual(picker.mark(), [1, "after"], position);
    }
  });

  test("at the head marks the next tile at before", () => {
    const picker = new Picker(1, 2).armAt(0, "replace");
    picker.deleteMarked();
    assert.deepEqual(picker.mark(), [2, "before"]);
  });

  test("of the only tile leaves the picker armed on the empty side", () => {
    const picker = new Picker(1).armEnd();
    picker.deleteMarked();
    assert.deepEqual(picker.values(), []);
    assert.equal(picker.mark(), undefined);
    picker.choose(literal(7));
    assert.deepEqual(picker.values(), [7]);
  });
});

describe("duplicating the marked tile", () => {
  const seed: LiteralCreationSeed = { value: 2, displayName: "two" };

  test("puts the copy beside it at before and after, and in its place at replace", () => {
    const cases: readonly [EditPointPosition, number[]][] = [
      ["before", [1, 9, 2]],
      ["replace", [1, 9]],
      ["after", [1, 2, 9]],
    ];
    for (const [position, values] of cases) {
      const picker = new Picker(1, 2).armAt(1, position);
      picker.choose(numberFactory(), seed);
      assert.equal(picker.dialog?.seed, seed, "the dialog opens on the tile's own value");
      picker.dialog?.submit(literal(9));
      assert.deepEqual(picker.values(), values, position);
    }
  });
});

describe("an edit made by other means than the picker", () => {
  /** Follow the edits of `picker`'s rule from the position it is armed at. */
  function follow(picker: Picker): () => void {
    assert.ok(picker.armed);
    return followRuleEdits(picker.arming, picker.armed);
  }

  test("an undo and a redo each arm the end of the same side, wherever the picker stood", () => {
    const picker = new Picker(1, 2, 3).armAt(0, "replace");
    picker.choose(literal(7));
    follow(picker);
    picker.history.undo();
    assert.deepEqual(picker.values(), [1, 2, 3]);
    assert.deepEqual(picker.mark(), [3, "after"]);

    picker.armAt(1, "before");
    picker.history.redo();
    assert.deepEqual(picker.values(), [7, 2, 3]);
    assert.deepEqual(picker.mark(), [3, "after"]);
  });

  test("a step along the history that leaves the rule as it is arms the end as well", () => {
    const picker = new Picker(1, 2);
    const page = picker.rule.page() as BrainPageDef;
    picker.history.executeCommand(new AddRuleCommand(page));
    follow(picker.armAt(0, "before"));
    picker.history.undo();
    assert.deepEqual(picker.mark(), [2, "after"]);
  });

  test("a step that takes the armed rule away arms nothing", () => {
    const picker = new Picker(1);
    const page = picker.rule.page() as BrainPageDef;
    picker.history.executeCommand(new AddRuleCommand(page));
    const added = page.children().get(1) as BrainRuleDef;
    let armings = 0;
    const arming: RuleArming = { ...picker.arming, ruleDef: added, arm: () => armings++ };
    followRuleEdits(arming, { ruleDef: added, side: kSide, mode: "append", onTileSelected: () => {} });
    picker.history.undo();
    assert.equal(armings, 0);
  });

  test("a tile added or taken out arms the end, and one replaced leaves the picker where it stands", () => {
    const picker = new Picker(1, 2, 3).armAt(1, "replace");
    follow(picker);
    picker.history.executeCommand(new ReplaceTileCommand(picker.rule, kSide, 0, literal(8)));
    assert.deepEqual(picker.mark(), [2, "replace"]);
    picker.history.executeCommand(new RemoveTileCommand(picker.rule, kSide, 0));
    assert.deepEqual(picker.mark(), [3, "after"]);
    follow(picker.armAt(0, "replace"));
    picker.history.executeCommand(new AddTileCommand(picker.rule, kSide, literal(9)));
    assert.deepEqual(picker.mark(), [9, "after"]);
  });

  test("no edit is followed once the picker has closed", () => {
    const picker = new Picker(1, 2).armAt(0, "before");
    follow(picker)();
    picker.history.executeCommand(new RemoveTileCommand(picker.rule, kSide, 1));
    assert.deepEqual(picker.mark(), [1, "before"]);
  });
});

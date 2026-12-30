/**
 * Which page a brain is on after it is updated: rebuilt in place, or replaced by
 * a new brain that `createBrain` is told `replaces` it. Both go on with the page
 * the brain was on, found by its page id, and begin that page afresh.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coreModule, createWendooEnvironment, type WendooBrain } from "@wendoo/core";
import { type IBrainTileDef, mkOperatorTileId } from "@wendoo/core/brain";
import { BrainDef, type BrainPageDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  CoreHostActions,
  CoreOpId,
  CoreTypeIds,
  extractBooleanValue,
  extractNumberValue,
  mkSensorTileId,
  type TypeId,
} from "@wendoo/core/runtime";

/** Pages by index in the brain {@link newStage} writes. */
const A = 0;
const B = 1;
const C = 2;

/**
 * A brain of three pages, A, B and C. Page B adds one to `entered` when it is
 * entered, and sets `rang` when one second has passed on it. `edit` makes a new
 * version of the brain, whose pages keep their ids, and changes it.
 */
function newStage() {
  const environment = createWendooEnvironment({ modules: [coreModule()] });
  const { brainServices } = environment;
  const def = BrainDef.emptyBrainDef(brainServices, "Paged Brain");
  def.appendNewPage();
  def.appendNewPage();

  const own = <T extends IBrainTileDef>(tileDef: T): T => {
    def.catalog().registerTileDef(tileDef);
    return tileDef;
  };
  const variable = (name: string, typeId: TypeId) =>
    own(new BrainTileVariableDef(`variable:${name}`, name, typeId, name));
  const sensor = (key: string) => brainServices.edit.tiles.get(mkSensorTileId(key))!;
  const operator = (id: string) => brainServices.edit.tiles.get(mkOperatorTileId(id))!;
  const entered = variable("entered", CoreTypeIds.Number);
  const one = own(new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, brainServices));
  const yes = own(new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, brainServices));
  const assign = operator(CoreOpId.Assign);

  const pageB = def.pages().get(B) as BrainPageDef;
  const write = (when: IBrainTileDef, action: IBrainTileDef[]) => {
    const rule = pageB.appendNewRule()!;
    rule.when().appendTile(when);
    for (const tile of action) rule.do().appendTile(tile);
  };
  write(sensor(CoreHostActions.OnPageEntered.key), [entered, assign, entered, operator(CoreOpId.Add), one]);
  write(sensor(CoreHostActions.Timeout.key), [variable("rang", CoreTypeIds.Boolean), assign, yes]);

  const ids = def
    .pages()
    .toArray()
    .map((page) => page.pageId());
  const edit = (change: (edited: BrainDef) => void = () => {}): BrainDef => {
    const edited = def.clone();
    change(edited);
    return edited;
  };
  /** A started brain that has gone from page A to the page at `index`. */
  const runningOn = (index: number): WendooBrain => {
    const brain = environment.createBrain(def);
    brain.startup();
    brain.requestPageChange(index);
    brain.think(100);
    return brain;
  };
  /** Start a brain of `edited` in place of `replaced`. */
  const replace = (replaced: WendooBrain, edited: BrainDef): WendooBrain => {
    const brain = environment.createBrain(edited, { replaces: replaced });
    brain.startup();
    return brain;
  };
  return { environment, def, ids, edit, runningOn, replace };
}

const timesEntered = (brain: WendooBrain) => extractNumberValue(brain.getVariable("entered"));
const hasRung = (brain: WendooBrain) => extractBooleanValue(brain.getVariable("rang"));

/** The pages `brain` activates from now on, by index. */
function activations(brain: WendooBrain): number[] {
  const indexes: number[] = [];
  brain.events().on("page_activated", ({ pageIndex }) => indexes.push(pageIndex));
  return indexes;
}

function thinkFrom(brain: WendooBrain, from: number, to: number): void {
  for (let time = from; time <= to; time += 100) brain.think(time);
}

describe("a brain that takes the place of a running one", () => {
  test("stays on its page, where a page before it was added", () => {
    const { ids, edit, runningOn, replace } = newStage();
    const after = replace(
      runningOn(B),
      edit((def) => def.insertNewPageAtIndex(0))
    );
    assert.equal(after.getCurrentPageId(), ids[B]);
  });

  test("stays on its page, where a page before it was removed", () => {
    const { ids, edit, runningOn, replace } = newStage();
    const after = replace(
      runningOn(C),
      edit((def) => def.removePageAtIndex(A))
    );
    assert.equal(after.getCurrentPageId(), ids[C]);
  });

  test("stays on its page, where that page was renamed and another has its old name", () => {
    const { ids, edit, runningOn, replace } = newStage();
    const after = replace(
      runningOn(B),
      edit((def) => {
        const name = def.pages().get(B).name();
        def.pages().get(B).setName("Renamed");
        def.pages().get(C).setName(name);
      })
    );
    assert.equal(after.getCurrentPageId(), ids[B]);
  });

  test("starts on its first page where the page is gone", () => {
    const { ids, edit, runningOn, replace } = newStage();
    const after = replace(
      runningOn(B),
      edit((def) => def.removePageAtIndex(B))
    );
    assert.equal(after.getCurrentPageId(), ids[A]);
  });

  test("begins the page afresh, and enters no other on the way", () => {
    const { environment, edit, runningOn } = newStage();
    const before = runningOn(B);
    thinkFrom(before, 200, 900);
    assert.equal(timesEntered(before), 1);

    const after = environment.createBrain(edit(), { replaces: before });
    const activated = activations(after);
    after.startup();
    assert.deepEqual(activated, [B]);

    thinkFrom(after, 1000, 1800);
    assert.equal(timesEntered(after), 2, "the page counts as entered once more");
    assert.equal(hasRung(after), false, "the timer has not seen the time before the edit");
    thinkFrom(after, 1900, 2200);
    assert.equal(hasRung(after), true);
  });

  test("starts on the page the brain was about to go to", () => {
    const { ids, edit, runningOn, replace } = newStage();
    const before = runningOn(B);
    before.requestPageChange(C);
    const after = replace(before, edit());
    assert.equal(after.getCurrentPageId(), ids[C]);
    assert.equal(after.getPreviousPageId(), ids[B], "as when the switch is taken");
  });

  test("does not follow a page change requested as the replaced brain leaves its page", () => {
    const { ids, edit, runningOn, replace } = newStage();
    const before = runningOn(B);
    before.events().on("page_deactivated", () => before.requestPageChange(C));
    assert.equal(replace(before, edit()).getCurrentPageId(), ids[B]);
  });

  test("keeps the page it came from, where that one is still there", () => {
    const { ids, edit, runningOn, replace } = newStage();
    const moved = replace(
      runningOn(B),
      edit((def) => def.insertNewPageAtIndex(0))
    );
    assert.equal(moved.getPreviousPageId(), ids[A]);

    const gone = replace(
      runningOn(B),
      edit((def) => def.removePageAtIndex(A))
    );
    assert.equal(gone.getPreviousPageId(), ids[B], "a brain that came from no page reads the page it is on");
  });

  test("goes on through a second edit made before it was started", () => {
    const { environment, ids, edit, runningOn, replace } = newStage();
    const unstarted = environment.createBrain(edit(), { replaces: runningOn(B) });
    assert.equal(replace(unstarted, edit()).getCurrentPageId(), ids[B]);
  });
});

describe("a brain rebuilt in place", () => {
  test("stays on its page and begins it afresh", () => {
    const { ids, runningOn } = newStage();
    const brain = runningOn(B);
    thinkFrom(brain, 200, 900);
    const activated = activations(brain);
    brain.rebuild();
    assert.equal(brain.getCurrentPageId(), ids[B]);
    assert.equal(brain.getPreviousPageId(), ids[A]);
    assert.deepEqual(activated, [B]);
    thinkFrom(brain, 1000, 1800);
    assert.equal(timesEntered(brain), 2);
    assert.equal(hasRung(brain), false);
  });

  test("does so each time, and takes a page change that was requested", () => {
    const { ids, runningOn } = newStage();
    const brain = runningOn(B);
    brain.rebuild();
    brain.rebuild();
    assert.equal(brain.getCurrentPageId(), ids[B]);
    brain.requestPageChange(C);
    brain.rebuild();
    assert.equal(brain.getCurrentPageId(), ids[C]);
  });
});

describe("a brain with no page to go on with starts on its first", () => {
  test("after the host shuts it down, updated in between or not", () => {
    const { ids, runningOn } = newStage();
    const brain = runningOn(B);
    brain.shutdown();
    brain.startup();
    assert.equal(brain.getCurrentPageId(), ids[A]);

    brain.requestPageChange(B);
    brain.think(200);
    brain.shutdown();
    brain.rebuild();
    brain.startup();
    assert.equal(brain.getCurrentPageId(), ids[A]);
  });

  test("in every startup after the one that went on", () => {
    const { ids, edit, runningOn, replace } = newStage();
    const brain = replace(runningOn(B), edit());
    assert.equal(brain.getCurrentPageId(), ids[B]);
    brain.shutdown();
    brain.startup();
    assert.equal(brain.getCurrentPageId(), ids[A]);
    assert.equal(brain.getPreviousPageId(), ids[A]);
  });

  test("where the replaced brain was shut down, or never started", () => {
    const { environment, def, ids, edit, runningOn, replace } = newStage();
    const stopped = runningOn(B);
    stopped.shutdown();
    assert.equal(replace(stopped, edit()).getCurrentPageId(), ids[A]);

    const unstarted = environment.createBrain(def);
    unstarted.requestPageChange(B);
    assert.equal(replace(unstarted, edit()).getCurrentPageId(), ids[A]);
  });

  test("where it is created without a brain to replace", () => {
    const { environment, def, ids, runningOn } = newStage();
    runningOn(B);
    const other = environment.createBrain(def);
    other.startup();
    assert.equal(other.getCurrentPageId(), ids[A]);
  });
});

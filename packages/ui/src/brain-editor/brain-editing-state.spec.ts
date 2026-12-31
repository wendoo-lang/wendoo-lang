/**
 * Pins what an editing state keeps of a brain and what it does to it: the page
 * and the scroll place, the starting rule, Undo All Changes, content that comes
 * from outside the editor, and what a listener is told. An opening of the editor
 * is stood in for by the object it hands to `showIn`.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { BrainServices, IBrainTileDef } from "@wendoo/core/brain";
import { CoreLiteralFactoryId, mkLiteralFactoryTileId, RuleSide } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  AddRuleCommand,
  AddTileCommand,
  BrainDef,
  BrainEditOrigin,
  type BrainPageDef,
  type BrainRuleDef,
  DeleteRuleCommand,
  RemovePageCommand,
  RemoveTileCommand,
  RenameBrainCommand,
  ReplaceLastPageCommand,
} from "@wendoo/core/brain/model";
import {
  type BrainTileFactoryDef,
  BrainTileParameterDef,
  manufactureLiteralTile,
  TileCatalog,
} from "@wendoo/core/brain/tiles";
import { CoreTypeIds } from "@wendoo/core/runtime";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BrainEditorProvider } from "./BrainEditorContext";
import { BrainEditorDialog } from "./BrainEditorDialog";
import { BrainEditingState } from "./brain-editing-state";

let services: BrainServices;

before(() => {
  services = __test__createBrainServices();
});

/** A brain named `name` of `pageCount` pages, each holding one empty rule. */
function brainOf(name: string, pageCount: number): BrainDef {
  const brainDef = BrainDef.emptyBrainDef(services, name);
  for (let page = 1; page < pageCount; page++) brainDef.appendNewPage();
  return brainDef;
}

/** A brain whose one page holds no rule. */
function brainWithoutRules(): BrainDef {
  const brainDef = brainOf("Mover", 1);
  brainDef.pages().get(0).removeRuleAtIndex(0);
  return brainDef;
}

function pageAt(brainDef: BrainDef, index: number): BrainPageDef {
  return brainDef.pages().get(index) as BrainPageDef;
}

function firstRule(brainDef: BrainDef): BrainRuleDef {
  return pageAt(brainDef, 0).children().get(0) as BrainRuleDef;
}

function rename(state: BrainEditingState, name: string): void {
  state.history.executeCommand(new RenameBrainCommand(state.brainDef, name));
}

/** A number literal registered in the catalog of `brainDef`, placed nowhere. */
function numberLiteral(brainDef: BrainDef, value: number) {
  const factory = services.edit.tiles.get(mkLiteralFactoryTileId(CoreLiteralFactoryId.Number)) as BrainTileFactoryDef;
  const literal = manufactureLiteralTile(factory, brainDef.catalog(), value);
  assert.ok(literal);
  return literal;
}

/** The names of the brains a host is told of from here on, each read as it is told. */
function namesReported(state: BrainEditingState): string[] {
  const names: string[] = [];
  state.watchEdits((snapshot) => names.push(snapshot().name()));
  return names;
}

describe("what an editing state keeps", () => {
  test("rules, history, page and scroll place are there in the next opening", () => {
    const state = new BrainEditingState(brainOf("Mover", 3));
    state.showIn({});
    rename(state, "Chaser");
    state.showPage(2);
    state.noteScroll(pageAt(state.brainDef, 1), { left: 10, top: 250 });

    state.showIn({});

    assert.equal(state.brainDef.name(), "Chaser");
    assert.equal(state.shownPage().pageNumber, 2);
    assert.deepEqual(state.scroll(), { left: 10, top: 250 });
    state.history.undo();
    assert.equal(state.brainDef.name(), "Mover");
  });

  test("showing another state in the same opening and coming back loses nothing of either", () => {
    const opening = {};
    const first = new BrainEditingState(brainOf("Mover", 2));
    const second = new BrainEditingState(brainOf("Eater", 2));
    first.showIn(opening);
    rename(first, "Chaser");
    first.showPage(2);
    second.showIn(opening);
    rename(second, "Grazer");
    first.showIn(opening);

    assert.equal(first.shownPage().pageNumber, 2);
    assert.equal(first.history.undoDepth(), 1);
    assert.equal(second.shownPage().pageNumber, 1);
    assert.equal(second.history.undoDepth(), 1);
    first.undoAllChanges();
    assert.equal(first.brainDef.name(), "Mover", "the first showing of the opening is what it returns to");
    assert.equal(second.brainDef.name(), "Grazer");
  });

  test("the brain it was made from is left alone and not followed", () => {
    const source = brainOf("Mover", 1);
    const state = new BrainEditingState(source);
    rename(state, "Chaser");
    source.setName("Eater");

    assert.equal(state.brainDef.id(), source.id());
    assert.equal(state.brainDef.name(), "Chaser");
    assert.equal(source.name(), "Eater");
  });

  test("a snapshot is a detached copy, read with no editor open", () => {
    const state = new BrainEditingState(brainOf("Mover", 1));
    const snapshot = state.snapshot();
    rename(state, "Chaser");

    assert.equal(snapshot.name(), "Mover");
    assert.equal(snapshot.id(), state.brainDef.id());
  });

  test("a snapshot resolves tiles of a catalog that came after the state was made", () => {
    let catalogs = [new TileCatalog()];
    const state = new BrainEditingState(brainOf("Mover", 1), { tileCatalogs: () => catalogs });
    const known = services.edit.tiles.getAll().get(0);
    const added: IBrainTileDef = { ...known, tileId: "tile.added-later" };
    const catalog = new TileCatalog();
    catalog.registerTileDef(added);
    catalogs = [catalog];
    state.history.executeCommand(new AddTileCommand(firstRule(state.brainDef), RuleSide.Do, added));

    assert.equal(firstRule(state.snapshot()).do().tiles().get(0), added);
  });
});

describe("the page shown", () => {
  test("turning to another page starts it unscrolled", () => {
    const state = new BrainEditingState(brainOf("Mover", 2));
    state.noteScroll(pageAt(state.brainDef, 0), { left: 0, top: 90 });

    state.showPage(2);

    assert.deepEqual(state.scroll(), { left: 0, top: 0 });
  });

  test("a scroll told late of a page no longer shown is dropped", () => {
    const state = new BrainEditingState(brainOf("Mover", 2));
    state.showPage(2);

    state.noteScroll(pageAt(state.brainDef, 0), { left: 0, top: 90 });

    assert.deepEqual(state.scroll(), { left: 0, top: 0 });
  });

  test("removing the last of the pages shows the one before it", () => {
    const state = new BrainEditingState(brainOf("Mover", 3));
    state.showPage(3);

    state.history.executeCommand(new RemovePageCommand(state.brainDef, 2));

    assert.equal(state.shownPage().pageNumber, 2);
    assert.equal(state.shownPage().pageCount, 2);
  });

  test("replacing the only page shows the new one", () => {
    const state = new BrainEditingState(brainOf("Mover", 1));

    state.history.executeCommand(new ReplaceLastPageCommand(state.brainDef, 0));

    assert.equal(state.shownPage().pageNumber, 1);
    assert.equal(state.shownPage().pageDef, pageAt(state.brainDef, 0));
  });

  test("stays, with its scroll place, where replaced content holds a page of its id", () => {
    const state = new BrainEditingState(brainOf("Mover", 3));
    state.showPage(3);
    const shown = pageAt(state.brainDef, 2);
    state.noteScroll(shown, { left: 0, top: 90 });
    const incoming = state.snapshot();
    incoming.removePageAtIndex(0);

    state.replaceFromOutside(incoming);

    assert.equal(state.shownPage().pageNumber, 2);
    assert.equal(state.shownPage().pageDef?.pageId(), shown.pageId());
    assert.notEqual(state.shownPage().pageDef, shown);
    assert.deepEqual(state.scroll(), { left: 0, top: 90 });
  });

  test("is the first where replaced content holds none of its id", () => {
    const state = new BrainEditingState(brainOf("Mover", 3));
    state.showPage(3);

    state.replaceFromOutside(brainOf("Chaser", 2));

    assert.equal(state.shownPage().pageNumber, 1);
  });
});

describe("the starting rule", () => {
  test("goes to a brain without rules, once, and is neither reported nor a change to undo all of", () => {
    const state = new BrainEditingState(brainWithoutRules());
    const reported = namesReported(state);

    state.showIn({});

    assert.equal(pageAt(state.brainDef, 0).children().size(), 1);
    assert.equal(state.history.undoDepth(), 1);
    assert.equal(state.canUndoAllChanges(), false);
    assert.deepEqual(reported, []);
  });

  test("is not given again at the next opening, which leaves the steps to redo", () => {
    const state = new BrainEditingState(brainWithoutRules());
    state.showIn({});
    state.history.undo();

    state.showIn({});

    assert.equal(pageAt(state.brainDef, 0).children().size(), 0);
    assert.equal(state.history.canRedo(), true);
  });
});

describe("Undo All Changes", () => {
  test("restores the opening content past the limit of the history, and its undo brings the edits back", () => {
    const state = new BrainEditingState(brainOf("Mover", 2));
    state.showIn({});
    const opening = state.brainDef.toJson();
    for (let step = 1; step <= 120; step++) rename(state, `Mover ${step}`);
    state.history.executeCommand(new RemovePageCommand(state.brainDef, 0));
    const edited = state.brainDef.toJson();
    const reported = namesReported(state);

    state.undoAllChanges();
    assert.deepEqual(state.brainDef.toJson(), opening, "ids of pages and rules included");
    assert.equal(state.canUndoAllChanges(), false);

    state.history.undo();
    assert.deepEqual(state.brainDef.toJson(), edited);
    assert.equal(state.canUndoAllChanges(), true);
    assert.deepEqual(reported, ["Mover", "Mover 120"]);
  });

  test("the steps before it still undo once it is undone", () => {
    const state = new BrainEditingState(brainOf("Mover", 1));
    state.showIn({});
    const literal = numberLiteral(state.brainDef, 7);
    state.history.executeCommand(new AddTileCommand(firstRule(state.brainDef), RuleSide.Do, literal));

    state.undoAllChanges();
    state.history.undo();
    state.history.undo();

    assert.equal(firstRule(state.brainDef).do().tiles().size(), 0);
  });

  test("has nothing to do before the first edit, and adds no step", () => {
    const state = new BrainEditingState(brainOf("Mover", 1));
    state.showIn({});

    state.undoAllChanges();

    assert.equal(state.canUndoAllChanges(), false);
    assert.equal(state.history.undoDepth(), 0);
  });

  test("has nothing to do where edits were taken back by hand, a literal made for them left over", () => {
    const state = new BrainEditingState(brainOf("Mover", 1));
    state.showIn({});
    const rule = firstRule(state.brainDef);
    const literal = numberLiteral(state.brainDef, 7);
    state.history.executeCommand(new AddTileCommand(rule, RuleSide.Do, literal));
    assert.equal(state.canUndoAllChanges(), true);

    state.history.executeCommand(new RemoveTileCommand(rule, RuleSide.Do, 0));

    assert.equal(state.canUndoAllChanges(), false);
    assert.equal(state.history.undoDepth(), 2);
  });

  test("has nothing to do where a rule was deleted and one like it added", () => {
    const state = new BrainEditingState(brainOf("Mover", 1));
    state.showIn({});

    state.history.executeCommand(new DeleteRuleCommand(firstRule(state.brainDef)));
    state.history.executeCommand(new AddRuleCommand(pageAt(state.brainDef, 0)));

    assert.equal(state.canUndoAllChanges(), false);
  });

  test("returns to the latest opening, not to an earlier one", () => {
    const state = new BrainEditingState(brainOf("Mover", 1));
    state.showIn({});
    rename(state, "Chaser");
    state.showIn({});
    assert.equal(state.canUndoAllChanges(), false);
    rename(state, "Eater");

    state.undoAllChanges();

    assert.equal(state.brainDef.name(), "Chaser");
  });

  test("waits while a batch is open", () => {
    const state = new BrainEditingState(brainOf("Mover", 1));
    state.showIn({});
    state.history.beginBatch("Edit");
    rename(state, "Chaser");
    assert.equal(state.canUndoAllChanges(), false);

    state.history.endBatch();

    assert.equal(state.canUndoAllChanges(), true);
  });
});

describe("content from outside", () => {
  test("is one step that is not reported, and whose undo is", () => {
    const state = new BrainEditingState(brainOf("Mover", 1));
    const id = state.brainDef.id();
    rename(state, "Chaser");
    const reported = namesReported(state);

    state.replaceFromOutside(brainOf("Eater", 2));
    assert.equal(state.brainDef.name(), "Eater");
    assert.equal(state.brainDef.id(), id);
    assert.equal(state.history.undoDepth(), 2);
    assert.deepEqual(reported, []);

    state.history.undo();
    assert.equal(state.brainDef.name(), "Chaser");
    assert.deepEqual(reported, ["Chaser"]);
  });

  test("closes an open batch first, which stays a step of its own", () => {
    const state = new BrainEditingState(brainOf("Mover", 1));
    const reported = namesReported(state);
    state.history.beginBatch("Edit");
    rename(state, "Chaser");

    state.replaceFromOutside(brainOf("Eater", 1));

    assert.equal(state.history.isBatchOpen(), false);
    assert.equal(state.history.undoDepth(), 2);
    assert.deepEqual(reported, []);
    state.history.undo();
    assert.equal(state.brainDef.name(), "Chaser");
  });

  test("leaves the brain it came from alone, and gives one without pages a page", () => {
    const state = new BrainEditingState(brainOf("Mover", 1));
    const incoming = new BrainDef(services);

    state.replaceFromOutside(incoming);

    assert.equal(incoming.pages().size(), 0);
    assert.equal(state.brainDef.pages().size(), 1);
    assert.equal(state.shownPage().pageNumber, 1);
  });
});

describe("tiles that go, come back or are declared anew while the state is kept", () => {
  /** A state on a brain whose first rule holds, by an edit, a tile the library brings; and the library's catalog. */
  function stateOnLibrary() {
    const library = new TileCatalog();
    const tile = () => new BrainTileParameterDef("library.speed", CoreTypeIds.Number);
    const install = () => library.registerTileDef(tile());
    install();
    const state = new BrainEditingState(brainOf("Mover", 1), { tileCatalogs: () => [library, services.edit.tiles] });
    const { tileId } = tile();
    state.showIn({});
    const when = () => firstRule(state.brainDef).when();
    state.history.executeCommand(new AddTileCommand(firstRule(state.brainDef), RuleSide.When, library.get(tileId)!));
    const kinds = () =>
      when()
        .tiles()
        .toArray()
        .map((placed) => placed.kind);
    /** Bring the tile in as another object, as a compile of its changed declaration does. */
    const declareAnew = () => {
      library.clear();
      install();
      return library.get(tileId)!;
    };
    return { state, library, install, declareAnew, tileId, when, kinds };
  }

  test("a tile declared anew takes its place in the rules, which is no edit and moves nothing", () => {
    const { state, declareAnew, when } = stateOnLibrary();
    state.brainDef.appendNewPage();
    state.showPage(2);
    state.noteScroll(pageAt(state.brainDef, 1), { left: 0, top: 90 });
    rename(state, "Chaser");
    state.history.undo();
    const reported = namesReported(state);
    const page = state.shownPage();
    const version = state.version();

    const renewed = declareAnew();
    state.resolveTiles();

    assert.equal(when().tiles().get(0), renewed);
    assert.ok(when().isDirty(), "the rule is checked again and rendered");
    assert.deepEqual(reported, []);
    assert.equal(state.version(), version);
    assert.equal(state.history.undoDepth(), 1);
    assert.ok(state.history.canRedo());
    assert.equal(state.shownPage(), page);
    assert.deepEqual(state.scroll(), { left: 0, top: 90 });
  });

  test("steps made before it was declared anew undo and redo to the tile there is now", () => {
    const { state, declareAnew, when } = stateOnLibrary();
    state.history.executeCommand(new RemoveTileCommand(firstRule(state.brainDef), RuleSide.When, 0));
    const renewed = declareAnew();
    state.resolveTiles();
    rename(state, "Chaser");

    state.history.undo();
    state.history.undo();
    assert.equal(when().tiles().get(0), renewed);
    state.history.undo();
    assert.equal(when().tiles().size(), 0);
    state.history.redo();
    assert.equal(when().tiles().get(0), renewed);
  });

  test("an open batch goes on past it, and where it is aborted gives back the tile there is now", () => {
    const { state, declareAnew, when } = stateOnLibrary();
    state.history.beginBatch("Edit");
    state.history.executeCommand(new RemoveTileCommand(firstRule(state.brainDef), RuleSide.When, 0));
    const renewed = declareAnew();
    state.resolveTiles();
    assert.ok(state.history.isBatchOpen());

    state.history.abortBatch();

    assert.equal(when().tiles().get(0), renewed);
    assert.equal(state.history.undoDepth(), 1);
  });

  test("the next opening shows the tile missing and then whole again, and the history stands", () => {
    const { state, library, install, tileId, when, kinds } = stateOnLibrary();

    library.clear();
    state.showIn({});
    assert.deepEqual(kinds(), ["missing"]);
    assert.equal(when().tiles().get(0).tileId, tileId);
    assert.equal(state.canUndoAllChanges(), false);

    install();
    state.showIn({});
    assert.equal(when().tiles().get(0), library.get(tileId));
    assert.equal(state.history.undoDepth(), 1);
    state.history.undo();
    assert.deepEqual(kinds(), []);
  });

  test("an undo brings a tile back as it is now, not as it was when it was removed", () => {
    const { state, library, kinds } = stateOnLibrary();
    state.history.executeCommand(new RemoveTileCommand(firstRule(state.brainDef), RuleSide.When, 0));
    library.clear();

    state.history.undo();
    assert.deepEqual(kinds(), ["missing"]);
    state.history.executeCommand(new RemoveTileCommand(firstRule(state.brainDef), RuleSide.When, 0));
    state.history.undo();
    assert.deepEqual(kinds(), ["missing"]);
  });

  test("an opening with the same tiles touches none of them", () => {
    const { state, when } = stateOnLibrary();
    let changes = 0;
    when()
      .events()
      .on("tileSet_dirtyChanged", () => {
        changes++;
      });

    state.showIn({});

    assert.equal(changes, 0);
    assert.equal(state.history.undoDepth(), 1);
  });
});

describe("what a listener on the state is told", () => {
  test("each edit with who made it, an undo of a tool's step by the person being the person's", () => {
    const state = new BrainEditingState(brainOf("Mover", 1));
    const told: string[] = [];
    const stop = state.watchEdits((snapshot, origin) => told.push(`${origin} ${snapshot().name()}`));

    state.history.runAs(BrainEditOrigin.Tool, () => rename(state, "Chaser"));
    state.history.undo();
    state.history.redo();
    stop();
    rename(state, "Eater");

    assert.deepEqual(told, ["tool Chaser", "person Mover", "person Chaser"]);
  });

  test("a batch once as it closes, though the editor closed and opened again meanwhile", () => {
    const state = new BrainEditingState(brainOf("Mover", 1));
    const told: string[] = [];
    state.watchEdits((snapshot, origin) => told.push(`${origin} ${snapshot().name()}`));
    const asTool = (work: () => void) => state.history.runAs(BrainEditOrigin.Tool, work);
    state.showIn({});
    asTool(() => state.history.beginBatch("Edit"));
    asTool(() => rename(state, "Chaser"));

    state.showIn({});
    state.undoAllChanges();
    state.history.undo();
    assert.equal(state.brainDef.name(), "Chaser", "nothing is taken back while the batch is open");
    asTool(() => rename(state, "Eater"));
    assert.deepEqual(told, []);
    asTool(() => state.history.endBatch());

    assert.deepEqual(told, ["tool Eater"]);
    assert.equal(state.history.undoDepth(), 1);
    state.undoAllChanges();
    assert.equal(state.brainDef.name(), "Chaser", "the opening began with what the batch had done by then");
  });
});

describe("the editor given a state", () => {
  test("renders open and closed, and leaves the state as it is", () => {
    const state = new BrainEditingState(brainOf("Mover", 2));
    state.showPage(2);
    const config = {
      dataTypeIcons: new Map(),
      dataTypeNames: new Map(),
      customLiteralTypes: [],
      brainServices: services,
      resolveTileVisual: () => ({ label: "", colorDef: { when: "#123456", do: "#abcdef" } }),
    };
    for (const isOpen of [true, false]) {
      const dialog = createElement(BrainEditorDialog, {
        isOpen,
        onOpenChange: () => {},
        continuous: true,
        editingState: state,
      });
      assert.equal(typeof renderToStaticMarkup(createElement(BrainEditorProvider, { config }, dialog)), "string");
    }

    assert.equal(state.shownPage().pageNumber, 2);
  });
});

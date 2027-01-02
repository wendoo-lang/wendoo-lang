/**
 * Pins what text typed in the picker's search reads as, which finished tiles it
 * offers, and what choosing one makes. The offering is read through the picker's
 * own hook over a real brain; a position that lacks a factory, or takes one by
 * conversion, is a list of candidates written out here.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List } from "@wendoo/core";
import {
  type BrainServices,
  CoreLiteralFactoryId,
  CoreVariableFactoryId,
  type IBrainTileDef,
  mkLiteralFactoryTileId,
  mkVariableFactoryTileId,
  RuleSide,
} from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainCommandHistory, type BrainDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import {
  type BrainTileFactoryDef,
  type BrainTileLiteralDef,
  type BrainTileVariableDef,
  manufactureLiteralTile,
  manufactureVariableTile,
  tileDefaultLabel,
} from "@wendoo/core/brain/tiles";
import { CoreTypeIds } from "@wendoo/core/runtime";
import { renderToStaticMarkup } from "react-dom/server";
import type { ArmedTileTarget } from "./ArmedTargetContext";
import { type BrainEditorConfig, BrainEditorProvider } from "./BrainEditorContext";
import { type TileOfferingState, useTileOffering } from "./hooks/useTileOffering";
import { routeTileSelection } from "./hooks/useTileSelection";
import { armRuleSideEnd } from "./rule-arming";
import { makeBrain, PickerSurface } from "./test-only-rule-fixtures";
import { offerTypedTiles, type TileCandidate, tileCandidateGroup } from "./tile-offering-model";
import { readTypedTileText, type TypedTileText } from "./typed-tile-text";

const kNumberFactory = mkLiteralFactoryTileId(CoreLiteralFactoryId.Number);
const kTextFactory = mkLiteralFactoryTileId(CoreLiteralFactoryId.String);
const kNumberVariableFactory = mkVariableFactoryTileId(CoreVariableFactoryId.Number);
const kTextVariableFactory = mkVariableFactoryTileId(CoreVariableFactoryId.String);
const kBooleanVariableFactory = mkVariableFactoryTileId(CoreVariableFactoryId.Boolean);

let services: BrainServices;
let config: BrainEditorConfig;

before(() => {
  services = __test__createBrainServices();
  config = {
    dataTypeIcons: new Map(),
    dataTypeNames: new Map([[CoreTypeIds.Number, "numeral"]]),
    customLiteralTypes: [],
    brainServices: services,
    tileCatalogs: [services.edit.tiles],
  };
});

function factory(tileId: string): BrainTileFactoryDef {
  const tileDef = services.edit.tiles.get(tileId);
  assert.ok(tileDef, `tile not registered: ${tileId}`);
  return tileDef as BrainTileFactoryDef;
}

function candidate(tileDef: IBrainTileDef, viaConversion = false): TileCandidate {
  const { tileId } = tileDef;
  return { key: tileId, tileDef, label: tileId, group: tileCandidateGroup(tileDef), viaConversion };
}

/** What `text` offers where the position offers `candidates`, in a brain holding no variable. */
function offeredFrom(candidates: readonly TileCandidate[], text: string): TileCandidate[] {
  return offerTypedTiles(candidates, text, {
    brainCatalog: undefined,
    foldText: (s) => s.toLowerCase(),
    labelOf: tileDefaultLabel,
    typeNameOf: (made) => made.producedDataType,
    newVariableLabel: (typeName) => typeName,
  });
}

/** An empty rule armed at the end of its DO side, in a brain whose catalog `prepare` may fill. */
class Editor {
  readonly history = new BrainCommandHistory();
  readonly brain: BrainDef;
  readonly rule: BrainRuleDef;
  armed: ArmedTileTarget | undefined;

  constructor(prepare?: (brain: BrainDef) => void) {
    const { brainDef, ruleDef } = makeBrain(services, [], []);
    this.brain = brainDef;
    this.rule = ruleDef;
    prepare?.(brainDef);
    const refuse = () => assert.fail("a create dialog opened");
    armRuleSideEnd(
      {
        ruleDef,
        commandHistory: this.history,
        arm: (target) => {
          this.armed = target;
        },
        select: (tileDef, place) => {
          routeTileSelection(tileDef, place, { deferLiteralCreation: refuse, deferVariableCreation: refuse });
        },
      },
      RuleSide.Do
    );
  }

  /** The picker's offering with `text` in its search box. */
  type(text: string): TileOfferingState {
    const { rule, brain, armed } = this;
    let state: TileOfferingState | undefined;
    function Probe() {
      const catalogs = List.from([services.edit.tiles, brain.catalog()]);
      state = useTileOffering({ ruleDef: rule, target: armed ?? null, catalogs, revision: "" });
      if (state.search === undefined) state.setSearch(text);
      return null;
    }
    renderToStaticMarkup(
      <BrainEditorProvider config={config}>
        <Probe />
      </BrainEditorProvider>
    );
    assert.ok(state);
    return state;
  }

  /** The tiles `text` offers. */
  offered(text: string): TileCandidate[] {
    return (this.type(text).matches ?? []).map((entry) => entry.candidate);
  }

  placed(): IBrainTileDef[] {
    return this.rule.do().tiles().toArray();
  }

  catalogIds(): string[] {
    return this.brain
      .catalog()
      .getAll()
      .toArray()
      .map((tileDef) => tileDef.tileId);
  }
}

function addVariable(brain: BrainDef, name: string, factoryId = kNumberVariableFactory): BrainTileVariableDef {
  const made = manufactureVariableTile(factory(factoryId), brain.catalog(), name);
  assert.ok(made);
  return made;
}

/** The new variables among `offered`, as the factory that makes each and its name. */
function newVariables(offered: readonly TileCandidate[]): [string, string][] {
  return offered.flatMap(({ making }) => (making?.kind === "variable" ? [[making.factory.tileId, making.name]] : []));
}

/** `name` as a new variable of each core type, in the order they are offered. */
function newOfEachType(name: string): [string, string][] {
  return [kNumberVariableFactory, kTextVariableFactory, kBooleanVariableFactory].map((id) => [id, name]);
}

describe("reading typed text", () => {
  const number = (value: number, displayFormat?: string): TypedTileText =>
    displayFormat === undefined ? { kind: "number", value } : { kind: "number", value, displayFormat };
  const cases: [string, TypedTileText | undefined][] = [
    ["5", number(5)],
    ["-5", number(-5)],
    [".5", number(0.5)],
    ["-.5", number(-0.5)],
    ["2.25", number(2.25)],
    ["5.", number(5)],
    ["-0", number(0)],
    [" 5 ", number(5)],
    ["50%", number(0.5, "percent")],
    ["50 %", number(0.5, "percent")],
    ["42.5%", number(0.425, "percent")],
    ["7.50%", number(0.075, "percent")],
    ["0.7%", number(0.007, "percent")],
    ["2s", number(2, "time_seconds")],
    ["0.25s", number(0.25, "time_seconds")],
    ["0.125s", number(0.125, "time_seconds:3")],
    ["0.1250s", number(0.125, "time_seconds:3")],
    ["500ms", number(0.5, "time_ms")],
    ["0.5ms", number(0.0005, "time_ms:1")],
    ['"hello', { kind: "text", value: "hello" }],
    ['"hello there"', { kind: "text", value: "hello there" }],
    ["\u201Chello\u201D", { kind: "text", value: "hello" }],
    ['"5"', { kind: "text", value: "5" }],
    ['""', { kind: "text", value: "" }],
    ['"', { kind: "quote" }],
    ["\u201C", { kind: "quote" }],
    ["$score", { kind: "variable", name: "score" }],
    ["$ high score ", { kind: "variable", name: "high score" }],
    ["$", { kind: "variable", name: "" }],
    [" points ", { kind: "word", text: "points" }],
    ["\u00E9t\u00E9", { kind: "word", text: "\u00E9t\u00E9" }],
    ["5x", undefined],
    ["5 m", undefined],
    ["1.2.3", undefined],
    ["-", undefined],
    [".", undefined],
    ["%", undefined],
    ["+5", undefined],
    ["<=", undefined],
  ];
  for (const [text, expected] of cases) {
    test(JSON.stringify(text), () => assert.deepEqual(readTypedTileText(text), expected));
  }
});

describe("a typed value", () => {
  test("is offered first and reads as it was typed", () => {
    const editor = new Editor();
    for (const text of ["5", "-5", "2.25", "7%", "42.5%", "0.7%", "2s", "0.25s", "0.125s", "500ms", "0.5ms"]) {
      const [first] = editor.offered(text);
      assert.equal(first?.tileDef.kind, "literal", text);
      assert.equal(tileDefaultLabel(first.tileDef), text);
    }
  });

  test("leads the tiles the text matches", () => {
    let half: BrainTileLiteralDef | undefined;
    const editor = new Editor((brain) => {
      half = manufactureLiteralTile(factory(kNumberFactory), brain.catalog(), 0.5, "percent");
    });
    const ids = editor.offered("5").map(({ tileDef }) => tileDef.tileId);
    assert.ok(ids.indexOf(half?.tileId ?? "") > 0);
  });

  test("is the tile the offering already holds, once and in first place", () => {
    let five: BrainTileLiteralDef | undefined;
    const editor = new Editor((brain) => {
      manufactureLiteralTile(factory(kNumberFactory), brain.catalog(), 50);
      five = manufactureLiteralTile(factory(kNumberFactory), brain.catalog(), 5);
    });
    const offered = editor.offered("5");
    assert.equal(offered[0].tileDef, five);
    assert.equal(offered[0].making, undefined);
    assert.equal(offered.filter(({ tileDef }) => tileDef.tileId === five?.tileId).length, 1);
  });

  test("a quote alone brings the text factory forward, and two are the empty text", () => {
    const editor = new Editor();
    assert.deepEqual(
      editor.offered('"').map(({ tileDef }) => tileDef.tileId),
      [kTextFactory]
    );
    assert.deepEqual(
      editor.offered('""').map(({ tileDef }) => (tileDef as BrainTileLiteralDef).value),
      [""]
    );
  });

  test("keeps its key as it is typed on", () => {
    const editor = new Editor();
    assert.equal(editor.offered("12")[0].key, editor.offered("123")[0].key);
    assert.deepEqual(
      editor.offered("$sc").map(({ key }) => key),
      editor.offered("$sco").map(({ key }) => key)
    );
  });
});

describe("a typed variable", () => {
  test("offers the variables that start with the name, that name first, then new ones", () => {
    const editor = new Editor((brain) => {
      for (const name of ["pointsTotal", "Points", "points", "other"]) addVariable(brain, name);
    });
    const names = (text: string) =>
      editor
        .offered(text)
        .flatMap(({ tileDef, making }) => (making ? [] : [(tileDef as BrainTileVariableDef).varName]));
    assert.deepEqual(names("$points"), ["points", "Points", "pointsTotal"]);
    assert.deepEqual(newVariables(editor.offered("$points")), []);

    assert.deepEqual(new Set(names("$po")), new Set(["pointsTotal", "Points", "points"]));
    assert.deepEqual(newVariables(editor.offered("$po")), newOfEachType("po"));
    assert.equal(
      editor.offered("$po").findIndex(({ making }) => making !== undefined),
      3
    );
  });

  test("finds a variable whose own name has the $, and still names new ones without it", () => {
    const editor = new Editor((brain) => {
      for (const name of ["values", "$value"]) addVariable(brain, name);
    });
    const offered = editor.offered("$value");
    assert.deepEqual(
      offered.slice(0, 2).map(({ tileDef }) => (tileDef as BrainTileVariableDef).varName),
      ["$value", "values"]
    );
    assert.deepEqual(newVariables(offered), newOfEachType("value"));
  });

  test("a name held by a variable of another type makes no new one", () => {
    const editor = new Editor((brain) => addVariable(brain, "title", kTextVariableFactory));
    assert.deepEqual(newVariables(editor.offered("$title")), []);
    assert.deepEqual(newVariables(editor.offered("$titles")), newOfEachType("titles"));
  });

  test("$ alone offers the variables, then the factories", () => {
    const editor = new Editor((brain) => addVariable(brain, "score"));
    const [first, ...rest] = editor.offered("$").map(({ tileDef }) => tileDef);
    assert.equal((first as BrainTileVariableDef).varName, "score");
    assert.deepEqual(
      rest.map(({ tileId }) => tileId),
      [kNumberVariableFactory, kTextVariableFactory, kBooleanVariableFactory]
    );
  });

  test("the option of a new one names it and its type, and it alone carries the plus", () => {
    const editor = new Editor((brain) => addVariable(brain, "score"));
    assert.ok(editor.armed);
    const markup = renderToStaticMarkup(
      <BrainEditorProvider config={config}>
        <PickerSurface target={editor.armed} state={editor.type("$sc")} />
      </BrainEditorProvider>
    );
    const names = [...markup.matchAll(/role="option"[^>]* aria-label="([^"]*)"/g)].map((match) => match[1]);
    assert.equal(names.length, 4);
    assert.ok(names[1].includes("sc") && names[1].includes("numeral"), names[1]);
    assert.equal(markup.split('data-new-variable=""').length - 1, 3);
  });
});

describe("a plain word", () => {
  test("that matches nothing, or only letter by letter, offers new variables, then the text", () => {
    const editor = new Editor((brain) => addVariable(brain, "stop"));
    for (const text of ["zzqx", "pots"]) {
      const offered = editor.offered(text);
      assert.deepEqual(newVariables(offered.slice(0, 3)), newOfEachType(text));
      assert.equal((offered[3].tileDef as BrainTileLiteralDef).value, text);
    }
    const afterText = editor.offered("pots").slice(4);
    assert.ok(afterText.some(({ tileDef }) => (tileDef as BrainTileVariableDef).varName === "stop"));
  });

  test("that matches a tile any better only searches", () => {
    const editor = new Editor((brain) => addVariable(brain, "full stop"));
    for (const text of ["full", "stop", "top"]) {
      const offered = editor.offered(text);
      assert.ok(offered.length > 0, text);
      assert.ok(
        offered.every(({ making }) => making === undefined),
        text
      );
    }
  });
});

describe("where a typed tile fits", () => {
  test("nothing is offered of a type whose factory the position does not offer", () => {
    const textOnly = [candidate(factory(kTextFactory)), candidate(factory(kTextVariableFactory))];
    assert.deepEqual(offeredFrom(textOnly, "5"), []);
    assert.deepEqual(newVariables(offeredFrom(textOnly, "$score")), [[kTextVariableFactory, "score"]]);

    const numberOnly = [candidate(factory(kNumberFactory))];
    for (const text of ['"', '"hello', "$score", "zzqx"]) assert.deepEqual(offeredFrom(numberOnly, text), [], text);
  });

  test("a tile fits as its factory does, directly or by conversion", () => {
    const offered = [candidate(factory(kTextFactory)), candidate(factory(kNumberFactory), true)];
    assert.equal(offeredFrom(offered, "5")[0].viaConversion, true);
    assert.equal(offeredFrom(offered, '"5"')[0].viaConversion, false);

    const variables = [candidate(factory(kTextVariableFactory)), candidate(factory(kNumberVariableFactory), true)];
    assert.deepEqual(
      offeredFrom(variables, "$score").map(({ viaConversion }) => viaConversion),
      [true, false]
    );
  });
});

describe("choosing a typed tile", () => {
  test("typing registers nothing and leaves the rule and its history alone", () => {
    const editor = new Editor();
    const before = editor.catalogIds();
    for (const text of ["5", '"hello', "$score", "zzqx"]) assert.ok(editor.offered(text).length > 0);
    assert.deepEqual(editor.catalogIds(), before);
    assert.deepEqual(editor.placed(), []);
    assert.equal(editor.history.canUndo(), false);
  });

  for (const text of ["5", '"hello', "$score"]) {
    test(`${text} places one registered tile, in one undo step`, () => {
      const editor = new Editor();
      const opened = editor.armed;
      const state = editor.type(text);
      assert.ok(state.matches);
      const { candidate: chosen } = state.matches[0];
      state.commit(chosen);

      const [placed, ...others] = editor.placed();
      assert.deepEqual(others, []);
      assert.equal(editor.brain.catalog().get(placed.tileId), placed);
      assert.equal(placed.kind, chosen.tileDef.kind);
      assert.equal(tileDefaultLabel(placed), tileDefaultLabel(chosen.tileDef));
      // The search belongs to the target it was typed at, so another target ends it.
      assert.notEqual(editor.armed, opened);
      assert.equal(editor.armed?.followsPlacement, true);

      editor.history.undo();
      assert.deepEqual(editor.placed(), []);
      assert.equal(editor.history.canUndo(), false);
    });
  }
});

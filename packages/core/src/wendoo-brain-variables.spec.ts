/**
 * What a brain's variables hold after the brain is updated: rebuilt in place,
 * or replaced by a new brain that `createBrain` is told `replaces` it. Both
 * carry a value by the name of its variable, where it fits the new program.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coreModule, createWendooEnvironment, List, type WendooBrain, type WendooEnvironment } from "@wendoo/core";
import { mkOperatorTileId } from "@wendoo/core/brain";
import { BrainDef, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  ContextTypeIds,
  CoreOpId,
  CoreTypeIds,
  extractListValue,
  extractNumberValue,
  isStructValue,
  mkClosedStructValue,
  mkFunctionValue,
  mkListValue,
  mkNativeStructValue,
  mkNumberValue,
  mkStringValue,
  mkTypeId,
  NativeType,
  type StructValue,
  type TypeId,
  type Value,
} from "@wendoo/core/runtime";

const NUMBER = CoreTypeIds.Number;
const TEXT = CoreTypeIds.String;
const ANY = CoreTypeIds.Any;
const ANY_LIST = mkTypeId(NativeType.List, "AnyList");

function newEnvironment(): WendooEnvironment {
  return createWendooEnvironment({ modules: [coreModule()] });
}

/** Declare the struct type `spec::Spot` with number fields `fields`, in place of the one declared before. */
function declareSpot(environment: WendooEnvironment, ...fields: string[]): TypeId {
  const { types } = environment.brainServices.runtime;
  types.removeUserTypes();
  return types.withOwner("dynamic", () =>
    types.addStructType("spec::Spot", {
      fields: List.from(fields.map((name, fieldIndex) => ({ name, typeId: NUMBER, fieldIndex }))),
    })
  );
}

/** The tile of `def`'s variable `name` of type `typeId`, new or not. */
function variableTile(def: BrainDef, name: string, typeId: TypeId): BrainTileVariableDef {
  const id = `${name}-${typeId}`;
  const tileId = `variable:${id}`;
  if (!def.catalog().has(tileId)) def.catalog().registerTileDef(new BrainTileVariableDef(tileId, name, typeId, id));
  return def.catalog().get(tileId) as BrainTileVariableDef;
}

/** Make `def` read each of `variables`, given by name with its type, in a rule of its own on the first page. */
function useVariables(def: BrainDef, variables: Readonly<Record<string, TypeId>>): BrainDef {
  const page = def.pages().get(0) as BrainPageDef;
  for (const [name, typeId] of Object.entries(variables)) {
    const rule = page.appendNewRule() as BrainRuleDef;
    rule.when().appendTile(variableTile(def, name, typeId));
  }
  return def;
}

function brainWith(environment: WendooEnvironment, variables: Readonly<Record<string, TypeId>>): BrainDef {
  return useVariables(BrainDef.emptyBrainDef(environment.brainServices, "Variables Brain"), variables);
}

/** Place `value` in a rule of `def`, as a rule that makes a struct does: its program declares the type. */
function withSpotLiteral(environment: WendooEnvironment, def: BrainDef, value: StructValue): BrainDef {
  const literal = new BrainTileLiteralDef(value.typeId, value, { valueLabel: "spot" }, environment.brainServices);
  def.catalog().registerTileDef(literal);
  (def.pages().get(0) as BrainPageDef).appendNewRule()!.when().appendTile(literal);
  return def;
}

function spotOf(brain: WendooBrain, name: string): StructValue {
  const value = brain.getVariable(name);
  assert.ok(isStructValue(value));
  return value;
}

const numberIn = (brain: WendooBrain, name: string) => extractNumberValue(brain.getVariable(name));

describe("a rebuilt brain", () => {
  test("keeps its variables, and starts again on its first page", () => {
    const environment = newEnvironment();
    const def = brainWith(environment, { score: NUMBER, name: TEXT });
    def.appendNewPage();
    const brain = environment.createBrain(def);
    brain.startup();
    brain.setVariable("score", mkNumberValue(7));
    brain.setVariable("name", mkStringValue("Ada"));
    const firstPage = brain.getCurrentPageId();
    brain.requestPageChange(1);
    brain.think(16);
    assert.notEqual(brain.getCurrentPageId(), firstPage);

    brain.rebuild();

    assert.equal(numberIn(brain, "score"), 7);
    assert.deepEqual(brain.getVariable("name"), mkStringValue("Ada"));
    assert.equal(brain.getCurrentPageId(), firstPage);
  });

  test("goes on computing with the value it had", () => {
    const environment = newEnvironment();
    const { brainServices } = environment;
    const def = BrainDef.emptyBrainDef(brainServices, "Counting Brain");
    const count = variableTile(def, "count", NUMBER);
    const one = new BrainTileLiteralDef(NUMBER, 1, {}, brainServices);
    def.catalog().registerTileDef(one);
    const op = (id: string) => brainServices.edit.tiles.get(mkOperatorTileId(id))!;
    const rule = def.pages().get(0)!.children().get(0)!;
    for (const tile of [count, op(CoreOpId.Assign), count, op(CoreOpId.Add), one]) {
      rule.do().appendTile(tile);
    }
    const brain = environment.createBrain(def);
    brain.startup();
    brain.think(16);
    brain.think(32);
    brain.rebuild();
    brain.think(48);
    assert.equal(numberIn(brain, "count"), 3);
  });

  test("keeps them when it is not started, and stays not started", () => {
    const environment = newEnvironment();
    const brain = environment.createBrain(brainWith(environment, { score: NUMBER }));
    const activated: number[] = [];
    brain.setVariable("score", mkNumberValue(7));
    brain.rebuild();
    brain.events().on("page_activated", ({ pageIndex }) => activated.push(pageIndex));
    brain.think(16);
    assert.equal(numberIn(brain, "score"), 7);
    assert.deepEqual(activated, []);
    brain.startup();
    assert.deepEqual(activated, [0]);
  });

  test("starts a new variable at its starting value, and forgets one it no longer has", () => {
    const environment = newEnvironment();
    const def = brainWith(environment, { score: NUMBER, old: NUMBER });
    const brain = environment.createBrain(def);
    brain.setVariable("score", mkNumberValue(7));
    brain.setVariable("old", mkNumberValue(8));

    def.removePageAtIndex(0);
    def.appendNewPage();
    useVariables(def, { fresh: NUMBER, score: NUMBER });
    brain.rebuild();

    assert.equal(numberIn(brain, "score"), 7);
    assert.equal(numberIn(brain, "fresh"), 0);
    assert.equal(brain.getVariable("old"), undefined);
  });

  test("keeps a struct whose type is declared again as it was, and drops one whose fields changed", () => {
    const environment = newEnvironment();
    const spot = declareSpot(environment, "x", "y");
    const home = mkClosedStructValue(spot, List.from<Value>([mkNumberValue(1), mkNumberValue(2)]));
    const brain = environment.createBrain(
      withSpotLiteral(environment, brainWith(environment, { home: spot, places: ANY, score: NUMBER }), home)
    );
    brain.setVariable("home", home);
    brain.setVariable("places", mkListValue(ANY_LIST, List.from<Value>([home])));
    brain.setVariable("score", mkNumberValue(7));

    declareSpot(environment, "x", "y");
    brain.rebuild();
    assert.deepEqual(spotOf(brain, "home").v?.toArray(), [mkNumberValue(1), mkNumberValue(2)]);
    // Two variables that share a struct still do.
    assert.equal(extractListValue(brain.getVariable("places"))?.get(0), brain.getVariable("home"));

    declareSpot(environment, "z", "x", "y");
    brain.rebuild();
    assert.equal(brain.getVariable("home"), undefined);
    assert.equal(brain.getVariable("places"), undefined, "nor is one kept inside a list");
    assert.equal(numberIn(brain, "score"), 7);
  });

  test("keeps nothing that belongs to the program it ran before", () => {
    const environment = newEnvironment();
    const brain = environment.createBrain(brainWith(environment, { call: ANY, calls: ANY, context: ANY }));
    brain.setVariable("call", mkFunctionValue(0));
    brain.setVariable("calls", mkListValue(ANY_LIST, List.from<Value>([mkFunctionValue(0)])));
    brain.setVariable("context", mkNativeStructValue(ContextTypeIds.Context, {}));
    brain.rebuild();
    for (const name of ["call", "calls", "context"]) assert.equal(brain.getVariable(name), undefined, name);
  });
});

describe("a brain created to replace another", () => {
  test("has the other's variables where they fit, and the other is disposed", () => {
    const environment = newEnvironment();
    const before = environment.createBrain(brainWith(environment, { score: NUMBER, label: NUMBER, renamed: NUMBER }));
    before.startup();
    for (const name of ["score", "label", "renamed"]) before.setVariable(name, mkNumberValue(7));

    const after = environment.createBrain(brainWith(environment, { score: NUMBER, label: TEXT, newName: NUMBER }), {
      replaces: before,
    });

    assert.equal(before.status, "disposed");
    assert.equal(numberIn(after, "score"), 7);
    assert.deepEqual(after.getVariable("label"), mkStringValue(""), "a number does not fit a text variable");
    assert.equal(numberIn(after, "newName"), 0, "a renamed variable is a new one");
  });

  test("shares no struct or list with the other", () => {
    const environment = newEnvironment();
    const spot = declareSpot(environment, "x");
    const variables = { home: spot, places: ANY };
    const home = mkClosedStructValue(spot, List.from<Value>([mkNumberValue(1)]));
    const before = environment.createBrain(withSpotLiteral(environment, brainWith(environment, variables), home));
    const places = List.from<Value>([mkNumberValue(1)]);
    before.setVariable("home", home);
    before.setVariable("places", mkListValue(ANY_LIST, places));

    const after = environment.createBrain(brainWith(environment, variables), { replaces: before });
    home.v?.set(0, mkNumberValue(9));
    places.push(mkNumberValue(9));

    assert.deepEqual(spotOf(after, "home").v?.toArray(), [mkNumberValue(1)]);
    assert.equal(extractListValue(after.getVariable("places"))?.size(), 1);
  });

  test("a brain created without it starts with none of another's values", () => {
    const environment = newEnvironment();
    const def = brainWith(environment, { score: NUMBER });
    environment.createBrain(def).setVariable("score", mkNumberValue(7));
    assert.equal(numberIn(environment.createBrain(def), "score"), 0);
  });
});

/**
 * Call-spec grammar conformance on the production call specs of core -- checks
 * the parser against the reference matcher of
 * `@wendoo/core/brain/compiler/__test__` on the call spec of every action tile
 * (sensor and actuator) a core environment registers. The actions are
 * discovered from the environment's catalog, never named, so an action added
 * later is covered without editing this file.
 *
 * Each action is parsed as its real tile, standing alone on the side its kind
 * places it on: a sensor on a WHEN side, an actuator on a DO side. Its
 * sequences are drawn from its own spec: its modifier and parameter words, a
 * bare value of each type its anonymous arguments take, and a value of a type
 * they do not take; every sequence up to the longest length within the budget
 * is compared, and a seeded sample of longer ones. Soundness holds with no
 * exception. Completeness holds with no exception either: a production spec
 * with none of the features of `grammar.specFeatures` is in the exact class,
 * where the parser accepts exactly what the rules allow, and every production
 * spec of core is in it.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import {
  type __test__CatalogAction,
  type __test__GrammarHarness,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";

/** The most sequences an action enumerates, the longest one, and its seeded sample of longer ones. */
const kPlan = { budget: 20000, maxLength: 8, seed: 20261207, samples: 300, sampleMin: 9, sampleMax: 14 };

describe("call-spec grammar conformance on the production call specs of core", () => {
  let services: BrainServices;
  let harness: __test__GrammarHarness;
  let actions: __test__CatalogAction[];

  before(() => {
    services = createWendooEnvironment({ modules: [coreModule()] }).brainServices;
    const catalog = services.edit.tiles;
    harness = grammar.createHarness(services, {
      tileOf: (symbol) => (symbol.kind === "value" ? undefined : catalog.get(symbol.tileId)),
    });
    actions = grammar.catalogActions(catalog);
  });

  test("the catalog yields actions of both kinds", () => {
    assert.ok(actions.some((action) => action.tile.kind === "sensor"));
    assert.ok(actions.some((action) => action.tile.kind === "actuator"));
  });

  test("every action's alphabet holds a value of a type its anonymous arguments do not take", () => {
    for (const action of actions) {
      const values = action.alphabet.filter((symbol) => symbol.kind === "value");
      assert.ok(values.length > 0, action.tile.tileId);
    }
  });

  test("the parser agrees with the reference on every action, soundness and completeness alike", (t) => {
    const entries: string[] = [];
    for (const action of actions) {
      const result = grammar.compareCatalogAction(harness, action, kPlan, services.app.localizer);
      assert.ok(result.compared > 0, action.tile.tileId);
      t.diagnostic(
        `${action.tile.tileId}: ${result.compared} sequences (exhaustive to length ${result.exhaustiveLength}), ${result.legal} legal`
      );
      entries.push(...result.entries);
    }
    assert.deepEqual(entries, [], "the parser accepts, binds, consumes and reports exactly as the rules do");
  });

  test("the parser knows every anonymous argument by the type of its parameter tile", () => {
    // The converted tier of "Typed Bare Values" resolves an argument's type
    // from the name its tile id spells; type checking reads the parameter
    // tile. The two agree on every argument, so a value placed by conversion
    // at parse is the value type checking converts.
    const { checked, disagreements } = grammar.anonymousArgTypeDisagreements([services.edit.tiles], services);
    assert.ok(checked > 0, "core's actions hold anonymous arguments");
    assert.deepEqual(disagreements, []);
  });

  test("every production spec of core is in the exact class", () => {
    const outside = actions
      .map((action) => `${action.tile.tileId} | ${grammar.specFeatures(action.spec).join(", ")}`)
      .filter((line) => !line.endsWith(" | "));
    assert.deepEqual(outside, []);
  });
});

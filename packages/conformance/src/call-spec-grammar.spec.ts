/**
 * Call-spec grammar conformance on the production call specs of the
 * conformance host profile -- checks the parser against the reference matcher
 * of `@wendoo/core/brain/compiler/__test__` on the call spec of every action
 * tile (sensor and actuator) that the profile adds to the environment a
 * conformance case is authored in (`createConformanceEnvironment`). The actions
 * are discovered from the catalog: that environment's actions less those a
 * core-only environment registers, which core's own suite covers. An action
 * added to the profile is covered without editing this file.
 *
 * Each action is parsed as its real tile, standing alone on the side its kind
 * places it on, with its real parameter tiles. Its sequences are drawn from its
 * own spec: its words, a bare value of each type its anonymous arguments take,
 * and a value of a type they do not take. Every sequence up to the longest
 * length within the budget is compared, and a seeded sample of longer ones. A
 * word that is not a tile of the catalog, or a bare value of a type the
 * environment does not register, throws while the actions are gathered and so
 * fails every test.
 *
 * Soundness holds with no exception. Completeness holds with no exception
 * either: every action of the profile is in the exact class, where the parser
 * accepts exactly what the rules allow, and `KNOWN_INCOMPLETENESS` is empty.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment } from "@wendoo/core";
import type { BrainServices, ITileCatalog } from "@wendoo/core/brain";
import {
  type __test__CatalogAction,
  type __test__GrammarHarness,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";
import { type BrainActionCallSpec, bag, optional, seq } from "@wendoo/core/runtime";
import { createConformanceEnvironment } from "./environment";

/** The most sequences an action enumerates, the longest one, and its seeded sample of longer ones. */
const kPlan = { budget: 20000, maxLength: 8, seed: 20261207, samples: 300, sampleMin: 9, sampleMax: 14 };

/** How the tile picker comparison draws its prefixes (see `grammar.allowedNext`). */
const kPickerPlan = { budget: 40000, maxPrefix: 3, seed: 20261207, samples: 4, sampleMin: 5, sampleMax: 8 };

/**
 * Every disagreement of the tile picker with the rules and the parser on the
 * profile's actions, grouped by cause, as `grammar.comparePicker` writes it.
 * The list is exact.
 */
const KNOWN_PICKER_DISAGREEMENTS: readonly { why: string; entries: readonly string[] }[] = [
  {
    why: "The picker offers a bare value only where its type is the anonymous argument's type or converts to it, and no type converts to `any`: the anonymous argument of `emit-all`, whose tile names no type the rules read and whose parameter is of type `any`, takes a value of every type, and the parser accepts one, but the picker offers none.",
    entries: [
      "tile.actuator->actuator.conformance.emit-all | picker-alone | withholds | [] | 1",
      "tile.actuator->actuator.conformance.emit-all | picker-alone | withholds | [1] | 1",
      "tile.actuator->actuator.conformance.emit-all | picker-alone | withholds | [1 1] | 1",
      "tile.actuator->actuator.conformance.emit-all | picker-alone | withholds | [1 1 1] | 1",
      "tile.actuator->actuator.conformance.emit-all | picker-alone | withholds | [1 1 1 1] | 1",
      "tile.actuator->actuator.conformance.emit-all | picker-alone | withholds | [1 1 1 1 1] | 1",
      "tile.actuator->actuator.conformance.emit-all | picker-alone | withholds | [1 1 1 1 1 1] | 1",
      "tile.actuator->actuator.conformance.emit-all | picker-alone | withholds | [1 1 1 1 1 1 1] | 1",
      "tile.actuator->actuator.conformance.emit-all | picker-alone | withholds | [1 1 1 1 1 1 1 1] | 1",
    ],
  },
];

/** The least exhaustive length every action reaches within the budget. */
const kMinExhaustiveLength = 4;

/** Every completeness mismatch, as `<tile id> | <kind> | <sequence>`; none is known. */
const KNOWN_INCOMPLETENESS: readonly string[] = [];

/**
 * What fails the comparison: every soundness entry, every completeness entry
 * `known` does not list, and every entry of `known` the comparison did not find.
 */
function failures(entries: readonly string[], known: readonly string[]) {
  const soundness = entries.filter(grammar.isSoundnessEntry);
  const completeness = entries.filter((entry) => !grammar.isSoundnessEntry(entry));
  return { soundness, ...grammar.diffAllowlist(completeness, known) };
}

/** The types the anonymous arguments of `spec` name, from their tile ids (`anon.ActorRef` names `ActorRef`). */
function anonymousTypes(spec: BrainActionCallSpec): string[] {
  if (spec.type !== "arg") return grammar.children(spec).flatMap(anonymousTypes);
  const id = spec.tileId.slice(spec.tileId.indexOf("->") + 2);
  return spec.anonymous && id.startsWith("anon.") ? [id.slice("anon.".length)] : [];
}

describe("call-spec grammar conformance on the production call specs of the conformance host profile", () => {
  let services: BrainServices;
  let harness: __test__GrammarHarness;
  let actions: __test__CatalogAction[];
  let catalogs: ITileCatalog[];
  const results = new Map<string, { entries: string[]; compared: number; legal: number; exhaustiveLength: number }>();

  before(() => {
    const coreIds = new Set(
      grammar
        .catalogActions(createWendooEnvironment({ modules: [coreModule()] }).brainServices.edit.tiles)
        .map((action) => action.tile.tileId)
    );
    services = createConformanceEnvironment("f64").brainServices;
    const catalog = services.edit.tiles;
    harness = grammar.createHarness(services, {
      tileOf: (symbol) => (symbol.kind === "value" ? undefined : catalog.get(symbol.tileId)),
    });
    catalogs = [catalog];
    actions = grammar.catalogActions(catalog).filter((action) => !coreIds.has(action.tile.tileId));
    for (const action of actions) {
      results.set(action.tile.tileId, grammar.compareCatalogAction(harness, action, kPlan, services.app.localizer));
    }
  });

  test("the profile adds actions of both kinds", () => {
    assert.ok(actions.some((action) => action.tile.kind === "sensor"));
    assert.ok(actions.some((action) => action.tile.kind === "actuator"));
  });

  test("every action's alphabet holds a value of each type its anonymous arguments name and of one they do not", () => {
    for (const action of actions) {
      const named = anonymousTypes(action.spec);
      const valueTypes = action.alphabet.filter((symbol) => symbol.kind === "value").map((symbol) => symbol.valueType);
      for (const type of named) assert.ok(valueTypes.includes(type), `${action.tile.tileId}: ${type}`);
      assert.ok(
        valueTypes.some((type) => type !== undefined && !named.includes(type)),
        action.tile.tileId
      );
    }
  });

  test("every discovered action is compared within the budget", (t) => {
    assert.deepEqual(
      [...results.keys()],
      actions.map((action) => action.tile.tileId)
    );
    for (const [tileId, result] of results) {
      t.diagnostic(
        `${tileId}: ${result.compared} sequences (exhaustive to length ${result.exhaustiveLength}), ${result.legal} legal, ${result.entries.length} entries`
      );
      assert.ok(result.compared > 0 && result.compared <= kPlan.budget + kPlan.samples, tileId);
      assert.ok(result.exhaustiveLength >= kMinExhaustiveLength, tileId);
    }
  });

  test("the parser knows every anonymous argument by the type of its parameter tile", () => {
    // The converted tier of "Typed Bare Values" resolves an argument's type
    // from the name its tile id spells; type checking reads the parameter tile.
    const { checked, disagreements } = grammar.anonymousArgTypeDisagreements([services.edit.tiles], services);
    assert.ok(checked > 0, "the profile's actions hold anonymous arguments");
    assert.deepEqual(disagreements, []);
  });

  test("the parser agrees with the reference on every action, soundness and completeness alike", () => {
    const entries = [...results.values()].flatMap((result) => result.entries);
    assert.deepEqual(failures(entries, KNOWN_INCOMPLETENESS), { soundness: [], unlisted: [], stale: [] });
  });

  test("the tile picker agrees with the rules and the parser on every action, but for the listed disagreements", () => {
    // `grammar.comparePicker`: at every viable prefix asked, the picker offers
    // exactly the words and values the rules allow next, and reads the call
    // complete exactly where the rules read it legal; the parser agrees too.
    const entries = actions.flatMap(
      (action) => grammar.comparePickerOnCatalogAction(harness, services, action, catalogs, kPickerPlan).entries
    );
    const allowed = KNOWN_PICKER_DISAGREEMENTS.flatMap((group) => group.entries);
    assert.deepEqual(grammar.diffAllowlist(entries, allowed), { unlisted: [], stale: [] });
  });

  test("every action of the profile is in the exact class", () => {
    const outside = actions
      .map((action) => `${action.tile.tileId} | ${grammar.specFeatures(action.spec).join(", ")}`)
      .filter((line) => !line.endsWith(" | "));
    assert.deepEqual(outside, []);
  });

  test("a planted mismatch fails the comparison, and so does a listed entry it does not find", () => {
    // The parser parses the real tile while the reference reads a planted spec:
    // one with a required word no sequence holds rejects every call the parser
    // accepts, and one that takes the real spec twice accepts calls the parser
    // refuses.
    const action = actions.find((a) => a.spec.type === "bag" && a.spec.items.length > 0);
    assert.ok(action);
    const plan = { ...kPlan, budget: 200, samples: 0 };
    const narrower = grammar.compareCatalogAction(
      harness,
      { ...action, spec: bag(action.spec, grammar.m("planted")) },
      plan,
      services.app.localizer
    );
    const wider = grammar.compareCatalogAction(
      harness,
      { ...action, spec: seq(action.spec, optional(action.spec)) },
      plan,
      services.app.localizer
    );
    assert.notDeepEqual(failures(narrower.entries, KNOWN_INCOMPLETENESS).soundness, []);
    assert.notDeepEqual(failures(wider.entries, KNOWN_INCOMPLETENESS).unlisted, []);
    const real = [...results.values()].flatMap((result) => result.entries);
    assert.deepEqual(failures(real, [...KNOWN_INCOMPLETENESS, wider.entries[0]]).stale, [wider.entries[0]]);
  });
});

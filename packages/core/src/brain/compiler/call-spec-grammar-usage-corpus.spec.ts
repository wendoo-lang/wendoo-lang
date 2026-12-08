/**
 * Call-spec grammar conformance on the usage corpus -- checks the parser
 * against the reference matcher of `@wendoo/core/brain/compiler/__test__` on
 * the call spec of every action the usage corpus (`__test__usageCorpus`, the
 * same entry) registers beside core's module. The corpus actions are those of
 * the environment's catalog less the ones a core-only environment registers,
 * which `call-spec-grammar-production.spec.ts` covers; an action added to the
 * corpus is covered without editing this file.
 *
 * Each action is parsed as its real tile, standing alone on the side its kind
 * places it on, with its real modifier and parameter tiles. Its sequences are
 * every sequence over its own alphabet (its words, a value of each type its
 * anonymous arguments take, and one of a type they do not) within one budget,
 * every sequence over its words and a value of EVERY corpus value type within
 * a second budget, so a value of a type no argument takes and one of a type
 * only a later argument takes occur in every position those lengths reach, and
 * a seeded sample of longer sequences over that wide alphabet
 * (`grammar.compareCatalogActionOverTypes`). A value of a type that is not a
 * literal type of the kit is a variable of that type.
 *
 * Soundness holds with no exception: the parser accepts only what the rules
 * allow, binds every accepted call as the preferred reading binds, and stops
 * and reports as the rules do. Completeness is exact: every action is either
 * in the exact class, where the parser accepts exactly what the rules allow,
 * or named in `OUTSIDE_EXACT_CLASS` with the features of
 * `grammar.specFeatures` its spec has; every completeness mismatch is in the
 * fixture `__fixtures__/call-spec-grammar-usage-corpus-incompleteness.txt`
 * under the cause `kCause` states, and every one of them holds the bare value
 * that cause names. The fixture holds per action its tile id, its features,
 * the count of its entries by kind and a hash of its sorted entries
 * (`grammar.compareGroupFixture`). Run the spec with
 * `WENDOO_REGENERATE_GOLDENS=1` to rewrite the fixture from the run; the run
 * then writes every entry, grouped by action, to
 * `__fixtures__/call-spec-grammar-usage-corpus-incompleteness.listing.tmp`, a
 * path git ignores.
 */

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment } from "@wendoo/core";
import type { BrainServices, IBrainTileDef } from "@wendoo/core/brain";
import {
  type __test__CatalogAction,
  type __test__GrammarHarness,
  __test__usageCorpus as corpus,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";
import { type BrainActionCallSpec, bag } from "@wendoo/core/runtime";

/**
 * The most sequences an action enumerates over its own alphabet, and over its
 * words and a value of every corpus type; the longest sequence; and the seeded
 * sample of longer ones over the wide alphabet.
 */
const kPlan = {
  budget: 5000,
  wideBudget: 5000,
  maxLength: 8,
  seed: 20261207,
  samples: 200,
  sampleMin: 9,
  sampleMax: 14,
};

/** The least lengths every action reaches: over its own alphabet, and over the wide one. */
const kMinExhaustiveLength = 3;
const kMinWideLength = 2;

/** The corpus actions, and the sequences their comparison takes under `kPlan`. */
const EXPECTED_ACTIONS = 44;
const EXPECTED_COMPARED = 176276;

/**
 * The actions outside the exact class, as `<tile id> | <features>`: each has
 * a feature of "Where Ordered Matching Stops Short", so the parser may accept
 * less than the rules allow. An action listed here need not show a mismatch
 * under `kPlan`.
 */
const OUTSIDE_EXACT_CLASS: readonly string[] = [
  "tile.actuator->corpus.burst | shared-tile",
  "tile.actuator->corpus.finish | shared-tile",
  "tile.actuator->corpus.glide | shared-tile",
  "tile.actuator->corpus.place | shared-tile",
  "tile.actuator->corpus.score | shared-tile",
  "tile.actuator->corpus.travel | shared-tile",
];

/**
 * The one cause of every completeness mismatch of the corpus. The actions it
 * reaches wrap their anonymous arguments in a one-option choice around a bag,
 * each inside an `optional`, so every one of those arguments lies in the
 * choice and its type rule holds there ("Typed Bare Values").
 */
const kCause =
  "A bare value of a type no anonymous argument of the call takes, and no registered conversion brings to one, " +
  "lies in the last tier of the choice that holds every anonymous argument: it fills the first of them still free, " +
  "and the parser does not go back to leave that argument to a later value of the argument's own type, whose tier " +
  "is that argument alone. The rules give the first value another argument, where type checking reports the " +
  "mismatch, and the later value its own. A user sees the call stop at the later value -- turned away as a second " +
  "expression, or the call reported incomplete -- where the same tiles in the other order parse, as `score 1 <Plan>` " +
  "does and `score <Plan> 1` does not.";

/** The fixture of the completeness mismatches, its full listing, and the variable that rewrites both. */
const kFixturePath = resolve(__dirname, "__fixtures__", "call-spec-grammar-usage-corpus-incompleteness.txt");
const kListingPath = resolve(__dirname, "__fixtures__", "call-spec-grammar-usage-corpus-incompleteness.listing.tmp");
const kRegenerateVariable = "WENDOO_REGENERATE_GOLDENS";
const kFixtureOptions = {
  kindOf: grammar.entryKind,
  cap: 40,
  regenerate: `${kRegenerateVariable}=1 npx tsx --tsconfig tsconfig.node.json --test src/brain/compiler/call-spec-grammar-usage-corpus.spec.ts`,
};

/** The header of the fixture and of its listing. */
const kFixtureHeader = [
  "Completeness mismatches of the usage corpus actions, one line per action as",
  "`features: <features> | <tile id> | <count by kind> | <hash of the sorted",
  "entries>`; an entry reads `<tile id> | <kind> | <sequence>`. Every entry has",
  "the one cause `call-spec-grammar-usage-corpus.spec.ts` states. The spec",
  `compares this file exactly; run it with ${kRegenerateVariable}=1 to rewrite it`,
  "and the full listing beside it.",
];

/** The fixture groups of `actions`: one per action, under its features, holding its completeness entries. */
const fixtureGroups = (actions: readonly __test__CatalogAction[], entries: readonly string[]) =>
  actions.map((action) => ({
    key: action.tile.tileId,
    header: `features: ${grammar.specFeatures(action.spec).join(", ")}`,
    entries: entries.filter((entry) => entry.startsWith(`${action.tile.tileId} | `)),
  }));

/** The soundness entries of `entries`: every one fails the comparison. */
const soundnessOf = (entries: readonly string[]): string[] => entries.filter(grammar.isSoundnessEntry);

/** The types the anonymous arguments of `spec` name, from their tile ids (`anon.Spot` names `Spot`). */
function anonymousTypes(spec: BrainActionCallSpec): string[] {
  if (spec.type !== "arg") return grammar.children(spec).flatMap(anonymousTypes);
  const id = spec.tileId.slice(spec.tileId.indexOf("->") + 2);
  return spec.anonymous && id.startsWith("anon.") ? [id.slice("anon.".length)] : [];
}

type Result = ReturnType<typeof grammar.compareCatalogActionOverTypes>;

describe("call-spec grammar conformance on the usage corpus", () => {
  let services: BrainServices;
  let harness: __test__GrammarHarness;
  let actions: __test__CatalogAction[];
  const results = new Map<string, Result>();

  before(() => {
    const coreIds = new Set(
      grammar
        .catalogActions(createWendooEnvironment({ modules: [coreModule()] }).brainServices.edit.tiles)
        .map((action) => action.tile.tileId)
    );
    const environment = createWendooEnvironment({ modules: [coreModule(), corpus.module()] });
    services = environment.brainServices;
    const catalog = services.edit.tiles;
    harness = grammar.createHarness(services, {
      tileOf: (symbol): IBrainTileDef | undefined => (symbol.kind === "value" ? undefined : catalog.get(symbol.tileId)),
    });
    actions = grammar.catalogActions(catalog).filter((action) => !coreIds.has(action.tile.tileId));
    for (const action of actions) {
      results.set(
        action.tile.tileId,
        grammar.compareCatalogActionOverTypes(harness, action, kPlan, corpus.valueTypes, services.app.localizer)
      );
    }
  });

  test("the corpus adds actions of both kinds, all of them under its prefix", () => {
    assert.equal(actions.length, EXPECTED_ACTIONS);
    assert.ok(actions.some((action) => action.tile.kind === "sensor"));
    assert.ok(actions.some((action) => action.tile.kind === "actuator"));
    for (const action of actions) assert.ok(action.tile.tileId.includes(`->${corpus.prefix}`), action.tile.tileId);
  });

  test("the parser knows every anonymous argument by the type of its parameter tile", () => {
    // The converted tier of "Typed Bare Values" resolves an argument's type
    // from the name its tile id spells; type checking reads the parameter
    // tile. The corpus's untyped value has a tile id that names no type and a
    // parameter tile of the `any` type, which the parser reads as accepting
    // every type.
    const { checked, disagreements } = grammar.anonymousArgTypeDisagreements([services.edit.tiles], services);
    assert.ok(checked > 0, "the corpus's actions hold anonymous arguments");
    assert.deepEqual(disagreements, []);
  });

  test("every action's wide alphabet holds a value of every corpus type, one no argument takes among them", () => {
    for (const action of actions) {
      const result = results.get(action.tile.tileId);
      assert.ok(result);
      const valueTypes = result.wideAlphabet.filter((s) => s.kind === "value").map((s) => s.valueType);
      assert.deepEqual(valueTypes, [...corpus.valueTypes], action.tile.tileId);
      const taken = anonymousTypes(action.spec);
      assert.ok(
        valueTypes.some((type) => type !== undefined && !taken.includes(type)),
        action.tile.tileId
      );
    }
  });

  test("every discovered action is compared within the budget", (t) => {
    assert.deepEqual(
      [...results.keys()],
      actions.map((action) => action.tile.tileId)
    );
    let compared = 0;
    for (const [tileId, result] of results) {
      t.diagnostic(
        `${tileId}: ${result.compared} sequences (exhaustive to length ${result.exhaustiveLength}, every type to length ${result.wideLength}), ${result.legal} legal, ${result.entries.length} entries`
      );
      compared += result.compared;
      assert.ok(result.compared <= kPlan.budget + kPlan.wideBudget + kPlan.samples, tileId);
      assert.ok(result.exhaustiveLength >= kMinExhaustiveLength, tileId);
      assert.ok(result.wideLength >= kMinWideLength, tileId);
    }
    assert.equal(compared, EXPECTED_COMPARED);
  });

  test("the parser is sound on every action, and its completeness mismatches are the fixture's, exactly", () => {
    const entries = [...results.values()].flatMap((result) => result.entries);
    assert.deepEqual(soundnessOf(entries), [], "the parser accepts, binds, consumes and reports only as the rules do");
    const groups = fixtureGroups(
      actions,
      entries.filter((entry) => !grammar.isSoundnessEntry(entry))
    );
    if (process.env[kRegenerateVariable] === "1") {
      writeFileSync(kFixturePath, grammar.renderGroupFixture(kFixtureHeader, groups));
      writeFileSync(kListingPath, grammar.renderGroupListing(kFixtureHeader, groups));
    }
    const failures = grammar.compareGroupFixture(groups, readFileSync(kFixturePath, "utf8"), kFixtureOptions);
    assert.deepEqual(failures, [], failures.join("\n\n"));
    assert.equal(grammar.renderGroupFixture(kFixtureHeader, groups), readFileSync(kFixturePath, "utf8"));
  });

  test("every completeness mismatch holds a bare value of a type no anonymous argument of its call takes", () => {
    // The cause `kCause` states: a mismatch lacking such a value would be a
    // different cause, and fails here. A value right after a parameter word is
    // that word's own value, not a bare value.
    const byTile = new Map(actions.map((action) => [action.tile.tileId, action]));
    for (const result of results.values()) {
      for (const entry of result.entries) {
        const [tileId, , sequence] = entry.split(" | ");
        const action = byTile.get(tileId);
        assert.ok(action, entry);
        const taken = new Set(anonymousTypes(action.spec));
        const symbols = grammar.symbols(result.wideAlphabet, sequence);
        const foreign = symbols.some(
          (symbol, k) =>
            symbol.kind === "value" &&
            symbols[k - 1]?.kind !== "param" &&
            symbol.valueType !== undefined &&
            !taken.has(symbol.valueType)
        );
        assert.ok(foreign, entry);
      }
    }
  });

  test("an action is in the exact class unless it is listed with its features, and only a listed one has a mismatch", () => {
    const outside = actions
      .map((action) => `${action.tile.tileId} | ${grammar.specFeatures(action.spec).join(", ")}`)
      .filter((line) => !line.endsWith(" | "));
    assert.deepEqual(outside, OUTSIDE_EXACT_CLASS);
    const listed = new Set(OUTSIDE_EXACT_CLASS.map((line) => line.split(" | ")[0]));
    for (const [tileId, result] of results) {
      if (!listed.has(tileId)) assert.deepEqual(result.entries, [], tileId);
    }
  });

  test("a planted mismatch fails the comparison, and so does a planted change to one entry of an action", () => {
    // The parser parses the real tile while the reference reads a planted
    // spec: one with a required word no sequence holds rejects every call the
    // parser accepts.
    const action = actions.find((a) => a.spec.type === "bag" && a.spec.items.length > 0);
    assert.ok(action);
    const plan = { ...kPlan, budget: 200, wideBudget: 200, samples: 0 };
    const narrower = grammar.compareCatalogActionOverTypes(
      harness,
      { ...action, spec: bag(action.spec, grammar.m("planted")) },
      plan,
      corpus.valueTypes,
      services.app.localizer
    );
    assert.notDeepEqual(soundnessOf(narrower.entries), []);
    const real = [...results.values()].flatMap((result) => result.entries);
    const groups = fixtureGroups(actions, real).filter((group) => group.entries.length > 0);
    const changed = groups.map((group, k) =>
      k === 0 ? { ...group, entries: [...group.entries.slice(1), `${group.entries[0]} 1`] } : group
    );
    const text = readFileSync(kFixturePath, "utf8");
    const failures = grammar.compareGroupFixture(changed, text, kFixtureOptions);
    assert.equal(failures.length, 1);
    assert.ok(failures[0].startsWith(`group ${groups[0].header} | ${groups[0].key}:`), failures[0]);
    assert.equal(grammar.compareGroupFixture(groups.slice(1), text, kFixtureOptions).length, 1);
  });
});

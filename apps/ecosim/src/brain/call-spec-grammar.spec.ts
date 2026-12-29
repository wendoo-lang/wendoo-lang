/**
 * Call-spec grammar conformance on the production call specs of the ecosim
 * module -- checks the parser against the reference matcher of
 * `@wendoo/core/brain/compiler/__test__` on the call spec of every action tile
 * (sensor and actuator) that `createEcosimModule` adds to an environment built
 * as the app builds it, with the core module beside it. The actions are
 * discovered from the catalog: the app environment's actions less those a
 * core-only environment registers, which core's own suite covers. An action
 * added to the module is covered without editing this file.
 *
 * Each action is parsed as its real tile, standing alone on the side its kind
 * places it on, with its real modifier and parameter tiles. Its sequences are
 * drawn from its own spec: its words, a bare value of each type its anonymous
 * arguments take (an actor reference among them, as a variable of that type),
 * and a value of a type they do not take. Every sequence up to the longest
 * length within the budget is compared, and a seeded sample of longer ones.
 * A word that is not a tile of the catalog, or a bare value of a type the
 * environment does not register, throws while the actions are gathered and so
 * fails every test.
 *
 * Soundness holds with no exception. Completeness is listed exactly in
 * `KNOWN_INCOMPLETENESS`, which is empty: no action of the module accepts less
 * than the rules allow on any compared sequence. Every action is in the exact
 * class, where the rules alone promise agreement: `OUTSIDE_EXACT_CLASS`, the
 * actions carrying a feature of `grammar.specFeatures`, is empty.
 *
 * The tile picker agrees with the rules and the parser on every action, except
 * where it follows a typing rule the comparison does not model. After a value
 * that ends the prefix and fills an argument it fits by no conversion, the
 * value waits for a reader, and the picker offers only accessors and infix
 * operators that read it to a type the argument takes, or nothing
 * (`grammar.waitingValueExcusing`). After such a value that a later tile of
 * the call follows, it offers nothing, since no tile placed at the end mends
 * that value (`grammar.closedValuesExcusing`). Those entries are listed
 * exactly in `WAITING_VALUE_ENTRIES` and `CLOSED_VALUE_ENTRIES`; at each of
 * their prefixes type checking reports the mismatch, and the picker offers no
 * tile but a reader, or no tile at all.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment } from "@wendoo/core";
import type { BrainServices, IBrainTileDef, ITileCatalog } from "@wendoo/core/brain";
import {
  type __test__CatalogAction,
  type __test__GrammarHarness,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";
import type { BrainTileOperatorDef } from "@wendoo/core/brain/tiles";
import { type BrainActionCallSpec, bag, optional, seq } from "@wendoo/core/runtime";
import { createEcosimModule } from "./index";

/** The most sequences an action enumerates, the longest one, and its seeded sample of longer ones. */
const kPlan = { budget: 50000, maxLength: 8, seed: 20261207, samples: 300, sampleMin: 9, sampleMax: 14 };

/** How the tile picker comparison draws its prefixes (see `grammar.allowedNext`). */
const kPickerPlan = { budget: 40000, maxPrefix: 3, seed: 20261207, samples: 4, sampleMin: 5, sampleMax: 8 };

/** The least exhaustive length every action reaches within the budget. */
const kMinExhaustiveLength = 4;

/** Every completeness mismatch, as `<tile id> | <kind> | <sequence>`; none is known. */
const KNOWN_INCOMPLETENESS: readonly string[] = [];

/** The actions outside the exact class, with their features. */
const OUTSIDE_EXACT_CLASS: readonly string[] = [];

/**
 * Every entry of the tile picker comparison that `grammar.closedValuesExcusing`
 * explains, as `grammar.comparePicker` writes it. `shoot` takes an optional
 * bare actor reference and an optional `rate`: a number fills the actor
 * reference, which no conversion reaches from a number, and `rate` ends that
 * value, so type checking reports a mismatch no later tile mends and the
 * picker offers nothing, where the comparison reads `rate`'s value open and
 * the call complete. In `play sound` a number fills the optional bare sound in
 * the same way, and `until done` or `immediately` ends it; the picker then
 * withholds the other of the two, which the comparison reads open.
 */
const CLOSED_VALUE_ENTRIES: readonly string[] = [
  "tile.actuator->actuator.shoot | picker-alone | withholds | [1 parameter.rate] | 1",
  "tile.actuator->actuator.shoot | picker-alone | withholds | [1 parameter.rate] | <ActorRef>",
  "tile.actuator->actuator.shoot | picker-alone | incomplete | [1 parameter.rate 1]",
  "tile.actuator->actuator.shoot | picker-alone | incomplete | [1 parameter.rate <ActorRef>]",
  "tile.actuator->actuator.play_sound | picker-alone | incomplete | [1 modifier.until_done]",
  "tile.actuator->actuator.play_sound | picker-alone | incomplete | [1 modifier.immediately]",
  "tile.actuator->actuator.play_sound | picker-alone | withholds | [1 modifier.until_done] | modifier.immediately",
  "tile.actuator->actuator.play_sound | picker-alone | withholds | [1 modifier.immediately] | modifier.until_done",
  "tile.actuator->actuator.play_sound | picker-alone | incomplete | [1 modifier.until_done modifier.immediately]",
  "tile.actuator->actuator.play_sound | picker-alone | incomplete | [1 modifier.immediately modifier.until_done]",
  "tile.actuator->actuator.play_sound | picker-alone | incomplete | [modifier.until_done 1 modifier.immediately]",
  "tile.actuator->actuator.play_sound | picker-alone | incomplete | [modifier.immediately 1 modifier.until_done]",
];

/**
 * Every entry of the tile picker comparison that `grammar.waitingValueExcusing`
 * explains, as `grammar.comparePicker` writes it. `eat` takes an optional bare
 * actor reference, and `shoot` one beside an optional `rate`: a number that
 * ends the prefix fills the actor reference, which no conversion reaches from
 * a number and no operator reads a number to, so the picker offers nothing
 * after it, where the comparison reads the call complete and, where the prefix
 * has not filled it, `rate` open. `play sound` and `hear` take an optional bare
 * sound beside optional modifiers, and a number fills that sound in the same way.
 */
const WAITING_VALUE_ENTRIES: readonly string[] = [
  "tile.actuator->actuator.eat | picker-alone | incomplete | [1]",
  "tile.actuator->actuator.shoot | picker-alone | incomplete | [1]",
  "tile.actuator->actuator.shoot | picker-alone | withholds | [1] | parameter.rate",
  "tile.actuator->actuator.shoot | picker-alone | incomplete | [parameter.rate 1 1]",
  "tile.actuator->actuator.shoot | picker-alone | incomplete | [parameter.rate <ActorRef> 1]",
  "tile.actuator->actuator.play_sound | picker-alone | incomplete | [1]",
  "tile.actuator->actuator.play_sound | picker-alone | withholds | [1] | modifier.until_done",
  "tile.actuator->actuator.play_sound | picker-alone | incomplete | [modifier.until_done 1]",
  "tile.actuator->actuator.play_sound | picker-alone | withholds | [1] | modifier.immediately",
  "tile.actuator->actuator.play_sound | picker-alone | withholds | [modifier.until_done 1] | modifier.immediately",
  "tile.actuator->actuator.play_sound | picker-alone | withholds | [modifier.immediately 1] | modifier.until_done",
  "tile.actuator->actuator.play_sound | picker-alone | incomplete | [modifier.immediately 1]",
  "tile.actuator->actuator.play_sound | picker-alone | incomplete | [modifier.until_done modifier.immediately 1]",
  "tile.actuator->actuator.play_sound | picker-alone | incomplete | [modifier.immediately modifier.until_done 1]",
  "tile.sensor->sensor.hear | picker-alone | incomplete | [1]",
  "tile.sensor->sensor.hear | picker-alone | withholds | [1] | modifier.actor_kind.carnivore",
  "tile.sensor->sensor.hear | picker-alone | withholds | [1] | modifier.actor_kind.herbivore",
  "tile.sensor->sensor.hear | picker-alone | withholds | [1] | modifier.actor_kind.plant",
  "tile.sensor->sensor.hear | picker-alone | withholds | [1] | modifier.distance.nearby",
  "tile.sensor->sensor.hear | picker-alone | withholds | [1] | modifier.distance.faraway",
];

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

describe("call-spec grammar conformance on the production call specs of the ecosim module", () => {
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
    services = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] }).brainServices;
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

  test("the module adds actions of both kinds", () => {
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
    assert.ok(checked > 0, "the module's actions hold anonymous arguments");
    assert.deepEqual(disagreements, []);
  });

  test("the parser agrees with the reference on every action, soundness and completeness alike", () => {
    const entries = [...results.values()].flatMap((result) => result.entries);
    assert.deepEqual(failures(entries, KNOWN_INCOMPLETENESS), { soundness: [], unlisted: [], stale: [] });
  });

  test("the tile picker agrees with the rules and the parser on every action, except after a value its argument does not take; the open end hides no clean completion", () => {
    // `grammar.comparePicker`: at every viable prefix asked, the picker offers
    // exactly the words and values the rules allow next, and reads the call
    // complete exactly where the rules read it legal; the parser agrees too.
    // An entry `grammar.waitingValueExcusing` explains is no disagreement: at
    // its prefix the picker offers no tile but an accessor or an infix
    // operator, inside an unclosed group or not, and type checking reports
    // the last value as a mismatch. An entry `grammar.closedValuesExcusing`
    // explains is none either: at its prefix the picker offers no tile at
    // all, inside an unclosed group or not, and type checking reports the
    // closed value as a mismatch. Where the open end refuses a tile, the
    // parser's wider reach finds no clean completion past it (`beyondOpenEnd`).
    const disagreements: string[] = [];
    const waiting: string[] = [];
    const excused: string[] = [];
    const beyondOpenEnd: string[] = [];
    const isReader = (tile: IBrainTileDef): boolean =>
      tile.kind === "accessor" ||
      (tile.kind === "operator" && (tile as BrainTileOperatorDef).op.parse.fixity === "infix");
    for (const action of actions) {
      const subject = grammar.catalogPickerSubject(harness, services, action, catalogs);
      const compared = grammar.comparePicker(harness, services, subject, kPickerPlan, true);
      beyondOpenEnd.push(...compared.beyondOpenEnd);
      for (const entry of compared.entries) {
        const read = grammar.pickerEntry(subject, entry);
        if (grammar.waitingValueExcusing(harness, services, subject, read) !== undefined) {
          waiting.push(entry);
          const { alone, grouped } = grammar.pickerOffers(harness, services, subject, read.prefix);
          const others = [...alone, ...grouped].filter((tile) => !isReader(tile)).map((tile) => tile.tileId);
          assert.deepEqual(others, [], entry);
          assert.ok(grammar.waitingValueMismatch(harness, services, subject, read.prefix), entry);
          continue;
        }
        const closed = grammar.closedValuesExcusing(harness, services, subject, read);
        if (closed.length === 0) {
          disagreements.push(entry);
          continue;
        }
        excused.push(entry);
        assert.deepEqual(
          grammar.pickerOfferCounts(harness, services, subject, read.prefix),
          { alone: 0, grouped: 0 },
          entry
        );
        assert.ok(grammar.closedValueMismatch(harness, services, subject, read.prefix, closed), entry);
      }
    }
    assert.deepEqual(disagreements, []);
    assert.deepEqual(grammar.diffAllowlist(waiting, WAITING_VALUE_ENTRIES), { unlisted: [], stale: [] });
    assert.deepEqual(grammar.diffAllowlist(excused, CLOSED_VALUE_ENTRIES), { unlisted: [], stale: [] });
    assert.deepEqual(beyondOpenEnd, []);
  });

  test("the actions outside the exact class are exactly the listed ones", () => {
    const outside = actions
      .map((action) => `${action.tile.tileId} | ${grammar.specFeatures(action.spec).join(", ")}`)
      .filter((line) => !line.endsWith(" | "));
    assert.deepEqual(outside, OUTSIDE_EXACT_CLASS);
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

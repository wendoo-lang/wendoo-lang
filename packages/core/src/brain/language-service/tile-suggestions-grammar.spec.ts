/**
 * The tile picker held to the call-spec grammar -- checks `suggestTiles`
 * against the reference matcher of `@wendoo/core/brain/compiler/__test__`
 * (the rules of `docs/devs/call-spec-matching.md`) and against the parser, on
 * the argument tiles of one call.
 *
 * The question, per call spec and per prefix P of argument tiles after the
 * call's tile: which symbols of the call's own alphabet (its modifier and
 * parameter words, a bare value of each type it takes) the picker offers
 * next, against those the rules allow next, and whether the picker reads the
 * call complete where the rules read P legal.
 *
 * - Allowed next: the rules allow t after P when P followed by t is a viable
 *   prefix, one some legal sequence extends (`grammar.allowedNext`). Only
 *   viable prefixes are asked. A legal sequence that extends a viable prefix
 *   is at most `grammar.completionBound(spec)` tiles longer, so viability is
 *   decided over every extension of up to that many tiles: the exhaustive
 *   prefixes are as long as the per-spec budget allows with that horizon on
 *   top, and a "not allowed" never rests on a longer completion.
 * - An offer: the picker offers t when `suggestTiles` at the end of the side
 *   `[call, ...P]` returns t's tile, in its exact or its conversion list; a
 *   bare value of a type is the harness's value tile of that type, a literal
 *   for number, string and boolean. The words come from the call's own
 *   catalog. A production sensor stands on a WHEN side, every other call on a
 *   DO side as an actuator.
 * - A bare value counts as allowed, and as taken by the parser, only where the
 *   accepting sequence fills it into an argument that takes its type, itself
 *   or by a registered conversion, as the picker's type filter asks.
 * - Completeness: the picker reads the call complete when it offers the close
 *   paren after `[(, sensor, ...P]` on a WHEN side, the sensor an inline sensor
 *   of the same spec; inside an unclosed group the close paren is offered
 *   exactly when every call in the group is complete (invariant 15 of
 *   `tile-suggestions.instructions.md`).
 * - The parser takes t after P when some legal sequence that extends P and t
 *   within the same horizon parses clean, or, where none does and the rules
 *   allow t, when the parser's own reach finds a clean sequence a few tiles
 *   past the horizon (`grammar.comparePicker`); it reads P complete when P
 *   parses clean.
 *
 * Where the three answers differ the question is an entry `<spec> | <class> |
 * <what the picker does> | [<P>] | <t>`: `picker-alone` (the parser agrees
 * with the rules), `inherited` (the picker agrees with the parser and both
 * differ from the rules: the parser's ordered matching stops short, and the
 * spec has a feature `grammar.specFeatures` reports), or `against-parser` (the
 * picker agrees with the rules where the parser stops short, so the placed
 * tile is refused). In the exact class, where the parser accepts exactly what
 * the rules allow, only `picker-alone` entries can arise. The picker reads a
 * call's arguments off the open-end parse, so an entry that is not inherited
 * lies on a limit of the open end ("Open-End Parsing" of
 * `docs/devs/call-spec-matching.md`); `LIMIT_CASES` holds specs that reach
 * the limits the generated trees do not.
 *
 * Every such entry is listed exactly under the cause naming its limit: the
 * smallest `kListedPerCause` of each cause in that cause's `listed` (`CAUSES`,
 * `__fixtures__/tile-suggestions-grammar-causes.ts`), the rest in the
 * fixture `__fixtures__/tile-suggestions-grammar-defects.txt`, which holds per
 * cause and spec the count of the entries by kind and a hash of the sorted
 * entries. Every inherited entry is in
 * `__fixtures__/tile-suggestions-grammar-inherited.txt`, which holds per spec
 * its features, the count of its entries by kind and a hash of its sorted
 * entries (`grammar.compareGroupFixture`). Run the spec with
 * `WENDOO_REGENERATE_GOLDENS=1` to rewrite both fixtures from the run; the run
 * then writes every entry of each beside it, to the same name ending in
 * `.listing.tmp`, a path git ignores.
 */

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  type __test__FixtureGroup,
  type __test__GrammarHarness,
  type __test__GrammarSymbol,
  type __test__PickerPlan,
  type __test__PickerSubject,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";
import type { BrainActionCallSpec } from "@wendoo/core/runtime";
import { bag, choice, conditional, optional, repeated, seq } from "@wendoo/core/runtime";

import { NAMED_CALL_SPECS } from "../compiler/__fixtures__/call-spec-grammar-cases";
import { CAUSES, causeOf, questionOf } from "./__fixtures__/tile-suggestions-grammar-causes";
import { HAND_WORKED_CASES } from "./__fixtures__/tile-suggestions-grammar-hand-worked";

type GrammarSymbol = __test__GrammarSymbol;
type Spec = BrainActionCallSpec;

const kDefectsPath = resolve(__dirname, "__fixtures__", "tile-suggestions-grammar-defects.txt");
const kInheritedPath = resolve(__dirname, "__fixtures__", "tile-suggestions-grammar-inherited.txt");
const kRegenerateVariable = "WENDOO_REGENERATE_GOLDENS";
const kFixtureOptions = {
  kindOf: (entry: string): string => entry.split(" | ").slice(1, 3).join(" "),
  cap: 40,
  regenerate: `${kRegenerateVariable}=1 npx tsx --tsconfig tsconfig.node.json --test src/brain/language-service/tile-suggestions-grammar.spec.ts`,
};
/** The full listing beside a fixture at `path`. */
const listingPath = (path: string): string => path.replace(/\.txt$/, ".listing.tmp");

/** The exhaustive tree sizes and their plan. */
const kTreeMinSize = 1;
const kTreeMaxSize = 3;
const kTreePlan: __test__PickerPlan = { budget: 6000, maxPrefix: 3, seed: 0, samples: 0, sampleMin: 0, sampleMax: 0 };
/** The sampled trees: seed, count, sizes, the chance a word is shared, and their plan (the seed moves per tree). */
const kSampleSeed = 20261207;
const kSampledTrees = 120;
const kSampledMinSize = 4;
const kSampledMaxSize = 6;
const kSampledShare = 0.35;
const kSampledPlan: __test__PickerPlan = {
  budget: 6000,
  maxPrefix: 3,
  seed: kSampleSeed,
  samples: 4,
  sampleMin: 4,
  sampleMax: 7,
};
/** The plan of the named specs, the hand-worked cases and the production actions (the seed moves per call). */
const kCallPlan: __test__PickerPlan = {
  budget: 40000,
  maxPrefix: 3,
  seed: kSampleSeed,
  samples: 4,
  sampleMin: 5,
  sampleMax: 8,
};
/** How many entries of each cause `CAUSES` lists; the rest are in the defects fixture. */
const kListedPerCause = 10;

const { m, p, anon, named } = grammar;

/** A repeat with a `min` of 2 inside a bag item that goes on past it. */
const shortRepeatItem = (): Spec => seq(repeated(m("A"), { min: 2 }), m("B"));

/**
 * The specs that reach a limit of the open end the generated trees do not
 * reach: a repeat below its `min` in a bag item whose match went on past it,
 * alone in its bag and beside another item, in a repetition, and in an option
 * beside a complete one ("Open-End Parsing").
 */
const LIMIT_CASES: readonly { name: string; spec: Spec }[] = [
  { name: "short repeat in a bag item, alone", spec: bag(shortRepeatItem()) },
  { name: "short repeat in a bag item, beside another item", spec: bag(shortRepeatItem(), m("C")) },
  { name: "short repeat in a bag item, in a repetition", spec: repeated(bag(shortRepeatItem())) },
  { name: "short repeat in a bag item, in an option", spec: choice(bag(shortRepeatItem()), seq(m("A"), m("B"))) },
];

// ---- The run ----

/** One compared call: its label, origin group, features, and entries with their causes. */
type ComparedCall = {
  label: string;
  group: string;
  features: string[];
  defects: { entry: string; cause: string }[];
  inherited: string[];
  prefixes: number;
};

/** What one full run gives. */
type PickerRun = {
  calls: ComparedCall[];
  prefixes: number;
  parses: number;
  verdicts: number;
  prefixLengths: Record<string, number>;
  /** The questions where the open end's bound on the parser's reach hides a clean completion. */
  beyondOpenEnd: string[];
};

/** The order entries are listed in: shortest first, then by text. */
const bySize = (a: string, b: string): number => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);

/** The defect entries by cause: the smallest `kListedPerCause` of each, and the rest. */
function splitDefects(found: readonly { entry: string; cause: string }[]): {
  listed: Map<string, string[]>;
  fixture: Map<string, string[]>;
} {
  const listed = new Map<string, string[]>();
  const fixture = new Map<string, string[]>();
  for (const cause of CAUSES) {
    const entries = found
      .filter((d) => d.cause === cause.id)
      .map((d) => d.entry)
      .sort(bySize);
    listed.set(cause.id, entries.slice(0, kListedPerCause));
    if (entries.length > kListedPerCause) fixture.set(cause.id, entries.slice(kListedPerCause));
  }
  return { listed, fixture };
}

/** The header of the defects fixture and of its listing. */
const kDefectsHeader = [
  "Picker entries on the limits of the open end past the smallest of each",
  "cause, which `__fixtures__/tile-suggestions-grammar-causes.ts` lists with",
  "the cause's sentence, one line per cause and spec as `cause: <cause> | <spec> | <count",
  "by kind> | <hash of the sorted entries>`, a kind being the class and what the",
  "picker does; an entry reads `<spec> | <class> | <what the picker does> |",
  "[<prefix>] | <tile>`. `tile-suggestions-grammar.spec.ts` compares this file",
  `exactly; run it with ${kRegenerateVariable}=1 to rewrite it and the full`,
  "listing beside it.",
];

/** The header of the inherited fixture and of its listing. */
const kInheritedHeader = [
  "Disagreements of the tile picker with the call-spec rules that the parser",
  "shares, one line per spec as `features: <features> | <spec> | <count by",
  "kind> | <hash of the sorted entries>`, a kind being the class and what the",
  "picker does; an entry reads `<spec> | inherited | <what the picker does> |",
  "[<prefix>] | <tile>`. `tile-suggestions-grammar.spec.ts` compares this file",
  `exactly; run it with ${kRegenerateVariable}=1 to rewrite it and the full`,
  "listing beside it.",
];

/** The defects fixture groups: one per cause and spec, of the entries past each cause's listed ones. */
function defectGroups(fixture: Map<string, string[]>) {
  const groups: { key: string; header: string; entries: string[] }[] = [];
  for (const cause of CAUSES) {
    const bySpec = new Map<string, string[]>();
    for (const entry of fixture.get(cause.id) ?? []) {
      const label = entry.slice(0, entry.indexOf(" | "));
      bySpec.set(label, [...(bySpec.get(label) ?? []), entry]);
    }
    for (const [key, entries] of bySpec) groups.push({ key, header: `cause: ${cause.id}`, entries });
  }
  return groups;
}

/** The inherited fixture groups: one per spec, under its features. */
const inheritedGroups = (calls: readonly ComparedCall[]) =>
  calls.map((call) => ({ key: call.label, header: `features: ${call.features.join(", ")}`, entries: call.inherited }));

/** Writes the compact fixture at `path` and its full listing. */
function regenerate(path: string, header: readonly string[], groups: readonly __test__FixtureGroup[]): void {
  writeFileSync(path, grammar.renderGroupFixture(header, groups, kFixtureOptions.kindOf));
  writeFileSync(listingPath(path), grammar.renderGroupListing(header, groups));
}

describe("the tile picker held to the call-spec grammar", () => {
  let services: BrainServices;
  let harness: __test__GrammarHarness;
  let core: BrainServices;
  let coreHarness: __test__GrammarHarness;
  let run: PickerRun | undefined;

  before(() => {
    services = __test__createBrainServices();
    harness = grammar.createHarness(services, { firstFnId: 31000 });
    core = createWendooEnvironment({ modules: [coreModule()] }).brainServices;
    const catalog = core.edit.tiles;
    coreHarness = grammar.createHarness(core, {
      firstFnId: 31000,
      tileOf: (symbol) => (symbol.kind === "value" ? undefined : catalog.get(symbol.tileId)),
    });
  });

  const pickerRun = (): PickerRun => {
    if (run) return run;
    const result: PickerRun = { calls: [], prefixes: 0, parses: 0, verdicts: 0, prefixLengths: {}, beyondOpenEnd: [] };
    const compare = (
      subject: __test__PickerSubject,
      on: __test__GrammarHarness,
      onServices: BrainServices,
      group: string,
      plan: __test__PickerPlan
    ): void => {
      const compared = grammar.comparePicker(on, onServices, subject, plan, true);
      result.beyondOpenEnd.push(...compared.beyondOpenEnd);
      result.prefixes += compared.prefixes;
      result.parses += compared.parses;
      result.verdicts += compared.verdicts;
      const lengthKey = `${group.split(" ")[0]} ${compared.prefixLength}`;
      result.prefixLengths[lengthKey] = (result.prefixLengths[lengthKey] ?? 0) + 1;
      const call: ComparedCall = {
        label: subject.label,
        group,
        features: grammar.specFeatures(subject.spec),
        defects: [],
        inherited: [],
        prefixes: compared.prefixes,
      };
      for (const entry of compared.entries) {
        if (entry.includes(" | inherited | ")) call.inherited.push(entry);
        else call.defects.push({ entry, cause: causeOf(questionOf(entry, subject, on)) });
      }
      result.calls.push(call);
    };
    const exactness = (spec: Spec): string => (grammar.specFeatures(spec).length === 0 ? "exact" : "outside");
    for (const tree of grammar.enumerateTrees(kTreeMinSize, kTreeMaxSize, grammar.allLeafKinds)) {
      const label = grammar.printSpec(tree.spec);
      const group = `exhaustive ${tree.size} ${exactness(tree.spec)}`;
      compare(grammar.pickerSubject(harness, services, tree.spec, label), harness, services, group, kTreePlan);
    }
    const sampled = grammar.sampleTrees(
      kSampleSeed,
      kSampledTrees,
      kSampledMinSize,
      kSampledMaxSize,
      kSampledShare,
      grammar.allLeafKinds
    );
    for (const [k, tree] of sampled.entries()) {
      const label = grammar.printSpec(tree.spec);
      const group = `sampled ${tree.size} ${exactness(tree.spec)}`;
      const plan = { ...kSampledPlan, seed: kSampleSeed + k };
      compare(grammar.pickerSubject(harness, services, tree.spec, label), harness, services, group, plan);
    }
    const calls = [...NAMED_CALL_SPECS, ...HAND_WORKED_CASES];
    for (const [k, { name, spec }] of calls.entries()) {
      const plan = { ...kCallPlan, seed: kSampleSeed + k };
      compare(
        grammar.pickerSubject(harness, services, spec, name),
        harness,
        services,
        `named ${exactness(spec)}`,
        plan
      );
    }
    for (const [k, { name, spec }] of LIMIT_CASES.entries()) {
      const plan = { ...kCallPlan, seed: kSampleSeed + k };
      compare(grammar.pickerSubject(harness, services, spec, name), harness, services, "limits", plan);
    }
    for (const [k, action] of grammar.catalogActions(core.edit.tiles).entries()) {
      const subject = grammar.catalogPickerSubject(coreHarness, core, action, [core.edit.tiles]);
      const plan = { ...kCallPlan, seed: kSampleSeed + k };
      compare(subject, coreHarness, core, `production ${exactness(action.spec)}`, plan);
    }
    run = result;
    return result;
  };

  /** The entries of the run that are not inherited, each with its cause. */
  const defects = () => pickerRun().calls.flatMap((call) => call.defects);

  test("in the exact class only the picker departs from the rules", () => {
    const inherited = pickerRun()
      .calls.filter((call) => call.features.length === 0)
      .flatMap((call) => call.inherited);
    assert.deepEqual(inherited, [], "the parser accepts exactly what the rules allow on a spec with no feature");
  });

  test("the picker agrees with the rules and the parser on every production action of core", () => {
    const entries = pickerRun()
      .calls.filter((call) => call.group.startsWith("production"))
      .flatMap((call) => [...call.defects.map((d) => d.entry), ...call.inherited]);
    assert.deepEqual(entries, []);
  });

  test("every entry that is not inherited lies on a limit of the open end", () => {
    assert.deepEqual(
      defects()
        .filter((d) => d.cause === "unexplained")
        .map((d) => d.entry),
      [],
      "an entry no limit's test explains: a picker defect"
    );
  });

  test("the entries on the limits are exactly the listed ones, the smallest of each cause in `CAUSES`", () => {
    const { listed, fixture } = splitDefects(defects());
    if (process.env[kRegenerateVariable] === "1") regenerate(kDefectsPath, kDefectsHeader, defectGroups(fixture));
    for (const cause of CAUSES) {
      assert.deepEqual(
        grammar.diffAllowlist(listed.get(cause.id) ?? [], [...cause.listed]),
        { unlisted: [], stale: [] },
        `the listed entries of ${cause.id} are its ${kListedPerCause} smallest`
      );
    }
    const failures = grammar.compareGroupFixture(
      defectGroups(fixture),
      readFileSync(kDefectsPath, "utf8"),
      kFixtureOptions
    );
    assert.deepEqual(failures, [], failures.join("\n\n"));
  });

  test("the inherited disagreements are exactly the fixture's, each spec under its features", () => {
    const calls = pickerRun().calls.filter((call) => call.inherited.length > 0);
    if (process.env[kRegenerateVariable] === "1") regenerate(kInheritedPath, kInheritedHeader, inheritedGroups(calls));
    const failures = grammar.compareGroupFixture(
      inheritedGroups(calls),
      readFileSync(kInheritedPath, "utf8"),
      kFixtureOptions
    );
    assert.deepEqual(failures, [], failures.join("\n\n"));
    for (const call of calls) assert.notDeepEqual(call.features, [], call.label);
  });

  test("the calls with no entry agree with the rules and the parser at every prefix asked", () => {
    const agreeing: Record<string, number> = {};
    const all: Record<string, number> = {};
    for (const call of pickerRun().calls) {
      all[call.group] = (all[call.group] ?? 0) + 1;
      if (call.defects.length === 0 && call.inherited.length === 0) {
        agreeing[call.group] = (agreeing[call.group] ?? 0) + 1;
      }
    }
    assert.deepEqual({ all, agreeing }, EXPECTED_AGREEMENT);
  });

  test("the open end only bounds the parser's reach: it hides no clean completion", () => {
    // Where the reach fits, every question the rules allow and the horizon
    // finds no clean extension for is asked again past the horizon, the open
    // end refusing the tile or not: a clean completion it refuses would turn a
    // picker defect into an inherited entry unseen.
    assert.deepEqual(pickerRun().beyondOpenEnd, []);
  });

  test("the budget: sizes, plans and seeds give the stated counts", () => {
    // Measured on this generator and these plans; a change to either moves them.
    const { prefixes, parses, verdicts, prefixLengths, calls } = pickerRun();
    const perCause: Record<string, number> = {};
    for (const d of defects()) perCause[d.cause] = (perCause[d.cause] ?? 0) + 1;
    const inherited = calls.reduce((total, call) => total + call.inherited.length, 0);
    assert.deepEqual({ prefixes, parses, verdicts, prefixLengths, perCause, inherited }, EXPECTED_RUN);
  });

  describe("the hand-worked cases", () => {
    for (const known of HAND_WORKED_CASES) {
      test(known.name, () => {
        const subject = grammar.pickerSubject(harness, services, known.spec, known.name);
        const prefix = grammar.symbols(subject.alphabet, known.prefix);
        const asked = grammar
          .allowedNext(known.spec, subject.alphabet, { ...kCallPlan, samples: 0 }, harness.types)
          .questions.find((q) => grammar.show(q.prefix) === known.prefix);
        assert.ok(asked, "the prefix is viable and asked");
        assert.deepEqual([...asked.allowed].sort(), [...known.allowed].sort(), "the rules allow");
        const reading = grammar.pickerReading(harness, services, subject, prefix);
        assert.deepEqual([...reading.offered].sort(), [...known.offered].sort(), "the picker offers");
        const listed = new Set(defects().map((d) => d.entry));
        for (const symbol of subject.alphabet) {
          if (known.allowed.includes(symbol.name) === known.offered.includes(symbol.name)) continue;
          const doing = known.offered.includes(symbol.name) ? "offers" : "withholds";
          const entry = `${known.name} | picker-alone | ${doing} | [${known.prefix}] | ${symbol.name}`;
          assert.ok(listed.has(entry), `listed: ${entry}`);
        }
      });
    }
  });

  describe("the suite's mechanics", () => {
    const allowedAfter = (spec: Spec, text: string): string[] => {
      const alphabet = grammar.alphabetOf(spec);
      const asked = grammar
        .allowedNext(spec, alphabet, { ...kCallPlan, samples: 0 }, harness.types)
        .questions.find((q) => grammar.show(q.prefix) === text);
      assert.ok(asked, `[${text}] is asked`);
      return [...asked.allowed].sort();
    };

    test("allowed next follows the rules on hand-worked prefixes", () => {
      // A seq: only its first item starts, and the second follows it.
      assert.deepEqual(allowedAfter(seq(m("A"), m("B")), ""), ["A"]);
      assert.deepEqual(allowedAfter(seq(m("A"), m("B")), "A"), ["B"]);
      // A bag's repeat continues directly after another item's tile, up to its
      // `max`: after A B the repeat's second A continues it, and a third does not fit.
      const continued = bag(repeated(m("A"), { max: 2 }), optional(m("B")));
      assert.deepEqual(allowedAfter(continued, "A B"), ["A"]);
      assert.deepEqual(allowedAfter(continued, "A B A"), []);
      // A conditional takes its `then` branch only after the named spec consumed a tile.
      const gated = bag(optional(named("l", m("L"))), conditional("l", m("A"), m("Y")));
      assert.deepEqual(allowedAfter(gated, ""), ["L", "Y"]);
      assert.deepEqual(allowedAfter(gated, "L"), ["A"]);
      // A lone parameter word takes its value next; with no value the call cannot complete.
      assert.deepEqual(allowedAfter(bag(p("P"), optional(m("A"))), "P"), ["1"]);
      // A typed choice: after A took the first option, a string has no place,
      // since the choice's string argument is in the other option.
      assert.deepEqual(allowedAfter(choice(seq(m("A"), anon()), grammar.astr()), "A"), ["1"]);
    });

    test("the horizon: no completion longer than the bound makes a prefix viable", () => {
      // Decided again with two more tiles of completion, every answer stands.
      for (const tree of grammar.enumerateTrees(1, 2, grammar.typedLeafKinds)) {
        const alphabet = grammar.alphabetOf(tree.spec);
        const bound = grammar.completionBound(tree.spec);
        const viability = grammar.createViability(tree.spec, alphabet, harness.types);
        for (const sequence of grammar.enumerateSequences(alphabet, 3)) {
          const label = `${grammar.printSpec(tree.spec)} [${grammar.show(sequence)}]`;
          assert.equal(viability.viable(sequence, bound), viability.viable(sequence, bound + 2), label);
        }
      }
    });

    test("the three answers fall in one class each", () => {
      assert.equal(grammar.pickerClass(true, true, true), undefined);
      assert.equal(grammar.pickerClass(true, false, false), "picker-alone");
      assert.equal(grammar.pickerClass(false, true, false), "inherited");
      assert.equal(grammar.pickerClass(true, true, false), "against-parser");
      // One example of each class the run finds.
      const entries = pickerRun().calls.flatMap((call) => [...call.defects.map((d) => d.entry), ...call.inherited]);
      assert.ok(entries.includes("short repeat in a bag item, alone | picker-alone | offers | [] | B"));
      assert.ok(entries.includes('bag(mf("A"), m("A")) | inherited | incomplete | [A]'));
      assert.ok(entries.includes('repeated(repeated(m("A")), { min: 2 }) | against-parser | offers | [] | A'));
    });

    test("a planted unlisted defect and a planted stale entry both fail the comparison", () => {
      const found = defects().map((d) => d.entry);
      const allowed = CAUSES.flatMap((c) => c.listed);
      const planted = 'm("A") | picker-alone | offers | [] | A';
      const { listed } = splitDefects(defects());
      const hand = [...listed.values()].flat();
      assert.deepEqual(grammar.diffAllowlist([...hand, planted], allowed), { unlisted: [planted], stale: [] });
      assert.deepEqual(grammar.diffAllowlist(hand.slice(1), allowed), { unlisted: [], stale: [hand[0]] });
      assert.ok(found.length >= hand.length);
    });

    test("the fixture comparison fails on a planted change to one entry of a cause and spec", () => {
      const groups = defectGroups(splitDefects(defects()).fixture);
      const changed = groups.map((group, k) =>
        k === 0 ? { ...group, entries: [...group.entries.slice(1), `${group.entries[0]} A`] } : group
      );
      const failures = grammar.compareGroupFixture(changed, readFileSync(kDefectsPath, "utf8"), kFixtureOptions);
      assert.equal(failures.length, 1);
      assert.ok(failures[0].startsWith(`group ${groups[0].header} | ${groups[0].key}:`), failures[0]);
    });

    test("the regeneration path writes both committed fixtures byte for byte", () => {
      const { kindOf } = kFixtureOptions;
      const fixture = splitDefects(defects()).fixture;
      assert.equal(
        grammar.renderGroupFixture(kDefectsHeader, defectGroups(fixture), kindOf),
        readFileSync(kDefectsPath, "utf8")
      );
      const calls = pickerRun().calls.filter((call) => call.inherited.length > 0);
      assert.equal(
        grammar.renderGroupFixture(kInheritedHeader, inheritedGroups(calls), kindOf),
        readFileSync(kInheritedPath, "utf8")
      );
    });
  });
});

/** The calls by group, and those with no entry, that `the calls with no entry` test pins. */
const EXPECTED_AGREEMENT = {
  all: {
    "exhaustive 1 exact": 10,
    "exhaustive 2 exact": 66,
    "exhaustive 3 exact": 651,
    "exhaustive 3 outside": 279,
    "sampled 4 exact": 36,
    "sampled 4 outside": 9,
    "sampled 5 exact": 20,
    "sampled 5 outside": 19,
    "sampled 6 exact": 18,
    "sampled 6 outside": 18,
    "named exact": 74,
    "named outside": 25,
    limits: 4,
    "production exact": 7,
  },
  agreeing: {
    "exhaustive 1 exact": 10,
    "exhaustive 2 exact": 66,
    "exhaustive 3 exact": 651,
    "exhaustive 3 outside": 227,
    "sampled 4 exact": 36,
    "sampled 4 outside": 7,
    "sampled 5 exact": 20,
    "sampled 5 outside": 15,
    "sampled 6 exact": 18,
    "sampled 6 outside": 16,
    "named exact": 74,
    "named outside": 19,
    "production exact": 7,
  },
};

/** The counts `the budget` test pins: prefixes asked, parses, verdicts, prefix lengths, entries by cause, inherited entries. */
const EXPECTED_RUN = {
  prefixes: 5522,
  parses: 48546,
  verdicts: 95966,
  prefixLengths: {
    "exhaustive 2": 21,
    "exhaustive 3": 985,
    "sampled 0": 4,
    "sampled 1": 11,
    "sampled 2": 13,
    "sampled 3": 92,
    "named -1": 1,
    "named 0": 7,
    "named 1": 14,
    "named 2": 20,
    "named 3": 57,
    "limits 3": 4,
    "production 3": 7,
  },
  perCause: {
    "dead-spec": 91,
    "short-repeat-in-bag-item": 10,
  },
  inherited: 107,
};

/**
 * Call-spec grammar conformance on generated trees -- checks the parser
 * against the reference matcher of `@wendoo/core/brain/compiler/__test__`,
 * whose header states the rules it is written from, on call specs generated
 * rather than picked by hand. The named cases are in
 * `call-spec-grammar.spec.ts`.
 *
 * The generator builds every tree up to a size over the six combinators
 * (`seq` and `choice` of two children, `bag` of one or two, `optional`, `repeat` with
 * no bound, a `max`, a `min` and both, `conditional` with and without `else`,
 * its condition naming another node of the tree that is neither its ancestor
 * nor inside it, or a name no node carries) and the argument leaves (a
 * modifier, a parameter, one declaring `required: true`, one declaring
 * `optionalValue`, a modifier, a parameter and a bare number declared
 * `required: false`, a bare number, a bare string, a bare value whose tile id
 * names no type, which takes every type), one tree per class of
 * trees equal up to renaming of words and names. A tree is `distinct` when
 * every word fills one leaf and at most one leaf is anonymous, `shared` when a
 * word or a bare value can fill more than one leaf. Beyond the exhaustive
 * sizes a seeded sample of larger trees, with seqs, choices and bags of up to
 * three children, is drawn. A second seeded sample, `wide`, draws trees whose
 * shapes hold a choice of one option too and whose leaves add a bare boolean
 * and a bare value of the struct type `Spot` (`grammar.wideLeafKinds`), the
 * shapes the usage corpus shows most; it is compared in an environment that
 * registers the corpus beside core.
 *
 * Each tree is compared on every sequence over its own words and values
 * (`grammar.sequenceAlphabet`: with an anonymous argument, also a value of a
 * type no anonymous argument of a named type takes) up to the longest length
 * within a per-tree budget; a sampled tree also on a seeded sample of longer
 * sequences. Soundness holds on every compared sequence with no exception: the
 * parser accepts only what some reading allows, binds an accepted call as the
 * preferred reading does, and stops where the furthest readings stop, with the
 * preferred one's fills and diagnostics.
 *
 * The parser takes the readings in the order of "Which Reading the Grammar
 * Takes" and does not go back into a match that counted, so where it accepts
 * less than a later reading allows, the call spec has a feature that lets
 * ordered matching stop short (`grammar.specFeatures`, the section "Where
 * Ordered Matching Stops Short" of `docs/devs/call-spec-matching.md`). A tree
 * with none of those features is in the exact class: the parser and the
 * reference agree on every one of its sequences, completeness included. Every
 * completeness mismatch is listed exactly: its shortest form (no shorter
 * mismatch of the tree is a prefix of its sequence) in `KNOWN_INCOMPLETENESS`
 * under its cause for the trees of up to `kCompletenessMaxSize` nodes, and
 * every other one in the fixture file
 * `__fixtures__/call-spec-grammar-generated-incompleteness.txt`, which holds
 * per tree its printed spec, its features, the count of its entries by kind
 * and a hash of its sorted entries (`grammar.compareGroupFixture`). Run the
 * spec with `WENDOO_REGENERATE_GOLDENS=1` to rewrite the fixture from the run;
 * the run then writes every entry, grouped by tree, to
 * `__fixtures__/call-spec-grammar-generated-incompleteness.listing.tmp`, a path
 * git ignores.
 */

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment } from "@wendoo/core";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  type __test__GeneratedTree,
  type __test__GrammarHarness,
  __test__usageCorpus as corpus,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";
import { bag, choice, conditional, optional, repeated, seq } from "@wendoo/core/runtime";

type GeneratedTree = __test__GeneratedTree;

/** The fixture of the completeness mismatches the hand list does not hold, its full listing, and the variable that rewrites both. */
const kFixturePath = resolve(__dirname, "__fixtures__", "call-spec-grammar-generated-incompleteness.txt");
const kListingPath = resolve(__dirname, "__fixtures__", "call-spec-grammar-generated-incompleteness.listing.tmp");
const kRegenerateVariable = "WENDOO_REGENERATE_GOLDENS";
/** The most computed entries a failing group prints. */
const kFailureCap = 40;
const kFixtureOptions = {
  kindOf: grammar.entryKind,
  cap: kFailureCap,
  regenerate: `${kRegenerateVariable}=1 npx tsx --tsconfig tsconfig.node.json --test src/brain/compiler/call-spec-grammar-generated.spec.ts`,
};

/** The exhaustive tree sizes, and the largest size whose completeness is listed. */
const kTreeMinSize = 1;
const kTreeMaxSize = 4;
const kCompletenessMaxSize = 3;
/** The most sequences a tree enumerates, and the longest sequence it enumerates. */
const kTreeSequenceBudget = 300;
const kTreeMaxLength = 5;
/** The sampled trees: seed, count, sizes, the chance a word is shared, and their sequences. */
const kSampleSeed = 20261207;
const kSampledTrees = 500;
const kSampledMinSize = 5;
const kSampledMaxSize = 9;
const kSampledShare = 0.35;
const kSampledSequenceBudget = 500;
const kSampledLongSequences = 40;
const kSampledLongMin = 6;
const kSampledLongMax = 10;
/** The wide sample: seed, count and sizes; its words are shared and its sequences drawn as the sampled trees'. */
const kWideSeed = 20261208;
const kWideTrees = 300;
const kWideMinSize = 2;
const kWideMaxSize = 6;

/**
 * The shortest form of every completeness mismatch over the trees of up to
 * `kCompletenessMaxSize` nodes, grouped by cause. An entry reads `<printed
 * spec> | <kind> | <sequence>`; the mismatches that extend one are in the
 * fixture. The list is exact.
 */
const KNOWN_INCOMPLETENESS: readonly { why: string; entries: readonly string[] }[] = [
  {
    why: "A repeat inside a repeat's item takes every repetition it can within one repetition of the outer repeat, and the parser does not go back to end it sooner, so an outer `min` that the same tiles would meet split over more repetitions is not met.",
    entries: [
      'repeated(repeated(m("A")), { min: 2 }) | refuses | A A',
      'repeated(repeated(mf("A")), { min: 2 }) | refuses | A A',
      'repeated(repeated(p("P")), { min: 2 }) | reports-incomplete | P P',
      'repeated(repeated(p("P")), { min: 2 }) | reports-incomplete | P 1 P',
      'repeated(repeated(pr("P")), { min: 2 }) | reports-incomplete | P P',
      'repeated(repeated(pr("P")), { min: 2 }) | reports-incomplete | P 1 P',
      'repeated(repeated(pf("P")), { min: 2 }) | reports-incomplete | P P',
      'repeated(repeated(pf("P")), { min: 2 }) | reports-incomplete | P 1 P',
      "repeated(repeated(anon()), { min: 2 }) | refuses | 1 1",
      "repeated(repeated(af()), { min: 2 }) | refuses | 1 1",
      'repeated(repeated(astr()), { min: 2 }) | refuses | "s" "s"',
      'repeated(repeated(m("A"), { max: 2 }), { min: 2 }) | refuses | A A',
      'repeated(repeated(mf("A"), { max: 2 }), { min: 2 }) | refuses | A A',
      'repeated(repeated(p("P"), { max: 2 }), { min: 2 }) | reports-incomplete | P P',
      'repeated(repeated(p("P"), { max: 2 }), { min: 2 }) | reports-incomplete | P 1 P',
      'repeated(repeated(pr("P"), { max: 2 }), { min: 2 }) | reports-incomplete | P P',
      'repeated(repeated(pr("P"), { max: 2 }), { min: 2 }) | reports-incomplete | P 1 P',
      'repeated(repeated(pf("P"), { max: 2 }), { min: 2 }) | reports-incomplete | P P',
      'repeated(repeated(pf("P"), { max: 2 }), { min: 2 }) | reports-incomplete | P 1 P',
      "repeated(repeated(anon(), { max: 2 }), { min: 2 }) | refuses | 1 1",
      "repeated(repeated(af(), { max: 2 }), { min: 2 }) | refuses | 1 1",
      'repeated(repeated(astr(), { max: 2 }), { min: 2 }) | refuses | "s" "s"',
      'repeated(repeated(m("A"), { min: 2 }), { min: 2 }) | refuses | A A A A',
      'repeated(repeated(mf("A"), { min: 2 }), { min: 2 }) | refuses | A A A A',
      'repeated(repeated(p("P"), { min: 2 }), { min: 2 }) | reports-incomplete | P P P P',
      'repeated(repeated(p("P"), { min: 2 }), { min: 2 }) | reports-incomplete | P P P 1 P',
      'repeated(repeated(p("P"), { min: 2 }), { min: 2 }) | reports-incomplete | P P 1 P P',
      'repeated(repeated(p("P"), { min: 2 }), { min: 2 }) | reports-incomplete | P 1 P P P',
      'repeated(repeated(pr("P"), { min: 2 }), { min: 2 }) | reports-incomplete | P P P P',
      'repeated(repeated(pr("P"), { min: 2 }), { min: 2 }) | reports-incomplete | P P P 1 P',
      'repeated(repeated(pr("P"), { min: 2 }), { min: 2 }) | reports-incomplete | P P 1 P P',
      'repeated(repeated(pr("P"), { min: 2 }), { min: 2 }) | reports-incomplete | P 1 P P P',
      'repeated(repeated(pf("P"), { min: 2 }), { min: 2 }) | reports-incomplete | P P P P',
      'repeated(repeated(pf("P"), { min: 2 }), { min: 2 }) | reports-incomplete | P P P 1 P',
      'repeated(repeated(pf("P"), { min: 2 }), { min: 2 }) | reports-incomplete | P P 1 P P',
      'repeated(repeated(pf("P"), { min: 2 }), { min: 2 }) | reports-incomplete | P 1 P P P',
      "repeated(repeated(anon(), { min: 2 }), { min: 2 }) | refuses | 1 1 1 1",
      "repeated(repeated(af(), { min: 2 }), { min: 2 }) | refuses | 1 1 1 1",
      'repeated(repeated(astr(), { min: 2 }), { min: 2 }) | refuses | "s" "s" "s" "s"',
      'repeated(repeated(m("A"), { min: 1, max: 2 }), { min: 2 }) | refuses | A A',
      'repeated(repeated(mf("A"), { min: 1, max: 2 }), { min: 2 }) | refuses | A A',
      'repeated(repeated(p("P"), { min: 1, max: 2 }), { min: 2 }) | reports-incomplete | P P',
      'repeated(repeated(p("P"), { min: 1, max: 2 }), { min: 2 }) | reports-incomplete | P 1 P',
      'repeated(repeated(pr("P"), { min: 1, max: 2 }), { min: 2 }) | reports-incomplete | P P',
      'repeated(repeated(pr("P"), { min: 1, max: 2 }), { min: 2 }) | reports-incomplete | P 1 P',
      'repeated(repeated(pf("P"), { min: 1, max: 2 }), { min: 2 }) | reports-incomplete | P P',
      'repeated(repeated(pf("P"), { min: 1, max: 2 }), { min: 2 }) | reports-incomplete | P 1 P',
      "repeated(repeated(anon(), { min: 1, max: 2 }), { min: 2 }) | refuses | 1 1",
      "repeated(repeated(af(), { min: 1, max: 2 }), { min: 2 }) | refuses | 1 1",
      'repeated(repeated(astr(), { min: 1, max: 2 }), { min: 2 }) | refuses | "s" "s"',
      'repeated(repeated(anon()), { min: 2 }) | refuses | 1 "s"',
      'repeated(repeated(anon()), { min: 2 }) | refuses | "s" 1',
      'repeated(repeated(anon()), { min: 2 }) | refuses | "s" "s"',
      'repeated(repeated(af()), { min: 2 }) | refuses | 1 "s"',
      'repeated(repeated(af()), { min: 2 }) | refuses | "s" 1',
      'repeated(repeated(af()), { min: 2 }) | refuses | "s" "s"',
      'repeated(repeated(astr()), { min: 2 }) | refuses | "s" 1',
      'repeated(repeated(astr()), { min: 2 }) | refuses | 1 "s"',
      "repeated(repeated(astr()), { min: 2 }) | refuses | 1 1",
      "repeated(repeated(aany()), { min: 2 }) | refuses | 1 1",
      'repeated(repeated(anon(), { max: 2 }), { min: 2 }) | refuses | 1 "s"',
      'repeated(repeated(anon(), { max: 2 }), { min: 2 }) | refuses | "s" 1',
      'repeated(repeated(anon(), { max: 2 }), { min: 2 }) | refuses | "s" "s"',
      'repeated(repeated(af(), { max: 2 }), { min: 2 }) | refuses | 1 "s"',
      'repeated(repeated(af(), { max: 2 }), { min: 2 }) | refuses | "s" 1',
      'repeated(repeated(af(), { max: 2 }), { min: 2 }) | refuses | "s" "s"',
      'repeated(repeated(astr(), { max: 2 }), { min: 2 }) | refuses | "s" 1',
      'repeated(repeated(astr(), { max: 2 }), { min: 2 }) | refuses | 1 "s"',
      "repeated(repeated(astr(), { max: 2 }), { min: 2 }) | refuses | 1 1",
      "repeated(repeated(aany(), { max: 2 }), { min: 2 }) | refuses | 1 1",
      'repeated(repeated(anon(), { min: 2 }), { min: 2 }) | refuses | 1 1 1 "s"',
      'repeated(repeated(anon(), { min: 2 }), { min: 2 }) | refuses | 1 1 "s" 1',
      'repeated(repeated(anon(), { min: 2 }), { min: 2 }) | refuses | 1 1 "s" "s"',
      'repeated(repeated(anon(), { min: 2 }), { min: 2 }) | refuses | 1 "s" 1 1',
      'repeated(repeated(anon(), { min: 2 }), { min: 2 }) | refuses | 1 "s" 1 "s"',
      'repeated(repeated(anon(), { min: 2 }), { min: 2 }) | refuses | 1 "s" "s" 1',
      'repeated(repeated(anon(), { min: 2 }), { min: 2 }) | refuses | 1 "s" "s" "s"',
      'repeated(repeated(anon(), { min: 2 }), { min: 2 }) | refuses | "s" 1 1 1',
      'repeated(repeated(anon(), { min: 2 }), { min: 2 }) | refuses | "s" 1 1 "s"',
      'repeated(repeated(anon(), { min: 2 }), { min: 2 }) | refuses | "s" 1 "s" 1',
      'repeated(repeated(anon(), { min: 2 }), { min: 2 }) | refuses | "s" 1 "s" "s"',
      'repeated(repeated(anon(), { min: 2 }), { min: 2 }) | refuses | "s" "s" 1 1',
      'repeated(repeated(anon(), { min: 2 }), { min: 2 }) | refuses | "s" "s" 1 "s"',
      'repeated(repeated(anon(), { min: 2 }), { min: 2 }) | refuses | "s" "s" "s" 1',
      'repeated(repeated(anon(), { min: 2 }), { min: 2 }) | refuses | "s" "s" "s" "s"',
      'repeated(repeated(af(), { min: 2 }), { min: 2 }) | refuses | 1 1 1 "s"',
      'repeated(repeated(af(), { min: 2 }), { min: 2 }) | refuses | 1 1 "s" 1',
      'repeated(repeated(af(), { min: 2 }), { min: 2 }) | refuses | 1 1 "s" "s"',
      'repeated(repeated(af(), { min: 2 }), { min: 2 }) | refuses | 1 "s" 1 1',
      'repeated(repeated(af(), { min: 2 }), { min: 2 }) | refuses | 1 "s" 1 "s"',
      'repeated(repeated(af(), { min: 2 }), { min: 2 }) | refuses | 1 "s" "s" 1',
      'repeated(repeated(af(), { min: 2 }), { min: 2 }) | refuses | 1 "s" "s" "s"',
      'repeated(repeated(af(), { min: 2 }), { min: 2 }) | refuses | "s" 1 1 1',
      'repeated(repeated(af(), { min: 2 }), { min: 2 }) | refuses | "s" 1 1 "s"',
      'repeated(repeated(af(), { min: 2 }), { min: 2 }) | refuses | "s" 1 "s" 1',
      'repeated(repeated(af(), { min: 2 }), { min: 2 }) | refuses | "s" 1 "s" "s"',
      'repeated(repeated(af(), { min: 2 }), { min: 2 }) | refuses | "s" "s" 1 1',
      'repeated(repeated(af(), { min: 2 }), { min: 2 }) | refuses | "s" "s" 1 "s"',
      'repeated(repeated(af(), { min: 2 }), { min: 2 }) | refuses | "s" "s" "s" 1',
      'repeated(repeated(af(), { min: 2 }), { min: 2 }) | refuses | "s" "s" "s" "s"',
      'repeated(repeated(astr(), { min: 2 }), { min: 2 }) | refuses | "s" "s" "s" 1',
      'repeated(repeated(astr(), { min: 2 }), { min: 2 }) | refuses | "s" "s" 1 "s"',
      'repeated(repeated(astr(), { min: 2 }), { min: 2 }) | refuses | "s" "s" 1 1',
      'repeated(repeated(astr(), { min: 2 }), { min: 2 }) | refuses | "s" 1 "s" "s"',
      'repeated(repeated(astr(), { min: 2 }), { min: 2 }) | refuses | "s" 1 "s" 1',
      'repeated(repeated(astr(), { min: 2 }), { min: 2 }) | refuses | "s" 1 1 "s"',
      'repeated(repeated(astr(), { min: 2 }), { min: 2 }) | refuses | "s" 1 1 1',
      'repeated(repeated(astr(), { min: 2 }), { min: 2 }) | refuses | 1 "s" "s" "s"',
      'repeated(repeated(astr(), { min: 2 }), { min: 2 }) | refuses | 1 "s" "s" 1',
      'repeated(repeated(astr(), { min: 2 }), { min: 2 }) | refuses | 1 "s" 1 "s"',
      'repeated(repeated(astr(), { min: 2 }), { min: 2 }) | refuses | 1 "s" 1 1',
      'repeated(repeated(astr(), { min: 2 }), { min: 2 }) | refuses | 1 1 "s" "s"',
      'repeated(repeated(astr(), { min: 2 }), { min: 2 }) | refuses | 1 1 "s" 1',
      'repeated(repeated(astr(), { min: 2 }), { min: 2 }) | refuses | 1 1 1 "s"',
      "repeated(repeated(astr(), { min: 2 }), { min: 2 }) | refuses | 1 1 1 1",
      "repeated(repeated(aany(), { min: 2 }), { min: 2 }) | refuses | 1 1 1 1",
      'repeated(repeated(anon(), { min: 1, max: 2 }), { min: 2 }) | refuses | 1 "s"',
      'repeated(repeated(anon(), { min: 1, max: 2 }), { min: 2 }) | refuses | "s" 1',
      'repeated(repeated(anon(), { min: 1, max: 2 }), { min: 2 }) | refuses | "s" "s"',
      'repeated(repeated(af(), { min: 1, max: 2 }), { min: 2 }) | refuses | 1 "s"',
      'repeated(repeated(af(), { min: 1, max: 2 }), { min: 2 }) | refuses | "s" 1',
      'repeated(repeated(af(), { min: 1, max: 2 }), { min: 2 }) | refuses | "s" "s"',
      'repeated(repeated(astr(), { min: 1, max: 2 }), { min: 2 }) | refuses | "s" 1',
      'repeated(repeated(astr(), { min: 1, max: 2 }), { min: 2 }) | refuses | 1 "s"',
      "repeated(repeated(astr(), { min: 1, max: 2 }), { min: 2 }) | refuses | 1 1",
      "repeated(repeated(aany(), { min: 1, max: 2 }), { min: 2 }) | refuses | 1 1",
    ],
  },
  {
    why: "An argument declared `required: false` takes the word or value it accepts, and the parser does not go back to leave it to a later required argument that accepts the same tile, so the later argument stays unfilled.",
    entries: [
      'seq(mf("A"), m("A")) | refuses | A',
      'seq(pf("P"), p("P")) | reports-incomplete | P',
      'seq(pf("P"), pr("P")) | reports-incomplete | P',
      'seq(pf("P"), pv("P")) | refuses | P',
      "seq(af(), anon()) | refuses | 1",
      "seq(af(), astr()) | refuses | 1",
      'seq(af(), astr()) | refuses | "s"',
      'bag(mf("A"), m("A")) | refuses | A',
      'bag(pf("P"), p("P")) | reports-incomplete | P',
      'bag(pf("P"), pr("P")) | reports-incomplete | P',
      'bag(pf("P"), pv("P")) | refuses | P',
      "bag(af(), anon()) | refuses | 1",
      "bag(af(), astr()) | refuses | 1",
      'bag(af(), astr()) | refuses | "s"',
      'seq(af(), anon()) | refuses | "s"',
      "seq(af(), astr()) | refuses | yes",
      "seq(af(), aany()) | refuses | 1",
      'seq(af(), aany()) | refuses | "s"',
      'bag(af(), anon()) | refuses | "s"',
      "bag(af(), astr()) | refuses | yes",
      "bag(af(), aany()) | refuses | 1",
      'bag(af(), aany()) | refuses | "s"',
    ],
  },
  {
    why: "A word fills the first argument that accepts it, in declaration order, and the parser does not go back when a lone word there leaves its value missing: the rules fill the word into another argument of the same parameter that declares `optionalValue`, which the lone word completes.",
    entries: [
      'bag(p("P"), pv("P")) | refuses | P P 1',
      'bag(pr("P"), pv("P")) | refuses | P P 1',
      'bag(pv("P"), p("P")) | refuses | P 1 P',
      'bag(pv("P"), pr("P")) | refuses | P 1 P',
      'bag(pv("P"), pf("P")) | refuses | P 1 P',
      'choice(p("P"), pv("P")) | refuses | P',
      'choice(pr("P"), pv("P")) | refuses | P',
      'choice(pf("P"), pv("P")) | refuses | P',
    ],
  },
];

/** One compared tree: its printed spec, its features, its group, and its completeness entries. */
type ComparedTree = { label: string; features: string[]; group: string; incomplete: string[] };

/** The trees, sequences and entries one full run over the generated trees gives. */
type GeneratedRun = {
  trees: Record<string, number>;
  exactClass: Record<string, number>;
  sequences: number;
  sampledSequences: number;
  legal: number;
  unsound: string[];
  /** Completeness entries of the trees of up to `kCompletenessMaxSize` nodes, and those trees' features. */
  incomplete: string[];
  handFeatures: Map<string, string[]>;
  /** Every other completeness entry, the hand-listed trees' extensions included, each tree with its features. */
  fixtureTrees: ComparedTree[];
  /** Every tree with no feature that has a completeness entry, as `<spec> | <entry count>`. */
  exactClassMismatches: string[];
};

/** The header of the fixture and of its listing. */
const kFixtureHeader = [
  "Completeness mismatches of the generated call-spec trees but the shortest",
  "forms `call-spec-grammar-generated.spec.ts` lists by hand, one line per tree as",
  "`features: <features> | <printed spec> | <count by kind> | <hash of the sorted",
  "entries>`; an entry reads `<printed spec> | <kind> | <sequence>`. The spec",
  `compares this file exactly; run it with ${kRegenerateVariable}=1 to rewrite it`,
  "and the full listing beside it.",
];

/** The fixture groups of `trees`: one per tree, under its features. */
const fixtureGroups = (trees: readonly ComparedTree[]) =>
  trees.map((tree) => ({ key: tree.label, header: `features: ${tree.features.join(", ")}`, entries: tree.incomplete }));

/** Writes the compact fixture and the full listing of `trees`. */
function regenerate(trees: readonly ComparedTree[]): void {
  writeFileSync(kFixturePath, grammar.renderGroupFixture(kFixtureHeader, fixtureGroups(trees)));
  writeFileSync(kListingPath, grammar.renderGroupListing(kFixtureHeader, fixtureGroups(trees)));
}

describe("call-spec grammar conformance on generated trees", () => {
  let harness: __test__GrammarHarness;
  let wideHarness: __test__GrammarHarness;
  let run: GeneratedRun | undefined;

  before(() => {
    harness = grammar.createHarness(__test__createBrainServices(), { firstFnId: 9000 });
    const wideServices = createWendooEnvironment({ modules: [coreModule(), corpus.module()] }).brainServices;
    wideHarness = grammar.createHarness(wideServices, { firstFnId: 9000 });
  });

  /** The sequences a tree is compared on: every short one within its budget, and for a sampled tree longer ones. */
  const sequencesOf = (tree: GeneratedTree, budget: number, seed: number | undefined) => {
    const alphabet = grammar.sequenceAlphabet(tree.spec);
    const short = grammar.enumerateSequences(alphabet, grammar.lengthWithin(alphabet, budget, kTreeMaxLength));
    if (seed === undefined) return short;
    const known = new Set(short.map(grammar.show));
    const long = grammar
      .sampleSequences(tree.spec, alphabet, seed, kSampledLongSequences, kSampledLongMin, kSampledLongMax)
      .filter((sequence) => !known.has(grammar.show(sequence)));
    return [...short, ...long];
  };

  /** Compares every generated tree once; the tests below read the result. */
  const generatedRun = (): GeneratedRun => {
    if (run) return run;
    const result: GeneratedRun = {
      trees: {},
      exactClass: {},
      sequences: 0,
      sampledSequences: 0,
      legal: 0,
      unsound: [],
      incomplete: [],
      handFeatures: new Map(),
      fixtureTrees: [],
      exactClassMismatches: [],
    };
    const exhaustive = grammar.enumerateTrees(kTreeMinSize, kTreeMaxSize, grammar.allLeafKinds);
    const sampled = grammar.sampleTrees(
      kSampleSeed,
      kSampledTrees,
      kSampledMinSize,
      kSampledMaxSize,
      kSampledShare,
      grammar.allLeafKinds
    );
    const wide = grammar.sampleTrees(
      kWideSeed,
      kWideTrees,
      kWideMinSize,
      kWideMaxSize,
      kSampledShare,
      grammar.wideLeafKinds,
      true
    );
    // A wide tree equal up to renaming to an exhaustive or sampled one is compared there already.
    const known = new Set([...exhaustive, ...sampled].map((tree) => grammar.canonicalKey(tree.spec)));
    const wideNew = wide.filter((tree) => !known.has(grammar.canonicalKey(tree.spec)));
    const plan = [
      ...exhaustive.map((tree) => ({
        tree,
        seed: undefined as number | undefined,
        budget: kTreeSequenceBudget,
        origin: "exhaustive",
      })),
      ...sampled.map((tree, k) => ({ tree, seed: kSampleSeed + k, budget: kSampledSequenceBudget, origin: "sampled" })),
      ...wideNew.map((tree, k) => ({ tree, seed: kWideSeed + k, budget: kSampledSequenceBudget, origin: "wide" })),
    ];
    for (const { tree, seed, budget, origin } of plan) {
      const group = `${origin} ${tree.size} ${tree.kind}`;
      const treeHarness = origin === "wide" ? wideHarness : harness;
      result.trees[group] = (result.trees[group] ?? 0) + 1;
      const sequences = sequencesOf(tree, budget, seed);
      const label = grammar.printSpec(tree.spec);
      const features = grammar.specFeatures(tree.spec);
      if (features.length === 0) result.exactClass[group] = (result.exactClass[group] ?? 0) + 1;
      const compared = grammar.compareSequences(
        treeHarness,
        treeHarness.mkCall(tree.spec),
        tree.spec,
        sequences,
        label
      );
      if (seed === undefined) result.sequences += compared.compared;
      else result.sampledSequences += compared.compared;
      result.legal += compared.legal;
      result.unsound.push(...compared.entries.filter(grammar.isSoundnessEntry));
      const incomplete = compared.entries.filter((entry) => !grammar.isSoundnessEntry(entry));
      if (features.length === 0 && incomplete.length > 0) {
        result.exactClassMismatches.push(`${label} | ${incomplete.length}`);
      }
      if (seed === undefined && tree.size <= kCompletenessMaxSize) {
        const extensions = new Set(compared.extensions);
        result.incomplete.push(...incomplete.filter((entry) => !extensions.has(entry)));
        result.handFeatures.set(label, features);
        result.fixtureTrees.push({ label, features, group, incomplete: [...extensions] });
      } else result.fixtureTrees.push({ label, features, group, incomplete });
    }
    run = result;
    return result;
  };

  test("the parser is sound on every generated tree", () => {
    assert.deepEqual(
      generatedRun().unsound,
      [],
      "the parser accepts, binds, consumes and reports only as the rules do"
    );
  });

  test("on a call spec with none of the stated features the parser accepts exactly what the rules allow", () => {
    assert.deepEqual(
      generatedRun().exactClassMismatches,
      [],
      "a tree with no feature of `grammar.specFeatures` has a completeness mismatch: a feature is missing, or the parser has a defect"
    );
  });

  test("the parser is complete on the trees of the hand-listed sizes, but for the listed incompleteness", () => {
    const allowed = KNOWN_INCOMPLETENESS.flatMap((group) => group.entries);
    assert.deepEqual(grammar.diffAllowlist(generatedRun().incomplete, allowed), { unlisted: [], stale: [] });
  });

  test("the parser is complete on the larger and the sampled trees, but for the fixture's incompleteness", () => {
    const { fixtureTrees } = generatedRun();
    if (process.env[kRegenerateVariable] === "1") regenerate(fixtureTrees);
    const failures = grammar.compareGroupFixture(
      fixtureGroups(fixtureTrees),
      readFileSync(kFixturePath, "utf8"),
      kFixtureOptions
    );
    assert.deepEqual(failures, [], failures.join("\n\n"));
  });

  test("every tree of the fixture and of the hand list has a feature", () => {
    const { fixtureTrees, handFeatures } = generatedRun();
    for (const tree of fixtureTrees) {
      if (tree.incomplete.length > 0) assert.notDeepEqual(tree.features, [], tree.label);
    }
    for (const entry of KNOWN_INCOMPLETENESS.flatMap((group) => group.entries)) {
      const label = entry.slice(0, entry.indexOf(" | "));
      assert.notDeepEqual(handFeatures.get(label) ?? [], [], label);
    }
  });

  test("the budget: tree sizes, sequence budgets and the seed give the stated counts", () => {
    // Measured on this generator; a change to it or to a constant moves them.
    const { trees, exactClass, sequences, sampledSequences, legal, fixtureTrees } = generatedRun();
    const fixtureEntries = fixtureTrees.reduce((total, tree) => total + tree.incomplete.length, 0);
    assert.deepEqual({ trees, exactClass, sequences, sampledSequences, legal, fixtureEntries }, EXPECTED_RUN);
  });

  describe("the suite's mechanics", () => {
    const { m, p, pv, named } = grammar;

    test("the enumerator yields every tree of a small size, counted by hand", () => {
      // One shape of one node; seven unary nodes over it; at three nodes the
      // seven unary nodes over each of the seven two-node shapes, and seq,
      // choice, bag and conditional over two leaves.
      assert.deepEqual(
        [1, 2, 3].map((n) => grammar.shapesOfSize(n).length),
        [1, 7, 53]
      );
      // With the modifier leaf alone: one tree per shape of one leaf, and two
      // per shape of two leaves (the leaves share their word or do not).
      const counts = [1, 2, 3].map((n) => grammar.enumerateTrees(n, n, ["mod"]).length);
      assert.deepEqual(counts, [1, 7, 49 + 4 * 2]);
      // Every leaf kind fills the one-node shape; a repeat around a parameter
      // declaring `optionalValue` is refused, as registration refuses it.
      assert.equal(grammar.enumerateTrees(1, 1, grammar.allLeafKinds).length, 10);
      assert.equal(grammar.enumerateTrees(2, 2, grammar.allLeafKinds).length, 7 * 10 - 4);
    });

    test("the enumerator gives a conditional each name it may take", () => {
      // seq(leaf, conditional(leaf)): the conditional names the first leaf or
      // nothing; it may not name the seq, itself, or its own leaf.
      const trees = grammar.enumerateTrees(4, 4, ["mod"]).map((tree) => grammar.printSpec(tree.spec));
      assert.ok(trees.includes('seq(named("n1", m("A")), conditional("n1", m("B")))'));
      assert.ok(trees.includes('seq(m("A"), conditional("none", m("B")))'));
      assert.ok(!trees.some((text) => text.startsWith('named("n1", seq(') && text.includes('conditional("n1"')));
    });

    test("dedupe keeps one tree per class of trees equal up to renaming", () => {
      const key = grammar.canonicalKey;
      assert.equal(key(grammar.m("B")), key(m("A")));
      assert.equal(key({ type: "bag", items: [m("B"), m("A")] }), key({ type: "bag", items: [m("A"), m("B")] }));
      assert.notEqual(key({ type: "bag", items: [m("A"), m("A")] }), key({ type: "bag", items: [m("A"), m("B")] }));
      const renamed = {
        type: "seq" as const,
        items: [named("x", m("A")), { type: "conditional" as const, condition: "x", then: m("B") }],
      };
      const canonical = {
        type: "seq" as const,
        items: [named("n1", m("A")), { type: "conditional" as const, condition: "n1", then: m("B") }],
      };
      assert.equal(key(renamed), key(canonical));
      const keys = grammar.enumerateTrees(1, 3, grammar.allLeafKinds).map((tree) => key(tree.spec));
      assert.equal(new Set(keys).size, keys.length);
    });

    test("the wide sample holds a choice of one option and both wider value leaves", () => {
      const wide = grammar.sampleTrees(
        kWideSeed,
        kWideTrees,
        kWideMinSize,
        kWideMaxSize,
        kSampledShare,
        grammar.wideLeafKinds,
        true
      );
      const oneOption = (spec: Parameters<typeof grammar.children>[0]): boolean =>
        (spec.type === "choice" && spec.options.length === 1) || grammar.children(spec).some(oneOption);
      const printed = wide.map((tree) => grammar.printSpec(tree.spec));
      assert.ok(wide.some((tree) => oneOption(tree.spec)));
      assert.ok(printed.some((text) => text.includes('"anon.boolean"')));
      assert.ok(printed.some((text) => text.includes('"anon.Spot"')));
    });

    test("the tree sample is fixed by its seed and stays within its sizes", () => {
      const sample = (seed: number) =>
        grammar
          .sampleTrees(seed, 30, kSampledMinSize, kSampledMaxSize, kSampledShare)
          .map((t) => grammar.printSpec(t.spec));
      assert.deepEqual(sample(5), sample(5));
      assert.notDeepEqual(sample(5), sample(6));
      for (const tree of grammar.sampleTrees(5, 30, kSampledMinSize, kSampledMaxSize, kSampledShare)) {
        assert.ok(tree.size >= kSampledMinSize && tree.size <= kSampledMaxSize, grammar.printSpec(tree.spec));
      }
    });

    test("a wrong parser result of each kind is classified as that kind", () => {
      const argA = m("A");
      const argP = p("P");
      const spec = {
        type: "bag" as const,
        items: [argA, { type: "optional" as const, item: pv("V") }, { type: "optional" as const, item: argP }],
      };
      const alphabet = grammar.alphabetOf(spec);
      const slotsOf = harness.slotsOf(harness.mkCall(spec).action.callDef);
      const kindOf = (text: string, outcome: Parameters<typeof grammar.classify>[1]) => {
        const sequence = grammar.symbols(alphabet, text);
        return grammar.classify(grammar.referenceVerdict(spec, sequence, harness.types), outcome, sequence, slotsOf);
      };
      const slotA = slotsOf(argA)[0];
      const slotP = slotsOf(argP)[0];
      // A turned-away word is no expression: that is its one report (B7).
      const turnedAway = (at: number) => [{ code: 1008, from: at, to: at + 1 }];
      // "A" is legal, A filling its own slot.
      assert.equal(kindOf("A", { clean: true, consumed: 1, fills: [[0, slotA]], diags: [] }), undefined);
      assert.equal(kindOf("A", { clean: true, consumed: 1, fills: [[0, slotP]], diags: [] }), "wrong-binding");
      assert.equal(kindOf("A", { clean: false, consumed: 1, fills: [[0, slotA]], diags: turnedAway(0) }), "refuses");
      // "A A" turns the second A away.
      const fills: [number, number][] = [[0, slotA]];
      assert.equal(kindOf("A A", { clean: false, consumed: 1, fills, diags: turnedAway(1) }), undefined);
      assert.equal(kindOf("A A", { clean: true, consumed: 2, fills, diags: [] }), "accepts-illegal");
      assert.equal(kindOf("A A", { clean: false, consumed: 2, fills, diags: turnedAway(2) }), "overconsumes");
      assert.equal(kindOf("A A", { clean: false, consumed: 0, fills: [], diags: turnedAway(0) }), "stops-early");
      assert.equal(
        kindOf("A A", { clean: false, consumed: 1, fills, diags: [{ code: 1005, from: -1, to: 1 }] }),
        "unreported"
      );
      // The word reported as an unexpected expression as well is a second report of one problem.
      assert.equal(
        kindOf("A A", { clean: false, consumed: 1, fills, diags: [{ code: 1003, from: 1, to: 2 }, ...turnedAway(1)] }),
        "wrong-diagnostic"
      );
      assert.equal(
        kindOf("A A", { clean: false, consumed: 1, fills, diags: [{ code: 1005, from: -1, to: 1 }, ...turnedAway(1)] }),
        "reports-incomplete"
      );
      // "A P" leaves P's value missing: consumed and bound, and reported on P.
      const lone: [number, number][] = [
        [0, slotA],
        [1, slotP],
      ];
      assert.equal(
        kindOf("A P", { clean: false, consumed: 2, fills: lone, diags: [{ code: 1007, from: 1, to: 2 }] }),
        undefined
      );
      assert.equal(
        kindOf("A P", { clean: false, consumed: 2, fills: lone, diags: [{ code: 1005, from: -1, to: 2 }] }),
        "reports-incomplete"
      );
      assert.equal(
        kindOf("A P", { clean: false, consumed: 2, fills: lone, diags: [{ code: 1003, from: 1, to: 2 }] }),
        "wrong-diagnostic"
      );
    });

    test("a planted unlisted mismatch and a planted stale entry both fail the comparison", () => {
      const found = generatedRun().incomplete;
      const allowed = KNOWN_INCOMPLETENESS.flatMap((group) => group.entries);
      const planted = 'm("A") | refuses | A';
      assert.deepEqual(grammar.diffAllowlist([...found, planted], allowed), { unlisted: [planted], stale: [] });
      assert.deepEqual(grammar.diffAllowlist(found.slice(1), allowed), { unlisted: [], stale: [found[0]] });
    });

    test("the fixture comparison fails on a planted change to one entry of a group, a missing group and a stale one", () => {
      const groups = fixtureGroups(generatedRun().fixtureTrees).filter((group) => group.entries.length > 0);
      const text = readFileSync(kFixturePath, "utf8");
      const changed = groups.map((group, k) =>
        k === 0 ? { ...group, entries: [...group.entries.slice(1), `${group.entries[0]} 1`] } : group
      );
      const failures = grammar.compareGroupFixture(changed, text, kFixtureOptions);
      assert.equal(failures.length, 1);
      assert.ok(failures[0].startsWith(`group ${groups[0].header} | ${groups[0].key}:`), failures[0]);
      assert.equal(grammar.compareGroupFixture(groups.slice(1), text, kFixtureOptions).length, 1);
      const planted = { key: 'seq(m("A"), m("B"))', header: "features: shared-tile", entries: ["x | refuses | A B"] };
      assert.equal(grammar.compareGroupFixture([...groups, planted], text, kFixtureOptions).length, 1);
    });

    test("the regeneration path writes the committed fixture byte for byte", () => {
      const groups = fixtureGroups(generatedRun().fixtureTrees);
      assert.equal(grammar.renderGroupFixture(kFixtureHeader, groups), readFileSync(kFixturePath, "utf8"));
    });

    test("each feature is found on a tree that has it, and none on a tree free of them", () => {
      const { mf, af, astr, anon } = grammar;
      const featuresOf = (spec: Parameters<typeof grammar.specFeatures>[0]) => grammar.specFeatures(spec);
      const clean = bag(optional(m("A")), optional(p("P")), repeated(m("B"), { max: 3 }), choice(anon(), m("C")));
      assert.deepEqual(featuresOf(clean), []);
      assert.deepEqual(featuresOf(repeated(seq(m("X"), repeated(m("A"))))), ["repeat-in-repeat"]);
      assert.deepEqual(featuresOf(repeated(seq(mf("A"), mf("B")), { min: 2 })), ["min-over-varying-item"]);
      // An item of one length splits into repetitions only one way, and a `min` of 1 is met by any repetition.
      assert.deepEqual(featuresOf(repeated(seq(m("A"), m("B")), { min: 2 })), []);
      assert.deepEqual(featuresOf(repeated(seq(mf("A"), mf("B")), { min: 1 })), []);
      assert.deepEqual(featuresOf(seq(optional(m("A")), m("A"))), ["shared-tile"]);
      assert.deepEqual(featuresOf(seq(anon(), astr())), ["shared-tile"]);
      // Options that take one token each: one match of the choice fills one of the two leaves.
      assert.deepEqual(featuresOf(choice(anon(), astr())), []);
      assert.deepEqual(featuresOf(choice(m("A"), seq(anon(), astr()))), ["shared-tile"]);
      // One typed leaf that a match of its option may leave unfilled or fill
      // again: a bare value is held to its tier wherever it stands, and no
      // other leaf takes it, so the leaf takes it or nothing does.
      assert.deepEqual(featuresOf(choice(seq(m("A"), optional(astr())), p("P"))), []);
      assert.deepEqual(featuresOf(choice(p("P"), repeated(astr()))), []);
      // The optional around the choice is not inside an option: the value fills it or nothing.
      assert.deepEqual(featuresOf(optional(choice(astr(), p("P")))), []);
      // A unit holds a leaf it may leave out before a leaf of the same tile, and
      // a leaf outside the unit takes that tile too: an option, an optional's
      // item, a repetition.
      assert.deepEqual(featuresOf(choice(seq(optional(m("A")), m("A")), m("A"))), [
        "shared-tile",
        "failed-unit-binds-later",
      ]);
      assert.deepEqual(featuresOf(seq(optional(seq(mf("A"), m("A"))), mf("A"))), [
        "shared-tile",
        "failed-unit-binds-later",
      ]);
      assert.deepEqual(featuresOf(seq(repeated(seq(af(), anon())), astr())), [
        "shared-tile",
        "failed-unit-binds-later",
      ]);
      // No leaf outside the unit takes the tile, or the leaf of the unit cannot be left out.
      assert.deepEqual(featuresOf(choice(seq(optional(m("A")), m("A")), m("B"))), ["shared-tile"]);
      assert.deepEqual(featuresOf(choice(seq(m("A"), m("A")), m("A"))), ["shared-tile"]);
      const demands = optional(seq(m("A"), named("n", optional(pv("P"))), conditional("n", p("Q"))));
      assert.deepEqual(featuresOf(demands), ["conditional-demands-after-optional"]);
      assert.deepEqual(
        featuresOf(optional(seq(m("A"), named("n", optional(pv("P"))), conditional("n", optional(p("Q")))))),
        []
      );
      // Inside the optional the named spec is required: a match that holds the
      // conditional holds the named spec's tile too.
      assert.deepEqual(featuresOf(optional(seq(m("A"), named("n", pv("P")), conditional("n", p("Q"))))), []);
      // The conditional and the spec it names are different items of the bag,
      // and no other unit holds both: a failing conditional drops no tile that
      // leaving the named spec out would keep.
      assert.deepEqual(featuresOf(bag(optional(named("n", m("L"))), conditional("n", p("P")))), []);
      assert.deepEqual(featuresOf(seq(named("n", m("L")), conditional("n", p("P")))), []);
      const emptyChoice = choice(repeated(m("A")), repeated(m("B")));
      assert.deepEqual(featuresOf(bag(seq(m("X"), emptyChoice), optional(p("P")))), [
        "empty-choice-before-continuation",
      ]);
      // Outside a bag item no continuation follows the option the choice took.
      assert.deepEqual(featuresOf(seq(m("X"), emptyChoice)), []);
      // With no seq beside it in the item, a first match through the choice
      // takes its tiles inside the choice, so the choice never matches empty.
      assert.deepEqual(featuresOf(bag(optional(emptyChoice), optional(p("P")))), []);
    });
  });
});

/** The counts `the budget` test pins: trees by origin (exhaustive, sampled, wide), size and kind, those in the exact class, sequences, legal sequences, and fixture entries. */
const EXPECTED_RUN = {
  trees: {
    "exhaustive 1 distinct": 10,
    "exhaustive 2 distinct": 66,
    "exhaustive 3 distinct": 786,
    "exhaustive 3 shared": 144,
    "exhaustive 4 distinct": 10218,
    "exhaustive 4 shared": 3072,
    "sampled 5 distinct": 71,
    "sampled 5 shared": 38,
    "sampled 6 distinct": 43,
    "sampled 6 shared": 53,
    "sampled 7 distinct": 55,
    "sampled 7 shared": 49,
    "sampled 8 distinct": 25,
    "sampled 8 shared": 67,
    "sampled 9 distinct": 25,
    "sampled 9 shared": 74,
    "wide 2 distinct": 17,
    "wide 3 distinct": 11,
    "wide 3 shared": 3,
    "wide 4 distinct": 26,
    "wide 4 shared": 15,
    "wide 5 distinct": 36,
    "wide 5 shared": 32,
    "wide 6 distinct": 36,
    "wide 6 shared": 36,
  },
  sequences: 1173304,
  sampledSequences: 226064,
  legal: 144321,
  exactClass: {
    "exhaustive 1 distinct": 10,
    "exhaustive 2 distinct": 66,
    "exhaustive 3 distinct": 642,
    "exhaustive 3 shared": 9,
    "exhaustive 4 distinct": 8270,
    "exhaustive 4 shared": 81,
    "sampled 5 distinct": 67,
    "sampled 5 shared": 2,
    "sampled 6 distinct": 41,
    "sampled 6 shared": 3,
    "sampled 7 distinct": 48,
    "sampled 7 shared": 1,
    "sampled 8 distinct": 20,
    "sampled 8 shared": 5,
    "sampled 9 distinct": 22,
    "wide 2 distinct": 17,
    "wide 3 distinct": 11,
    "wide 3 shared": 1,
    "wide 4 distinct": 25,
    "wide 4 shared": 1,
    "wide 5 distinct": 36,
    "wide 5 shared": 2,
    "wide 6 distinct": 29,
    "wide 6 shared": 4,
  },
  fixtureEntries: 23938,
};

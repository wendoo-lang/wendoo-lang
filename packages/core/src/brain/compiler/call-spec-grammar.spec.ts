/**
 * Call-spec grammar conformance on named cases -- checks the parser against
 * the reference matcher of `@wendoo/core/brain/compiler/__test__`, whose
 * header states the rules it is written from (B1 to B9, lone parameter words,
 * typed bare values) and how it reads them. For each call spec in
 * `GRAMMAR_CASES`, every tile sequence up to a length over that spec's own
 * words and values, and a seeded sample of longer sequences, is parsed after
 * the call's tile and compared with the reference. The parser's side of the
 * same rules is described in `docs/devs/call-spec-matching.md`; generated
 * trees are checked in `call-spec-grammar-generated.spec.ts`.
 *
 * The universe is small and exact: modifiers, parameters each followed by one
 * number value or lone, and bare values filling anonymous leaves. A
 * `conditional` appears only with a named spec it names. The cases of
 * `NAMED_CALL_SPECS` are compared in core's environment, whose number, string
 * and boolean convert in every direction; the cases of `TYPED_CALL_SPECS` in
 * the usage corpus's, where no conversion reaches or leaves a struct type, so
 * a value's converted tier differs from its last one, over the bare values of
 * the types each case lists, and where the registry resolves an alias name to
 * `Seat`.
 *
 * Soundness (the parser accepts only what the rules allow, binds as the
 * preferred reading binds, and reports what the rules report) holds with no
 * exception, over the exhaustive sequences and the sample alike. Completeness
 * (the parser accepts everything the rules allow) holds on the exhaustive
 * sequences except for the listed mismatches: the shortest form of each in
 * `KNOWN_INCOMPLETENESS` under its cause, and every sequence that extends one
 * in the fixture file `__fixtures__/call-spec-grammar-incompleteness.txt`,
 * which holds per case its name, its features, the count of its entries by
 * kind and a hash of its sorted entries (`grammar.compareGroupFixture`), both
 * exact. Run the spec with `WENDOO_REGENERATE_GOLDENS=1` to rewrite the
 * fixture from the run; the run then writes every entry, grouped by case, to
 * `__fixtures__/call-spec-grammar-incompleteness.listing.tmp`, a path git
 * ignores.
 */

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  type __test__GrammarHarness,
  type __test__GrammarSymbol,
  type __test__GrammarVerdict,
  type __test__ParserOutcome,
  __test__usageCorpus as corpus,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";
import { type BrainActionCallSpec, bag, choice, optional, seq } from "@wendoo/core/runtime";

import { kSeatAlias, NAMED_CALL_SPECS, TYPED_CALL_SPECS } from "./__fixtures__/call-spec-grammar-cases";

type GrammarSymbol = __test__GrammarSymbol;
type GrammarVerdict = __test__GrammarVerdict;
type ParserOutcome = __test__ParserOutcome;

const { show } = grammar;

// ---- The specs under test ----

/**
 * One call spec under test: its name, its spec, the alphabet of its sequences,
 * the longest sequence, and whether it is compared in the usage corpus's
 * environment (`typed`) rather than core's.
 */
type GrammarCase = {
  name: string;
  spec: BrainActionCallSpec;
  alphabet: GrammarSymbol[];
  maxLength: number;
  typed: boolean;
};

/**
 * The most sequences a case enumerates, and the longest sequence it
 * enumerates; each case takes the longest length within both.
 */
const kSequenceBudget = 8000;
const kMaxLength = 7;

/**
 * A case of `spec`: over its sequence alphabet, or, given `values`, over its
 * words and a bare value of each type `values` names.
 */
function grammarCase(name: string, spec: BrainActionCallSpec, values?: readonly string[]): GrammarCase {
  const alphabet =
    values === undefined
      ? grammar.sequenceAlphabet(spec)
      : [...grammar.alphabetOf(spec).filter((symbol) => symbol.kind !== "value"), ...values.map(grammar.valueSymbol)];
  const maxLength = grammar.lengthWithin(alphabet, kSequenceBudget, kMaxLength);
  return { name, spec, alphabet, maxLength, typed: values !== undefined };
}

const GRAMMAR_CASES: readonly GrammarCase[] = [
  ...NAMED_CALL_SPECS.map(({ name, spec }) => grammarCase(name, spec)),
  ...TYPED_CALL_SPECS.map(({ name, spec, values }) => grammarCase(name, spec, values)),
];

/** The fixture of the listed mismatches' extensions, its full listing, and the variable that rewrites both. */
const kFixturePath = resolve(__dirname, "__fixtures__", "call-spec-grammar-incompleteness.txt");
const kListingPath = resolve(__dirname, "__fixtures__", "call-spec-grammar-incompleteness.listing.tmp");
const kRegenerateVariable = "WENDOO_REGENERATE_GOLDENS";
const kFixtureOptions = {
  kindOf: grammar.entryKind,
  cap: 40,
  regenerate: `${kRegenerateVariable}=1 npx tsx --tsconfig tsconfig.node.json --test src/brain/compiler/call-spec-grammar.spec.ts`,
};

/** The header of the fixture and of its listing. */
const kFixtureHeader = [
  "Completeness mismatches of the named call specs whose sequence extends that",
  "of a shorter mismatch, one line per case as `features: <features> | <case> |",
  "<count by kind> | <hash of the sorted entries>`; an entry reads `<case> |",
  "<kind> | <sequence>`, and the shortest forms are listed by cause in",
  "`call-spec-grammar.spec.ts`. The spec compares this file exactly; run it",
  `with ${kRegenerateVariable}=1 to rewrite it and the full listing beside it.`,
];

/** The fixture groups of `entries`: one per case, under the features of its spec. */
const fixtureGroups = (entries: readonly string[]) =>
  GRAMMAR_CASES.map((grammarCase) => ({
    key: grammarCase.name,
    header: `features: ${grammar.specFeatures(grammarCase.spec).join(", ")}`,
    entries: entries.filter((entry) => entry.startsWith(`${grammarCase.name} | `)),
  }));

/** The sequences the table enumerates under `kSequenceBudget` and `kMaxLength`. */
const EXPECTED_EXHAUSTIVE = 424551;

/**
 * The shortest form of every completeness mismatch the exhaustive comparison
 * finds, grouped by cause. An entry reads `<case> | <kind> | <sequence>`; a
 * mismatch whose sequence extends that of a shorter one is in the fixture
 * file. The list is exact: a mismatch it does not hold fails, and so does an
 * entry no mismatch matches.
 */
const KNOWN_INCOMPLETENESS: readonly { why: string; entries: readonly string[] }[] = [
  {
    why: "A bag item's repeat takes every word it accepts, up to its `max`, before a later item is tried, and the bag does not backtrack into an earlier item's match, so a word a later item's first match needs is taken by the repeat. The preference for a match that satisfies its `min` does not help here: the repeat's greedy match satisfies it.",
    entries: [
      "repeat beside a seq sharing its first word | refuses | A B",
      "repeat beside a seq sharing its first word | refuses | A A B",
      "optional min-2 repeat beside an optional seq | stops-early | A A B",
      "optional min-2 repeat beside an optional seq | refuses | A A A B",
    ],
  },
  {
    why: "A choice entered with no tile records its first option that matches empty, so a later continuation reaches only the repeats of that option, where the grammar leaves the option open.",
    entries: [
      "choice of repeats after a word in a seq | stops-early | X P B",
      "choice of repeats after a word in a seq | refuses | X P 1 B",
    ],
  },
  {
    why: "A bag step takes an item, and a choice an option, whose first match meets its `min` before one that leaves a `min` pending. When the match it takes holds the word a pending repeat needed, the repeat's later word cannot raise it to its `min`: the pending repeat either never had a first match, so the later word is its first match and stays below the `min`, or lies in the option the choice did not take. The parser does not go back to take the other item or option.",
    entries: [
      "optional choice of a min-2 repeat or its word | refuses | A X A",
      "min-2 repeat beside a max-1 repeat of its word | refuses | A X A",
      "min-2 repeat beside an optional of its word | refuses | A X A",
    ],
  },
  {
    why: "An argument declared `required: false` takes the bare value it accepts, and the parser does not go back to leave it to a later required argument that accepts the same value. The option holding both is the only one whose anonymous arguments take a number, so the value goes to no other option and the call is incomplete, where the rules leave the first argument empty and fill the second.",
    entries: ["typed choice whose later option holds a bare value not required before a required one | refuses | 1"],
  },
  {
    why: "A choice takes the first option that matches, here the string argument taking a boolean, a type no anonymous argument of the choice takes, and the parser does not go back to the later option when the tile after the choice is turned away. The later option holds two anonymous arguments, a tile that can fill more than one argument leaf.",
    entries: [
      "typed choice whose later option holds a bare value not required before a required one | refuses | yes 1",
      "typed choice whose later option holds a bare value not required before a required one | refuses | yes yes",
    ],
  },
  {
    why: "A boolean, a type no anonymous argument of the choice takes, lies in its converted tier, which holds both repeats: the number repeat, the first the grammar reaches, takes it and ends before a string, whose tier is the string repeat alone. The parser takes that option and does not go back to give the boolean, with the string, to the string repeat, as the rules do. The item cannot continue right after its own first match, and a continuation after X keeps the number repeat's option and holds the string to its tier, so the string is turned away. The boolean is a tile that can fill more than one argument leaf.",
    entries: [
      'continued repeat of a typed option holds a value to its tier | refuses | yes "s"',
      'continued repeat of a typed option holds a value to its tier | refuses | X yes "s"',
      'continued repeat of a typed option holds a value to its tier | refuses | yes X "s"',
      'continued repeat of a typed option holds a value to its tier | refuses | yes yes "s"',
      'continued repeat of a typed option holds a value to its tier | refuses | X yes yes "s"',
      'continued repeat of a typed option holds a value to its tier | refuses | yes X yes "s"',
      'continued repeat of a typed option holds a value to its tier | refuses | yes yes X "s"',
    ],
  },
  {
    why: "The outermost choice decides the tiers. A boolean lies in its converted tier, the string and the number arguments, and a Piece, which no conversion leaves, in its last tier, every argument: the bag reaches the inner choice first, which takes the value in its string or Seat argument. A later string or Seat, whose tier is its own argument alone, then finds that argument filled or in the option the inner choice did not take, and the parser does not go back. The rules give the first value the number argument. The value is a tile that can fill more than one argument leaf.",
    entries: [
      'nested typed choices whose inner and outer tiers differ | refuses | yes "s"',
      "nested typed choices whose inner and outer tiers differ | refuses | yes <Seat>",
      'nested typed choices whose inner and outer tiers differ | refuses | <Piece> "s"',
      "nested typed choices whose inner and outer tiers differ | refuses | <Piece> <Seat>",
    ],
  },
  {
    why: "An earlier option holds a leaf it may leave out, an optional or an argument declared `required: false`, before a leaf that takes the same tile. The first leaf takes the tile, the option then fails for want of it, and the parser does not go back into the option to leave the leaf out: the next option takes the tile. The call is accepted, bound as that later reading, where the rules' preferred reading leaves the leaf out and binds the earlier option.",
    entries: [
      "earlier option needs the word its optional took | binds-later | A",
      "earlier option needs the value its argument not required took | binds-later | 1",
      'earlier option needs the value its argument not required took | binds-later | "s"',
      "earlier option needs the value its argument not required took, of a struct | binds-later | <Piece>",
    ],
  },
  {
    why: "A conditional whose `then` branch needs a tile shares the outer bag's item with the spec it names, a repeat that may take no tile: the repeat takes A and records the name, the nested bag's conditional then needs B, and the whole first match fails, where the rules leave A out of the first match and let it continue the repeat later. The parser does not go back to take fewer repetitions.",
    entries: [
      "nested bag judged where its first match ends | stops-early | C A",
      "nested bag judged where its first match ends | stops-early | X C A",
    ],
  },
];

// ---- The tests ----

/** The seed of the sample, and the number of sampled sequences per spec: a case's own and its widened one. */
const kSampleSeed = 20261207;
const kSamplesPerCase = 700;
/** The sampled lengths: past every case's exhaustive length. */
const kSampleMin = 8;
const kSampleMax = 12;
/** The least share of sampled sequences the reference finds legal. */
const kLegalShare = 0.06;

describe("call-spec grammar conformance", () => {
  let services: BrainServices;
  let harness: __test__GrammarHarness;
  let typedHarness: __test__GrammarHarness;
  /** The harness a case is compared on: the usage corpus's environment for a typed case, else core's. */
  const harnessOf = (grammarCase: GrammarCase): __test__GrammarHarness => (grammarCase.typed ? typedHarness : harness);

  before(() => {
    services = __test__createBrainServices();
    harness = grammar.createHarness(services);
    const typedServices = createWendooEnvironment({ modules: [coreModule(), corpus.module()] }).brainServices;
    typedServices.runtime.types.addTypeNameAlias(kSeatAlias, corpus.typeIdOf("Seat"));
    typedHarness = grammar.createHarness(typedServices, { firstFnId: 9000 });
  });

  type ExhaustiveRun = {
    entries: string[];
    extended: string[];
    compared: number;
    typeDisagreements: string[];
    nodeMismatches: string[];
  };
  let exhaustiveRun: ExhaustiveRun | undefined;
  /**
   * Every mismatch over every case's exhaustive sequences, as allowlist
   * entries: the shortest forms and every soundness mismatch in `entries`, the
   * completeness mismatches that extend one in `extended`; and every bare
   * value whose type at parse differs from its inferred type
   * (`harness.typeDisagreements`); and every mismatch between a sequence's
   * error nodes and its diagnostics (`harness.errorNodeMismatches`).
   */
  const runExhaustive = (): ExhaustiveRun => {
    if (exhaustiveRun) return exhaustiveRun;
    const entries: string[] = [];
    const extended: string[] = [];
    const typeDisagreements: string[] = [];
    const nodeMismatches: string[] = [];
    let compared = 0;
    for (const grammarCase of GRAMMAR_CASES) {
      const caseHarness = harnessOf(grammarCase);
      const call = caseHarness.mkCall(grammarCase.spec);
      const sequences = grammar.enumerateSequences(grammarCase.alphabet, grammarCase.maxLength);
      const result = grammar.compareSequences(caseHarness, call, grammarCase.spec, sequences, grammarCase.name);
      const extensions = new Set(result.extensions);
      entries.push(...result.entries.filter((entry) => !extensions.has(entry)));
      extended.push(...result.extensions);
      compared += result.compared;
      for (const sequence of sequences) {
        const tiles = [call, ...sequence.map(caseHarness.tileOf)];
        for (const found of caseHarness.typeDisagreements(tiles)) {
          typeDisagreements.push(`${grammarCase.name} | ${grammar.show(sequence)} | ${found}`);
        }
        for (const found of caseHarness.errorNodeMismatches(tiles)) {
          nodeMismatches.push(`${grammarCase.name} | ${grammar.show(sequence)} | ${found}`);
        }
      }
    }
    exhaustiveRun = { entries, extended, compared, typeDisagreements, nodeMismatches };
    return exhaustiveRun;
  };

  test("the parser agrees with the reference on every generated sequence, but for the listed incompleteness", () => {
    const { entries, compared } = runExhaustive();
    assert.ok(compared > 0);
    assert.deepEqual(
      entries.filter(grammar.isSoundnessEntry),
      [],
      "the parser accepts, binds, consumes and reports only as the rules do"
    );
    const allowed = KNOWN_INCOMPLETENESS.flatMap((group) => group.entries);
    const incomplete = entries.filter((entry) => !grammar.isSoundnessEntry(entry));
    assert.deepEqual(grammar.diffAllowlist(incomplete, allowed), { unlisted: [], stale: [] });
  });

  test("every bare value of every case's sequences has at parse the type type inference gives it", () => {
    // The parser and type checking read one typing rule (`valueTypeOf`); a
    // bare value here is one literal or variable tile.
    assert.deepEqual(runExhaustive().typeDisagreements.slice(0, 20), []);
  });

  test("every error node of every case's sequences has its one diagnostic, and every diagnostic of an error node's code but a lone parameter word's has its node", () => {
    // The parser derives the diagnostic of an error node from the tree, so a
    // node and its diagnostic come and go together.
    assert.deepEqual(runExhaustive().nodeMismatches.slice(0, 20), []);
  });

  test("the extensions of the listed incompleteness are the fixture's, exactly", () => {
    const { extended } = runExhaustive();
    const groups = fixtureGroups(extended);
    if (process.env[kRegenerateVariable] === "1") {
      writeFileSync(kFixturePath, grammar.renderGroupFixture(kFixtureHeader, groups));
      writeFileSync(kListingPath, grammar.renderGroupListing(kFixtureHeader, groups));
    }
    assert.equal(groups.flatMap((group) => group.entries).length, extended.length, "every entry names its case");
    const failures = grammar.compareGroupFixture(groups, readFileSync(kFixturePath, "utf8"), kFixtureOptions);
    assert.deepEqual(failures, [], failures.join("\n\n"));
    assert.equal(grammar.renderGroupFixture(kFixtureHeader, groups), readFileSync(kFixturePath, "utf8"));
  });

  test("the fixture comparison fails on a planted change to one entry of a case", () => {
    const groups = fixtureGroups(runExhaustive().extended).filter((group) => group.entries.length > 0);
    const changed = groups.map((group, k) =>
      k === 0 ? { ...group, entries: [...group.entries.slice(1), `${group.entries[0]} A`] } : group
    );
    const failures = grammar.compareGroupFixture(changed, readFileSync(kFixturePath, "utf8"), kFixtureOptions);
    assert.equal(failures.length, 1);
    assert.ok(failures[0].startsWith(`group ${groups[0].header} | ${groups[0].key}:`), failures[0]);
  });

  test("every case with a listed incompleteness has a feature that lets ordered matching stop short", () => {
    // A case with none of the features of `grammar.specFeatures` is in the
    // exact class, where the parser accepts exactly what the rules allow.
    const listed = [...KNOWN_INCOMPLETENESS.flatMap((group) => group.entries), ...runExhaustive().extended];
    for (const entry of listed) {
      const name = entry.slice(0, entry.indexOf(" | "));
      const grammarCase = GRAMMAR_CASES.find((c) => c.name === name);
      assert.ok(grammarCase, name);
      assert.notDeepEqual(grammar.specFeatures(grammarCase.spec), [], name);
    }
  });

  test("the parser is sound on a seeded sample of longer sequences, a fair share of them legal", () => {
    const unsound: string[] = [];
    let compared = 0;
    let legal = 0;
    for (const [k, grammarCase] of GRAMMAR_CASES.entries()) {
      const wide = grammar.widened(grammarCase.spec);
      const specs = wide ? [grammarCase.spec, wide] : [grammarCase.spec];
      for (const [w, spec] of specs.entries()) {
        const label = w === 0 ? grammarCase.name : `${grammarCase.name} (widened)`;
        const seed = kSampleSeed + 2 * k + w;
        const sequences = grammar.sampleSequences(
          spec,
          grammarCase.alphabet,
          seed,
          kSamplesPerCase,
          kSampleMin,
          kSampleMax
        );
        const caseHarness = harnessOf(grammarCase);
        const result = grammar.compareSequences(caseHarness, caseHarness.mkCall(spec), spec, sequences, label);
        unsound.push(...result.entries.filter(grammar.isSoundnessEntry));
        compared += result.compared;
        legal += result.legal;
      }
    }
    assert.deepEqual(unsound, [], "the parser accepts, binds, consumes and reports only as the rules do");
    assert.ok(compared >= GRAMMAR_CASES.length * kSamplesPerCase * 0.9, `${compared} sequences sampled`);
    assert.ok(legal >= compared * kLegalShare, `${legal} of ${compared} sampled sequences are legal`);
  });

  test("the budget: lengths, sample sizes and the seed are as stated", () => {
    // The exhaustive count these constants give, measured on this table; a
    // change to the table or to a constant moves it.
    let exhaustive = 0;
    for (const grammarCase of GRAMMAR_CASES) {
      exhaustive += grammar.enumerateSequences(grammarCase.alphabet, grammarCase.maxLength).length;
    }
    assert.deepEqual(
      { cases: GRAMMAR_CASES.length, exhaustive, kSequenceBudget, kMaxLength, kSampleSeed, kSamplesPerCase },
      {
        cases: GRAMMAR_CASES.length,
        exhaustive: EXPECTED_EXHAUSTIVE,
        kSequenceBudget: 8000,
        kMaxLength: 7,
        kSampleSeed: 20261207,
        kSamplesPerCase: 700,
      }
    );
  });

  describe("the suite's mechanics", () => {
    const grammarNamed = (name: string): GrammarCase => GRAMMAR_CASES.find((c) => c.name === name)!;
    const verdictOf = (name: string, text: string): GrammarVerdict =>
      grammar.referenceVerdict(
        grammarNamed(name).spec,
        grammar.symbols(grammarNamed(name).alphabet, text),
        harnessOf(grammarNamed(name)).types
      );
    /** Where the reference stops on `text`: legal, or the first tile it does not consume and whether it is incomplete. */
    const stopOf = (name: string, text: string) => {
      const verdict = verdictOf(name, text);
      return verdict.legal
        ? { legal: true }
        : { legal: false, at: verdict.firstUnconsumed, incomplete: verdict.incomplete };
    };
    /** Where the reference stops on an illegal sequence. */
    const illegal = (at: number, incomplete: boolean) => ({ legal: false, at, incomplete });
    /** The tile indexes each legal binding of `text` fills, in order. */
    const fillsOf = (name: string, text: string): number[][] => {
      const verdict = verdictOf(name, text);
      assert.ok(verdict.legal, text);
      return verdict.bindings.map((b) => b.fills.map(([at]) => at));
    };

    test("the reference rejects the other option after a choice's first match", () => {
      assert.deepEqual(stopOf("speed choice of repeats", "B A"), illegal(1, false));
    });

    test("the reference rejects a repetition past max and accepts a continuation", () => {
      assert.deepEqual(stopOf("speed choice of repeats", "A A A A"), illegal(3, false));
      assert.deepEqual(fillsOf("speed choice of repeats", "A P 1 A"), [[0, 1, 3]]);
    });

    test("the reference reports an unmet min in a bag as consuming every tile, the call incomplete", () => {
      assert.deepEqual(stopOf("repeat with min 2", "A"), illegal(1, true));
    });

    test("the reference does not continue an item right after its own match", () => {
      // `seq(repeated(A), repeated(B))` holds its order: A after B continues
      // the item right after its own first match, which B2 forbids.
      assert.deepEqual(stopOf("two repeats in one seq item", "B A"), illegal(1, false));
      assert.deepEqual(stopOf("two repeats in one seq item", "A B A B"), illegal(2, false));
      assert.ok(verdictOf("two repeats in one seq item", "A B P 1 A").legal);
      assert.ok(verdictOf("two repeats in one seq item", "A P 1 B").legal);
    });

    test("the reference opens a conditional only on a named spec that consumed a tile", () => {
      assert.deepEqual(stopOf("conditional on a named choice of repeats", "P 1"), illegal(0, false));
      assert.ok(verdictOf("conditional on a named choice of repeats", "Q P 1").legal);
      assert.ok(verdictOf("conditional on a named bare value that may be absent", "X Y").legal);
      assert.deepEqual(stopOf("conditional on a named bare value that may be absent", "X B"), illegal(1, false));
    });

    test("the reference requires of an unmatched conditional what the branch its condition picks requires", () => {
      // With no L the conditional has no else and matches with no tile; with L
      // its then branch needs P, so L alone consumes every tile and is incomplete.
      const then = "conditional bag item with a required then";
      assert.deepEqual(fillsOf(then, ""), [[]]);
      assert.deepEqual(stopOf(then, "L"), illegal(1, true));
      assert.ok(verdictOf(then, "L P 1").legal);
      assert.deepEqual(stopOf(then, "P 1"), illegal(0, false));
      // The else branch needs N where V is not placed, the then branch E where it is.
      const each = "conditional bag item with a required word in each branch";
      assert.deepEqual(stopOf(each, ""), illegal(0, true));
      assert.ok(verdictOf(each, "N").legal);
      assert.deepEqual(stopOf(each, "V 1"), illegal(2, true));
      assert.ok(verdictOf(each, "V 1 E").legal);
      assert.deepEqual(stopOf(each, "V 1 N"), illegal(2, true));
    });

    test("the reference keeps the branch a conditional matched with a tile", () => {
      // N matches the else branch before V records its name; the call is
      // complete, and E after V finds no branch to fill.
      const each = "conditional bag item with a required word in each branch";
      assert.ok(verdictOf(each, "N V 1").legal);
      assert.deepEqual(stopOf(each, "N V 1 E"), illegal(3, false));
    });

    test("the reference reads an argument declared not required as an optional around it", () => {
      const inSeq = "arguments declared not required in a seq";
      assert.deepEqual(fillsOf(inSeq, "B"), [[0]]);
      assert.deepEqual(fillsOf(inSeq, "A B"), [[0, 1]]);
      assert.deepEqual(fillsOf(inSeq, "1 B"), [[0, 1]]);
      assert.deepEqual(fillsOf(inSeq, "A P 1 1 B"), [[0, 1, 3, 4]]);
      // The seq keeps its order, and B stays required.
      assert.deepEqual(stopOf(inSeq, "B A"), illegal(1, false));
      assert.deepEqual(stopOf(inSeq, "P 1 A B"), illegal(2, true));
      assert.deepEqual(stopOf(inSeq, "A"), illegal(1, true));
    });

    test("an incomplete match consumes along the spine only", () => {
      // The repeat at the gap of a top-level seq holds its repetitions, and
      // nothing after the gap is consumed.
      assert.deepEqual(stopOf("top-level seq with a min-2 repeat", "X P 1"), illegal(1, true));
      assert.deepEqual(stopOf("top-level seq with a min-2 repeat", "X A P 1"), illegal(2, true));
      // An incomplete bag inside an optional does not match.
      assert.deepEqual(stopOf("required bag in an optional", "A"), illegal(0, false));
    });

    test("the reference binds a lone word, legal only where its parameter declares optionalValue", () => {
      const lone = "lone words of parameters with and without optionalValue";
      // V declares optionalValue: its lone word completes the argument.
      assert.deepEqual(fillsOf(lone, "V"), [[0]]);
      assert.deepEqual(fillsOf(lone, "V P 1"), [[0, 1]]);
      // P does not: its lone word is consumed and bound, and reported.
      const verdict = verdictOf(lone, "P V");
      assert.equal(verdict.legal, false);
      assert.deepEqual(
        verdict.bindings.map((b) => [b.fills.map(([at]) => at), b.missingValues]),
        [[[0, 1], [0]]]
      );
    });

    test("the reference gives a bare value the option of its type, and any option when none takes its type", () => {
      const typed = "choice of bare values of two types";
      const optionOf = (text: string): number[] => {
        const verdict = verdictOf(typed, text);
        assert.ok(verdict.legal, text);
        return verdict.bindings.map((b) => [...b.choices.values()][0]);
      };
      assert.deepEqual(optionOf("1"), [0]);
      assert.deepEqual(optionOf('"s"'), [1]);
      // A boolean is a type no option takes, so it fills either option's
      // argument, each a legal binding, the earlier option preferred (O2).
      const boolean = grammar.referenceVerdict(
        grammarNamed(typed).spec,
        [grammar.valueSymbol("boolean")],
        harness.types
      );
      assert.ok(boolean.legal);
      assert.deepEqual(
        boolean.bindings.map((b) => [...b.choices.values()][0]),
        [0, 1]
      );
    });

    test("the reference lists the preferred reading first", () => {
      const { anon, astr, af } = grammar;
      /** The fills of each legal binding of `text`, as `<tile>@<occurrence>`, in the reference's order. */
      const readings = (spec: BrainActionCallSpec, text: string): string[] => {
        const verdict = grammar.referenceVerdict(
          spec,
          grammar.symbols(grammar.sequenceAlphabet(spec), text),
          harness.types
        );
        assert.ok(verdict.legal, text);
        return verdict.bindings.map((b) => b.fills.map(([at, occurrence]) => `${at}@${occurrence}`).join(" "));
      };
      // A boolean is a type neither option takes, so either option may take
      // it; the earlier option is preferred (the choice is occurrence 0).
      assert.deepEqual(readings(choice(astr(), anon()), "yes"), ["0@1", "0@2"]);
      // An optional is entered before it is skipped: the first optional takes the value.
      assert.deepEqual(readings(seq(optional(anon()), optional(anon())), "1"), ["0@2", "0@4"]);
      // At a bag step the first item in declaration order takes the tile.
      assert.deepEqual(readings(bag(af(), af()), "1"), ["0@1", "0@2"]);
    });

    test("an anonymous argument whose tile id names no type takes a value of every type", () => {
      /** The option index of the choice in each legal binding of `text`, the preferred first. */
      const optionsOf = (name: string, text: string): number[] => {
        const alphabet = [...grammarNamed(name).alphabet, ...Object.values(grammar.values)];
        const verdict = grammar.referenceVerdict(
          grammarNamed(name).spec,
          grammar.symbols(alphabet, text),
          harness.types
        );
        assert.ok(verdict.legal, text);
        return verdict.bindings.map((b) => [...b.choices.values()][0]);
      };
      // A value goes to the first option whose anonymous argument takes its
      // type, and the untyped argument takes every type.
      const numberFirst = "choice of a number argument and an untyped one";
      assert.deepEqual(optionsOf(numberFirst, "1"), [0, 1]);
      assert.deepEqual(optionsOf(numberFirst, '"s"'), [1]);
      assert.deepEqual(optionsOf(numberFirst, "yes"), [1]);
      const untypedFirst = "choice of an untyped argument and a number one";
      assert.deepEqual(optionsOf(untypedFirst, "1"), [0, 1]);
      assert.deepEqual(optionsOf(untypedFirst, '"s"'), [0]);
      assert.deepEqual(optionsOf(untypedFirst, "yes"), [0]);
      // A string takes the untyped argument's option alone, which needs A:
      // the number argument refuses it, as a type an argument of the choice
      // takes, and the call is incomplete before any tile.
      const inSeq = "untyped argument in a seq before a number option";
      assert.deepEqual(stopOf(inSeq, '"s"'), illegal(0, true));
      assert.deepEqual(optionsOf(inSeq, '"s" A'), [0]);
      assert.deepEqual(optionsOf(inSeq, "1"), [1]);
      const inBag = "choice of typed arguments and an untyped one in a bag";
      assert.deepEqual(optionsOf(inBag, "1"), [0, 2]);
      assert.deepEqual(optionsOf(inBag, '"s"'), [1, 2]);
      assert.deepEqual(optionsOf(inBag, "yes"), [2]);
    });

    test("the reference compares the types the names of a value and an argument resolve to", () => {
      /** The option of the choice in each legal binding of `text`, the preferred first. */
      const optionsOf = (name: string, text: string): number[] => {
        const verdict = verdictOf(name, text);
        assert.ok(verdict.legal, text);
        return verdict.bindings.map((b) => [...b.choices.values()][0]);
      };
      // A list of numbers is the type the second argument's name resolves to:
      // its exact tier is that argument alone.
      assert.deepEqual(optionsOf("choice of a number and a list of numbers", "<List<number:<number>>>"), [1]);
      // The alias resolves to `Seat`, the type of the value.
      assert.deepEqual(optionsOf("choice of a number and an alias of a struct", "<Seat>"), [1]);
      // No argument takes a Piece and no conversion reaches either from it: any argument.
      assert.deepEqual(optionsOf("choice of a number and an alias of a struct", "<Piece>"), [0, 1]);
    });

    test("the reference holds a value a continuation takes to its tier among the outermost choice's arguments", () => {
      const struct = "continued repeat of a number option beside a struct option";
      // The Seat's tier is the Seat argument alone, in the option not taken.
      assert.deepEqual(stopOf(struct, "1 X <Seat>"), illegal(2, false));
      // A boolean's tier is the number repeat, which a conversion reaches.
      assert.deepEqual(fillsOf(struct, "1 X yes"), [[0, 1, 2]]);
      // The outermost choice holds the Piece argument, so a choice inside the
      // continued repeat does not take the Piece.
      assert.deepEqual(
        stopOf("continued repeat of a typed choice beside a struct option", "1 X <Piece>"),
        illegal(2, false)
      );
    });

    test("an earlier option that fails after a leaf it may leave out took its tile binds a later reading", () => {
      /**
       * The rules' preferred reading of `text` (the option the choice takes,
       * and the occurrence each tile fills), the parser's fills of the same
       * call, and the kind the comparison gives the parser's outcome.
       */
      const bindingsOf = (name: string, text: string) => {
        const grammarCase = grammarNamed(name);
        const call = typedHarness.mkCall(grammarCase.spec);
        const sequence = grammar.symbols(grammarCase.alphabet, text);
        const verdict = verdictOf(name, text);
        assert.ok(verdict.legal, text);
        const outcome = typedHarness.outcome(call, sequence);
        const slotsOf = typedHarness.slotsOf(call.action.callDef);
        const occurrenceOf = (slot: number): number[] =>
          verdict.bindings.flatMap((b) => b.fills.filter(([, , arg]) => slotsOf(arg).includes(slot)).map(([, o]) => o));
        return {
          preferred: verdict.bindings[0].fills.map(([at, occurrence]) => `${at}@${occurrence}`),
          parser: outcome.fills.map(([at, slot]) => `${at}@${occurrenceOf(slot)[0]}`),
          kind: grammar.classify(verdict, outcome, sequence, slotsOf, true),
        };
      };
      // The rules leave the optional, or the argument not required, out and
      // fill the earlier option's second leaf (occurrence 4, or 3, of option
      // 0); the parser's leaf takes the tile, the option fails, and option 1
      // (the last occurrence) binds it.
      assert.deepEqual(bindingsOf("earlier option needs the word its optional took", "A"), {
        preferred: ["0@4"],
        parser: ["0@5"],
        kind: "binds-later",
      });
      assert.deepEqual(bindingsOf("earlier option needs the value its argument not required took", "1"), {
        preferred: ["0@3"],
        parser: ["0@4"],
        kind: "binds-later",
      });
      // A Piece lies in the last tier, every argument: the rules give it the
      // Seat argument of option 0, the parser the string argument of option 1.
      assert.deepEqual(
        bindingsOf("earlier option needs the value its argument not required took, of a struct", "<Piece>"),
        { preferred: ["0@3"], parser: ["0@4"], kind: "binds-later" }
      );
    });

    test("a conditional keeps the branch it took with no tile once the match around it took tiles", () => {
      // C starts the seq; A has not recorded n, so the conditional takes its
      // else branch with no tile and keeps it: D continues that repeat, and B,
      // of the then branch, is turned away.
      const kept = "conditional keeps an else branch matched with no tile";
      assert.deepEqual(stopOf(kept, "C A D"), { legal: true });
      assert.deepEqual(stopOf(kept, "C A B"), illegal(2, false));
    });

    test("a nested bag's item has its first match inside the first match of the item that holds it", () => {
      // The first match S A gives the nested bag no first match of the B
      // repeat, so B after Y cannot continue it; a nested seq went through the
      // B repeat with no repetition, and B continues it.
      assert.deepEqual(stopOf("nested bag item without a first match", "S A Y B"), illegal(3, false));
      assert.deepEqual(stopOf("nested seq in place of the nested bag", "S A Y B"), { legal: true });
    });

    test("a nested bag judges its items without a first match where its own first match ends", () => {
      // The nested bag's first match C ends with n unrecorded, so its
      // conditional item needs no tile; A then continues the repeat. In the
      // flat bag the conditional is judged at the call's end, where A has
      // recorded n and its then branch needs B.
      assert.deepEqual(stopOf("nested bag judged where its first match ends", "C X A"), { legal: true });
      assert.deepEqual(stopOf("flat bag judged at the end of the call", "C X A"), illegal(3, true));
    });

    test("a parser that binds or reports otherwise in a call it stops in is a soundness mismatch", () => {
      const { af, m, p } = grammar;
      /** The kind of the parser's outcome on `text`, and of that outcome as `alter` changes it. */
      const kinds = (spec: BrainActionCallSpec, text: string, alter: (outcome: ParserOutcome) => ParserOutcome) => {
        const call = harness.mkCall(spec);
        const sequence = grammar.symbols(grammar.sequenceAlphabet(spec), text);
        const verdict = grammar.referenceVerdict(spec, sequence, harness.types);
        const slotsOf = harness.slotsOf(call.action.callDef);
        const outcome = harness.outcome(call, sequence);
        return [
          grammar.classify(verdict, outcome, sequence, slotsOf),
          grammar.classify(verdict, alter(outcome), sequence, slotsOf),
        ];
      };
      // `1` fills the first argument declared not required, and the call is
      // incomplete without A: the value moved to the second slot binds otherwise.
      const second = af();
      const incomplete = seq(af(), second, m("A"));
      const secondSlot = harness.slotsOf(harness.mkCall(incomplete).action.callDef)(second)[0];
      assert.deepEqual(
        kinds(incomplete, "1", (outcome) => ({ ...outcome, fills: [[0, secondSlot]] })),
        [undefined, "wrong-binding"]
      );
      // The first P is lone and its value missing, and the second is turned
      // away: without the report on the lone word the call's diagnostics
      // differ from the rules'.
      const lone = seq(p("P"));
      assert.deepEqual(
        kinds(lone, "P P", (outcome) => ({ ...outcome, diags: outcome.diags.filter((d) => d.from !== 0) })),
        [undefined, "wrong-diagnostic"]
      );
    });

    test("a clean parse of an illegal sequence is a soundness mismatch", () => {
      const outcome: ParserOutcome = { clean: true, consumed: 2, fills: [], diags: [] };
      const sequence = grammar.symbols(grammarNamed("plain optionals").alphabet, "A B");
      assert.equal(
        grammar.classify(
          { legal: false, firstUnconsumed: 1, incomplete: false, bindings: [] },
          outcome,
          sequence,
          () => []
        ),
        "accepts-illegal"
      );
    });

    test("a refused legal sequence is a completeness mismatch", () => {
      const outcome: ParserOutcome = { clean: false, consumed: 1, fills: [], diags: [{ code: 1003, from: 1, to: 2 }] };
      const sequence = grammar.symbols(grammarNamed("plain optionals").alphabet, "A B");
      assert.equal(
        grammar.classify({ legal: true, bindings: [] }, outcome, sequence, () => []),
        "refuses"
      );
    });

    test("an unlisted mismatch and a stale entry both surface", () => {
      assert.deepEqual(grammar.diffAllowlist(["a | refuses | A"], ["b | refuses | B"]), {
        unlisted: ["a | refuses | A"],
        stale: ["b | refuses | B"],
      });
    });

    test("the sample is fixed by its seed and stays within its lengths", () => {
      const shape = grammarNamed("move shape");
      const sample = (): string[] =>
        grammar.sampleSequences(shape.spec, shape.alphabet, 7, 50, kSampleMin, kSampleMax).map(show);
      const first = sample();
      assert.deepEqual(sample(), first);
      assert.equal(new Set(first).size, first.length);
      for (const text of first) {
        const length = text.split(" ").length;
        assert.ok(length >= kSampleMin && length <= kSampleMax, text);
      }
    });
  });
});

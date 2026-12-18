/**
 * The tile picker held to the parse -- every argument tile, accessor, infix
 * operator and shaper `suggestTiles` offers is one the parse takes where it is
 * placed, and the parses and trials one question makes stay within their
 * ceilings.
 *
 * The positions are those the picker suites ask (`grammar.allowedNext` with
 * their plans): the generated trees of one to three nodes, the sampled trees,
 * the named call specs, the hand-worked cases and core's production actions, as
 * `tile-suggestions-grammar.spec.ts` asks them (its limit cases aside), and
 * every usage corpus action over its own alphabet and over a value of every
 * corpus type, as `tile-suggestions-grammar-usage-corpus.spec.ts` asks it, in a
 * catalog holding none of core's value shapers. At every prefix P two sides are
 * asked: `[call, ...P]` on the call's side, and `[(, sensor, ...P]` on a WHEN
 * side, the sensor an inline sensor of the same spec. A second set of positions
 * is the sides the walk of the picker's own offers walks in each of its
 * populations (`__fixtures__/offer-walk.ts`: each family of the nested-call
 * probe with its targeted heads, the assignments over the probe's base calls,
 * and the catalog of core's tiles other than its value shapers and the usage
 * corpus, each two tiles from its heads; and core's and the probe's value
 * shapers over the probe's base calls, three tiles from its heads), the sides
 * `tile-suggestions-live-offers.spec.ts` judges; the offer the walk records at
 * each side is judged, so the picker is asked once per side.
 *
 * Sound by the parse: a tile the picker offers there, a modifier or parameter
 * word, a tile that starts a value, an accessor, an infix operator or a shaper,
 * is one the parse takes (`grammar.judgeArgumentOffers`): a word's own trial
 * (`trialPlacement`) names a call and shows no problem; any other tile's trial
 * shows no problem, or the open-end parse of the side with it placed holds the
 * value it makes as a value its tier turned away, the picker offers a tile
 * after it, and, apart from the picker, an accessor or infix operator over the
 * held value's type placed after it gives a trial that shows no problem. A tile
 * after which the held value is open at its end -- a tile placed into a held
 * value, or a call a value must follow -- is taken as `heldOpen`: its trial
 * holds the value with no problem in the value's own tree (a word's names a
 * call), the picker offers a tile after it, and a reader over the held value's
 * type gives a trial with no problem placed after a value of that type standing
 * for the held value from where it starts. The judge vouches for such an offer
 * by type only; whether it leads to an accepted side is the question of
 * `tile-suggestions-live-offers.spec.ts` at the same walked sides. The count of
 * tiles none of these takes is zero; the count that pass as a turned-away value
 * is reported (`tile-suggestions-no-silence.spec.ts` walks on past each at the
 * suites' positions), and the `heldOpen` count is held to a ceiling, the count
 * measured, at the suites' positions and per population, zero outside the
 * family `heldValue`, so the `heldOpen` clause takes no more offers unseen.
 *
 * The cost: each question's parses and trials are counted (`ParseMeter`) over
 * the usage corpus positions, and over each population's walked sides on its
 * own. The counts of questions and offers are held to floors a tenth below
 * the counts measured, and the median and maximum of parses and of trials per
 * question to ceilings, the values measured, so a population cannot shrink by
 * much and a question cannot grow dearer unseen, and a change that adds or
 * removes a few offers breaks no floor.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment, List } from "@wendoo/core";
import type { BrainServices, IBrainTileDef, ITileCatalog } from "@wendoo/core/brain";
import { CoreControlFlowId, RuleSide } from "@wendoo/core/brain";
import { __test__createBrainServices, __test__removeCoreValueShapers } from "@wendoo/core/brain/__test__";
import {
  type __test__CatalogAction,
  type __test__GrammarHarness,
  type __test__GrammarSymbol,
  type __test__PickerPlan,
  type __test__PickerSubject,
  __test__usageCorpus as corpus,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";
import { buildInsertionContext, type ParseMeter, suggestTiles } from "@wendoo/core/brain/language-service";
import { BrainTileControlFlowDef } from "@wendoo/core/brain/tiles";

import { NAMED_CALL_SPECS } from "../compiler/__fixtures__/call-spec-grammar-cases";
import { offerWalk, type PopulationName } from "./__fixtures__/offer-walk";
import { HAND_WORKED_CASES } from "./__fixtures__/tile-suggestions-grammar-hand-worked";

type GrammarSymbol = __test__GrammarSymbol;

/** The plans of `tile-suggestions-grammar.spec.ts`: trees, sampled trees (the seed moves per tree), and calls. */
const kSampleSeed = 20261207;
const kTreePlan: __test__PickerPlan = { budget: 6000, maxPrefix: 3, seed: 0, samples: 0, sampleMin: 0, sampleMax: 0 };
const kSampledPlan: __test__PickerPlan = {
  budget: 6000,
  maxPrefix: 3,
  seed: kSampleSeed,
  samples: 4,
  sampleMin: 4,
  sampleMax: 7,
};
const kCallPlan: __test__PickerPlan = {
  budget: 40000,
  maxPrefix: 3,
  seed: kSampleSeed,
  samples: 4,
  sampleMin: 5,
  sampleMax: 8,
};
/** The plans of `tile-suggestions-grammar-usage-corpus.spec.ts`: the own alphabet, and every corpus type. */
const kOwnPlan: __test__PickerPlan = { ...kCallPlan, seed: 20261207, tightHorizon: true };
const kWidePlan: __test__PickerPlan = { ...kOwnPlan, maxPrefix: 2, samples: 0 };

const kOpenParen = new BrainTileControlFlowDef(CoreControlFlowId.OpenParen);

/**
 * What a run gives: the tiles offered, the tiles the parse does not take, the
 * count of those it takes as a turned-away value a tile is offered after, and
 * the parses and trials of each metered question.
 */
type SoundnessRun = {
  offered: number;
  untaken: string[];
  turnedAway: number;
  heldOpen: number;
  meteredQuestions: { parses: number; trials: number }[];
};

describe("the tile picker held to the parse", () => {
  let run: SoundnessRun | undefined;

  const soundnessRun = (): SoundnessRun => {
    if (run) return run;
    const result: SoundnessRun = { offered: 0, untaken: [], turnedAway: 0, heldOpen: 0, meteredQuestions: [] };
    /** Ask every position of `subject` under `plan`; `metered` counts each question's parses. */
    const ask = (
      harness: __test__GrammarHarness,
      services: BrainServices,
      subject: __test__PickerSubject,
      plan: __test__PickerPlan,
      metered: boolean
    ): void => {
      const { questions } = grammar.allowedNext(subject.spec, subject.alphabet, plan, harness.types);
      const check = (tiles: IBrainTileDef[], side: RuleSide, where: string): void => {
        const meter: ParseMeter = { parses: 0, trials: 0 };
        const context = buildInsertionContext({ side, existingTiles: List.from(tiles) });
        const offer = suggestTiles(context, subject.catalogs, services, meter);
        if (metered) result.meteredQuestions.push({ ...meter });
        const offered = [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef);
        result.offered += offered.length;
        const judged = grammar.judgeArgumentOffers(context, offered, subject.catalogs, services);
        for (const tile of judged.untaken) result.untaken.push(`${where} | ${tile.tileId}`);
        result.turnedAway += judged.turnedAway.length;
        result.heldOpen += judged.heldOpen.length;
      };
      for (const { prefix } of questions) {
        const tiles = prefix.map(harness.tileOf);
        const at = `${subject.label} | [${grammar.show(prefix)}]`;
        check([subject.call, ...tiles], subject.side, `${at} | alone`);
        check([kOpenParen, subject.grouped, ...tiles], RuleSide.When, `${at} | grouped`);
      }
    };

    const services = __test__createBrainServices();
    const harness = grammar.createHarness(services, { firstFnId: 31000 });
    const core = createWendooEnvironment({ modules: [coreModule()] }).brainServices;
    const coreCatalog = core.edit.tiles;
    const coreHarness = grammar.createHarness(core, {
      firstFnId: 31000,
      tileOf: (symbol) => (symbol.kind === "value" ? undefined : coreCatalog.get(symbol.tileId)),
    });
    for (const tree of grammar.enumerateTrees(1, 3, grammar.allLeafKinds)) {
      const subject = grammar.pickerSubject(harness, services, tree.spec, grammar.printSpec(tree.spec));
      ask(harness, services, subject, kTreePlan, false);
    }
    for (const [k, tree] of grammar.sampleTrees(kSampleSeed, 120, 4, 6, 0.35, grammar.allLeafKinds).entries()) {
      const subject = grammar.pickerSubject(harness, services, tree.spec, grammar.printSpec(tree.spec));
      ask(harness, services, subject, { ...kSampledPlan, seed: kSampleSeed + k }, false);
    }
    for (const [k, { name, spec }] of [...NAMED_CALL_SPECS, ...HAND_WORKED_CASES].entries()) {
      const subject = grammar.pickerSubject(harness, services, spec, name);
      ask(harness, services, subject, { ...kCallPlan, seed: kSampleSeed + k }, false);
    }
    for (const [k, action] of grammar.catalogActions(coreCatalog).entries()) {
      const subject = grammar.catalogPickerSubject(coreHarness, core, action, [coreCatalog]);
      ask(coreHarness, core, subject, { ...kCallPlan, seed: kSampleSeed + k }, false);
    }

    const coreIds = new Set(grammar.catalogActions(coreCatalog).map((action) => action.tile.tileId));
    const corpusServices = __test__removeCoreValueShapers(
      createWendooEnvironment({ modules: [coreModule(), corpus.module()] }).brainServices
    );
    const corpusCatalog: ITileCatalog = corpusServices.edit.tiles;
    const corpusHarness = grammar.createHarness(corpusServices, {
      tileOf: (symbol) => (symbol.kind === "value" ? undefined : corpusCatalog.get(symbol.tileId)),
    });
    const subjectOf = (action: __test__CatalogAction, alphabet: readonly GrammarSymbol[]) =>
      grammar.catalogPickerSubject(corpusHarness, corpusServices, { ...action, alphabet: [...alphabet] }, [
        corpusCatalog,
      ]);
    for (const action of grammar.catalogActions(corpusCatalog).filter((a) => !coreIds.has(a.tile.tileId))) {
      ask(corpusHarness, corpusServices, subjectOf(action, action.alphabet), kOwnPlan, true);
      const wide = [
        ...action.alphabet.filter((symbol) => symbol.kind !== "value"),
        ...corpus.valueTypes.map(grammar.valueSymbol),
      ];
      ask(corpusHarness, corpusServices, subjectOf(action, wide), kWidePlan, true);
    }
    run = result;
    return result;
  };

  before(() => {
    soundnessRun();
  });

  test("every argument tile, accessor, infix operator and shaper the picker offers is one the parse takes where it is placed", (t) => {
    const { turnedAway, heldOpen } = soundnessRun();
    t.diagnostic(JSON.stringify({ turnedAway, heldOpen }));
    assert.deepEqual(soundnessRun().untaken.slice(0, 40), []);
    assert.equal(soundnessRun().untaken.length, 0);
    assert.ok(heldOpen <= HELD_OPEN_CEILING, `held open ${heldOpen} above the ceiling ${HELD_OPEN_CEILING}`);
  });

  test("over the usage corpus positions, the questions and offers reach their floors and the parses and trials of one question stay within their ceilings", (t) => {
    const { meteredQuestions, offered } = soundnessRun();
    const measured = costOf(meteredQuestions, offered);
    t.diagnostic(JSON.stringify(measured));
    assertCost(measured, CORPUS_COST);
  });
});

/** The ceiling of the offers at the suites' positions the judge takes as a held value open at its end: the count measured. */
const HELD_OPEN_CEILING = 0;

/**
 * The cost of a population of questions: the questions and the offered tiles,
 * and the median and maximum of the parses and of the trials per question.
 */
type Cost = {
  questions: number;
  offered: number;
  parses: { median: number; max: number };
  trials: { median: number; max: number };
};

/** The cost of `questions`, whose offers number `offered`. */
function costOf(questions: readonly ParseMeter[], offered: number): Cost {
  const sorted = (values: number[]) => [...values].sort((a, b) => a - b);
  const parses = sorted(questions.map((q) => q.parses));
  const trials = sorted(questions.map((q) => q.trials));
  const median = (values: number[]) => values[Math.floor(values.length / 2)];
  return {
    questions: questions.length,
    offered,
    parses: { median: median(parses), max: parses[parses.length - 1] },
    trials: { median: median(trials), max: trials[trials.length - 1] },
  };
}

/** Holds `measured` to the floors of `bound`'s counts and the ceilings of its parses and trials. */
function assertCost(measured: Cost, bound: Cost): void {
  assert.ok(measured.questions >= bound.questions, `questions ${measured.questions} below ${bound.questions}`);
  assert.ok(measured.offered >= bound.offered, `offered ${measured.offered} below ${bound.offered}`);
  for (const figure of ["parses", "trials"] as const) {
    for (const at of ["median", "max"] as const) {
      const value = measured[figure][at];
      assert.ok(value <= bound[figure][at], `${figure} ${at} ${value} above ${bound[figure][at]}`);
    }
  }
}

/**
 * The usage corpus positions' floors of questions and offers, nine tenths of the counts measured rounded down,
 * and ceilings of parses and trials, the values measured.
 */
const CORPUS_COST: Cost = {
  questions: 6242,
  offered: 109557,
  parses: { median: 7, max: 37 },
  trials: { median: 4, max: 31 },
};

for (const name of offerWalk.populations) {
  describe(`the tile picker held to the parse at the sides the walk of its own offers walks in the \`${name}\` population`, () => {
    let run: SoundnessRun | undefined;

    const soundnessRun = (): SoundnessRun => {
      if (run) return run;
      const result: SoundnessRun = { offered: 0, untaken: [], turnedAway: 0, heldOpen: 0, meteredQuestions: [] };
      const walk = offerWalk.walk(offerWalk.create(name));
      const { catalogs, services } = walk.population;
      for (const { tiles, side, offer } of walk.sides) {
        result.meteredQuestions.push({ ...offer.meter });
        result.offered += offer.offered.length;
        const context = buildInsertionContext({ side, existingTiles: List.from(tiles) });
        const judged = grammar.judgeArgumentOffers(context, [...offer.offered], catalogs, services);
        const where = `${side} | ${tiles.map((tile) => tile.tileId).join(" ")}`;
        for (const tile of judged.untaken) result.untaken.push(`${where} | ${tile.tileId}`);
        result.turnedAway += judged.turnedAway.length;
        result.heldOpen += judged.heldOpen.length;
      }
      run = result;
      return result;
    };

    before(() => {
      soundnessRun();
    });

    test("every argument tile, accessor, infix operator and shaper the picker offers is one the parse takes where it is placed", (t) => {
      const { turnedAway, heldOpen } = soundnessRun();
      t.diagnostic(JSON.stringify({ turnedAway, heldOpen }));
      assert.deepEqual(soundnessRun().untaken.slice(0, 40), []);
      assert.equal(soundnessRun().untaken.length, 0);
      const ceiling = WALK_HELD_OPEN_CEILING[name];
      assert.ok(heldOpen <= ceiling, `held open ${heldOpen} above the ceiling ${ceiling}`);
    });

    test("at the walked sides, the questions and offers reach their floors and the parses and trials of one question stay within their ceilings", (t) => {
      const { meteredQuestions, offered } = soundnessRun();
      const measured = costOf(meteredQuestions, offered);
      t.diagnostic(JSON.stringify(measured));
      assertCost(measured, WALK_COST[name]);
    });
  });
}

/** Each population's ceiling of the offers the judge takes as a held value open at its end: the count measured. */
const WALK_HELD_OPEN_CEILING: Record<PopulationName, number> = {
  endingWord: 0,
  valueTypeChoice: 0,
  deepStruct: 0,
  hostOperators: 0,
  heldValue: 60,
  assignment: 0,
  valueShaper: 0,
  usageCorpus: 0,
};

/**
 * Each population's floors of questions and offers, nine tenths of the counts measured rounded down, and
 * ceilings of parses and trials per question, the values measured.
 */
const WALK_COST: Record<PopulationName, Cost> = {
  endingWord: { questions: 1323, offered: 24882, parses: { median: 32, max: 46 }, trials: { median: 15, max: 28 } },
  valueTypeChoice: {
    questions: 1376,
    offered: 27631,
    parses: { median: 19, max: 33 },
    trials: { median: 6, max: 20 },
  },
  deepStruct: { questions: 1395, offered: 20531, parses: { median: 6, max: 25 }, trials: { median: 0, max: 18 } },
  hostOperators: { questions: 2262, offered: 38470, parses: { median: 6, max: 28 }, trials: { median: 3, max: 21 } },
  heldValue: { questions: 2237, offered: 47893, parses: { median: 11, max: 28 }, trials: { median: 3, max: 19 } },
  assignment: { questions: 392, offered: 4849, parses: { median: 2, max: 5 }, trials: { median: 0, max: 0 } },
  valueShaper: { questions: 813, offered: 16297, parses: { median: 14, max: 28 }, trials: { median: 9, max: 23 } },
  usageCorpus: {
    questions: 11226,
    offered: 237917,
    parses: { median: 6, max: 58 },
    trials: { median: 4, max: 52 },
  },
};

/**
 * The tile picker held to the parse -- every argument tile, accessor and
 * infix operator `suggestTiles` offers is one the parse takes where it is
 * placed, and the parses one question makes match the pinned counts.
 *
 * The positions are those the picker suites ask (`grammar.allowedNext` with
 * their plans): the generated trees of one to three nodes, the sampled trees,
 * the named call specs, the hand-worked cases and core's production actions,
 * as `tile-suggestions-grammar.spec.ts` asks them (its limit cases aside), and
 * every usage corpus action over its own alphabet and over a value of every
 * corpus type, as `tile-suggestions-grammar-usage-corpus.spec.ts` asks it. At
 * every prefix P two sides are asked: `[call, ...P]` on the call's side, and
 * `[(, sensor, ...P]` on a WHEN side, the sensor an inline sensor of the same
 * spec. A second set of positions is the nested-call probe's walk
 * (`__fixtures__/nested-call-probe.ts`, `walkOffers`, which
 * `tile-suggestions-no-silence.spec.ts` asks too): every side reached along
 * the picker's own offers, up to three tiles from each probe call, the
 * probe's calls standing in one another's arguments, once per family of
 * struct sensors, struct values, host operators or held values in an
 * environment of the base calls and that family alone.
 *
 * Sound by the parse: a tile the picker offers there, a modifier or parameter
 * word, a tile that starts a value, an accessor or an infix operator, is one
 * the parse takes (`grammar.judgeArgumentOffers`): a word's own trial
 * (`trialPlacement`) names a call and shows no problem; any other tile's trial
 * shows no problem, or the open-end parse of the side with it placed holds the
 * value it makes as a value its tier turned away, the picker offers a tile
 * after it, and, apart from the picker, an accessor or infix operator over the
 * held value's type placed after it gives a trial that shows no problem. A
 * tile after which the held value is open at its end -- a tile placed into a
 * held value, or a call a value must follow -- is taken as `heldOpen`: its
 * trial holds the value with no problem in the value's own tree (a word's
 * names a call), the picker offers a tile after it, and a reader over the held
 * value's type gives a trial with no problem placed after a value of that type
 * standing for the held value from where it starts. The judge vouches for such
 * an offer by type only; whether it leads to an accepted side is the question
 * of `tile-suggestions-live-offers.spec.ts`, which walks the family `heldValue`.
 * The count of tiles none of these takes is zero; the count that pass as a
 * turned-away value is reported (`tile-suggestions-no-silence.spec.ts` walks
 * on past each), and the `heldOpen` count is pinned per population, so the
 * `heldOpen` clause takes no offer unseen.
 *
 * The cost: each question's parses and trials are counted (`ParseMeter`) over
 * the usage corpus positions, and over each family's walk on its own, and
 * their median and maximum are pinned with the counts of questions and offers.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment, List } from "@wendoo/core";
import type { BrainServices, IBrainTileDef, ITileCatalog } from "@wendoo/core/brain";
import { CoreControlFlowId, RuleSide } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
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
import { nestedCallProbe, type ProbeFamily } from "./__fixtures__/nested-call-probe";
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
    const corpusServices = createWendooEnvironment({ modules: [coreModule(), corpus.module()] }).brainServices;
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

  test("every argument tile, accessor and infix operator the picker offers is one the parse takes where it is placed", (t) => {
    const { turnedAway, heldOpen } = soundnessRun();
    t.diagnostic(JSON.stringify({ turnedAway, heldOpen }));
    assert.deepEqual(soundnessRun().untaken.slice(0, 40), []);
    assert.equal(soundnessRun().untaken.length, 0);
    assert.equal(heldOpen, EXPECTED_HELD_OPEN, "the offers taken as a held value open at its end");
  });

  test("the parses and trials of one question over the usage corpus positions match the pinned counts", (t) => {
    const { meteredQuestions, offered } = soundnessRun();
    const sorted = (values: number[]) => [...values].sort((a, b) => a - b);
    const parses = sorted(meteredQuestions.map((q) => q.parses));
    const trials = sorted(meteredQuestions.map((q) => q.trials));
    const median = (values: number[]) => values[Math.floor(values.length / 2)];
    const measured = {
      questions: meteredQuestions.length,
      offered,
      parses: { median: median(parses), max: parses[parses.length - 1] },
      trials: { median: median(trials), max: trials[trials.length - 1] },
    };
    t.diagnostic(JSON.stringify(measured));
    assert.deepEqual(measured, EXPECTED_COST);
  });
});

/** The offers at the corpus positions the judge takes as a held value open at its end. */
const EXPECTED_HELD_OPEN = 0;

/** The counts the cost test pins, measured on these plans; a change to the plans or the picker moves them. */
const EXPECTED_COST = {
  questions: 6936,
  offered: 108054,
  parses: { median: 6, max: 35 },
  trials: { median: 4, max: 31 },
};

for (const family of nestedCallProbe.families) {
  describe(`the tile picker held to the parse along its own offers over nested calls with the \`${family}\` family`, () => {
    let run: SoundnessRun | undefined;

    const soundnessRun = (): SoundnessRun => {
      if (run) return run;
      const result: SoundnessRun = { offered: 0, untaken: [], turnedAway: 0, heldOpen: 0, meteredQuestions: [] };
      const probe = nestedCallProbe.createEnvironment(family);
      nestedCallProbe.walkOffers(probe, (tiles, side) => {
        const meter: ParseMeter = { parses: 0, trials: 0 };
        const context = buildInsertionContext({ side, existingTiles: List.from(tiles) });
        const offer = suggestTiles(context, probe.catalogs, probe.services, meter);
        result.meteredQuestions.push({ ...meter });
        const offered = [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef);
        result.offered += offered.length;
        const judged = grammar.judgeArgumentOffers(context, offered, probe.catalogs, probe.services);
        const where = `${side} | ${tiles.map((tile) => tile.tileId).join(" ")}`;
        for (const tile of judged.untaken) result.untaken.push(`${where} | ${tile.tileId}`);
        result.turnedAway += judged.turnedAway.length;
        result.heldOpen += judged.heldOpen.length;
        return offered;
      });
      run = result;
      return result;
    };

    before(() => {
      soundnessRun();
    });

    test("every argument tile, accessor and infix operator the picker offers is one the parse takes where it is placed", (t) => {
      const { turnedAway, heldOpen } = soundnessRun();
      t.diagnostic(JSON.stringify({ turnedAway, heldOpen }));
      assert.deepEqual(soundnessRun().untaken.slice(0, 40), []);
      assert.equal(soundnessRun().untaken.length, 0);
      assert.equal(heldOpen, EXPECTED_NESTED_HELD_OPEN[family], "the offers taken as a held value open at its end");
    });

    test("the parses and trials of one question along the walk match the pinned counts", (t) => {
      const { meteredQuestions, offered } = soundnessRun();
      const sorted = (values: number[]) => [...values].sort((a, b) => a - b);
      const parses = sorted(meteredQuestions.map((q) => q.parses));
      const trials = sorted(meteredQuestions.map((q) => q.trials));
      const median = (values: number[]) => values[Math.floor(values.length / 2)];
      const measured = {
        questions: meteredQuestions.length,
        offered,
        parses: { median: median(parses), max: parses[parses.length - 1] },
        trials: { median: median(trials), max: trials[trials.length - 1] },
      };
      t.diagnostic(JSON.stringify(measured));
      assert.deepEqual(measured, EXPECTED_NESTED_COST[family]);
    });
  });
}

/** Each family's offers the judge takes as a held value open at its end. */
const EXPECTED_NESTED_HELD_OPEN: Record<ProbeFamily, number> = {
  endingWord: 0,
  valueTypeChoice: 0,
  deepStruct: 0,
  hostOperators: 0,
  heldValue: 28004,
};

/** Each family's nested-call cost pins; a change to the probe, the followed tiles or the picker moves them. */
const EXPECTED_NESTED_COST: Record<ProbeFamily, NestedCost> = {
  endingWord: { questions: 50857, offered: 712271, parses: { median: 33, max: 64 }, trials: { median: 17, max: 48 } },
  valueTypeChoice: {
    questions: 143576,
    offered: 2739226,
    parses: { median: 31, max: 56 },
    trials: { median: 19, max: 44 },
  },
  deepStruct: { questions: 34503, offered: 464312, parses: { median: 7, max: 48 }, trials: { median: 4, max: 43 } },
  hostOperators: { questions: 45822, offered: 659154, parses: { median: 8, max: 48 }, trials: { median: 5, max: 43 } },
  heldValue: { questions: 88821, offered: 1455088, parses: { median: 18, max: 46 }, trials: { median: 10, max: 37 } },
};

/** The counts a nested-call cost test measures: questions, offered tiles, and the median and maximum per question. */
type NestedCost = {
  questions: number;
  offered: number;
  parses: { median: number; max: number };
  trials: { median: number; max: number };
};

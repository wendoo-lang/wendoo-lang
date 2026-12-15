/**
 * The tile picker held to no silence at the positions the picker suites ask:
 * after every tile `suggestTiles` offers there, the compiler accepts the side
 * with that tile placed, or the picker offers at least one tile there.
 *
 * The compiler accepts a side when `parseRule` gives it no parse diagnostic
 * and its type diagnostics hold no problem (`DataTypeConverted` reports a
 * conversion applied and is not one). A factory tile is placed as a value of
 * the type it makes (`trialValueTile`), as `grammar.judgeArgumentOffers`
 * places it.
 *
 * A tile whose side's open-end parse holds a value its tier turned away (the
 * side's surplus node, marked `turnedAway`, "Open-End Parsing" of
 * `docs/devs/call-spec-matching.md`) is walked on: each tile the picker
 * offers after it is judged again, while the side is not accepted and holds
 * such a value, up to four tiles placed. A walk that places its fourth tile
 * on a side that holds such a value is a failure of its own: a chain of
 * offers that does not leave the value. The walk reaches a value two
 * readers deep (an accessor whose field is a struct its tier turns away in
 * turn) and a turned-away value that is a group or a call.
 *
 * The positions are those of `tile-suggestions-sound-by-parse.spec.ts`: the
 * questions `grammar.allowedNext` gives under the plans of the picker suites,
 * on the generated trees of one to three nodes, the sampled trees, the named
 * call specs, the hand-worked cases, core's production actions, and every
 * usage corpus action over its own alphabet and over a value of every corpus
 * type, each distinct side once. At every prefix P two sides are asked:
 * `[call, ...P]` on the call's side, and `[(, sensor, ...P]` on a WHEN side,
 * the sensor an inline sensor of the same spec. A grouped side's positions
 * keep its group unclosed, so the compiler accepts such a side only once a
 * closing parenthesis is placed; until then the property asks for an offer.
 * The counts of positions asked and of offered tiles judged are pinned so the
 * population cannot shrink unseen.
 *
 * A second population follows the picker's own offers over the nested-call
 * probe (`__fixtures__/nested-call-probe.ts`, `walkOffers`): calls standing in
 * one another's argument values, a call whose result waits for a reader with
 * an inner call, an incomplete inner call or an unclosed group open in its
 * argument, struct sensors that a word ends right after their tile (among
 * them some whose bare value of one type leaves that word reachable and of
 * another does not), only after a value or another word, or not at all,
 * struct values that reach the base calls' types through one to three
 * accessors or reach none of them, a host's types, overloads of core
 * operators and operators of its own with number sensors that a word ends
 * right after their tile or only after a value, and conversions from a core
 * type to a host struct and from one struct to the other. The walk runs once
 * per family of these, each in an environment of the probe's base calls and
 * that family alone. From every probe actuator on a DO side and every probe
 * sensor on a WHEN side, each followed tile offered is placed and walked on,
 * up to three tiles after the head; every side reached is asked: the compiler
 * accepts it, or the picker offers a tile. The followed tiles are the probe's
 * tiles, every operator, both parentheses, the probe structs' accessors, the
 * literal `true` and the nil literal; no side is excused. Each family's
 * counts of sides reached and of silent sides are pinned.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment, List, type ReadonlyList } from "@wendoo/core";
import type { BrainServices, IBrainTileDef, ITileCatalog } from "@wendoo/core/brain";
import { CoreControlFlowId, RuleSide } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { parseBrainTilesOpenEnd, parseRule, TypeDiagCode } from "@wendoo/core/brain/compiler";
import {
  type __test__CatalogAction,
  type __test__GrammarHarness,
  type __test__GrammarSymbol,
  type __test__PickerPlan,
  type __test__PickerSubject,
  __test__usageCorpus as corpus,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";
import {
  buildInsertionContext,
  getTileOutputType,
  suggestTiles,
  trialValueTile,
} from "@wendoo/core/brain/language-service";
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

/** The most tiles placed after a position on one walk. */
const kWalkDepth = 4;

const kOpenParen = new BrainTileControlFlowDef(CoreControlFlowId.OpenParen);

/**
 * Whether the compiler accepts `tiles` standing on `side` of a rule alone:
 * `parseRule` gives the side no parse diagnostic, and no type diagnostic but
 * `DataTypeConverted`, which reports a conversion applied.
 */
function accepts(
  tiles: readonly IBrainTileDef[],
  side: RuleSide,
  catalogs: ReadonlyList<ITileCatalog>,
  services: BrainServices
): boolean {
  const list = List.from(tiles);
  const none = List.empty<IBrainTileDef>();
  const { conversions } = services.shared;
  const types = services.runtime.types;
  const localizer = services.app.localizer;
  const rule =
    side === RuleSide.When
      ? parseRule(list, none, catalogs, conversions, types, localizer)
      : parseRule(none, list, catalogs, conversions, types, localizer);
  const parse = side === RuleSide.When ? rule.whenParseResult : rule.doParseResult;
  return (
    parse.diags.size() === 0 &&
    rule.typeInfo.diags.toArray().every((diag) => diag.code === TypeDiagCode.DataTypeConverted)
  );
}

/** Whether the open-end parse of `tiles` ends in a surplus node holding a value its tier turned away. */
function holdsTurnedAwayValue(tiles: readonly IBrainTileDef[], services: BrainServices): boolean {
  const exprs = parseBrainTilesOpenEnd(
    List.from(tiles),
    services.shared.conversions,
    services.runtime.types,
    services.app.localizer
  ).exprs;
  const surplus = exprs.size() > 1 ? exprs.get(1) : undefined;
  return surplus?.kind === "errorExpr" && surplus.turnedAway === true;
}

/**
 * What a run gives: the positions asked, the offered tiles judged on the
 * walks from them, each tile after which the side is not accepted and the
 * picker offers nothing (`silent`), and each walk that places its last tile
 * on a side that holds a value its tier turned away (`capped`).
 */
type SilenceRun = {
  positions: number;
  judged: number;
  silent: string[];
  capped: string[];
};

/** A short name of `tile` for a failure line. */
const nameOf = (tile: IBrainTileDef): string => tile.tileId.replace(/^tile\./, "");

describe("after every tile the picker offers at the positions asked, the side is accepted or a tile is offered", () => {
  let run: SilenceRun | undefined;

  const silenceRun = (): SilenceRun => {
    if (run) return run;
    const result: SilenceRun = { positions: 0, judged: 0, silent: [], capped: [] };
    const asked = new Set<string>();

    /** Ask every position of `subject` under `plan`, each distinct side once. */
    const ask = (
      harness: __test__GrammarHarness,
      services: BrainServices,
      subject: __test__PickerSubject,
      plan: __test__PickerPlan
    ): void => {
      const catalogs = subject.catalogs;
      const offersAt = (tiles: readonly IBrainTileDef[], side: RuleSide): IBrainTileDef[] => {
        const offer = suggestTiles(
          buildInsertionContext({ side, existingTiles: List.from(tiles) }),
          catalogs,
          services
        );
        return [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef);
      };
      /** Judge each tile of `offered` after `tiles`, walking on past a turned-away value. */
      const walk = (
        tiles: readonly IBrainTileDef[],
        offered: readonly IBrainTileDef[],
        side: RuleSide,
        depth: number
      ) => {
        for (const tile of offered) {
          result.judged++;
          const placed = [...tiles, tile.kind === "factory" ? trialValueTile(getTileOutputType(tile)!) : tile];
          if (accepts(placed, side, catalogs, services)) continue;
          const next = offersAt(placed, side);
          if (next.length === 0) {
            result.silent.push(`${subject.label} | ${side} | ${placed.map(nameOf).join(" ")}`);
            continue;
          }
          if (!holdsTurnedAwayValue(placed, services)) continue;
          if (depth < kWalkDepth) walk(placed, next, side, depth + 1);
          else result.capped.push(`${subject.label} | ${side} | ${placed.map(nameOf).join(" ")}`);
        }
      };
      const check = (tiles: IBrainTileDef[], side: RuleSide): void => {
        const key = `${subject.label} | ${side} | ${tiles.map((tile) => tile.tileId).join(" ")}`;
        if (asked.has(key)) return;
        asked.add(key);
        result.positions++;
        walk(tiles, offersAt(tiles, side), side, 1);
      };
      const { questions } = grammar.allowedNext(subject.spec, subject.alphabet, plan, harness.types);
      for (const { prefix } of questions) {
        const tiles = prefix.map(harness.tileOf);
        check([subject.call, ...tiles], subject.side);
        check([kOpenParen, subject.grouped, ...tiles], RuleSide.When);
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
      ask(harness, services, subject, kTreePlan);
    }
    for (const [k, tree] of grammar.sampleTrees(kSampleSeed, 120, 4, 6, 0.35, grammar.allLeafKinds).entries()) {
      const subject = grammar.pickerSubject(harness, services, tree.spec, grammar.printSpec(tree.spec));
      ask(harness, services, subject, { ...kSampledPlan, seed: kSampleSeed + k });
    }
    for (const [k, { name, spec }] of [...NAMED_CALL_SPECS, ...HAND_WORKED_CASES].entries()) {
      const subject = grammar.pickerSubject(harness, services, spec, name);
      ask(harness, services, subject, { ...kCallPlan, seed: kSampleSeed + k });
    }
    for (const [k, action] of grammar.catalogActions(coreCatalog).entries()) {
      const subject = grammar.catalogPickerSubject(coreHarness, core, action, [coreCatalog]);
      ask(coreHarness, core, subject, { ...kCallPlan, seed: kSampleSeed + k });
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
      ask(corpusHarness, corpusServices, subjectOf(action, action.alphabet), kOwnPlan);
      const wide = [
        ...action.alphabet.filter((symbol) => symbol.kind !== "value"),
        ...corpus.valueTypes.map(grammar.valueSymbol),
      ];
      ask(corpusHarness, corpusServices, subjectOf(action, wide), kWidePlan);
    }
    run = result;
    return result;
  };

  before(() => {
    silenceRun();
  });

  test("after every tile the picker offers, the compiler accepts the side or the picker offers a tile", () => {
    assert.deepEqual(silenceRun().silent.slice(0, 40), []);
    assert.equal(silenceRun().silent.length, 0);
  });

  test("no walk past a value its tier turned away places its last tile on a side that holds such a value", () => {
    assert.deepEqual(silenceRun().capped.slice(0, 40), []);
    assert.equal(silenceRun().capped.length, 0);
  });

  test("the positions asked and the offered tiles judged match the pinned counts", (t) => {
    const { positions, judged } = silenceRun();
    const measured = { positions, judged };
    t.diagnostic(JSON.stringify(measured));
    assert.deepEqual(measured, EXPECTED_POPULATION);
  });
});

/** The counts the population test pins, measured on these plans; a change to the plans or the picker moves them. */
const EXPECTED_POPULATION = { positions: 17427, judged: 105272 };

for (const family of nestedCallProbe.families) {
  describe(`along the picker's own offers over nested calls with the \`${family}\` family, every side is accepted or a tile is offered`, () => {
    /**
     * What the walk gives: the count of sides visited, and each side the
     * compiler does not accept and after which the picker offers nothing.
     */
    type NestedRun = { positions: number; silent: string[] };
    let run: NestedRun | undefined;

    const nestedRun = (): NestedRun => {
      if (run) return run;
      const result: NestedRun = { positions: 0, silent: [] };
      const probe = nestedCallProbe.createEnvironment(family);
      nestedCallProbe.walkOffers(probe, (tiles, side) => {
        result.positions++;
        const offer = suggestTiles(
          buildInsertionContext({ side, existingTiles: List.from(tiles) }),
          probe.catalogs,
          probe.services
        );
        const offered = [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef);
        if (offered.length === 0 && !accepts(tiles, side, probe.catalogs, probe.services)) {
          result.silent.push(`${side} | ${tiles.map(nameOf).join(" ")}`);
        }
        return offered;
      });
      run = result;
      return result;
    };

    before(() => {
      nestedRun();
    });

    test("every side a walk visits is accepted by the compiler or offered a tile", () => {
      assert.deepEqual(nestedRun().silent.slice(0, 40), []);
      assert.equal(nestedRun().silent.length, 0);
    });

    test("the sides visited and the silent sides match the pinned counts", (t) => {
      const { positions, silent } = nestedRun();
      const measured = { positions, silent: silent.length };
      t.diagnostic(JSON.stringify(measured));
      assert.deepEqual(measured, EXPECTED_NESTED_POPULATION[family]);
    });
  });
}

/** Each family's nested-call walk pins; a change to the probe, the followed tiles or the picker moves them. */
const EXPECTED_NESTED_POPULATION: Record<ProbeFamily, { positions: number; silent: number }> = {
  endingWord: { positions: 50857, silent: 0 },
  valueTypeChoice: { positions: 143576, silent: 0 },
  deepStruct: { positions: 34503, silent: 0 },
  hostOperators: { positions: 45822, silent: 0 },
  heldValue: { positions: 88821, silent: 0 },
};

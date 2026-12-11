/**
 * The tile picker held to no silence at the positions the picker suites ask:
 * after every tile `suggestTiles` offers there, the compiler accepts the side
 * with that tile placed, or the picker offers at least one tile there, but for
 * one cause this suite does not judge.
 *
 * The compiler accepts a side when `parseRule` gives it no parse diagnostic
 * and its type diagnostics hold no problem (`DataTypeConverted` reports a
 * conversion applied and is not one). A factory tile is placed as a value of
 * the type it makes (`trialValueTile`), as `grammar.judgeArgumentOffers`
 * places it.
 *
 * The cause, tested on the side with the tile placed: the placed tile closes
 * a value that is rejected where it stands (`grammar.closesRejectedValue`).
 * The type diagnostics `parseRule` gives that side hold a problem on a node
 * that ends where the placed tile starts (its `span.to` is the tile's index),
 * found by the diagnostic's `nodeId` in the parse result's `nodes`: a value in
 * an argument that does not take it, which the placed tile ends, so no later
 * tile mends the side. The failures under that cause are counted and pinned
 * exactly; the failures under no cause are zero.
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
 * picker offers nothing (`silent`), and of those the ones the placed tile's
 * closed value explains (`closing`), and each walk that places its last tile
 * on a side that holds a value its tier turned away (`capped`).
 */
type SilenceRun = {
  positions: number;
  judged: number;
  silent: string[];
  closing: string[];
  capped: string[];
};

/** A short name of `tile` for a failure line. */
const nameOf = (tile: IBrainTileDef): string => tile.tileId.replace(/^tile\./, "");

describe("after every tile the picker offers at the positions asked, the side is accepted or a tile is offered", () => {
  let run: SilenceRun | undefined;

  const silenceRun = (): SilenceRun => {
    if (run) return run;
    const result: SilenceRun = { positions: 0, judged: 0, silent: [], closing: [], capped: [] };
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
            const line = `${subject.label} | ${side} | ${placed.map(nameOf).join(" ")}`;
            (grammar.closesRejectedValue(placed, side, catalogs, services) ? result.closing : result.silent).push(line);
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

  test("the positions asked, the offered tiles judged and the silences a closed value explains match the pinned counts", (t) => {
    const { positions, judged, closing } = silenceRun();
    const measured = { positions, judged, closing: closing.length };
    t.diagnostic(JSON.stringify(measured));
    assert.deepEqual(measured, EXPECTED_POPULATION);
  });

  describe("the placed tile closes a value that is rejected where it stands", () => {
    const services = createWendooEnvironment({ modules: [coreModule(), corpus.module()] }).brainServices;
    const catalog = services.edit.tiles;
    const catalogs = List.from([catalog]);
    const tile = (tileId: string): IBrainTileDef => {
      const found = catalog.get(tileId);
      assert.ok(found, tileId);
      return found;
    };
    const variable = (name: string) => corpus.valueTile(catalog, name, "variable");
    const number = () => corpus.valueTile(catalog, "number", "literal");

    test("a word that ends a number standing as the value of a Spot parameter closes a rejected value", () => {
      // `travel` takes `place` (a Spot) twice; the second word ends the first
      // value, a number type checking rejects in the Spot slot.
      const travel = tile("tile.actuator->corpus.travel");
      const place = tile("tile.parameter->corpus.place");
      assert.equal(
        grammar.closesRejectedValue([travel, place, number(), place], RuleSide.Do, catalogs, services),
        true
      );
    });

    test("a value its tier turns away closes no rejected value", () => {
      // The surplus is a parse problem; the side holds no type problem.
      const placeCall = tile("tile.actuator->corpus.place");
      const placed = [placeCall, variable("Glyph"), variable("Piece")];
      assert.equal(grammar.closesRejectedValue(placed, RuleSide.Do, catalogs, services), false);
    });

    test("a type problem on the placed tile itself closes no rejected value", () => {
      // `score` places a Piece in its number argument: the mismatch is on
      // the placed value, which an accessor after it can mend.
      const score = tile("tile.actuator->corpus.score");
      const placed = [score, variable("Seat"), variable("Piece")];
      assert.equal(accepts(placed, RuleSide.Do, catalogs, services), false);
      assert.equal(grammar.closesRejectedValue(placed, RuleSide.Do, catalogs, services), false);
    });
  });
});

/** The counts the population test pins, measured on these plans; a change to the plans or the picker moves them. */
const EXPECTED_POPULATION = { positions: 17427, judged: 111205, closing: 4836 };

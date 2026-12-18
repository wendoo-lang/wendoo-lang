/**
 * Every offer the tile picker makes leads to a side the compiler accepts,
 * along the picker's own offers.
 *
 * The compiler accepts a side when `parseRule` gives it no parse diagnostic
 * and its type diagnostics hold no problem (`DataTypeConverted` reports a
 * conversion applied and is not one).
 *
 * The sides are those the walk of the picker's own offers walks in each of its
 * populations (`__fixtures__/offer-walk.ts`: each family of the nested-call
 * probe with its targeted heads, the assignments over the probe's base calls,
 * and the catalog of core's tiles other than its value shapers and the usage
 * corpus, each two tiles from its heads; and core's and the probe's value
 * shapers over the probe's base calls, three tiles from its heads). Every offer
 * of a population's alphabet at every side walked is judged: a depth-first
 * search along the picker's offers over the same alphabet but the tiles a
 * search does not place, tried in the alphabet's order, looks for a side the
 * compiler accepts after the offer. It searches in up to three steps, each
 * only for an offer the steps before it did not settle: within `kFirstBound`
 * tiles and `kFirstBudget` sides searched; within `kDeepBound` tiles and
 * `kDeepBudget` sides; and within `kFirstBound` tiles with no budget. Every
 * step searches depth first. The deep step's larger bound reaches an accepted
 * side further from the offer, and the last step finds one within
 * `kFirstBound` tiles that both budgets ran out before reaching. An offer
 * with no accepted side found in any step fails the spec and is listed by its
 * side, shortest first: no accepted side lies within `kFirstBound` tiles of
 * it, searched with no budget, and none is found within `kDeepBound` tiles in
 * `kDeepBudget` sides. A bound too small for an offer the picker rightly
 * makes shows as such a failure; the bound is raised, never an offer
 * excused. Since an offer that leads to an accepted side is not followed by
 * a side that is neither accepted nor offered a tile, the property also
 * holds every side reached after an offer of the alphabet to no silence.
 * The heads, which no offer leads to, are held to it on their own: every walked
 * side the compiler does not accept is offered a tile, and each side that is
 * not is listed.
 *
 * Each population's counts of sides walked and of offers judged are held to
 * floors a tenth below the counts measured, so a population cannot shrink by
 * much unseen and a change that adds or removes a few offers breaks no floor.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import { type IBrainTileDef, RuleSide } from "@wendoo/core/brain";
import { parseRule, TypeDiagCode } from "@wendoo/core/brain/compiler";

import { type OfferWalk, offerWalk, type PopulationName } from "./__fixtures__/offer-walk";

/** The most tiles the first and the last step place after an offer they judge. */
const kFirstBound = 4;
/** The most sides the first step searches from one offer. */
const kFirstBudget = 200;
/** The most tiles the deep step places after an offer the first step did not settle. */
const kDeepBound = 9;
/** The most sides the deep step searches from one offer. */
const kDeepBudget = 20000;

/** A short name of `tile` for a failure line. */
const nameOf = (tile: IBrainTileDef): string => tile.tileId.replace(/^tile\./, "");

/**
 * What a judgment gives: the sentence naming the population's defect class,
 * the sides walked, the offers judged, each offer after which no accepted
 * side was found, and each walked side the compiler does not accept where the
 * picker offers no tile.
 */
type LiveRun = { guards: string; sides: number; judged: number; dead: string[]; silent: string[] };

/**
 * Judges every offer of the alphabet at every side `walk` walked, and lists each walked side that is not
 * accepted and offered no tile; the search asks `walk` for every offer it follows.
 */
function judgeLive(walk: OfferWalk): LiveRun {
  const { population, keyOf } = walk;

  const accepted = new Map<string, boolean>();
  /** Whether the compiler accepts `tiles` alone on `side`. */
  const accepts = (tiles: readonly IBrainTileDef[], side: RuleSide): boolean => {
    const key = keyOf(tiles, side);
    let known = accepted.get(key);
    if (known === undefined) {
      const placed = List.from(tiles);
      const none = List.empty<IBrainTileDef>();
      const onWhen = side === RuleSide.When;
      const rule = parseRule(
        onWhen ? placed : none,
        onWhen ? none : placed,
        population.catalogs,
        population.services.shared.conversions,
        population.services.runtime.types,
        population.services.app.localizer
      );
      known =
        (onWhen ? rule.whenParseResult : rule.doParseResult).diags.size() === 0 &&
        rule.typeInfo.diags.toArray().every((diag) => diag.code === TypeDiagCode.DataTypeConverted);
      accepted.set(key, known);
    }
    return known;
  };

  // A side found live stays live; a side found dead within a bound is dead within every smaller bound.
  const searched = new Map<string, { live: boolean; left: number }>();
  // The sides left to the running step; a side whose search the budget cuts short is not remembered as dead.
  let budget = Number.POSITIVE_INFINITY;
  /**
   * Whether a side the compiler accepts is found from `tiles` along the picker's offers within `left` tiles and the
   * sides `budget` has left.
   */
  const live = (tiles: readonly IBrainTileDef[], side: RuleSide, left: number): boolean => {
    const key = keyOf(tiles, side);
    const known = searched.get(key);
    if (known !== undefined && (known.live || known.left >= left)) return known.live;
    if (budget <= 0) return false;
    budget--;
    let found = accepts(tiles, side);
    for (const tile of left > 0 && !found ? walk.offersAt(tiles, side).alphabet : []) {
      if (population.walkOnly.has(tile.tileId)) continue;
      if (live([...tiles, tile], side, left - 1)) {
        found = true;
        break;
      }
    }
    if (found || budget > 0) searched.set(key, { live: found, left });
    return found;
  };

  /** One step of the search from `tiles`: `live` within `left` tiles and `sides` sides searched. */
  const step = (tiles: readonly IBrainTileDef[], side: RuleSide, left: number, sides: number): boolean => {
    budget = sides;
    return live(tiles, side, left);
  };

  let judged = 0;
  const silent: string[] = [];
  const unsettled: { tiles: IBrainTileDef[]; side: RuleSide }[] = [];
  for (const { tiles, side, offer } of walk.sides) {
    if (offer.offered.length === 0 && !accepts(tiles, side)) {
      silent.push(`${side} | ${tiles.map(nameOf).join(" ")}`);
    }
    for (const tile of offer.alphabet) {
      judged++;
      const next = [...tiles, tile];
      if (!step(next, side, kFirstBound, kFirstBudget)) unsettled.push({ tiles: next, side });
    }
  }
  const dead: { tiles: IBrainTileDef[]; side: RuleSide }[] = [];
  for (const at of unsettled) {
    if (
      !step(at.tiles, at.side, kDeepBound, kDeepBudget) &&
      !step(at.tiles, at.side, kFirstBound, Number.POSITIVE_INFINITY)
    ) {
      dead.push(at);
    }
  }
  dead.sort((a, b) => a.tiles.length - b.tiles.length);
  return {
    guards: population.guards,
    sides: walk.sides.length,
    judged,
    dead: dead.map(({ tiles, side }) => `${side} | ${tiles.map(nameOf).join(" ")}`),
    silent,
  };
}

for (const name of offerWalk.populations) {
  describe(`along the picker's own offers in the \`${name}\` population, every offer leads to an accepted side`, () => {
    let run: LiveRun | undefined;
    const runOnce = (): LiveRun => {
      run ??= judgeLive(offerWalk.walk(offerWalk.create(name)));
      return run;
    };

    before(() => {
      runOnce();
    });

    test("after every offer of the alphabet, a side the compiler accepts is found along the picker's offers", () => {
      assert.deepEqual(runOnce().dead.slice(0, 40), [], runOnce().guards);
      assert.equal(runOnce().dead.length, 0, runOnce().guards);
    });

    test("every walked side the compiler does not accept is offered a tile", () => {
      assert.deepEqual(runOnce().silent.slice(0, 40), []);
      assert.equal(runOnce().silent.length, 0);
    });

    test("the sides walked and the offers judged reach their floors", (t) => {
      const { sides, judged } = runOnce();
      t.diagnostic(JSON.stringify({ sides, judged }));
      assert.ok(sides >= FLOORS[name].sides, `sides walked ${sides} below the floor ${FLOORS[name].sides}`);
      assert.ok(judged >= FLOORS[name].judged, `offers judged ${judged} below the floor ${FLOORS[name].judged}`);
    });
  });
}

/** Each population's floors: nine tenths of the counts measured, rounded down. */
const FLOORS: Record<PopulationName, { sides: number; judged: number }> = {
  endingWord: { sides: 1323, judged: 7974 },
  valueTypeChoice: { sides: 1376, judged: 8233 },
  deepStruct: { sides: 1395, judged: 8919 },
  hostOperators: { sides: 2262, judged: 18888 },
  heldValue: { sides: 2237, judged: 18388 },
  assignment: { sides: 392, judged: 2326 },
  valueShaper: { sides: 813, judged: 4255 },
  usageCorpus: { sides: 10909, judged: 176296 },
};

/**
 * Every offer the tile picker makes leads to a side the compiler accepts,
 * along the picker's own offers.
 *
 * The compiler accepts a side when `parseRule` gives it no parse diagnostic
 * and its type diagnostics hold no problem (`DataTypeConverted` reports a
 * conversion applied and is not one).
 *
 * The walk runs in each environment of the nested-call probe
 * (`__fixtures__/nested-call-probe.ts`): the probe's base calls with one
 * family each. From the empty WHEN side, every probe actuator on a DO side and
 * every probe sensor on a WHEN side, it follows the picker's offers up to
 * `kWalkDepth` tiles after the head, over an alphabet: one value tile per type
 * the environment has (a probe literal where the probe has one, `true`, the
 * probe's variable of the `any` type), the nil literal, every operator tile,
 * both parentheses, the probe structs' accessors, the probe's words, and the
 * calls the family adds (in `hostOperators`, sensors that stand as the right
 * operand of an operator whose result another operator carries on). Every
 * offer of the alphabet at every side reached is judged: a depth-first search
 * along the picker's offers over the same alphabet but the family's calls,
 * tried in a fixed order (closing parenthesis, accessors, words, values,
 * operators loosest first, opening parenthesis), looks for a side the
 * compiler accepts within `kFirstBound` tiles after the offer, and for an
 * offer that search does not settle, within `kDeepBound` tiles and
 * `kDeepBudget` sides searched; the walk goes on only after an offer the
 * first search settles. An offer with no accepted side found within the bound
 * fails the spec and is listed by its side. A bound too small for an offer
 * the picker rightly makes shows as such a failure; the bound is raised,
 * never an offer excused.
 *
 * Each environment's counts of sides reached and of offers judged are pinned
 * so the population cannot shrink unseen.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import { type IBrainTileDef, RuleSide } from "@wendoo/core/brain";
import { parseRule, TypeDiagCode } from "@wendoo/core/brain/compiler";
import { buildInsertionContext, getTileOutputType, suggestTiles } from "@wendoo/core/brain/language-service";
import type { BrainTileAccessorDef, BrainTileOperatorDef } from "@wendoo/core/brain/tiles";

import { nestedCallProbe, type ProbeFamily } from "./__fixtures__/nested-call-probe";

/** The most tiles the walk places after its head. */
const kWalkDepth = 3;
/** The most tiles the first search places after an offer it judges. */
const kFirstBound = 4;
/** The most tiles the second search places after an offer the first did not settle. */
const kDeepBound = 9;
/** The most sides the second search searches from one offer. */
const kDeepBudget = 20000;

/** The nil literal's tile id. */
const kNilId = "tile.literal->nil:<nil>->nil";

/** A short name of `tile` for a failure line. */
const nameOf = (tile: IBrainTileDef): string => tile.tileId.replace(/^tile\./, "");

/**
 * The alphabet of the walk in `env`, the environment of `family`, in the order
 * the search tries it: the closing parenthesis, the probe structs' accessors,
 * the probe's words, one value tile per type (a probe literal where the probe
 * has one, `true`, the nil literal, the probe's variable of the `any` type),
 * the calls the family adds (`nestedCallProbe.alphabetCallIds`), every
 * operator tile, loosest first, and the opening parenthesis.
 */
function alphabetOf(env: ReturnType<typeof nestedCallProbe.createEnvironment>, family: ProbeFamily): IBrainTileDef[] {
  const all = env.catalog.getAll().toArray();
  const probeTile = (tile: IBrainTileDef) => tile.tileId.includes(nestedCallProbe.prefix);
  const values = new Map<string, IBrainTileDef>();
  for (const tile of all) {
    const own = tile.kind === "literal" && probeTile(tile);
    const core = tile.tileId === nestedCallProbe.trueId || tile.tileId === kNilId;
    const anyVariable = tile.tileId === nestedCallProbe.variableId("any");
    if (!own && !core && !anyVariable) continue;
    const type = getTileOutputType(tile);
    if (type !== undefined && !values.has(type)) values.set(type, tile);
  }
  const close = env.catalog.get(nestedCallProbe.closeParenId)!;
  const open = env.catalog.get(nestedCallProbe.openParenId)!;
  const structs = new Set(nestedCallProbe.structNames.map(nestedCallProbe.typeIdOf));
  const accessors = all.filter(
    (tile) => tile.kind === "accessor" && structs.has((tile as BrainTileAccessorDef).structTypeId)
  );
  const words = all.filter(
    (tile) => (tile.kind === "modifier" || tile.kind === "parameter") && probeTile(tile) && !tile.hidden
  );
  const operators = all
    .filter((tile) => tile.kind === "operator" && !tile.hidden && !tile.deprecated)
    .sort((a, b) => (a as BrainTileOperatorDef).op.parse.precedence - (b as BrainTileOperatorDef).op.parse.precedence);
  const calls = nestedCallProbe.alphabetCallIds(family).map((id) => env.catalog.get(id)!);
  return [close, ...accessors, ...words, ...values.values(), ...calls, ...operators, open];
}

/**
 * What a run gives: the sides reached, the offers judged, and each offer
 * after which no accepted side was found within the bound, by its side.
 */
type LiveRun = { positions: number; judged: number; dead: string[] };

/** Walks the picker's offers in the environment of `family` and judges every offer of the alphabet. */
function liveRun(family: ProbeFamily): LiveRun {
  const env = nestedCallProbe.createEnvironment(family);
  const alphabet = alphabetOf(env, family);
  const inAlphabet = new Set(alphabet.map((tile) => tile.tileId));
  const calls = new Set(nestedCallProbe.alphabetCallIds(family));
  const order = new Map(alphabet.map((tile, index) => [tile.tileId, index]));
  // A side's key names each tile by a short number, so the memos of a run stay small.
  const numbers = new Map<string, number>();
  const numberOf = (tile: IBrainTileDef): number => {
    let known = numbers.get(tile.tileId);
    if (known === undefined) {
      known = numbers.size;
      numbers.set(tile.tileId, known);
    }
    return known;
  };
  const keyOf = (tiles: readonly IBrainTileDef[], side: RuleSide) => `${side}|${tiles.map(numberOf).join(" ")}`;

  const offered = new Map<string, IBrainTileDef[]>();
  /** The tiles of the alphabet the picker offers after `tiles` on `side`, in the search's order. */
  const offersAt = (tiles: readonly IBrainTileDef[], side: RuleSide): IBrainTileDef[] => {
    const key = keyOf(tiles, side);
    let found = offered.get(key);
    if (found === undefined) {
      const offer = suggestTiles(
        buildInsertionContext({ side, existingTiles: List.from(tiles) }),
        env.catalogs,
        env.services
      );
      found = [...offer.exact.toArray(), ...offer.withConversion.toArray()]
        .map((s) => s.tileDef)
        .filter((tile) => inAlphabet.has(tile.tileId))
        .sort((a, b) => order.get(a.tileId)! - order.get(b.tileId)!);
      offered.set(key, found);
    }
    return found;
  };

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
        env.catalogs,
        env.services.shared.conversions,
        env.services.runtime.types,
        env.services.app.localizer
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
  // The sides a second search may still search; one that runs out settles nothing and remembers no side as dead.
  let budget = Number.POSITIVE_INFINITY;
  /** Whether a side the compiler accepts is found from `tiles` along the picker's offers within `left` tiles. */
  const live = (tiles: readonly IBrainTileDef[], side: RuleSide, left: number): boolean => {
    const key = keyOf(tiles, side);
    const known = searched.get(key);
    if (known !== undefined && (known.live || known.left >= left)) return known.live;
    if (budget <= 0) return false;
    budget--;
    let found = accepts(tiles, side);
    for (const tile of left > 0 && !found ? offersAt(tiles, side) : []) {
      if (calls.has(tile.tileId)) continue;
      if (live([...tiles, tile], side, left - 1)) {
        found = true;
        break;
      }
    }
    if (found || budget > 0) searched.set(key, { live: found, left });
    return found;
  };

  const result: LiveRun = { positions: 0, judged: 0, dead: [] };
  const unsettled: { tiles: IBrainTileDef[]; side: RuleSide }[] = [];
  const visited = new Set<string>();
  const visit = (tiles: readonly IBrainTileDef[], side: RuleSide, left: number): void => {
    const key = keyOf(tiles, side);
    if (visited.has(key)) return;
    visited.add(key);
    result.positions++;
    for (const tile of offersAt(tiles, side)) {
      result.judged++;
      const next = [...tiles, tile];
      if (!live(next, side, kFirstBound)) unsettled.push({ tiles: next, side });
      else if (left > 0) visit(next, side, left - 1);
    }
  };
  visit([], RuleSide.When, kWalkDepth);
  for (const head of env.catalog.getAll().toArray()) {
    if (!head.tileId.includes(nestedCallProbe.prefix)) continue;
    if (head.kind === "actuator") visit([head], RuleSide.Do, kWalkDepth);
    else if (head.kind === "sensor") visit([head], RuleSide.When, kWalkDepth);
  }
  for (const { tiles, side } of unsettled) {
    budget = kDeepBudget;
    if (!live(tiles, side, kDeepBound)) result.dead.push(`${side} | ${tiles.map(nameOf).join(" ")}`);
  }
  return result;
}

for (const family of nestedCallProbe.families) {
  describe(`along the picker's own offers over nested calls with the \`${family}\` family, every offer leads to an accepted side`, () => {
    let run: LiveRun | undefined;
    const runOnce = (): LiveRun => {
      run ??= liveRun(family);
      return run;
    };

    before(() => {
      runOnce();
    });

    test("after every offer of the alphabet, a side the compiler accepts is found along the picker's offers", () => {
      assert.deepEqual(runOnce().dead.slice(0, 40), []);
      assert.equal(runOnce().dead.length, 0);
    });

    test("the sides reached and the offers judged match the pinned counts", (t) => {
      const { positions, judged } = runOnce();
      const measured = { positions, judged };
      t.diagnostic(JSON.stringify(measured));
      assert.deepEqual(measured, EXPECTED_LIVE_POPULATION[family]);
    });
  });
}

/** Each environment's pins; a change to the probe, the alphabet, the bounds or the picker moves them. */
const EXPECTED_LIVE_POPULATION: Record<ProbeFamily, { positions: number; judged: number }> = {
  endingWord: { positions: 7122, judged: 43229 },
  valueTypeChoice: { positions: 7707, judged: 46584 },
  deepStruct: { positions: 8115, judged: 51386 },
  hostOperators: { positions: 14986, judged: 122586 },
};

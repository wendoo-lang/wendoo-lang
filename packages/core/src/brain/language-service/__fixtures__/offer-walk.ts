/**
 * The walk of the tile picker's own offers: its population and the function
 * that walks it, for `tile-suggestions-live-offers.spec.ts`, which asks of
 * every offer of the alphabet at every side walked that it leads to a side the
 * compiler accepts, and `tile-suggestions-sound-by-parse.spec.ts`, which
 * judges the offers at the same sides by the parse. Spec files import this
 * module by relative path; no build compiles it.
 *
 * A population is an environment, its heads (the sides a walk starts from),
 * its alphabet (the tiles the walk follows), the tiles of the alphabet a
 * search does not place, its depth, and one sentence naming the defect class
 * it guards. The walk is breadth first by level over all heads together:
 * level 0 is the heads, and level k + 1 is every side of level k with one
 * tile of the alphabet the picker offers there placed after it, up to the
 * depth; a side is walked once, at the least level any head reaches it at.
 * The walk follows every offer of the alphabet, whatever a judge says of it,
 * so the sides walked depend on the picker alone. The picker is asked once
 * per side (`OfferWalk.offersAt`), and its answer is remembered for every
 * later question there.
 *
 * A targeted head holds the opening tiles of a defect class that first shows
 * deeper than the walk goes from a shorter head, so the walk reaches that
 * class from it; `WalkHead.guards` names the class.
 */

import { List } from "@wendoo/core";
import type { BrainServices, IBrainTileDef, ITileCatalog } from "@wendoo/core/brain";
import { RuleSide } from "@wendoo/core/brain";
import {
  buildInsertionContext,
  getTileOutputType,
  type ParseMeter,
  suggestTiles,
} from "@wendoo/core/brain/language-service";
import type { BrainTileAccessorDef, BrainTileOperatorDef } from "@wendoo/core/brain/tiles";

import { nestedCallProbe } from "./nested-call-probe";

/** The most tiles the walk places after its head. */
const kWalkDepth = 2;

/** The nil literal, the value tile of the nil type in the alphabet. */
const kNilId = "tile.literal->nil:<nil>->nil";

/** A side a walk starts from: its tiles, the rule side it stands on, and, for a targeted head, the class it opens. */
export interface WalkHead {
  readonly tiles: readonly IBrainTileDef[];
  readonly side: RuleSide;
  readonly guards?: string;
}

/** A population the walk walks; see the file header. */
export interface WalkPopulation {
  /** One sentence naming the defect class the population guards. */
  readonly guards: string;
  readonly services: BrainServices;
  readonly catalogs: List<ITileCatalog>;
  readonly heads: readonly WalkHead[];
  /** The tiles the walk follows, in the order a search tries them. */
  readonly alphabet: readonly IBrainTileDef[];
  /** The ids of the tiles of the alphabet a search for an accepted side does not place. */
  readonly walkOnly: ReadonlySet<string>;
  readonly depth: number;
}

/** The picker's offer at a side: every tile offered, the alphabet's share in search order, and the question's meter. */
export interface OfferRecord {
  readonly offered: readonly IBrainTileDef[];
  readonly alphabet: readonly IBrainTileDef[];
  readonly meter: ParseMeter;
}

/** A side the walk walked: its tiles, its rule side, and the picker's offer there. */
export interface WalkedSide {
  readonly tiles: readonly IBrainTileDef[];
  readonly side: RuleSide;
  readonly offer: OfferRecord;
}

/**
 * A walk of one population: the sides walked, in walk order, and the
 * remembered questions. `offersAt` gives the offer at any side, asking the
 * picker only at a side not asked before; `keyOf` names a side for a judge's
 * own memo.
 */
export interface OfferWalk {
  readonly population: WalkPopulation;
  readonly sides: readonly WalkedSide[];
  offersAt(tiles: readonly IBrainTileDef[], side: RuleSide): OfferRecord;
  keyOf(tiles: readonly IBrainTileDef[], side: RuleSide): string;
}

/** An environment of the nested-call probe. */
type ProbeEnvironment = ReturnType<typeof nestedCallProbe.createEnvironment>;

/**
 * The alphabet of a probe population in `env`, in the order a search tries
 * it: the closing parenthesis, the probe structs' accessors, the probe's
 * words, one value tile per type (a probe literal where the probe has one,
 * `true`, the nil literal, the probe's variable of the `any` type), the tiles
 * of `calls`, every operator tile, loosest first, and the opening parenthesis.
 */
function probeAlphabet(env: ProbeEnvironment, calls: readonly string[]): IBrainTileDef[] {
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
  return [
    env.catalog.get(nestedCallProbe.closeParenId)!,
    ...accessors,
    ...words,
    ...values.values(),
    ...calls.map((id) => env.catalog.get(id)!),
    ...operators,
    env.catalog.get(nestedCallProbe.openParenId)!,
  ];
}

/**
 * The calls the walk places where a value stands, as a held value or inside
 * one, beside the calls it starts from: the inline holder
 * `numberOfOuterNumber`, the `Outer` sensor that takes a word and a parameter
 * (`outerFastOrAmount`), and the base's `outerFrom`, whose number is required
 * and which declares no word. A search for an accepted side does not place
 * them.
 */
const kHeldValueCalls: readonly string[] = ["numberOfOuterNumber", "outerFastOrAmount", "outerFrom"].map(
  nestedCallProbe.sensorId
);

/**
 * The population `heldValue`, in an environment of core and the probe module
 * with the family `heldValue`: holders that tell their bare values apart by
 * type and the `Outer` sensors that stand as a value such a holder turned
 * away. Its heads are the empty WHEN side, every probe call alone, and the
 * targeted head `holdOuterNumber ( numberOfOuterNumber nil` on a DO side; its
 * alphabet adds `kHeldValueCalls`; it walks two tiles deep.
 *
 * The walk's justification: the offers at a side that holds a value its
 * tier turned away depend on which argument each earlier value went
 * to, by type, so a gate of the picker that answers wrongly there shows at
 * combinations of holder, value and call that a written list does not
 * foresee. One such is a struct sensor offered under a prefix operator in a
 * holder's argument of the `any` type (`takeAnything neg outerFrom`): the
 * offer leads to no side the compiler accepts, and this walk lists it where
 * every written case passes.
 */
function heldValuePopulation(): WalkPopulation {
  const env = nestedCallProbe.createEnvironment("heldValue");
  const heads: WalkHead[] = [{ tiles: [], side: RuleSide.When }];
  for (const head of env.catalog.getAll().toArray()) {
    if (!head.tileId.includes(nestedCallProbe.prefix)) continue;
    if (head.kind === "actuator") heads.push({ tiles: [head], side: RuleSide.Do });
    else if (head.kind === "sensor") heads.push({ tiles: [head], side: RuleSide.When });
  }
  heads.push({
    tiles: [
      nestedCallProbe.actuatorId("holdOuterNumber"),
      nestedCallProbe.openParenId,
      nestedCallProbe.sensorId("numberOfOuterNumber"),
      kNilId,
    ].map((id) => env.catalog.get(id)!),
    side: RuleSide.Do,
    guards:
      "A value offered to an inline holder after its first value where the holder stands in a group as another holder's argument.",
  });
  return {
    guards:
      "An offer into or after a value its holder's tier turned away that no reader makes a type the holder's other argument takes.",
    services: env.services,
    catalogs: env.catalogs,
    heads,
    alphabet: probeAlphabet(env, kHeldValueCalls),
    walkOnly: new Set(kHeldValueCalls),
    depth: kWalkDepth,
  };
}

/** Walks `population` breadth first by level over all its heads; see the file header. */
function walkPopulation(population: WalkPopulation): OfferWalk {
  const inAlphabet = new Set(population.alphabet.map((tile) => tile.tileId));
  const order = new Map(population.alphabet.map((tile, index) => [tile.tileId, index]));
  // A side's key names each tile by a short number, so the memos of a walk stay small.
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

  const asked = new Map<string, OfferRecord>();
  const offersAt = (tiles: readonly IBrainTileDef[], side: RuleSide): OfferRecord => {
    const key = keyOf(tiles, side);
    let record = asked.get(key);
    if (record === undefined) {
      const meter: ParseMeter = { parses: 0, trials: 0 };
      const context = buildInsertionContext({ side, existingTiles: List.from(tiles) });
      const offer = suggestTiles(context, population.catalogs, population.services, meter);
      const offered = [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef);
      const alphabet = offered
        .filter((tile) => inAlphabet.has(tile.tileId))
        .sort((a, b) => order.get(a.tileId)! - order.get(b.tileId)!);
      record = { offered, alphabet, meter };
      asked.set(key, record);
    }
    return record;
  };

  const sides: WalkedSide[] = [];
  const walked = new Set<string>();
  let frontier: { tiles: readonly IBrainTileDef[]; side: RuleSide }[] = [...population.heads];
  for (let level = 0; level <= population.depth; level++) {
    const next: typeof frontier = [];
    for (const { tiles, side } of frontier) {
      const key = keyOf(tiles, side);
      if (walked.has(key)) continue;
      walked.add(key);
      const offer = offersAt(tiles, side);
      sides.push({ tiles, side, offer });
      if (level === population.depth) continue;
      for (const tile of offer.alphabet) next.push({ tiles: [...tiles, tile], side });
    }
    frontier = next;
  }
  return { population, sides, offersAt, keyOf };
}

/** The walk of the tile picker's own offers: the creation of its population, and the walk of it. */
export const offerWalk = {
  create: heldValuePopulation,
  walk: walkPopulation,
};

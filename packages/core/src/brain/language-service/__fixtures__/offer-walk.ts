/**
 * The walk of the tile picker's own offers: the populations it walks and the
 * function that walks one, for `tile-suggestions-live-offers.spec.ts`, which
 * asks of every offer of the alphabet at every side walked that it leads to a
 * side the compiler accepts, and `tile-suggestions-sound-by-parse.spec.ts`,
 * which judges the offers at the same sides by the parse. Spec files import
 * this module by relative path; no build compiles it.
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

import { coreModule, createWendooEnvironment, List } from "@wendoo/core";
import type { BrainServices, IBrainTileDef, ITileCatalog } from "@wendoo/core/brain";
import { RuleSide } from "@wendoo/core/brain";
import {
  buildInsertionContext,
  getTileOutputType,
  type ParseMeter,
  suggestTiles,
} from "@wendoo/core/brain/language-service";
import { type BrainTileAccessorDef, type BrainTileOperatorDef, BrainTileShaperDef } from "@wendoo/core/brain/tiles";
import {
  type BrainActionCallSpec,
  bag,
  mkShaperActionDescriptor,
  mkShaperCallDef,
  mod,
  NIL_VALUE,
  optional,
  param,
  type ShaperSignature,
  seq,
} from "@wendoo/core/runtime";

import { nestedCallProbe, type ProbeFamily } from "./nested-call-probe";

/** The most tiles a walk places after its head; the value shapers' walk goes deeper. */
const kWalkDepth = 2;
/** The most tiles the walk of the value shapers places after its head: a value, a shaper and a tile after it. */
const kValueShaperWalkDepth = 3;

/** The core tiles the populations name by id. */
const kNilId = "tile.literal->nil:<nil>->nil";
const kEqualId = "tile.op->eq";
const kAssignId = "tile.op->assign";
const kAddId = "tile.op->add";
const kLessThanId = "tile.op->lt";
const kAndId = "tile.op->and";
const kCountId = "tile.shaper->count";
const kThresholdId = "tile.shaper->threshold";
const kAboveId = "tile.parameter->above";
const kBelowId = "tile.parameter->below";

/** A side a walk starts from: its tiles, the rule side it stands on, and, for a targeted head, the class it opens. */
export interface WalkHead {
  readonly tiles: readonly IBrainTileDef[];
  readonly side: RuleSide;
  readonly guards?: string;
}

/** The name of a population: a family of the nested-call probe, `assignment` or `valueShaper`. */
export type PopulationName = ProbeFamily | "assignment" | "valueShaper";

/** A population the walk walks; see the file header. */
export interface WalkPopulation {
  readonly name: PopulationName;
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

/** The defect class each probe family's population guards. */
const kFamilyGuards: Record<ProbeFamily, string> = {
  endingWord:
    "An offer beside a struct sensor whose result waits for a reader that leaves no word to end the sensor, so no reader can follow.",
  valueTypeChoice:
    "A bare value offered to a struct sensor's choice whose type selects an option with no word to end the sensor, so its waiting result is never read.",
  deepStruct:
    "A struct value offered for a path of accessors, or an offer after one, that no path completes to a type taken where the value stands.",
  hostOperators:
    "An offer of a host's operator, overload or type, or of a sensor as an operand of one, whose result no operator carries on to a type taken where it stands.",
  heldValue:
    "An offer into or after a value its holder's tier turned away that no reader makes a type the holder's other argument takes.",
};

/** A targeted head of a family: the ids of its tiles, its rule side, and the class it opens. */
type TargetedHead = { readonly ids: readonly string[]; readonly side: RuleSide; readonly guards: string };

/** `nil equal to` on a WHEN side. */
const kNilEqualHead: TargetedHead = {
  ids: [kNilId, kEqualId],
  side: RuleSide.When,
  guards:
    "A struct value offered as the right operand of `equal to` over the nil literal, after which a tile is offered that leaves the struct unread.",
};

/** `checkInner ( nil` on a WHEN side. */
const kArgumentGroupHead: TargetedHead = {
  ids: [nestedCallProbe.sensorId("checkInner"), nestedCallProbe.openParenId, kNilId],
  side: RuleSide.When,
  guards:
    "An operator offered for the right operand of `equal to` over the nil literal in a group that is a call's struct argument.",
};

/** `watch outer` on a WHEN side: the parameter word `outer`, whose value is an `Outer`. */
const kStructParameterHead: TargetedHead = {
  ids: [nestedCallProbe.sensorId("watch"), nestedCallProbe.parameterId("outer")],
  side: RuleSide.When,
  guards: "An operator offered after the nil literal in a group that is the value of a parameter of a struct type.",
};

/** `outerMaybeInnerFastOrOuter ( nil` on a WHEN side. */
const kChoiceGroupHead: TargetedHead = {
  ids: [nestedCallProbe.sensorId("outerMaybeInnerFastOrOuter"), nestedCallProbe.openParenId, kNilId],
  side: RuleSide.When,
  guards:
    "An operator offered for the right operand of `equal to` over the nil literal in a group that is the bare value of a struct sensor's choice.",
};

/** `holdOuterNumber ( numberOfOuterNumber nil` on a DO side. */
const kGroupedHolderHead: TargetedHead = {
  ids: [
    nestedCallProbe.actuatorId("holdOuterNumber"),
    nestedCallProbe.openParenId,
    nestedCallProbe.sensorId("numberOfOuterNumber"),
    kNilId,
  ],
  side: RuleSide.Do,
  guards:
    "A value offered to an inline holder after its first value where the holder stands in a group as another holder's argument.",
};

/** The targeted heads each family's population starts from beside its own; a head whose class the base calls alone open is in one family. */
const kTargetedHeads: Record<ProbeFamily, readonly TargetedHead[]> = {
  endingWord: [kNilEqualHead, kArgumentGroupHead, kStructParameterHead],
  valueTypeChoice: [kNilEqualHead, kChoiceGroupHead],
  deepStruct: [kNilEqualHead],
  hostOperators: [],
  heldValue: [kGroupedHolderHead],
};

/** An environment of the nested-call probe. */
type ProbeEnvironment = ReturnType<typeof nestedCallProbe.createEnvironment>;

/**
 * The alphabet of a probe population in `env`, in the order a search tries
 * it: the closing parenthesis, the probe structs' accessors, the probe's
 * words, one value tile per type (a probe literal where the probe has one,
 * `true`, the nil literal, the probe's variable of the `any` type), the tiles
 * of `variables`, the tiles of `calls`, every operator tile, loosest first,
 * and the opening parenthesis.
 */
function probeAlphabet(
  env: ProbeEnvironment,
  calls: readonly string[],
  variables: readonly string[] = []
): IBrainTileDef[] {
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
  const tilesOf = (ids: readonly string[]) => ids.map((id) => env.catalog.get(id)!);
  return [
    env.catalog.get(nestedCallProbe.closeParenId)!,
    ...accessors,
    ...words,
    ...values.values(),
    ...tilesOf(variables),
    ...tilesOf(calls),
    ...operators,
    env.catalog.get(nestedCallProbe.openParenId)!,
  ];
}

/**
 * The population of the probe family `family`, in an environment of core and
 * the probe module with that family alone. Its heads are the empty WHEN side,
 * every probe call alone, and the family's targeted heads; its alphabet adds
 * the calls the family names for it (`nestedCallProbe.alphabetCallIds`).
 */
function familyPopulation(family: ProbeFamily): WalkPopulation {
  const env = nestedCallProbe.createEnvironment(family);
  const calls = nestedCallProbe.alphabetCallIds(family);
  const heads: WalkHead[] = [{ tiles: [], side: RuleSide.When }];
  for (const head of env.catalog.getAll().toArray()) {
    if (!head.tileId.includes(nestedCallProbe.prefix)) continue;
    if (head.kind === "actuator") heads.push({ tiles: [head], side: RuleSide.Do });
    else if (head.kind === "sensor") heads.push({ tiles: [head], side: RuleSide.When });
  }
  for (const { ids, side, guards } of kTargetedHeads[family]) {
    heads.push({ tiles: ids.map((id) => env.catalog.get(id)!), side, guards });
  }
  return {
    name: family,
    guards: kFamilyGuards[family],
    services: env.services,
    catalogs: env.catalogs,
    heads,
    alphabet: probeAlphabet(env, calls),
    walkOnly: new Set(calls),
    depth: kWalkDepth,
  };
}

/**
 * The population `assignment`, in an environment of core and the probe
 * module with no family, on a DO side, the only side the assignment operator
 * is placed on. Its heads are the empty side and sides that hold an open
 * assignment or a group an assignment may open in, one of them targeted. Its
 * alphabet holds no calls and adds the probe's variables of a number, an
 * `Outer` and an `Inner` after its value tiles.
 */
function assignmentPopulation(): WalkPopulation {
  const env = nestedCallProbe.createEnvironment();
  const tile = (id: string) => env.catalog.get(id)!;
  const [number, anything, outer] = ["number", "any", "Outer"].map((name) => tile(nestedCallProbe.variableId(name)));
  const [assign, add, open] = [tile(kAssignId), tile(kAddId), tile(nestedCallProbe.openParenId)];
  const heads: WalkHead[] = [
    [],
    [number, assign],
    [anything, assign],
    [outer, assign],
    [number, assign, anything, assign],
    [number, add, open],
  ].map((tiles) => ({ tiles, side: RuleSide.Do }));
  heads.push({
    tiles: [number, assign, anything, assign, open],
    side: RuleSide.Do,
    guards:
      "An offer in a group that is the value of an assignment to a target of the `any` type standing as another assignment's value.",
  });
  const variables = ["number", "Outer", "Inner"].map(nestedCallProbe.variableId);
  return {
    name: "assignment",
    guards:
      "An offer in or after an assignment whose value its target does not store, or whose result does not settle where the assignment stands.",
    services: env.services,
    catalogs: env.catalogs,
    heads,
    alphabet: probeAlphabet(env, [], variables),
    walkOnly: new Set(),
    depth: kWalkDepth,
  };
}

/**
 * The probe's value shapers of the population `valueShaper`: key, what each
 * reads and produces, by probe type name, and its call spec.
 */
const kValueShapers: readonly (readonly [key: string, reads: string, produces: string, spec: BrainActionCallSpec])[] = [
  ["smoothen", "number", "number", bag(optional(param("anon.number", { anonymous: true })))],
  ["capAt", "number", "number", bag(param("anon.number", { anonymous: true }))],
  ["outerAt", "number", "Outer", bag(optional(mod(`${nestedCallProbe.prefix}fast`)))],
  [
    "outerAfter",
    "number",
    "Outer",
    bag(seq(param("anon.number", { anonymous: true }), mod(`${nestedCallProbe.prefix}fast`))),
  ],
];

/**
 * The population `valueShaper`, in an environment of core and the probe
 * module with no family, with core's value shapers `count` (a bit to a number)
 * and `threshold` (a number to a boolean, the optional words `above` and
 * `below` each with a number, in either order), and four of the probe's:
 * `smoothen` (a number to a number, an optional bare number), `capAt` (the
 * same, the number required), `outerAt` (a number to an `Outer`, which `fast`
 * ends right after its tile) and `outerAfter` (a number to an `Outer`, which
 * `fast` ends only after a number). Its heads are the empty WHEN side,
 * `someNumber` and `outerOf` on it, and `takeNumber` and `takeOuter` on the
 * DO side; its alphabet is the closing parenthesis, the accessors of `Outer`
 * and `Inner`, `fast`, `above`, `below`, a number, `true`, an `Outer`, the
 * shapers, `and`, `less than`, `+` and the opening parenthesis, in that search
 * order; it walks three tiles deep.
 */
function valueShaperPopulation(): WalkPopulation {
  const services = createWendooEnvironment({ modules: [coreModule(), nestedCallProbe.module()] }).brainServices;
  const env = { services, catalog: services.edit.tiles, catalogs: List.from<ITileCatalog>([services.edit.tiles]) };
  const exec = { exec: () => NIL_VALUE };
  const shapers = kValueShapers.map(([key, reads, produces, spec]) => {
    const signature: ShaperSignature = {
      reads: "value",
      inputType: nestedCallProbe.typeIdOf(reads),
      produces: "value",
      outputType: nestedCallProbe.typeIdOf(produces),
    };
    const callDef = mkShaperCallDef(spec);
    const descriptor = mkShaperActionDescriptor({ id: 0, name: key, callDef, isAsync: false, fn: exec }, signature);
    const shaper = new BrainTileShaperDef(`${nestedCallProbe.prefix}${key}`, descriptor);
    env.catalog.registerTileDef(shaper);
    return shaper;
  });
  const tile = (id: string) => env.catalog.get(id)!;
  const accessors = [
    ...["n", "flag", "inner"].map((field) => tile(nestedCallProbe.accessorId("Outer", field))),
    ...["m", "s"].map((field) => tile(nestedCallProbe.accessorId("Inner", field))),
  ];
  const coreShapers = [kCountId, kThresholdId].map(tile);
  const heads: WalkHead[] = [
    { tiles: [], side: RuleSide.When },
    { tiles: [tile(nestedCallProbe.sensorId("someNumber"))], side: RuleSide.When },
    { tiles: [tile(nestedCallProbe.sensorId("outerOf"))], side: RuleSide.When },
    { tiles: [tile(nestedCallProbe.actuatorId("takeNumber"))], side: RuleSide.Do },
    { tiles: [tile(nestedCallProbe.actuatorId("takeOuter"))], side: RuleSide.Do },
  ];
  return {
    name: "valueShaper",
    guards:
      "A value shaper offered after what it cannot read or where its output stands unread, or a tile offered after one, that leads to no side the compiler accepts.",
    services: env.services,
    catalogs: env.catalogs,
    heads,
    alphabet: [
      tile(nestedCallProbe.closeParenId),
      ...accessors,
      tile(nestedCallProbe.modifierId("fast")),
      tile(kAboveId),
      tile(kBelowId),
      tile(nestedCallProbe.literalId("number")),
      tile(nestedCallProbe.trueId),
      tile(nestedCallProbe.literalId("Outer")),
      ...coreShapers,
      ...shapers,
      tile(kAndId),
      tile(kLessThanId),
      tile(kAddId),
      tile(nestedCallProbe.openParenId),
    ],
    walkOnly: new Set(),
    depth: kValueShaperWalkDepth,
  };
}

/** Every population, in the order the specs walk them. */
const kPopulations: readonly PopulationName[] = [...nestedCallProbe.families, "assignment", "valueShaper"];

/** Creates the population `name`, its environment included. */
function createPopulation(name: PopulationName): WalkPopulation {
  if (name === "assignment") return assignmentPopulation();
  if (name === "valueShaper") return valueShaperPopulation();
  return familyPopulation(name);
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

/** The walk of the tile picker's own offers: its populations, the creation of each, and the walk of one. */
export const offerWalk = {
  populations: kPopulations,
  create: createPopulation,
  walk: walkPopulation,
};

/**
 * Pins the candidate strip's decision logic: what the oracle's suggestions
 * flatten into, how filter text ranks the offering, how the default ranker
 * orders the offering by category priority and then by provenance, how the
 * best-next row orders operators and values on a WHEN side, which
 * candidate leads the offering, that typed digits, a `$name` and an unknown
 * word offer no chip, that a later word of a label reaches its tile, that an
 * operator symbol reaches its operator, and that matching folds the query and
 * the candidate text alike.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { BitSet, List } from "@wendoo/core";
import type { BrainServices, IBrainTileDef, ITileCatalog } from "@wendoo/core/brain";
import {
  CoreCapabilityBits,
  CoreControlFlowId,
  CoreLiteralFactoryId,
  CoreVariableFactoryId,
  isVariableFactoryTileId,
  LiteralDisplayFormats,
  mkControlFlowTileId,
  mkLiteralFactoryTileId,
  mkModifierTileId,
  mkOperatorTileId,
  mkVariableFactoryTileId,
  percentFormat,
  RuleSide,
} from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices, __test__mkShaperTileDef } from "@wendoo/core/brain/__test__";
import {
  buildInsertionContext,
  suggestTiles,
  TileCompatibility,
  type TileSuggestion,
  type TileSuggestionResult,
} from "@wendoo/core/brain/language-service";
import { BrainDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import {
  BrainTileActuatorDef,
  type BrainTileFactoryDef,
  BrainTileLiteralDef,
  BrainTileModifierDef,
  BrainTileSensorDef,
  BrainTileShaperDef,
  BrainTileVariableDef,
  createAccessorTileDef,
  manufactureLiteralTile,
  manufactureVariableTile,
  TileCatalog,
} from "@wendoo/core/brain/tiles";
import {
  bag,
  CoreHostActions,
  CoreOpId,
  CoreTypeIds,
  choice,
  mkActionDescriptor,
  mkActuatorTileId,
  mkCallDef,
  mkSensorTileId,
  mkShaperTileId,
  mod,
  optional,
  type ShaperSignature,
  type TypeId,
  VOID_VALUE,
} from "@wendoo/core/runtime";
import type { ArmedTileTarget } from "./ArmedTargetContext";
import {
  arrangeCandidateSubcategories,
  buildStripCandidates,
  type CandidateProvenanceContext,
  candidateProvenanceBand,
  categoryPriorityCandidateRanker,
  classifyTileMatch,
  filterStripCandidates,
  groupStripCandidates,
  highlightedStripOption,
  identityCandidateRanker,
  isUnknownFilterText,
  kBestNextBandKey,
  leadStripCandidate,
  leadStripCursor,
  orderBestNext,
  resolveStripOffering,
  type StripCandidate,
  stripOptionId,
  tileCandidateGroup,
  toCandidateEntries,
  typesReadThroughFields,
  visibleStripOptions,
} from "./candidate-strip-model";
import { kBestNextCandidateCount } from "./hooks/useCandidateStrip";
import type { TileSourceLibrary } from "./tile-library-groups";
import { resolveTileVisualFrom } from "./tile-visual-utils";

let services: BrainServices;

/** The match quality each sensor of the "see" collision set carries against the filter text "see". */
type SeeMatchTier = "fuzzy" | "substring" | "prefixFirst" | "prefixSecond" | "exact";

let seeTileIds: Record<SeeMatchTier, string>;

/** Tile ids of the actuators registered for the DO-side ranking assertions, in registration order. */
let rankingActuatorTileIds: string[];

/**
 * Register real sensor tiles whose labels all match the filter text "see" at
 * different qualities, in worst-match-first order so the oracle offers them
 * that way. Returns each sensor's tile id, keyed by the quality its label
 * matches "see" with.
 */
function registerSeeCollisionSensors(): Record<SeeMatchTier, string> {
  const specs: readonly (readonly [SeeMatchTier, string, string, number])[] = [
    ["fuzzy", "strip-see-fuzzy", "previous page", 4900],
    ["substring", "strip-see-substring", "oversee", 4901],
    ["prefixFirst", "strip-see-prefix-first", "seesaw", 4902],
    ["prefixSecond", "strip-see-prefix-second", "seeds", 4903],
    ["exact", "strip-see-exact", "see", 4904],
  ];
  const tileIds = {} as Record<SeeMatchTier, string>;
  for (const [tier, sensorId, label, fnId] of specs) {
    const fnEntry = services.runtime.functions.register(
      fnId,
      sensorId,
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag())
    );
    const tileDef = new BrainTileSensorDef(sensorId, mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Boolean), {
      metadata: { label },
    });
    services.edit.tiles.registerTileDef(tileDef);
    tileIds[tier] = tileDef.tileId;
  }
  return tileIds;
}

/**
 * Register real actuator tiles so the empty DO side offers more actions than
 * the core catalog alone does. Returns their tile ids in registration order.
 */
function registerRankingActuators(): string[] {
  const specs: readonly (readonly [string, string, number])[] = [
    ["strip-rank-move", "move", 4905],
    ["strip-rank-turn", "turn", 4906],
    ["strip-rank-glide", "glide", 4907],
  ];
  const tileIds: string[] = [];
  for (const [actuatorId, label, fnId] of specs) {
    const fnEntry = services.runtime.functions.register(
      fnId,
      actuatorId,
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag())
    );
    const tileDef = new BrainTileActuatorDef(actuatorId, mkActionDescriptor("actuator", fnEntry), {
      metadata: { label },
    });
    services.edit.tiles.registerTileDef(tileDef);
    tileIds.push(tileDef.tileId);
  }
  return tileIds;
}

/** Namespace of the project whose own compiled TypeScript the provenance probes stand in for. */
const kProjectNamespace = "strip-provenance-project";

/** Coordinate of the installed library the library-provenance probe is attributed to. */
const kLibraryCoordinate = "strip-owner/strip-lib";

/** Coordinate of the second installed library, registered after the first and named ahead of it. */
const kSecondLibraryCoordinate = "strip-owner/strip-lib-alt";

/** Display name of {@link kLibraryCoordinate}, which sorts after {@link kSecondLibraryName}. */
const kLibraryName = "Zephyr Motors";

/** Display name of {@link kSecondLibraryCoordinate}, which sorts ahead of {@link kLibraryName}. */
const kSecondLibraryName = "Aster Sensors";

/** The installed libraries the subcategory arrangement resolves display names against. */
const installedLibraries: readonly TileSourceLibrary[] = [
  { coordinate: kLibraryCoordinate, name: kLibraryName },
  { coordinate: kSecondLibraryCoordinate, name: kSecondLibraryName },
];

/** The layer a provenance probe sensor stands in for. */
type ProvenanceProbe = "library" | "libraryAlt" | "project" | "platform";

let provenanceSensorTileIds: Record<ProvenanceProbe, string>;

/** Tile id of the platform-level page sensor, which files under the page group. */
let platformPageSensorTileId: string;

/**
 * Register real sensors covering each provenance layer, in library-then-project-
 * then-platform order so the oracle offers them in an order the band sort has to
 * change, and a second library sensor last whose library is named ahead of the
 * first. The platform sensor carries no identity namespace, exactly as a host
 * app's own registrations do. Returns each sensor's tile id keyed by its layer.
 */
function registerProvenanceSensors(): Record<ProvenanceProbe, string> {
  const specs: readonly (readonly [ProvenanceProbe, string, string, number, string | undefined])[] = [
    ["library", "strip-prov-library", "scan", 4910, kLibraryCoordinate],
    ["project", "strip-prov-project", "sniff", 4911, kProjectNamespace],
    ["platform", "strip-prov-platform", "listen", 4912, undefined],
    ["libraryAlt", "strip-prov-library-alt", "ping", 4914, kSecondLibraryCoordinate],
  ];
  const tileIds = {} as Record<ProvenanceProbe, string>;
  for (const [probe, sensorId, label, fnId, namespace] of specs) {
    const fnEntry = services.runtime.functions.register(
      fnId,
      sensorId,
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag())
    );
    const tileDef = new BrainTileSensorDef(sensorId, mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Boolean), {
      metadata: { label },
      userIdentity: namespace === undefined ? undefined : { namespace, actionId: sensorId },
    });
    services.edit.tiles.registerTileDef(tileDef);
    tileIds[probe] = tileDef.tileId;
  }
  return tileIds;
}

/**
 * Register a platform-level page sensor. Page sensors file under the page
 * group, so this tile ranks in the content tier on the WHEN side while
 * carrying application provenance. Returns its tile id.
 */
function registerPlatformPageSensor(): string {
  const fnEntry = services.runtime.functions.register(
    4913,
    "strip-prov-page",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(bag())
  );
  const tileDef = new BrainTileSensorDef("strip-prov-page", mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Number), {
    metadata: { label: "distance" },
    capabilities: new BitSet().set(CoreCapabilityBits.PageSensor),
  });
  services.edit.tiles.registerTileDef(tileDef);
  return tileDef.tileId;
}

/** Modifier ids of the object sensor's two object modifiers. */
const objectModifierIds = {
  carnivore: "strip-object-carnivore",
  plant: "strip-object-plant",
} as const;

/** Tile id of the object modifier `modifierId` names. */
function objectModifierTileId(modifierId: string): string {
  return mkModifierTileId(modifierId);
}

/**
 * Register object modifier tiles labelled as the host apps' own object tiles
 * are: the label, which the chip carries, is the noun a user types.
 */
function registerObjectModifiers(): void {
  const specs: readonly (readonly [string, string])[] = [
    [objectModifierIds.carnivore, "carnivore"],
    [objectModifierIds.plant, "plant"],
  ];
  for (const [tileId, label] of specs) {
    services.edit.tiles.registerTileDef(new BrainTileModifierDef(tileId, { metadata: { label } }));
  }
}

/** Tile id of the sensor labelled with an accented word the search fold reaches without its accent. */
let accentedSensorTileId: string;

/**
 * Register a sensor whose label carries an accented Latin character. Returns its
 * tile id.
 */
function registerAccentedSensor(): string {
  const fnEntry = services.runtime.functions.register(
    4916,
    "strip-fold-accented",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(bag())
  );
  const tileDef = new BrainTileSensorDef(
    "strip-fold-accented",
    mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Boolean),
    { metadata: { label: "café" } }
  );
  services.edit.tiles.registerTileDef(tileDef);
  return tileDef.tileId;
}

/** Tile id of the sensor whose one optional slot takes an object modifier. */
let objectSensorTileId: string;

/** Register a sensor shaped like the apps' object sensors: one optional choice of object modifiers. */
function registerObjectSensor(): string {
  const fnEntry = services.runtime.functions.register(
    4915,
    "strip-object-sensor",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(bag(optional(choice(mod(objectModifierIds.carnivore), mod(objectModifierIds.plant)))))
  );
  const tileDef = new BrainTileSensorDef(
    "strip-object-sensor",
    mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Boolean),
    { metadata: { label: "bump" } }
  );
  services.edit.tiles.registerTileDef(tileDef);
  return tileDef.tileId;
}

/** Where a label-alias rank probe carries the noun in its label. */
type LabelAliasRankProbe = "aliasOnly" | "wholeLabel";

let labelAliasRankTileIds: Record<LabelAliasRankProbe, string>;

/**
 * Register a pair of sensors sharing one noun: `aliasOnly` carries it as a
 * later word of its label, and `wholeLabel` is labelled the noun itself.
 * `aliasOnly` registers first, so the oracle offers it ahead of the tile the
 * noun has to lead with.
 */
function registerLabelAliasRankSensors(): Record<LabelAliasRankProbe, string> {
  const specs: readonly (readonly [LabelAliasRankProbe, string, string, number])[] = [
    ["aliasOnly", "strip-alias-later-word", "clear the beacon", 4917],
    ["wholeLabel", "strip-alias-whole-label", "beacon", 4918],
  ];
  const tileIds = {} as Record<LabelAliasRankProbe, string>;
  for (const [probe, sensorId, label, fnId] of specs) {
    const fnEntry = services.runtime.functions.register(
      fnId,
      sensorId,
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag())
    );
    const tileDef = new BrainTileSensorDef(sensorId, mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Boolean), {
      metadata: { label },
    });
    services.edit.tiles.registerTileDef(tileDef);
    tileIds[probe] = tileDef.tileId;
  }
  return tileIds;
}

before(() => {
  services = __test__createBrainServices();
  seeTileIds = registerSeeCollisionSensors();
  rankingActuatorTileIds = registerRankingActuators();
  provenanceSensorTileIds = registerProvenanceSensors();
  platformPageSensorTileId = registerPlatformPageSensor();
  registerObjectModifiers();
  objectSensorTileId = registerObjectSensor();
  accentedSensorTileId = registerAccentedSensor();
  labelAliasRankTileIds = registerLabelAliasRankSensors();
});

/** Folds text for search the way the strip's localizer folds it. */
function foldText(text: string): string {
  return services.app.localizer.foldForSearch(text);
}

function coreTile(tileId: string): IBrainTileDef {
  const tileDef = services.edit.tiles.get(tileId);
  assert.ok(tileDef, `core tile not registered: ${tileId}`);
  return tileDef;
}

/** A candidate over a real tile def, labelled for the filter and commit assertions. */
function candidate(tileId: string, label: string): StripCandidate {
  const tileDef = coreTile(tileId);
  return {
    key: `${tileId}:${label}`,
    tileDef,
    label,
    group: tileCandidateGroup(tileDef),
    viaConversion: false,
  };
}

/** A candidate over a real tile def that fits its position only through a conversion. */
function conversionCandidate(tileId: string, label: string): StripCandidate {
  return { ...candidate(tileId, label), key: `conv:${tileId}:${label}`, viaConversion: true };
}

function suggestion(tileId: string, conversionCost: number): TileSuggestion {
  return {
    tileDef: coreTile(tileId),
    compatibility: conversionCost === 0 ? TileCompatibility.Exact : TileCompatibility.Conversion,
    conversionCost,
  };
}

function result(exact: TileSuggestion[], withConversion: TileSuggestion[]): TileSuggestionResult {
  return { exact: List.from(exact), withConversion: List.from(withConversion) };
}

/**
 * The label the strip puts on a tile's chip, exactly as the strip itself
 * resolves it from a host supplying no visual resolver: the tile's own label,
 * else its kind's default label (a variable's name, a literal's formatted
 * value, an accessor's field name, an output's name, or the catalog fallback).
 */
function stripLabel(tileDef: IBrainTileDef): string {
  return resolveTileVisualFrom(undefined, tileDef).label;
}

/** What an offering is built for beyond the side it is armed on. */
interface OfferingOptions {
  /** The type the armed position expects, which narrows the offering to tiles that produce it. */
  expectedType?: TypeId;
  /** Runs against the fresh brain before the oracle is queried, so its catalog can be populated. */
  prepare?: (brain: BrainDef) => void;
}

/** The oracle's offering for an empty side of a fresh brain's first rule, with the target that arms that side. */
function offeringForEmptySide(
  side: RuleSide,
  options: OfferingOptions = {}
): {
  candidates: StripCandidate[];
  brain: BrainDef;
  target: ArmedTileTarget;
} {
  const brain = BrainDef.emptyBrainDef(services);
  options.prepare?.(brain);
  const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
  const catalogs = List.from<ITileCatalog>([services.edit.tiles, brain.catalog()]).asReadonly();
  const tileSet = side === RuleSide.When ? rule.when() : rule.do();
  const context = buildInsertionContext({
    side,
    expectedType: options.expectedType,
    existingTiles: tileSet.tiles(),
    ruleDef: rule,
  });
  const suggested = suggestTiles(context, catalogs, services);
  return {
    candidates: buildStripCandidates(suggested, stripLabel),
    brain,
    target: { ruleDef: rule, side, mode: "append", onTileSelected: () => true },
  };
}

/** The oracle's offering for the empty WHEN side of a fresh brain's first rule. */
function offeringForEmptyWhenSide(): { candidates: StripCandidate[]; brain: BrainDef; target: ArmedTileTarget } {
  return offeringForEmptySide(RuleSide.When);
}

/** The tile ids of the "see" collision sensors present in `candidates`, in list order. */
function seeCollisionOrder(candidates: readonly StripCandidate[]): string[] {
  const collisionIds = new Set(Object.values(seeTileIds));
  return candidates.map((c) => c.tileDef.tileId).filter((tileId) => collisionIds.has(tileId));
}

const onPageEnteredTileId = mkSensorTileId(CoreHostActions.OnPageEntered.key);
const timeoutTileId = mkSensorTileId(CoreHostActions.Timeout.key);
const switchPageTileId = mkActuatorTileId(CoreHostActions.SwitchPage.key);

/** The provenance the ranker assertions resolve bands against. */
const provenanceContext: CandidateProvenanceContext = { projectNamespace: kProjectNamespace };

/** The signatures of the shapers the grouping assertions file. */
const kBitToBitShaper: ShaperSignature = { reads: "bit", produces: "bit" };
const kValueToValueShaper: ShaperSignature = {
  reads: "value",
  inputType: CoreTypeIds.Number,
  produces: "value",
  outputType: CoreTypeIds.Number,
};

/** A bit to bit shaper compiled from TypeScript in `namespace`: it carries that namespace as its identity. */
function compiledShaper(shaperId: string, namespace: string): BrainTileShaperDef {
  const plain = __test__mkShaperTileDef(shaperId, kBitToBitShaper);
  return new BrainTileShaperDef(shaperId, plain.action, { userIdentity: { namespace, actionId: shaperId } });
}

const notTileId = mkOperatorTileId(CoreOpId.Not);
const negTileId = mkOperatorTileId(CoreOpId.Negate);
const numberVarFactoryId = mkVariableFactoryTileId(CoreVariableFactoryId.Number);
const numberLiteralFactoryId = mkLiteralFactoryTileId(CoreLiteralFactoryId.Number);
const openParenTileId = mkControlFlowTileId(CoreControlFlowId.OpenParen);
const booleanVarFactoryId = mkVariableFactoryTileId(CoreVariableFactoryId.Boolean);
const stringVarFactoryId = mkVariableFactoryTileId(CoreVariableFactoryId.String);

/** The bare structural tokens and create-variable factories that rank behind concrete content tiles. */
const demotedTileIds = [
  notTileId,
  negTileId,
  openParenTileId,
  booleanVarFactoryId,
  numberVarFactoryId,
  stringVarFactoryId,
];

describe("buildStripCandidates", () => {
  test("offers exact matches in oracle order, then conversion matches by cost", () => {
    const candidates = buildStripCandidates(
      result([suggestion(notTileId, 0)], [suggestion(numberVarFactoryId, 3), suggestion(negTileId, 1)]),
      (tileDef) => tileDef.tileId
    );

    assert.deepEqual(
      candidates.map((c) => c.tileDef.tileId),
      [notTileId, negTileId, numberVarFactoryId]
    );
    assert.deepEqual(
      candidates.map((c) => c.viaConversion),
      [false, true, true]
    );
  });

  test("assigns every candidate a unique key", () => {
    const { candidates } = offeringForEmptyWhenSide();
    assert.ok(candidates.length > 0);
    assert.equal(new Set(candidates.map((c) => c.key)).size, candidates.length);
  });
});

describe("filterStripCandidates", () => {
  test("an empty filter offers every candidate", () => {
    const candidates = [candidate(notTileId, "not"), candidate(negTileId, "negate")];
    assert.deepEqual(
      filterStripCandidates(candidates, "", foldText).map((c) => c.label),
      ["not", "negate"]
    );
  });

  test("narrows to the candidates whose labels match", () => {
    const candidates = [
      candidate(notTileId, "not"),
      candidate(negTileId, "negate"),
      candidate(numberVarFactoryId, "number"),
    ];
    assert.deepEqual(
      filterStripCandidates(candidates, "ne", foldText).map((c) => c.label),
      ["negate", "number"]
    );
  });
});

describe("filterStripCandidates ranking", () => {
  test("the offering leads with the bag match the exact-label tile has to outrank", () => {
    const { candidates } = offeringForEmptyWhenSide();

    assert.deepEqual(seeCollisionOrder(candidates), [
      seeTileIds.fuzzy,
      seeTileIds.substring,
      seeTileIds.prefixFirst,
      seeTileIds.prefixSecond,
      seeTileIds.exact,
    ]);
  });

  test("the exact-label candidate is the top match, ahead of a bag match offered before it", () => {
    const { candidates } = offeringForEmptyWhenSide();

    const visible = filterStripCandidates(candidates, "see", foldText);

    assert.equal(visible[0]?.tileDef.tileId, seeTileIds.exact);
    assert.equal(leadStripCandidate(visible)?.tileDef.tileId, seeTileIds.exact);
  });

  test("orders matches exact, prefix, substring, then bag, breaking ties by oracle order", () => {
    const { candidates } = offeringForEmptyWhenSide();

    const visible = filterStripCandidates(candidates, "see", foldText);

    assert.deepEqual(seeCollisionOrder(visible), [
      seeTileIds.exact,
      seeTileIds.prefixFirst,
      seeTileIds.prefixSecond,
      seeTileIds.substring,
      seeTileIds.fuzzy,
    ]);
  });

  test("an empty filter keeps the oracle's order", () => {
    const { candidates } = offeringForEmptyWhenSide();

    assert.deepEqual(
      filterStripCandidates(candidates, "", foldText).map((c) => c.key),
      candidates.map((c) => c.key)
    );
  });
});

describe("leadStripCandidate", () => {
  const visible = [
    candidate(notTileId, "not"),
    candidate(negTileId, "negate"),
    candidate(numberVarFactoryId, "number"),
  ];

  test("an offering nothing narrows leads with its first candidate", () => {
    assert.equal(leadStripCandidate(visible)?.label, "not");
  });

  test("the lead is the best match once text narrows the offering", () => {
    const narrowed = filterStripCandidates(visible, "neg", foldText);
    assert.equal(leadStripCandidate(narrowed)?.label, "negate");
  });

  test("an empty offering leads with nothing", () => {
    assert.equal(leadStripCandidate([]), undefined);
  });
});

describe("highlightedStripOption", () => {
  const entries = toCandidateEntries([candidate(notTileId, "not"), candidate(negTileId, "negate")]);
  const options = visibleStripOptions("strip", [{ key: kBestNextBandKey, entries }]);

  test("a cursor standing nowhere highlights the chip carrying the lead candidate", () => {
    assert.equal(
      highlightedStripOption(options, undefined, entries[1].candidate.key)?.optionId,
      stripOptionId("strip", kBestNextBandKey, entries[1].candidate.key)
    );
  });

  test("a cursor standing on a chip highlights that chip, whatever the lead candidate is", () => {
    const second = stripOptionId("strip", kBestNextBandKey, entries[1].candidate.key);
    assert.equal(
      highlightedStripOption(options, { kind: "chip", optionId: second }, entries[0].candidate.key)?.optionId,
      second
    );
  });

  test("a cursor standing on a heading highlights no chip", () => {
    assert.equal(
      highlightedStripOption(options, { kind: "heading", sectionKey: "sensor" }, entries[0].candidate.key),
      undefined
    );
  });

  test("a lead candidate no rendered chip carries highlights nothing", () => {
    assert.equal(highlightedStripOption(options, undefined, "absent"), undefined);
    assert.equal(highlightedStripOption(options, undefined, undefined), undefined);
    assert.equal(highlightedStripOption([], undefined, entries[0].candidate.key), undefined);
  });
});

describe("leadStripCursor", () => {
  const entries = toCandidateEntries([candidate(notTileId, "not"), candidate(negTileId, "negate")]);
  const options = visibleStripOptions("strip", [{ key: kBestNextBandKey, entries }]);

  test("the lead candidate's chip is the cell the highlight rests on", () => {
    assert.deepEqual(leadStripCursor(options, entries[1].candidate.key), {
      kind: "chip",
      optionId: stripOptionId("strip", kBestNextBandKey, entries[1].candidate.key),
    });
  });

  test("a lead candidate no rendered chip carries rests on no cell", () => {
    assert.equal(leadStripCursor(options, "absent"), undefined);
    assert.equal(leadStripCursor(options, undefined), undefined);
    assert.equal(leadStripCursor([], entries[0].candidate.key), undefined);
  });

  test("the cell it names is the one the cursor stands on once it is stepped to", () => {
    const lead = leadStripCursor(options, entries[0].candidate.key);
    assert.ok(lead);
    assert.deepEqual(highlightedStripOption(options, lead, undefined)?.candidateKey, entries[0].candidate.key);
  });
});

describe("isUnknownFilterText", () => {
  test("text matching no candidate is unknown", () => {
    assert.equal(isUnknownFilterText([], "zzz"), true);
  });

  test("empty text and matched text are not unknown", () => {
    assert.equal(isUnknownFilterText([], ""), false);
    assert.equal(isUnknownFilterText([candidate(notTileId, "not")], "not"), false);
  });
});

/** The empty WHEN side's offering, in a brain holding a number variable of each of `names`. */
function offeringWithNumberVariables(...names: string[]) {
  return offeringForEmptySide(RuleSide.When, {
    prepare: (brain) => {
      for (const name of names) {
        manufactureVariableTile(coreTile(numberVarFactoryId) as BrainTileFactoryDef, brain.catalog(), name);
      }
    },
  });
}

describe("resolveStripOffering", () => {
  test("an empty filter offers every candidate, in order", () => {
    const { candidates } = offeringForEmptyWhenSide();
    const offering = resolveStripOffering(candidates, "", foldText);
    assert.deepEqual(offering.visible, candidates);
    assert.deepEqual(offering.offered, candidates);
    assert.equal(offering.isUnknown, false);
  });

  test("typed digits, a $name and an unknown word offer no chip, whatever the position takes", () => {
    const { candidates } = offeringWithNumberVariables("speedy");
    const ids = candidates.map((c) => c.tileDef.tileId);
    assert.ok(ids.includes(numberLiteralFactoryId), "the position takes a number literal");
    assert.ok(ids.includes(numberVarFactoryId), "and a number variable");

    for (const filter of ["42", "-7", "1.5", "$speedy", "$fresh", "zzqx"]) {
      const offering = resolveStripOffering(candidates, filter, foldText);
      assert.deepEqual(offering.visible, [], `${filter} offers no chip`);
      assert.equal(offering.isUnknown, true, `${filter} reads as matching no tile`);
      assert.equal(leadStripCandidate(offering.visible), undefined, `${filter} leaves nothing for Enter`);
      assert.deepEqual(offering.offered, candidates, `${filter} adds nothing to the offering`);
    }
  });

  test("a leading $ is a character of the text, reaching a variable named with it", () => {
    const { candidates } = offeringWithNumberVariables("$value");

    const lead = leadStripCandidate(resolveStripOffering(candidates, "$value", foldText).visible);

    assert.equal(lead?.tileDef.kind, "variable");
    assert.equal((lead?.tileDef as BrainTileVariableDef).varName, "$value");
  });
});

describe("identityCandidateRanker", () => {
  test("preserves the oracle's candidate order", () => {
    const { candidates } = offeringForEmptyWhenSide();

    const ranked = identityCandidateRanker(candidates, null);

    assert.deepEqual(
      ranked.map((c) => c.key),
      candidates.map((c) => c.key)
    );
  });
});

describe("categoryPriorityCandidateRanker", () => {
  /** The leading run of the ranked offering that the strip shows as the best-next row. */
  function bestNextOf(candidates: readonly StripCandidate[], target: ArmedTileTarget): StripCandidate[] {
    return [...categoryPriorityCandidateRanker(candidates, target)].slice(0, kBestNextCandidateCount);
  }

  test("sensors fill the best-next row on an empty WHEN side", () => {
    const { candidates, target } = offeringForEmptySide(RuleSide.When);

    const bestNext = bestNextOf(candidates, target);

    assert.equal(bestNext.length, kBestNextCandidateCount);
    assert.deepEqual(
      bestNext.filter((c) => c.group !== "sensor").map((c) => c.tileDef.tileId),
      []
    );
  });

  test("the bare structural and create-variable tiles leave the best-next row but stay in the offering", () => {
    const { candidates, target } = offeringForEmptySide(RuleSide.When);

    const ranked = categoryPriorityCandidateRanker(candidates, target);

    const bestNextIds = new Set(ranked.slice(0, kBestNextCandidateCount).map((c) => c.tileDef.tileId));
    const offeredIds = new Set(ranked.map((c) => c.tileDef.tileId));
    for (const tileId of demotedTileIds) {
      assert.equal(bestNextIds.has(tileId), false, tileId);
      assert.equal(offeredIds.has(tileId), true, tileId);
    }
    assert.equal(ranked.length, candidates.length);
  });

  test("actuators lead the offering on an empty DO side", () => {
    const { candidates, target } = offeringForEmptySide(RuleSide.Do);

    const ranked = categoryPriorityCandidateRanker(candidates, target);

    const actuatorCount = candidates.filter((c) => c.group === "actuator").length;
    assert.ok(actuatorCount >= rankingActuatorTileIds.length);
    assert.deepEqual(
      ranked.slice(0, actuatorCount).map((c) => c.group),
      candidates.filter((c) => c.group === "actuator").map((c) => c.group)
    );
    for (const tileId of rankingActuatorTileIds) {
      assert.ok(
        ranked.slice(0, actuatorCount).some((c) => c.tileDef.tileId === tileId),
        tileId
      );
    }
  });

  test("every concrete content tile ranks ahead of every structural and create-variable tile", () => {
    for (const side of [RuleSide.When, RuleSide.Do]) {
      const { candidates, target } = offeringForEmptySide(side);

      const ranked = categoryPriorityCandidateRanker(candidates, target);

      const demoted = new Set(demotedTileIds);
      const lastContentIndex = ranked.reduce((last, c, index) => (demoted.has(c.tileDef.tileId) ? last : index), -1);
      const firstDemotedIndex = ranked.findIndex((c) => demoted.has(c.tileDef.tileId));
      assert.ok(firstDemotedIndex >= 0, "the offering includes structural or create-variable tiles");
      assert.ok(firstDemotedIndex > lastContentIndex, `side ${side}`);
    }
  });

  test("keeps the oracle's relative order inside a band", () => {
    const { candidates, target } = offeringForEmptySide(RuleSide.When);

    const ranked = categoryPriorityCandidateRanker(candidates, target, provenanceContext);

    assert.deepEqual(seeCollisionOrder(ranked), seeCollisionOrder(candidates));
    for (const band of ["application", "library", "core"] as const) {
      const inBand = (list: readonly StripCandidate[]) =>
        list
          .filter((c) => c.group === "sensor" && candidateProvenanceBand(c.tileDef, provenanceContext) === band)
          .map((c) => c.key);
      assert.ok(inBand(candidates).length > 0, band);
      assert.deepEqual(inBand(ranked), inBand(candidates), band);
    }
  });

  test("ranks the same offering identically on every call", () => {
    const { candidates, target } = offeringForEmptySide(RuleSide.When);

    const first = categoryPriorityCandidateRanker(candidates, target, provenanceContext);
    const second = categoryPriorityCandidateRanker(candidates, target, provenanceContext);

    assert.deepEqual(
      first.map((c) => c.key),
      second.map((c) => c.key)
    );
  });

  test("demotes structural and create-variable tiles with no armed target", () => {
    const { candidates } = offeringForEmptyWhenSide();

    const ranked = categoryPriorityCandidateRanker(candidates, null);

    const demoted = new Set(demotedTileIds);
    const firstDemotedIndex = ranked.findIndex((c) => demoted.has(c.tileDef.tileId));
    const lastContentIndex = ranked.reduce((last, c, index) => (demoted.has(c.tileDef.tileId) ? last : index), -1);
    assert.ok(firstDemotedIndex > lastContentIndex);
  });
});

describe("categoryPriorityCandidateRanker provenance", () => {
  /**
   * Position of each tile id in the ranked offering for the empty WHEN side,
   * resolved against `context`.
   */
  function rankAt(context: CandidateProvenanceContext): (tileId: string) => number {
    const { candidates, target } = offeringForEmptySide(RuleSide.When);
    const order = categoryPriorityCandidateRanker(candidates, target, context).map((c) => c.tileDef.tileId);
    return (tileId: string) => {
      const index = order.indexOf(tileId);
      assert.ok(index >= 0, `absent from the offering: ${tileId}`);
      return index;
    };
  }

  test("application-level sensors lead the core built-in sensors", () => {
    const rank = rankAt(provenanceContext);

    assert.ok(rank(seeTileIds.exact) < rank(onPageEnteredTileId));
    assert.ok(rank(seeTileIds.exact) < rank(timeoutTileId));
    assert.ok(rank(provenanceSensorTileIds.platform) < rank(onPageEnteredTileId));
  });

  test("the project's own compiled tiles band with the platform's own tiles", () => {
    const rank = rankAt(provenanceContext);

    assert.ok(rank(provenanceSensorTileIds.project) < rank(provenanceSensorTileIds.library));
    assert.ok(rank(provenanceSensorTileIds.platform) < rank(provenanceSensorTileIds.library));
  });

  test("library tiles rank behind application tiles and ahead of core built-ins", () => {
    const rank = rankAt(provenanceContext);

    assert.ok(rank(seeTileIds.exact) < rank(provenanceSensorTileIds.library));
    assert.ok(rank(provenanceSensorTileIds.library) < rank(onPageEnteredTileId));
    assert.ok(rank(provenanceSensorTileIds.library) < rank(timeoutTileId));
  });

  test("a core built-in sensor still leads an application tile of a lower tier", () => {
    const rank = rankAt(provenanceContext);

    assert.equal(candidateProvenanceBand(coreTile(platformPageSensorTileId), provenanceContext), "application");
    assert.ok(rank(onPageEnteredTileId) < rank(platformPageSensorTileId));
    assert.ok(rank(timeoutTileId) < rank(platformPageSensorTileId));
  });

  test("without a project namespace, compiled and platform tiles still lead core built-ins", () => {
    const rank = rankAt({});

    assert.ok(rank(provenanceSensorTileIds.platform) < rank(onPageEnteredTileId));
    assert.ok(rank(provenanceSensorTileIds.project) < rank(onPageEnteredTileId));
    assert.ok(rank(provenanceSensorTileIds.library) < rank(onPageEnteredTileId));
  });

  test("bands each tile by its defining layer", () => {
    assert.equal(candidateProvenanceBand(coreTile(onPageEnteredTileId), provenanceContext), "core");
    assert.equal(candidateProvenanceBand(coreTile(switchPageTileId), provenanceContext), "core");
    assert.equal(candidateProvenanceBand(coreTile(notTileId), provenanceContext), "core");
    assert.equal(candidateProvenanceBand(coreTile(numberVarFactoryId), provenanceContext), "core");
    assert.equal(candidateProvenanceBand(coreTile(seeTileIds.exact), provenanceContext), "application");
    assert.equal(candidateProvenanceBand(coreTile(provenanceSensorTileIds.project), provenanceContext), "application");
    assert.equal(candidateProvenanceBand(coreTile(provenanceSensorTileIds.library), provenanceContext), "library");
  });
});

describe("orderBestNext", () => {
  /** The operators and values the order assertions compare, by tile id. */
  const operatorIds = {
    and: mkOperatorTileId(CoreOpId.And),
    equal: mkOperatorTileId(CoreOpId.EqualTo),
    less: mkOperatorTileId(CoreOpId.LessThan),
    greater: mkOperatorTileId(CoreOpId.GreaterThan),
    add: mkOperatorTileId(CoreOpId.Add),
  };
  let one: BrainTileLiteralDef;
  let yes: BrainTileLiteralDef;
  /** A literal and a variable of a struct type an accessor tile reads a number field of. */
  let animalLiteral: BrainTileLiteralDef;
  let animalVariable: BrainTileVariableDef;
  /** A variable of a struct type no accessor tile reads. */
  let opaqueVariable: BrainTileVariableDef;
  let accessorCatalog: ITileCatalog;

  before(() => {
    const animalType = services.runtime.types.addStructType("StripAnimal", {
      atomId: 4920,
      fields: List.from([{ name: "energy", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    });
    const opaqueType = services.runtime.types.addStructType("StripOpaque", { atomId: 4921, fields: List.empty() });
    one = new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services);
    yes = new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, services);
    animalLiteral = new BrainTileLiteralDef(animalType, null, { valueLabel: "strip-animal" }, services);
    animalVariable = new BrainTileVariableDef("strip.pet", "pet", animalType, "strip-pet");
    opaqueVariable = new BrainTileVariableDef("strip.box", "box", opaqueType, "strip-box");
    accessorCatalog = new TileCatalog();
    accessorCatalog.registerTileDef(createAccessorTileDef(animalType, "energy", CoreTypeIds.Number));
  });

  /** The ranked offering after `tiles` on `side`, in a brain holding the values above, and the row's order of it. */
  function orderedAfter(side: RuleSide, tiles: readonly IBrainTileDef[], filter = "") {
    const brain = BrainDef.emptyBrainDef(services);
    for (const tileDef of [one, yes, animalLiteral, animalVariable, opaqueVariable]) {
      brain.catalog().registerTileDef(tileDef);
    }
    const ruleDef = brain.pages().get(0).children().get(0) as BrainRuleDef;
    for (const tileDef of tiles) __test__appendTile(ruleDef.side(side), tileDef);
    const catalogs = List.from<ITileCatalog>([services.edit.tiles, accessorCatalog, brain.catalog()]).asReadonly();
    const context = buildInsertionContext({ side, existingTiles: ruleDef.side(side).tiles(), ruleDef });
    const target: ArmedTileTarget = { ruleDef, side, mode: "append", onTileSelected: () => true };
    const ranked = categoryPriorityCandidateRanker(
      buildStripCandidates(suggestTiles(context, catalogs, services), stripLabel),
      target
    );
    const { visible } = resolveStripOffering(ranked, filter, foldText);
    return { ranked, visible, ordered: orderBestNext(visible, filter, target, typesReadThroughFields(catalogs)) };
  }

  const idsOf = (candidates: readonly StripCandidate[]) => candidates.map((c) => c.tileDef.tileId);

  /** Asserts that every one of `tileIds` is offered, in that relative order. */
  function assertOrder(candidates: readonly StripCandidate[], ...tileIds: string[]): void {
    assert.deepEqual(
      idsOf(candidates).filter((tileId) => tileIds.includes(tileId)),
      tileIds
    );
  }

  test("after a number inside a condition, comparisons come before AND, and AND before arithmetic", () => {
    const { ordered } = orderedAfter(RuleSide.When, [coreTile(seeTileIds.exact), coreTile(operatorIds.and), one]);

    assertOrder(ordered, operatorIds.less, operatorIds.and, operatorIds.add);
    assertOrder(ordered, operatorIds.greater, operatorIds.and, operatorIds.add);
    assertOrder(ordered, operatorIds.equal, operatorIds.and, operatorIds.add);
  });

  test("after a finished condition, AND comes before comparisons", () => {
    const { ordered } = orderedAfter(RuleSide.When, [coreTile(seeTileIds.exact)]);

    assertOrder(ordered, operatorIds.and, operatorIds.equal);
  });

  test("where a boolean fits, values with fields come before every other value and every conversion", () => {
    const { ordered } = orderedAfter(RuleSide.When, [coreTile(seeTileIds.exact), coreTile(operatorIds.and)]);

    assertOrder(ordered, animalLiteral.tileId, yes.tileId, one.tileId);
    assertOrder(ordered, animalVariable.tileId, yes.tileId, one.tileId);
    const values = new Set([animalLiteral.tileId, animalVariable.tileId]);
    const firstOtherConversion = ordered.findIndex((c) => c.viaConversion && !values.has(c.tileDef.tileId));
    assert.ok(firstOtherConversion > idsOf(ordered).indexOf(animalVariable.tileId));
  });

  test("a struct value no accessor reads is not moved up", () => {
    const { ordered } = orderedAfter(RuleSide.When, []);

    assertOrder(ordered, yes.tileId, opaqueVariable.tileId);
  });

  test("sensors still lead an empty WHEN side, ahead of values with fields", () => {
    const { ordered } = orderedAfter(RuleSide.When, []);

    const lastSensor = ordered.reduce((last, c, index) => (c.group === "sensor" ? index : last), -1);
    assert.ok(lastSensor >= 0);
    assert.ok(lastSensor < idsOf(ordered).indexOf(animalLiteral.tileId));
    assertOrder(ordered, animalLiteral.tileId, yes.tileId);
  });

  test("where no boolean fits directly, a value with fields stays behind the values that fit directly", () => {
    const { ordered } = orderedAfter(RuleSide.When, [one, coreTile(operatorIds.less)]);

    assertOrder(ordered, one.tileId, animalLiteral.tileId);
    assertOrder(ordered, one.tileId, animalVariable.tileId);
  });

  test("the DO side keeps the ranked order", () => {
    for (const tiles of [[], [one]]) {
      const { ranked, ordered } = orderedAfter(RuleSide.Do, tiles);

      assert.deepEqual(idsOf(ordered), idsOf(ranked));
    }
  });

  test("typed text keeps the best match first", () => {
    const { visible, ordered } = orderedAfter(RuleSide.When, [one], "t");

    assert.ok(visible.length > 1);
    assert.deepEqual(idsOf(ordered), idsOf(visible));
  });

  test("the row's order offers the same tiles and leaves the ranked offering the groups read as it was", () => {
    const { ranked, visible, ordered } = orderedAfter(RuleSide.When, [one]);

    assert.notDeepEqual(idsOf(ordered), idsOf(visible));
    assert.deepEqual(idsOf(visible), idsOf(ranked));
    assert.deepEqual(new Set(ordered), new Set(ranked));
  });
});

describe("tileCandidateGroup", () => {
  /** A sensor tile with no argument, of `headOnly`'s class, carrying the `PageSensor` capability when `page`. */
  const sensorTile = (key: string, headOnly: boolean, page: boolean) =>
    new BrainTileSensorDef(
      key,
      { key, kind: "sensor", callDef: mkCallDef(bag()), isAsync: false, outputType: CoreTypeIds.Number },
      { headOnly, capabilities: page ? new BitSet().set(CoreCapabilityBits.PageSensor) : undefined }
    );

  test("files a sensor under sensors whatever its class", () => {
    assert.equal(tileCandidateGroup(sensorTile("group.inline", false, false)), "sensor");
    assert.equal(tileCandidateGroup(sensorTile("group.head", true, false)), "sensor");
  });

  test("files a page sensor under pages whatever its class", () => {
    assert.equal(tileCandidateGroup(sensorTile("group.page-inline", false, true)), "page");
    assert.equal(tileCandidateGroup(sensorTile("group.page-head", true, true)), "page");
  });

  test("files a shaper under shapers whatever its domains", () => {
    assert.equal(tileCandidateGroup(__test__mkShaperTileDef("group.bit-bit", kBitToBitShaper)), "shaper");
    assert.equal(tileCandidateGroup(__test__mkShaperTileDef("group.value-value", kValueToValueShaper)), "shaper");
  });
});

describe("the strip's shaper section", () => {
  /** A candidate over `tileDef`, which no catalog needs to hold. */
  const candidateOf = (tileDef: IBrainTileDef): StripCandidate => ({
    key: tileDef.tileId,
    tileDef,
    label: tileDef.tileId,
    group: tileCandidateGroup(tileDef),
    viaConversion: false,
  });

  test("follows the sensors in both group orders", () => {
    const candidates = [
      candidate(notTileId, "not"),
      candidateOf(__test__mkShaperTileDef("section.once", kBitToBitShaper)),
      candidate(timeoutTileId, "timeout"),
      candidate(switchPageTileId, "switch page"),
    ];
    for (const pagesFirst of [false, true]) {
      const keys = groupStripCandidates(candidates, pagesFirst).map((section) => section.key);
      assert.deepEqual(keys, ["actuator", "sensor", "shaper", "operator+controlFlow"], `pagesFirst ${pagesFirst}`);
    }
  });

  test("bands a shaper outside core's host actions as an application tile", () => {
    const shaper = __test__mkShaperTileDef("section.host", kBitToBitShaper);
    assert.equal(candidateProvenanceBand(shaper, provenanceContext), "application");
  });

  test("bands a compiled shaper by its identity namespace and a core shaper as core", () => {
    assert.equal(
      candidateProvenanceBand(compiledShaper("section.lib", kLibraryCoordinate), provenanceContext),
      "library"
    );
    assert.equal(
      candidateProvenanceBand(compiledShaper("section.own", kProjectNamespace), provenanceContext),
      "application"
    );
    assert.equal(
      candidateProvenanceBand(coreTile(mkShaperTileId(CoreHostActions.Once.key)), provenanceContext),
      "core"
    );
  });

  test("files a library's shaper under its library's cluster", () => {
    const libraryShaper = candidateOf(compiledShaper("section.lib", kLibraryCoordinate));
    const ownShaper = candidateOf(compiledShaper("section.own", kProjectNamespace));
    const coreShaper = candidateOf(coreTile(mkShaperTileId(CoreHostActions.Once.key)));
    const clusters = arrangeCandidateSubcategories(
      toCandidateEntries([coreShaper, libraryShaper, ownShaper]),
      provenanceContext,
      installedLibraries
    );

    assert.deepEqual(
      clusters.map((cluster) => cluster.key),
      ["application", `library:${kLibraryCoordinate}`, "core"]
    );
    assert.deepEqual(
      clusters.map((cluster) => cluster.entries.map((entry) => entry.candidate.key)),
      [[ownShaper.key], [libraryShaper.key], [coreShaper.key]]
    );
  });
});

describe("groupStripCandidates", () => {
  test("a group's conversion candidates join the group's own section", () => {
    const direct = candidate(notTileId, "not");
    const converted = conversionCandidate(negTileId, "negate");
    assert.equal(tileCandidateGroup(direct.tileDef), tileCandidateGroup(converted.tileDef));

    const sections = groupStripCandidates([direct, converted]);

    assert.equal(sections.length, 1);
    assert.deepEqual(
      sections[0].candidates.map((c) => c.key),
      [direct.key, converted.key]
    );
  });

  test("every section is keyed by the group it holds, conversions included", () => {
    const converted = conversionCandidate(negTileId, "negate");
    const sections = groupStripCandidates([candidate(timeoutTileId, "timeout"), converted]);

    assert.equal(sections.length, 2);
    for (const section of sections) assert.equal(section.key, section.group);
    assert.equal(new Set(sections.map((section) => section.key)).size, sections.length);
  });
});

describe("arrangeCandidateSubcategories", () => {
  /** The provenance probes as candidates, keyed by the layer each stands in for. */
  function probe(layer: ProvenanceProbe, label: string): StripCandidate {
    return candidate(provenanceSensorTileIds[layer], label);
  }

  test("a mixed section leads with the application chips, then each library, then core", () => {
    const clusters = arrangeCandidateSubcategories(
      toCandidateEntries([
        candidate(onPageEnteredTileId, "page entered"),
        probe("library", "scan"),
        probe("libraryAlt", "ping"),
        probe("project", "sniff"),
        probe("platform", "listen"),
        candidate(timeoutTileId, "timeout"),
      ]),
      provenanceContext,
      installedLibraries
    );

    assert.deepEqual(
      clusters.map((cluster) => cluster.band),
      ["application", "library", "library", "core"]
    );
    assert.deepEqual(
      clusters.slice(1, 3).map((cluster) => cluster.heading),
      [kSecondLibraryName, kLibraryName]
    );
    assert.equal(new Set(clusters.map((cluster) => cluster.key)).size, clusters.length);
    assert.deepEqual(
      clusters[0].entries.map((entry) => entry.candidate.tileDef.tileId),
      [provenanceSensorTileIds.project, provenanceSensorTileIds.platform]
    );
    assert.deepEqual(
      clusters[3].entries.map((entry) => entry.candidate.tileDef.tileId),
      [onPageEnteredTileId, timeoutTileId]
    );
  });

  test("a section of one provenance arranges into a single cluster", () => {
    const clusters = arrangeCandidateSubcategories(
      toCandidateEntries([candidate(onPageEnteredTileId, "page entered"), candidate(timeoutTileId, "timeout")]),
      provenanceContext,
      installedLibraries
    );

    assert.equal(clusters.length, 1);
    assert.equal(clusters[0].band, "core");
  });

  test("conversion chips follow the direct chips of their own subcategory", () => {
    const clusters = arrangeCandidateSubcategories(
      toCandidateEntries([
        conversionCandidate(provenanceSensorTileIds.library, "scan"),
        conversionCandidate(onPageEnteredTileId, "page entered"),
        probe("platform", "listen"),
        candidate(timeoutTileId, "timeout"),
        probe("library", "scan"),
      ]),
      provenanceContext,
      installedLibraries
    );

    assert.deepEqual(
      clusters.map((cluster) => cluster.band),
      ["application", "library", "core"]
    );
    for (const cluster of clusters) {
      const converted = cluster.entries.map((entry) => entry.candidate.viaConversion);
      assert.deepEqual(
        converted,
        [...converted].sort((a, b) => Number(a) - Number(b)),
        cluster.key
      );
    }
    assert.deepEqual(
      clusters[1].entries.map((entry) => entry.candidate.viaConversion),
      [false, true]
    );
    assert.deepEqual(
      clusters[2].entries.map((entry) => entry.candidate.viaConversion),
      [false, true]
    );
  });

  test("a subcategory whose chips the filter removed is absent from the arrangement", () => {
    const clusters = arrangeCandidateSubcategories(
      toCandidateEntries([probe("platform", "listen"), candidate(timeoutTileId, "timeout")]),
      provenanceContext,
      installedLibraries
    );

    assert.deepEqual(
      clusters.map((cluster) => cluster.band),
      ["application", "core"]
    );
    assert.deepEqual(arrangeCandidateSubcategories([], provenanceContext, installedLibraries), []);
  });
});

describe("toCandidateEntries", () => {
  test("wraps every candidate as its chip, in order", () => {
    const { candidates } = offeringForEmptyWhenSide();

    const entries = toCandidateEntries(candidates);

    assert.equal(entries.length, candidates.length);
    for (let i = 0; i < entries.length; i++) {
      assert.equal(entries[i].candidate, candidates[i]);
    }
  });
});

describe("an object word", () => {
  /**
   * The oracle's offering at the object position after the object sensor,
   * labelled as the strip labels its chips.
   */
  function offeringAfterObjectSensor(): StripCandidate[] {
    const brain = BrainDef.emptyBrainDef(services);
    const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
    rule.when().appendTile(coreTile(objectSensorTileId));
    const catalogs = List.from<ITileCatalog>([services.edit.tiles, brain.catalog()]).asReadonly();
    const tileSet = rule.when();
    const context = buildInsertionContext({
      side: RuleSide.When,
      existingTiles: tileSet.tiles(),
      ruleDef: rule,
    });
    return buildStripCandidates(suggestTiles(context, catalogs, services), stripLabel);
  }

  /** The noun a user types for the object modifier, which is the tile's own label. */
  function objectNoun(tileId: string): string {
    const noun = coreTile(tileId).metadata?.label;
    assert.ok(noun, "the object modifier carries the noun as its label");
    return noun;
  }

  test("the position offers the object modifiers", () => {
    const offered = offeringAfterObjectSensor().map((c) => c.tileDef.tileId);
    assert.ok(
      offered.includes(objectModifierTileId(objectModifierIds.plant)),
      "the object slot offers the object modifier"
    );
  });

  test("the chip carries the modifier's label", () => {
    const offering = offeringAfterObjectSensor();
    const plantTileId = objectModifierTileId(objectModifierIds.plant);
    const plant = offering.find((c) => c.tileDef.tileId === plantTileId);
    assert.ok(plant);
    assert.equal(plant.label, objectNoun(plantTileId));
  });

  test("the typed noun narrows the offering to that object word", () => {
    const noun = objectNoun(objectModifierTileId(objectModifierIds.plant));
    const visible = filterStripCandidates(offeringAfterObjectSensor(), noun, foldText);
    assert.equal(visible[0]?.tileDef.tileId, objectModifierTileId(objectModifierIds.plant));
  });
});

describe("operator symbol aliases", () => {
  /** Each symbol the filter text reaches an operator by, paired with the tile it finds. */
  const aliasTable: readonly (readonly [string, string])[] = [
    ["+", mkOperatorTileId(CoreOpId.Add)],
    ["-", mkOperatorTileId(CoreOpId.Subtract)],
    ["*", mkOperatorTileId(CoreOpId.Multiply)],
    ["/", mkOperatorTileId(CoreOpId.Divide)],
    [">", mkOperatorTileId(CoreOpId.GreaterThan)],
    [">=", mkOperatorTileId(CoreOpId.GreaterThanOrEqualTo)],
    ["<", mkOperatorTileId(CoreOpId.LessThan)],
    ["<=", mkOperatorTileId(CoreOpId.LessThanOrEqualTo)],
    ["==", mkOperatorTileId(CoreOpId.EqualTo)],
    ["!=", mkOperatorTileId(CoreOpId.NotEqualTo)],
    ["=", mkOperatorTileId(CoreOpId.Assign)],
  ];

  const subTileId = mkOperatorTileId(CoreOpId.Subtract);
  const greaterThanTileId = mkOperatorTileId(CoreOpId.GreaterThan);
  const greaterOrEqualTileId = mkOperatorTileId(CoreOpId.GreaterThanOrEqualTo);

  /**
   * The oracle's offering at the position that follows a number operand on
   * `side`, which is where an infix operator is valid, labelled as the strip
   * labels its chips.
   */
  function offeringAfterOperand(
    side: RuleSide,
    seed: "literal" | "variable"
  ): { candidates: StripCandidate[]; brain: BrainDef } {
    const brain = BrainDef.emptyBrainDef(services);
    const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
    const tileSet = side === RuleSide.When ? rule.when() : rule.do();
    const operand =
      seed === "literal"
        ? manufactureLiteralTile(coreTile(numberLiteralFactoryId) as BrainTileFactoryDef, brain.catalog(), 1)
        : manufactureVariableTile(coreTile(numberVarFactoryId) as BrainTileFactoryDef, brain.catalog(), "speedy");
    assert.ok(operand, "the operand the operator position follows is placed");
    tileSet.appendTile(operand);
    const catalogs = List.from<ITileCatalog>([services.edit.tiles, brain.catalog()]).asReadonly();
    const context = buildInsertionContext({
      side,
      existingTiles: tileSet.tiles(),
      ruleDef: rule,
    });
    const suggested = suggestTiles(context, catalogs, services);
    return { candidates: buildStripCandidates(suggested, stripLabel), brain };
  }

  /** The offering `symbol` is typed against: the assignment is a DO-side operator, every other symbol a WHEN-side one. */
  function operatorOffering(symbol: string): StripCandidate[] {
    return symbol === "="
      ? offeringAfterOperand(RuleSide.Do, "variable").candidates
      : offeringAfterOperand(RuleSide.When, "literal").candidates;
  }

  test("every symbol resolves to its operator, ranks exact, and leads the offering", () => {
    for (const [symbol, tileId] of aliasTable) {
      const candidates = operatorOffering(symbol);
      assert.ok(
        candidates.some((c) => c.tileDef.tileId === tileId),
        `${symbol} is typed at a position offering its operator`
      );

      const offering = resolveStripOffering(candidates, symbol, foldText);

      assert.equal(offering.visible[0]?.tileDef.tileId, tileId, symbol);
      assert.equal(offering.isUnknown, false, symbol);
      assert.equal(leadStripCandidate(offering.visible)?.tileDef.tileId, tileId, symbol);
    }
  });

  test("the alias never becomes the candidate's word", () => {
    for (const [symbol, tileId] of aliasTable) {
      const offering = resolveStripOffering(operatorOffering(symbol), symbol, foldText);
      const placed = offering.visible[0];

      assert.ok(placed, symbol);
      assert.equal(placed.tileDef.tileId, tileId, symbol);
      assert.equal(placed.label, stripLabel(placed.tileDef), `${symbol} keeps the operator's own word`);
      assert.notEqual(placed.label, symbol, symbol);
    }
  });

  test("the chip an alias leads with is the operator tile, carrying its own word", () => {
    const { candidates } = offeringAfterOperand(RuleSide.When, "literal");

    const offering = resolveStripOffering(candidates, ">", foldText);
    const placed = leadStripCandidate(offering.visible);

    assert.ok(placed);
    assert.equal(placed.tileDef.tileId, greaterThanTileId);
    assert.equal(placed.label, stripLabel(coreTile(greaterThanTileId)));
    assert.notEqual(placed.label, ">");
  });

  test("a symbol that opens a longer one surfaces both, the exact hit first", () => {
    const offering = resolveStripOffering(operatorOffering(">"), ">", foldText);

    assert.deepEqual(
      offering.visible.map((c) => c.tileDef.tileId),
      [greaterThanTileId, greaterOrEqualTileId]
    );
  });

  test("the next character narrows to the compound comparison", () => {
    const offering = resolveStripOffering(operatorOffering(">="), ">=", foldText);

    assert.deepEqual(
      offering.visible.map((c) => c.tileDef.tileId),
      [greaterOrEqualTileId]
    );
  });

  test("text no alias opens matches no operator", () => {
    const offering = resolveStripOffering(operatorOffering(">"), ">x", foldText);

    assert.deepEqual(offering.visible, []);
    assert.equal(offering.isUnknown, true);
  });

  test("a word alias climbs the same ladder a label does", () => {
    assert.equal(classifyTileMatch("a", "plus", ["add"], foldText), "prefix");
    assert.equal(classifyTileMatch("ad", "plus", ["add"], foldText), "prefix");
    assert.equal(classifyTileMatch("add", "plus", ["add"], foldText), "exact");
    assert.equal(classifyTileMatch("adds", "plus", ["add"], foldText), undefined);
    assert.equal(classifyTileMatch("plus", "plus", ["add"], foldText), "exact");
    assert.equal(classifyTileMatch("zz", "plus", ["add"], foldText), undefined);
  });

  test("digits after the symbol leave the alias behind", () => {
    const offering = resolveStripOffering(operatorOffering("-"), "-5", foldText);

    assert.deepEqual(offering.visible, [], "a longer filter opens no alias");
  });

  test("a lone minus finds the subtraction and neither number tile", () => {
    const both = [
      candidate(subTileId, "minus"),
      candidate(numberLiteralFactoryId, "number"),
      candidate(numberVarFactoryId, "number variable"),
    ];

    const offering = resolveStripOffering(both, "-", foldText);

    assert.deepEqual(
      offering.visible.map((c) => c.tileDef.tileId),
      [subTileId],
      "the operator the symbol names is offered"
    );
    assert.equal(offering.isUnknown, false);
  });
});

describe("a tile whose label holds several words", () => {
  /** The oracle's offering at the empty DO side of a fresh brain's first rule. */
  function doSideOffering(): StripCandidate[] {
    return offeringForEmptySide(RuleSide.Do).candidates;
  }

  /** The label `tileId` carries, asserted to hold more than one word, so every assertion below is about such a tile. */
  function severalWordLabel(tileId: string): string {
    const label = coreTile(tileId).metadata?.label;
    assert.ok(label, "the tile carries a label");
    assert.ok(label.includes(" "), "the label holds more than one word");
    return label;
  }

  test("the tile leads the offering its own whole label narrows", () => {
    const label = severalWordLabel(switchPageTileId);

    const visible = filterStripCandidates(doSideOffering(), label, foldText);

    assert.equal(visible[0]?.tileDef.tileId, switchPageTileId);
  });

  test("a later word of the label reaches the tile", () => {
    const label = severalWordLabel(switchPageTileId);
    const words = label.split(" ");
    assert.ok(words.length > 1, "the label carries a later word to type");

    const visible = filterStripCandidates(doSideOffering(), words[words.length - 1], foldText);

    assert.ok(visible.some((c) => c.tileDef.tileId === switchPageTileId));
  });

  test("the chip carries the label", () => {
    const label = severalWordLabel(switchPageTileId);

    const placed = filterStripCandidates(doSideOffering(), label, foldText)[0];

    assert.ok(placed);
    assert.equal(placed.label, label);
  });

  test("a label with a space in it is found by typing it with its space", () => {
    const label = severalWordLabel(switchPageTileId);
    assert.ok(label.includes(" "), "the label under test holds a space");

    const lead = leadStripCandidate(filterStripCandidates(doSideOffering(), label, foldText));

    assert.equal(lead?.tileDef.tileId, switchPageTileId);
    assert.equal(lead?.label, stripLabel(coreTile(switchPageTileId)));
    assert.equal(classifyTileMatch(label, lead?.label ?? "", [], foldText), "exact", "the whole label, space and all");
  });

  test("a later word of a label climbs the ladder without jumping it", () => {
    const noun = stripLabel(coreTile(labelAliasRankTileIds.wholeLabel));
    const { candidates } = offeringForEmptyWhenSide();
    const offered = candidates.map((c) => c.tileDef.tileId);
    assert.ok(
      offered.indexOf(labelAliasRankTileIds.aliasOnly) < offered.indexOf(labelAliasRankTileIds.wholeLabel),
      "the oracle offers the alias-only tile first, so the ranking has to move it"
    );

    const visible = filterStripCandidates(candidates, noun, foldText).map((c) => c.tileDef.tileId);

    assert.ok(visible.includes(labelAliasRankTileIds.aliasOnly), "the later word reaches its tile");
    assert.ok(
      visible.indexOf(labelAliasRankTileIds.wholeLabel) < visible.indexOf(labelAliasRankTileIds.aliasOnly),
      "the tile whose whole label is the typed noun leads the one reached through a later word"
    );
  });
});

describe("search folding", () => {
  /** The tile ids the filter text leaves of the empty WHEN side's offering, best match first. */
  function visibleIds(filter: string): string[] {
    const { candidates } = offeringForEmptyWhenSide();
    return filterStripCandidates(candidates, filter, foldText).map((c) => c.tileDef.tileId);
  }

  test("a query typed without the accent reaches the accented label at exact quality", () => {
    assert.equal(classifyTileMatch("cafe", "café", [], foldText), "exact");
    assert.equal(classifyTileMatch("caf", "café", [], foldText), "prefix");
    assert.equal(classifyTileMatch("fe", "café", [], foldText), "substring");
    assert.equal(classifyTileMatch("zz", "café", [], foldText), undefined);
  });

  test("a dotless i reaches the label a naive lower-casing leaves unreachable", () => {
    assert.equal(classifyTileMatch("isik", "ışık", [], foldText), "exact");
    assert.equal(classifyTileMatch("iz", "İZ", [], foldText), "exact");
  });

  test("the unaccented query leads the offering with the accented candidate", () => {
    assert.equal(visibleIds("cafe")[0], accentedSensorTileId);
    assert.equal(visibleIds("café")[0], accentedSensorTileId);
  });

  test("an ASCII query keeps the quality ladder it already ranked by", () => {
    const { candidates } = offeringForEmptyWhenSide();

    assert.deepEqual(seeCollisionOrder(filterStripCandidates(candidates, "see", foldText)), [
      seeTileIds.exact,
      seeTileIds.prefixFirst,
      seeTileIds.prefixSecond,
      seeTileIds.substring,
      seeTileIds.fuzzy,
    ]);
  });

  test("the unaccented query leads the offering, and the lead is what Enter places", () => {
    const { candidates } = offeringForEmptyWhenSide();
    const offering = resolveStripOffering(candidates, "cafe", foldText);

    assert.equal(offering.isUnknown, false);
    assert.equal(leadStripCandidate(offering.visible)?.tileDef.tileId, accentedSensorTileId);
  });
});

describe("a variable name whose accent the search fold removes", () => {
  /** The number variables `candidates` offers as existing tiles, by name and in offering order. */
  function existingVariableNames(candidates: readonly StripCandidate[]): string[] {
    return candidates
      .filter((c) => c.tileDef.kind === "variable")
      .map((c) => (c.tileDef as BrainTileVariableDef).varName);
  }

  test("the unaccented word reaches the existing variable", () => {
    const { candidates } = offeringWithNumberVariables("café");

    const offering = resolveStripOffering(candidates, "cafe", foldText);

    assert.ok(existingVariableNames(offering.visible).includes("café"));
    assert.equal(offering.isUnknown, false);
  });
});

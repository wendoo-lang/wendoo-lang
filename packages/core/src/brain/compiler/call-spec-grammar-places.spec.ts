/**
 * Call-spec grammar conformance by place -- checks that one call spec matches
 * its tiles the same way wherever its call stands (the section "Where a Call
 * Stands" of `docs/devs/call-spec-matching.md`). The place every other is
 * compared with is an actuator at the head of a DO side, the place the other
 * grammar suites compare with the reference matcher of
 * `@wendoo/core/brain/compiler/__test__`; here the same spec stands as a
 * sensor at the head of a WHEN side, inline and head-only, as an inline
 * sensor that is the left operand of an infix operator (arithmetic,
 * comparison, logical), the right operand of one, the operand of a prefix
 * operator, inside a parenthesized group, and as an argument value of an
 * actuator: a bare value, a parameter's value, and a parameter's value before
 * a comparison; and, at the head of a WHEN side, as a head-only sensor that
 * is the left operand of an infix operator, the operand of a prefix operator,
 * or inside a group.
 *
 * For each spec and each sequence, the call's fills, its extent, and its
 * diagnostics up to the first tile it leaves equal those at the head of a DO
 * side, but for the differences the docs page states by place: an arithmetic
 * operator after the call's last argument value extends that value, so the
 * call takes the operator and its operand; and inside a group that closes,
 * the tiles the call leaves are the group's surplus, reported once with the
 * code the first of them has at the head. Nothing else differs, and no
 * allowed place has a placement or position diagnostic.
 *
 * The places the language does not allow are asserted with their
 * diagnostics: an actuator anywhere but at the head of a DO side, and a
 * head-only sensor on the DO side and anywhere on a WHEN side but its head:
 * a right operand, the operand of a prefix operator or a group that is not
 * at the head, a bare value and a parameter's value, the position directly
 * after a parameter word included.
 *
 * The specs are the generated trees of one node and a seeded draw of the trees
 * of up to three nodes; each is compared on every sequence over its own words
 * and values within a budget.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { CoreControlFlowId, type IBrainActionTileDef, type IBrainTileDef, RuleSide } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { ParseDiagCode } from "@wendoo/core/brain/compiler";
import {
  type __test__GrammarHarness,
  type __test__GrammarSymbol,
  type __test__ParserOutcome,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";
import { BrainTileControlFlowDef, BrainTileOperatorDef } from "@wendoo/core/brain/tiles";
import { type BrainActionCallSpec, param } from "@wendoo/core/runtime";

type GrammarSymbol = __test__GrammarSymbol;
type ParserOutcome = __test__ParserOutcome;

/** The specs: seed, the largest tree drawn from, the count drawn, and each spec's sequence budget. */
const kSeed = 20261209;
const kDrawnMaxSize = 3;
const kDrawnSpecs = 60;
const kSequenceBudget = 1000;
const kMaxLength = 6;

/** The tiles a place puts around the call under test. */
type PlaceTiles = {
  sensor: IBrainActionTileDef;
  headOnlySensor: IBrainActionTileDef;
  actuator: IBrainActionTileDef;
  one: IBrainTileDef;
  op: (id: string) => IBrainTileDef;
  open: IBrainTileDef;
  close: IBrainTileDef;
  bareValueHost: IBrainActionTileDef;
  parameterHost: IBrainActionTileDef;
  /** Inline sensor taking a bare value, for a WHEN side. */
  bareValueSensorHost: IBrainActionTileDef;
  /** Inline sensor taking the parameter of `parameterWord`, for a WHEN side. */
  parameterSensorHost: IBrainActionTileDef;
  parameterWord: IBrainTileDef;
};

/**
 * One place a call stands: the side it is on, the tiles before the call's
 * tile and after its sequence, the call's tile, and the arithmetic operator
 * right after the sequence, if any, that extends a last argument value.
 */
type Place = {
  name: string;
  side: RuleSide;
  call: (t: PlaceTiles) => IBrainActionTileDef;
  before: (t: PlaceTiles) => IBrainTileDef[];
  after: (t: PlaceTiles) => IBrainTileDef[];
  extendsLastValue: boolean;
};

const place = (
  name: string,
  side: RuleSide,
  call: Place["call"],
  before: Place["before"],
  after: Place["after"],
  options: { extendsLastValue?: boolean } = {}
): Place => ({
  name,
  side,
  call,
  before,
  after,
  extendsLastValue: options.extendsLastValue ?? false,
});

const inline = (t: PlaceTiles) => t.sensor;
const headOnly = (t: PlaceTiles) => t.headOnlySensor;
const none = (): IBrainTileDef[] => [];

/** The head of a DO side: the place the other grammar suites compare with the reference. */
const kHead = place("an actuator at the head of a DO side", RuleSide.Do, (t) => t.actuator, none, none);

/** Every other place a call of the spec may stand. */
const PLACES: readonly Place[] = [
  place("an inline sensor at the head of a WHEN side", RuleSide.When, inline, none, none),
  place("a head-only sensor at the head of a WHEN side", RuleSide.When, headOnly, none, none),
  place(
    "a head-only sensor at the head, the left operand of add",
    RuleSide.When,
    headOnly,
    none,
    (t) => [t.op("add"), t.one],
    {
      extendsLastValue: true,
    }
  ),
  place("a head-only sensor at the head, the left operand of less-than", RuleSide.When, headOnly, none, (t) => [
    t.op("lt"),
    t.one,
  ]),
  place("a head-only sensor at the head, the left operand of and", RuleSide.When, headOnly, none, (t) => [
    t.op("and"),
    t.one,
  ]),
  place("a head-only sensor at the head, the operand of not", RuleSide.When, headOnly, (t) => [t.op("not")], none),
  place(
    "a head-only sensor at the head, inside a group",
    RuleSide.When,
    headOnly,
    (t) => [t.open],
    (t) => [t.close]
  ),
  place("the left operand of add", RuleSide.When, inline, none, (t) => [t.op("add"), t.one], {
    extendsLastValue: true,
  }),
  place("the left operand of less-than", RuleSide.When, inline, none, (t) => [t.op("lt"), t.one]),
  place("the left operand of and", RuleSide.When, inline, none, (t) => [t.op("and"), t.one]),
  place("the right operand of add", RuleSide.When, inline, (t) => [t.one, t.op("add")], none),
  place("the right operand of less-than", RuleSide.When, inline, (t) => [t.one, t.op("lt")], none),
  place("the right operand of or", RuleSide.When, inline, (t) => [t.one, t.op("or")], none),
  place("the operand of negate", RuleSide.When, inline, (t) => [t.op("neg")], none),
  place("the operand of not", RuleSide.When, inline, (t) => [t.op("not")], none),
  place(
    "inside a group",
    RuleSide.When,
    inline,
    (t) => [t.open],
    (t) => [t.close]
  ),
  place("a bare value of an actuator", RuleSide.Do, inline, (t) => [t.bareValueHost], none),
  place("a parameter's value of an actuator", RuleSide.Do, inline, (t) => [t.parameterHost, t.parameterWord], none),
  place(
    "a parameter's value of an actuator, before a comparison",
    RuleSide.Do,
    inline,
    (t) => [t.parameterHost, t.parameterWord],
    (t) => [t.op("lt"), t.one]
  ),
];

/** The diagnostic a place the language does not allow reports, at the tile `at` of its side. */
type RefusedPlace = {
  name: string;
  side: RuleSide;
  tiles: (t: PlaceTiles) => IBrainTileDef[];
  at: number;
  codes: readonly number[];
  /** Whether the side's placement and position checks report it, rather than its parse. */
  sideCheck: boolean;
};

const offHead = [ParseDiagCode.HeadOnlySensorOutOfPosition];

/**
 * The places the language refuses, each with the side the call's own
 * spec leaves empty: an actuator stands only at the head of a DO side, and a
 * head-only sensor only at the head of a WHEN side, where its result takes
 * operators and accessors as any value does.
 */
const REFUSED_PLACES: readonly RefusedPlace[] = [
  {
    name: "an actuator at the head of a WHEN side",
    side: RuleSide.When,
    tiles: (t) => [t.actuator],
    at: 0,
    codes: [ParseDiagCode.TilePlacementSideMismatch],
    sideCheck: true,
  },
  {
    name: "a head-only sensor at the head of a DO side",
    side: RuleSide.Do,
    tiles: (t) => [t.headOnlySensor],
    at: 0,
    codes: [ParseDiagCode.TilePlacementSideMismatch],
    sideCheck: true,
  },
  {
    name: "an actuator as the right operand of add",
    side: RuleSide.Do,
    tiles: (t) => [t.one, t.op("add"), t.actuator],
    at: 2,
    codes: [ParseDiagCode.UnexpectedTokenKindInExpression],
    sideCheck: false,
  },
  {
    name: "an actuator as the operand of negate",
    side: RuleSide.Do,
    tiles: (t) => [t.op("neg"), t.actuator],
    at: 1,
    codes: [ParseDiagCode.UnexpectedTokenKindInExpression],
    sideCheck: false,
  },
  {
    name: "an actuator inside a group",
    side: RuleSide.Do,
    tiles: (t) => [t.open, t.actuator, t.close],
    at: 1,
    codes: [ParseDiagCode.UnexpectedTokenKindInExpression],
    sideCheck: false,
  },
  {
    name: "an actuator as a bare value of an actuator",
    side: RuleSide.Do,
    tiles: (t) => [t.bareValueHost, t.actuator],
    at: 1,
    codes: [ParseDiagCode.UnexpectedActionCallAfterExpression],
    sideCheck: false,
  },
  {
    name: "an actuator directly after a parameter word",
    side: RuleSide.Do,
    tiles: (t) => [t.parameterHost, t.parameterWord, t.actuator],
    at: 2,
    codes: [ParseDiagCode.UnexpectedActionCallAfterExpression],
    sideCheck: false,
  },
  {
    name: "a head-only sensor as a bare value of an actuator on a DO side",
    side: RuleSide.Do,
    tiles: (t) => [t.bareValueHost, t.headOnlySensor],
    at: 1,
    codes: [ParseDiagCode.TilePlacementSideMismatch],
    sideCheck: true,
  },
  {
    name: "a head-only sensor as the right operand of add",
    side: RuleSide.When,
    tiles: (t) => [t.one, t.op("add"), t.headOnlySensor],
    at: 2,
    codes: offHead,
    sideCheck: true,
  },
  {
    name: "a head-only sensor as the right operand of less-than",
    side: RuleSide.When,
    tiles: (t) => [t.one, t.op("lt"), t.headOnlySensor],
    at: 2,
    codes: offHead,
    sideCheck: true,
  },
  {
    name: "a head-only sensor as the right operand of or",
    side: RuleSide.When,
    tiles: (t) => [t.one, t.op("or"), t.headOnlySensor],
    at: 2,
    codes: offHead,
    sideCheck: true,
  },
  {
    name: "a head-only sensor as the operand of not, not at the head",
    side: RuleSide.When,
    tiles: (t) => [t.one, t.op("and"), t.op("not"), t.headOnlySensor],
    at: 3,
    codes: offHead,
    sideCheck: true,
  },
  {
    name: "a head-only sensor inside a group not at the head",
    side: RuleSide.When,
    tiles: (t) => [t.one, t.op("add"), t.open, t.headOnlySensor, t.close],
    at: 3,
    codes: offHead,
    sideCheck: true,
  },
  {
    name: "a head-only sensor as a bare value of an inline sensor",
    side: RuleSide.When,
    tiles: (t) => [t.bareValueSensorHost, t.headOnlySensor],
    at: 1,
    codes: offHead,
    sideCheck: true,
  },
  {
    name: "a head-only sensor directly after a parameter word",
    side: RuleSide.When,
    tiles: (t) => [t.parameterSensorHost, t.parameterWord, t.headOnlySensor],
    at: 2,
    codes: offHead,
    sideCheck: true,
  },
];

/** The specs under test: every tree of one node, then a seeded draw of the trees of up to `kDrawnMaxSize` nodes. */
function placeSpecs(): BrainActionCallSpec[] {
  const single = grammar.enumerateTrees(1, 1, grammar.typedLeafKinds).map((tree) => tree.spec);
  const trees = grammar.enumerateTrees(2, kDrawnMaxSize, grammar.typedLeafKinds).map((tree) => tree.spec);
  const rnd = grammar.seededRandom(kSeed);
  const drawn = Array.from({ length: kDrawnSpecs }, () => trees[Math.floor(rnd() * trees.length)]);
  const seen = new Set<string>();
  return [...single, ...drawn].filter((spec) => {
    const key = grammar.printSpec(spec);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * `outcome` restricted to what a place may not change: its extent, its fills,
 * and its diagnostics up to `limit`, the first tile the call leaves at the
 * head of a DO side (every diagnostic when it leaves none).
 */
function comparable(outcome: ParserOutcome, limit: number): { consumed: number; fills: string[]; diags: string[] } {
  return {
    consumed: outcome.consumed,
    fills: outcome.fills.map(([at, slot]) => `${at}:${slot}`).sort(),
    diags: outcome.diags
      .filter((d) => d.from <= limit)
      .map((d) => `${d.code}@${d.from}`)
      .sort(),
  };
}

describe("call-spec grammar conformance by place", () => {
  let harness: __test__GrammarHarness;
  let tilesFor: (spec: BrainActionCallSpec) => PlaceTiles;

  before(() => {
    const services = __test__createBrainServices();
    harness = grammar.createHarness(services, { firstFnId: 14000 });
    const one = harness.tileOf(grammar.values.number);
    const operators = new Map<string, IBrainTileDef>();
    const op = (id: string): IBrainTileDef => {
      let tile = operators.get(id);
      if (!tile) {
        tile = new BrainTileOperatorDef(id, {}, services);
        operators.set(id, tile);
      }
      return tile;
    };
    const open = new BrainTileControlFlowDef(CoreControlFlowId.OpenParen);
    const close = new BrainTileControlFlowDef(CoreControlFlowId.CloseParen);
    const hostWord = "grammar.host";
    const bareValueHost = harness.mkCall(grammar.anon());
    const parameterHost = harness.mkCall(param(hostWord));
    const bareValueSensorHost = harness.mkSensor(grammar.anon(), true);
    const parameterSensorHost = harness.mkSensor(param(hostWord), true);
    const parameterWord = harness.tileOf({ name: "host", kind: "param", tileId: param(hostWord).tileId });
    tilesFor = (spec) => ({
      sensor: harness.mkSensor(spec, true),
      headOnlySensor: harness.mkSensor(spec, false),
      actuator: harness.mkCall(spec),
      one,
      op,
      open,
      close,
      bareValueHost,
      parameterHost,
      bareValueSensorHost,
      parameterSensorHost,
      parameterWord,
    });
  });

  /** The call's outcome at `where` for `sequence`, its indexes counted from the tile after the call's own. */
  const outcomeAt = (where: Place, t: PlaceTiles, sequence: readonly GrammarSymbol[]) => {
    const before = where.before(t);
    const tiles = [...before, where.call(t), ...sequence.map(harness.tileOf), ...where.after(t)];
    const base = before.length + 1;
    const side = harness.parseSide(tiles, base);
    const call = side.calls.get(-1);
    assert.ok(call, `${where.name}: the call is in the parse`);
    const outcome: ParserOutcome = {
      clean: side.diags.length === 0,
      consumed: call.to,
      fills: call.fills,
      diags: side.diags,
    };
    return { outcome, placement: harness.placementDiags(tiles, where.side, base), afterLength: where.after(t).length };
  };

  let compared = 0;
  let placesRun = 0;

  test("a call spec matches its tiles alike in every place, but for the stated differences", () => {
    const differences: string[] = [];
    const unsound: string[] = [];
    for (const spec of placeSpecs()) {
      const t = tilesFor(spec);
      const slotsOf = harness.slotsOf(t.actuator.action.callDef);
      const alphabet = grammar.alphabetOf(spec);
      const sequences = grammar.enumerateSequences(
        alphabet,
        grammar.lengthWithin(alphabet, kSequenceBudget, kMaxLength)
      );
      for (const sequence of sequences) {
        const length = sequence.length;
        const head = outcomeAt(kHead, t, sequence).outcome;
        const kind = grammar.classify(grammar.referenceVerdict(spec, sequence, harness.types), head, sequence, slotsOf);
        if (kind !== undefined && grammar.soundnessKinds.includes(kind)) {
          unsound.push(`${grammar.printSpec(spec)} | ${kind} | ${grammar.show(sequence)}`);
        }
        const lastIsValue = length > 0 && sequence[length - 1].kind === "value";
        for (const where of PLACES) {
          const { outcome, placement, afterLength } = outcomeAt(where, t, sequence);
          const extended = where.extendsLastValue && head.consumed === length && lastIsValue;
          const limit = head.consumed < length ? head.consumed : Number.POSITIVE_INFINITY;
          const expected = comparable(head, limit);
          if (extended) expected.consumed = length + afterLength;
          const actual = comparable(outcome, limit);
          if (JSON.stringify(actual) !== JSON.stringify(expected) || placement.length > 0) {
            const shown = JSON.stringify({ actual, expected, placement });
            differences.push(`${grammar.printSpec(spec)} | ${where.name} | ${grammar.show(sequence)} | ${shown}`);
          }
          compared++;
        }
        placesRun++;
      }
    }
    assert.deepEqual(unsound, [], "at the head of a DO side the parser binds and reports only as the rules do");
    assert.deepEqual(differences, [], "a place changes how the spec matches beyond what the docs page states");
  });

  test("every place the language refuses reports its diagnostic at the refused tile", () => {
    const missing: string[] = [];
    for (const spec of placeSpecs()) {
      const t = tilesFor(spec);
      for (const refused of REFUSED_PLACES) {
        const tiles = refused.tiles(t);
        const diags = refused.sideCheck
          ? harness.placementDiags(tiles, refused.side, 0)
          : harness.parseSide(tiles, 0).diags;
        const codes = diags.filter((d) => d.from === refused.at).map((d) => d.code);
        for (const code of refused.codes) {
          if (!codes.includes(code)) missing.push(`${grammar.printSpec(spec)} | ${refused.name} | ${code}`);
        }
      }
    }
    assert.deepEqual(missing, []);
  });

  test("the budget: specs, sequences and places give the stated counts", () => {
    // Measured on this draw; a change to it or to a constant moves them.
    assert.deepEqual(
      { specs: placeSpecs().length, places: PLACES.length, sequences: placesRun, compared },
      EXPECTED_RUN
    );
  });
});

/** The counts `the budget` test pins. */
const EXPECTED_RUN = { specs: 69, places: 19, sequences: 6339, compared: 120441 };

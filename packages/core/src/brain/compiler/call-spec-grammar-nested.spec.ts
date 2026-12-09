/**
 * Call-spec grammar conformance on nested calls -- checks the parser against
 * the nested reference of `@wendoo/core/brain/compiler/__test__`
 * (`grammar.nestedVerdict`), written from the section "Nested Calls" of
 * `docs/devs/call-spec-matching.md`, on sides whose head call (an actuator)
 * takes sensor calls as argument values, to two and three levels.
 *
 * The reference divides a side's tiles among the calls open there: a sensor
 * tile opens a call; each call takes, from the tiles after its own up to a
 * closing parenthesis or the side's end, what its spec consumes when matched
 * alone by the single-call reference, a nested call or a group counting as one
 * value of its type; the first tile it turns away closes it for good and is
 * offered to the call around it; a parameter word takes the operand after it,
 * a nested call with every tile it takes included; a group that does not close
 * reports it and ends at the tile that ends its expression; the first tile no
 * call takes at the side's top level is where the rules stop placing tiles
 * (the cut). Every call placed before the cut is compared: its extent, its
 * fills, its completeness and its own diagnostics; then the groups'
 * diagnostics and the cut's.
 *
 * The specs are generated trees (`grammar.enumerateTrees`): every pair of trees
 * of one node, and seeded draws of pairs and of triples (a head call, an inner
 * sensor `I` and a second sensor `J`) from the trees of up to three nodes,
 * where every combinator and every leaf kind but the untyped bare value
 * (`grammar.typedLeafKinds`) appears; how a larger spec matches its own tiles
 * is the generated suite's subject, and nesting adds no matching inside a call.
 * The inner specs' words are named as the head's are, so that a word is shared
 * where the names meet, or renamed apart: every pair of one-node trees both
 * ways, and every other drawn group one way, alternating. Each side group is
 * compared on every side over the union of its words, a number value (and a
 * value of `string` or `boolean` where an anonymous argument takes it), its
 * sensor tiles and both parentheses, up to the longest length within a
 * per-group budget, and on a seeded sample of longer sides built from
 * derivations of the specs.
 *
 * Soundness holds on every side with no exception: each call binds and
 * reports as the preferred reading of its own sequence (see
 * `grammar.classify`). Every completeness mismatch
 * belongs to a side one of whose specs has a feature of `grammar.specFeatures`;
 * a side whose specs have none is in the exact class, where the parser and the
 * reference agree on every side, and every mismatch outside it, a side that
 * extends a listed one included, is listed exactly in the fixture file
 * `__fixtures__/call-spec-grammar-nested-incompleteness.txt`, which holds per
 * side group its label, the features of its specs, the count of its entries
 * by kind and a hash of its sorted entries (`grammar.compareGroupFixture`).
 * Run the spec with `WENDOO_REGENERATE_GOLDENS=1` to rewrite the fixture from
 * the run; the run then writes every entry, grouped by side group, to
 * `__fixtures__/call-spec-grammar-nested-incompleteness.listing.tmp`, a path
 * git ignores.
 */

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { before, describe, test } from "node:test";

import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { ParseDiagCode } from "@wendoo/core/brain/compiler";
import {
  type __test__GrammarHarness,
  type __test__NestedSensor,
  type __test__SideSymbol,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";
import type { BrainActionCallSpec } from "@wendoo/core/runtime";

type SideSymbol = __test__SideSymbol;
type NestedSensor = __test__NestedSensor;

/** The fixture of completeness mismatches, its full listing, and the variable that rewrites both. */
const kFixturePath = resolve(__dirname, "__fixtures__", "call-spec-grammar-nested-incompleteness.txt");
const kListingPath = resolve(__dirname, "__fixtures__", "call-spec-grammar-nested-incompleteness.listing.tmp");
const kRegenerateVariable = "WENDOO_REGENERATE_GOLDENS";
const kFixtureOptions = {
  kindOf: grammar.entryKind,
  cap: 40,
  regenerate: `${kRegenerateVariable}=1 npx tsx --tsconfig tsconfig.node.json --test src/brain/compiler/call-spec-grammar-nested.spec.ts`,
};

/** The most sides a group enumerates, and the longest side it enumerates. */
const kSideBudget = 1600;
const kSampledSideBudget = 700;
const kMaxSideLength = 6;
/** The drawn groups: seed, the largest tree drawn from, and counts. */
const kSeed = 20261208;
const kDrawnMaxSize = 3;
const kDrawnPairs = 400;
const kDrawnTriples = 160;
/** The sampled longer sides of each drawn group: count, lengths, and how deep values nest. */
const kLongSides = 40;
const kLongMin = 5;
const kLongMax = 11;
const kLongDepth = 3;

/** One side group: a head spec, its sensors' specs, the alphabet, and how its sides are drawn. */
type SideGroup = {
  origin: "pairs of one node" | "drawn pairs" | "drawn triples";
  head: BrainActionCallSpec;
  sensors: NestedSensor[];
  label: string;
  shared: boolean;
  seed: number | undefined;
  budget: number;
};

/** The label of a group: its specs printed, the head first. */
const labelOf = (head: BrainActionCallSpec, sensors: readonly NestedSensor[]): string =>
  [`O: ${grammar.printSpec(head)}`, ...sensors.map((s, k) => `${"IJ"[k]}: ${grammar.printSpec(s.spec)}`)].join(" ; ");

/** Whether two specs have a word in common. */
function shareWord(a: BrainActionCallSpec, b: BrainActionCallSpec): boolean {
  const words = new Set(
    grammar
      .alphabetOf(a)
      .filter((s) => s.kind !== "value")
      .map((s) => s.tileId)
  );
  return grammar.alphabetOf(b).some((s) => s.kind !== "value" && words.has(s.tileId));
}

/** The side groups, in a fixed order: every pair of one-node trees, then the drawn pairs and triples. */
function sideGroups(): SideGroup[] {
  const groups: SideGroup[] = [];
  const seen = new Set<string>();
  const add = (origin: SideGroup["origin"], specs: BrainActionCallSpec[], seed: number | undefined): void => {
    const [head, ...inner] = specs;
    const sensors = inner.map((spec) => ({ spec, outputType: "number" }));
    const label = labelOf(head, sensors);
    if (seen.has(label)) return;
    seen.add(label);
    const shared = specs.some((a, i) => specs.some((b, j) => j > i && shareWord(a, b)));
    const budget = origin === "pairs of one node" ? kSideBudget : kSampledSideBudget;
    groups.push({ origin, head, sensors, label, shared, seed, budget });
  };
  const single = grammar.enumerateTrees(1, 1, grammar.typedLeafKinds).map((tree) => tree.spec);
  for (const head of single) {
    for (const inner of single) {
      add("pairs of one node", [head, inner], undefined);
      add("pairs of one node", [head, grammar.withWordPrefix(inner, "i")], undefined);
    }
  }
  const trees = grammar.enumerateTrees(1, kDrawnMaxSize, grammar.typedLeafKinds).map((tree) => tree.spec);
  const rnd = grammar.seededRandom(kSeed);
  const draw = (): BrainActionCallSpec => trees[Math.floor(rnd() * trees.length)];
  for (let k = 0; k < kDrawnPairs; k++) {
    const [head, inner] = [draw(), draw()];
    add("drawn pairs", [head, k % 2 === 0 ? inner : grammar.withWordPrefix(inner, "i")], kSeed + k);
  }
  for (let k = 0; k < kDrawnTriples; k++) {
    const [head, inner, second] = [draw(), draw(), draw()];
    const apart = k % 2 === 1;
    const specs = [
      head,
      apart ? grammar.withWordPrefix(inner, "i") : inner,
      apart ? grammar.withWordPrefix(second, "j") : second,
    ];
    add("drawn triples", specs, kSeed + kDrawnPairs + k);
  }
  return groups;
}

/** The sides a group is compared on: every short one within its budget, and for a drawn group longer ones. */
function sidesOf(group: SideGroup): SideSymbol[][] {
  const names = group.sensors.map((_, k) => "IJ"[k]);
  const alphabet = grammar.sideAlphabet([group.head, ...group.sensors.map((s) => s.spec)], names);
  const length = grammar.lengthWithin(alphabet as never, group.budget, kMaxSideLength);
  const short = grammar.enumerateSequences(alphabet as never, length) as SideSymbol[][];
  if (group.seed === undefined) return short;
  const known = new Set(short.map(grammar.showSide));
  const plan = { seed: group.seed, count: kLongSides, minLength: kLongMin, maxLength: kLongMax, depth: kLongDepth };
  const long = grammar.sampleSides(group.head, group.sensors, alphabet, plan);
  return [...short, ...long.filter((side) => !known.has(grammar.showSide(side)))];
}

/** One compared group: its label, its specs' features, and its completeness entries. */
type ComparedGroup = { label: string; features: string[]; incomplete: string[] };

/** What one run over every side group gives. */
type NestedRun = {
  groups: Record<string, number>;
  exactClass: Record<string, number>;
  sides: number;
  legal: number;
  deep: number;
  unsound: string[];
  compared: ComparedGroup[];
  exactClassMismatches: string[];
  typeDisagreements: string[];
};

/** The header of the fixture and of its listing. */
const kFixtureHeader = [
  "Completeness mismatches of the nested call-spec sides, one line per side",
  "group as `features: <features of its specs> | <specs> | <count by kind> |",
  "<hash of the sorted entries>`; an entry reads `<specs> | <kind> | <side>`.",
  "The spec `call-spec-grammar-nested.spec.ts` compares this file exactly; run",
  `it with ${kRegenerateVariable}=1 to rewrite it and the full listing beside it.`,
];

/** The fixture groups of `compared`: one per side group, under the features of its specs. */
const fixtureGroups = (compared: readonly ComparedGroup[]) =>
  compared.map((group) => ({
    key: group.label,
    header: `features: ${group.features.join(", ")}`,
    entries: group.incomplete,
  }));

/** The features of a group's specs, each written `<spec letter>:<feature>`. */
function groupFeatures(group: SideGroup): string[] {
  const specs = [group.head, ...group.sensors.map((s) => s.spec)];
  return specs.flatMap((spec, k) => grammar.specFeatures(spec).map((feature) => `${"OIJ"[k]}:${feature}`));
}

describe("call-spec grammar conformance on nested calls", () => {
  let harness: __test__GrammarHarness;
  let run: NestedRun | undefined;

  before(() => {
    harness = grammar.createHarness(__test__createBrainServices(), { firstFnId: 12000 });
  });

  const nestedRun = (): NestedRun => {
    if (run) return run;
    const result: NestedRun = {
      groups: {},
      exactClass: {},
      sides: 0,
      legal: 0,
      deep: 0,
      unsound: [],
      compared: [],
      exactClassMismatches: [],
      typeDisagreements: [],
    };
    for (const group of sideGroups()) {
      const key = `${group.origin} ${group.shared ? "shared" : "apart"}`;
      result.groups[key] = (result.groups[key] ?? 0) + 1;
      const features = groupFeatures(group);
      if (features.length === 0) result.exactClass[key] = (result.exactClass[key] ?? 0) + 1;
      const head = harness.mkCall(group.head);
      const tiles = group.sensors.map((sensor) => harness.mkSensor(sensor.spec, true));
      const sides = sidesOf(group);
      const compared = grammar.compareNested(harness, head, group.head, tiles, group.sensors, sides, group.label);
      result.sides += compared.compared;
      result.legal += compared.legal;
      result.deep += compared.deep;
      result.unsound.push(...compared.entries.filter(grammar.isSoundnessEntry));
      const incomplete = compared.entries.filter((entry) => !grammar.isSoundnessEntry(entry));
      if (features.length === 0 && incomplete.length > 0) {
        result.exactClassMismatches.push(`${group.label} | ${incomplete.length}`);
      }
      result.compared.push({ label: group.label, features, incomplete });
      for (const side of sides) {
        for (const found of harness.typeDisagreements([head, ...harness.sideTiles(tiles, side)])) {
          result.typeDisagreements.push(`${group.label} | ${grammar.showSide(side)} | ${found}`);
        }
      }
    }
    run = result;
    return result;
  };

  test("the parser is sound on every nested side", () => {
    assert.deepEqual(nestedRun().unsound, [], "the parser divides, binds and reports only as the rules do");
  });

  test("every argument value of every nested side has at parse the type type inference gives it", () => {
    // The parser and type checking read one typing rule (`valueTypeOf`): a
    // sensor call, a group and a value alike.
    assert.deepEqual(nestedRun().typeDisagreements.slice(0, 20), []);
  });

  test("on sides whose specs have none of the stated features the parser does exactly what the rules allow", () => {
    assert.deepEqual(
      nestedRun().exactClassMismatches,
      [],
      "a side group with no feature of `grammar.specFeatures` has a completeness mismatch: a feature is missing, or the parser has a defect"
    );
  });

  test("the parser is complete on nested sides, but for the fixture's incompleteness", () => {
    const groups = fixtureGroups(nestedRun().compared);
    if (process.env[kRegenerateVariable] === "1") {
      writeFileSync(kFixturePath, grammar.renderGroupFixture(kFixtureHeader, groups));
      writeFileSync(kListingPath, grammar.renderGroupListing(kFixtureHeader, groups));
    }
    const failures = grammar.compareGroupFixture(groups, readFileSync(kFixturePath, "utf8"), kFixtureOptions);
    assert.deepEqual(failures, [], failures.join("\n\n"));
  });

  test("every side group of the fixture has a feature", () => {
    for (const group of nestedRun().compared) {
      if (group.incomplete.length > 0) assert.notDeepEqual(group.features, [], group.label);
    }
  });

  test("the budget: groups, side budgets and the seed give the stated counts", () => {
    // Measured on this generator; a change to it or to a constant moves them.
    const { groups, exactClass, sides, legal, deep, compared } = nestedRun();
    const fixtureEntries = compared.reduce((total, group) => total + group.incomplete.length, 0);
    assert.deepEqual({ groups, exactClass, sides, legal, deep, fixtureEntries }, EXPECTED_RUN);
  });

  describe('named cases of the rules of "Nested Calls"', () => {
    const { m, p, pv, anon, astr } = grammar;
    const number = (spec: BrainActionCallSpec): NestedSensor => ({ spec, outputType: "number" });

    /**
     * The reference's placing of `text` after a head call of `head`, each call
     * written `<at>..<end> <its own sequence> @<side index of each symbol>
     * <legal | incomplete | illegal>`, with the cut and the groups'
     * diagnostics; and the parser compared on the same side.
     */
    const placing = (head: BrainActionCallSpec, sensors: NestedSensor[], text: string) => {
      const alphabet = grammar.sideAlphabet(
        [head, ...sensors.map((s) => s.spec)],
        sensors.map((_, k) => "IJ"[k])
      );
      const side =
        text === "" ? [] : text.split(" ").map((name) => alphabet.find((s) => s.name === name) as SideSymbol);
      const verdict = grammar.nestedVerdict(head, sensors, side, harness.types);
      const calls = verdict.calls.map((call) => {
        const state = call.verdict.legal ? "legal" : call.verdict.incomplete ? "incomplete" : "illegal";
        return `${call.at}..${call.end} ${grammar.show(call.sequence)} @${call.tileAt.join(",")} ${state}`;
      });
      const headTile = harness.mkCall(head);
      const tiles = sensors.map((sensor) => harness.mkSensor(sensor.spec, true));
      const outcome = harness.parseSide([headTile, ...harness.sideTiles(tiles, side)], 1);
      const slots = [headTile, ...tiles].map((tile) => harness.slotsOf(tile.action.callDef));
      const kind = grammar.classifyNested(verdict, outcome, side, (sensor) => slots[sensor + 1]);
      return { calls, cut: verdict.cut, groupDiags: verdict.groupDiags, kind, verdict };
    };

    test("the innermost open call claims a word both calls take", () => {
      // I takes the first A; a bag item matches once, so I turns the second A
      // away and closes, and the head call takes it.
      const head = {
        type: "bag" as const,
        items: [
          { type: "optional" as const, item: m("A") },
          { type: "optional" as const, item: anon() },
        ],
      };
      const inner = [number({ type: "bag", items: [{ type: "optional", item: m("A") }] })];
      assert.deepEqual(placing(head, inner, "I A").calls, ["-1..2 1 @0 legal", "0..2 A @1 legal"]);
      const twice = placing(head, inner, "I A A");
      assert.deepEqual(twice.calls, ["-1..3 1 A @0,2 legal", "0..2 A @1 legal"]);
      assert.equal(twice.kind, undefined, "the parser places the side as the reference does");
    });

    test("a word only the outer call takes closes the inner call, which takes nothing after it", () => {
      // B closes I before I has taken anything; the A after B is I's word, but
      // I is closed and the head call does not take A, so A is the cut.
      const head = {
        type: "bag" as const,
        items: [
          { type: "optional" as const, item: m("B") },
          { type: "optional" as const, item: anon() },
        ],
      };
      const inner = [number({ type: "bag", items: [{ type: "optional", item: m("A") }] })];
      const placed = placing(head, inner, "I B A");
      assert.deepEqual(placed.calls, ["-1..2 1 B @0,1 legal", "0..1  @ legal"]);
      assert.equal(placed.cut, 2);
      assert.equal(placed.kind, undefined);
    });

    test("a bare value after the inner call's tile goes to the inner call when its spec takes one, else to the outer", () => {
      const head = { type: "repeat" as const, item: anon(), max: 2 };
      const sensors = [number({ type: "optional", item: anon() }), number({ type: "optional", item: m("A") })];
      const takes = placing(head, sensors, "I 1");
      assert.deepEqual(takes.calls, ["-1..2 1 @0 legal", "0..2 1 @1 legal"]);
      const leaves = placing(head, sensors, "J 1");
      assert.deepEqual(leaves.calls, ["-1..2 1 1 @0,1 legal", "0..1  @ legal"]);
      assert.equal(takes.kind, undefined);
      assert.equal(leaves.kind, undefined);
    });

    test("a lone parameter word of the inner call leaves the outer call's word to the outer call", () => {
      // A begins no operand, so P is lone: complete under `optionalValue`, and
      // reported on the word otherwise; A closes the inner call either way.
      const head = {
        type: "bag" as const,
        items: [
          { type: "optional" as const, item: m("A") },
          { type: "optional" as const, item: anon() },
        ],
      };
      const sensors = [number(pv("P")), number(p("P"))];
      const complete = placing(head, sensors, "I P A");
      assert.deepEqual(complete.calls, ["-1..3 1 A @0,2 legal", "0..2 P @1 legal"]);
      const missing = placing(head, sensors, "J P A");
      assert.deepEqual(missing.calls, ["-1..3 1 A @0,2 legal", "0..2 P @1 illegal"]);
      assert.deepEqual(missing.verdict.calls[1].verdict.bindings[0].missingValues, [0]);
      // A value after P is P's own: the inner call takes it.
      assert.deepEqual(placing(head, sensors, "I P 1").calls, ["-1..3 1 @0 legal", "0..3 P 1 @1,2 legal"]);
      for (const placed of [complete, missing]) assert.equal(placed.kind, undefined);
    });

    test("a closing parenthesis ends every call opened inside the group", () => {
      const head = {
        type: "bag" as const,
        items: [
          { type: "optional" as const, item: anon() },
          { type: "optional" as const, item: m("A") },
        ],
      };
      const inner = [number({ type: "bag", items: [{ type: "optional", item: m("A") }] })];
      // The group is one value of the head call; the A after it is the head call's.
      assert.deepEqual(placing(head, inner, "( I ) A").calls, ["-1..4 1 A @0,3 legal", "1..2  @ legal"]);
      assert.deepEqual(placing(head, inner, "( I A ) A").calls, ["-1..5 1 A @0,4 legal", "1..3 A @2 legal"]);
      // A second A inside the group ends it unclosed and goes to the head call.
      const unclosed = placing(head, inner, "( I A A");
      assert.deepEqual(unclosed.calls, ["-1..4 1 A @0,3 legal", "1..3 A @2 legal"]);
      assert.deepEqual(unclosed.groupDiags, [`${ParseDiagCode.ExpectedClosingParen}@0`]);
      assert.equal(unclosed.kind, undefined);
    });

    test("an incomplete inner call is one value of the call around it", () => {
      const head = {
        type: "bag" as const,
        items: [
          { type: "optional" as const, item: anon() },
          { type: "optional" as const, item: m("B") },
        ],
      };
      const placed = placing(head, [number(m("A"))], "I B");
      assert.deepEqual(placed.calls, ["-1..2 1 B @0,1 legal", "0..1  @ incomplete"]);
      assert.equal(placed.kind, undefined);
    });

    test("a call inside a call inside the head call takes its own tiles first", () => {
      const head = { type: "optional" as const, item: anon() };
      const inner = [
        number({
          type: "bag",
          items: [
            { type: "optional", item: anon() },
            { type: "optional", item: m("A") },
          ],
        }),
      ];
      const placed = placing(head, inner, "I I A 1");
      assert.deepEqual(placed.calls, ["-1..4 1 @0 legal", "0..4 1 @1 legal", "1..4 A 1 @2,3 legal"]);
      assert.equal(placed.kind, undefined);
    });

    test("a nested call is a value of its sensor's output type for the typed choice", () => {
      // The sensor's result is a number, so it fills the number option of the
      // head call's choice; a string value fills the string option.
      const head = { type: "choice" as const, options: [astr(), anon()] };
      const inner = [number({ type: "optional", item: m("A") })];
      const call = placing(head, inner, "I").verdict.calls[0];
      assert.deepEqual([...call.verdict.bindings[0].choices], [[0, 1]]);
      const string = placing(head, inner, '"s"').verdict.calls[0];
      assert.deepEqual([...string.verdict.bindings[0].choices], [[0, 0]]);
    });
  });

  describe("the suite's mechanics", () => {
    const { m, anon } = grammar;
    const head = {
      type: "bag" as const,
      items: [
        { type: "optional" as const, item: m("A") },
        { type: "optional" as const, item: anon() },
      ],
    };
    const inner = {
      type: "bag" as const,
      items: [
        { type: "optional" as const, item: m("A") },
        { type: "optional" as const, item: m("B") },
      ],
    };
    const incomplete = m("B");
    const sensors: NestedSensor[] = [
      { spec: inner, outputType: "number" },
      { spec: incomplete, outputType: "number" },
    ];

    /** The kind `classifyNested` gives a made-up parser outcome on `text`. */
    const kindOf = (text: string, calls: [number, number, [number, number][]][], diags: string[]) => {
      const headTile = harness.mkCall(head);
      const tiles = sensors.map((sensor) => harness.mkSensor(sensor.spec, true));
      const slots = [headTile, ...tiles].map((tile) => harness.slotsOf(tile.action.callDef));
      const alphabet = grammar.sideAlphabet([head, inner, incomplete], ["I", "J"]);
      const side = text.split(" ").map((name) => alphabet.find((s) => s.name === name) as SideSymbol);
      const outcome = {
        calls: new Map(calls.map(([from, to, fills]) => [from, { kind: "sensor", from, to, fills }])),
        diags: diags.map((d) => {
          const [code, from] = d.split("@").map(Number);
          return { code, from, to: from + 1 };
        }),
      };
      return grammar.classifyNested(
        grammar.nestedVerdict(head, sensors, side, harness.types),
        outcome,
        side,
        (sensor) => slots[sensor + 1]
      );
    };
    // The slots of this run's calls: the head's A, its bare value; the inner call's A and B.
    const [headA, headValue] = [0, 1];
    const [innerA, innerB] = [0, 1];

    test("a right parser result is no mismatch", () => {
      // I takes the first A and closes at the second, which the head call takes.
      const calls: [number, number, [number, number][]][] = [
        [
          -1,
          3,
          [
            [0, headValue],
            [2, headA],
          ],
        ],
        [0, 2, [[1, innerA]]],
      ];
      assert.equal(kindOf("I A A", calls, []), undefined);
    });

    test("a word given to the outer call that the inner call claims is a soundness mismatch", () => {
      const calls: [number, number, [number, number][]][] = [
        [
          -1,
          3,
          [
            [0, headValue],
            [1, headA],
          ],
        ],
        [0, 1, []],
      ];
      assert.equal(kindOf("I A A", calls, ["1003@2", "1008@2"]), "wrong-binding");
    });

    test("an inner extent one tile long or one tile short is a soundness mismatch", () => {
      const long: [number, number, [number, number][]][] = [
        [-1, 3, [[0, headValue]]],
        [
          0,
          3,
          [
            [1, innerA],
            [2, innerA],
          ],
        ],
      ];
      assert.equal(kindOf("I A A", long, []), "overconsumes");
      // I takes B and A; a parser that ends I after B and gives A to the head call binds A wrongly.
      const short: [number, number, [number, number][]][] = [
        [
          -1,
          3,
          [
            [0, headValue],
            [2, headA],
          ],
        ],
        [0, 2, [[1, innerB]]],
      ];
      assert.equal(kindOf("I B A", short, []), "wrong-binding");
    });

    test("a missing diagnostic is a soundness mismatch", () => {
      const placed: [number, number, [number, number][]][] = [
        [
          -1,
          3,
          [
            [0, headValue],
            [2, headA],
          ],
        ],
        [0, 2, [[1, innerA]]],
      ];
      assert.equal(kindOf("I A A A", placed, []), "unreported");
      assert.equal(kindOf("I A A A", placed, ["1003@3"]), "wrong-diagnostic");
      // J requires B, so J is incomplete before A: its own diagnostic is missing.
      const incompleteCall: [number, number, [number, number][]][] = [
        [
          -1,
          2,
          [
            [0, headValue],
            [1, headA],
          ],
        ],
        [0, 1, []],
      ];
      assert.equal(kindOf("J A", incompleteCall, [`${ParseDiagCode.ActionCallParseFailure}@0`]), undefined);
      assert.equal(kindOf("J A", incompleteCall, []), "accepts-illegal");
      // The group is not closed: its own diagnostic is missing.
      const unclosed: [number, number, [number, number][]][] = [
        [-1, 3, [[0, headValue]]],
        [1, 3, [[2, innerA]]],
      ];
      assert.equal(kindOf("( I A", unclosed, [`${ParseDiagCode.ExpectedClosingParen}@0`]), undefined);
      assert.equal(kindOf("( I A", unclosed, []), "wrong-diagnostic");
    });

    test("an inner call that stops short with nothing binding what it leaves is a completeness mismatch", () => {
      const calls: [number, number, [number, number][]][] = [
        [-1, 1, [[0, headValue]]],
        [0, 1, []],
      ];
      assert.equal(kindOf("I A", calls, ["1003@1", "1008@1"]), "stops-early");
    });

    test("the fixture comparison fails on a planted change to one entry of a group, a missing group and a stale one", () => {
      const groups = fixtureGroups(nestedRun().compared).filter((group) => group.entries.length > 0);
      const text = readFileSync(kFixturePath, "utf8");
      const changed = groups.map((group, k) =>
        k === 0 ? { ...group, entries: [...group.entries.slice(1), `${group.entries[0]} 1`] } : group
      );
      const failures = grammar.compareGroupFixture(changed, text, kFixtureOptions);
      assert.equal(failures.length, 1);
      assert.ok(failures[0].startsWith(`group ${groups[0].header} | ${groups[0].key}:`), failures[0]);
      assert.equal(grammar.compareGroupFixture(groups.slice(1), text, kFixtureOptions).length, 1);
      const planted = {
        key: 'O: m("A") ; I: m("A")',
        header: "features: O:shared-tile",
        entries: ["x | refuses | I A"],
      };
      assert.equal(grammar.compareGroupFixture([...groups, planted], text, kFixtureOptions).length, 1);
    });

    test("the regeneration path writes the committed fixture byte for byte", () => {
      const groups = fixtureGroups(nestedRun().compared);
      assert.equal(grammar.renderGroupFixture(kFixtureHeader, groups), readFileSync(kFixturePath, "utf8"));
    });
  });
});

/** The counts `the budget` test pins: side groups by origin and word sharing, those in the exact class, sides, and fixture entries. */
const EXPECTED_RUN = {
  groups: {
    "pairs of one node shared": 20,
    "pairs of one node apart": 115,
    "drawn pairs shared": 82,
    "drawn pairs apart": 318,
    "drawn triples shared": 60,
    "drawn triples apart": 100,
  },
  exactClass: {
    "pairs of one node shared": 20,
    "pairs of one node apart": 115,
    "drawn pairs shared": 47,
    "drawn pairs apart": 162,
    "drawn triples shared": 28,
    "drawn triples apart": 36,
  },
  sides: 354572,
  legal: 16075,
  deep: 3910,
  fixtureEntries: 1832,
};

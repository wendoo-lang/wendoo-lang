/**
 * Nested calls on the usage corpus -- checks the parser against the reference
 * written from "Nested Calls" of `docs/devs/call-spec-matching.md`
 * (`grammar.nestedVerdict`, `@wendoo/core/brain/compiler/__test__`) on sides
 * whose head is a corpus actuator and whose argument values hold the corpus's
 * inline struct sensors: `stick` (optional modifiers of its own, reading a
 * `Spot`) and `self` (no argument, reading a `Piece`). The heads are `send`
 * (one value of four types), `aim` (a required `Spot`), `score` and `finish`
 * (one-option choices around a bag of typed values) and `glide` (conditionals
 * after its `toward` and `away` words). Each operand counts, for the head's
 * typed bare values, as one value of the sensor's output type (N5). Words an
 * outer call shares with an inner one, and the settled slot of each rule, are
 * worked by hand in `call-spec-usage-corpus.spec.ts`.
 *
 * Every side up to the longest length within a per-group budget is compared,
 * over the words of the head and of the sensors, a number value, a string or
 * boolean value where an anonymous argument takes it, a value of each of the
 * four struct types, the two sensors and parentheses, and a seeded sample of
 * longer sides. Soundness holds with no exception, and completeness is exact:
 * the completeness entries of each head are pinned in `KNOWN_INCOMPLETENESS` by
 * their count and a hash of their sorted text (`grammar.textHash`), and every
 * one of them holds an operand of a type no anonymous argument of the head
 * takes (the feature `typed-choice-skippable-value`, the cause the usage
 * corpus's parser comparison states) or a group (the feature `shared-tile`: a
 * group of no type at parse fills the first anonymous argument, where a later
 * reading gives it another and the value after it the first).
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment } from "@wendoo/core";
import type { IBrainActionTileDef, IBrainTileDef } from "@wendoo/core/brain";
import {
  type __test__GrammarHarness,
  type __test__NestedSensor,
  type __test__SideSymbol,
  __test__usageCorpus as corpus,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";
import type { BrainActionCallSpec } from "@wendoo/core/runtime";

type SideSymbol = __test__SideSymbol;

/** The heads, and the sensors every side may hold, with their output types. */
const kHeads = ["send", "aim", "score", "finish", "glide"] as const;
const kSensors = [
  { key: "stick", outputType: "Spot" },
  { key: "self", outputType: "Piece" },
] as const;
/** The struct values every side may hold. */
const kStructValues = ["Spot", "Offset", "Piece", "Seat"] as const;

/** The most sides a group enumerates, the longest side, and the seeded sample of longer ones. */
const kSideBudget = 6000;
const kMaxSideLength = 6;
const kSample = { seed: 20261207, count: 300, minLength: 4, maxLength: 12, depth: 2 };

/**
 * The completeness entries of each head, as `<head> | <kind> | <side>`, by
 * count and hash: the head's one-option choice holds every anonymous argument,
 * an operand of a type none of them takes is tried with types consulted first,
 * the option matches without it and ends before it, and the parser does not go
 * back; a group takes the first anonymous argument and the parser does not go
 * back to leave it to another. A user sees the call stop at that operand, or at
 * the value after the group, where the rules give each an argument and leave
 * the types to type checking.
 */
const KNOWN_INCOMPLETENESS: Readonly<Record<string, { count: number; hash: string }>> = {
  score: { count: 284, hash: "4a60e5dcc782e1b9" },
  finish: { count: 587, hash: "0e84c9e520d69381" },
};

/** The types the anonymous arguments of a corpus spec name, from their tile ids. */
function anonymousTypes(spec: BrainActionCallSpec): string[] {
  if (spec.type !== "arg") return grammar.children(spec).flatMap(anonymousTypes);
  const id = spec.tileId.slice(spec.tileId.indexOf("->") + 2);
  return spec.anonymous && id.startsWith("anon.") ? [id.slice("anon.".length)] : [];
}

describe("nested calls on the usage corpus", () => {
  let harness: __test__GrammarHarness;
  const results = new Map<string, ReturnType<typeof grammar.compareNested>>();
  const heads = new Map<string, BrainActionCallSpec>();

  before(() => {
    const services = createWendooEnvironment({ modules: [coreModule(), corpus.module()] }).brainServices;
    const catalog = services.edit.tiles;
    harness = grammar.createHarness(services, {
      tileOf: (symbol): IBrainTileDef | undefined => (symbol.kind === "value" ? undefined : catalog.get(symbol.tileId)),
    });
    const tile = (id: string) => catalog.get(id) as IBrainActionTileDef;
    const sensorTiles = kSensors.map((s) => tile(`tile.sensor->${corpus.prefix}${s.key}`));
    const sensors: __test__NestedSensor[] = kSensors.map((s, k) => ({
      spec: sensorTiles[k].action.callDef.callSpec,
      outputType: s.outputType,
    }));
    for (const key of kHeads) {
      const head = tile(`tile.actuator->${corpus.prefix}${key}`);
      const headSpec = head.action.callDef.callSpec;
      heads.set(key, headSpec);
      const names = kSensors.map((s) => `@${s.key}`);
      const alphabet: SideSymbol[] = [
        ...grammar.sideAlphabet([headSpec, ...sensors.map((s) => s.spec)], names),
        ...kStructValues.map(grammar.valueSymbol),
      ];
      const length = grammar.lengthWithin(alphabet as never, kSideBudget, kMaxSideLength);
      const short = grammar.enumerateSequences(alphabet as never, length) as unknown as SideSymbol[][];
      const known = new Set(short.map(grammar.showSide));
      const long = grammar
        .sampleSides(headSpec, sensors, alphabet, kSample)
        .filter((side) => !known.has(grammar.showSide(side)));
      results.set(key, grammar.compareNested(harness, head, headSpec, sensorTiles, sensors, [...short, ...long], key));
    }
  });

  test("the parser is sound on every side", () => {
    const unsound = [...results.values()].flatMap((r) => r.entries.filter(grammar.isSoundnessEntry));
    assert.deepEqual(unsound.slice(0, 20), [], "the parser divides, binds and reports only as the rules do");
  });

  test("the parser is complete on every side, but for the pinned incompleteness of each head", () => {
    const pinned: Record<string, { count: number; hash: string }> = {};
    for (const [key, r] of results) {
      const incomplete = r.entries.filter((e) => !grammar.isSoundnessEntry(e)).sort();
      if (incomplete.length > 0)
        pinned[key] = { count: incomplete.length, hash: grammar.textHash(incomplete.join("\n")) };
    }
    assert.deepEqual(pinned, KNOWN_INCOMPLETENESS);
  });

  test("every completeness entry holds an operand of a type no anonymous argument of its head takes, or a group", () => {
    const outputOf = new Map<string, string>([
      ...kSensors.map((s): [string, string] => [`@${s.key}`, s.outputType]),
      ["1", "number"],
      ['"s"', "string"],
      ["yes", "boolean"],
    ]);
    for (const [key, r] of results) {
      const taken = new Set(anonymousTypes(heads.get(key)!));
      for (const entry of r.entries.filter((e) => !grammar.isSoundnessEntry(e))) {
        const tokens = entry.split(" | ")[2].split(" ");
        const foreign = tokens.some((token) => {
          const type = outputOf.get(token) ?? (token.startsWith("<") ? token.slice(1, -1) : undefined);
          return token === "(" || (type !== undefined && !taken.has(type));
        });
        assert.ok(foreign, entry);
      }
    }
  });

  test("the budget: every head is compared on the stated sides, nested sides among them", (t) => {
    const counts: Record<string, { sides: number; legal: number; deep: number }> = {};
    for (const [key, r] of results) {
      t.diagnostic(`${key}: ${r.compared} sides, ${r.legal} legal, ${r.deep} with a call two levels down`);
      counts[key] = { sides: r.compared, legal: r.legal, deep: r.deep };
    }
    assert.deepEqual(counts, EXPECTED_COUNTS);
  });
});

/** The sides, legal sides and sides with a call two levels down, per head. */
const EXPECTED_COUNTS = {
  send: { sides: 2680, legal: 60, deep: 0 },
  aim: { sides: 1764, legal: 50, deep: 0 },
  score: { sides: 1764, legal: 316, deep: 0 },
  finish: { sides: 2680, legal: 1193, deep: 0 },
  glide: { sides: 763, legal: 477, deep: 0 },
};

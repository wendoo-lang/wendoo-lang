/**
 * The open-end parse held to the parser -- checks the trial
 * (`trialPlacement`), the problem predicate (`showsUnmendableProblem`) and the
 * call node's completeness against the default-mode parser (the section
 * "Open-End Parsing" of `docs/devs/call-spec-matching.md`).
 *
 * Single calls: the subjects and prefixes the picker suites ask
 * (`grammar.allowedNext`), with their plans: the generated trees of one to
 * three nodes, the sampled trees, the named call specs, the hand-worked cases
 * and core's production actions, as `tile-suggestions-grammar.spec.ts` asks
 * them, and every usage corpus action over its own alphabet and over a value
 * of every corpus type, as `tile-suggestions-grammar-usage-corpus.spec.ts`
 * asks it; and, in a group of their own (`limits`), the specs of
 * `LIMIT_SPECS`, which reach the limits of the open end the rules page
 * states or hold a lone word the open end must not keep a match around. At
 * every prefix P of argument tiles after the call's tile, the side
 * being `[call, ...P]`, three columns are asked:
 *
 * - TAKES, per symbol t of the alphabet. The trial says t is taken when the
 *   argument that starts at t is the call's, the tree shows no problem no
 *   placed tile mends, and a value fills an argument that takes its type
 *   (`grammar.fitsArgument`). The parser takes t as the picker comparison asks
 *   it (`grammar.parserTakesNext`): some legal sequence that extends P and t
 *   within the kit's horizon parses clean, a value filling an argument that
 *   takes its type.
 * - VIABLE. The open end shows no problem when `showsUnmendableProblem` does
 *   not hold of the open-end parse of the side. The parser has an extension
 *   when some legal sequence that extends P within the horizon parses clean
 *   (`grammar.parsesSomeExtension`); a clean parse is legal, so the legal
 *   extensions are every candidate.
 * - COMPLETE. The default-mode tree reads P clean exactly when P parses clean.
 *   The rule: the call node's `incomplete` says whether the call matched its
 *   spec; a lone word of a parameter without `optionalValue` and the side's
 *   surplus are problems of their own. So the tree reads P clean when the
 *   call is not marked, holds no such lone word, and the side has no surplus;
 *   over the kit's alphabet, of words and single value tiles, these are the
 *   only problems a side can have.
 *
 * TAKES and VIABLE are held to two properties.
 *
 * - A problem shown is sound, with no exception: where the open end shows a
 *   problem, or the trial says t is not taken, the parser has no clean
 *   extension within the horizon.
 * - No problem is complete on every live spec: where the open end shows no
 *   problem, or the trial says t is taken, the parser has a clean extension.
 *   The kit's horizon bounds the completions the rules allow, and where
 *   ordered matching stops short the parser's shortest clean completion is
 *   longer; so a question that disagrees within the horizon, and only such a
 *   question, is asked again over the parser's own reach (`parserReach`):
 *   every sequence over the alphabet, legal or not, up to `kWider` tiles past
 *   the horizon. The bound is far enough: every such question gets the same
 *   answer at `kWiderCheck` tiles past it, which a test asserts. A question
 *   left open after that lies on a dead spec: one for which no sequence of
 *   up to `kWiderCheck` tiles past the horizon parses clean, found by that
 *   search with the parser, never by the shape of the spec. On a dead spec the
 *   dead end is the call's own tile; the open end answers for the tiles placed
 *   and says nothing of whether a spec can be completed at all. A question
 *   left open on a live spec is counted in a column of its own, `openOnLive`:
 *   the limits of the open end the rules page states ("Open-End Parsing": a
 *   repeat below its `min` in a bag item whose match went on past it, a
 *   nested call whose repeat takes every tile the call around it still
 *   needs). Only the `limits` group and the keeping pairs of the nested sides
 *   may fill it; a test asserts every other group leaves it empty.
 *
 * Nested sides: for every pair of one-node generated trees, and for the pairs
 * of `KEEPING_PAIRS`, whose specs keep attempts at the open end (one-node
 * specs never do), a head call O and an inline sensor I of the other spec,
 * the inner spec's words shared with the head's or renamed apart
 * (`grammar.withWordPrefix`). O is an actuator heading the side, and, for
 * the keeping pairs, also an inline sensor under a prefix operator. Every
 * side of up to `kNestedPrefix` symbols (`kNestedPrefixUnderOperator` under
 * the operator) over the group's side alphabet (`grammar.sideAlphabet`: the
 * words, the values, I's tile and both parentheses, so I stands in O's
 * argument values, alone or in groups) is a prefix. VIABLE and TAKES are asked
 * as above over sides that extend the prefix by up to `kNestedDepth` symbols
 * (`kOneNodeDepth` for the one-node pairs), every sequence tried: TAKES names
 * the call, so the parser takes t when a clean extension has the argument
 * that starts at t in the call whose tile the trial names (in any call when
 * the trial says t is not taken). A value counts whatever its type there. The
 * wider search of a question that disagrees there tries only the extensions
 * whose open-end parse shows no problem, `kWider` and `kWiderCheck` symbols
 * past that depth: a clean side it finds settles the question, and one it
 * does not find leaves the question open. Dead groups are found as dead specs
 * are, every sequence tried.
 *
 * Every run pins its counts: the questions asked, those the wider search
 * settles, the dead specs or groups met, the questions on them, and the
 * questions left open on a live spec or group. No entry is listed.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment, List } from "@wendoo/core";
import type { BrainServices, IBrainActionTileDef, IBrainTileDef } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { type Expr, parseBrainTiles, parseBrainTilesOpenEnd } from "@wendoo/core/brain/compiler";
import {
  type __test__CatalogAction,
  type __test__GrammarHarness,
  type __test__GrammarSymbol,
  type __test__ParserOutcome,
  type __test__PickerPlan,
  type __test__PickerSubject,
  type __test__SideSymbol,
  __test__usageCorpus as corpus,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";
import { showsUnmendableProblem, trialPlacement } from "@wendoo/core/brain/language-service";
import { BrainTileOperatorDef } from "@wendoo/core/brain/tiles";
import {
  type BrainActionCallSpec,
  bag,
  choice,
  findPresenceSlotId,
  optional,
  repeated,
  seq,
} from "@wendoo/core/runtime";

import { NAMED_CALL_SPECS } from "../compiler/__fixtures__/call-spec-grammar-cases";
import { HAND_WORKED_CASES } from "./__fixtures__/tile-suggestions-grammar-hand-worked";

type GrammarSymbol = __test__GrammarSymbol;
type SideSymbol = __test__SideSymbol;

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

/** How many tiles past the horizon the wider search reaches, and the bound that shows that is far enough. */
const kWider = 3;
const kWiderCheck = 5;

/** What the run counts: subjects, prefixes, the questions of each column, and the dead specs. */
type TrialRun = {
  subjects: Record<string, number>;
  prefixes: number;
  takes: { asked: number; taken: number; widened: number; onDeadSpecs: number };
  viable: { asked: number; viable: number; widened: number; onDeadSpecs: number };
  complete: { asked: number; complete: number };
  deadSpecs: Record<string, number>;
  /** The questions left open on a live spec, by subject group: the limits of the open end. */
  openOnLive: Record<string, number>;
  disagreements: string[];
};

/** Whether `call` holds a lone word of a parameter that does not declare `optionalValue`. */
function holdsLoneWordWithoutValue(call: Expr): boolean {
  if (call.kind !== "sensor" && call.kind !== "actuator") return false;
  const slots = call.tileDef.action.callDef.argSlots;
  return call.parameters
    .toArray()
    .some(
      (slot) =>
        slot.expr.kind === "parameter" &&
        slot.expr.value === undefined &&
        findPresenceSlotId(slots, slot.slotId) === undefined
    );
}

/**
 * The parser's own reach on `subject`: whether some sequence over the
 * subject's alphabet that extends `start` by at most `depth` tiles parses
 * clean on the side `[call, ...sequence]` in the default mode and `accepts`
 * holds of its outcome. Every sequence is tried, legal or not, so the answer
 * reads the parser alone; each sequence is parsed once per subject.
 */
function parserReach(harness: __test__GrammarHarness, subject: __test__PickerSubject) {
  const outcomes = new Map<string, __test__ParserOutcome>();
  const outcomeOf = (sequence: readonly GrammarSymbol[]): __test__ParserOutcome => {
    const key = grammar.show(sequence);
    let known = outcomes.get(key);
    if (known === undefined) {
      known = harness.outcome(subject.call, sequence);
      outcomes.set(key, known);
    }
    return known;
  };
  const reaches = (
    start: readonly GrammarSymbol[],
    depth: number,
    accepts: (outcome: __test__ParserOutcome) => boolean = () => true
  ): boolean => {
    const outcome = outcomeOf(start);
    if (outcome.clean && accepts(outcome)) return true;
    return depth > 0 && subject.alphabet.some((symbol) => reaches([...start, symbol], depth - 1, accepts));
  };
  return reaches;
}

const { m, p, pv, anon, astr } = grammar;

/** A repeat with a `min` of 2 inside a bag item that goes on past it. */
const shortRepeatItem = (): BrainActionCallSpec => seq(repeated(m("A"), { min: 2 }), m("B"));

/**
 * The specs that reach the limits of the open end ("Open-End Parsing"): a
 * repeat below its `min` in a bag item that went on past it, alone in its bag
 * and beside another item, in a repetition, and in an option beside a
 * complete one; and the specs where a match the open end would keep holds, or
 * stands inside an attempt that holds, a lone word a tile follows.
 */
const LIMIT_SPECS: readonly { name: string; spec: BrainActionCallSpec }[] = [
  { name: "short repeat in a bag item, alone", spec: bag(shortRepeatItem()) },
  { name: "short repeat in a bag item, beside another item", spec: bag(shortRepeatItem(), m("C")) },
  { name: "short repeat in a bag item, in a repetition", spec: repeated(bag(shortRepeatItem())) },
  { name: "short repeat in a bag item, in an option", spec: choice(bag(shortRepeatItem()), seq(m("A"), m("B"))) },
  { name: "lone word in an option a tile follows", spec: choice(seq(p("P"), m("A"), m("B")), seq(pv("P"), m("A"))) },
  {
    name: "lone word around a waiting option",
    spec: choice(seq(p("P"), choice(seq(m("A"), m("B")))), seq(pv("P"), m("A"))),
  },
  {
    name: "lone word around a waiting optional",
    spec: choice(seq(p("P"), optional(seq(m("A"), m("B")))), seq(pv("P"), m("A"))),
  },
];

describe("the open-end parse held to the parser", () => {
  let run: TrialRun | undefined;

  const trialRun = (): TrialRun => {
    if (run) return run;
    const result: TrialRun = {
      subjects: {},
      prefixes: 0,
      takes: { asked: 0, taken: 0, widened: 0, onDeadSpecs: 0 },
      viable: { asked: 0, viable: 0, widened: 0, onDeadSpecs: 0 },
      complete: { asked: 0, complete: 0 },
      deadSpecs: {},
      openOnLive: {},
      disagreements: [],
    };
    const ask = (
      harness: __test__GrammarHarness,
      services: BrainServices,
      subject: __test__PickerSubject,
      group: string,
      plan: __test__PickerPlan
    ): void => {
      result.subjects[group] = (result.subjects[group] ?? 0) + 1;
      const { horizon, questions, viability } = grammar.allowedNext(
        subject.spec,
        subject.alphabet,
        plan,
        harness.types
      );
      const { conversions } = services.shared;
      const types = services.runtime.types;
      const reaches = parserReach(harness, subject);
      // Decided on the first question the wider search leaves open.
      let dead: boolean | undefined;
      /**
       * Hold one question to the two properties of the file header: `open` is the open end's
       * answer (no problem shown, or taken), `atHorizon` the parser's answer
       * over the kit's horizon, `wider(depth)` its reach over extensions of up
       * to `depth` tiles; `column` counts it.
       */
      const judge = (
        where: string,
        open: boolean,
        atHorizon: boolean,
        wider: (depth: number) => boolean,
        column: TrialRun["takes"] | TrialRun["viable"]
      ): boolean => {
        if (!open && atHorizon) result.disagreements.push(`${where} | unsound: the parser has a clean extension`);
        if (!open || atHorizon) return atHorizon;
        const settled = wider(horizon + kWider);
        if (settled !== wider(horizon + kWiderCheck)) result.disagreements.push(`${where} | the wider bound is short`);
        if (settled) {
          column.widened++;
          return true;
        }
        if (dead === undefined) {
          dead = !reaches([], horizon + kWiderCheck);
          if (dead) result.deadSpecs[group] = (result.deadSpecs[group] ?? 0) + 1;
        }
        if (dead) column.onDeadSpecs++;
        else result.openOnLive[group] = (result.openOnLive[group] ?? 0) + 1;
        return false;
      };
      for (const { prefix, allowed } of questions) {
        result.prefixes++;
        const at = `${subject.label} | [${grammar.show(prefix)}]`;
        const side: IBrainTileDef[] = [subject.call, ...prefix.map(harness.tileOf)];
        const opened = parseBrainTilesOpenEnd(List.from(side), conversions, types, services.app.localizer);
        const openViable = !showsUnmendableProblem(opened.exprs, side.length);
        const viableAtHorizon = grammar.parsesSomeExtension(harness, subject.call, viability, prefix, horizon).found;
        const viableWithin = (depth: number): boolean => reaches(prefix, depth);
        result.viable.asked++;
        if (judge(`${at} | viable`, openViable, viableAtHorizon, viableWithin, result.viable)) result.viable.viable++;
        const closed = parseBrainTiles(List.from(side), conversions, types, services.app.localizer);
        const call = closed.exprs.get(0);
        const treeClean =
          closed.exprs.size() === 1 &&
          (call.kind === "sensor" || call.kind === "actuator") &&
          call.incomplete !== true &&
          !holdsLoneWordWithoutValue(call);
        const clean = closed.diags.size() === 0;
        result.complete.asked++;
        if (clean) result.complete.complete++;
        if (treeClean !== clean) {
          result.disagreements.push(`${at} | complete | tree ${treeClean}, parser ${clean}`);
        }
        for (const symbol of subject.alphabet) {
          const trial = trialPlacement(List.from(side), harness.tileOf(symbol), conversions, types);
          const fits = grammar.fitsArgument(harness, services, symbol, grammar.slotSpec(subject.call, trial.slotId));
          const trialTakes = trial.call === 0 && !trial.holdsProblem && fits;
          const taken = grammar.parserTakesNext(
            harness,
            services,
            subject,
            viability,
            horizon,
            prefix,
            symbol,
            allowed
          );
          const fill = grammar.fillIndexOf(prefix, symbol);
          const fitsFill = (outcome: __test__ParserOutcome): boolean =>
            grammar.fitsArgument(
              harness,
              services,
              symbol,
              grammar.slotSpec(subject.call, outcome.fills.find(([index]) => index === fill)?.[1])
            );
          const takesWithin = (depth: number): boolean => reaches([...prefix, symbol], depth, fitsFill);
          result.takes.asked++;
          if (judge(`${at} | takes ${symbol.name}`, trialTakes, taken.takes, takesWithin, result.takes)) {
            result.takes.taken++;
          }
        }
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
    for (const tree of grammar.enumerateTrees(1, 3, grammar.typedLeafKinds)) {
      const subject = grammar.pickerSubject(harness, services, tree.spec, grammar.printSpec(tree.spec));
      ask(harness, services, subject, "exhaustive", kTreePlan);
    }
    for (const [k, tree] of grammar.sampleTrees(kSampleSeed, 120, 4, 6, 0.35).entries()) {
      const subject = grammar.pickerSubject(harness, services, tree.spec, grammar.printSpec(tree.spec));
      ask(harness, services, subject, "sampled", { ...kSampledPlan, seed: kSampleSeed + k });
    }
    for (const [k, { name, spec }] of [...NAMED_CALL_SPECS, ...HAND_WORKED_CASES].entries()) {
      const subject = grammar.pickerSubject(harness, services, spec, name);
      const group = k < NAMED_CALL_SPECS.length ? "named" : "hand-worked";
      ask(harness, services, subject, group, { ...kCallPlan, seed: kSampleSeed + k });
    }
    for (const [k, action] of grammar.catalogActions(coreCatalog).entries()) {
      const subject = grammar.catalogPickerSubject(coreHarness, core, action, [coreCatalog]);
      ask(coreHarness, core, subject, "production", { ...kCallPlan, seed: kSampleSeed + k });
    }

    for (const [k, { name, spec }] of LIMIT_SPECS.entries()) {
      const subject = grammar.pickerSubject(harness, services, spec, name);
      ask(harness, services, subject, "limits", { ...kCallPlan, seed: kSampleSeed + k });
    }

    const coreIds = new Set(grammar.catalogActions(coreCatalog).map((action) => action.tile.tileId));
    const corpusServices = createWendooEnvironment({ modules: [coreModule(), corpus.module()] }).brainServices;
    const corpusCatalog = corpusServices.edit.tiles;
    const corpusHarness = grammar.createHarness(corpusServices, {
      tileOf: (symbol) => (symbol.kind === "value" ? undefined : corpusCatalog.get(symbol.tileId)),
    });
    const subjectOf = (action: __test__CatalogAction, alphabet: readonly GrammarSymbol[]) =>
      grammar.catalogPickerSubject(corpusHarness, corpusServices, { ...action, alphabet: [...alphabet] }, [
        corpusCatalog,
      ]);
    for (const action of grammar.catalogActions(corpusCatalog).filter((a) => !coreIds.has(a.tile.tileId))) {
      ask(corpusHarness, corpusServices, subjectOf(action, action.alphabet), "usage corpus own", kOwnPlan);
      const wide = [
        ...action.alphabet.filter((symbol) => symbol.kind !== "value"),
        ...corpus.valueTypes.map(grammar.valueSymbol),
      ];
      ask(corpusHarness, corpusServices, subjectOf(action, wide), "usage corpus wide", kWidePlan);
    }
    run = result;
    return result;
  };

  describe("the parser's reach finds a dead spec by search", () => {
    let services: BrainServices;
    let harness: __test__GrammarHarness;

    before(() => {
      services = __test__createBrainServices();
      harness = grammar.createHarness(services, { firstFnId: 54000 });
    });

    const reachOf = (spec: BrainActionCallSpec) => {
      const subject = grammar.pickerSubject(harness, services, spec, grammar.printSpec(spec));
      const { horizon, viability } = grammar.allowedNext(spec, subject.alphabet, kTreePlan, harness.types);
      return { subject, horizon, viability, reaches: parserReach(harness, subject) };
    };

    test("a spec the parser completes for no sequence is found dead", () => {
      // The inner repeat takes every A within the first repetition, so the
      // outer `min` is never met, however many A follow.
      const { horizon, reaches } = reachOf(repeated(repeated(m("A")), { min: 2 }));
      assert.equal(reaches([], horizon + kWiderCheck), false);
    });

    test("a live spec whose shortest clean sequence lies past the horizon is found live by the wider search", () => {
      // The inner repeat stops at two, so `A A A` meets the outer `min` in the
      // parser, where the rules complete the call with `A A` already.
      const { subject, horizon, viability, reaches } = reachOf(repeated(repeated(m("A"), { max: 2 }), { min: 2 }));
      assert.equal(grammar.parsesSomeExtension(harness, subject.call, viability, [], horizon).found, false);
      assert.equal(reaches([], horizon + kWider), true);
    });
  });

  test("the trial, the open-end parse and the call node agree with the parser at every prefix asked", () => {
    assert.deepEqual(trialRun().disagreements.slice(0, 40), []);
  });

  test("no question is left open on a live spec but in the group of the open end's limits", () => {
    assert.deepEqual(Object.keys(trialRun().openOnLive), ["limits"]);
  });

  test("the budget: subjects, prefixes, questions, the wider search, dead specs, questions left open", (t) => {
    const { subjects, prefixes, takes, viable, complete, deadSpecs, openOnLive } = trialRun();
    t.diagnostic(JSON.stringify({ subjects, prefixes, takes, viable, complete, deadSpecs, openOnLive }));
    assert.deepEqual({ subjects, prefixes, takes, viable, complete, deadSpecs, openOnLive }, EXPECTED_RUN);
  });
});

/**
 * The nested sides: the longest prefix asked with the head call heading the
 * side and with it under an operator, and how many tiles the parser's
 * extensions add.
 */
const kNestedPrefix = 2;
const kNestedPrefixUnderOperator = 1;
const kNestedDepth = 3;
const kOneNodeDepth = 2;

/** What the nested run counts: side groups by place, prefixes, the questions of each column, and dead groups. */
type NestedRun = {
  groups: Record<string, number>;
  prefixes: number;
  takes: { asked: number; taken: number; widened: number; onDeadGroups: number };
  viable: { asked: number; viable: number; widened: number; onDeadGroups: number };
  deadGroups: number;
  /** The questions left open on a live group, by kind of group: the limits of the open end. */
  openOnLive: Record<string, number>;
  disagreements: string[];
};

/**
 * Every argument of every call node in `exprs`, by the index of the tile the
 * argument starts at, to the index of its call's tile: a word or a bare value
 * at its own tile, and a parameter's value at the tile after its word.
 */
function argumentStarts(exprs: readonly Expr[]): Map<number, number> {
  const out = new Map<number, number>();
  const visit = (node: unknown): void => {
    if (node === null || typeof node !== "object") return;
    const items = (node as { toArray?: () => unknown[] }).toArray?.() ?? (Array.isArray(node) ? node : undefined);
    if (items !== undefined) {
      for (const item of items) visit(item);
      return;
    }
    const expr = node as Expr;
    if (expr.kind === "sensor" || expr.kind === "actuator") {
      for (const args of [expr.anons, expr.parameters, expr.modifiers]) {
        for (const slot of args.toArray()) {
          out.set(slot.at, expr.span.from);
          if (slot.expr.kind === "parameter" && slot.expr.value !== undefined) out.set(slot.at + 1, expr.span.from);
        }
      }
    }
    for (const [key, value] of Object.entries(node)) if (key !== "tileDef") visit(value);
  };
  visit(exprs);
  return out;
}

/**
 * Pairs of a head spec and an inner sensor's spec that keep attempts at the
 * open end, the one-node specs never doing: an optional or a choice that waits
 * for a word, a repeat with a `min` of 2, a bag item, typed options, and
 * inner attempts whose lone word a tile follows, alone or around a match that
 * waits for a word. The last pair puts a repeat
 * of `A` and a value in both calls, where the inner call takes every pair the
 * head still needs (a limit of the open end).
 */
const KEEPING_PAIRS: readonly [BrainActionCallSpec, BrainActionCallSpec][] = [
  [seq(optional(m("A")), anon()), optional(seq(m("A"), m("B")))],
  [seq(optional(m("A")), anon()), choice(seq(m("A"), m("B")), m("A"))],
  [repeated(seq(m("A"), anon()), { min: 2 }), choice(seq(m("A"), m("B")), m("A"))],
  [bag(seq(m("A"), anon()), m("C")), repeated(seq(m("A"), anon()), { min: 2 })],
  [choice(seq(anon(), m("A")), seq(astr(), m("B"))), choice(seq(anon(), m("A")), seq(astr(), m("B")))],
  [seq(anon(), pv("P"), m("A")), optional(seq(p("P"), m("A"), m("B")))],
  [seq(anon(), pv("P"), m("A")), optional(seq(p("P"), choice(seq(m("A"), m("B")))))],
  [repeated(seq(m("A"), anon()), { min: 2 }), repeated(seq(m("A"), anon()), { min: 2 })],
];

describe("the open-end parse held to the parser on nested sides", () => {
  let run: NestedRun | undefined;

  const nestedRun = (): NestedRun => {
    if (run) return run;
    const result: NestedRun = {
      groups: {},
      prefixes: 0,
      takes: { asked: 0, taken: 0, widened: 0, onDeadGroups: 0 },
      viable: { asked: 0, viable: 0, widened: 0, onDeadGroups: 0 },
      deadGroups: 0,
      openOnLive: {},
      disagreements: [],
    };
    const services = __test__createBrainServices();
    const harness = grammar.createHarness(services, { firstFnId: 53000 });
    const { conversions } = services.shared;
    const types = services.runtime.types;
    const negate = new BrainTileOperatorDef("neg", {}, services);

    /** Ask every question of one side group at one place: the tiles `start` stand before the side's symbols. */
    const ask = (
      kind: string,
      label: string,
      place: string,
      start: readonly IBrainTileDef[],
      sensor: IBrainActionTileDef,
      alphabet: readonly SideSymbol[],
      longest: number,
      depth: number
    ): void => {
      result.groups[`${kind}, ${place}`] = (result.groups[`${kind}, ${place}`] ?? 0) + 1;
      const tilesOf = (side: readonly SideSymbol[]): IBrainTileDef[] => [
        ...start,
        ...harness.sideTiles([sensor], side),
      ];
      const parses = new Map<string, { clean: boolean; starts: Map<number, number> }>();
      const parsed = (side: readonly SideSymbol[]) => {
        const key = grammar.showSide(side);
        let known = parses.get(key);
        if (known === undefined) {
          const closed = parseBrainTiles(List.from(tilesOf(side)), conversions, types, services.app.localizer);
          known = { clean: closed.diags.size() === 0, starts: argumentStarts(closed.exprs.toArray()) };
          parses.set(key, known);
        }
        return known;
      };
      // Per side, the largest depth known to hold no clean extension.
      const noneWithin = new Map<string, number>();
      /** Whether a side extending `side` by at most `depth` symbols parses clean, whatever its arguments. */
      const reachesAny = (side: readonly SideSymbol[], depth: number): boolean => {
        const key = grammar.showSide(side);
        if ((noneWithin.get(key) ?? -1) >= depth) return false;
        const found =
          parsed(side).clean || (depth > 0 && alphabet.some((symbol) => reachesAny([...side, symbol], depth - 1)));
        if (!found) noneWithin.set(key, depth);
        return found;
      };
      /** Whether a side extending `side` by at most `depth` symbols parses clean and `accepts` its argument starts. */
      const reaches = (
        side: readonly SideSymbol[],
        depth: number,
        accepts: (starts: Map<number, number>) => boolean = () => true
      ): boolean => {
        if (!reachesAny(side, depth)) return false;
        const known = parsed(side);
        if (known.clean && accepts(known.starts)) return true;
        return depth > 0 && alphabet.some((symbol) => reaches([...side, symbol], depth - 1, accepts));
      };
      const openProblems = new Map<string, boolean>();
      /** Whether the open-end parse of `side` shows a problem no placed tile mends. */
      const showsProblem = (side: readonly SideSymbol[]): boolean => {
        const key = grammar.showSide(side);
        let known = openProblems.get(key);
        if (known === undefined) {
          const tiles = tilesOf(side);
          const opened = parseBrainTilesOpenEnd(List.from(tiles), conversions, types, services.app.localizer);
          known = showsUnmendableProblem(opened.exprs, tiles.length);
          openProblems.set(key, known);
        }
        return known;
      };
      /**
       * The wider search: whether a side extending `side` by at most `depth`
       * symbols parses clean and `accepts` its argument starts, trying only
       * the extensions whose open-end parse shows no problem. A hit is a
       * clean side, so it settles the question; a miss proves nothing.
       */
      const reachesAlongOpenEnd = (
        side: readonly SideSymbol[],
        depth: number,
        accepts: (starts: Map<number, number>) => boolean
      ): boolean => {
        const known = parsed(side);
        if (known.clean && accepts(known.starts)) return true;
        if (depth === 0) return false;
        return alphabet.some((symbol) => {
          const next = [...side, symbol];
          return !showsProblem(next) && reachesAlongOpenEnd(next, depth - 1, accepts);
        });
      };
      let dead: boolean | undefined;
      /**
       * Hold one question to the two properties of the file header: `open` is
       * the open end's answer (no problem shown, or taken); the parser's
       * extensions start at `from` and must parse clean with `accepts` holding.
       */
      const judge = (
        where: string,
        open: boolean,
        from: readonly SideSymbol[],
        accepts: (starts: Map<number, number>) => boolean,
        column: NestedRun["takes"] | NestedRun["viable"]
      ): boolean => {
        const atDepth = reaches(from, depth, accepts);
        if (!open && atDepth) result.disagreements.push(`${where} | unsound: the parser has a clean extension`);
        if (!open || atDepth) return atDepth;
        const settled = reachesAlongOpenEnd(from, depth + kWider, accepts);
        if (settled !== reachesAlongOpenEnd(from, depth + kWiderCheck, accepts)) {
          result.disagreements.push(`${where} | the wider bound is short`);
        }
        if (settled) {
          column.widened++;
          return true;
        }
        if (dead === undefined) {
          dead = !reaches([], depth + kWiderCheck);
          if (dead) result.deadGroups++;
        }
        if (dead) column.onDeadGroups++;
        else result.openOnLive[kind] = (result.openOnLive[kind] ?? 0) + 1;
        return false;
      };
      for (const prefix of grammar.enumerateSequences(alphabet as never, longest) as SideSymbol[][]) {
        result.prefixes++;
        const at = `${label} | ${place} | [${grammar.showSide(prefix)}]`;
        const side = tilesOf(prefix);
        const opened = parseBrainTilesOpenEnd(List.from(side), conversions, types, services.app.localizer);
        result.viable.asked++;
        const open = !showsUnmendableProblem(opened.exprs, side.length);
        if (judge(`${at} | viable`, open, prefix, () => true, result.viable)) result.viable.viable++;
        for (const symbol of alphabet) {
          const [candidate] = harness.sideTiles([sensor], [symbol]);
          const trial = trialPlacement(List.from(side), candidate, conversions, types);
          const trialTakes = trial.call !== undefined && !trial.holdsProblem;
          // Taken by the call the trial names, or by any call where it names none.
          const byCall = (starts: Map<number, number>): boolean =>
            trialTakes ? starts.get(side.length) === trial.call : starts.has(side.length);
          result.takes.asked++;
          const where = `${at} | takes ${symbol.name} (trial: call ${trial.call}, problem ${trial.holdsProblem})`;
          if (judge(where, trialTakes, [...prefix, symbol], byCall, result.takes)) result.takes.taken++;
        }
      }
    };

    /** Ask one pair of specs, the inner one's words shared with the head's and renamed apart. */
    const askPair = (kind: string, head: BrainActionCallSpec, inner: BrainActionCallSpec, underOperator: boolean) => {
      for (const own of [inner, grammar.withWordPrefix(inner, "i")]) {
        const label = `O: ${grammar.printSpec(head)} ; I: ${grammar.printSpec(own)}`;
        if (seen.has(label)) continue;
        seen.add(label);
        const sensor = harness.mkSensor(own, true);
        const alphabet = grammar.sideAlphabet([head, own], ["I"]);
        const depth = kind === "one-node" ? kOneNodeDepth : kNestedDepth;
        ask(kind, label, "argument value", [harness.mkCall(head)], sensor, alphabet, kNestedPrefix, depth);
        if (!underOperator) continue;
        const operand = [negate, harness.mkSensor(head, true)];
        ask(kind, label, "under an operator", operand, sensor, alphabet, kNestedPrefixUnderOperator, depth);
      }
    };
    const seen = new Set<string>();
    const single = grammar.enumerateTrees(1, 1, grammar.typedLeafKinds).map((tree) => tree.spec);
    for (const head of single) for (const inner of single) askPair("one-node", head, inner, false);
    for (const [head, inner] of KEEPING_PAIRS) askPair("keeping", head, inner, true);
    run = result;
    return result;
  };

  test("the trial and the open-end parse agree with the parser at every nested prefix asked", () => {
    assert.deepEqual(nestedRun().disagreements.slice(0, 40), []);
  });

  test("no question is left open on a live group of one-node specs", () => {
    assert.equal(nestedRun().openOnLive["one-node"], undefined);
  });

  test("the budget: side groups, prefixes, questions, the wider search, dead groups, questions left open", (t) => {
    const { groups, prefixes, takes, viable, deadGroups, openOnLive } = nestedRun();
    t.diagnostic(JSON.stringify({ groups, prefixes, takes, viable, deadGroups, openOnLive }));
    assert.deepEqual({ groups, prefixes, takes, viable, deadGroups, openOnLive }, EXPECTED_NESTED_RUN);
  });
});

/** The counts the nested `budget` test pins. */
const EXPECTED_NESTED_RUN = {
  groups: { "one-node, argument value": 135, "keeping, argument value": 16, "keeping, under an operator": 16 },
  prefixes: 6030,
  takes: { asked: 35448, taken: 1055, widened: 76, onDeadGroups: 0 },
  viable: { asked: 6030, viable: 990, widened: 94, onDeadGroups: 0 },
  deadGroups: 0,
  openOnLive: { keeping: 4 },
};

/** The counts `the budget` test pins: measured on these plans; a change to either moves them. */
const EXPECTED_RUN = {
  subjects: {
    exhaustive: 873,
    sampled: 120,
    named: 89,
    "hand-worked": 4,
    production: 7,
    limits: 7,
    "usage corpus own": 44,
    "usage corpus wide": 44,
  },
  prefixes: 8643,
  takes: { asked: 56131, taken: 16662, widened: 6, onDeadSpecs: 150 },
  viable: { asked: 8643, viable: 8440, widened: 23, onDeadSpecs: 98 },
  complete: { asked: 8643, complete: 6296 },
  deadSpecs: { exhaustive: 16, sampled: 1 },
  openOnLive: { limits: 10 },
};

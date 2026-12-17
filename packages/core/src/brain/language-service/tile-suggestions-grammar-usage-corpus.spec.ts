/**
 * The tile picker held to the call-spec grammar on the usage corpus -- checks
 * `suggestTiles` against the reference matcher of
 * `@wendoo/core/brain/compiler/__test__` and the parser (the section "The Tile
 * Picker Against the Rules" of `docs/devs/call-spec-matching.md`) on every
 * action the usage corpus (`__test__usageCorpus`) registers beside core's
 * module, discovered from the catalog: the environment's actions less those a
 * core-only environment registers. The catalog holds none of core's value
 * shapers (`__test__removeCoreValueShapers`).
 *
 * Each action is asked twice with `grammar.comparePicker`, placed as its real
 * tile on the side its kind places it on and offered from the environment's
 * catalog: over its own alphabet (its words, a value of each type its
 * anonymous arguments take, and one of a type they do not) under `kOwnPlan`,
 * and over its words and a value of every corpus type under `kWidePlan`. Both
 * plans decide viability over the tight horizon (`grammar.tightHorizon`); a
 * mechanics test shows it gives the answers the full bound gives wherever the
 * full bound fits the budget. An entry both passes give counts once.
 *
 * Every entry is classed as `grammar.pickerClass` classes it. An `inherited`
 * entry (the picker agrees with the parser where the parser stops short) is
 * pinned per action under the action's features, and only an action with a
 * feature has one. A `picker-alone` or `against-parser` entry falls in one of
 * two classes. It lies outside the comparison's model when a refinement of
 * `OUTSIDE_MODEL` holds: the picker refines a struct value by its accessors;
 * after a value that ends the prefix and fills an argument it fits by no
 * conversion it offers only the value's readers, or nothing; and it offers
 * nothing after such a value once a later tile of the call follows. The
 * comparison instead counts a value only by its own type or a registered
 * conversion and leaves the type of a value it fills to type checking. Two
 * mechanics tests hold `waiting-value` to its claim: at each prefix it
 * explains the picker offers only accessors and infix operators, or nothing,
 * and type checking reports the last value as a mismatch. Two hold
 * `closed-value` to its claim: at each prefix it explains the picker offers
 * nothing, and type checking reports a closed value it names as a mismatch.
 * Otherwise it lies on a limit of the open end the picker reads, classed by the
 * first of the shared `CAUSES` (`__fixtures__/tile-suggestions-grammar-causes.ts`)
 * whose test holds; an entry no cause explains is a picker defect. `SMALLEST` holds the smallest entry of each cause and refinement with
 * what a user sees. Every entry is in
 * `__fixtures__/tile-suggestions-grammar-usage-corpus.txt`, which holds per
 * cause or refinement and action, and per action for the inherited ones, the
 * count of its entries by kind and a hash of its sorted entries
 * (`grammar.compareGroupFixture`). Run the spec with
 * `WENDOO_REGENERATE_GOLDENS=1` to rewrite it; the run then writes every entry
 * to `__fixtures__/tile-suggestions-grammar-usage-corpus.listing.tmp`, a path
 * git ignores.
 *
 * The hand-worked offers at the end are computed from the rules page, not read
 * off the picker; where the picker differs from one, the difference is listed
 * in `HAND_WORKED_DIFFERENCES` with its cause.
 */

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment } from "@wendoo/core";
import type { BrainServices, IBrainTileDef, ITileCatalog } from "@wendoo/core/brain";
import { __test__removeCoreValueShapers } from "@wendoo/core/brain/__test__";
import {
  type __test__CatalogAction,
  type __test__GrammarHarness,
  type __test__GrammarSymbol,
  type __test__PickerPlan,
  type __test__PickerSubject,
  type __test__Viability,
  __test__usageCorpus as corpus,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";
import type { BrainTileOperatorDef } from "@wendoo/core/brain/tiles";
import type { StructTypeDef } from "@wendoo/core/runtime";
import { CAUSES, type Cause, type Question, questionOf } from "./__fixtures__/tile-suggestions-grammar-causes";

type GrammarSymbol = __test__GrammarSymbol;

const kFixturePath = resolve(__dirname, "__fixtures__", "tile-suggestions-grammar-usage-corpus.txt");
const kListingPath = resolve(__dirname, "__fixtures__", "tile-suggestions-grammar-usage-corpus.listing.tmp");
const kRegenerateVariable = "WENDOO_REGENERATE_GOLDENS";
const kFixtureOptions = {
  kindOf: (entry: string): string => entry.split(" | ").slice(1, 3).join(" "),
  cap: 40,
  regenerate: `${kRegenerateVariable}=1 npx tsx --tsconfig tsconfig.node.json --test src/brain/language-service/tile-suggestions-grammar-usage-corpus.spec.ts`,
};

/** The plans of the two passes: the own alphabet to prefixes of three tiles, every corpus type to two. */
const kOwnPlan: __test__PickerPlan = {
  budget: 40000,
  maxPrefix: 3,
  seed: 20261207,
  samples: 4,
  sampleMin: 5,
  sampleMax: 8,
  tightHorizon: true,
};
const kWidePlan: __test__PickerPlan = { ...kOwnPlan, maxPrefix: 2, samples: 0 };

/** The corpus value types that are not structs: core's value types and the enum. */
const kNotStruct: readonly string[] = ["number", "string", "boolean", "buffer", "Phase"];

/** Whether `symbol` is a value of a corpus struct type. */
const isStructValue = (symbol: GrammarSymbol | undefined): boolean =>
  symbol?.kind === "value" && symbol.valueType !== undefined && !kNotStruct.includes(symbol.valueType);

/**
 * The services of the run, which the suite installs before it classes an
 * entry; the causes and refinements below are judged with them.
 */
let causeServices: BrainServices;

/** The viability of each picker subject's prefixes, made on first use. */
const viabilities = new Map<__test__PickerSubject, __test__Viability>();

/**
 * Whether the rules allow a value of the type named `type` after the prefix of
 * `q`, filled into an argument that takes its type itself or by a registered
 * conversion (`grammar.valueFits`), within the tight horizon.
 */
function acceptsTypeAt(q: Question, type: string): boolean {
  const { subject, harness, prefix } = q;
  let viability = viabilities.get(subject);
  if (viability === undefined) {
    viability = grammar.createViability(subject.spec, subject.alphabet, harness.types);
    viabilities.set(subject, viability);
  }
  const value = grammar.valueSymbol(type);
  const at = prefix[prefix.length - 1]?.kind === "param" ? prefix.length - 1 : prefix.length;
  for (const sequence of viability.extensions([...prefix, value], grammar.tightHorizon(subject.spec))) {
    const verdict = grammar.referenceVerdict(subject.spec, sequence, harness.types);
    const whole = verdict.legal || (verdict.firstUnconsumed === sequence.length && !verdict.incomplete);
    const fills = verdict.bindings.some((binding) => {
      const arg = binding.fills.find(([index]) => index === at)?.[2];
      return arg !== undefined && grammar.valueFits(q.harness, causeServices, arg, value);
    });
    if (whole && fills) return true;
  }
  return false;
}

/** The names of the types of the fields of the struct type named `type`. */
function fieldTypes(type: string): string[] {
  const def = causeServices.runtime.types.get(corpus.typeIdOf(type)) as StructTypeDef;
  return def.fields
    .toArray()
    .map((field) => field.typeId.slice(field.typeId.indexOf("<") + 1, field.typeId.lastIndexOf(">")));
}

/**
 * The index in the prefix of `q` of each closed value that fits its argument
 * by no conversion and so explains `q` (`grammar.closedValuesExcusing`).
 */
const closedUnfittingValues = (q: Question): number[] =>
  grammar.closedValuesExcusing(q.harness, causeServices, q.subject, q);

/**
 * The refinements outside the comparison's model: the picker refines a struct
 * value by the accessors that read its fields, offers only the readers of an
 * open value its argument does not take, and offers nothing after a closed
 * value its argument does not take, as its own rules say
 * (`tile-suggestions.instructions.md`), where the comparison counts a value
 * only by its own type or a registered conversion and leaves the type of a
 * value it fills to type checking. An entry one of them explains is no picker
 * defect; tried before every cause. No entry holds both: `waiting-value`
 * holds where the prefix's only unfitting value is its last tile,
 * `closed-value` where a later tile follows one.
 */
const OUTSIDE_MODEL: readonly Cause[] = [
  {
    id: "waiting-value",
    why: "A value, struct or not, that ends the prefix and fills an argument taking neither its type nor one a registered conversion reaches waits for a reader (invariants 6 and 19 of `tile-suggestions.instructions.md`): the picker offers only the accessors of its type and the infix operators that read it to a type the argument takes, or nothing where none does, so it withholds the call's words and values and reads the call incomplete. The comparison fills the value into the argument and leaves its type to type checking, so it reads the call complete and its other arguments open.",
    holds: (q) => grammar.waitingValueExcusing(q.harness, causeServices, q.subject, q) !== undefined,
    listed: [],
  },
  {
    id: "closed-value",
    why: "A value, struct or not, that fills an argument taking neither its type nor one a registered conversion reaches, and that a later tile of the call follows, is a problem the typing rule shows and no placed tile mends (invariant 23 of `tile-suggestions.instructions.md`): the picker offers nothing there, so it withholds every tile and reads the call incomplete. The comparison fills the value into the argument and leaves its type to type checking, so it reads the call's other arguments open and the call complete.",
    holds: (q) => closedUnfittingValues(q).length > 0,
    listed: [],
  },
  {
    id: "accessor-offer",
    why: "The picker offers a struct value that no argument the call takes there fits by its own type, because an accessor reads a field of the struct whose type such an argument fits (invariant 11 of `tile-suggestions.instructions.md`); the comparison counts a value only by its own type or one a registered conversion reaches, so it reads the offer against the rules alone (`picker-alone`), or against the rules where the parser turns the struct away by its own type (`against-parser`).",
    holds: (q) =>
      (q.cls === "picker-alone" || q.cls === "against-parser") &&
      q.doing === "offers" &&
      isStructValue(q.next) &&
      fieldTypes(q.next?.valueType ?? "").some((type) => acceptsTypeAt(q, type)),
    listed: [],
  },
];

/** The id of the first cause of `CAUSES` whose test holds for `question`, or `unexplained`. */
function corpusCauseOf(question: Question): string {
  return CAUSES.find((cause) => cause.holds(question))?.id ?? "unexplained";
}

/** The id of the first refinement of `OUTSIDE_MODEL` whose test holds for `question`, or undefined. */
const refinementOf = (question: Question): string | undefined =>
  OUTSIDE_MODEL.find((refinement) => refinement.holds(question))?.id;

/**
 * The smallest entry of each cause and each refinement outside the model the
 * corpus shows (shortest, then by text), with what a user sees. The list is
 * exact: a cause or refinement the run does not show, or whose smallest entry
 * differs, fails.
 */
const SMALLEST: readonly { cause: string; entry: string; sees: string }[] = [
  {
    cause: "accessor-offer",
    entry: "tile.actuator->corpus.beep | picker-alone | offers | [] | <Plan>",
    sees: "After `beep` the picker offers a Plan value, which no argument takes; placed, it is a type mismatch unless an accessor follows.",
  },
  {
    cause: "closed-value",
    entry: "tile.actuator->corpus.show | picker-alone | incomplete | [1 1]",
    sees: "After `show 1 1` the picker offers nothing, no closing parenthesis inside a group included: the first number fills a Glyph argument, which takes no number and which no conversion from a number reaches, and the second ends that value, so type checking reports a mismatch no tile placed at the end mends.",
  },
  {
    cause: "waiting-value",
    entry: "tile.actuator->corpus.aim | picker-alone | incomplete | [1]",
    sees: "After `aim 1` the picker offers nothing, no closing parenthesis inside a group included: the number fills the Spot argument, which takes no number and which no conversion from a number reaches, and no accessor or operator reads a number to a Spot; the call parses complete and type checking reports the mismatch.",
  },
];

/** The entry order: shortest first, then by text. */
const bySize = (a: string, b: string): number => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);

/** What the run gives for one action. */
type ActionRun = {
  action: __test__CatalogAction;
  features: string[];
  prefixLengths: [number, number];
  prefixes: number;
  defects: { entry: string; cause: string }[];
  outsideModel: { entry: string; cause: string }[];
  inherited: string[];
  /** Each prefix of an entry `closed-value` explains, once per pass, with its subject and the closed unfitting values. */
  closedValuePrefixes: { subject: __test__PickerSubject; prefix: GrammarSymbol[]; closed: number[] }[];
  /** Each prefix of an entry `waiting-value` explains, once per pass, with its subject. */
  waitingValuePrefixes: { subject: __test__PickerSubject; prefix: GrammarSymbol[] }[];
};

/** The header of the fixture and of its listing. */
const kFixtureHeader = [
  "Disagreements of the tile picker with the call-spec rules and the parser on",
  "the usage corpus actions, one line per cause and action as `cause: <cause> |",
  "<tile id> | <count by kind> | <hash of the sorted entries>`, and per action",
  "for the disagreements the parser shares as `inherited, features: <features>",
  "| <tile id> | ...`, and per refinement outside the comparison's model and",
  "action as `outside the model: <refinement> | <tile id> | ...`; a kind is the",
  "class and what the picker does, and an entry reads `<tile id> | <class> |",
  "<what the picker does> | [<prefix>] | <tile>`.",
  "`tile-suggestions-grammar-usage-corpus.spec.ts` compares this file exactly;",
  `run it with ${kRegenerateVariable}=1 to rewrite it and the full listing`,
  "beside it.",
];

/** The fixture groups of `runs`: per cause and action, per refinement outside the model and action, and per action for the inherited entries. */
function fixtureGroups(runs: readonly ActionRun[]) {
  const groups: { key: string; header: string; entries: string[] }[] = [];
  for (const run of runs) {
    const key = run.action.tile.tileId;
    for (const cause of new Set(run.defects.map((d) => d.cause))) {
      const entries = run.defects.filter((d) => d.cause === cause).map((d) => d.entry);
      groups.push({ key, header: `cause: ${cause}`, entries });
    }
    for (const refinement of new Set(run.outsideModel.map((d) => d.cause))) {
      const entries = run.outsideModel.filter((d) => d.cause === refinement).map((d) => d.entry);
      groups.push({ key, header: `outside the model: ${refinement}`, entries });
    }
    groups.push({ key, header: `inherited, features: ${run.features.join(", ")}`, entries: run.inherited });
  }
  return groups;
}

/** The symbols of an action's wide alphabet: its words, and a value of every corpus type. */
const wideAlphabet = (action: __test__CatalogAction): GrammarSymbol[] => [
  ...action.alphabet.filter((symbol) => symbol.kind !== "value"),
  ...corpus.valueTypes.map(grammar.valueSymbol),
];

/** The words of the corpus actions the hand-worked offers use. */
const w = (word: string): string => `${corpus.prefix}${word}`;

/**
 * The offers worked out by hand from the rules page: on action `key`, over the
 * symbols of `alphabet`, at the end of `prefix`, the rules allow exactly
 * `offered` next and read the call complete or not.
 */
const HAND_WORKED: readonly {
  key: string;
  alphabet: readonly string[];
  prefix: string;
  offered: readonly string[];
  complete: boolean;
  why: string;
}[] = [
  {
    key: "score",
    alphabet: ["1", "<Seat>"],
    prefix: "",
    offered: ["1", "<Seat>"],
    complete: true,
    why: "both values of the one-option choice around a bag",
  },
  {
    key: "score",
    alphabet: ["1", "<Seat>"],
    prefix: "1",
    offered: ["<Seat>"],
    complete: true,
    why: "a number fills only the number argument, so a second number is not allowed and a Seat is",
  },
  {
    key: "score",
    alphabet: ["1", "<Seat>"],
    prefix: "<Seat>",
    offered: ["1"],
    complete: true,
    why: "in the other order a second Seat is not allowed and a number is",
  },
  {
    key: "score",
    alphabet: ["1", "<Seat>"],
    prefix: "1 <Seat>",
    offered: [],
    complete: true,
    why: "with both arguments filled nothing more is allowed",
  },
  {
    key: "send",
    alphabet: corpus.valueTypes.map((type) => grammar.valueSymbol(type).name),
    prefix: "",
    offered: ["1", '"s"', "yes", "<buffer>", "<Spot>", "<Phase>"],
    complete: true,
    why: "a value of each of the four types, and those one registered conversion takes to one of them",
  },
  {
    key: "send",
    alphabet: corpus.valueTypes.map((type) => grammar.valueSymbol(type).name),
    prefix: "1",
    offered: [],
    complete: true,
    why: "after its value the four-type choice takes nothing more",
  },
  {
    key: "send",
    alphabet: corpus.valueTypes.map((type) => grammar.valueSymbol(type).name),
    prefix: "<Spot>",
    offered: [],
    complete: true,
    why: "after a converted value the four-type choice takes nothing more",
  },
  {
    key: "dash",
    alphabet: ["1", w("slowly"), w("speed"), w("far"), w("near")],
    prefix: "",
    offered: ["1", w("slowly"), w("speed"), w("near")],
    complete: false,
    why: "the else word before the condition's word, the then word not; the else branch needs its word",
  },
  {
    key: "dash",
    alphabet: ["1", w("slowly"), w("speed"), w("far"), w("near")],
    prefix: w("slowly"),
    offered: ["1", w("slowly"), w("far")],
    complete: false,
    why: "after the condition's word the then word, not the else word nor the choice's other option",
  },
  {
    key: "dash",
    alphabet: ["1", w("slowly"), w("speed"), w("far"), w("near")],
    prefix: w("near"),
    offered: ["1", w("slowly"), w("speed")],
    complete: true,
    why: "the else branch taken is kept: the then word is not allowed after the condition's word follows",
  },
  {
    key: "dash",
    alphabet: ["1", w("slowly"), w("speed"), w("far"), w("near")],
    prefix: `${w("slowly")} ${w("far")}`,
    offered: ["1", w("slowly")],
    complete: true,
    why: "the then branch taken is kept, and the repeated rate word continues after it",
  },
  {
    key: "roll",
    alphabet: [w("slowly"), w("quickly"), w("forward"), w("backward")],
    prefix: w("slowly"),
    offered: [w("slowly"), w("forward"), w("backward")],
    complete: true,
    why: "after one rate word the same word again, not the other rate word",
  },
  {
    key: "roll",
    alphabet: [w("slowly"), w("quickly"), w("forward"), w("backward")],
    prefix: `${w("slowly")} ${w("slowly")} ${w("slowly")}`,
    offered: [w("forward"), w("backward")],
    complete: true,
    why: "a rate word repeats at most three times",
  },
  {
    key: "glide",
    alphabet: [w("slowly"), w("quickly"), w("speed")],
    prefix: w("slowly"),
    offered: [w("slowly")],
    complete: true,
    why: "after one rate word neither the other rate word nor the parameter alternative of the choice",
  },
  {
    key: "show",
    alphabet: ["<Glyph>", w("duration"), w("immediately"), w("background"), "1"],
    prefix: `<Glyph> ${w("duration")} 1`,
    offered: ["<Glyph>", w("immediately"), w("background")],
    complete: true,
    why: "the repeated picture continues after a parameter's value, and a bare number fits no argument",
  },
  {
    key: "show",
    alphabet: ["<Glyph>", w("duration"), w("immediately"), w("background"), "1"],
    prefix: `${w("duration")} 1`,
    offered: ["<Glyph>", w("immediately"), w("background")],
    complete: true,
    why: "the repeated picture starts after a parameter's value",
  },
];

/** The listed differences of the picker from a hand-worked offer, each with its cause or its refinement outside the model. */
const HAND_WORKED_DIFFERENCES: readonly { key: string; prefix: string; differences: string[]; cause: string }[] = [
  { key: "score", prefix: "<Seat>", differences: ["+<Seat>"], cause: "accessor-offer" },
  {
    key: "send",
    prefix: "",
    differences: ["+<Chime>", "+<Flash>", "+<Glyph>", "+<Melody>", "+<Offset>", "+<Piece>", "+<Plan>", "+<Seat>"],
    cause: "accessor-offer",
  },
];

describe("the tile picker held to the call-spec grammar on the usage corpus", () => {
  let services: BrainServices;
  let harness: __test__GrammarHarness;
  let catalog: ITileCatalog;
  let actions: __test__CatalogAction[];
  let runs: ActionRun[];

  /** The picker subject of `action` over `alphabet`. */
  const subjectOf = (action: __test__CatalogAction, alphabet: readonly GrammarSymbol[]): __test__PickerSubject =>
    grammar.catalogPickerSubject(harness, services, { ...action, alphabet: [...alphabet] }, [catalog]);

  before(() => {
    const coreIds = new Set(
      grammar
        .catalogActions(createWendooEnvironment({ modules: [coreModule()] }).brainServices.edit.tiles)
        .map((action) => action.tile.tileId)
    );
    services = __test__removeCoreValueShapers(
      createWendooEnvironment({ modules: [coreModule(), corpus.module()] }).brainServices
    );
    causeServices = services;
    catalog = services.edit.tiles;
    harness = grammar.createHarness(services, {
      tileOf: (symbol): IBrainTileDef | undefined => (symbol.kind === "value" ? undefined : catalog.get(symbol.tileId)),
    });
    actions = grammar.catalogActions(catalog).filter((action) => !coreIds.has(action.tile.tileId));
    runs = actions.map((action) => {
      const seen = new Set<string>();
      const run: ActionRun = {
        action,
        features: grammar.specFeatures(action.spec),
        prefixLengths: [0, 0],
        prefixes: 0,
        defects: [],
        outsideModel: [],
        inherited: [],
        closedValuePrefixes: [],
        waitingValuePrefixes: [],
      };
      const passes = [
        [action.alphabet, kOwnPlan],
        [wideAlphabet(action), kWidePlan],
      ] as const;
      for (const [k, [alphabet, plan]] of passes.entries()) {
        const subject = subjectOf(action, alphabet);
        // The open end's bound is not asked here (`askBeyondOpenEnd`): the
        // parser's wider reach over a corpus alphabet takes minutes and gigabytes
        // per pass, past this suite's budget. `tile-suggestions-grammar.spec.ts`
        // and each package's comparison pin it at zero.
        const result = grammar.comparePicker(harness, services, subject, plan);
        const closedValueSeen = new Set<string>();
        const waitingValueSeen = new Set<string>();
        run.prefixLengths[k] = result.prefixLength;
        run.prefixes += result.prefixes;
        for (const entry of result.entries) {
          if (seen.has(entry)) continue;
          seen.add(entry);
          if (entry.split(" | ")[1] === "inherited") {
            run.inherited.push(entry);
            continue;
          }
          const question = questionOf(entry, subject, harness);
          const refinement = refinementOf(question);
          if (refinement !== undefined) run.outsideModel.push({ entry, cause: refinement });
          else run.defects.push({ entry, cause: corpusCauseOf(question) });
          const key = grammar.show(question.prefix);
          if (refinement === "closed-value" && !closedValueSeen.has(key)) {
            closedValueSeen.add(key);
            run.closedValuePrefixes.push({ subject, prefix: question.prefix, closed: closedUnfittingValues(question) });
          }
          if (refinement === "waiting-value" && !waitingValueSeen.has(key)) {
            waitingValueSeen.add(key);
            run.waitingValuePrefixes.push({ subject, prefix: question.prefix });
          }
        }
      }
      return run;
    });
  });

  test("every corpus action is asked at prefixes of both passes, but the listed passes the budget does not reach", (t) => {
    assert.equal(runs.length, EXPECTED_RUN.actions);
    const unasked: string[] = [];
    for (const run of runs) {
      t.diagnostic(
        `${run.action.tile.tileId}: prefix lengths ${run.prefixLengths.join(", ")}, ${run.prefixes} prefixes`
      );
      if (run.prefixLengths[0] < 0) unasked.push(`${run.action.tile.tileId} own`);
      if (run.prefixLengths[1] < 0) unasked.push(`${run.action.tile.tileId} wide`);
    }
    assert.deepEqual(unasked, UNASKED);
  });

  test("every entry outside the model's refinements lies on a limit of the open end", () => {
    const unexplained = runs.flatMap((run) => run.defects.filter((d) => d.cause === "unexplained").map((d) => d.entry));
    assert.deepEqual(unexplained.sort(bySize).slice(0, 20), [], "an entry no limit's test explains: a picker defect");
  });

  test("the smallest entry of each cause is listed with what a user sees", () => {
    const smallest = new Map<string, string>();
    const entries = runs.flatMap((run) => [...run.defects, ...run.outsideModel]);
    for (const { entry, cause } of entries.sort((a, b) => bySize(a.entry, b.entry))) {
      if (!smallest.has(cause)) smallest.set(cause, entry);
    }
    assert.deepEqual(
      [...smallest].map(([cause, entry]) => ({ cause, entry })).sort((a, b) => (a.cause < b.cause ? -1 : 1)),
      SMALLEST.map(({ cause, entry }) => ({ cause, entry })).sort((a, b) => (a.cause < b.cause ? -1 : 1))
    );
  });

  test("only an action with a feature has an inherited disagreement", () => {
    for (const run of runs) {
      if (run.features.length === 0) assert.deepEqual(run.inherited, [], run.action.tile.tileId);
    }
  });

  test("every disagreement is the fixture's, exactly", () => {
    const groups = fixtureGroups(runs);
    if (process.env[kRegenerateVariable] === "1") {
      writeFileSync(kFixturePath, grammar.renderGroupFixture(kFixtureHeader, groups, kFixtureOptions.kindOf));
      writeFileSync(kListingPath, grammar.renderGroupListing(kFixtureHeader, groups));
    }
    const failures = grammar.compareGroupFixture(groups, readFileSync(kFixturePath, "utf8"), kFixtureOptions);
    assert.deepEqual(failures, [], failures.join("\n\n"));
  });

  test("the budget: plans and seeds give the stated counts", () => {
    // Measured on these plans; a change to either moves them.
    const perCause: Record<string, number> = {};
    for (const { cause } of runs.flatMap((run) => run.defects)) perCause[cause] = (perCause[cause] ?? 0) + 1;
    const outsideModel: Record<string, number> = {};
    for (const { cause } of runs.flatMap((run) => run.outsideModel))
      outsideModel[cause] = (outsideModel[cause] ?? 0) + 1;
    const prefixes = runs.reduce((total, run) => total + run.prefixes, 0);
    const inherited = runs.reduce((total, run) => total + run.inherited.length, 0);
    assert.deepEqual({ actions: runs.length, prefixes, perCause, outsideModel, inherited }, EXPECTED_RUN);
  });

  describe("the suite's mechanics", () => {
    test("the tight horizon gives the full bound's answers wherever the full bound fits the budget", () => {
      let compared = 0;
      for (const action of actions) {
        const full = { ...kOwnPlan, samples: 0, tightHorizon: false };
        const reach = grammar.allowedNext(action.spec, action.alphabet, full, harness.types);
        if (reach.prefixLength < 0) continue;
        const tight = { ...full, budget: Number.MAX_SAFE_INTEGER, maxPrefix: reach.prefixLength, tightHorizon: true };
        const answers = (plan: __test__PickerPlan) =>
          grammar
            .allowedNext(action.spec, action.alphabet, plan, harness.types)
            .questions.map((q) => `${grammar.show(q.prefix)} | ${[...q.allowed].sort().join(" ")} | ${q.legal}`)
            .sort();
        assert.deepEqual(answers(tight), answers(full), action.tile.tileId);
        compared++;
      }
      assert.equal(compared, kTightHorizonCompared);
    });

    test("a planted change to one entry of a group fails that group, and the regeneration path writes the file", () => {
      const groups = fixtureGroups(runs).filter((group) => group.entries.length > 0);
      const text = readFileSync(kFixturePath, "utf8");
      const changed = groups.map((group, k) =>
        k === 0 ? { ...group, entries: [...group.entries.slice(1), `${group.entries[0]} 1`] } : group
      );
      const failures = grammar.compareGroupFixture(changed, text, kFixtureOptions);
      assert.equal(failures.length, 1);
      assert.ok(failures[0].startsWith(`group ${groups[0].header} | ${groups[0].key}:`), failures[0]);
      assert.equal(grammar.renderGroupFixture(kFixtureHeader, fixtureGroups(runs), kFixtureOptions.kindOf), text);
    });

    // `waiting-value` is judged from the parser's fills and `grammar.valueFits`, never from the picker. These two
    // tests hold it to what it claims: at each prefix it explains, the picker offers only readers of the last value,
    // accessors and infix operators, or nothing, and type checking rejects that value where it stands.
    test("at every prefix `waiting-value` explains, the picker offers only accessors and infix operators, or nothing, inside an unclosed group or not", () => {
      const isReader = (tile: IBrainTileDef): boolean =>
        tile.kind === "accessor" ||
        (tile.kind === "operator" && (tile as BrainTileOperatorDef).op.parse.fixity === "infix");
      let asked = 0;
      for (const { subject, prefix } of runs.flatMap((run) => run.waitingValuePrefixes)) {
        const { alone, grouped } = grammar.pickerOffers(harness, services, subject, prefix);
        const others = [...alone, ...grouped].filter((tile) => !isReader(tile)).map((tile) => tile.tileId);
        assert.deepEqual(others, [], `${subject.label} [${grammar.show(prefix)}]`);
        asked++;
      }
      assert.equal(asked, kWaitingValuePrefixes);
    });

    test("at every prefix `waiting-value` explains, type checking reports the last value as a mismatch", () => {
      for (const { subject, prefix } of runs.flatMap((run) => run.waitingValuePrefixes)) {
        assert.ok(
          grammar.waitingValueMismatch(harness, services, subject, prefix),
          `${subject.label} [${grammar.show(prefix)}]: the last value is a mismatch`
        );
      }
    });

    // `closed-value` is judged from the parser's fills and `grammar.valueFits`, never from the picker. These two
    // tests hold it to what it claims: at each prefix it explains, the picker offers no tile at all, and type
    // checking rejects a closed value the refinement names, so no tile placed at the end makes the call valid.
    test("at every prefix `closed-value` explains, the picker offers nothing, inside an unclosed group or not", () => {
      let asked = 0;
      for (const { subject, prefix } of runs.flatMap((run) => run.closedValuePrefixes)) {
        const where = `${subject.label} [${grammar.show(prefix)}]`;
        assert.deepEqual(
          grammar.pickerOfferCounts(harness, services, subject, prefix),
          { alone: 0, grouped: 0 },
          where
        );
        asked++;
      }
      assert.equal(asked, kClosedValuePrefixes);
    });

    test("at every prefix `closed-value` explains, type checking reports a closed value it names as a mismatch", () => {
      for (const { subject, prefix, closed } of runs.flatMap((run) => run.closedValuePrefixes)) {
        assert.ok(
          grammar.closedValueMismatch(harness, services, subject, prefix, closed),
          `${subject.label} [${grammar.show(prefix)}]: a closed value it names is a mismatch`
        );
      }
    });
  });

  describe("hand-worked offers", () => {
    /** The picker's offer and completeness on `action` at `prefix`, over the symbols named in `alphabet`. */
    const offerOf = (key: string, alphabet: readonly string[], prefix: string) => {
      const action = actions.find((a) => a.tile.tileId.endsWith(`->${corpus.prefix}${key}`));
      assert.ok(action, key);
      const symbols = alphabet.map((name) => {
        const word = action.alphabet.find((s) => s.kind !== "value" && s.name === name);
        const value = corpus.valueTypes.map(grammar.valueSymbol).find((s) => s.name === name);
        const symbol = word ?? value;
        assert.ok(symbol, `${key}: ${name}`);
        return symbol;
      });
      const subject = subjectOf(action, symbols);
      const reading = grammar.pickerReading(harness, services, subject, grammar.symbols(symbols, prefix));
      return { offered: [...reading.offered].sort(), complete: reading.complete };
    };

    /** The differences of the picker's offer from `expected`, as `+<tile>` offered beyond it and `-<tile>` withheld. */
    const differences = (offered: readonly string[], expected: readonly string[]): string[] => [
      ...offered.filter((name) => !expected.includes(name)).map((name) => `+${name}`),
      ...expected.filter((name) => !offered.includes(name)).map((name) => `-${name}`),
    ];

    for (const worked of HAND_WORKED) {
      test(`${worked.key} [${worked.prefix}]: ${worked.why}`, () => {
        const { offered, complete } = offerOf(worked.key, worked.alphabet, worked.prefix);
        const listed = HAND_WORKED_DIFFERENCES.find((d) => d.key === worked.key && d.prefix === worked.prefix);
        assert.deepEqual(
          differences(offered, worked.offered),
          listed?.differences ?? [],
          `offered ${offered.join(" ")}`
        );
        assert.equal(complete, worked.complete, "the call reads complete");
      });
    }

    test("every listed difference belongs to a hand-worked offer", () => {
      for (const d of HAND_WORKED_DIFFERENCES) {
        assert.ok(
          HAND_WORKED.some((w) => w.key === d.key && w.prefix === d.prefix),
          `${d.key} [${d.prefix}]`
        );
      }
    });
  });
});

/**
 * The passes whose budget does not reach the empty prefix: the sequences one
 * tile longer than the action's horizon outnumber the budget over that
 * alphabet. The parser comparison of the usage corpus covers these actions.
 */
const UNASKED: readonly string[] = [
  "tile.actuator->corpus.chant wide",
  "tile.actuator->corpus.dash wide",
  "tile.actuator->corpus.recite own",
  "tile.actuator->corpus.recite wide",
  "tile.actuator->corpus.travel wide",
  "tile.actuator->corpus.wait wide",
];

/** The actions whose full bound fits `kOwnPlan`'s budget, where the mechanics test compares the two horizons. */
const kTightHorizonCompared = 37;

/** The prefixes `closed-value` explains, once per pass, which the mechanics tests ask the picker and type checking about. */
const kClosedValuePrefixes = 722;

/** The prefixes `waiting-value` explains, once per pass, which the mechanics tests ask the picker and type checking about. */
const kWaitingValuePrefixes = 672;

/** The counts `the budget` test pins. */
const EXPECTED_RUN = {
  actions: 44,
  prefixes: 3468,
  perCause: {},
  outsideModel: {
    "accessor-offer": 1134,
    "closed-value": 2357,
    "waiting-value": 2456,
  },
  inherited: 916,
};

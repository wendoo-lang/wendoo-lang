/**
 * The causes of the tile picker's departures from the call-spec rules and the
 * parser, for the picker suites (`tile-suggestions-grammar.spec.ts` and
 * `tile-suggestions-grammar-usage-corpus.spec.ts`). The picker reads every
 * fact of matching off a parse of the tiles (what a call declares off its
 * definition), with the end open where a match waits for a tile ("Open-End Parsing" of
 * `docs/devs/call-spec-matching.md`), so it departs only where the open end
 * does: at the limits that section states. Each cause names one limit, states
 * it, and tests whether an entry of `grammar.comparePicker` lies on it. A
 * reading cause holds when the rules, applied to the spec read the way the
 * open end reads it, answer as the picker does; viability there is decided
 * over the horizon `grammar.tightHorizon` gives.
 */

import {
  type __test__GrammarHarness,
  type __test__GrammarSymbol,
  type __test__PickerSubject,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";
import type { BrainActionCallSpec } from "@wendoo/core/runtime";

type GrammarSymbol = __test__GrammarSymbol;
type Spec = BrainActionCallSpec;

/** What a cause is judged on: the subject, the entry's question, and the harness. */
export type Question = {
  subject: __test__PickerSubject;
  harness: __test__GrammarHarness;
  cls: string;
  doing: string;
  prefix: GrammarSymbol[];
  next: GrammarSymbol | undefined;
};

/** Whether the rules, on `spec` (a reading of the subject's spec), answer as the picker does on `question`. */
function rulesOnReadingAnswer(spec: Spec, question: Question): boolean {
  const { subject, harness, doing, prefix, next } = question;
  if (next === undefined) return grammar.referenceVerdict(spec, prefix, harness.types).legal === (doing === "complete");
  const viability = grammar.createViability(spec, subject.alphabet, harness.types);
  return viability.viable([...prefix, next], grammar.tightHorizon(spec)) === (doing === "offers");
}

/**
 * How many tiles past the completion bound (`grammar.completionBound`) the
 * parser's own reach is searched to find a spec dead: the bound
 * `placement-trial-grammar.spec.ts` shows far enough for its wider search.
 */
const kDeadReach = 5;

/** Whether each subject's spec is dead, found once per subject. */
const deadness = new WeakMap<__test__PickerSubject, boolean>();

/**
 * Whether the parser completes the subject's spec for no sequence: no
 * sequence over its alphabet of up to `kDeadReach` tiles past the completion
 * bound parses clean (`grammar.parserReach`), found by search with the parser.
 */
function isDeadSpec(subject: __test__PickerSubject, harness: __test__GrammarHarness): boolean {
  let dead = deadness.get(subject);
  if (dead === undefined) {
    dead = !grammar.parserReach(harness, subject).reaches([], grammar.completionBound(subject.spec) + kDeadReach);
    deadness.set(subject, dead);
  }
  return dead;
}

/** `spec` with the `min` of every repeat that lies inside a bag item set to 0. */
function bagItemRepeatsUnbounded(spec: Spec, inBagItem = false): Spec {
  switch (spec.type) {
    case "arg":
      return spec;
    case "bag":
      return { ...spec, items: spec.items.map((item) => bagItemRepeatsUnbounded(item, true)) };
    case "seq":
      return { ...spec, items: spec.items.map((item) => bagItemRepeatsUnbounded(item, inBagItem)) };
    case "choice":
      return { ...spec, options: spec.options.map((option) => bagItemRepeatsUnbounded(option, inBagItem)) };
    case "optional":
      return { ...spec, item: bagItemRepeatsUnbounded(spec.item, inBagItem) };
    case "repeat":
      return { ...spec, min: inBagItem ? 0 : spec.min, item: bagItemRepeatsUnbounded(spec.item, inBagItem) };
    case "conditional":
      return {
        ...spec,
        then: bagItemRepeatsUnbounded(spec.then, inBagItem),
        else: spec.else ? bagItemRepeatsUnbounded(spec.else, inBagItem) : undefined,
      };
  }
}

/**
 * One limit of the open end the picker meets: an id, the sentence that states
 * it, and the test that an entry lies on it. The causes are tried in order,
 * and an entry belongs to the first whose test holds.
 */
export type Cause = { id: string; why: string; holds(question: Question): boolean; listed: readonly string[] };

export const CAUSES: readonly Cause[] = [
  {
    id: "dead-spec",
    why: "A limit of the open end: a spec the ordered matcher completes for no sequence (`Open-End Parsing`). The open end answers for the tiles placed and shows no problem where only a later reading would complete the call, so the picker offers an argument after which the call cannot be completed, where the rules allow it and the parser refuses it. Found by search with the parser.",
    holds: (q) => isDeadSpec(q.subject, q.harness),
    listed: [
      "repeated(repeated(af()), { min: 2 }) | against-parser | offers | [] | 1",
      'bag(repeated(af()), m("A"), aany()) | against-parser | offers | [] | 1',
      'bag(repeated(af()), m("A"), aany()) | against-parser | offers | [] | A',
      "repeated(repeated(af()), { min: 2 }) | against-parser | offers | [1] | 1",
      'bag(repeated(af()), m("A"), aany()) | against-parser | offers | [1] | 1',
      'bag(repeated(af()), m("A"), aany()) | against-parser | offers | [1] | A',
      'bag(repeated(af()), m("A"), aany()) | against-parser | offers | [A] | 1',
      'bag(repeated(af()), m("A"), aany()) | against-parser | offers | [1 1] | 1',
      'bag(repeated(af()), m("A"), aany()) | against-parser | offers | [1 1] | A',
      'bag(repeated(af()), m("A"), aany()) | against-parser | offers | [1 A] | 1',
    ],
  },
  {
    id: "short-repeat-in-bag-item",
    why: "A limit of the open end: a repeat below its `min` inside a bag item whose match went on past it, when no other item can match in between (`Open-End Parsing`). The open end reads the item's match as going on and shows no problem, so the picker offers the tile after which no later tile raises the repeat, where the rules and the parser turn the call away.",
    holds: (q) => rulesOnReadingAnswer(bagItemRepeatsUnbounded(q.subject.spec), q),
    listed: [
      "short repeat in a bag item, alone | picker-alone | offers | [] | B",
      "short repeat in a bag item, alone | picker-alone | offers | [A] | B",
      "short repeat in a bag item, in an option | picker-alone | offers | [] | B",
      "short repeat in a bag item, in a repetition | picker-alone | offers | [] | B",
      "short repeat in a bag item, in a repetition | picker-alone | offers | [A] | B",
      "short repeat in a bag item, beside another item | picker-alone | offers | [C] | B",
      "short repeat in a bag item, in a repetition | picker-alone | offers | [A A B] | B",
      "short repeat in a bag item, beside another item | picker-alone | offers | [C A] | B",
      "short repeat in a bag item, in a repetition | picker-alone | offers | [A A A A B] | B",
      "short repeat in a bag item, in a repetition | picker-alone | offers | [A A A A A A B] | B",
    ],
  },
];

/** The id of the first cause whose test holds for `question`, or `unexplained`. */
export function causeOf(question: Question): string {
  return CAUSES.find((cause) => cause.holds(question))?.id ?? "unexplained";
}

/** The question an entry asks, parsed back from its text. */
export function questionOf(entry: string, subject: __test__PickerSubject, harness: __test__GrammarHarness): Question {
  const parts = entry.split(" | ");
  const prefix = grammar.symbols(subject.alphabet, parts[3].slice(1, -1));
  const next = parts[4] === undefined ? undefined : grammar.symbols(subject.alphabet, parts[4])[0];
  return { subject, harness, cls: parts[1], doing: parts[2], prefix, next };
}

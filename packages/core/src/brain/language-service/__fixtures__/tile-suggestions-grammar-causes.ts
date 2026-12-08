/**
 * The causes of the tile picker's defects against the call-spec rules, for the
 * picker suites (`tile-suggestions-grammar.spec.ts` and
 * `tile-suggestions-grammar-usage-corpus.spec.ts`): each cause states the rule
 * the picker breaks and tests whether an entry of `grammar.comparePicker` has
 * it. A reading cause holds when the rules, applied to the spec read the way
 * the picker reads it, answer as the picker does; viability there is decided
 * over the horizon `grammar.tightHorizon` gives.
 */

import {
  type __test__GrammarHarness,
  type __test__GrammarSymbol,
  type __test__PickerSubject,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";
import type { BrainActionCallArgSpec, BrainActionCallSpec } from "@wendoo/core/runtime";
import { isDeclaredArgSlot, mkParameterTileId } from "@wendoo/core/runtime";

type GrammarSymbol = __test__GrammarSymbol;
type Spec = BrainActionCallSpec;

// ---- The causes ----

/** `spec` with `f` applied to every node, children first; argument leaves keep their identity. */
function mapSpec(spec: Spec, f: (node: Spec) => Spec): Spec {
  switch (spec.type) {
    case "arg":
      return f(spec);
    case "seq":
    case "bag":
      return f({ ...spec, items: spec.items.map((item) => mapSpec(item, f)) });
    case "choice":
      return f({ ...spec, options: spec.options.map((option) => mapSpec(option, f)) });
    case "optional":
      return f({ ...spec, item: mapSpec(spec.item, f) });
    case "repeat":
      return f({ ...spec, item: mapSpec(spec.item, f) });
    case "conditional":
      return f({ ...spec, then: mapSpec(spec.then, f), else: spec.else ? mapSpec(spec.else, f) : undefined });
  }
}

/** The spec that matches no tile, for a conditional read as unmet with no `else`. */
const kEmpty: Spec = { type: "seq", items: [] };

/** An anonymous argument whose tile id names no type: it takes a value of every type. */
const untypedAnonymous = (arg: BrainActionCallArgSpec): BrainActionCallArgSpec => ({
  ...arg,
  tileId: mkParameterTileId("anon"),
});

/** `spec` with every argument declared `required: false` and every repeat's `min` 0: it can match with no tile anywhere. */
const skippable = (spec: Spec): Spec =>
  mapSpec(spec, (n) => {
    if (n.type === "arg") return { ...n, required: false };
    return n.type === "repeat" ? { ...n, min: 0 } : n;
  });

/** What a cause's reading is judged on: the subject, the entry's question, and the harness. */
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

/** How often the parser fills each argument leaf from `prefix`, by identity. */
function fillCounts(question: Question): Map<BrainActionCallArgSpec, number> {
  const { subject, harness, prefix } = question;
  const slots = subject.call.action.callDef.argSlots.toArray();
  const out = new Map<BrainActionCallArgSpec, number>();
  for (const [, slotId] of harness.outcome(subject.call, prefix).fills) {
    const slot = slots.find((s) => s.slotId === slotId);
    if (slot !== undefined && isDeclaredArgSlot(slot)) out.set(slot.argSpec, (out.get(slot.argSpec) ?? 0) + 1);
  }
  return out;
}

/** The argument leaves of `spec`, each with its ancestors, outermost first. */
function leavesOf(spec: Spec): { leaf: BrainActionCallArgSpec; path: Spec[] }[] {
  const out: { leaf: BrainActionCallArgSpec; path: Spec[] }[] = [];
  const visit = (node: Spec, path: Spec[]): void => {
    if (node.type === "arg") out.push({ leaf: node, path });
    for (const child of grammar.children(node)) visit(child, [...path, node]);
  };
  visit(spec, []);
  return out;
}

/** The leaves the question's tile would fill: its word's, or for a value the lone word's before it, else the anonymous ones. */
function leavesTaking(question: Question): { leaf: BrainActionCallArgSpec; path: Spec[] }[] {
  const { subject, prefix, next } = question;
  if (next === undefined) return [];
  const last = prefix[prefix.length - 1];
  const word = next.kind !== "value" ? next : last?.kind === "param" ? last : undefined;
  return leavesOf(subject.spec).filter(({ leaf }) => (word ? leaf.tileId === word.tileId : leaf.anonymous === true));
}

/** Whether an argument leaf under `spec` is in `filled`. */
function holdsFill(spec: Spec, filled: Map<BrainActionCallArgSpec, number>): boolean {
  if (spec.type === "arg") return filled.has(spec);
  return grammar.children(spec).some((child) => holdsFill(child, filled));
}

/** The first node of `spec`, in preorder, named `name`. */
function firstNamed(spec: Spec, name: string): Spec | undefined {
  if (spec.name === name) return spec;
  for (const child of grammar.children(spec)) {
    const found = firstNamed(child, name);
    if (found) return found;
  }
  return undefined;
}

/**
 * One cause of a picker defect: an id, the sentence that states the rule the
 * picker breaks, and the test that an entry has it. The causes are tried in
 * order, and an entry belongs to the first whose test holds. A reading cause
 * holds when the rules, applied to the spec read the way the picker reads it,
 * answer as the picker does.
 */
export type Cause = { id: string; why: string; holds(question: Question): boolean; listed: readonly string[] };

export const CAUSES: readonly Cause[] = [
  {
    id: "against-parser",
    why: "The picker reads the call's arguments with no ordered matching and follows the rules where the parser's ordered matching stops short (`Where Ordered Matching Stops Short`): it offers, or reads complete, what the rules allow and the parser refuses, so the placed tile is reported.",
    holds: (q) => q.cls === "against-parser",
    listed: [
      'bag(seq(mf("A"), af()), astr()) | against-parser | offers | [1] | A',
      'bag(seq(mf("A"), af()), astr()) | against-parser | offers | ["s"] | A',
      "repeated(repeated(af()), { min: 2 }) | against-parser | offers | [] | 1",
      'bag(repeated(anon()), m("A"), astr()) | against-parser | offers | [] | 1',
      'bag(repeated(anon()), m("A"), astr()) | against-parser | offers | [] | A',
      "repeated(repeated(af()), { min: 2 }) | against-parser | complete | [1 1]",
      "repeated(repeated(af()), { min: 2 }) | against-parser | offers | [1] | 1",
      'bag(repeated(anon()), m("A"), astr()) | against-parser | offers | [1] | 1',
      'bag(repeated(anon()), m("A"), astr()) | against-parser | offers | [1] | A',
      'bag(repeated(anon()), m("A"), astr()) | against-parser | offers | [A] | 1',
    ],
  },
  {
    id: "prefix-parse",
    why: 'The picker reads the tiles before the position as the parser parses them alone, and the parser ends the call before a tile of a viable prefix that it takes once a later tile follows (a partial match off the spine, such as an incomplete bag item, choice option or repetition, consumes nothing: "What an Incomplete Call Consumes"); the picker then sees a second expression and offers nothing, where the rules allow the next tile and the call is open (invariant 14 of `tile-suggestions.instructions.md`).',
    holds: (q) => q.harness.outcome(q.subject.call, q.prefix).consumed < q.prefix.length,
    listed: [
      "bag in a repeat | picker-alone | withholds | [B] | A",
      "bag in a repeat | picker-alone | withholds | [P 1 B] | A",
      "required bag as an item | picker-alone | withholds | [A] | B",
      "required bag as an item | picker-alone | withholds | [B] | A",
      "repeat of a two-slot seq | picker-alone | withholds | [A] | B",
      "top-level choice of seqs | picker-alone | withholds | [A] | B",
      "top-level choice of seqs | picker-alone | withholds | [A] | X",
      'bag(bag(mf("A"), p("P"))) | picker-alone | withholds | [A] | P',
      'bag(bag(pr("P"), mf("A"))) | picker-alone | withholds | [A] | P',
      "repeat of a choice of seqs | picker-alone | withholds | [A] | B",
    ],
  },
  {
    id: "repeat-min",
    why: "The picker reads a repeat whose `min` is 2 or more as satisfied by one filled argument, where the rules count its repetitions against `min` (B4): it reads the call complete with fewer repetitions than `min`.",
    holds: (q) =>
      q.doing === "complete" &&
      rulesOnReadingAnswer(
        mapSpec(q.subject.spec, (n) => (n.type === "repeat" && (n.min ?? 0) >= 2 ? { ...n, min: 1 } : n)),
        q
      ),
    listed: [
      "repeat with min 2 | picker-alone | complete | [A]",
      "repeat with min 2 | picker-alone | complete | [A P 1]",
      "repeat with min 2 | picker-alone | complete | [P 1 A]",
      "repeated(af(), { min: 2 }) | picker-alone | complete | [1]",
      "min-2 repeat in a nested bag | picker-alone | complete | [A]",
      "repeated(anon(), { min: 2 }) | picker-alone | complete | [1]",
      'repeated(m("A"), { min: 2 }) | picker-alone | complete | [A]',
      'repeated(mf("A"), { min: 2 }) | picker-alone | complete | [A]',
      "min-2 repeat in a nested bag | picker-alone | complete | [B A]",
      'repeated(astr(), { min: 2 }) | picker-alone | complete | ["s"]',
    ],
  },
  {
    id: "optional-entered",
    why: "The picker reads an optional as satisfied whatever its item holds, where an optional whose match consumed a tile matches its item whole: a required argument or a repeat's `min` inside it is needed (the plain meaning of `optional`, B4): it reads the call complete.",
    holds: (q) =>
      q.doing === "complete" &&
      rulesOnReadingAnswer(
        mapSpec(q.subject.spec, (n) => (n.type === "optional" ? { ...n, item: skippable(n.item) } : n)),
        q
      ),
    listed: [
      "optional seq holding a repeat with min 1 | picker-alone | complete | [X]",
      "optional seq holding a repeat with min 1 | picker-alone | complete | [P 1 X]",
    ],
  },
  {
    id: "choice-fill",
    why: "The picker reads a choice that stands outside every optional and repeat as unsatisfied until an argument of one of its options is filled, where the rules satisfy a choice with an option that can match with no tile (B8): it reads the call incomplete.",
    holds: (q) => {
      if (q.doing !== "incomplete") return false;
      const filled = fillCounts(q);
      const unfilledChoice = (node: Spec): boolean => {
        if (node.type === "choice") {
          if (
            !holdsFill(node, filled) &&
            node.options.some((o) => grammar.referenceVerdict(o, [], q.harness.types).legal)
          )
            return true;
          return node.options.some((o) => holdsFill(o, filled) && unfilledChoice(o));
        }
        if (node.type === "seq" || node.type === "bag") return node.items.some(unfilledChoice);
        if (node.type === "conditional") return [node.then, node.else ?? kEmpty].some(unfilledChoice);
        return false;
      };
      return unfilledChoice(q.subject.spec);
    },
    listed: [
      "choice(af(), af()) | picker-alone | incomplete | []",
      "choice(af(), anon()) | picker-alone | incomplete | []",
      "choice(af(), astr()) | picker-alone | incomplete | []",
      'choice(af(), m("A")) | picker-alone | incomplete | []',
      'choice(af(), p("P")) | picker-alone | incomplete | []',
      "choice(anon(), af()) | picker-alone | incomplete | []",
      "choice(astr(), af()) | picker-alone | incomplete | []",
      'choice(m("A"), af()) | picker-alone | incomplete | []',
      'choice(p("P"), af()) | picker-alone | incomplete | []',
      'choice(af(), mf("A")) | picker-alone | incomplete | []',
    ],
  },
  {
    id: "typed-value",
    why: "The picker offers a bare value of every type that converts to the type of an anonymous argument it reads as available, where among the options of a choice a value whose type an anonymous argument of the choice takes fills only an argument of its type, in a first match and in a continuation alike (Typed Bare Values).",
    holds: (q) =>
      q.next?.kind === "value" &&
      rulesOnReadingAnswer(
        mapSpec(q.subject.spec, (n) => (n.type === "arg" && n.anonymous ? untypedAnonymous(n) : n)),
        q
      ),
    listed: [
      'continued repeat of a typed option holds a value to its tier | picker-alone | offers | ["s"] | 1',
      'continued repeat of a typed option holds a value to its tier | picker-alone | offers | [1] | "s"',
      'continued repeat of a typed option holds a value to its tier | picker-alone | offers | [1 1] | "s"',
      'continued repeat of a typed option holds a value to its tier | picker-alone | offers | [X "s"] | 1',
      'continued repeat of a typed option holds a value to its tier | picker-alone | offers | [X 1] | "s"',
      'continued repeat of a typed option holds a value to its tier | picker-alone | offers | ["s" "s"] | 1',
      'continued repeat of a typed option holds a value to its tier | picker-alone | offers | ["s" X] | 1',
      'continued repeat of a typed option holds a value to its tier | picker-alone | offers | [1 X] | "s"',
      'continued repeat of a typed option holds a value to its tier | picker-alone | offers | [1 1 X] | "s"',
      'continued repeat of a typed option holds a value to its tier | picker-alone | offers | [1 X 1] | "s"',
    ],
  },
  {
    id: "repeat-choice",
    why: "The picker reads a repeat of a choice as a choice of repeats: it holds every repetition to the first option, in declaration order, that has a filled argument, and counts `max` over that option's arguments, where the rules choose anew at every repetition and bound the repeat's total repetitions (B5, B4).",
    holds: (q) =>
      rulesOnReadingAnswer(
        mapSpec(q.subject.spec, (n) =>
          n.type === "repeat" && n.item.type === "choice"
            ? { ...n.item, options: n.item.options.map((o) => ({ ...n, item: o })) }
            : n
        ),
        q
      ),
    listed: [
      "choice in repeat | picker-alone | withholds | [A] | B",
      "choice in repeat | picker-alone | withholds | [B] | A",
      "choice in repeat | picker-alone | withholds | [A A] | B",
      "choice in repeat | picker-alone | withholds | [A B] | B",
      "choice in repeat | picker-alone | withholds | [B A] | B",
      "choice in repeat | picker-alone | withholds | [B B] | A",
      "choice in repeat | picker-alone | withholds | [A P 1] | B",
      "choice in repeat | picker-alone | withholds | [B P 1] | A",
      "choice in repeat | picker-alone | withholds | [P 1 A] | B",
      "choice in repeat | picker-alone | withholds | [P 1 B] | A",
    ],
  },
  {
    id: "seq-order",
    why: "The picker offers every argument of a seq whatever the tiles before it matched, where the rules match a seq's items in order: it offers a later item's word or value before an earlier item that needs a tile, and an earlier item's after a later one.",
    holds: (q) =>
      q.doing === "offers" &&
      rulesOnReadingAnswer(
        mapSpec(q.subject.spec, (n) =>
          n.type === "seq"
            ? { type: "bag", items: n.items.map((item) => ({ type: "optional", item: skippable(item) }) as Spec) }
            : n
        ),
        q
      ),
    listed: [
      "bag in a seq | picker-alone | offers | [] | A",
      "bag in a seq | picker-alone | offers | [] | B",
      'seq(m("A"), af()) | picker-alone | offers | [] | 1',
      'seq(p("P"), af()) | picker-alone | offers | [] | 1',
      "repeat in a repeat | picker-alone | offers | [] | A",
      'seq(af(), m("A")) | picker-alone | offers | [A] | 1',
      'seq(pr("P"), af()) | picker-alone | offers | [] | 1',
      'seq(pv("P"), af()) | picker-alone | offers | [] | 1',
      'seq(af(), mf("A")) | picker-alone | offers | [A] | 1',
      'seq(anon(), m("A")) | picker-alone | offers | [] | A',
    ],
  },
  {
    id: "bag-units",
    why: "The picker offers each argument of a bag item, and each item of a bag inside it, on its own, where the rules let an item that made its first match take further tiles only as a continuation of a repeat inside it, directly after another item's tile, and leave an inner bag's item that took no tile in the outer item's first match unmatched (B2, B6).",
    holds: (q) => {
      if (q.doing !== "offers") return false;
      const units = (node: Spec, skip: boolean): Spec[] => {
        const wrap = (unit: Spec): Spec => (skip ? { type: "optional", item: unit } : unit);
        if (node.type === "seq" || node.type === "bag") return node.items.flatMap((item) => units(item, true));
        if (node.type === "optional") return units(node.item, true);
        return [wrap(node)];
      };
      const reading = mapSpec(q.subject.spec, (n) =>
        n.type === "bag" ? { ...n, items: n.items.flatMap((item) => units(item, false)) } : n
      );
      return rulesOnReadingAnswer(reading, q);
    },
    listed: [
      "nested bag | picker-alone | offers | [B B B P 1] | X",
      "nested bag | picker-alone | offers | [B B B P 1 B] | X",
      "conditional in a seq bag item | picker-alone | offers | [Y L] | X",
      'bag(p("P"), seq(af(), af())) | picker-alone | offers | [1 P 1] | 1',
      "nested bag continued item by item | picker-alone | offers | [A X] | B",
      "nested bag continued item by item | picker-alone | offers | [B X] | A",
      "nested bag continued item by item | picker-alone | offers | [A A X] | B",
      "nested bag continued item by item | picker-alone | offers | [A X A] | B",
      "nested bag continued item by item | picker-alone | offers | [B B X] | A",
      "nested bag continued item by item | picker-alone | offers | [B X B] | A",
    ],
  },
  {
    id: "conditional-fill",
    why: "The picker reads a conditional's branch from whether the first spec its condition names holds a filled argument anywhere in the call, where the rules take the `then` branch only when the named spec consumed a tile before the conditional matched, keep the branch a conditional matched with a tile, and see a name recorded inside a repetition within that repetition alone (B9 and the scoping of names).",
    holds: (q) => {
      const filled = fillCounts(q);
      const reading = mapSpec(q.subject.spec, (n) => {
        if (n.type !== "conditional") return n;
        const target = firstNamed(q.subject.spec, n.condition);
        const met = target !== undefined && holdsFill(target, filled);
        return met ? n.then : (n.else ?? kEmpty);
      });
      if (rulesOnReadingAnswer(reading, q)) return true;
      // A tile of the branch the picker reads, offered after a branch the rules keep.
      const branchOf = (path: Spec[], leaf: Spec): "active" | "inactive" | undefined => {
        for (const [k, node] of path.entries()) {
          if (node.type !== "conditional") continue;
          const target = firstNamed(q.subject.spec, node.condition);
          const met = target !== undefined && holdsFill(target, filled);
          const inThen = (path[k + 1] ?? leaf) === node.then;
          return inThen === met ? "active" : "inactive";
        }
        return undefined;
      };
      const branches = leavesTaking(q).map(({ leaf, path }) => branchOf(path, leaf));
      if (q.doing === "offers") return branches.includes("active");
      return q.doing === "withholds" && branches.length > 0 && branches.every((b) => b === "inactive");
    },
    listed: [
      "conditional in a seq bag item | picker-alone | offers | [Y L] | A",
      "conditional on a named repeat | picker-alone | offers | [Y R] | A",
      "conditional in a seq bag item | picker-alone | offers | [X Y L] | A",
      "conditional on a named repeat | picker-alone | offers | [Y R R] | A",
      "conditional on a name inside a choice | picker-alone | offers | [Y C] | A",
      "conditional as a choice option in a bag | picker-alone | offers | [Y L] | A",
      "conditional after a repeat on its named item | picker-alone | offers | [A] | Q",
      "conditional on a name inside a repeat's item | picker-alone | offers | [R] | A",
      "conditional bag item with a required else | picker-alone | offers | [N V 1] | E",
      "conditional after a repeat on its named item | picker-alone | offers | [A A] | Q",
    ],
  },
  {
    id: "choice-option",
    why: "The picker holds a choice to its first option, in declaration order, that holds a filled argument (the one the parser filled), where the rules keep open every option the tiles so far can match and choose anew at every repetition of a repeat around the choice (B5): it withholds a tile of another option, the filled argument of the held option being used up.",
    holds: (q) => {
      if (q.doing !== "withholds") return false;
      const filled = fillCounts(q);
      const leaves = leavesTaking(q);
      return (
        leaves.length > 0 &&
        leaves.every(
          ({ leaf, path }) =>
            (filled.has(leaf) && !path.some((node) => node.type === "repeat")) ||
            path.some((node, k) => {
              if (node.type !== "choice") return false;
              const selected = node.options.find((o) => holdsFill(o, filled));
              return selected !== undefined && (path[k + 1] ?? leaf) !== selected;
            })
        )
      );
    },
    listed: [
      "choice of a min-2 repeat or a seq | picker-alone | withholds | [A] | B",
      "choice of a min-2 repeat or a seq | picker-alone | withholds | [P 1 A] | B",
      "conditional in a repetition on a named option | picker-alone | withholds | [A] | B",
      "conditional in a repetition on a named option | picker-alone | withholds | [B] | A",
      "optional choice of a min-2 repeat or its word | picker-alone | withholds | [A] | A",
      "conditional in a repetition on a named option | picker-alone | withholds | [A A] | B",
      "conditional in a repetition on a named option | picker-alone | withholds | [A B] | B",
      "conditional in a repetition on a named option | picker-alone | withholds | [A Q] | B",
      "conditional in a repetition on a named option | picker-alone | withholds | [B A] | B",
      "conditional in a repetition on a named option | picker-alone | withholds | [B B] | A",
    ],
  },
  {
    id: "slot-count",
    why: "The picker counts the fills of each argument over the whole call against the `max` of the innermost repeat around it, where the rules bound each repeat's total repetitions, and an inner repeat's within one repetition of the outer one (B4, B3): it offers an argument past a repeat's last repetition and withholds one a further repetition takes.",
    holds: (q) => {
      const filled = fillCounts(q);
      const counted = leavesTaking(q).map(({ leaf, path }) => {
        const repeat = [...path].reverse().find((node) => node.type === "repeat");
        if (repeat === undefined || repeat.type !== "repeat") return undefined;
        return (filled.get(leaf) ?? 0) < (repeat.max ?? Number.POSITIVE_INFINITY);
      });
      if (q.doing === "offers") return counted.includes(true);
      return q.doing === "withholds" && counted.length > 0 && counted.every((c) => c === false);
    },
    listed: [
      "choice in repeat | picker-alone | offers | [A A B] | A",
      "choice in repeat | picker-alone | offers | [A B A] | A",
      "choice in repeat | picker-alone | offers | [A B B] | A",
      "choice in repeat | picker-alone | offers | [B A A] | A",
      "choice in repeat | picker-alone | offers | [B A B] | A",
      "choice in repeat | picker-alone | offers | [B B A] | A",
      "bag in a repeat | picker-alone | offers | [A B A P 1] | B",
      "bag in a repeat | picker-alone | offers | [B A A P 1] | B",
      "choice in repeat | picker-alone | offers | [A A B P 1] | A",
      "choice in repeat | picker-alone | offers | [A B B P 1] | A",
    ],
  },
  {
    id: "shared-occurrence",
    why: "The picker finds an argument's slot by its spec object, so one argument spec placed at two places of a call spec counts the fills of both occurrences against the first, where the rules bound each occurrence's repeat on its own.",
    holds: (q) => {
      const leaves = leavesOf(q.subject.spec).map(({ leaf }) => leaf);
      return leavesTaking(q).some(({ leaf }) => leaves.indexOf(leaf) !== leaves.lastIndexOf(leaf));
    },
    listed: ["one repeat spec in two places | picker-alone | offers | [Y A A X A A] | A"],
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

/**
 * Hand-worked cases of the tile picker against the call-spec rules, each at its
 * smallest, with a prefix and what the rules allow and the picker offers
 * there, worked out by hand from the rules. A difference between
 * the two is a listed picker entry under its cause.
 * `tile-suggestions-grammar.spec.ts` checks them, and
 * `placement-trial-grammar.spec.ts` asks the trial on their specs. Spec files
 * import this module by relative path; no build compiles it.
 */

import { __test__grammar as grammar } from "@wendoo/core/brain/compiler/__test__";
import { type BrainActionCallSpec, bag, choice, conditional, optional, repeated, seq } from "@wendoo/core/runtime";

const { m, p, anon, named } = grammar;

export const HAND_WORKED_CASES: readonly {
  name: string;
  spec: BrainActionCallSpec;
  prefix: string;
  allowed: readonly string[];
  offered: readonly string[];
}[] = [
  // At the repeat's `max` the third bare value is turned away by the rules
  // (B4: the repeat's total is bounded), and its trial finds no argument
  // taking it: picker, rules and parser agree.
  {
    name: "repeated bare value at its max in a bag",
    spec: bag(repeated(anon(), { max: 2 }), optional(p("P"))),
    prefix: "1 1",
    allowed: ["P"],
    offered: ["P"],
  },
  // A seq matches in order: the optional parameter comes after the modifier.
  {
    name: "seq order: a later optional word after the first",
    spec: seq(m("A"), optional(p("P"))),
    prefix: "",
    allowed: ["A"],
    offered: ["A"],
  },
  // Y matched the `else` branch with a tile, and the conditional keeps it, so
  // the `then` word A has no place after L; the call is complete.
  {
    name: "conditional keeps the else branch a tile matched",
    spec: bag(optional(named("l", m("L"))), conditional("l", m("A"), m("Y"))),
    prefix: "Y L",
    allowed: [],
    offered: [],
  },
  // A choice inside a repeat chooses anew at every repetition (B5).
  {
    name: "repeated choice chooses anew",
    spec: bag(repeated(choice(m("A"), m("B")), { max: 3 }), optional(p("P"))),
    prefix: "A",
    allowed: ["A", "B", "P"],
    offered: ["A", "B", "P"],
  },
];

/**
 * Hand-worked cases of the tile picker against the call-spec rules, each at its
 * smallest, with the prefix where it shows and what the rules allow and the
 * picker offers there, worked out by hand from the rules. Each difference
 * between the two is a listed picker defect; a fix in the picker turns its
 * entry stale. `tile-suggestions-grammar.spec.ts` checks them, and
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
  // (B4: the repeat's total is bounded) and withheld by the picker (the
  // anonymous slot's fills reach `max`): picker, rules and parser agree.
  {
    name: "known: repeated bare value at its max in a bag",
    spec: bag(repeated(anon(), { max: 2 }), optional(p("P"))),
    prefix: "1 1",
    allowed: ["P"],
    offered: ["P"],
  },
  // A seq matches in order: the optional parameter comes after the modifier.
  {
    name: "known: argument word out of a seq's order",
    spec: seq(m("A"), optional(p("P"))),
    prefix: "",
    allowed: ["A"],
    offered: ["A", "P"],
  },
  // Y matched the `else` branch with a tile, and the conditional keeps it, so
  // the `then` word A has no place after L; the call is complete.
  {
    name: "known: conditional branch read from a later fill",
    spec: bag(optional(named("l", m("L"))), conditional("l", m("A"), m("Y"))),
    prefix: "Y L",
    allowed: [],
    offered: ["A"],
  },
  // A choice inside a repeat chooses anew at every repetition (B5).
  {
    name: "known: repeated choice in a bag",
    spec: bag(repeated(choice(m("A"), m("B")), { max: 3 }), optional(p("P"))),
    prefix: "A",
    allowed: ["A", "B", "P"],
    offered: ["A", "P"],
  },
];

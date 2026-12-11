/**
 * The named call specs of the call-spec grammar suites: each a call spec built
 * with the kit's words (`grammar.m`, `grammar.p` and the rest) and a name
 * that says what it exercises. `call-spec-grammar.spec.ts` compares the
 * parser with the reference on them, and `tile-suggestions-grammar.spec.ts`
 * the tile picker. Spec files import this module by relative path; no build
 * compiles it.
 */

import { __test__grammar as grammar } from "@wendoo/core/brain/compiler/__test__";
import {
  type BrainActionCallSpec,
  bag,
  choice,
  conditional,
  optional,
  param,
  repeated,
  seq,
} from "@wendoo/core/runtime";

/** One named call spec. */
export type NamedCallSpec = { name: string; spec: BrainActionCallSpec };

/**
 * One named call spec compared in the usage corpus's environment, with the
 * names of the types of the bare values its sequences are drawn from.
 */
export type TypedCallSpec = NamedCallSpec & { values: readonly string[] };

const { m, p, pr, pv, anon, astr, aany, mf, pf, af, named } = grammar;

const namedSpec = (name: string, spec: BrainActionCallSpec): NamedCallSpec => ({ name, spec });

/** An anonymous argument whose tile id spells the type named `type`. */
const anonOf = (type: string): BrainActionCallSpec => param(`anon.${type}`, { anonymous: true });

/** The name of the constructed type of a list of numbers, and the name the typed cases' registry aliases to `Seat`. */
export const kNumberListName = "List<number:<number>>";
export const kSeatAlias = "SeatAlias";

const typedSpec = (name: string, spec: BrainActionCallSpec, values: readonly string[]): TypedCallSpec => ({
  name,
  spec,
  values,
});

const sharedRepeat = repeated(m("A"), { max: 2 });

export const NAMED_CALL_SPECS: readonly NamedCallSpec[] = [
  namedSpec("plain optionals", bag(optional(m("A")), optional(m("B")), optional(p("P")))),
  namedSpec("required beside optionals", bag(m("A"), optional(m("B")), optional(p("P")))),
  namedSpec(
    "speed choice of repeats",
    bag(optional(choice(repeated(m("A"), { max: 3 }), repeated(m("B"), { max: 3 }))), optional(p("P")))
  ),
  namedSpec(
    "move shape",
    bag(
      optional(choice(m("F"), m("T"))),
      optional(choice(repeated(m("Q"), { max: 3 }), repeated(m("S"), { max: 3 }))),
      optional(p("P"))
    )
  ),
  namedSpec("repeat of a two-slot seq", bag(repeated(seq(m("A"), m("B")), { max: 2 }), optional(p("P")))),
  namedSpec("choice in repeat", bag(repeated(choice(m("A"), m("B")), { max: 3 }), optional(p("P")))),
  namedSpec("choice of word or value in repeat", bag(repeated(choice(m("A"), anon()), { max: 2 }), optional(p("P")))),
  namedSpec("repeat in required choice", bag(choice(repeated(m("A"), { max: 2 }), m("B")), optional(p("P")))),
  namedSpec(
    "one repeat spec in two places",
    bag(optional(seq(m("X"), sharedRepeat)), optional(seq(m("Y"), sharedRepeat)))
  ),
  namedSpec(
    "nested bag",
    bag(optional(bag(optional(choice(repeated(m("A")), repeated(m("B")))), optional(m("X")))), optional(p("P")))
  ),
  namedSpec("repeat with min 1", bag(repeated(m("A"), { min: 1, max: 2 }), optional(p("P")))),
  namedSpec("repeat with min 2", bag(repeated(m("A"), { min: 2, max: 3 }), optional(p("P")))),
  namedSpec("repeat with min 0 as an item", bag(repeated(m("A"), { max: 2 }), optional(p("P")))),
  namedSpec("seq with a repeat in bag", bag(seq(m("X"), repeated(m("Y"))), optional(p("P")))),
  namedSpec("optional in seq in bag", bag(seq(m("X"), optional(m("A"))), optional(p("P")))),
  namedSpec(
    "optional repeat in seq in bag",
    bag(seq(m("X"), optional(repeated(m("A"), { max: 2 }))), optional(p("P")))
  ),
  namedSpec(
    "two repeats in one seq item",
    bag(seq(repeated(m("A"), { max: 2 }), repeated(m("B"), { max: 2 })), optional(p("P")))
  ),
  namedSpec(
    "repeat in a repeat",
    bag(repeated(seq(m("X"), repeated(m("A"), { max: 2 })), { max: 2 }), optional(p("P")))
  ),
  namedSpec("repeated bare value", bag(repeated(anon(), { max: 2 }), optional(p("P")))),
  namedSpec("optional bare value", bag(optional(anon()), optional(p("P")))),
  namedSpec("top-level seq with a repeat", seq(m("X"), repeated(m("A"), { max: 2 }), optional(p("P")))),
  namedSpec("top-level choice of seqs", choice(seq(m("A"), m("B")), seq(m("A"), m("X")))),
  namedSpec("bag in a seq", seq(m("X"), bag(optional(m("A")), optional(m("B"))))),
  namedSpec(
    "repeat beside a seq sharing its first word",
    bag(repeated(m("A"), { max: 2 }), optional(seq(m("A"), m("B"))))
  ),
  namedSpec(
    "choice of repeats after a word in a seq",
    bag(seq(m("X"), optional(choice(repeated(m("A")), repeated(m("B"))))), optional(p("P")))
  ),
  // Named specs and the conditionals that name them (B9).
  namedSpec(
    "conditional on a named choice of repeats",
    bag(
      optional(named("speed", choice(repeated(m("Q"), { max: 3 }), repeated(m("S"), { max: 3 })))),
      optional(conditional("speed", optional(p("P"))))
    )
  ),
  namedSpec(
    "conditional on a named bare value that may be absent",
    bag(
      seq(m("X"), named("value", param("anon.number", { anonymous: true, required: false }))),
      optional(conditional("value", m("B"), m("Y")))
    )
  ),
  // A `min` that waits for the call's end beside an alternative that needs the same word.
  namedSpec(
    "choice of a min-2 repeat or a seq",
    bag(choice(repeated(m("A"), { min: 2, max: 3 }), seq(m("A"), m("B"))), optional(p("P")))
  ),
  namedSpec(
    "optional min-2 repeat beside an optional seq",
    bag(optional(repeated(m("A"), { min: 2, max: 3 })), optional(seq(m("A"), m("B"))))
  ),
  // How far an incomplete match consumes.
  namedSpec("top-level seq with a min-2 repeat", seq(m("X"), repeated(m("A"), { min: 2, max: 3 }), optional(p("P")))),
  namedSpec("required bag in an optional", bag(optional(bag(m("A"), m("B"))), optional(p("P")))),
  namedSpec("required bag as an item", bag(bag(m("A"), m("B")), optional(p("P")))),
  // Three levels of nesting.
  namedSpec(
    "repeat in a choice in a seq in a bag",
    bag(seq(m("X"), choice(repeated(m("A"), { max: 2 }), m("B"))), optional(p("P")))
  ),
  namedSpec(
    "bag in a bag in a bag",
    bag(optional(bag(optional(bag(optional(m("A")), optional(m("B")))), optional(m("X")))), optional(p("P")))
  ),
  namedSpec(
    "optional seq holding a repeat with min 1",
    bag(optional(seq(m("X"), repeated(m("A"), { min: 1, max: 2 }))), optional(p("P")))
  ),
  namedSpec(
    "two repeats around a word in an optional seq",
    bag(optional(seq(repeated(m("A"), { max: 2 }), m("X"), repeated(m("B"), { max: 2 }))), optional(p("P")))
  ),
  namedSpec(
    "choice of seqs, one holding a repeat",
    bag(choice(seq(m("A"), m("B")), seq(m("X"), repeated(m("A"), { max: 2 }))), optional(p("P")))
  ),
  namedSpec(
    "repeat of a choice of seqs",
    bag(repeated(choice(seq(m("A"), m("B")), m("X")), { max: 2 }), optional(p("P")))
  ),
  namedSpec(
    "bag with a repeat in an optional seq",
    bag(optional(seq(m("X"), bag(repeated(m("A"), { max: 2 }), optional(m("B"))))), optional(p("P")))
  ),
  namedSpec(
    "choice in a repeat in a seq in a bag",
    bag(seq(m("X"), repeated(choice(m("A"), m("B")), { max: 2 })), optional(p("P")))
  ),
  namedSpec(
    "optional in a seq in a choice in a repeat",
    bag(repeated(choice(seq(m("A"), optional(m("B"))), m("X")), { max: 2 }), optional(p("P")))
  ),
  namedSpec(
    "min-2 repeat in a nested bag",
    bag(optional(bag(repeated(m("A"), { min: 2, max: 3 }), optional(m("B")))), optional(p("P")))
  ),
  namedSpec(
    "optional repeat in a seq in a choice",
    bag(optional(choice(seq(optional(repeated(m("A"), { max: 2 })), m("B")), m("X"))), optional(p("P")))
  ),
  namedSpec("bag in a repeat", bag(repeated(bag(m("A"), optional(m("B"))), { max: 2 }), optional(p("P")))),
  namedSpec(
    "three items with repeats sharing a word",
    bag(
      optional(repeated(m("A"), { max: 2 })),
      optional(repeated(m("B"), { max: 2 })),
      optional(seq(m("X"), repeated(m("A"), { max: 2 })))
    )
  ),
  namedSpec("repeated parameter", bag(repeated(p("P"), { max: 2 }), optional(m("A")))),
  namedSpec(
    "bag with a min-1 repeat in a top-level seq",
    seq(m("X"), bag(repeated(m("A"), { min: 1, max: 2 }), optional(m("B"))))
  ),
  namedSpec(
    "choice of a repeat or a seq of a word and a repeat",
    bag(optional(choice(repeated(m("A"), { max: 2 }), seq(m("B"), repeated(m("A"), { max: 2 })))), optional(p("P")))
  ),
  namedSpec(
    "repeat in a seq in a repeat in a bag item",
    bag(optional(seq(m("X"), repeated(seq(m("A"), repeated(m("B"), { max: 2 })), { max: 2 }))), optional(p("P")))
  ),
  // A nested bag's items continue one after another within one continuation of the outer item.
  namedSpec(
    "nested bag continued item by item",
    bag(optional(bag(optional(repeated(m("A"), { max: 3 })), optional(repeated(m("B"), { max: 3 })))), optional(m("X")))
  ),
  // A name recorded inside a repetition is seen by that repetition alone.
  namedSpec(
    "conditional in a repetition on a named option",
    repeated(seq(choice(named("n", m("A")), m("B")), optional(conditional("n", m("Q")))), { max: 3 })
  ),
  namedSpec(
    "conditional in a repetition on a named option, in a bag",
    bag(
      repeated(seq(choice(named("n", m("A")), m("B")), optional(conditional("n", m("Q")))), { max: 3 }),
      optional(p("P"))
    )
  ),
  namedSpec(
    "conditional after a repeat on its named item",
    seq(repeated(named("n", m("A")), { max: 2 }), optional(conditional("n", m("Q"))), optional(m("X")))
  ),
  // An incomplete bag on the spine ends what the call consumes.
  namedSpec("bag before an optional in a top-level seq", seq(m("X"), bag(m("A"), m("B")), optional(p("P")))),
  namedSpec(
    "bag before an optional in a conditional branch",
    seq(named("x", m("X")), conditional("x", seq(bag(m("A"), m("B")), optional(p("P")))))
  ),
  // A first match that meets its `min` beside an alternative that leaves a later word to another item.
  namedSpec(
    "optional choice of a min-2 repeat or its word",
    bag(optional(choice(repeated(m("A"), { min: 2, max: 3 }), m("A"))), optional(m("X")))
  ),
  namedSpec(
    "min-2 repeat beside a max-1 repeat of its word",
    bag(optional(repeated(m("A"), { min: 2, max: 2 })), optional(repeated(m("A"), { max: 1 })), optional(m("X")))
  ),
  namedSpec(
    "min-2 repeat beside an optional of its word",
    bag(repeated(m("A"), { min: 2, max: 3 }), optional(m("A")), optional(m("X")))
  ),
  // A conditional needs what the branch its condition picks needs (B8).
  namedSpec("conditional bag item with a required then", bag(optional(named("l", m("L"))), conditional("l", p("P")))),
  namedSpec(
    "conditional bag item with a required else",
    bag(optional(named("v", p("V"))), conditional("v", optional(m("E")), m("N")))
  ),
  namedSpec(
    "conditional bag item with a required word in each branch",
    bag(optional(named("v", p("V"))), conditional("v", m("E"), m("N")))
  ),
  namedSpec(
    "conditional as a choice option in a bag",
    bag(optional(named("l", m("L"))), choice(conditional("l", m("A"), m("Y")), m("B")))
  ),
  namedSpec(
    "conditional in a seq bag item",
    bag(optional(named("l", m("L"))), seq(optional(m("X")), conditional("l", m("A"), m("Y"))))
  ),
  namedSpec(
    "conditional on a name inside a repeat's item",
    bag(optional(repeated(named("r", m("R")), { max: 2 })), conditional("r", m("A"), m("Y")))
  ),
  namedSpec(
    "conditional on a named repeat",
    bag(optional(named("r", repeated(m("R"), { max: 2 }))), conditional("r", m("A"), m("Y")))
  ),
  namedSpec(
    "conditional on a name inside a choice",
    bag(optional(choice(named("c", m("C")), m("D"))), conditional("c", m("A"), m("Y")))
  ),
  namedSpec(
    "conditional on a name inside an optional in a seq",
    bag(optional(seq(m("X"), optional(named("o", m("O"))))), conditional("o", m("A"), m("Y")))
  ),
  // An argument declared `required: false` matches as that argument inside an `optional`.
  namedSpec("arguments declared not required in a seq", seq(mf("A"), pf("P"), af(), m("B"))),
  namedSpec("arguments declared not required in a bag", bag(mf("A"), pf("P"), af(), m("B"))),
  namedSpec("arguments declared not required as choice options", seq(choice(mf("A"), pf("P"), af()), m("B"))),
  namedSpec(
    "arguments declared not required in a repeat's item",
    bag(repeated(seq(mf("A"), pf("P"), af(), m("B")), { max: 2 }), optional(m("X")))
  ),
  // A lone parameter word: complete where its parameter declares `optionalValue`, reported where it does not.
  namedSpec("lone words of parameters with and without optionalValue", bag(optional(pv("V")), optional(p("P")))),
  namedSpec("required parameter declaring optionalValue in a seq", seq(pv("V"), optional(m("A")))),
  namedSpec("parameter declared required", bag(pr("P"), optional(m("A")))),
  // One parameter word declared with and without `optionalValue`: a later word rebinds the lone word.
  namedSpec(
    "choice of a word needing its value and the same word declaring optionalValue",
    choice(seq(p("P"), m("A")), seq(pv("P"), m("B")))
  ),
  namedSpec(
    "choice of a word needing its value and the same word declaring optionalValue, sharing a later word",
    choice(seq(p("P"), choice(seq(m("A"), m("B")))), seq(pv("P"), m("A")))
  ),
  namedSpec(
    "optional choice of a word with and without optionalValue in a bag",
    bag(optional(choice(seq(p("P"), m("B")), seq(pv("P"), m("A")))), optional(m("C")))
  ),
  // A bare value goes to the option of its type, and to any option when none takes its type.
  namedSpec("choice of bare values of two types", choice(anon(), astr())),
  namedSpec("choice of bare values of two types in a bag", bag(optional(choice(anon(), astr())), optional(m("A")))),
  namedSpec(
    "repeated choice of bare values of two types",
    bag(repeated(choice(anon(), astr()), { max: 3 }), optional(m("A")))
  ),
  namedSpec("choice of seqs ending in bare values of two types", choice(seq(m("A"), anon()), seq(m("A"), astr()))),
  namedSpec(
    "typed choice whose later option holds a bare value not required before a required one",
    choice(astr(), seq(af(), anon()))
  ),
  namedSpec(
    "continued repeat of a typed option holds a value to its tier",
    bag(choice(repeated(anon(), { max: 3 }), repeated(astr(), { max: 3 })), optional(m("X")))
  ),
  // An anonymous argument whose tile id names no type takes a value of every type.
  namedSpec("choice of a number argument and an untyped one", choice(anon(), aany())),
  namedSpec("choice of an untyped argument and a number one", choice(aany(), anon())),
  namedSpec("untyped argument in a seq before a number option", choice(seq(aany(), m("A")), anon())),
  namedSpec(
    "choice of typed arguments and an untyped one in a bag",
    bag(optional(choice(anon(), astr(), aany())), optional(m("A")))
  ),
  // A value of an undeclared type goes to the untyped argument, a number to the repeat of its type.
  namedSpec("choice of a repeated number argument and an untyped one", choice(repeated(anon()), aany())),
  namedSpec(
    "choice of a repeated number argument and an untyped one in a bag",
    bag(choice(repeated(anon()), aany()), optional(m("X")))
  ),
  namedSpec("untyped argument in a seq before a repeated number option", choice(seq(aany(), m("A")), repeated(anon()))),
  // A conditional keeps the branch it took where the match around it took tiles, with or without a tile of its own.
  namedSpec(
    "conditional keeps an else branch matched with no tile",
    bag(named("n", m("A")), seq(m("C"), conditional("n", repeated(m("B")), repeated(m("D")))))
  ),
  // A nested bag's item has its first match inside the first match of the item that holds the bag.
  namedSpec("nested bag item without a first match", bag(seq(m("S"), bag(repeated(m("A")), repeated(m("B")))), m("Y"))),
  namedSpec("nested seq in place of the nested bag", bag(seq(m("S"), seq(repeated(m("A")), repeated(m("B")))), m("Y"))),
  // A nested bag judges its items without a first match where its own first match ends.
  namedSpec(
    "nested bag judged where its first match ends",
    bag(bag(seq(m("C"), named("n", repeated(m("A")))), conditional("n", m("B"))), m("X"))
  ),
  namedSpec(
    "flat bag judged at the end of the call",
    bag(seq(m("C"), named("n", repeated(m("A")))), conditional("n", m("B")), m("X"))
  ),
];

/**
 * The named call specs compared in the usage corpus's environment, where no
 * conversion reaches or leaves a struct type (`Seat`, `Piece`), so a value's
 * converted tier differs from its last one, and where the registry resolves
 * `kSeatAlias` to `Seat`. Each lists the types of its sequences' bare values.
 */
export const TYPED_CALL_SPECS: readonly TypedCallSpec[] = [
  // The exact tier compares the types the names resolve to.
  typedSpec("choice of a number and a list of numbers", choice(anon(), anonOf(kNumberListName)), [
    "number",
    "string",
    kNumberListName,
    "Seat",
  ]),
  typedSpec("choice of a number and an alias of a struct", choice(anon(), anonOf(kSeatAlias)), [
    "number",
    "string",
    "Seat",
    "Piece",
  ]),
  // The converted tier differs from the last one, at the top, in nested choices and in a repeat.
  typedSpec("typed choice of a struct and a number", choice(anonOf("Seat"), anon()), [
    "number",
    "boolean",
    "Seat",
    "Piece",
  ]),
  typedSpec(
    "nested typed choices whose inner and outer tiers differ",
    choice(bag(optional(choice(anonOf("Seat"), astr())), optional(anon()))),
    ["number", "string", "boolean", "Seat", "Piece"]
  ),
  typedSpec(
    "typed choice of a struct and a number inside a repeat",
    bag(repeated(choice(anonOf("Seat"), anon()), { max: 3 }), optional(m("X"))),
    ["number", "boolean", "Seat", "Piece"]
  ),
  // A continued value is held to its tier among the anonymous arguments of the outermost choice.
  typedSpec(
    "continued repeat of a number option beside a struct option",
    bag(choice(repeated(anon(), { max: 3 }), anonOf("Seat")), optional(m("X"))),
    ["number", "boolean", "Seat"]
  ),
  typedSpec(
    "continued repeat of a typed choice beside a struct option",
    bag(choice(repeated(choice(anon(), anonOf("Seat")), { max: 3 }), anonOf("Piece")), optional(m("X"))),
    ["number", "Seat", "Piece"]
  ),
  // An earlier option fails after a leaf it may leave out took the tile it needs further on, and a later option takes it.
  typedSpec("earlier option needs the word its optional took", choice(seq(optional(m("A")), m("A")), m("A")), []),
  typedSpec("earlier option needs the value its argument not required took", choice(seq(af(), anon()), anon()), [
    "number",
    "string",
  ]),
  typedSpec(
    "earlier option needs the value its argument not required took, of a struct",
    choice(seq(af(), anonOf("Seat")), astr()),
    ["number", "string", "Seat", "Piece"]
  ),
];

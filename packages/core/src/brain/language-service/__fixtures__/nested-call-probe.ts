/**
 * The nested-call probe module: host types, conversions and calls that stand
 * in one another's argument values, for the specs that hold the tile
 * picker to no silence, to the parse and to offers that lead to an accepted
 * side there, and for the direct specs of a call whose result waits for a
 * reader while a value inside its argument is open, of struct values whose
 * accessors reach an accepted type one to three deep, and of the reach
 * through operators. Spec files import this module by relative path; no
 * build compiles it.
 *
 * The module holds the base calls below and the families it is given, among
 * those `nestedCallProbe.families` lists: special struct sensors, struct
 * values that reach the base calls' types through accessors, what a host
 * registers on the operator table, or holders that turn a value away by its
 * type and the sensors that stand as that value. A walk takes one family, so
 * it costs what that family adds; a direct spec may take two. Install the
 * module beside core's module as `nestedCallProbe.module(...families)`, or
 * create both as `nestedCallProbe.createEnvironment(...families)`;
 * `nestedCallProbe.sides(...)` gives a spec the helpers that name an
 * environment's tiles by short names, ask the picker and the compiler about a
 * side, and walk a side tile by tile along the picker's offers. The base
 * defines two host structs, `Outer` (fields `n` a number, `flag` a boolean,
 * `inner` an `Inner`) and `Inner` (fields `m` a number, `s` a string), each
 * with an accessor tile per field; and the conversions boolean -> `Inner` and
 * `Inner` -> `Outer`, so a core type reaches a host type.
 * Notation: `anon(T)` an anonymous bare value of type `T`, `p(word)` a
 * parameter with a value, `m(word)` a modifier.
 *
 * Base calls. Actuators (DO side):
 *   takeOuter     anon(Outer)
 *   takeNumber    anon(number), optional p(amount)       amount: number
 *   takeInner     anon(Inner), optional m(fast)
 *   takeText      anon(string)
 *   takeFlag      anon(boolean)
 *   takeAnything  anon(any)
 *   mix           optional anon(number), optional p(outer), optional
 *                 p(toggle), optional p(anything), optional m(fast)
 *                 outer: Outer, toggle: boolean, anything: any
 *   pair          seq(p(outer), p(amount))
 * Inline sensors (either side, inside expressions):
 *   someOuter     -> Outer, no argument
 *   someNumber    -> number, no argument
 *   someFlag      -> boolean, no argument
 *   someAnything  -> any, no argument
 *   outerOf       -> Outer, optional anon(number), optional m(fast)
 *   outerFrom     -> Outer, anon(number) required; it declares no word
 *   numberOf      -> number, optional anon(Outer), optional m(slow)
 *   sizeOfInner   -> number, anon(Inner) required; a boolean reaches it by conversion
 *   flagOf        -> boolean, optional anon(number)
 * Statement sensors (WHEN side, at its head):
 *   checkInner    -> boolean, anon(Inner)
 *   watch         -> boolean, optional anon(number), optional p(outer)
 *   find          -> Outer, optional anon(number)
 *
 * Family `endingWord`, struct sensors that a word ends right after their
 * tile, only after a value or another word, or not at all (inline):
 *   outerWordFirst       -> Outer, seq(optional m(fast), anon(number)): after
 *                           its number no word ends it
 *   outerMaybeWordFirst  -> Outer, optional seq(m(slow), anon(number)): `slow`
 *                           leaves it waiting for its number
 *   outerWordLast        -> Outer, seq(anon(number), m(fast)): its word comes
 *                           only after its number
 *   outerNumberMaybeFast -> Outer, anon(number) required, optional m(fast):
 *                           `fast` ends it only after its number
 *   outerAmountNumberSlow -> Outer, seq(p(amount), anon(number), m(slow)):
 *                           three tiles before the word that ends it
 *   outerMaybeFastAmount -> Outer, seq(optional m(fast), p(amount)): no word
 *                           ends it
 *   outerNumberFastOrText -> Outer, choice(seq(anon(number), m(fast)),
 *                           seq(anon(string))): only the number's option
 *                           ends in a word
 *   outerAmountToggleSlow -> Outer, seq(p(amount), p(toggle), m(slow)): four
 *                           tiles before the word that ends it
 *   outerFastAndSlow     -> Outer, m(fast) and m(slow) both required: the
 *                           second word ends it
 *   outerFastThenSlow    -> Outer, seq(m(fast), m(slow)): `slow` ends it only
 *                           after `fast`
 *   outerMaybeFastSlowAmount -> Outer, optional m(fast), optional
 *                           seq(m(slow), p(amount)): complete alone; `slow`
 *                           starts a sequence that ends on a value
 * Of these, `outerMaybeWordFirst` and `outerMaybeFastSlowAmount` are complete
 * with no argument, and no word is the last tile of `outerWordFirst` or
 * `outerMaybeFastAmount`. A word ends `outerWordLast`, `outerNumberMaybeFast`,
 * `outerAmountNumberSlow`, `outerNumberFastOrText` and
 * `outerAmountToggleSlow` only after a value, and `outerFastAndSlow` and
 * `outerFastThenSlow` only after another word. Where its result waits for a
 * reader, the tile picker offers `outerWordFirst`, `outerMaybeFastAmount` and
 * each of the seven a word ends only after another tile only as the whole
 * content of a group, whose closed form an accessor reads, and the word `slow`
 * of `outerMaybeFastSlowAmount` only in a group (the limit of invariant 22 of
 * `tile-suggestions.instructions.md`).
 *
 * Family `valueTypeChoice`, struct sensors a word ends right after their tile
 * whose bare value of one type leaves that word reachable and of another does
 * not (inline):
 *   outerMaybeNumberFastOrText -> Outer, choice(seq(optional anon(number),
 *                           m(fast)), anon(string)): a string selects the
 *                           option with no word
 *   outerMaybeNumberMaybeTextMaybeFast -> Outer, optional anon(number),
 *                           optional anon(string), optional m(fast): complete
 *                           alone; `fast` follows a value of either type
 *   outerMaybeAnythingFastOrText -> Outer, choice(seq(optional anon(any),
 *                           m(fast)), anon(string)): every value, a string
 *                           included, takes the `any` option
 *   outerMaybeInnerFastOrNumber -> Outer, choice(seq(optional anon(Inner),
 *                           m(fast)), anon(number)): a number selects the
 *                           option with no word
 *   outerMaybeNumberFastOrTextSlowOrFlag -> Outer, choice(seq(optional
 *                           anon(number), m(fast)), seq(anon(string),
 *                           m(slow)), anon(boolean)): three options; a
 *                           boolean selects the one with no word
 *   outerMaybeInnerFastOrOuter -> Outer, choice(seq(optional anon(Inner),
 *                           m(fast)), anon(Outer)): an `Outer` selects the
 *                           option with no word, and its field `inner`
 *                           reaches the other option
 *   outerMaybeNumberFastOrAnything -> Outer, choice(seq(optional
 *                           anon(number), m(fast)), anon(any)): a value of
 *                           a type no argument declares takes the `any`
 *                           option, which has no word
 * A word placed right after its tile ends each of them, so the picker offers
 * each bare where its result waits; inside its bare argument there it offers
 * a value of a type only where that word stays reachable after a value of
 * that type (invariant 22): no string in `outerMaybeNumberFastOrText`'s, no
 * number in `outerMaybeInnerFastOrNumber`'s, no boolean in
 * `outerMaybeNumberFastOrTextSlowOrFlag`'s, and after an `Outer` value in
 * `outerMaybeInnerFastOrOuter`'s and in `outerMaybeNumberFastOrAnything`'s
 * only the accessor whose field keeps the word reachable (`inner`, `n`); the
 * test withholds no type the arguments of the other two take.
 *
 * Family `deepStruct`, struct values, each a literal tile, whose accessors
 * (one tile per field) reach the base calls' types one to three deep:
 *   Shell  fields `outer` an `Outer`, `note` a `Note`: an `Outer` is one
 *          accessor away, an `Inner` two (`outer`, `inner`)
 *   Husk   field `shell` a `Shell`: an `Outer` is two accessors away, an
 *          `Inner` three
 *   Note   field `text` a string: a string is one accessor away
 *   Crate  field `note` a `Note`: a string is two accessors away, and no
 *          other type is
 *   Tag    no field: it reaches no type a base call takes, and stands only
 *          where a value of every type does
 *
 * Family `hostOperators`, what a host registers on the operator table: host
 * types, each with a literal tile, overloads of core operators over them, and
 * operators of its own, each with a tile (`registerOperator`,
 * `operatorOverloads.binary`); and two number sensors:
 *   Dial   field `level` a number; `add` takes it with a number to a number
 *          and with a string to an `Outer`, so its right operand decides the
 *          result; `sub` takes it with an `Inner` to an `Outer`, and a
 *          boolean converts to an `Inner`, a conversion the compiler does not
 *          apply to `sub`'s right operand
 *   Seal   a struct with no field; `mul` takes two to a `Seal`: no accessor or
 *          operator reaches a type a base call takes
 *   Mood   an enum (`calm`, `bold`), which equal-to and not-equal-to compare
 *   loosely, tightly  operators of the host, both taking two booleans to an
 *          `Inner`; `loosely` binds looser than every comparison (85),
 *          `tightly` tighter than less-than (105)
 *   Gauge  a struct with no field, which no conversion takes to another
 *          type; `over`, an operator of the host binding tighter than
 *          multiply (135), takes a `Mood` with a number or a boolean to a
 *          `Gauge`, and `sub` takes a `Gauge` with a number to a number: only
 *          an arithmetic operator carries the result of `over` on, and after
 *          a sensor's argument value every arithmetic operator binds inside
 *          that argument, so `sizeOfInner` (complete only with its argument)
 *          is a right operand of `over` only in a group, and `numberOf` and
 *          `flagOf` (complete alone) take an argument there only where a word
 *          after it ends them
 *   Leaf   field `txt` a string; `add` takes a `Mood` with a number to a
 *          `Leaf`, which only the accessor of the closed group reads to a
 *          type a base call takes (`( $Mood add 1 ) . txt`), and `mul` takes
 *          two to a `Leaf`
 *   numberFast     -> number, m(fast) required (inline): the word right after
 *          its tile ends it, so `sub` binds to `$Mood over numberFast fast`
 *          whole, and `numberFast` is a right operand of `over` bare
 *   numberThenSlow -> number, seq(anon(number), m(slow)) (inline): its word
 *          comes only after its number, so it is a right operand of `over`
 *          only in a group
 *
 * Family `heldValue`, holders that tell their bare values apart by type, a
 * one-option choice around a bag as the usage corpus's `place` and `score`
 * are ("Typed Bare Values" of `docs/devs/call-spec-matching.md`), so a second
 * value of a filled type is turned away and held (`ErrorExpr.turnedAway`),
 * and `Outer` sensors that stand as such a held value (each sensor inline but
 * the statement sensor `checkOuterNumber`):
 *   holdOuterNumber      actuator, choice(bag(optional anon(Outer), optional
 *                        anon(number)))
 *   holdOuterInner       actuator, choice(bag(optional anon(Outer), optional
 *                        anon(Inner)))
 *   checkOuterNumber     -> boolean, statement sensor, the spec of
 *                        `holdOuterNumber`
 *   numberOfOuterNumber  -> number, the spec of `holdOuterNumber`: a holder
 *                        standing in another call's argument and in a group
 *   outerMaybeFast       -> Outer, optional m(fast): a word alone
 *   outerFastOrAmount    -> Outer, optional m(fast), optional p(amount): a
 *                        word and a parameter with a value
 *   outerNumberSlow      -> Outer, seq(anon(number), m(slow)): a value before
 *                        the word that ends it
 *   outerOfInner         -> Outer, optional anon(Inner), optional m(fast): a
 *                        call waiting for a reader inside a held call
 * After `holdOuterNumber $Outer`, a second `Outer` value is held: its readers
 * are the accessors that reach a number (`n`, and `m` through `inner`), and
 * a held call takes its own words and values as any call whose result waits
 * for a reader does (invariants 22 and 24 of
 * `tile-suggestions.instructions.md`).
 *
 * Value tiles: a literal and a variable of `Outer` and of `Inner`, a variable
 * of the `any` type, a number literal, a string literal and a number variable;
 * a literal of each struct and enum a family defines.
 * Every action key, word and value label starts with `nest.`.
 */

import assert from "node:assert/strict";

import type { WendooModule, WendooModuleApi } from "@wendoo/core";
import { coreModule, createHostActuator, createHostSensor, createWendooEnvironment, Dict, List } from "@wendoo/core";
import type { BrainServices, IBrainTileDef, ITileCatalog } from "@wendoo/core/brain";
import { mkVariableTileId, RuleSide, TilePlacement } from "@wendoo/core/brain";
import { parseBrainTilesOpenEnd, parseRule, TypeDiagCode } from "@wendoo/core/brain/compiler";
import { buildInsertionContext, suggestTiles } from "@wendoo/core/brain/language-service";
import { BrainTileLiteralDef, BrainTileOperatorDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  type BrainActionCallSpec,
  bag,
  CoreOpId,
  CoreTypeIds,
  choice,
  FALSE_VALUE,
  mkCallDef,
  mkClosedStructValueByName,
  mkNumberValue,
  mkStringValue,
  mkTypeId,
  mod,
  NativeType,
  NIL_VALUE,
  optional,
  param,
  type StructTypeDef,
  seq,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  TARGET_TYPE_ATOM_BASE,
  TRUE_VALUE,
  type TypeId,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";

/** The prefix of every probe action key, word id and value label. */
const kPrefix = "nest.";

/** The id the module installs under. */
const kModuleId = "nested-call-probe";

/** The fields of each probe struct, as name and type name. */
const kStructs: Record<string, readonly (readonly [string, string])[]> = {
  Inner: [
    ["m", "number"],
    ["s", "string"],
  ],
  Outer: [
    ["n", "number"],
    ["flag", "boolean"],
    ["inner", "Inner"],
  ],
  Tag: [],
  Note: [["text", "string"]],
  Crate: [["note", "Note"]],
  Shell: [
    ["outer", "Outer"],
    ["note", "Note"],
  ],
  Husk: [["shell", "Shell"]],
  Dial: [["level", "number"]],
  Seal: [],
  Gauge: [],
  Leaf: [["txt", "string"]],
};

/** The structs the base defines, each after the types of its fields. */
const kBaseStructs: readonly string[] = ["Inner", "Outer"];

/** The type id of `name`: a core type (`number`, `string`, `boolean`, `any`) or a probe struct. */
function typeIdOf(name: string): TypeId {
  switch (name) {
    case "number":
      return CoreTypeIds.Number;
    case "string":
      return CoreTypeIds.String;
    case "boolean":
      return CoreTypeIds.Boolean;
    case "any":
      return CoreTypeIds.Any;
    default:
      return mkTypeId(NativeType.Struct, name);
  }
}

/** `m(word)`, `p(word)` and `anon(T)` of the header's notation, over the probe's words and types. */
const m = (word: string) => mod(`${kPrefix}${word}`);
const p = (word: string) => param(`${kPrefix}${word}`);
const anon = (type: string) =>
  type === "any" ? param(`${kPrefix}value`, { anonymous: true }) : param(`anon.${type}`, { anonymous: true });

/** One probe action: its key after the prefix, its kind, its call spec and, for a sensor, its result. */
type ProbeAction =
  | { key: string; kind: "actuator"; spec: BrainActionCallSpec }
  | { key: string; kind: "sensor"; spec: BrainActionCallSpec; result: string; inline: boolean };

/** The base calls every environment holds, as the header lists them. */
const kBaseActions: readonly ProbeAction[] = [
  { key: "takeOuter", kind: "actuator", spec: bag(anon("Outer")) },
  { key: "takeNumber", kind: "actuator", spec: bag(anon("number"), optional(p("amount"))) },
  { key: "takeInner", kind: "actuator", spec: bag(anon("Inner"), optional(m("fast"))) },
  { key: "takeText", kind: "actuator", spec: bag(anon("string")) },
  { key: "takeFlag", kind: "actuator", spec: bag(anon("boolean")) },
  { key: "takeAnything", kind: "actuator", spec: bag(anon("any")) },
  {
    key: "mix",
    kind: "actuator",
    spec: bag(
      optional(anon("number")),
      optional(p("outer")),
      optional(p("toggle")),
      optional(p("anything")),
      optional(m("fast"))
    ),
  },
  { key: "pair", kind: "actuator", spec: bag(seq(p("outer"), p("amount"))) },
  { key: "someOuter", kind: "sensor", spec: bag(), result: "Outer", inline: true },
  { key: "someNumber", kind: "sensor", spec: bag(), result: "number", inline: true },
  { key: "someFlag", kind: "sensor", spec: bag(), result: "boolean", inline: true },
  { key: "someAnything", kind: "sensor", spec: bag(), result: "any", inline: true },
  {
    key: "outerOf",
    kind: "sensor",
    spec: bag(optional(anon("number")), optional(m("fast"))),
    result: "Outer",
    inline: true,
  },
  { key: "outerFrom", kind: "sensor", spec: bag(anon("number")), result: "Outer", inline: true },
  {
    key: "numberOf",
    kind: "sensor",
    spec: bag(optional(anon("Outer")), optional(m("slow"))),
    result: "number",
    inline: true,
  },
  { key: "sizeOfInner", kind: "sensor", spec: bag(anon("Inner")), result: "number", inline: true },
  { key: "flagOf", kind: "sensor", spec: bag(optional(anon("number"))), result: "boolean", inline: true },
  { key: "checkInner", kind: "sensor", spec: bag(anon("Inner")), result: "boolean", inline: false },
  {
    key: "watch",
    kind: "sensor",
    spec: bag(optional(anon("number")), optional(p("outer"))),
    result: "boolean",
    inline: false,
  },
  { key: "find", kind: "sensor", spec: bag(optional(anon("number"))), result: "Outer", inline: false },
];

/** The struct sensors of the family `endingWord`, as the header lists them. */
const kEndingWordActions: readonly ProbeAction[] = [
  {
    key: "outerWordFirst",
    kind: "sensor",
    spec: bag(seq(optional(m("fast")), anon("number"))),
    result: "Outer",
    inline: true,
  },
  {
    key: "outerMaybeWordFirst",
    kind: "sensor",
    spec: bag(optional(seq(m("slow"), anon("number")))),
    result: "Outer",
    inline: true,
  },
  { key: "outerWordLast", kind: "sensor", spec: bag(seq(anon("number"), m("fast"))), result: "Outer", inline: true },
  {
    key: "outerNumberMaybeFast",
    kind: "sensor",
    spec: bag(anon("number"), optional(m("fast"))),
    result: "Outer",
    inline: true,
  },
  {
    key: "outerAmountNumberSlow",
    kind: "sensor",
    spec: bag(seq(p("amount"), anon("number"), m("slow"))),
    result: "Outer",
    inline: true,
  },
  {
    key: "outerMaybeFastAmount",
    kind: "sensor",
    spec: bag(seq(optional(m("fast")), p("amount"))),
    result: "Outer",
    inline: true,
  },
  {
    key: "outerNumberFastOrText",
    kind: "sensor",
    spec: bag(choice(seq(anon("number"), m("fast")), seq(anon("string")))),
    result: "Outer",
    inline: true,
  },
  {
    key: "outerAmountToggleSlow",
    kind: "sensor",
    spec: bag(seq(p("amount"), p("toggle"), m("slow"))),
    result: "Outer",
    inline: true,
  },
  { key: "outerFastAndSlow", kind: "sensor", spec: bag(m("fast"), m("slow")), result: "Outer", inline: true },
  { key: "outerFastThenSlow", kind: "sensor", spec: bag(seq(m("fast"), m("slow"))), result: "Outer", inline: true },
  {
    key: "outerMaybeFastSlowAmount",
    kind: "sensor",
    spec: bag(optional(m("fast")), optional(seq(m("slow"), p("amount")))),
    result: "Outer",
    inline: true,
  },
];

/** The struct sensors of the family `valueTypeChoice`, as the header lists them. */
const kValueTypeChoiceActions: readonly ProbeAction[] = [
  {
    key: "outerMaybeNumberFastOrText",
    kind: "sensor",
    spec: bag(choice(seq(optional(anon("number")), m("fast")), anon("string"))),
    result: "Outer",
    inline: true,
  },
  {
    key: "outerMaybeNumberMaybeTextMaybeFast",
    kind: "sensor",
    spec: bag(optional(anon("number")), optional(anon("string")), optional(m("fast"))),
    result: "Outer",
    inline: true,
  },
  {
    key: "outerMaybeAnythingFastOrText",
    kind: "sensor",
    spec: bag(choice(seq(optional(anon("any")), m("fast")), anon("string"))),
    result: "Outer",
    inline: true,
  },
  {
    key: "outerMaybeInnerFastOrNumber",
    kind: "sensor",
    spec: bag(choice(seq(optional(anon("Inner")), m("fast")), anon("number"))),
    result: "Outer",
    inline: true,
  },
  {
    key: "outerMaybeNumberFastOrTextSlowOrFlag",
    kind: "sensor",
    spec: bag(choice(seq(optional(anon("number")), m("fast")), seq(anon("string"), m("slow")), anon("boolean"))),
    result: "Outer",
    inline: true,
  },
  {
    key: "outerMaybeInnerFastOrOuter",
    kind: "sensor",
    spec: bag(choice(seq(optional(anon("Inner")), m("fast")), anon("Outer"))),
    result: "Outer",
    inline: true,
  },
  {
    key: "outerMaybeNumberFastOrAnything",
    kind: "sensor",
    spec: bag(choice(seq(optional(anon("number")), m("fast")), anon("any"))),
    result: "Outer",
    inline: true,
  },
];

/**
 * A family an environment holds beside the base calls: `endingWord`, struct
 * sensors a word ends right after their tile, only after a value or another
 * word, or not at all; `valueTypeChoice`, struct sensors a word ends right
 * after their tile whose bare value of one type leaves that word reachable and
 * of another does not; `deepStruct`, struct values whose accessors reach the
 * base calls' types one to three deep, or reach none of them; `hostOperators`,
 * host types, operator overloads and operators of a host's own, and number
 * sensors a word ends right after their tile or only after a value;
 * `heldValue`, holders that turn a second value of a filled type away and the
 * `Outer` sensors that stand as that held value.
 */
export type ProbeFamily = "endingWord" | "valueTypeChoice" | "deepStruct" | "hostOperators" | "heldValue";

/** The number sensors of the family `hostOperators`, as the header lists them. */
const kHostOperatorActions: readonly ProbeAction[] = [
  { key: "numberFast", kind: "sensor", spec: bag(m("fast")), result: "number", inline: true },
  { key: "numberThenSlow", kind: "sensor", spec: bag(seq(anon("number"), m("slow"))), result: "number", inline: true },
];

/** The spec of the holders of the family `heldValue` that tell an `Outer` from a number. */
const kOuterNumberHolder: BrainActionCallSpec = choice(bag(optional(anon("Outer")), optional(anon("number"))));

/** The holders and `Outer` sensors of the family `heldValue`, as the header lists them. */
const kHeldValueActions: readonly ProbeAction[] = [
  { key: "holdOuterNumber", kind: "actuator", spec: kOuterNumberHolder },
  { key: "holdOuterInner", kind: "actuator", spec: choice(bag(optional(anon("Outer")), optional(anon("Inner")))) },
  { key: "checkOuterNumber", kind: "sensor", spec: kOuterNumberHolder, result: "boolean", inline: false },
  { key: "numberOfOuterNumber", kind: "sensor", spec: kOuterNumberHolder, result: "number", inline: true },
  { key: "outerMaybeFast", kind: "sensor", spec: bag(optional(m("fast"))), result: "Outer", inline: true },
  {
    key: "outerFastOrAmount",
    kind: "sensor",
    spec: bag(optional(m("fast")), optional(p("amount"))),
    result: "Outer",
    inline: true,
  },
  { key: "outerNumberSlow", kind: "sensor", spec: bag(seq(anon("number"), m("slow"))), result: "Outer", inline: true },
  {
    key: "outerOfInner",
    kind: "sensor",
    spec: bag(optional(anon("Inner")), optional(m("fast"))),
    result: "Outer",
    inline: true,
  },
];

/** The sensors each family adds to the base calls. */
const kFamilyActions: Record<ProbeFamily, readonly ProbeAction[]> = {
  endingWord: kEndingWordActions,
  valueTypeChoice: kValueTypeChoiceActions,
  deepStruct: [],
  hostOperators: kHostOperatorActions,
  heldValue: kHeldValueActions,
};

/** The structs each family defines beside the base's, each after the types of its fields, with a literal tile each. */
const kFamilyStructs: Record<ProbeFamily, readonly string[]> = {
  endingWord: [],
  valueTypeChoice: [],
  deepStruct: ["Tag", "Note", "Crate", "Shell", "Husk"],
  hostOperators: ["Dial", "Seal", "Gauge", "Leaf"],
  heldValue: [],
};

/**
 * The calls a family adds to the alphabet of the walk that asks every offer
 * for an accepted side (`tile-suggestions-live-offers.spec.ts`), so it places
 * them where a value stands: in the family `hostOperators`, as the right
 * operand of `over`, a base sensor complete only with its argument, one
 * complete alone that declares no word, and the family's two number sensors;
 * in the family `heldValue`, as a held value or inside one, the inline holder,
 * the `Outer` sensor that takes a word and a parameter, and the base's
 * `outerFrom`, whose number is required and which declares no word (the
 * family's other sensors are walked as heads only, which keeps the walk's
 * cost near the other families').
 */
const kFamilyAlphabetCalls: Record<ProbeFamily, readonly string[]> = {
  endingWord: [],
  valueTypeChoice: [],
  deepStruct: [],
  hostOperators: ["sizeOfInner", "flagOf", "numberFast", "numberThenSlow"],
  heldValue: ["numberOfOuterNumber", "outerFastOrAmount", "outerFrom"],
};

/** Every family, each walked in an environment of its own. */
const kFamilies: readonly ProbeFamily[] = ["endingWord", "valueTypeChoice", "deepStruct", "hostOperators", "heldValue"];

/** A value of type `name`: a struct holds a value in each field, nil for a struct field. */
function valueOf(api: WendooModuleApi, name: string): Value {
  switch (name) {
    case "number":
      return mkNumberValue(1);
    case "string":
      return mkStringValue("s");
    case "boolean":
      return TRUE_VALUE;
    default: {
      const def = api.brainServices.runtime.types.get(typeIdOf(name)) as StructTypeDef;
      const fields = new Dict<string, Value>();
      for (const [field, type] of kStructs[name]) {
        fields.set(field, type in kStructs ? NIL_VALUE : valueOf(api, type));
      }
      return mkClosedStructValueByName(def, fields);
    }
  }
}

/** The type id of the enum of the family `hostOperators`, and its symbols. */
const kMoodTypeId: TypeId = mkTypeId(NativeType.Enum, "Mood");
const kMoodSymbols: readonly string[] = ["calm", "bold"];

/** An overload: its left operand's, right operand's and result's type names. */
type ProbeOverload = readonly [string, string, string];

/** The operators of the family `hostOperators` a host registers as its own: id, precedence and overloads. */
const kHostOperators: readonly (readonly [string, number, readonly ProbeOverload[]])[] = [
  [`${kPrefix}loosely`, 85, [["boolean", "boolean", "Inner"]]],
  [`${kPrefix}tightly`, 105, [["boolean", "boolean", "Inner"]]],
  [
    `${kPrefix}over`,
    135,
    [
      ["Mood", "number", "Gauge"],
      ["Mood", "boolean", "Gauge"],
    ],
  ],
];

/** The overloads of core operators the family `hostOperators` registers: the operator and its overload. */
const kHostOverloads: readonly (readonly [string, ProbeOverload])[] = [
  [CoreOpId.Add, ["Dial", "number", "number"]],
  [CoreOpId.Add, ["Dial", "string", "Outer"]],
  [CoreOpId.Subtract, ["Dial", "Inner", "Outer"]],
  [CoreOpId.Multiply, ["Seal", "Seal", "Seal"]],
  [CoreOpId.Subtract, ["Gauge", "number", "number"]],
  [CoreOpId.Add, ["Mood", "number", "Leaf"]],
  [CoreOpId.Multiply, ["Leaf", "Leaf", "Leaf"]],
];

/**
 * Installs what the family `hostOperators` adds beside its structs (see the
 * file header): the overloads of core operators over its types, the enum
 * `Mood` with a literal tile, and the host's own operators with a tile each.
 */
function installHostOperators(api: WendooModuleApi, atomId: number): void {
  const fn = { exec: () => NIL_VALUE };
  const familyTypeId = (name: string): TypeId => (name === "Mood" ? kMoodTypeId : typeIdOf(name));
  let fnId = TARGET_FUNC_ID_BASE + 1300;
  api.defineType({
    coreType: NativeType.Enum,
    typeId: kMoodTypeId,
    name: "Mood",
    atomId,
    symbols: List.from(kMoodSymbols.map((key) => ({ key, label: key, value: key }))),
    defaultKey: kMoodSymbols[0],
  });
  api.registerTile(
    new BrainTileLiteralDef(
      kMoodTypeId,
      { t: NativeType.Enum, typeId: kMoodTypeId, v: kMoodSymbols[0] } as Value,
      { valueLabel: `${kPrefix}mood`, persist: false },
      api.brainServices
    )
  );
  for (const [opId, [left, right, result]] of kHostOverloads) {
    api.brainServices.edit.operatorOverloads.binary(
      opId,
      familyTypeId(left),
      familyTypeId(right),
      familyTypeId(result),
      fnId++,
      fn,
      false
    );
  }
  for (const [opId, precedence, overloads] of kHostOperators) {
    api.registerOperator({
      spec: { id: opId, parse: { fixity: "infix", precedence, assoc: "left" } },
      overloads: overloads.map(([left, right, result]) => ({
        argTypes: [familyTypeId(left), familyTypeId(right)],
        resultType: familyTypeId(result),
        fnId: fnId++,
        fn: { exec: () => valueOf(api, result) },
      })),
    });
    api.registerTile(new BrainTileOperatorDef(opId, { placement: TilePlacement.EitherSide }, api.brainServices));
  }
}

/** The tile id of the probe variable of type `name`. */
const variableTileId = (name: string): string => mkVariableTileId(`${kPrefix}var.${name}`);

/** The nested-call probe module of the base calls and `families`; see the file header for what it registers. */
function nestedCallProbeModule(...families: ProbeFamily[]): WendooModule {
  const actions = [...kBaseActions, ...families.flatMap((family) => kFamilyActions[family])];
  const familyStructs = families.flatMap((family) => kFamilyStructs[family]);
  return {
    id: kModuleId,
    install(api: WendooModuleApi): void {
      let atom = TARGET_TYPE_ATOM_BASE + 600;
      for (const name of [...kBaseStructs, ...familyStructs]) {
        api.defineType({
          coreType: NativeType.Struct,
          typeId: typeIdOf(name),
          name,
          atomId: atom++,
          nominal: true,
          fields: List.from(
            kStructs[name].map(([field, type], fieldIndex) => ({ name: field, typeId: typeIdOf(type), fieldIndex }))
          ),
          accessors: true,
        });
      }
      if (families.includes("hostOperators")) installHostOperators(api, atom++);
      api.registerModifiers([
        { id: `${kPrefix}fast`, label: "fast" },
        { id: `${kPrefix}slow`, label: "slow" },
      ]);
      api.registerParameters([
        { id: `${kPrefix}amount`, dataType: CoreTypeIds.Number, label: "amount" },
        { id: `${kPrefix}outer`, dataType: typeIdOf("Outer"), label: "outer" },
        { id: `${kPrefix}toggle`, dataType: CoreTypeIds.Boolean, label: "toggle" },
        { id: `${kPrefix}anything`, dataType: CoreTypeIds.Any, label: "anything" },
        { id: `${kPrefix}value`, dataType: CoreTypeIds.Any, label: "value", hidden: true },
        { id: "anon.Outer", dataType: typeIdOf("Outer"), hidden: true },
        { id: "anon.Inner", dataType: typeIdOf("Inner"), hidden: true },
      ]);

      const literals: readonly (readonly [string, unknown])[] = [
        ["Outer", valueOf(api, "Outer")],
        ["Inner", valueOf(api, "Inner")],
        ["number", 1],
        ["string", "s"],
        ...familyStructs.map((name) => [name, valueOf(api, name)] as const),
      ];
      for (const [name, payload] of literals) {
        api.registerTile(
          new BrainTileLiteralDef(
            typeIdOf(name),
            payload,
            { valueLabel: `${kPrefix}${name.toLowerCase()}`, persist: false },
            api.brainServices
          )
        );
      }
      for (const name of ["Outer", "Inner", "any", "number"]) {
        api.registerTile(
          new BrainTileVariableDef(variableTileId(name), `${kPrefix}${name}`, typeIdOf(name), `${kPrefix}var.${name}`)
        );
      }

      api.registerConversion({
        id: TARGET_FUNC_ID_BASE + 1200,
        fromType: typeIdOf("Inner"),
        toType: typeIdOf("Outer"),
        cost: 1,
        fn: { exec: () => valueOf(api, "Outer") },
      });
      api.registerConversion({
        id: TARGET_FUNC_ID_BASE + 1201,
        fromType: CoreTypeIds.Boolean,
        toType: typeIdOf("Inner"),
        cost: 1,
        fn: { exec: () => valueOf(api, "Inner") },
      });

      let offset = 0;
      for (const action of actions) {
        const key = `${kPrefix}${action.key}`;
        const callDef = mkCallDef(action.spec);
        const ids = { actionId: TARGET_ACTION_ID_BASE + 1200 + offset, fnId: TARGET_FUNC_ID_BASE + 1202 + offset };
        offset++;
        if (action.kind === "actuator") {
          api.registerHostActuator(createHostActuator({ key, ...ids, callDef, fn: { exec: () => VOID_VALUE } }));
          continue;
        }
        const result =
          action.result === "boolean"
            ? FALSE_VALUE
            : action.result === "number" || action.result === "any"
              ? mkNumberValue(0)
              : valueOf(api, action.result);
        api.registerHostSensor(
          createHostSensor({
            key,
            ...ids,
            callDef,
            fn: { exec: () => result },
            outputType: typeIdOf(action.result),
            inline: action.inline,
          })
        );
      }
    },
  };
}

/** The core tiles a walk over the probe follows by id: both parentheses, the boolean literal `true`, the nil literal. */
const kOpenParenId = "tile.cf->open-paren";
const kCloseParenId = "tile.cf->close-paren";
const kTrueId = "tile.literal->boolean:<boolean>->true";
const kNilId = "tile.literal->nil:<nil>->nil";

/**
 * Whether a walk over the probe follows `tile`: every probe tile (its
 * actions, words, literals and variables), every operator, both parentheses,
 * the accessors of the probe structs, the boolean literal `true` and the nil
 * literal; never a factory tile.
 */
function isFollowed(tile: IBrainTileDef): boolean {
  if (tile.kind === "factory") return false;
  if (tile.kind === "operator") return true;
  if (tile.kind === "controlFlow") return tile.tileId === kOpenParenId || tile.tileId === kCloseParenId;
  if (tile.kind === "accessor") return Object.keys(kStructs).some((name) => tile.tileId.includes(`<${name}>`));
  if (tile.kind === "literal") {
    return tile.tileId.includes(kPrefix) || tile.tileId === kTrueId || tile.tileId === kNilId;
  }
  return tile.tileId.includes(kPrefix);
}

/** An environment of core's module and the probe module: its services and its one catalog, alone and as a list. */
interface ProbeEnvironment {
  readonly services: BrainServices;
  readonly catalog: ITileCatalog;
  readonly catalogs: List<ITileCatalog>;
}

/** Creates an environment of core's module and the probe module of `families`. */
function createProbeEnvironment(...families: ProbeFamily[]): ProbeEnvironment {
  const services = createWendooEnvironment({
    modules: [coreModule(), nestedCallProbeModule(...families)],
  }).brainServices;
  const catalog = services.edit.tiles;
  return { services, catalog, catalogs: List.from([catalog]) };
}

/** The most tiles a walk over the probe places after its head. */
const kWalkDepth = 3;

/**
 * Walks the tile picker's own offers over the probe in `env`. From every probe
 * actuator on a DO side and every probe sensor on a WHEN side, `ask` is called
 * once for each distinct side reached and returns the tiles the picker offers
 * after it; each followed tile among them (`isFollowed`) is placed after the
 * side and walked on, while fewer than three tiles follow the head. The sides
 * asked are the positions of the walk.
 */
function walkOffers(
  env: ProbeEnvironment,
  ask: (tiles: readonly IBrainTileDef[], side: RuleSide) => readonly IBrainTileDef[]
): void {
  const visited = new Set<string>();
  const visit = (tiles: readonly IBrainTileDef[], side: RuleSide, left: number): void => {
    const key = `${side} | ${tiles.map((tile) => tile.tileId).join(" ")}`;
    if (visited.has(key)) return;
    visited.add(key);
    const offered = ask(tiles, side);
    if (left === 0) return;
    for (const tile of offered) {
      if (isFollowed(tile)) visit([...tiles, tile], side, left - 1);
    }
  };
  for (const head of env.catalog.getAll().toArray()) {
    if (!head.tileId.includes(kPrefix)) continue;
    if (head.kind === "actuator") visit([head], RuleSide.Do, kWalkDepth);
    else if (head.kind === "sensor") visit([head], RuleSide.When, kWalkDepth);
  }
}

/** The tile id of the probe literal of type `name`: a probe struct, the enum `Mood`, `number` or `string`. */
function literalTileId(name: string): string {
  const kind = name === "number" || name === "string" ? name : name === "Mood" ? "enum" : "struct";
  return `tile.literal->${kind}:<${name}>->${kPrefix}${name.toLowerCase()}`;
}

/**
 * The tile and side helpers of one probe environment. A tile is named by a
 * short name: `$T` the probe variable of type `T`, `outer`, `inner`, `1` and
 * `text` the probe literals of `Outer`, `Inner`, a number and a string,
 * `shell` and `dial` the `Shell` and `Dial` literals, `nil`, `(` and `)`,
 * `.S.f` the accessor of field `f` of struct `S`, `fast`, `slow` and `amount`
 * the probe's words, the `add`, `sub`, `neg`, `not` and `=` operators, and a
 * probe call by its key; `services` are the environment's, for a spec that
 * registers more on them.
 */
function createProbeSides(...families: ProbeFamily[]) {
  const env = createProbeEnvironment(...families);
  const tileId = (name: string): string => {
    if (name.startsWith("$")) return variableTileId(name.slice(1));
    if (name.startsWith(".")) {
      const [, struct, field] = name.split(".");
      return `tile.accessor->struct:<${struct}>->${field}`;
    }
    switch (name) {
      case "(":
        return kOpenParenId;
      case ")":
        return kCloseParenId;
      case "nil":
        return kNilId;
      case "outer":
        return literalTileId("Outer");
      case "inner":
        return literalTileId("Inner");
      case "shell":
        return literalTileId("Shell");
      case "dial":
        return literalTileId("Dial");
      case "1":
        return literalTileId("number");
      case "text":
        return literalTileId("string");
      case "fast":
      case "slow":
        return `tile.modifier->${kPrefix}${name}`;
      case "amount":
        return `tile.parameter->${kPrefix}${name}`;
      case "add":
        return "tile.op->add";
      case "sub":
        return "tile.op->sub";
      case "neg":
        return "tile.op->neg";
      case "not":
        return "tile.op->not";
      case "=":
        return "tile.op->assign";
      default:
        return env.catalog.get(`tile.actuator->${kPrefix}${name}`) !== undefined
          ? `tile.actuator->${kPrefix}${name}`
          : `tile.sensor->${kPrefix}${name}`;
    }
  };
  const tile = (name: string): IBrainTileDef => {
    const found = env.catalog.get(tileId(name));
    assert.ok(found, name);
    return found;
  };
  const tiles = (names: readonly string[]) => names.map(tile);
  /** The tile ids the picker offers after `names` on `side`. */
  const offers = (names: readonly string[], side: RuleSide = RuleSide.Do): string[] => {
    const context = buildInsertionContext({ side, existingTiles: List.from(tiles(names)) });
    const offer = suggestTiles(context, env.catalogs, env.services);
    return [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef.tileId);
  };
  /** Whether the picker offers the tile `next` after `names` on `side`. */
  const offered = (names: readonly string[], next: string, side: RuleSide = RuleSide.Do): boolean =>
    offers(names, side).includes(tileId(next));
  /** Whether the compiler accepts `names` standing on `side` of a rule alone. */
  const accepts = (names: readonly string[], side: RuleSide = RuleSide.Do): boolean => {
    const placed = List.from(tiles(names));
    const none = List.empty<IBrainTileDef>();
    const onWhen = side === RuleSide.When;
    const rule = parseRule(
      onWhen ? placed : none,
      onWhen ? none : placed,
      env.catalogs,
      env.services.shared.conversions,
      env.services.runtime.types,
      env.services.app.localizer
    );
    return (
      (onWhen ? rule.whenParseResult : rule.doParseResult).diags.size() === 0 &&
      rule.typeInfo.diags.toArray().every((diag) => diag.code === TypeDiagCode.DataTypeConverted)
    );
  };
  /**
   * Asserts that each tile of `steps` is offered after `start` and the steps
   * before it, and that the compiler accepts the side they make.
   */
  const walks = (start: readonly string[], steps: readonly string[], side: RuleSide = RuleSide.Do): void => {
    const placed = [...start];
    for (const step of steps) {
      assert.ok(offered(placed, step, side), `${step} after ${placed.join(" ")}`);
      placed.push(step);
    }
    assert.equal(accepts(placed, side), true, placed.join(" "));
  };
  /** Whether the open-end parse of `names` ends in a surplus holding a value its tier turned away. */
  const holdsTurnedAwayValue = (names: readonly string[]): boolean => {
    const exprs = parseBrainTilesOpenEnd(
      List.from(tiles(names)),
      env.services.shared.conversions,
      env.services.runtime.types,
      env.services.app.localizer
    ).exprs;
    const surplus = exprs.size() > 1 ? exprs.get(1) : undefined;
    return surplus?.kind === "errorExpr" && surplus.turnedAway === true;
  };
  return { tileId, offers, offered, accepts, walks, holdsTurnedAwayValue, services: env.services };
}

/**
 * The nested-call probe: its families, the module and environment of each, the
 * walk, the side helpers of an environment, and the tile ids its specs name.
 */
export const nestedCallProbe = {
  families: kFamilies,
  module: nestedCallProbeModule,
  prefix: kPrefix,
  /** The names of every probe struct, those of every family included. */
  structNames: Object.keys(kStructs) as readonly string[],
  typeIdOf,
  createEnvironment: createProbeEnvironment,
  walkOffers,
  sides: createProbeSides,
  /** The tile id of the probe actuator `key`. */
  actuatorId: (key: string): string => `tile.actuator->${kPrefix}${key}`,
  /** The tile id of the probe sensor `key`. */
  sensorId: (key: string): string => `tile.sensor->${kPrefix}${key}`,
  /** The tile ids of the calls the family `family` adds to the alphabet of the walk of every offer. */
  alphabetCallIds: (family: ProbeFamily): readonly string[] =>
    kFamilyAlphabetCalls[family].map((key) => `tile.sensor->${kPrefix}${key}`),
  /** The tile id of the probe modifier `word`. */
  modifierId: (word: string): string => `tile.modifier->${kPrefix}${word}`,
  /** The tile id of the probe parameter `word`. */
  parameterId: (word: string): string => `tile.parameter->${kPrefix}${word}`,
  /** The tile id of the accessor of field `field` of the probe struct `struct`. */
  accessorId: (struct: string, field: string): string => `tile.accessor->struct:<${struct}>->${field}`,
  /** The tile id of the probe variable of type `name` (`Outer`, `Inner`, `any`, `number`). */
  variableId: variableTileId,
  /** The tile id of the probe literal of type `name`: a probe struct, the enum `Mood`, `number` or `string`. */
  literalId: literalTileId,
  /** The tile id of the host operator `name` of the family `hostOperators` (`loosely`, `tightly`, `over`). */
  hostOperatorId: (name: string): string => `tile.op->${kPrefix}${name}`,
  openParenId: kOpenParenId,
  closeParenId: kCloseParenId,
  trueId: kTrueId,
};

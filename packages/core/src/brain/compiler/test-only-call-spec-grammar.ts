/*
 * TEST-ONLY. The call-spec grammar conformance kit: a reference matcher written
 * from the rules of call-spec matching, the tile sequences it is compared on,
 * the comparison with the parser, and a generator of call spec trees. Spec
 * files of any package import it from `@wendoo/core/brain/compiler/__test__`;
 * the parser's side of the same rules is described in
 * `docs/devs/call-spec-matching.md`.
 *
 * The definition the reference is written from (`seq`, `choice`, `optional`
 * and `repeat` keep their plain meaning: all items in order, exactly one
 * option, zero or one occurrence, repetitions of the item within `min` and
 * `max`, each consuming a tile; an argument declared `required: false` matches
 * as that argument inside an `optional` does, wherever it stands; a
 * `conditional` matches its `then` branch when its condition names a spec that
 * has consumed a tile earlier in the call (B9), its `else` branch otherwise,
 * and with no `else` and the condition unmet it matches with no tile, and once
 * the match around it has taken a tile it keeps that branch, whether the branch
 * took a tile or none, its continuations included, even when the named spec is
 * matched later):
 *
 * B1. A bag's items match in any order. Each item has one first match: a
 *     contiguous run of tiles that parses as the item parses on its own.
 * B2. Continuation. After an item's first match, a `repeat` inside it may take
 *     further repetitions later in the call. A continuation is a contiguous run
 *     of one or more repetitions of that repeat's item, and the tile right
 *     before it was matched by a different item of the same bag: an item does
 *     not continue right after its own first match or its own continuation.
 *     Nothing else of the item matches again: an argument outside a repeat is
 *     filled once; a `choice` outside the continuing repeat keeps the option
 *     its first match took; an `optional` the first match skipped stays
 *     skipped; a `seq` does not start over.
 * B3. A repeat can continue when the first match went through it (inside the
 *     options taken and the optionals entered), whether it took repetitions
 *     there or none, and when it is not inside another repeat's item: inside a
 *     repetition everything belongs to that one repetition.
 * B4. A repeat's `min` and `max` bound its total repetitions in the call. A
 *     tile beyond `max` is not consumed. A total below `min` when the call
 *     ends makes the call incomplete (the diagnostic a missing required
 *     argument gets), unless it has no repetition and lies in an untaken
 *     option or in an optional whose match consumed no tile.
 * B5. A `choice` inside a repeat chooses anew at every repetition.
 * B6. A bag nested in an item obeys these rules itself and keeps its state
 *     across the outer bag's continuations. One continuation of an outer item
 *     that is or holds a nested bag is a contiguous run in which the nested
 *     bag's items continue under B2 among themselves: a nested item continues
 *     directly after a different nested item or after another outer item.
 * B7. A tile these rules turn away is not consumed by the call and is reported
 *     as the parser reports an argument word no open call accepts.
 * B8. An item that can match with no tile is satisfied without one. Wherever
 *     the rules ask whether a spec can match with no tile (a bag's check of
 *     its items without a first match when its match ends, a choice falling
 *     back to an option that takes no tile, a `seq` or bag of such items),
 *     these can: an `optional`, an argument declared `required: false`, a
 *     repeat whose `min` is 0, a choice with such an option, a `seq` or bag of
 *     such items, and a `conditional` exactly when the branch its condition
 *     picks at that point can: its `then` when the name is recorded, else its
 *     `else`; with neither it can.
 * B9. A named spec counts as matched, for a `conditional` that names it, only
 *     when it consumed a tile.
 * Outside a bag a `repeat` has no continuation, and its `min` applies where it
 * stands.
 *
 * Arguments (the sections "Lone Parameter Words" and "Typed Bare Values" of
 * the docs page): a parameter word takes the value right after it; a word with
 * no value after it is lone. A lone word fills its parameter as a word with a
 * value does; it completes the argument when the parameter declares
 * `optionalValue`, and otherwise the call reports the missing value
 * (`ExpectedExpressionInSubExpr`) on the word and the sequence is not legal. A
 * bare value fills an anonymous argument whatever its type, except among the
 * options of a `choice`, whose anonymous arguments are those in any option at
 * any depth (one whose tile id names no type, or names the `any` type, takes
 * every type): there a value fills only an argument of its tier, the
 * arguments that take its type when there is one, else those whose type a
 * conversion of the environment reaches from its type when there is one, else
 * any. The types are those of the environment (`__test__GrammarTypes`, which
 * the comparison builds from the type and conversion registries): an argument
 * takes the type its tile id's name resolves to, a value has the type its
 * name resolves to, and an argument whose name resolves to no type is in no
 * value's exact or converted tier. A value with no type is in the last tier,
 * and for nested choices the outermost decides. A continuation follows the
 * option its first match took, and a bare value it takes is held to its tier
 * among the anonymous arguments of the outermost choice holding the continued
 * item, as in a first match.
 *
 * The reference reads the rules of the docs page as written, among them: a
 * first match consumes at least one tile; a repeat inside a repeat's item, and
 * a choice or bag there, belongs to one repetition; an optional entered without
 * consuming a tile counts as skipped for B4; a nested bag's item has its first
 * match inside the first match of the outer item that holds the bag, or none; a
 * nested bag judges its items without a first match where its own first match
 * ends; a `conditional` keeps the branch it took, with or without a tile, once
 * the match around it took tiles ("The Combinators"); a name recorded inside a repeat's
 * item is seen only within that repetition, and a name recorded outside every
 * repeat across the whole call ("Names"); an incomplete call consumes what its
 * spine's furthest partial reading takes ("What an Incomplete Call
 * Consumes"). An argument declared `required: false` matches exactly as an
 * `optional` around the same argument declared required, in a repeat's item
 * too, whose every repetition consumes a tile.
 *
 * The readings are ordered as the section "Which Reading the Grammar Takes"
 * orders them, and every list of states this matcher returns is in that order,
 * the preferred reading first: a repeat takes a further repetition before it
 * stops, an `optional` is entered before it is skipped, an argument declared
 * `required: false` takes its tile before it matches with none, and a bag takes
 * a further step before it stops (greedy); a choice prefers an option that
 * consumes a tile to one that consumes none, among those an option whose match
 * leaves no repeat below its `min` to one that leaves a `min` pending, and then
 * the earlier option, whatever tier the bare values its options fill lie in (a
 * value's tier does not depend on what stands before it); a bag step prefers the
 * earliest item, in declaration order, that makes a first match leaving no
 * `min` pending or continues, and only then the earliest whose first match
 * leaves a `min` pending; a `seq` orders by its earlier items first.
 *
 * A legal sequence is one some match consumes completely, with the call
 * complete and every lone word's parameter declaring `optionalValue`. The
 * verdict of a legal sequence carries every binding a legal match gives, the
 * preferred first: which tile fills which argument occurrence, the total of
 * every repeat, the option every choice took and the branch every conditional
 * took, outside every repetition. The verdict of an illegal sequence carries
 * the first tile the call does not consume, whether the call is incomplete
 * there, and the bindings of the readings that reach that tile, the preferred
 * first: the complete ones when the call is complete there, else the partial
 * readings of its spine.
 */

import { Dict } from "../../platform/dict";
import { List, type ReadonlyList } from "../../platform/list";
import { mod, param } from "../../runtime/call-spec";
import { MAX_COERCION_PATH_LENGTH } from "../../runtime/conversion-defs";
import { CoreTypeIds, CoreTypeNames } from "../../runtime/core-types";
import {
  anonymousArgsWithin,
  type BrainActionCallArgSpec,
  type BrainActionCallDef,
  type BrainActionCallSpec,
  isDeclaredArgSlot,
  mkActionDescriptor,
  mkCallDef,
} from "../../runtime/function-defs";
import { mkModifierTileId, mkParameterTileId, parseTileId } from "../../runtime/tile-ids";
import type { TypeId } from "../../runtime/type-defs";
import { VOID_VALUE } from "../../runtime/value";
import {
  CoreControlFlowId,
  type IBrainActionTileDef,
  type IBrainTileDef,
  type ITileCatalog,
  mkVariableTileId,
  RuleSide,
} from "../interfaces";
import { buildInsertionContext } from "../language-service/insertion-context";
import { type PlacementTrial, trialPlacement, trialValueTile } from "../language-service/placement-trial";
import type { InsertionContext } from "../language-service/tile-suggestions";
import { getTileOutputType, suggestTiles } from "../language-service/tile-suggestions";
import type { BrainServices } from "../services";
import type { BrainTileAccessorDef } from "../tiles/accessors";
import { BrainTileActuatorDef } from "../tiles/actuators";
import { TileCatalog } from "../tiles/catalog";
import { BrainTileControlFlowDef } from "../tiles/controlflow";
import { BrainTileLiteralDef } from "../tiles/literals";
import { BrainTileModifierDef } from "../tiles/modifiers";
import type { BrainTileOperatorDef } from "../tiles/operators";
import { BrainTileParameterDef } from "../tiles/parameters";
import { BrainTileSensorDef } from "../tiles/sensors";
import { BrainTileVariableDef } from "../tiles/variables";
import { ParseDiagCode, TypeDiagCode } from "./diagnostics";
import { computeExpectedTypes } from "./expected-types";
import { parseRule } from "./index";
import { computeInferredTypes } from "./inferred-types";
import {
  anonymousArgTypeAtParse,
  beginsOperand,
  parseBrainTiles,
  parseBrainTilesOpenEnd,
  validateHeadOnlySensors,
  validateTilePlacement,
} from "./parser";
import type { AssignmentExpr, Expr, ParameterExpr, ParseResult, Span, TypeEnv, TypeInfo } from "./types";
import { valueTypeOf } from "./value-type";

export { __test__usageCorpus } from "./test-only-call-spec-usage-corpus";

// ---- The universe ----

/**
 * TEST-ONLY. One tile of a sequence: a modifier word, a parameter word, or a
 * bare value. A value carries the name of its type as an anonymous argument's
 * tile id spells it (`number` for `anon.number`).
 */
export type __test__GrammarSymbol = {
  name: string;
  kind: "mod" | "param" | "value";
  tileId: string;
  valueType?: string;
};
type GrammarSymbol = __test__GrammarSymbol;

/** The value symbols, one per type a bare value of this kit takes. */
const kValues: Record<string, GrammarSymbol> = {
  number: { name: "1", kind: "value", tileId: "", valueType: "number" },
  string: { name: '"s"', kind: "value", tileId: "", valueType: "string" },
  boolean: { name: "yes", kind: "value", tileId: "", valueType: "boolean" },
};

const otherValues = new Map<string, GrammarSymbol>();
/** The value symbol of type `type`: this kit's own for `number`, `string` and `boolean`, else one named `<type>`. */
function valueSymbol(type: string): GrammarSymbol {
  const own = kValues[type];
  if (own) return own;
  let symbol = otherValues.get(type);
  if (!symbol) {
    symbol = { name: `<${type}>`, kind: "value", tileId: "", valueType: type };
    otherValues.set(type, symbol);
  }
  return symbol;
}

/** The prefix of this kit's word ids. */
const kWordPrefix = "grammar.";

/** The type name an anonymous argument's tile id spells (`anon.number` -> `number`), or undefined. */
function spelledAnonType(arg: BrainActionCallArgSpec): string | undefined {
  const id = parseTileId(arg.tileId)?.id;
  return id?.startsWith("anon.") ? id.slice("anon.".length) : undefined;
}

/**
 * The type an anonymous argument takes (`anon.number` -> `number`), or
 * undefined when it accepts every type: its tile id names no type, or names
 * the `any` type ("Typed Bare Values").
 */
function anonTypeOf(arg: BrainActionCallArgSpec): string | undefined {
  const type = spelledAnonType(arg);
  return type === CoreTypeNames.Any ? undefined : type;
}

/** The spec builders of this kit's words, whose names `printSpec` writes. */
const m = (name: string): BrainActionCallArgSpec => mod(`${kWordPrefix}${name}`);
const mf = (name: string): BrainActionCallArgSpec => ({ ...m(name), required: false });
const p = (name: string): BrainActionCallArgSpec => param(`${kWordPrefix}${name}`);
const pf = (name: string): BrainActionCallArgSpec => param(`${kWordPrefix}${name}`, { required: false });
const pr = (name: string): BrainActionCallArgSpec => param(`${kWordPrefix}${name}`, { required: true });
const pv = (name: string): BrainActionCallArgSpec => param(`${kWordPrefix}${name}`, { optionalValue: true });
const anon = (): BrainActionCallArgSpec => param("anon.number", { anonymous: true });
const af = (): BrainActionCallArgSpec => param("anon.number", { anonymous: true, required: false });
const astr = (): BrainActionCallArgSpec => param("anon.string", { anonymous: true });
/** A bare value whose tile id names no type: it takes a value of every type. */
const aany = (): BrainActionCallArgSpec => param("anyValue", { anonymous: true });
const named = <T extends BrainActionCallSpec>(name: string, spec: T): T => ({ ...spec, name });

/** The children of a spec node, in order; an argument has none. */
function children(spec: BrainActionCallSpec): readonly BrainActionCallSpec[] {
  switch (spec.type) {
    case "arg":
      return [];
    case "seq":
    case "bag":
      return spec.items;
    case "choice":
      return spec.options;
    case "optional":
    case "repeat":
      return [spec.item];
    case "conditional":
      return spec.else ? [spec.then, spec.else] : [spec.then];
  }
}

const sizes = new WeakMap<BrainActionCallSpec, number>();
/** The number of node occurrences in `spec`'s tree. */
function size(spec: BrainActionCallSpec): number {
  let known = sizes.get(spec);
  if (known === undefined) {
    known = 1 + children(spec).reduce((total, child) => total + size(child), 0);
    sizes.set(spec, known);
  }
  return known;
}

const offsets = new WeakMap<BrainActionCallSpec, number[]>();
/** The preorder occurrence ids of `spec`'s children, `spec` being at `id`. */
function childIds(spec: BrainActionCallSpec, id: number): number[] {
  let known = offsets.get(spec);
  if (known === undefined) {
    known = [];
    let next = 1;
    for (const child of children(spec)) {
      known.push(next);
      next += size(child);
    }
    offsets.set(spec, known);
  }
  return known.map((offset) => id + offset);
}

/** The name a word is written with: its id after this kit's prefix, or its whole id. */
function wordName(tileId: string): string {
  const id = parseTileId(tileId)?.id ?? tileId;
  return id.startsWith(kWordPrefix) ? id.slice(kWordPrefix.length) : id;
}

/**
 * The symbols a spec's sequences are drawn from: its words sorted by name,
 * then a value of each of `number`, `string` and `boolean` that an anonymous
 * argument takes, and the number value when a parameter takes a value and no
 * anonymous argument takes a number.
 */
function alphabetOf(spec: BrainActionCallSpec): GrammarSymbol[] {
  const words = new Map<string, GrammarSymbol>();
  const types = new Set<string>();
  const visit = (node: BrainActionCallSpec): void => {
    if (node.type === "arg") {
      if (node.anonymous) types.add(anonTypeOf(node) ?? "number");
      else {
        const isParam = parseTileId(node.tileId)?.area === "parameter";
        if (isParam) types.add("number");
        words.set(node.tileId, { name: wordName(node.tileId), kind: isParam ? "param" : "mod", tileId: node.tileId });
      }
    }
    for (const child of children(node)) visit(child);
  };
  visit(spec);
  const alphabet = [...words.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const type of ["number", "string", "boolean"]) {
    if (types.has(type)) alphabet.push(kValues[type]);
  }
  return alphabet;
}

/**
 * The symbols a spec's sequences are drawn from when they are compared with
 * the parser: `alphabetOf`'s and, when the spec has an anonymous argument, a
 * value of the first of `number`, `string` and `boolean` that no anonymous
 * argument of a named type takes, where it is not there already.
 */
function sequenceAlphabet(spec: BrainActionCallSpec): GrammarSymbol[] {
  const alphabet = alphabetOf(spec);
  const { types, hasAnonymous } = anonTypesIn(spec);
  if (!hasAnonymous) return alphabet;
  const other = ["number", "string", "boolean"].find((type) => !types.has(type));
  if (other !== undefined && !alphabet.some((symbol) => symbol.valueType === other)) alphabet.push(valueSymbol(other));
  return alphabet;
}

/** Every sequence over `alphabet` of length 0 to `maxLength`, shortest first. */
function enumerateSequences(alphabet: readonly GrammarSymbol[], maxLength: number): GrammarSymbol[][] {
  const out: GrammarSymbol[][] = [[]];
  let layer: GrammarSymbol[][] = [[]];
  for (let length = 1; length <= maxLength; length++) {
    const next: GrammarSymbol[][] = [];
    for (const prefix of layer) {
      for (const symbol of alphabet) next.push([...prefix, symbol]);
    }
    out.push(...next);
    layer = next;
  }
  return out;
}

/**
 * The longest length up to `maxLength` whose sequences over `alphabet`, all
 * lengths from 0 counted, number at most `budget`.
 */
function lengthWithin(alphabet: readonly GrammarSymbol[], budget: number, maxLength: number): number {
  let length = 0;
  let total = 1;
  while (length < maxLength && total + alphabet.length ** (length + 1) <= budget) {
    length++;
    total += alphabet.length ** length;
  }
  return length;
}

/** The sequence written as its symbol names separated by spaces. */
const show = (sequence: readonly GrammarSymbol[]): string => sequence.map((s) => s.name).join(" ");

/** The symbols of `alphabet` named in `text`, names separated by spaces. */
function symbols(alphabet: readonly GrammarSymbol[], text: string): GrammarSymbol[] {
  if (text === "") return [];
  return text.split(" ").map((name) => {
    const symbol = alphabet.find((s) => s.name === name);
    if (symbol === undefined) throw new Error(`no symbol named ${name}`);
    return symbol;
  });
}

/** An argument written with this kit's builders where it has one, else with `mod` or `param`. */
function printArg(arg: BrainActionCallArgSpec): string {
  const area = parseTileId(arg.tileId)?.area;
  const notRequired = arg.required === false;
  if (arg.anonymous) {
    const type = anonTypeOf(arg);
    if (type === "number" && !arg.optionalValue) return notRequired ? "af()" : "anon()";
    if (type === "string" && !notRequired) return "astr()";
    if (type === undefined && !notRequired && !arg.optionalValue && arg.tileId === aany().tileId) return "aany()";
  } else if (
    arg.tileId.startsWith(area === "modifier" ? mkModifierTileId(kWordPrefix) : mkParameterTileId(kWordPrefix))
  ) {
    const name = JSON.stringify(wordName(arg.tileId));
    if (area === "modifier") return notRequired ? `mf(${name})` : `m(${name})`;
    if (arg.optionalValue && arg.required === undefined) return `pv(${name})`;
    if (!arg.optionalValue && arg.required === undefined) return `p(${name})`;
    if (!arg.optionalValue && notRequired) return `pf(${name})`;
    if (!arg.optionalValue && arg.required === true) return `pr(${name})`;
  }
  const options: string[] = [];
  if (arg.anonymous) options.push("anonymous: true");
  if (arg.required !== undefined) options.push(`required: ${arg.required}`);
  if (arg.optionalValue) options.push("optionalValue: true");
  const id = JSON.stringify(parseTileId(arg.tileId)?.id ?? arg.tileId);
  if (area === "modifier" && options.length === 0) return `mod(${id})`;
  return options.length === 0 ? `param(${id})` : `param(${id}, { ${options.join(", ")} })`;
}

/** `spec` written as the builder calls that make it, for a hand case to paste. */
function printSpec(spec: BrainActionCallSpec): string {
  const body = ((): string => {
    switch (spec.type) {
      case "arg":
        return printArg(spec);
      case "seq":
      case "bag":
        return `${spec.type}(${spec.items.map(printSpec).join(", ")})`;
      case "choice":
        return `choice(${spec.options.map(printSpec).join(", ")})`;
      case "optional":
        return `optional(${printSpec(spec.item)})`;
      case "repeat": {
        const bounds: string[] = [];
        if (spec.min !== undefined) bounds.push(`min: ${spec.min}`);
        if (spec.max !== undefined) bounds.push(`max: ${spec.max}`);
        const item = printSpec(spec.item);
        return bounds.length === 0 ? `repeated(${item})` : `repeated(${item}, { ${bounds.join(", ")} })`;
      }
      case "conditional": {
        const branches = spec.else ? [spec.then, spec.else] : [spec.then];
        return `conditional(${JSON.stringify(spec.condition)}, ${branches.map(printSpec).join(", ")})`;
      }
    }
  })();
  return spec.name === undefined ? body : `named(${JSON.stringify(spec.name)}, ${body})`;
}

// ---- The reference matcher ----

/**
 * TEST-ONLY. The types of an environment, as the reference asks them, each a
 * type id: `typeOf` gives the type a name resolves to -- the name of a value's
 * type, or the name an anonymous argument's tile id spells (`number` for
 * `anon.number`) -- or undefined when no type has that name; `reaches` tells
 * whether a registered conversion turns a value of type `from` into one of
 * type `to`, a type other than `from` (see the harness's `types`).
 */
export type __test__GrammarTypes = {
  typeOf(name: string): string | undefined;
  reaches(from: string, to: string): boolean;
};
type GrammarTypes = __test__GrammarTypes;

/**
 * An argument token: a modifier, a parameter with its value (or lone), or a
 * bare value; `type` is a bare value's type as `types`, the environment's,
 * resolves its name (undefined for a word and for a value with no type).
 */
type Token = {
  kind: GrammarSymbol["kind"];
  tileId: string;
  valueType: string | undefined;
  at: number;
  end: number;
  lone: boolean;
  type: string | undefined;
  types: GrammarTypes;
};

function tokenize(sequence: readonly GrammarSymbol[], types: GrammarTypes): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < sequence.length) {
    const symbol = sequence[i];
    const hasValue = symbol.kind === "param" && sequence[i + 1]?.kind === "value";
    const end = hasValue ? i + 2 : i + 1;
    tokens.push({
      kind: symbol.kind,
      tileId: symbol.tileId,
      valueType: symbol.valueType,
      at: i,
      end,
      lone: symbol.kind === "param" && !hasValue,
      type: symbol.kind === "value" && symbol.valueType !== undefined ? types.typeOf(symbol.valueType) : undefined,
      types,
    });
    i = end;
  }
  return tokens;
}

/** One filled argument: the sequence index of its first tile, its occurrence id, and its spec. */
type RefFill = readonly [at: number, occurrence: number, arg: BrainActionCallArgSpec];

/**
 * One way of matching a prefix of the tokens. `rec` holds, per occurrence id:
 * a repeat's total, a choice's option index, an optional's 1 (entered) or 0
 * (skipped), a conditional's 1 (`then`) or 0 (`else`), an argument's 1
 * (filled). `first` holds the bag items whose first match is done, and `ends`
 * the token position where each bag item's last match ended (B2). `names`
 * holds, per occurrence id, the name of a named spec that consumed a token
 * (B9). `complete` is false once a bag on the spine has stopped with an item
 * that has no first match and cannot match empty.
 */
type RefState = {
  pos: number;
  rec: ReadonlyMap<number, number>;
  first: ReadonlySet<number>;
  ends: ReadonlyMap<number, number>;
  names: ReadonlyMap<number, string>;
  fills: readonly RefFill[];
  complete: boolean;
};

/**
 * Where a node sits: on the spine (reached from the root through `seq`s and
 * `conditional` branches alone, where an incomplete match consumes the tiles
 * it took), and inside a bag item outside every repetition (where a repeat's
 * `min` waits for the call's end).
 */
type RefMode = { spine: boolean; inBagItem: boolean };

const kSpine: RefMode = { spine: true, inBagItem: false };

const put = (s: RefState, id: number, value: number): RefState => {
  const rec = new Map(s.rec);
  rec.set(id, value);
  return { ...s, rec };
};

const withEnd = (s: RefState, id: number): RefState => {
  const ends = new Map(s.ends);
  ends.set(id, s.pos);
  return { ...s, ends };
};

function argAccepts(spec: BrainActionCallArgSpec, token: Token): boolean {
  if (spec.anonymous) return token.kind === "value";
  return token.kind !== "value" && token.tileId === spec.tileId;
}

type AnonTypes = { types: Set<string>; any: boolean; hasAnonymous: boolean };
const anonTypes = new WeakMap<BrainActionCallSpec, AnonTypes>();
/**
 * The types the anonymous arguments inside `spec` take, whether one names no
 * type and takes any, and whether `spec` has an anonymous argument at all.
 */
function anonTypesIn(spec: BrainActionCallSpec): AnonTypes {
  const known = anonTypes.get(spec);
  if (known) return known;
  const types = new Set<string>();
  let any = false;
  let hasAnonymous = false;
  const visit = (node: BrainActionCallSpec): void => {
    if (node.type === "arg" && node.anonymous) {
      hasAnonymous = true;
      const type = anonTypeOf(node);
      if (type === undefined) any = true;
      else types.add(type);
    }
    for (const child of children(node)) visit(child);
  };
  visit(spec);
  const result = { types, any, hasAnonymous };
  anonTypes.set(spec, result);
  return result;
}

/**
 * The type an anonymous argument takes in the environment `types`: the `any`
 * type when it accepts every type (see `anonTypeOf`), else the type the name
 * its tile id spells resolves to, or undefined when no type has that name.
 */
function argTypeIn(arg: BrainActionCallArgSpec, types: GrammarTypes): string | undefined {
  const name = anonTypeOf(arg);
  return name === undefined ? CoreTypeIds.Any : types.typeOf(name);
}

const choiceArgTypes = new WeakMap<BrainActionCallSpec, { types: GrammarTypes; argTypes: (string | undefined)[] }>();
/** The types the anonymous arguments of the choice `spec` take in `types` (see `argTypeIn`), in declaration order. */
function choiceArgTypesIn(spec: BrainActionCallSpec, types: GrammarTypes): (string | undefined)[] {
  const known = choiceArgTypes.get(spec);
  if (known !== undefined && known.types === types) return known.argTypes;
  const argTypes = anonymousArgsWithin(spec).map((arg) => argTypeIn(arg, types));
  choiceArgTypes.set(spec, { types, argTypes });
  return argTypes;
}

/**
 * Whether every bare value `fills` puts into an anonymous argument lies in an
 * argument of its tier among the anonymous arguments of the choice `spec`
 * (the section "Typed Bare Values" of the docs page), types compared as the
 * environment of the tokens resolves them: the arguments that accept every
 * type or the value's type when there is one; else those whose type a
 * conversion reaches from the value's type, when there is one; else every
 * argument. A value with no type is in the last tier, and an argument whose
 * name resolves to no type is in no value's exact or converted tier. Every
 * choice holds its own options' fills to this; a fill that lies in its tier
 * among an enclosing choice's arguments lies in its tier among an inner
 * choice's too, so the outermost choice decides.
 */
function typedFills(
  spec: BrainActionCallSpec & { type: "choice" },
  tokens: Token[],
  fills: readonly RefFill[]
): boolean {
  return fills.every(([at, , arg]) => {
    if (!arg.anonymous) return true;
    const token = tokens.find((t) => t.at === at);
    const value = token?.type;
    if (token === undefined || value === undefined) return true;
    const own = argTypeIn(arg, token.types);
    const argTypes = choiceArgTypesIn(spec, token.types);
    if (argTypes.includes(CoreTypeIds.Any) || argTypes.includes(value)) return own === CoreTypeIds.Any || own === value;
    const converted = argTypes.filter((type) => type !== undefined && token.types.reaches(value, type));
    return converted.length === 0 || (own !== undefined && converted.includes(own));
  });
}

/** `items` in a stable order by `rank`, lowest first: the order of preference among readings. */
function byRank<T>(items: readonly T[], rank: (item: T) => number): T[] {
  return items
    .map((item, k) => ({ item, k, r: rank(item) }))
    .sort((a, b) => a.r - b.r || a.k - b.k)
    .map(({ item }) => item);
}

/**
 * Whether `spec` can match with no token in state `s` (B8): a `conditional` as
 * the branch its condition picks in `s` can, its `then` when `s` holds the name
 * (B9), its `else` otherwise, and with no `else` it can.
 */
function matchesEmpty(spec: BrainActionCallSpec, s: RefState): boolean {
  switch (spec.type) {
    case "arg":
      return spec.required === false;
    case "optional":
      return true;
    case "conditional":
      if (refHasName(s, spec.condition)) return matchesEmpty(spec.then, s);
      return spec.else === undefined || matchesEmpty(spec.else, s);
    case "repeat":
      return (spec.min ?? 0) === 0;
    case "choice":
      return spec.options.some((option) => matchesEmpty(option, s));
    default:
      return children(spec).every((child) => matchesEmpty(child, s));
  }
}

/**
 * `results` of matching `spec`, at occurrence `id`, from `s`, with `spec`'s
 * name recorded at `id` where the match consumed a token (B9).
 */
function refNamed(spec: BrainActionCallSpec, id: number, s: RefState, results: RefState[]): RefState[] {
  const name = spec.name;
  if (name === undefined) return results;
  return results.map((r) => (r.pos > s.pos ? { ...r, names: new Map([...r.names, [id, name]]) } : r));
}

/** Whether `s` holds the name `name` for a `conditional` to see. */
const refHasName = (s: RefState, name: string): boolean => [...s.names.values()].includes(name);

/** Every way `spec`, at occurrence `id` and placed as `mode` says, matches from `s` (B1, B5, plain meaning). */
function refMatch(tokens: Token[], spec: BrainActionCallSpec, id: number, s: RefState, mode: RefMode): RefState[] {
  return refNamed(spec, id, s, refMatchWithin(tokens, spec, id, s, mode));
}

function refMatchWithin(
  tokens: Token[],
  spec: BrainActionCallSpec,
  id: number,
  s: RefState,
  mode: RefMode
): RefState[] {
  const ids = childIds(spec, id);
  const inner: RefMode = { ...mode, spine: false };
  switch (spec.type) {
    case "arg": {
      const empty = spec.required === false ? [s] : [];
      const token = tokens[s.pos];
      if (token === undefined || !argAccepts(spec, token)) return empty;
      return [{ ...put(s, id, 1), pos: s.pos + 1, fills: [...s.fills, [token.at, id, spec]] }, ...empty];
    }
    case "seq": {
      let states = [s];
      for (const [k, item] of spec.items.entries()) {
        states = states.flatMap((state) => refMatch(tokens, item, ids[k], state, mode));
      }
      return states;
    }
    case "choice": {
      const readings = spec.options
        .flatMap((option, k) => refMatch(tokens, option, ids[k], put(s, id, k), inner))
        .filter((r) => typedFills(spec, tokens, r.fills.slice(s.fills.length)));
      return byRank(readings, (r) => {
        if (r.pos === s.pos) return 2;
        return refBounds(spec, id, r) ? 0 : 1;
      });
    }
    case "optional":
      return [...refMatch(tokens, spec.item, ids[0], put(s, id, 1), inner), put(s, id, 0)];
    case "repeat":
      return refRepetitions(tokens, spec, id, s, 0, mode.inBagItem ? 0 : (spec.min ?? 0));
    case "bag":
      return refBag(tokens, spec, id, s, mode);
    case "conditional":
      if (refHasName(s, spec.condition)) return refMatch(tokens, spec.then, ids[0], put(s, id, 1), mode);
      if (spec.else) return refMatch(tokens, spec.else, ids[1], put(s, id, 0), mode);
      return [s];
  }
}

/** The states after `count` and more repetitions of `spec` from `s`, keeping those at `least` or more. */
function refRepetitions(
  tokens: Token[],
  spec: BrainActionCallSpec & { type: "repeat" },
  id: number,
  s: RefState,
  count: number,
  least: number
): RefState[] {
  const here = put(s, id, count);
  const out: RefState[] = [];
  if (count < (spec.max ?? Number.POSITIVE_INFINITY)) {
    for (const next of refRepetition(tokens, spec, id + 1, here)) {
      out.push(...refRepetitions(tokens, spec, id, next, count + 1, least));
    }
  }
  if (count >= least) out.push(here);
  return out;
}

/**
 * One repetition of a repeat's item from `s`: the item afresh, consuming a
 * token, its bounds holding (B3, B5). A name recorded inside the item is seen
 * by that repetition alone.
 */
function refRepetition(
  tokens: Token[],
  spec: BrainActionCallSpec & { type: "repeat" },
  itemId: number,
  s: RefState
): RefState[] {
  const end = itemId + size(spec.item);
  const outside = (key: number): boolean => key < itemId || key >= end;
  const rec = new Map([...s.rec].filter(([key]) => outside(key)));
  const first = new Set([...s.first].filter(outside));
  const ends = new Map([...s.ends].filter(([key]) => outside(key)));
  const names = new Map([...s.names].filter(([key]) => outside(key)));
  const mode: RefMode = { spine: false, inBagItem: false };
  return refMatch(tokens, spec.item, itemId, { ...s, rec, first, ends, names, complete: true }, mode)
    .filter((r) => r.pos > s.pos && r.complete && refBounds(spec.item, itemId, r))
    .map((r) => ({ ...r, names, complete: s.complete }));
}

/**
 * Every way a bag matches from `s`: first matches and continuations in any
 * order (B1, B2), a further step before stopping, and among the steps the
 * earliest item that makes a first match leaving no `min` pending or
 * continues before the earliest whose first match leaves a `min` pending. Off
 * the spine a bag with an unmatched item that cannot match empty in the state
 * its steps end in does not match (B8).
 */
function refBag(
  tokens: Token[],
  spec: BrainActionCallSpec & { type: "bag" },
  id: number,
  s: RefState,
  mode: RefMode
): RefState[] {
  const ids = childIds(spec, id);
  const itemMode: RefMode = { spine: false, inBagItem: true };
  const stops = spec.items.every((item, k) => s.first.has(ids[k]) || matchesEmpty(item, s));
  const steps: { r: RefState; itemId: number; pending: boolean }[] = [];
  for (const [k, item] of spec.items.entries()) {
    const itemId = ids[k];
    if (!s.first.has(itemId)) {
      for (const r of refMatch(tokens, item, itemId, s, itemMode)) {
        const pending = !refBounds(item, itemId, r);
        steps.push({ r: { ...r, first: new Set([...r.first, itemId]) }, itemId, pending });
      }
    } else if (s.ends.get(itemId) !== s.pos) {
      for (const r of refContinue(tokens, item, itemId, s)) steps.push({ r, itemId, pending: false });
    }
  }
  const out: RefState[] = [];
  for (const { r, itemId } of byRank(steps, (step) => (step.pending ? 1 : 0))) {
    if (r.pos > s.pos) out.push(...refBag(tokens, spec, id, withEnd(r, itemId), mode));
  }
  if (stops || mode.spine) out.push({ ...s, complete: s.complete && stops });
  return out;
}

/**
 * Every continuation of `spec`'s earlier match from `s`: further repetitions
 * of one repeat it went through, or through a nested bag a run of its items'
 * continuations (B2, B3, B6).
 */
function refContinue(tokens: Token[], spec: BrainActionCallSpec, id: number, s: RefState): RefState[] {
  return refNamed(spec, id, s, refContinueWithin(tokens, spec, id, s));
}

/** Every run of one or more continuations of the items of the bag `spec` from `s`, each under B2 (B6). */
function refBagRun(tokens: Token[], spec: BrainActionCallSpec & { type: "bag" }, id: number, s: RefState): RefState[] {
  const ids = childIds(spec, id);
  return spec.items.flatMap((item, k) => {
    if (!s.first.has(ids[k]) || s.ends.get(ids[k]) === s.pos) return [];
    return refContinue(tokens, item, ids[k], s).flatMap((r) => {
      const after = withEnd(r, ids[k]);
      return [after, ...refBagRun(tokens, spec, id, after)];
    });
  });
}

function refContinueWithin(tokens: Token[], spec: BrainActionCallSpec, id: number, s: RefState): RefState[] {
  const ids = childIds(spec, id);
  switch (spec.type) {
    case "arg":
      return [];
    case "seq":
      return spec.items.flatMap((item, k) => refContinue(tokens, item, ids[k], s));
    case "bag":
      return refBagRun(tokens, spec, id, s);
    case "choice": {
      // The continuation follows the option taken, and a bare value it takes is
      // held to its tier among the choice's anonymous arguments, as in a first match.
      const taken = s.rec.get(id);
      if (taken === undefined) return [];
      return refContinue(tokens, spec.options[taken], ids[taken], s).filter((r) =>
        typedFills(spec, tokens, r.fills.slice(s.fills.length))
      );
    }
    case "optional":
      return s.rec.get(id) === 1 ? refContinue(tokens, spec.item, ids[0], s) : [];
    case "conditional": {
      const branch = s.rec.get(id);
      if (branch === 1) return refContinue(tokens, spec.then, ids[0], s);
      if (branch === 0 && spec.else) return refContinue(tokens, spec.else, ids[1], s);
      return [];
    }
    case "repeat": {
      const total = s.rec.get(id);
      return total === undefined ? [] : refRepetitions(tokens, spec, id, s, total, total + 1);
    }
  }
}

/** Whether a token was filled inside `spec` along `s`. */
function refConsumed(spec: BrainActionCallSpec, id: number, s: RefState): boolean {
  const ids = childIds(spec, id);
  switch (spec.type) {
    case "arg":
      return s.rec.get(id) === 1;
    case "choice": {
      const taken = s.rec.get(id);
      return taken !== undefined && refConsumed(spec.options[taken], ids[taken], s);
    }
    case "optional":
      return s.rec.get(id) === 1 && refConsumed(spec.item, ids[0], s);
    case "conditional": {
      const branch = s.rec.get(id);
      if (branch === 1) return refConsumed(spec.then, ids[0], s);
      return branch === 0 && spec.else !== undefined && refConsumed(spec.else, ids[1], s);
    }
    case "repeat":
      return (s.rec.get(id) ?? 0) > 0;
    default:
      return children(spec).some((child, k) => refConsumed(child, ids[k], s));
  }
}

/** Whether every repeat `s` went through inside `spec` has reached its `min` (B4). */
function refBounds(spec: BrainActionCallSpec, id: number, s: RefState): boolean {
  const ids = childIds(spec, id);
  switch (spec.type) {
    case "arg":
      return true;
    case "seq":
      return spec.items.every((item, k) => refBounds(item, ids[k], s));
    case "bag":
      return spec.items.every((item, k) => !s.first.has(ids[k]) || refBounds(item, ids[k], s));
    case "choice": {
      const taken = s.rec.get(id);
      return taken === undefined || refBounds(spec.options[taken], ids[taken], s);
    }
    case "optional":
      return s.rec.get(id) !== 1 || !refConsumed(spec.item, ids[0], s) || refBounds(spec.item, ids[0], s);
    case "conditional": {
      const branch = s.rec.get(id);
      if (branch === 1) return refBounds(spec.then, ids[0], s);
      return branch !== 0 || spec.else === undefined || refBounds(spec.else, ids[1], s);
    }
    case "repeat": {
      const total = s.rec.get(id);
      return total === undefined || total >= (spec.min ?? 0);
    }
  }
}

/**
 * Every reading of `spec` along the spine from `s`, in the order of
 * preference, a partial one marked not complete (the rule "What an Incomplete
 * Call Consumes"): a `seq` takes its items in order, and a partial reading of
 * the first item that does not match ends it; a `conditional` reads the branch
 * its condition picks; a repeat takes its repetitions, below its `min` too,
 * which leaves it partial; a bag takes its steps, partial when an item without
 * a first match cannot match with no tile; any other spec either matches or
 * consumes nothing.
 */
function refSpine(tokens: Token[], spec: BrainActionCallSpec, id: number, s: RefState): RefState[] {
  return refNamed(spec, id, s, refSpineWithin(tokens, spec, id, s));
}

function refSpineWithin(tokens: Token[], spec: BrainActionCallSpec, id: number, s: RefState): RefState[] {
  const ids = childIds(spec, id);
  switch (spec.type) {
    case "repeat":
      return refRepetitions(tokens, spec, id, s, 0, 0).map((r) =>
        (r.rec.get(id) ?? 0) >= (spec.min ?? 0) ? r : { ...r, complete: false }
      );
    case "conditional":
      if (refHasName(s, spec.condition)) return refSpine(tokens, spec.then, ids[0], put(s, id, 1));
      if (spec.else) return refSpine(tokens, spec.else, ids[1], put(s, id, 0));
      return [s];
    case "seq": {
      const out: RefState[] = [];
      const from = (k: number, state: RefState): void => {
        if (k === spec.items.length) {
          out.push(state);
          return;
        }
        for (const r of refSpine(tokens, spec.items[k], ids[k], state)) {
          if (r.complete) from(k + 1, r);
          else out.push(r);
        }
      };
      from(0, s);
      return out;
    }
    case "bag":
      return refMatchWithin(tokens, spec, id, s, kSpine);
    default:
      return [...refMatchWithin(tokens, spec, id, s, kSpine), { ...s, complete: false }];
  }
}

/**
 * TEST-ONLY. One match of a sequence: which tile fills which argument (the
 * sequence index of its first tile, the argument's preorder occurrence id in
 * the call spec tree, and the argument spec), and, per occurrence id outside
 * every repetition, each repeat's total, each choice's option index and each
 * conditional's branch (1 for `then`, 0 for `else`). `missingValues` lists the
 * lone words whose parameter does not declare `optionalValue`.
 */
export type __test__GrammarBinding = {
  fills: readonly RefFill[];
  repeats: ReadonlyMap<number, number>;
  choices: ReadonlyMap<number, number>;
  branches: ReadonlyMap<number, number>;
  missingValues: readonly number[];
};
type GrammarBinding = __test__GrammarBinding;

/**
 * TEST-ONLY. The reference's answer for a sequence: legal with every binding
 * that matches it, the preferred first; or illegal with the index of the first
 * tile the call does not consume (the sequence's length when it consumes every
 * tile), whether the call is incomplete there, and the bindings of the readings
 * that reach that tile, the preferred first: a complete match that consumes
 * every tile but leaves lone words without a value, else the complete readings
 * that reach it, else the partial readings of the spine.
 */
export type __test__GrammarVerdict =
  | { legal: true; bindings: GrammarBinding[] }
  | { legal: false; firstUnconsumed: number; incomplete: boolean; bindings: GrammarBinding[] };
type GrammarVerdict = __test__GrammarVerdict;

const kRefStart: RefState = {
  pos: 0,
  rec: new Map(),
  first: new Set(),
  ends: new Map(),
  names: new Map(),
  fills: [],
  complete: true,
};

/** The binding of the legal match `s` of `spec` over `tokens`. */
function bindingOf(spec: BrainActionCallSpec, s: RefState, tokens: readonly Token[]): GrammarBinding {
  const repeats = new Map<number, number>();
  const choices = new Map<number, number>();
  const branches = new Map<number, number>();
  const visit = (node: BrainActionCallSpec, id: number): void => {
    const value = s.rec.get(id);
    if (value !== undefined) {
      if (node.type === "repeat") repeats.set(id, value);
      if (node.type === "choice") choices.set(id, value);
      if (node.type === "conditional") branches.set(id, value);
    }
    if (node.type === "repeat") return;
    const kids = children(node);
    for (const [k, childId] of childIds(node, id).entries()) visit(kids[k], childId);
  };
  visit(spec, 0);
  const lone = new Set(tokens.filter((t) => t.lone).map((t) => t.at));
  const missingValues = s.fills.filter(([at, , arg]) => lone.has(at) && arg.optionalValue !== true).map(([at]) => at);
  return { fills: s.fills, repeats, choices, branches, missingValues };
}

/** The distinct bindings of `states`, in their order. */
function distinctBindings(spec: BrainActionCallSpec, states: readonly RefState[], tokens: Token[]): GrammarBinding[] {
  const byKey = new Map<string, GrammarBinding>();
  for (const s of states) {
    const binding = bindingOf(spec, s, tokens);
    const key = JSON.stringify([
      binding.fills.map(([at, occurrence]) => [at, occurrence]),
      [...binding.repeats],
      [...binding.choices],
      [...binding.branches],
    ]);
    if (!byKey.has(key)) byKey.set(key, binding);
  }
  return [...byKey.values()];
}

/**
 * The reference matcher: the verdict of the rules on `sequence` as the
 * arguments of a call to `spec`, in an environment whose types are `types`.
 */
function referenceVerdict(
  spec: BrainActionCallSpec,
  sequence: readonly GrammarSymbol[],
  types: GrammarTypes
): GrammarVerdict {
  const tokens = tokenize(sequence, types);
  const readings = refSpine(tokens, spec, 0, kRefStart);
  const full = readings.filter((s) => s.complete && refBounds(spec, 0, s));
  const bindings = distinctBindings(
    spec,
    full.filter((s) => s.pos === tokens.length),
    tokens
  );
  const legal = bindings.filter((b) => b.missingValues.length === 0);
  if (legal.length > 0) return { legal: true, bindings: legal };
  if (bindings.length > 0) return { legal: false, firstUnconsumed: sequence.length, incomplete: false, bindings };
  const reached = Math.max(0, ...readings.map((s) => s.pos));
  const complete = full.filter((s) => s.pos === reached);
  const reaching = complete.length > 0 ? complete : readings.filter((s) => s.pos === reached);
  return {
    legal: false,
    firstUnconsumed: reached >= tokens.length ? sequence.length : tokens[reached].at,
    incomplete: complete.length === 0,
    bindings: distinctBindings(spec, reaching, tokens),
  };
}

// ---- The seeded samples ----

/** A pseudo-random source in [0, 1) fixed by `seed` (mulberry32). */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(items: readonly T[], rnd: () => number): T => items[Math.floor(rnd() * items.length)];

/**
 * A random derivation of `spec`: the tiles of one way the rules could match,
 * with repeat counts from `min` to up to 8 past it and a bag's items in random
 * order. A bag may move the tail of one item's tiles after the other items',
 * which is how a continuation looks. Most derivations are legal; some are not
 * (a moved tail that is not a repetition, a conditional taken unmet), and the
 * reference decides.
 */
function derive(spec: BrainActionCallSpec, alphabet: readonly GrammarSymbol[], rnd: () => number): GrammarSymbol[] {
  switch (spec.type) {
    case "arg": {
      if (spec.required === false && rnd() < 0.3) return [];
      if (spec.anonymous) return [valueSymbol(anonTypeOf(spec) ?? "number")];
      const word = alphabet.find((s) => s.tileId === spec.tileId);
      if (word === undefined) return [];
      if (word.kind !== "param") return [word];
      return spec.optionalValue && rnd() < 0.3 ? [word] : [word, kValues.number];
    }
    case "seq":
      return spec.items.flatMap((item) => derive(item, alphabet, rnd));
    case "choice":
      return derive(pick(spec.options, rnd), alphabet, rnd);
    case "optional":
      return rnd() < 0.75 ? derive(spec.item, alphabet, rnd) : [];
    case "repeat": {
      const least = spec.min ?? 0;
      const most = Math.min(spec.max ?? least + 8, least + 8);
      const count = least + Math.floor(rnd() * (most - least + 1));
      return Array.from({ length: count }, () => derive(spec.item, alphabet, rnd)).flat();
    }
    case "bag": {
      const chunks = spec.items
        .filter((item) => !matchesEmpty(item, kRefStart) || rnd() < 0.8)
        .map((item) => derive(item, alphabet, rnd))
        .sort(() => rnd() - 0.5);
      if (chunks.length > 1 && rnd() < 0.3) {
        const k = Math.floor(rnd() * (chunks.length - 1));
        const cut = 1 + Math.floor(rnd() * Math.max(1, chunks[k].length - 1));
        chunks.push(chunks[k].splice(cut));
      }
      return chunks.flat();
    }
    case "conditional":
      if (rnd() < 0.6) return derive(spec.then, alphabet, rnd);
      return spec.else ? derive(spec.else, alphabet, rnd) : [];
  }
}

/** `sequence` with one random edit (move, replace, insert or delete a tile), then padded or cut to `length`. */
function perturb(
  sequence: readonly GrammarSymbol[],
  alphabet: readonly GrammarSymbol[],
  length: number,
  rnd: () => number
): GrammarSymbol[] {
  const out = [...sequence];
  const at = (span: number): number => Math.floor(rnd() * span);
  const edit = at(4);
  if (edit === 0 && out.length > 1) out.splice(at(out.length), 0, ...out.splice(at(out.length), 1));
  else if (edit === 1 && out.length > 0) out[at(out.length)] = pick(alphabet, rnd);
  else if (edit === 2) out.splice(at(out.length + 1), 0, pick(alphabet, rnd));
  else if (out.length > 0) out.splice(at(out.length), 1);
  while (out.length < length) out.splice(at(out.length + 1), 0, pick(alphabet, rnd));
  while (out.length > length) out.splice(at(out.length), 1);
  return out;
}

/**
 * `spec` with every repeat's `max` raised by 4, or undefined when no repeat
 * has a `max`: sampled beside the spec itself, so that legal sequences reach
 * the sampled lengths.
 */
function widened(spec: BrainActionCallSpec): BrainActionCallSpec | undefined {
  let changed = false;
  const widen = (node: BrainActionCallSpec): BrainActionCallSpec => {
    switch (node.type) {
      case "arg":
        return node;
      case "seq":
      case "bag":
        return { ...node, items: node.items.map(widen) };
      case "choice":
        return { ...node, options: node.options.map(widen) };
      case "optional":
        return { ...node, item: widen(node.item) };
      case "repeat":
        if (node.max !== undefined) changed = true;
        return { ...node, item: widen(node.item), max: node.max === undefined ? undefined : node.max + 4 };
      case "conditional":
        return { ...node, then: widen(node.then), else: node.else ? widen(node.else) : undefined };
    }
  };
  const result = widen(spec);
  return changed ? result : undefined;
}

/**
 * `count` distinct sequences of `minLength` to `maxLength` tiles for `spec`,
 * from `seed`: derivations of that length where one exists, about a third of
 * them perturbed, and perturbed derivations padded or cut to length otherwise.
 */
function sampleSequences(
  spec: BrainActionCallSpec,
  alphabet: readonly GrammarSymbol[],
  seed: number,
  count: number,
  minLength: number,
  maxLength: number
): GrammarSymbol[][] {
  const rnd = seededRandom(seed);
  const seen = new Set<string>();
  const out: GrammarSymbol[][] = [];
  for (let attempt = 0; out.length < count && attempt < count * 4; attempt++) {
    const length = minLength + Math.floor(rnd() * (maxLength - minLength + 1));
    let sequence = derive(spec, alphabet, rnd);
    for (let retry = 0; retry < 30 && (sequence.length < minLength || sequence.length > maxLength); retry++) {
      sequence = derive(spec, alphabet, rnd);
    }
    const fits = sequence.length >= minLength && sequence.length <= maxLength;
    if (!fits || rnd() < 0.3) sequence = perturb(sequence, alphabet, fits ? sequence.length : length, rnd);
    const key = show(sequence);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(sequence);
  }
  return out;
}

// ---- The comparison ----

/** TEST-ONLY. One parse diagnostic, its span in sequence indexes (the call's own tile is -1). */
export type __test__GrammarDiag = { code: number; from: number; to: number };

/**
 * TEST-ONLY. What the parser made of a sequence: clean or not, the tiles the
 * call consumed, its fills (the sequence index of each argument's first tile
 * and the slot it fills), and every diagnostic of the side.
 */
export type __test__ParserOutcome = {
  clean: boolean;
  consumed: number;
  fills: readonly (readonly [number, number])[];
  diags: readonly __test__GrammarDiag[];
};
type ParserOutcome = __test__ParserOutcome;

/**
 * TEST-ONLY. A disagreement between the parser and the reference. Soundness
 * kinds: `accepts-illegal` (clean, the reference rejects), `wrong-binding`
 * (the binding is not the preferred reading's, and not a later reading's
 * where `binds-later` applies), `overconsumes` (the call consumes a tile the
 * reference turns away), `unreported` (the first tile the call leaves is
 * covered by no diagnostic), `wrong-diagnostic` (the call's diagnostics differ
 * from what the rules report). Kinds listed with the completeness mismatches:
 * `refuses` (the reference accepts, the parser reports), `stops-early` (both
 * reject, the call ends before the first tile the reference turns away),
 * `reports-incomplete` (both stop at the same tile, where the parser reports
 * an incomplete call the rules complete), and `binds-later` (in a call spec
 * with the feature `failed-unit-binds-later`, the call accepts or stops where
 * the rules do with the binding of a later reading than the preferred one).
 */
export type __test__MismatchKind =
  | "accepts-illegal"
  | "wrong-binding"
  | "overconsumes"
  | "unreported"
  | "wrong-diagnostic"
  | "refuses"
  | "stops-early"
  | "reports-incomplete"
  | "binds-later";
type MismatchKind = __test__MismatchKind;

const SOUNDNESS_KINDS: readonly MismatchKind[] = [
  "accepts-illegal",
  "wrong-binding",
  "overconsumes",
  "unreported",
  "wrong-diagnostic",
];

/**
 * The codes a turned-away tile gets where it starts (B7): a value after a
 * finished call starts an unexpected expression; a word there is no
 * expression, its one report.
 */
const kTurnedAwayCodes: Record<GrammarSymbol["kind"], readonly number[]> = {
  mod: [ParseDiagCode.UnexpectedTokenKindInExpression],
  param: [ParseDiagCode.UnexpectedTokenKindInExpression],
  value: [ParseDiagCode.UnexpectedExpressionAfterExpression],
};

/**
 * The diagnostics the rules give a call that `verdict` rejects, as
 * `<code>@<index>`, sorted: `ActionCallParseFailure` on the call's tile when it
 * is incomplete, `ExpectedExpressionInSubExpr` on each lone word of the
 * preferred reading whose parameter does not declare `optionalValue`, and the
 * turned-away codes (B7) on the first tile the call leaves.
 */
function expectedDiagnostics(verdict: GrammarVerdict & { legal: false }, sequence: readonly GrammarSymbol[]): string[] {
  const out: string[] = [];
  if (verdict.incomplete) out.push(`${ParseDiagCode.ActionCallParseFailure}@-1`);
  for (const at of verdict.bindings[0]?.missingValues ?? [])
    out.push(`${ParseDiagCode.ExpectedExpressionInSubExpr}@${at}`);
  const at = verdict.firstUnconsumed;
  if (at < sequence.length) for (const code of kTurnedAwayCodes[sequence[at].kind]) out.push(`${code}@${at}`);
  return out.sort();
}

/**
 * Compare the parser's `outcome` on `sequence` with the reference's `verdict`.
 * `slotsOf` gives the slots an argument spec may fill. The parser's fills must
 * be those of the preferred reading, of a legal sequence and of one the call
 * stops in alike, and its diagnostics up to the first tile the call leaves
 * those the rules give (see `expectedDiagnostics`). When `laterReading` holds
 * (the call spec has the feature `failed-unit-binds-later`), fills of a later
 * reading are `binds-later`. Returns the kind of the first disagreement found,
 * or undefined when they agree.
 */
function classify(
  verdict: GrammarVerdict,
  outcome: ParserOutcome,
  sequence: readonly GrammarSymbol[],
  slotsOf: (arg: BrainActionCallArgSpec) => readonly number[],
  laterReading = false
): MismatchKind | undefined {
  const length = sequence.length;
  const covered = outcome.diags.some((d) => d.from <= outcome.consumed && outcome.consumed < d.to);
  if (outcome.consumed < length && !covered) return "unreported";
  const parsed = [...outcome.fills].sort((a, b) => a[0] - b[0]);
  const same = (binding: GrammarBinding): boolean =>
    binding.fills.length === parsed.length &&
    binding.fills.every(([at, , arg], k) => parsed[k][0] === at && slotsOf(arg).includes(parsed[k][1]));
  const otherBinding = (): MismatchKind =>
    laterReading && verdict.bindings.slice(1).some(same) ? "binds-later" : "wrong-binding";
  if (verdict.legal) {
    if (!outcome.clean) return "refuses";
    return same(verdict.bindings[0]) ? undefined : otherBinding();
  }
  if (outcome.clean) return "accepts-illegal";
  if (outcome.consumed > verdict.firstUnconsumed) return "overconsumes";
  if (outcome.consumed < verdict.firstUnconsumed) return "stops-early";
  const reportsIncomplete = outcome.diags.some((d) => d.code === ParseDiagCode.ActionCallParseFailure && d.from === -1);
  if (reportsIncomplete && !verdict.incomplete) return "reports-incomplete";
  const preferred = verdict.bindings[0];
  if (preferred !== undefined && !same(preferred)) return otherBinding();
  const actual = outcome.diags
    .filter((d) => d.from <= verdict.firstUnconsumed)
    .map((d) => `${d.code}@${d.from}`)
    .sort();
  return actual.join(" ") === expectedDiagnostics(verdict, sequence).join(" ") ? undefined : "wrong-diagnostic";
}

/** The entries of `found` missing from `allowed` (unlisted) and of `allowed` missing from `found` (stale). */
function diffAllowlist(found: readonly string[], allowed: readonly string[]): { unlisted: string[]; stale: string[] } {
  const foundSet = new Set(found);
  const allowedSet = new Set(allowed);
  return {
    unlisted: found.filter((entry) => !allowedSet.has(entry)),
    stale: allowed.filter((entry) => !foundSet.has(entry)),
  };
}

// ---- The parser side ----

/** TEST-ONLY. Tiles placed around the call on its side: before its own tile, and after its arguments. */
export type __test__GrammarSide = { before: readonly IBrainTileDef[]; after: readonly IBrainTileDef[] };

/**
 * TEST-ONLY. Parses sequences as the arguments of calls on one services
 * instance. `tileOf` gives the tile of a symbol (this kit's words and values
 * by default); `mkCall` registers an actuator with a call spec; `outcome`
 * parses a sequence after a call's tile, inside `side` when given, whose
 * `before` tiles must leave the call's tile where an operand stands (after a
 * complete expression the call lies in the side's surplus, which is not
 * parsed); `slotsOf` gives the slots of a call def an argument spec occupies.
 */
export type __test__GrammarHarness = {
  tileOf(symbol: GrammarSymbol): IBrainTileDef;
  mkCall(spec: BrainActionCallSpec): IBrainActionTileDef;
  outcome(call: IBrainActionTileDef, sequence: readonly GrammarSymbol[], side?: __test__GrammarSide): ParserOutcome;
  slotsOf(callDef: BrainActionCallDef): (arg: BrainActionCallArgSpec) => number[];
  /** Registers a sensor with a call spec and a number result: inline, or head-only when `inline` is false. */
  mkSensor(spec: BrainActionCallSpec, inline: boolean): IBrainActionTileDef;
  /** The tiles of a nested side after its head: `sensors[k]` for a sensor symbol naming `k`, parentheses, words and values. */
  sideTiles(sensors: readonly IBrainActionTileDef[], side: readonly SideSymbol[]): IBrainTileDef[];
  /** Parses `tiles` as one side and returns every call in it and every diagnostic, indexes less `base`. */
  parseSide(tiles: readonly IBrainTileDef[], base: number): __test__SideOutcome;
  /**
   * The side diagnostics of `tiles` standing on `side`, indexes less `base`:
   * their placement's, and on a WHEN side the position of each head-only
   * sensor call (`validateHeadOnlySensors`).
   */
  placementDiags(tiles: readonly IBrainTileDef[], side: RuleSide, base: number): __test__GrammarDiag[];
  /**
   * Parses `tiles` as one side, infers its types, and returns every argument
   * value whose type at parse differs from the type inference records for it
   * (see `valueTypeDisagreements`).
   */
  typeDisagreements(tiles: readonly IBrainTileDef[]): string[];
  /**
   * Parses `tiles` as one side and returns every mismatch between its error
   * nodes and its diagnostics (see `errorNodeMismatches`).
   */
  errorNodeMismatches(tiles: readonly IBrainTileDef[]): string[];
  /**
   * The types of the services (see `__test__GrammarTypes`): `typeOf` resolves
   * a name in the type registry, and `reaches` holds when the types differ and
   * the conversion registry finds a path between them within
   * `MAX_COERCION_PATH_LENGTH` steps, as type checking asks it.
   */
  types: GrammarTypes;
};

/** The first action call expression in `node`, at any depth, whose span starts at `from`. */
function findCall(node: unknown, from: number): { kind: string; span: { to: number } } | undefined {
  if (node === null || typeof node !== "object") return undefined;
  const items = (node as { toArray?: () => unknown[] }).toArray?.() ?? (Array.isArray(node) ? node : undefined);
  if (items !== undefined) {
    for (const item of items) {
      const found = findCall(item, from);
      if (found) return found;
    }
    return undefined;
  }
  const expr = node as { kind?: unknown; span?: { from: number; to: number } };
  if ((expr.kind === "actuator" || expr.kind === "sensor") && expr.span?.from === from) {
    return expr as { kind: string; span: { to: number } };
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "tileDef") continue;
    const found = findCall(value, from);
    if (found) return found;
  }
  return undefined;
}

/**
 * Create a harness on `services`. `tileOf` overrides the tile of a symbol;
 * this kit's words and values are made when it returns undefined. Call ids are
 * registered from `firstFnId` up.
 */
function createHarness(
  services: BrainServices,
  options: { firstFnId?: number; tileOf?: (symbol: GrammarSymbol) => IBrainTileDef | undefined } = {}
): __test__GrammarHarness {
  const tiles = new Map<string, IBrainTileDef>();
  const values = new Map<string, IBrainTileDef>([
    ["number", new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services)],
    ["string", new BrainTileLiteralDef(CoreTypeIds.String, "s", {}, services)],
    ["boolean", new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, services)],
  ]);
  /** A value of type `type`: a literal of this kit's own types, else a variable of the type of that name. */
  const valueOf = (type: string): IBrainTileDef => {
    let tile = values.get(type);
    if (!tile) {
      const typeId = services.runtime.types.resolveByName(type);
      if (typeId === undefined) throw new Error(`no type named ${type} for a bare value`);
      tile = new BrainTileVariableDef(
        mkVariableTileId(`grammar.${type}`),
        `grammar.${type}`,
        typeId,
        `grammar.${type}`
      );
      values.set(type, tile);
    }
    return tile;
  };
  const tileOf = (symbol: GrammarSymbol): IBrainTileDef => {
    const given = options.tileOf?.(symbol);
    if (given) return given;
    if (symbol.kind === "value") return valueOf(symbol.valueType ?? "number");
    let tile = tiles.get(symbol.tileId);
    if (!tile) {
      const id = parseTileId(symbol.tileId)?.id ?? symbol.tileId;
      tile = symbol.kind === "mod" ? new BrainTileModifierDef(id) : new BrainTileParameterDef(id, CoreTypeIds.Number);
      tiles.set(symbol.tileId, tile);
    }
    return tile;
  };
  let nextFnId = options.firstFnId ?? 4200;
  const mkCall = (spec: BrainActionCallSpec): IBrainActionTileDef => {
    const fnId = nextFnId++;
    const name = `grammar-call-${fnId}`;
    const fn = services.runtime.functions.register(fnId, name, false, { exec: () => VOID_VALUE }, mkCallDef(spec));
    return new BrainTileActuatorDef(name, mkActionDescriptor("actuator", fn));
  };
  const outcome = (
    call: IBrainActionTileDef,
    sequence: readonly GrammarSymbol[],
    side: __test__GrammarSide = { before: [], after: [] }
  ): ParserOutcome => {
    const placed = [...side.before, call, ...sequence.map(tileOf), ...side.after];
    const result = parseBrainTiles(
      List.from<IBrainTileDef>(placed),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const base = side.before.length + 1;
    const expr = findCall(result.exprs, side.before.length) as
      | {
          kind: string;
          span: { to: number };
          anons: List<SlotFill>;
          parameters: List<SlotFill>;
          modifiers: List<SlotFill>;
        }
      | undefined;
    if (expr === undefined) throw new Error("the call's expression is not in the parse result");
    const fills = [...expr.anons.toArray(), ...expr.parameters.toArray(), ...expr.modifiers.toArray()].map(
      (a) => [a.at - base, a.slotId] as const
    );
    const diags = result.diags
      .toArray()
      .map((d) => ({ code: d.code as number, from: d.span.from - base, to: d.span.to - base }));
    return { clean: diags.length === 0, consumed: expr.span.to - base, fills, diags };
  };
  const slotsOf =
    (callDef: BrainActionCallDef) =>
    (arg: BrainActionCallArgSpec): number[] =>
      callDef.argSlots
        .toArray()
        .filter((slot) => isDeclaredArgSlot(slot) && slot.argSpec === arg)
        .map((slot) => slot.slotId);
  const mkSensor = (spec: BrainActionCallSpec, inline: boolean): IBrainActionTileDef => {
    const fnId = nextFnId++;
    const name = `grammar-sensor-${fnId}`;
    const fn = services.runtime.functions.register(fnId, name, false, { exec: () => VOID_VALUE }, mkCallDef(spec));
    return new BrainTileSensorDef(name, mkActionDescriptor("sensor", fn, CoreTypeIds.Number), { headOnly: !inline });
  };
  const parens = {
    open: new BrainTileControlFlowDef(CoreControlFlowId.OpenParen),
    close: new BrainTileControlFlowDef(CoreControlFlowId.CloseParen),
  };
  const sideTiles = (sensors: readonly IBrainActionTileDef[], side: readonly SideSymbol[]): IBrainTileDef[] =>
    side.map((symbol) => {
      if (symbol.kind === "sensor") return sensors[symbol.sensor ?? 0];
      if (symbol.kind === "open" || symbol.kind === "close") return parens[symbol.kind];
      return tileOf(symbol as GrammarSymbol);
    });
  const parseSide = (tiles: readonly IBrainTileDef[], base: number): __test__SideOutcome => {
    const result = parseBrainTiles(
      List.from<IBrainTileDef>([...tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const calls = new Map<number, __test__ParsedCall>();
    collectCalls(result.exprs, base, calls);
    const diags = result.diags
      .toArray()
      .map((d) => ({ code: d.code as number, from: d.span.from - base, to: d.span.to - base }));
    return { calls, diags };
  };
  const placementDiags = (tiles: readonly IBrainTileDef[], side: RuleSide, base: number): __test__GrammarDiag[] => {
    const src = List.from<IBrainTileDef>([...tiles]);
    const { localizer } = services.app;
    const diags = validateTilePlacement(src, side, localizer).toArray();
    if (side === RuleSide.When) {
      const parsed = parseBrainTiles(src, services.shared.conversions, services.runtime.types, localizer);
      diags.push(...validateHeadOnlySensors(src, parsed.exprs, localizer).toArray());
    }
    return diags.map((d) => ({ code: d.code as number, from: d.span.from - base, to: d.span.to - base }));
  };
  const typeDisagreements = (tiles: readonly IBrainTileDef[]): string[] => {
    const result = parseBrainTiles(
      List.from<IBrainTileDef>([...tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const env: TypeEnv = new Dict<number, TypeInfo>();
    const catalogs = List.from<ITileCatalog>([services.edit.tiles]);
    result.exprs.forEach((expr) => {
      computeExpectedTypes(expr, env);
    });
    result.exprs.forEach((expr) => {
      computeInferredTypes(
        expr,
        catalogs,
        env,
        services.shared.conversions,
        services.runtime.types,
        services.app.localizer
      );
    });
    return valueTypeDisagreements(result.exprs.toArray(), env, services);
  };
  const nodeMismatches = (tiles: readonly IBrainTileDef[]): string[] =>
    errorNodeMismatches(
      parseBrainTiles(
        List.from<IBrainTileDef>([...tiles]),
        services.shared.conversions,
        services.runtime.types,
        services.app.localizer
      )
    );
  const types: GrammarTypes = {
    typeOf: (name) => services.runtime.types.resolveByName(name),
    reaches: (from, to) =>
      from !== to && (services.shared.conversions.findBestPath(from, to, MAX_COERCION_PATH_LENGTH)?.size() ?? 0) > 0,
  };
  return {
    tileOf,
    mkCall,
    outcome,
    slotsOf,
    mkSensor,
    sideTiles,
    parseSide,
    placementDiags,
    typeDisagreements,
    errorNodeMismatches: nodeMismatches,
    types,
  };
}

/** Every action call expression in `node`, at any depth, into `out` by its first tile, indexes less `base`. */
function collectCalls(node: unknown, base: number, out: Map<number, __test__ParsedCall>): void {
  if (node === null || typeof node !== "object") return;
  const items = (node as { toArray?: () => unknown[] }).toArray?.() ?? (Array.isArray(node) ? node : undefined);
  if (items !== undefined) {
    for (const item of items) collectCalls(item, base, out);
    return;
  }
  const expr = node as {
    kind?: unknown;
    span?: { from: number; to: number };
    anons?: List<SlotFill>;
    parameters?: List<SlotFill>;
    modifiers?: List<SlotFill>;
  };
  if ((expr.kind === "actuator" || expr.kind === "sensor") && expr.span && expr.anons) {
    const slots = [
      ...expr.anons.toArray(),
      ...(expr.parameters?.toArray() ?? []),
      ...(expr.modifiers?.toArray() ?? []),
    ];
    out.set(expr.span.from - base, {
      kind: expr.kind,
      from: expr.span.from - base,
      to: expr.span.to - base,
      fills: slots.map((a) => [a.at - base, a.slotId] as const),
    });
  }
  for (const [key, value] of Object.entries(node)) {
    if (key !== "tileDef") collectCalls(value, base, out);
  }
}

/** The part of a slot expression the comparison reads. */
type SlotFill = { at: number; slotId: number };

/** The codes of the parse diagnostics an error node stands for. */
const kErrorNodeCodes: ReadonlySet<number> = new Set([
  ParseDiagCode.UnexpectedActionCallAfterExpression,
  ParseDiagCode.UnexpectedExpressionAfterExpression,
  ParseDiagCode.ExpectedExpressionInSubExpr,
  ParseDiagCode.UnexpectedTokenKindInExpression,
  ParseDiagCode.UnexpectedOperatorInExpression,
  ParseDiagCode.UnexpectedControlFlowInExpression,
  ParseDiagCode.InvalidAssignmentTarget,
  ParseDiagCode.ReadOnlyFieldAssignment,
  ParseDiagCode.ReadOnlyResultFieldAssignment,
  ParseDiagCode.AssignmentInArgumentValue,
  ParseDiagCode.ShaperWithoutSignal,
  ParseDiagCode.ShaperOutsideChain,
  ParseDiagCode.ValueShaperAfterChain,
]);

/** Every node of `expr`, the expressions an error node holds included, a node before the nodes inside it. */
function treeNodes(expr: Expr, out: Expr[] = []): Expr[] {
  out.push(expr);
  const inside: (Expr | undefined)[] = [];
  switch (expr.kind) {
    case "binaryOp":
      inside.push(expr.left, expr.right);
      break;
    case "unaryOp":
      inside.push(expr.operand);
      break;
    case "assignment":
      inside.push(expr.target, expr.value);
      break;
    case "parameter":
      inside.push(expr.value);
      break;
    case "fieldAccess":
      inside.push(expr.object);
      break;
    case "errorExpr":
      inside.push(expr.expr, expr.trailing);
      break;
    case "sensor":
    case "actuator":
      for (const slots of [expr.anons, expr.parameters, expr.modifiers]) {
        for (const slot of slots.toArray()) inside.push(slot.expr);
      }
      break;
    default:
      break;
  }
  for (const node of inside) if (node !== undefined) treeNodes(node, out);
  return out;
}

/**
 * TEST-ONLY. Every mismatch between the error nodes of `result`'s tree and its
 * diagnostics, each written `<kind> <code>@<from>-<to>`: `node` for an error
 * node that no diagnostic with its code, message and span stands for, and
 * `diagnostic` for a diagnostic of an error node's code (`kErrorNodeCodes`)
 * that no error node stands for. Each diagnostic stands for one node. The
 * `ExpectedExpressionInSubExpr` of a lone parameter word, a parameter node
 * with no value spanning the diagnostic's tiles, and the
 * `AssignmentInArgumentValue` of an assignment node, on its operator tile
 * (between its target and its value), have no error node and are no mismatch.
 */
function errorNodeMismatches(result: ParseResult): string[] {
  const nodes = result.exprs.toArray().flatMap((expr) => treeNodes(expr));
  const key = (code: number, message: string, from: number, to: number) => `${code}@${from}-${to} ${message}`;
  const pending = new Map<string, number>();
  for (const node of nodes) {
    if (node.kind !== "errorExpr") continue;
    const k = key(node.code, node.message, node.span.from, node.span.to);
    pending.set(k, (pending.get(k) ?? 0) + 1);
  }
  const loneWords = new Set(
    nodes
      .filter((node): node is ParameterExpr => node.kind === "parameter" && node.value === undefined)
      .map((node) => `${node.span.from}-${node.span.to}`)
  );
  const assignments = nodes.filter((node): node is AssignmentExpr => node.kind === "assignment");
  const onAssignmentOperator = (from: number): boolean =>
    assignments.some(
      (node) => node.value.kind !== "empty" && node.target.span.to <= from && from < node.value.span.from
    );
  const out: string[] = [];
  for (const diag of result.diags.toArray()) {
    if (!kErrorNodeCodes.has(diag.code)) continue;
    const k = key(diag.code, diag.message, diag.span.from, diag.span.to);
    const left = pending.get(k) ?? 0;
    const span = `${diag.span.from}-${diag.span.to}`;
    if (left > 0) pending.set(k, left - 1);
    else if (
      !(diag.code === ParseDiagCode.ExpectedExpressionInSubExpr && loneWords.has(span)) &&
      !(diag.code === ParseDiagCode.AssignmentInArgumentValue && onAssignmentOperator(diag.span.from))
    ) {
      out.push(`diagnostic ${diag.code}@${span}`);
    }
  }
  for (const [k, left] of pending) {
    for (let n = 0; n < left; n++) out.push(`node ${k.slice(0, k.indexOf(" "))}`);
  }
  return out;
}

/**
 * TEST-ONLY. Every argument value in `exprs`, at any depth -- a bare value or
 * a parameter's value of any call -- whose type by the typing rule the parser
 * applies (`valueTypeOf`) differs from the type inference recorded for it in
 * `env` (the unknown type standing for no type and for the failed type), each
 * written `<span start>: <type at parse> != <inferred type>`.
 */
function valueTypeDisagreements(exprs: readonly Expr[], env: TypeEnv, services: BrainServices): string[] {
  const out: string[] = [];
  const check = (value: Expr, at: number): void => {
    const atParse = valueTypeOf(value, services.shared.conversions, services.runtime.types) ?? CoreTypeNames.Unknown;
    const typeInfo = env.get(value.nodeId);
    const inferred = typeInfo?.failed ? CoreTypeNames.Unknown : typeInfo?.inferred;
    if (atParse !== inferred) out.push(`${at}: ${atParse} != ${inferred}`);
  };
  const visit = (expr: Expr): void => {
    switch (expr.kind) {
      case "sensor":
      case "actuator":
        for (const slot of expr.anons.toArray()) {
          check(slot.expr, slot.at);
          visit(slot.expr);
        }
        for (const slot of expr.parameters.toArray()) visit(slot.expr);
        return;
      case "parameter":
        if (expr.value !== undefined) {
          check(expr.value, expr.span?.from ?? -1);
          visit(expr.value);
        }
        return;
      case "binaryOp":
        visit(expr.left);
        visit(expr.right);
        return;
      case "unaryOp":
        visit(expr.operand);
        return;
      case "fieldAccess":
        visit(expr.object);
        return;
      case "assignment":
        visit(expr.target);
        visit(expr.value);
        return;
      case "errorExpr":
        if (expr.expr !== undefined) visit(expr.expr);
        if (expr.trailing !== undefined) visit(expr.trailing);
        return;
      default:
        return;
    }
  };
  for (const expr of exprs) visit(expr);
  return out;
}

/**
 * TEST-ONLY. The mismatches of one call spec over `sequences`, as entries
 * `<label> | <kind> | <sequence>`, every mismatch an entry. `extensions` holds
 * the completeness entries whose sequence extends that of an earlier
 * completeness entry (a proper prefix of it is one), so the other completeness
 * entries are the shortest forms. `legal` counts the legal sequences.
 */
function compareSequences(
  harness: __test__GrammarHarness,
  call: IBrainActionTileDef,
  spec: BrainActionCallSpec,
  sequences: readonly GrammarSymbol[][],
  label: string,
  side?: __test__GrammarSide
): { entries: string[]; extensions: string[]; compared: number; legal: number } {
  const slotsOf = harness.slotsOf(call.action.callDef);
  const laterReading = specFeatures(spec).includes("failed-unit-binds-later");
  const entries: string[] = [];
  const extensions: string[] = [];
  const incomplete = new Set<string>();
  let legal = 0;
  for (const sequence of sequences) {
    const verdict = referenceVerdict(spec, sequence, harness.types);
    if (verdict.legal) legal++;
    const kind = classify(verdict, harness.outcome(call, sequence, side), sequence, slotsOf, laterReading);
    if (!kind) continue;
    const entry = `${label} | ${kind} | ${show(sequence)}`;
    entries.push(entry);
    if (SOUNDNESS_KINDS.includes(kind)) continue;
    const prefixes = sequence.map((_, end) => show(sequence.slice(0, end)));
    if (prefixes.some((prefix) => incomplete.has(prefix))) extensions.push(entry);
    incomplete.add(show(sequence));
  }
  return { entries, extensions, compared: sequences.length, legal };
}

/** Whether `entry` names a soundness mismatch. */
const isSoundnessEntry = (entry: string): boolean => SOUNDNESS_KINDS.some((kind) => entry.includes(` | ${kind} | `));

// ---- Nested calls ----

/**
 * TEST-ONLY. One tile after the head call of a side whose argument values may
 * be calls: a word or a value as in `__test__GrammarSymbol`, the tile of the
 * sensor at index `sensor` of the side's sensors, which opens a call, or an
 * opening or closing parenthesis.
 */
export type __test__SideSymbol = {
  name: string;
  kind: "mod" | "param" | "value" | "sensor" | "open" | "close";
  tileId: string;
  valueType?: string;
  sensor?: number;
};
type SideSymbol = __test__SideSymbol;

/** TEST-ONLY. A sensor of a nested side: its call spec and the name of its result's type. */
export type __test__NestedSensor = { spec: BrainActionCallSpec; outputType: string };

/**
 * TEST-ONLY. One call of a nested side as the rules place it: its tile (-1
 * for the head), its sensor (-1 for the head), the tile after its last, its
 * own sequence (each operand one value of the operand's type), the side index
 * of each symbol, and the single-call verdict on that sequence.
 */
export type __test__NestedCall = {
  at: number;
  sensor: number;
  end: number;
  sequence: readonly GrammarSymbol[];
  tileAt: readonly number[];
  verdict: GrammarVerdict;
};
type NestedCall = __test__NestedCall;

/**
 * TEST-ONLY. The reference's answer for a nested side: every call placed
 * before the cut, in tile order; the cut, the first tile no open call takes at
 * the side's top level (undefined when the head call takes every tile); and
 * the diagnostics of the groups before the cut, as `<code>@<tile>`.
 */
export type __test__NestedVerdict = {
  calls: readonly NestedCall[];
  cut: number | undefined;
  groupDiags: readonly string[];
};
type NestedVerdict = __test__NestedVerdict;

/** TEST-ONLY. One call of a parse: its kind, its first tile and the tile after its last, and its fills. */
export type __test__ParsedCall = {
  kind: string;
  from: number;
  to: number;
  fills: readonly (readonly [number, number])[];
};

/** TEST-ONLY. What the parser made of a side: every call by its first tile, and every diagnostic. */
export type __test__SideOutcome = {
  calls: ReadonlyMap<number, __test__ParsedCall>;
  diags: readonly __test__GrammarDiag[];
};
type SideOutcome = __test__SideOutcome;

/** The value symbol of an operand whose type is not known: a group with no expression. */
const kUntypedValue: GrammarSymbol = { name: "<?>", kind: "value", tileId: "", valueType: undefined };

const beginsSideOperand = (symbol: SideSymbol | undefined): boolean =>
  symbol !== undefined && (symbol.kind === "value" || symbol.kind === "sensor" || symbol.kind === "open");

/** How far the reference's match reaches over a sequence of `length` (B7): to its end when some match consumes it all. */
function referenceReach(verdict: GrammarVerdict, length: number): number {
  return verdict.legal ? length : verdict.firstUnconsumed;
}

/** An argument unit of a call's tiles: a word with its value operand or lone, or a bare value operand. */
type SideUnit = {
  kind: "mod" | "param" | "value";
  at: number;
  end: number;
  symbol: SideSymbol;
  valueAt: number | undefined;
  valueType: string | undefined;
};

/** The symbols a unit adds to its call's own sequence, each with its side index. */
function unitSymbols(unit: SideUnit): [GrammarSymbol, number][] {
  const value = (): GrammarSymbol => (unit.valueType === undefined ? kUntypedValue : valueSymbol(unit.valueType));
  if (unit.kind === "value") return [[value(), unit.at]];
  const word: GrammarSymbol = { name: unit.symbol.name, kind: unit.kind, tileId: unit.symbol.tileId };
  return unit.valueAt === undefined
    ? [[word, unit.at]]
    : [
        [word, unit.at],
        [value(), unit.valueAt],
      ];
}

/**
 * The reference for a side whose head call has `headSpec` and whose sensor
 * symbols open calls of `sensors` (the section "Nested Calls" of the docs
 * page). An operand is a value, a sensor call with every tile it takes, or a
 * group: a group with a matching closing parenthesis ends after that
 * parenthesis, the tiles between its expression and the parenthesis being one
 * problem (N6); a group with none ends as N7 says. The alphabet holds no
 * actuator inside a group, so the surplus code for a call tile is pinned by
 * the parser's own tests. Each call takes, from the tiles after its own up to a closing
 * parenthesis or the side's end, the units its spec consumes as one call
 * matched alone (the single-call reference), each operand one value; the first
 * unit it turns away closes it and is offered to the call around it.
 */
function nestedVerdict(
  headSpec: BrainActionCallSpec,
  sensors: readonly __test__NestedSensor[],
  side: readonly SideSymbol[],
  types: GrammarTypes
): NestedVerdict {
  type Operand = { end: number; valueType: string | undefined };
  const calls: NestedCall[] = [];
  const groupDiags: [number, string][] = [];
  const operands = new Map<number, Operand>();
  // The opening parentheses with a matching closing one, paired as brackets pair.
  const closes = new Map<number, number>();
  // The parser does not parse a surplus, so calls and diagnostics found
  // inside one are dropped from the verdict.
  const surpluses: { from: number; to: number; diag: [number, string] }[] = [];
  const pending: number[] = [];
  side.forEach((symbol, k) => {
    if (symbol.kind === "open") pending.push(k);
    else if (symbol.kind === "close" && pending.length > 0) closes.set(pending.pop() as number, k);
  });
  // Whether a call tile before the word at `k`, right after the opening
  // parenthesis of a group with no match, names it: such a group lies in no
  // group that closes, so the calls in its group are the head and the sensor
  // symbols before the word that no group that closes holds.
  const wordsOf = (spec: BrainActionCallSpec): string[] =>
    spec.type === "arg" ? (spec.anonymous ? [] : [spec.tileId]) : children(spec).flatMap(wordsOf);
  const inClosedGroup = (k: number): boolean => [...closes].some(([open, close]) => open < k && k < close);
  const namedBefore = (k: number): boolean => {
    const word = side[k].tileId;
    if (wordsOf(headSpec).includes(word)) return true;
    for (let c = 0; c < k; c++) {
      const symbol = side[c];
      if (symbol.kind !== "sensor" || inClosedGroup(c)) continue;
      if (wordsOf(sensors[symbol.sensor ?? 0].spec).includes(word)) return true;
    }
    return false;
  };
  const operand = (j: number): Operand => {
    let known = operands.get(j);
    if (known === undefined) {
      known = parseOperand(j);
      operands.set(j, known);
    }
    return known;
  };
  const parseOperand = (j: number): Operand => {
    const symbol = side[j];
    if (symbol.kind === "value") return { end: j + 1, valueType: symbol.valueType };
    if (symbol.kind === "sensor") {
      const index = symbol.sensor ?? 0;
      return { end: callAt(j, sensors[index].spec, index), valueType: sensors[index].outputType };
    }
    let inner: Operand = { end: j + 2, valueType: undefined };
    const first = side[j + 1];
    if (beginsSideOperand(first)) inner = operand(j + 1);
    else if (first === undefined || first.kind === "close") {
      groupDiags.push([j + 1, `${ParseDiagCode.ExpectedExpressionInSubExpr}@${j + 1}`]);
      inner = { end: j + 1, valueType: undefined };
    } else if (!closes.has(j) && namedBefore(j + 1)) {
      // In a group with no match the word ends the group's missing expression
      // and goes to the calls outside, which a call tile before it names.
      groupDiags.push([j + 1, `${ParseDiagCode.ExpectedExpressionInSubExpr}@${j + 1}`]);
      groupDiags.push([j, `${ParseDiagCode.ExpectedClosingParen}@${j}`]);
      return { end: j + 1, valueType: undefined };
    } else {
      // A word is a stray tile; an operand right after it is the group's expression, of no type.
      groupDiags.push([j + 1, `${ParseDiagCode.UnexpectedTokenKindInExpression}@${j + 1}`]);
      if (beginsSideOperand(side[j + 2])) inner = { end: operand(j + 2).end, valueType: undefined };
    }
    const match = closes.get(j);
    if (match === undefined) {
      // N7: with no matching closing parenthesis, the first tile the group's
      // expression does not take ends the group and goes to the calls outside.
      groupDiags.push([j, `${ParseDiagCode.ExpectedClosingParen}@${j}`]);
      return inner;
    }
    if (inner.end === match) return { end: match + 1, valueType: inner.valueType };
    // The tiles up to the matching closing parenthesis are the group's
    // surplus, not parsed: one problem at its first tile, and no type.
    const surplus = side[inner.end];
    const code =
      surplus.kind === "mod" || surplus.kind === "param"
        ? ParseDiagCode.UnexpectedTokenKindInExpression
        : ParseDiagCode.UnexpectedExpressionAfterExpression;
    const diag: [number, string] = [inner.end, `${code}@${inner.end}`];
    groupDiags.push(diag);
    surpluses.push({ from: inner.end, to: match, diag });
    return { end: match + 1, valueType: undefined };
  };
  const callAt = (at: number, spec: BrainActionCallSpec, sensor: number): number => {
    const units: SideUnit[] = [];
    let pos = at + 1;
    while (pos < side.length) {
      const symbol = side[pos];
      const isWord = symbol.kind === "mod" || symbol.kind === "param";
      if (!isWord && !beginsSideOperand(symbol)) break;
      const unit: SideUnit = {
        kind: isWord ? (symbol.kind as "mod" | "param") : "value",
        at: pos,
        end: pos + 1,
        symbol,
        valueAt: undefined,
        valueType: undefined,
      };
      const valueAt = isWord ? (symbol.kind === "param" && beginsSideOperand(side[pos + 1]) ? pos + 1 : -1) : pos;
      if (valueAt >= 0) {
        const value = operand(valueAt);
        unit.valueType = value.valueType;
        unit.end = value.end;
        if (isWord) unit.valueAt = valueAt;
      }
      units.push(unit);
      pos = unit.end;
    }
    const pairs = units.flatMap(unitSymbols);
    const sequence = pairs.map(([symbol]) => symbol);
    const tileAt = pairs.map(([, tile]) => tile);
    const verdict = referenceVerdict(spec, sequence, types);
    const reach = referenceReach(verdict, sequence.length);
    const end = reach < sequence.length ? tileAt[reach] : pos;
    const own = sequence.slice(0, reach);
    const ownVerdict = reach === sequence.length ? verdict : referenceVerdict(spec, own, types);
    calls.push({ at, sensor, end, sequence: own, tileAt: tileAt.slice(0, reach), verdict: ownVerdict });
    return end;
  };
  const headEnd = callAt(-1, headSpec, -1);
  const cut = headEnd < side.length ? headEnd : undefined;
  const before = (tile: number): boolean => cut === undefined || tile < cut;
  // A tile lies in a surplus other than the one whose own diagnostic `own` is.
  const inSurplus = (tile: number, own?: [number, string]): boolean =>
    surpluses.some((r) => r.diag !== own && tile >= r.from && tile < r.to);
  return {
    calls: calls.filter((call) => before(call.at) && !inSurplus(call.at)).sort((a, b) => a.at - b.at),
    cut,
    // A zero-width missing operand at the cut stands before it.
    groupDiags: groupDiags
      .filter(
        (entry) =>
          (before(entry[0]) ||
            (entry[0] === cut && entry[1] === `${ParseDiagCode.ExpectedExpressionInSubExpr}@${cut}`)) &&
          !inSurplus(entry[0], entry)
      )
      .map(([, diag]) => diag),
  };
}

/**
 * The code of the side's surplus, which starts at the cut, by the tile there
 * (N8): `UnexpectedTokenKindInExpression` for a word,
 * `UnexpectedControlFlowInExpression` for a closing parenthesis,
 * `UnexpectedExpressionAfterExpression` for any other tile, a group included.
 */
function cutCode(symbol: SideSymbol): number {
  if (symbol.kind === "mod" || symbol.kind === "param") return ParseDiagCode.UnexpectedTokenKindInExpression;
  if (symbol.kind === "close") return ParseDiagCode.UnexpectedControlFlowInExpression;
  return ParseDiagCode.UnexpectedExpressionAfterExpression;
}

/**
 * Compare the parser's `outcome` on a nested side with the reference's
 * `verdict`. `slotsOf` gives, per sensor index (-1 for the head), the slots an
 * argument spec may fill. Every call's extent is compared first: one past the
 * reference's is `overconsumes`; one short of it is `wrong-binding` when a call
 * around it binds a tile it leaves, and `stops-early` otherwise. A call the
 * parser never reaches because it lies in the side's surplus is `stops-early`
 * too. With the extents equal, each call is classified on its own sequence as
 * one call (`classify`), and then the diagnostics no call owns: the groups' and
 * the cut's. `laterReading` tells, per sensor index, whether that call's spec
 * has the feature `failed-unit-binds-later` (see `classify`). A short extent
 * returns `stops-early` without the later steps; otherwise returns the first
 * soundness kind found, else the first completeness kind, else undefined.
 */
function classifyNested(
  verdict: NestedVerdict,
  outcome: SideOutcome,
  side: readonly SideSymbol[],
  slotsOf: (sensor: number) => (arg: BrainActionCallArgSpec) => readonly number[],
  laterReading: (sensor: number) => boolean = () => false
): MismatchKind | undefined {
  let early = false;
  // The parser does not parse the side's surplus, which starts where the head ends.
  const headEnd = outcome.calls.get(-1)?.to ?? Number.POSITIVE_INFINITY;
  for (const call of verdict.calls) {
    const parsed = outcome.calls.get(call.at);
    if (parsed === undefined && call.at >= headEnd) {
      early = true;
      continue;
    }
    if (parsed === undefined) return "wrong-binding";
    if (parsed.to > call.end) return "overconsumes";
    if (parsed.to < call.end) {
      const left = (tile: number): boolean => tile >= parsed.to && tile < call.end;
      for (const other of outcome.calls.values()) {
        if (other.from < parsed.to && other.from !== call.at && other.fills.some(([at]) => left(at))) {
          return "wrong-binding";
        }
      }
      early = true;
    }
  }
  if (early) return "stops-early";
  const owned = new Set<__test__GrammarDiag>();
  let incomplete: MismatchKind | undefined;
  for (const call of verdict.calls) {
    const parsed = outcome.calls.get(call.at) as __test__ParsedCall;
    const indexOf = new Map(call.tileAt.map((tile, k) => [tile, k]));
    const words = new Set(call.tileAt.filter((_, k) => call.sequence[k].kind !== "value"));
    const diags = outcome.diags.filter(
      (d) =>
        (d.code === ParseDiagCode.ActionCallParseFailure && d.from === call.at) ||
        (d.code === ParseDiagCode.ExpectedExpressionInSubExpr && words.has(d.from) && d.to > d.from)
    );
    for (const d of diags) owned.add(d);
    const local: ParserOutcome = {
      clean: diags.length === 0,
      consumed: call.sequence.length,
      fills: parsed.fills.map(([at, slot]) => [indexOf.get(at) ?? -2, slot] as const),
      diags: diags.map((d) => {
        const from = d.code === ParseDiagCode.ActionCallParseFailure ? -1 : (indexOf.get(d.from) as number);
        return { code: d.code, from, to: from + 1 };
      }),
    };
    const kind = classify(call.verdict, local, call.sequence, slotsOf(call.sensor), laterReading(call.sensor));
    if (kind !== undefined && SOUNDNESS_KINDS.includes(kind)) return kind;
    incomplete ??= kind;
  }
  const cut = verdict.cut ?? Number.POSITIVE_INFINITY;
  // A zero-width diagnostic at the cut stands before it.
  const beforeCut = (d: __test__GrammarDiag): boolean => d.from < cut || (d.from === cut && d.to === cut);
  const rest = outcome.diags.filter((d) => !owned.has(d) && beforeCut(d)).map((d) => `${d.code}@${d.from}`);
  if (rest.sort().join(" ") !== [...verdict.groupDiags].sort().join(" ")) return "wrong-diagnostic";
  if (verdict.cut !== undefined) {
    // The surplus is not parsed: its one diagnostic is the only one at or after the cut.
    const actual = outcome.diags.filter((d) => !owned.has(d) && !beforeCut(d));
    if (actual.length === 0) return "unreported";
    if (actual.length !== 1 || actual[0].code !== cutCode(side[cut]) || actual[0].from !== cut) {
      return "wrong-diagnostic";
    }
  }
  return incomplete;
}

/** The side written as its symbol names separated by spaces. */
const showSide = (side: readonly SideSymbol[]): string => side.map((s) => s.name).join(" ");

/**
 * TEST-ONLY. The words of every spec, sorted by name, a number value and a
 * value of `string` or `boolean` where an anonymous argument takes it, a
 * sensor symbol per sensor (named by `sensorNames`), and both parentheses: the
 * symbols a nested side's tiles are drawn from.
 */
function sideAlphabet(specs: readonly BrainActionCallSpec[], sensorNames: readonly string[]): SideSymbol[] {
  const words = new Map<string, SideSymbol>();
  const types = new Set<string>(["number"]);
  for (const spec of specs) {
    for (const symbol of alphabetOf(spec)) {
      if (symbol.kind === "value") types.add(symbol.valueType ?? "number");
      else words.set(symbol.tileId, symbol);
    }
  }
  const alphabet: SideSymbol[] = [...words.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const type of ["number", "string", "boolean"]) if (types.has(type)) alphabet.push(kValues[type]);
  for (const [k, name] of sensorNames.entries()) alphabet.push({ name, kind: "sensor", tileId: "", sensor: k });
  alphabet.push({ name: "(", kind: "open", tileId: "" }, { name: ")", kind: "close", tileId: "" });
  return alphabet;
}

/**
 * TEST-ONLY. `count` distinct sides of `minLength` to `maxLength` tiles from
 * `seed`: a derivation of the head spec whose values become, at random, a
 * sensor's call with a derivation of its own spec (to `depth` levels), a
 * group around a value or such a call, and about a third of them perturbed.
 */
function sampleSides(
  headSpec: BrainActionCallSpec,
  sensors: readonly __test__NestedSensor[],
  alphabet: readonly SideSymbol[],
  plan: { seed: number; count: number; minLength: number; maxLength: number; depth: number }
): SideSymbol[][] {
  const rnd = seededRandom(plan.seed);
  const words = alphabet.filter((s) => s.kind === "mod" || s.kind === "param") as GrammarSymbol[];
  const sensorSymbols = alphabet.filter((s) => s.kind === "sensor");
  const open = alphabet.find((s) => s.kind === "open") as SideSymbol;
  const close = alphabet.find((s) => s.kind === "close") as SideSymbol;
  const expand = (spec: BrainActionCallSpec, depth: number): SideSymbol[] =>
    derive(spec, words, rnd).flatMap((symbol): SideSymbol[] => {
      if (symbol.kind !== "value") return [symbol];
      let value: SideSymbol[] = [symbol];
      if (depth > 0 && rnd() < 0.5) {
        const sensor = pick(sensorSymbols, rnd);
        value = [sensor, ...expand(sensors[sensor.sensor ?? 0].spec, depth - 1)];
      }
      return rnd() < 0.25 ? [open, ...value, close] : value;
    });
  const seen = new Set<string>();
  const out: SideSymbol[][] = [];
  for (let attempt = 0; out.length < plan.count && attempt < plan.count * 6; attempt++) {
    let side = expand(headSpec, plan.depth);
    const length = plan.minLength + Math.floor(rnd() * (plan.maxLength - plan.minLength + 1));
    const fits = side.length >= plan.minLength && side.length <= plan.maxLength;
    if (!fits || rnd() < 0.3) {
      side = perturb(side as GrammarSymbol[], alphabet as GrammarSymbol[], fits ? side.length : length, rnd);
    }
    const key = showSide(side);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(side);
  }
  return out;
}

/**
 * TEST-ONLY. The mismatches of one nested side group over `sides`, as entries
 * `<label> | <kind> | <side>`, with `extensions` as `compareSequences` gives
 * them: the head call `head`
 * with spec `headSpec`, and the sensors `sensorTiles` with `sensors`. `legal`
 * counts the sides whose every call is legal and that have no cut, `deep` the
 * sides where the rules place a call inside a call inside the head call.
 */
function compareNested(
  harness: __test__GrammarHarness,
  head: IBrainActionTileDef,
  headSpec: BrainActionCallSpec,
  sensorTiles: readonly IBrainActionTileDef[],
  sensors: readonly __test__NestedSensor[],
  sides: readonly SideSymbol[][],
  label: string
): { entries: string[]; extensions: string[]; compared: number; legal: number; deep: number } {
  const headSlots = harness.slotsOf(head.action.callDef);
  const sensorSlots = sensorTiles.map((tile) => harness.slotsOf(tile.action.callDef));
  const slotsOf = (sensor: number) => (sensor < 0 ? headSlots : sensorSlots[sensor]);
  const laterReadings = [headSpec, ...sensors.map((sensor) => sensor.spec)].map((spec) =>
    specFeatures(spec).includes("failed-unit-binds-later")
  );
  const laterReading = (sensor: number): boolean => laterReadings[sensor + 1];
  const entries: string[] = [];
  const extensions: string[] = [];
  const incomplete = new Set<string>();
  let legal = 0;
  let deep = 0;
  for (const side of sides) {
    const verdict = nestedVerdict(headSpec, sensors, side, harness.types);
    if (verdict.cut === undefined && verdict.calls.every((call) => call.verdict.legal)) legal++;
    const depthOf = (call: NestedCall): number =>
      verdict.calls.filter((outer) => outer.at < call.at && call.at < outer.end).length;
    if (verdict.calls.some((call) => depthOf(call) >= 2)) deep++;
    const outcome = harness.parseSide([head, ...harness.sideTiles(sensorTiles, side)], 1);
    const kind = classifyNested(verdict, outcome, side, slotsOf, laterReading);
    if (!kind) continue;
    const entry = `${label} | ${kind} | ${showSide(side)}`;
    entries.push(entry);
    if (SOUNDNESS_KINDS.includes(kind)) continue;
    const prefixes = side.map((_, end) => showSide(side.slice(0, end)));
    if (prefixes.some((prefix) => incomplete.has(prefix))) extensions.push(entry);
    incomplete.add(showSide(side));
  }
  return { entries, extensions, compared: sides.length, legal, deep };
}

// ---- The actions of a catalog ----

/**
 * TEST-ONLY. One action tile of a catalog under the comparison: the tile, its
 * call spec, the rule side its kind places it on (a sensor on WHEN, an
 * actuator on DO), and the alphabet of its sequences (see `catalogAlphabet`).
 */
export type __test__CatalogAction = {
  tile: IBrainActionTileDef;
  spec: BrainActionCallSpec;
  side: RuleSide;
  alphabet: GrammarSymbol[];
};
type CatalogAction = __test__CatalogAction;

/**
 * The symbols a catalog action's sequences are drawn from: `alphabetOf`'s, a
 * value of each other type an anonymous argument of `spec` takes, and a value
 * of the first of `number`, `string` and `boolean` that none takes, each where
 * it is not there already.
 */
function catalogAlphabet(spec: BrainActionCallSpec): GrammarSymbol[] {
  const alphabet = alphabetOf(spec);
  const named = anonTypesIn(spec).types;
  for (const type of named) {
    if (!alphabet.some((symbol) => symbol.valueType === type)) alphabet.push(valueSymbol(type));
  }
  const other = ["number", "string", "boolean"].find((type) => !named.has(type));
  if (other !== undefined && !alphabet.some((symbol) => symbol.valueType === other)) alphabet.push(valueSymbol(other));
  return alphabet;
}

/**
 * Every sensor and actuator tile of `catalog`, in tile id order, with its call
 * spec, side and alphabet; no other action tile. Throws when an argument word
 * of a spec is not a tile of `catalog`.
 */
function catalogActions(catalog: ITileCatalog): CatalogAction[] {
  const tiles = catalog
    .getAll()
    .toArray()
    .filter((tile) => tile.kind === "sensor" || tile.kind === "actuator")
    .sort((a, b) => (a.tileId < b.tileId ? -1 : 1)) as IBrainActionTileDef[];
  return tiles.map((tile) => {
    const spec = tile.action.callDef.callSpec;
    const alphabet = catalogAlphabet(spec);
    for (const symbol of alphabet) {
      if (symbol.kind !== "value" && !catalog.has(symbol.tileId)) {
        throw new Error(`${tile.tileId}: the word ${symbol.tileId} is not a tile of the catalog`);
      }
    }
    return { tile, spec, side: tile.kind === "sensor" ? RuleSide.When : RuleSide.Do, alphabet };
  });
}

/**
 * TEST-ONLY. Whether the parser knows the type of every anonymous argument of
 * the action tiles of `catalogs` as type checking does: for each argument
 * (see `anonymousArgsWithin`), the type the parser resolves from its tile id
 * (`anonymousArgTypeAtParse`) against the `dataType` of its parameter tile,
 * looked up in `catalogs` in order. Returns how many arguments were checked
 * and every disagreement, written `<action tile id> <argument tile id>: <type
 * at parse> != <tile's data type>` (`none` for no type, `no tile` for a tile
 * no catalog holds or one that is not a parameter).
 */
function anonymousArgTypeDisagreements(
  catalogs: readonly ITileCatalog[],
  services: BrainServices
): { checked: number; disagreements: string[] } {
  const tileOf = (tileId: string): IBrainTileDef | undefined => {
    for (const catalog of catalogs) {
      const tile = catalog.get(tileId);
      if (tile) return tile;
    }
    return undefined;
  };
  let checked = 0;
  const disagreements: string[] = [];
  for (const catalog of catalogs) {
    for (const tile of catalog.getAll().toArray()) {
      if (tile.kind !== "sensor" && tile.kind !== "actuator") continue;
      for (const arg of anonymousArgsWithin((tile as IBrainActionTileDef).action.callDef.callSpec)) {
        checked++;
        const atParse = anonymousArgTypeAtParse(arg, services.runtime.types) ?? "none";
        const param = tileOf(arg.tileId);
        const dataType = param?.kind === "parameter" ? (param as BrainTileParameterDef).dataType : "no tile";
        if (atParse !== dataType) disagreements.push(`${tile.tileId} ${arg.tileId}: ${atParse} != ${dataType}`);
      }
    }
  }
  return { checked, disagreements };
}

/**
 * TEST-ONLY. Compare the parser with the reference on one catalog action (see
 * `compareSequences`): every sequence over its alphabet within `budget`
 * sequences and `maxLength` tiles, and `samples` seeded sequences of
 * `sampleMin` to `sampleMax` tiles from `seed`. The call stands alone on its
 * side, as its kind places it there; throws when its placement refuses that
 * side.
 */
function compareCatalogAction(
  harness: __test__GrammarHarness,
  action: CatalogAction,
  plan: { budget: number; maxLength: number; seed: number; samples: number; sampleMin: number; sampleMax: number },
  localizer: BrainServices["app"]["localizer"]
): { entries: string[]; extensions: string[]; compared: number; legal: number; exhaustiveLength: number } {
  if (validateTilePlacement(List.from<IBrainTileDef>([action.tile]), action.side, localizer).size() > 0) {
    throw new Error(`${action.tile.tileId} cannot stand on the side its kind places it on`);
  }
  const exhaustiveLength = lengthWithin(action.alphabet, plan.budget, plan.maxLength);
  const short = enumerateSequences(action.alphabet, exhaustiveLength);
  const known = new Set(short.map(show));
  const long = sampleSequences(action.spec, action.alphabet, plan.seed, plan.samples, plan.sampleMin, plan.sampleMax);
  const sequences = [...short, ...long.filter((sequence) => !known.has(show(sequence)))];
  const result = compareSequences(harness, action.tile, action.spec, sequences, action.tile.tileId);
  return { ...result, exhaustiveLength };
}

/**
 * TEST-ONLY. The comparison plan of `compareCatalogActionOverTypes`: the
 * sequences over the action's own alphabet within `budget` and `maxLength`,
 * the sequences over its words and a value of every type within `wideBudget`
 * and `maxLength`, and `samples` seeded sequences over that wide alphabet of
 * `sampleMin` to `sampleMax` tiles from `seed`.
 */
export type __test__TypedPlan = {
  budget: number;
  wideBudget: number;
  maxLength: number;
  seed: number;
  samples: number;
  sampleMin: number;
  sampleMax: number;
};

/**
 * TEST-ONLY. Compare the parser with the reference on one catalog action, as
 * `compareCatalogAction` does, over values of every type of `valueTypes` as
 * well: every sequence over the action's alphabet within `plan.budget`, every
 * sequence over its words and a value of each of `valueTypes` within
 * `plan.wideBudget`, and a seeded sample of longer sequences over that wide
 * alphabet, each sequence compared once. A value of a type no anonymous
 * argument takes, and one of a type only a later argument takes, so occur in
 * every position the lengths reach. Returns the lengths each enumeration
 * reached beside `compareSequences`'s result; throws as `compareCatalogAction`
 * does.
 */
function compareCatalogActionOverTypes(
  harness: __test__GrammarHarness,
  action: CatalogAction,
  plan: __test__TypedPlan,
  valueTypes: readonly string[],
  localizer: BrainServices["app"]["localizer"]
): {
  entries: string[];
  extensions: string[];
  compared: number;
  legal: number;
  exhaustiveLength: number;
  wideLength: number;
  wideAlphabet: GrammarSymbol[];
} {
  if (validateTilePlacement(List.from<IBrainTileDef>([action.tile]), action.side, localizer).size() > 0) {
    throw new Error(`${action.tile.tileId} cannot stand on the side its kind places it on`);
  }
  const wideAlphabet = [...action.alphabet.filter((symbol) => symbol.kind !== "value"), ...valueTypes.map(valueSymbol)];
  const exhaustiveLength = lengthWithin(action.alphabet, plan.budget, plan.maxLength);
  const wideLength = lengthWithin(wideAlphabet, plan.wideBudget, plan.maxLength);
  const seen = new Set<string>();
  const sequences: GrammarSymbol[][] = [];
  const add = (batch: readonly GrammarSymbol[][]): void => {
    for (const sequence of batch) {
      const key = show(sequence);
      if (seen.has(key)) continue;
      seen.add(key);
      sequences.push(sequence);
    }
  };
  add(enumerateSequences(action.alphabet, exhaustiveLength));
  add(enumerateSequences(wideAlphabet, wideLength));
  add(sampleSequences(action.spec, wideAlphabet, plan.seed, plan.samples, plan.sampleMin, plan.sampleMax));
  const result = compareSequences(harness, action.tile, action.spec, sequences, action.tile.tileId);
  return { ...result, exhaustiveLength, wideLength, wideAlphabet };
}

// ---- Where ordered matching stops short ----

/**
 * TEST-ONLY. A feature of a call spec that lets the parser's ordered, greedy
 * matching stop short of what the rules allow, one per rule of the section
 * "Where Ordered Matching Stops Short" of `docs/devs/call-spec-matching.md`,
 * in that section's order.
 */
export type __test__SpecFeature =
  | "repeat-in-repeat"
  | "min-over-varying-item"
  | "shared-tile"
  | "conditional-demands-after-optional"
  | "empty-choice-before-continuation"
  | "failed-unit-binds-later";
type SpecFeature = __test__SpecFeature;

/** The least and the most argument tokens one match of `spec` takes (the most may be infinite). */
function tokenSpan(spec: BrainActionCallSpec): [number, number] {
  switch (spec.type) {
    case "arg":
      return [spec.required === false ? 0 : 1, 1];
    case "seq":
    case "bag":
      return spec.items.map(tokenSpan).reduce(([lo, hi], [a, b]) => [lo + a, hi + b], [0, 0]);
    case "choice": {
      const spans = spec.options.map(tokenSpan);
      return [Math.min(...spans.map(([lo]) => lo)), Math.max(...spans.map(([, hi]) => hi))];
    }
    case "optional":
      return [0, tokenSpan(spec.item)[1]];
    case "repeat": {
      const [lo, hi] = tokenSpan(spec.item);
      const most = spec.max ?? Number.POSITIVE_INFINITY;
      return [(spec.min ?? 0) * Math.max(lo, 1), hi === 0 ? 0 : most * hi];
    }
    case "conditional": {
      const spans = [tokenSpan(spec.then), spec.else ? tokenSpan(spec.else) : ([0, 0] as [number, number])];
      return [Math.min(...spans.map(([lo]) => lo)), Math.max(...spans.map(([, hi]) => hi))];
    }
  }
}

/**
 * Whether a `conditional` of `spec` whose `then` branch needs a tile shares a
 * unit with the spec its condition names (a bag's item, an optional's item, a
 * choice's option or a repeat's item, the innermost one holding both) inside
 * which that spec may be left out: a node on the way from the unit down to it,
 * itself included, can match with no tile.
 */
function conditionalDemandsInLeavableUnit(spec: BrainActionCallSpec): boolean {
  type Step = { node: BrainActionCallSpec; parent: BrainActionCallSpec | undefined };
  const paths: Step[][] = [];
  const visit = (node: BrainActionCallSpec, path: Step[]): void => {
    const here = [...path, { node, parent: path[path.length - 1]?.node }];
    paths.push(here);
    for (const child of children(node)) visit(child, here);
  };
  visit(spec, []);
  const isUnit = (step: Step): boolean =>
    step.parent !== undefined && step.parent.type !== "seq" && step.parent.type !== "conditional";
  return paths.some((conditionalPath) => {
    const conditional = conditionalPath[conditionalPath.length - 1].node;
    if (conditional.type !== "conditional" || matchesEmpty(conditional.then, kRefStart)) return false;
    return paths.some((namedPath) => {
      if (namedPath[namedPath.length - 1].node.name !== conditional.condition) return false;
      let shared = 0;
      while (
        shared < Math.min(namedPath.length, conditionalPath.length) &&
        namedPath[shared] === conditionalPath[shared]
      ) {
        shared++;
      }
      let unit = shared - 1;
      while (unit >= 0 && !isUnit(conditionalPath[unit])) unit--;
      return unit >= 0 && namedPath.slice(unit + 1).some((step) => matchesEmpty(step.node, kRefStart));
    });
  });
}

/**
 * Whether `spec` has a unit the parser tries whole -- an option of a choice,
 * the item of an optional or of a repeat -- holding a leaf `a` the unit may
 * leave out before a leaf `b` that can take the same tile, while a leaf
 * outside the unit can take that tile too. `a` comes before `b` when the
 * innermost node holding both is a `seq` with `a` in an earlier item, or a bag;
 * the unit may leave `a` out when a node on the way from that node down to
 * `a`, `a` included, can match with no tile or is a repeat. Two leaves can take
 * the same tile when they are words of one tile id, or both anonymous.
 */
function failedUnitBindsLater(spec: BrainActionCallSpec): boolean {
  type Leaf = { arg: BrainActionCallArgSpec; path: BrainActionCallSpec[] };
  const leaves: Leaf[] = [];
  const units: BrainActionCallSpec[] = [];
  const visit = (node: BrainActionCallSpec, path: BrainActionCallSpec[]): void => {
    const here = [...path, node];
    if (node.type === "arg") leaves.push({ arg: node, path: here });
    if (node.type === "choice" || node.type === "optional" || node.type === "repeat") units.push(...children(node));
    for (const child of children(node)) visit(child, here);
  };
  visit(spec, []);
  const share = (a: BrainActionCallArgSpec, b: BrainActionCallArgSpec): boolean =>
    a.anonymous === true ? b.anonymous === true : b.anonymous !== true && a.tileId === b.tileId;
  return units.some((unit) => {
    const inside = leaves.filter((leaf) => leaf.path.includes(unit));
    const outside = leaves.filter((leaf) => !leaf.path.includes(unit));
    return inside.some((a) =>
      inside.some((b) => {
        if (a === b || !share(a.arg, b.arg) || !outside.some((c) => share(a.arg, c.arg))) return false;
        let lca = 0;
        while (a.path[lca + 1] === b.path[lca + 1]) lca++;
        const holder = a.path[lca];
        const before =
          holder.type === "bag" ||
          (holder.type === "seq" && holder.items.indexOf(a.path[lca + 1]) < holder.items.indexOf(b.path[lca + 1]));
        return before && a.path.slice(lca + 1).some((node) => node.type === "repeat" || matchesEmpty(node, kRefStart));
      })
    );
  });
}

/** The features of `spec` that let ordered matching stop short, in the order `__test__SpecFeature` lists them. */
function specFeatures(spec: BrainActionCallSpec): SpecFeature[] {
  const found = new Set<SpecFeature>();
  const words = new Set<string>();
  /** Per anonymous leaf, the choices it lies in through an option that takes exactly one token, by option. */
  const anonymous: Map<number, number>[] = [];
  let choices = 0;
  type At = {
    inRepeat: boolean;
    inBag: boolean;
    /** Whether a `seq` of two or more items lies between the node and the bag item that holds it. */
    besideInItem: boolean;
    singleOptions: Map<number, number>;
  };
  const visit = (node: BrainActionCallSpec, at: At): void => {
    if (node.type === "arg") {
      if (!node.anonymous) {
        if (words.has(node.tileId)) found.add("shared-tile");
        words.add(node.tileId);
        return;
      }
      anonymous.push(at.singleOptions);
      return;
    }
    if (node.type === "repeat") {
      if (at.inRepeat) found.add("repeat-in-repeat");
      const [lo, hi] = tokenSpan(node.item);
      if ((node.min ?? 0) >= 2 && hi > Math.max(lo, 1)) found.add("min-over-varying-item");
    }
    if (node.type === "choice" && at.inBag && at.besideInItem) {
      const empty = node.options.map((option) => matchesEmpty(option, kRefStart));
      const first = empty.indexOf(true);
      const holdsRepeat = (n: BrainActionCallSpec): boolean => n.type === "repeat" || children(n).some(holdsRepeat);
      const later = node.options.some((option, k) => k > first && empty[k] && holdsRepeat(option));
      if (first >= 0 && later) found.add("empty-choice-before-continuation");
    }
    const inner: At = {
      inRepeat: at.inRepeat || node.type === "repeat",
      inBag: (at.inBag || node.type === "bag") && node.type !== "repeat",
      besideInItem: node.type === "bag" ? false : at.besideInItem || (node.type === "seq" && node.items.length > 1),
      singleOptions: at.singleOptions,
    };
    if (node.type !== "choice") {
      for (const child of children(node)) visit(child, inner);
      return;
    }
    const choice = choices++;
    for (const [k, option] of node.options.entries()) {
      const [lo, hi] = tokenSpan(option);
      const singleOptions = lo === 1 && hi === 1 ? new Map([...at.singleOptions, [choice, k]]) : at.singleOptions;
      visit(option, { ...inner, singleOptions });
    }
  };
  visit(spec, {
    inRepeat: false,
    inBag: false,
    besideInItem: false,
    singleOptions: new Map(),
  });
  // Two anonymous leaves share a value unless they lie in different options,
  // each taking exactly one token, of one choice: one match fills only one.
  const apart = (a: Map<number, number>, b: Map<number, number>): boolean =>
    [...a].some(([choice, option]) => b.has(choice) && b.get(choice) !== option);
  if (anonymous.some((a, i) => anonymous.some((b, j) => j > i && !apart(a, b)))) found.add("shared-tile");
  if (conditionalDemandsInLeavableUnit(spec)) found.add("conditional-demands-after-optional");
  if (failedUnitBindsLater(spec)) found.add("failed-unit-binds-later");
  const order: readonly SpecFeature[] = [
    "repeat-in-repeat",
    "min-over-varying-item",
    "shared-tile",
    "conditional-demands-after-optional",
    "empty-choice-before-continuation",
    "failed-unit-binds-later",
  ];
  return order.filter((feature) => found.has(feature));
}

// ---- The generated trees ----

/**
 * TEST-ONLY. The argument leaves of generated trees: a modifier, a parameter
 * (with `required: true` declared, or `optionalValue`), each declared
 * `required: false` too, a bare number, declared `required: false` too, a
 * bare string, a bare value whose tile id names no type (`aany`), and the
 * wider leaves a bare boolean and a bare value of the struct type `Spot`,
 * which an environment with the usage corpus registers.
 */
export type __test__LeafKind =
  | "mod"
  | "modF"
  | "param"
  | "paramReq"
  | "paramOV"
  | "paramF"
  | "anon"
  | "anonF"
  | "anonStr"
  | "anonAny"
  | "anonBool"
  | "anonSpot";
type LeafKind = __test__LeafKind;

const kAllLeafKinds: readonly LeafKind[] = [
  "mod",
  "modF",
  "param",
  "paramReq",
  "paramOV",
  "paramF",
  "anon",
  "anonF",
  "anonStr",
  "anonAny",
];

/** Every leaf kind but `anonAny`: the leaves of the suites whose anonymous arguments all name a type. */
const kTypedLeafKinds: readonly LeafKind[] = kAllLeafKinds.filter((kind) => kind !== "anonAny");

/** Every leaf kind with the wider value types: for trees compared in an environment that registers `Spot`. */
const kWideLeafKinds: readonly LeafKind[] = [...kAllLeafKinds, "anonBool", "anonSpot"];

/** The bounds a generated repeat takes: none, a `max`, a `min`, both. */
const kRepeatBounds: readonly { min?: number; max?: number }[] = [{}, { max: 2 }, { min: 2 }, { min: 1, max: 2 }];

/**
 * A tree shape: leaves to be filled with arguments, and combinators. A
 * `conditional` holds its `then` and, when it has two children, its `else`.
 */
type Shape =
  | { op: "leaf" }
  | { op: "optional"; children: [Shape] }
  | { op: "repeat"; bounds: { min?: number; max?: number }; children: [Shape] }
  | { op: "seq" | "choice" | "bag" | "conditional"; children: Shape[] };

const shapeCache = new Map<number, Shape[]>();
/** Every shape of exactly `n` nodes: unary nodes over shapes of `n - 1`, binary ones over two that sum to `n - 1`. */
function shapesOfSize(n: number): Shape[] {
  const known = shapeCache.get(n);
  if (known) return known;
  const out: Shape[] = [];
  if (n === 1) out.push({ op: "leaf" });
  if (n >= 2) {
    for (const child of shapesOfSize(n - 1)) {
      out.push({ op: "optional", children: [child] });
      for (const bounds of kRepeatBounds) out.push({ op: "repeat", bounds, children: [child] });
      out.push({ op: "bag", children: [child] });
      out.push({ op: "conditional", children: [child] });
    }
  }
  for (let a = 1; a <= n - 2; a++) {
    for (const left of shapesOfSize(a)) {
      for (const right of shapesOfSize(n - 1 - a)) {
        for (const op of ["seq", "choice", "bag", "conditional"] as const) out.push({ op, children: [left, right] });
      }
    }
  }
  shapeCache.set(n, out);
  return out;
}

/** The nodes of `shape` in preorder, each with its parent's preorder index. */
function shapeNodes(shape: Shape): { shape: Shape; parent: number }[] {
  const out: { shape: Shape; parent: number }[] = [];
  const visit = (node: Shape, parent: number): void => {
    const index = out.length;
    out.push({ shape: node, parent });
    for (const child of node.op === "leaf" ? [] : node.children) visit(child, index);
  };
  visit(shape, -1);
  return out;
}

/** Every restricted growth string of length `n`: the ways to share `n` items among words, up to renaming. */
function restrictedGrowth(n: number): number[][] {
  const out: number[][] = [];
  const grow = (prefix: number[], top: number): void => {
    if (prefix.length === n) {
      out.push(prefix);
      return;
    }
    for (let v = 0; v <= top + 1; v++) grow([...prefix, v], Math.max(top, v));
  };
  grow([], -1);
  return out;
}

/** The names of the modifier and parameter words of generated trees, in order of first use. */
const kModNames = ["A", "B", "C", "D", "E", "F", "G", "H"];
const kParamNames = ["P", "Q", "R", "S", "T", "U", "V", "W"];

/** The argument a leaf of `kind` holds, with word `name` where it takes one. */
function leafSpec(kind: LeafKind, name: string): BrainActionCallArgSpec {
  switch (kind) {
    case "mod":
      return m(name);
    case "modF":
      return mf(name);
    case "param":
      return p(name);
    case "paramReq":
      return pr(name);
    case "paramOV":
      return pv(name);
    case "paramF":
      return pf(name);
    case "anon":
      return anon();
    case "anonF":
      return af();
    case "anonStr":
      return astr();
    case "anonAny":
      return aany();
    case "anonBool":
      return param("anon.boolean", { anonymous: true });
    case "anonSpot":
      return param("anon.Spot", { anonymous: true });
  }
}

/** Which symbol a leaf of `kind` takes: a modifier word, a parameter word, or a value of a type or of any. */
function leafClass(kind: LeafKind): "mod" | "param" | "number" | "string" | "boolean" | "Spot" | "any" {
  if (kind === "mod" || kind === "modF") return "mod";
  if (kind === "anon" || kind === "anonF") return "number";
  if (kind === "anonStr") return "string";
  if (kind === "anonBool") return "boolean";
  if (kind === "anonSpot") return "Spot";
  if (kind === "anonAny") return "any";
  return "param";
}

/** Whether a leaf of class `cls` is anonymous. */
const isValueClass = (cls: ReturnType<typeof leafClass>): boolean => cls !== "mod" && cls !== "param";

/**
 * TEST-ONLY. A generated tree: its spec, its size in nodes, and its kind:
 * `distinct` when every word fills one leaf and at most one leaf is
 * anonymous, `shared` when a word or a bare value can fill more than one leaf
 * (a bare value fills an anonymous leaf of any type outside a choice).
 */
export type __test__GeneratedTree = { spec: BrainActionCallSpec; size: number; kind: "distinct" | "shared" };
type GeneratedTree = __test__GeneratedTree;

/**
 * The spec of `shape` with leaves of `kinds` and words `words` (a word index
 * per leaf, per class), and `conditions[k]` the preorder index the k-th
 * conditional names (-1 for a name no spec carries).
 */
function buildTree(
  shape: Shape,
  kinds: readonly LeafKind[],
  words: readonly number[],
  conditions: readonly number[]
): BrainActionCallSpec {
  const nameOf = new Map<number, string>();
  for (const target of conditions) {
    if (target >= 0 && !nameOf.has(target)) nameOf.set(target, `n${nameOf.size + 1}`);
  }
  let leaf = 0;
  let conditional = 0;
  let index = 0;
  const build = (node: Shape): BrainActionCallSpec => {
    const at = index++;
    let spec: BrainActionCallSpec;
    if (node.op === "leaf") {
      const kind = kinds[leaf];
      const names = leafClass(kind) === "mod" ? kModNames : kParamNames;
      spec = leafSpec(kind, names[words[leaf]]);
      leaf++;
    } else {
      const condition = node.op === "conditional" ? conditions[conditional++] : -1;
      const parts = node.children.map(build);
      switch (node.op) {
        case "optional":
          spec = { type: "optional", item: parts[0] };
          break;
        case "repeat":
          spec = { type: "repeat", item: parts[0], ...node.bounds };
          break;
        case "seq":
          spec = { type: "seq", items: parts };
          break;
        case "bag":
          spec = { type: "bag", items: parts };
          break;
        case "choice":
          spec = { type: "choice", options: parts };
          break;
        case "conditional": {
          const name = condition >= 0 ? (nameOf.get(condition) ?? "none") : "none";
          spec =
            parts.length === 1
              ? { type: "conditional", condition: name, then: parts[0] }
              : { type: "conditional", condition: name, then: parts[0], else: parts[1] };
          break;
        }
      }
    }
    const name = nameOf.get(at);
    return name === undefined ? spec : { ...spec, name };
  };
  return build(shape);
}

/** Whether the node at preorder index `index` of `nodes` lies inside a repeat's item. */
function insideRepeat(nodes: readonly { shape: Shape; parent: number }[], index: number): boolean {
  for (let at = nodes[index].parent; at >= 0; at = nodes[at].parent) {
    if (nodes[at].shape.op === "repeat") return true;
  }
  return false;
}

/** The preorder indexes a conditional at `index` may name: every node neither its ancestor, itself, nor inside it. */
function conditionTargets(nodes: readonly { shape: Shape; parent: number }[], index: number): number[] {
  const related = (a: number, b: number): boolean => {
    for (let at = a; at >= 0; at = nodes[at].parent) if (at === b) return true;
    return false;
  };
  return nodes.map((_, k) => k).filter((k) => !related(k, index) && !related(index, k));
}

/** Every combination of one item from each list. */
function product<T>(lists: readonly (readonly T[])[]): T[][] {
  let out: T[][] = [[]];
  for (const list of lists) out = out.flatMap((prefix) => list.map((item) => [...prefix, item]));
  return out;
}

/**
 * The trees of `shape` with leaves drawn from `leafKinds`: every assignment of
 * leaf kinds (no `optionalValue` inside a repeat, which registration refuses),
 * every way of sharing words among the leaves of a class up to renaming, and
 * every name each conditional may give its condition.
 */
function treesOfShape(shape: Shape, leafKinds: readonly LeafKind[]): GeneratedTree[] {
  const nodes = shapeNodes(shape);
  const leaves = nodes.map((node, k) => (node.shape.op === "leaf" ? k : -1)).filter((k) => k >= 0);
  const conditionals = nodes.map((node, k) => (node.shape.op === "conditional" ? k : -1)).filter((k) => k >= 0);
  const conditionChoices = product(conditionals.map((k) => [-1, ...conditionTargets(nodes, k)]));
  const out: GeneratedTree[] = [];
  const shapeSize = nodes.length;
  for (const kinds of product(leaves.map(() => leafKinds))) {
    if (kinds.some((kind, k) => kind === "paramOV" && insideRepeat(nodes, leaves[k]))) continue;
    const classes = kinds.map(leafClass);
    const wordLeaves = (cls: "mod" | "param"): number[] =>
      classes.map((c, k) => (c === cls ? k : -1)).filter((k) => k >= 0);
    const modLeaves = wordLeaves("mod");
    const paramLeaves = wordLeaves("param");
    const valueShared = classes.filter(isValueClass).length > 1;
    for (const modWords of restrictedGrowth(modLeaves.length)) {
      for (const paramWords of restrictedGrowth(paramLeaves.length)) {
        const words = kinds.map(() => 0);
        for (const [k, leaf] of modLeaves.entries()) words[leaf] = modWords[k];
        for (const [k, leaf] of paramLeaves.entries()) words[leaf] = paramWords[k];
        const wordShared = new Set(modWords).size < modWords.length || new Set(paramWords).size < paramWords.length;
        const kind = wordShared || valueShared ? "shared" : "distinct";
        for (const conditions of conditionChoices) {
          out.push({ spec: buildTree(shape, kinds, words, conditions), size: shapeSize, kind });
        }
      }
    }
  }
  return out;
}

/**
 * TEST-ONLY. Every tree of `minSize` to `maxSize` nodes with leaves drawn from
 * `leafKinds`, one per class of trees equal up to renaming of words and names.
 */
function enumerateTrees(minSize: number, maxSize: number, leafKinds: readonly LeafKind[]): GeneratedTree[] {
  const out: GeneratedTree[] = [];
  const seen = new Set<string>();
  for (let n = minSize; n <= maxSize; n++) {
    for (const shape of shapesOfSize(n)) {
      for (const tree of treesOfShape(shape, leafKinds)) {
        const key = canonicalKey(tree.spec);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(tree);
      }
    }
  }
  return out;
}

/**
 * A random shape of exactly `n` nodes, with seqs, choices and bags of up to
 * three children; with `oneChildChoice`, a choice of one option among the
 * unary nodes too.
 */
function randomShape(n: number, rnd: () => number, oneChildChoice = false): Shape {
  if (n === 1) return { op: "leaf" };
  const ops: string[] = ["optional", "repeat", "bag", "conditional"];
  if (oneChildChoice) ops.push("choice1");
  if (n >= 3) ops.push("seq", "choice", "bag", "conditional", "seq", "choice", "bag");
  if (n >= 4) ops.push("seq3", "choice3", "bag3");
  const op = pick(ops, rnd);
  const split = (parts: number): Shape[] => {
    const cuts: number[] = [];
    let rest = n - 1 - parts;
    for (let k = 0; k < parts - 1; k++) {
      const extra = Math.floor(rnd() * (rest + 1));
      cuts.push(1 + extra);
      rest -= extra;
    }
    cuts.push(1 + rest);
    return cuts.map((part) => randomShape(part, rnd, oneChildChoice));
  };
  switch (op) {
    case "choice1":
      return { op: "choice", children: [randomShape(n - 1, rnd, oneChildChoice)] };
    case "optional":
      return { op: "optional", children: [randomShape(n - 1, rnd, oneChildChoice)] };
    case "repeat":
      return { op: "repeat", bounds: pick(kRepeatBounds, rnd), children: [randomShape(n - 1, rnd, oneChildChoice)] };
    case "seq3":
    case "choice3":
    case "bag3":
      return { op: op.slice(0, -1) as "seq" | "choice" | "bag", children: split(3) };
    default:
      if (n === 2 || (op !== "seq" && op !== "choice" && rnd() < 0.3)) {
        return { op: op as "bag" | "conditional", children: [randomShape(n - 1, rnd, oneChildChoice)] };
      }
      return { op: op as "seq" | "choice" | "bag" | "conditional", children: split(2) };
  }
}

/**
 * TEST-ONLY. `count` distinct trees of `minSize` to `maxSize` nodes from
 * `seed`: a random shape, leaf kinds drawn from `leafKinds`, words shared
 * within a class with probability `share`, and each conditional naming a
 * random node it may name or none; with `oneChildChoice`, shapes hold a
 * choice of one option too (see `randomShape`).
 */
function sampleTrees(
  seed: number,
  count: number,
  minSize: number,
  maxSize: number,
  share: number,
  leafKinds: readonly LeafKind[] = kTypedLeafKinds,
  oneChildChoice = false
): GeneratedTree[] {
  const rnd = seededRandom(seed);
  const out: GeneratedTree[] = [];
  const seen = new Set<string>();
  for (let attempt = 0; out.length < count && attempt < count * 20; attempt++) {
    const shape = randomShape(minSize + Math.floor(rnd() * (maxSize - minSize + 1)), rnd, oneChildChoice);
    const nodes = shapeNodes(shape);
    const leaves = nodes.map((node, k) => (node.shape.op === "leaf" ? k : -1)).filter((k) => k >= 0);
    const kinds = leaves.map((leaf) => {
      const kind = pick(leafKinds, rnd);
      return kind === "paramOV" && insideRepeat(nodes, leaf) ? "param" : kind;
    });
    const used = { mod: 0, param: 0 };
    const words = kinds.map((kind) => {
      const cls = leafClass(kind);
      if (cls !== "mod" && cls !== "param") return 0;
      if (used[cls] > 0 && rnd() < share) return Math.floor(rnd() * used[cls]);
      return used[cls]++;
    });
    const conditions = nodes
      .map((node, k) => (node.shape.op === "conditional" ? k : -1))
      .filter((k) => k >= 0)
      .map((k) => (rnd() < 0.2 ? -1 : pick([-1, ...conditionTargets(nodes, k)], rnd)));
    const spec = buildTree(shape, kinds, words, conditions);
    const key = canonicalKey(spec);
    if (seen.has(key)) continue;
    seen.add(key);
    const classes = kinds.map(leafClass);
    const shared =
      new Set(words.filter((_, k) => classes[k] === "mod")).size < classes.filter((c) => c === "mod").length ||
      new Set(words.filter((_, k) => classes[k] === "param")).size < classes.filter((c) => c === "param").length ||
      classes.filter(isValueClass).length > 1;
    out.push({ spec, size: nodes.length, kind: shared ? "shared" : "distinct" });
  }
  return out;
}

/**
 * `spec` with its words renamed in order of first use in preorder (modifiers
 * to A, B, ..., parameters to P, Q, ...) and its names to n1, n2, ... in the
 * order conditionals name them, so trees equal up to renaming print alike.
 */
function canonicalize(spec: BrainActionCallSpec): BrainActionCallSpec {
  const words = new Map<string, string>();
  const names = new Map<string, string>();
  const collect = (node: BrainActionCallSpec): void => {
    if (node.type === "arg" && !node.anonymous && node.tileId.includes(kWordPrefix) && !words.has(node.tileId)) {
      const isParam = parseTileId(node.tileId)?.area === "parameter";
      const pool = isParam ? kParamNames : kModNames;
      const taken = [...words.values()].filter((n) => pool.includes(n)).length;
      words.set(node.tileId, pool[taken] ?? `${isParam ? "P" : "A"}${taken}`);
    }
    if (node.type === "conditional" && !names.has(node.condition)) names.set(node.condition, `n${names.size + 1}`);
    for (const child of children(node)) collect(child);
  };
  collect(spec);
  const rename = (node: BrainActionCallSpec): BrainActionCallSpec => {
    const name = node.name === undefined ? undefined : (names.get(node.name) ?? node.name);
    const withName = <T extends BrainActionCallSpec>(n: T): T => (name === undefined ? n : { ...n, name });
    switch (node.type) {
      case "arg": {
        const word = words.get(node.tileId);
        if (word === undefined) return withName(node);
        const tileId =
          parseTileId(node.tileId)?.area === "parameter"
            ? mkParameterTileId(`${kWordPrefix}${word}`)
            : mkModifierTileId(`${kWordPrefix}${word}`);
        return withName({ ...node, tileId });
      }
      case "seq":
      case "bag":
        return withName({ ...node, items: node.items.map(rename) });
      case "choice":
        return withName({ ...node, options: node.options.map(rename) });
      case "optional":
      case "repeat":
        return withName({ ...node, item: rename(node.item) });
      case "conditional": {
        const out = { ...node, condition: names.get(node.condition) ?? node.condition, then: rename(node.then) };
        return withName(node.else ? { ...out, else: rename(node.else) } : out);
      }
    }
  };
  return rename(spec);
}

/** The key two trees equal up to renaming share: the canonical tree printed. */
const canonicalKey = (spec: BrainActionCallSpec): string => printSpec(canonicalize(spec));

/** `spec` with each of this kit's words renamed to `prefix` before its name, so that it shares no word with a spec of plain names. */
function withWordPrefix(spec: BrainActionCallSpec, prefix: string): BrainActionCallSpec {
  const rename = (node: BrainActionCallSpec): BrainActionCallSpec => {
    switch (node.type) {
      case "arg": {
        if (node.anonymous || !node.tileId.includes(kWordPrefix)) return node;
        const name = `${kWordPrefix}${prefix}${wordName(node.tileId)}`;
        const isParam = parseTileId(node.tileId)?.area === "parameter";
        return { ...node, tileId: isParam ? mkParameterTileId(name) : mkModifierTileId(name) };
      }
      case "seq":
      case "bag":
        return { ...node, items: node.items.map(rename) };
      case "choice":
        return { ...node, options: node.options.map(rename) };
      case "optional":
      case "repeat":
        return { ...node, item: rename(node.item) };
      case "conditional":
        return node.else
          ? { ...node, then: rename(node.then), else: rename(node.else) }
          : { ...node, then: rename(node.then) };
    }
  };
  return rename(spec);
}

// ---- The tile picker ----

/**
 * The most tiles that finishing a match of `spec` can take: every argument's
 * tiles once (a parameter without `optionalValue` two, with its value), a
 * choice or a conditional as its largest option or branch, a repeat as
 * `max(min, 1)` repetitions of its item. A prefix some legal sequence extends
 * is extended by one at most this many tiles longer.
 */
function completionBound(spec: BrainActionCallSpec): number {
  switch (spec.type) {
    case "arg":
      return !spec.anonymous && parseTileId(spec.tileId)?.area === "parameter" && !spec.optionalValue ? 2 : 1;
    case "seq":
    case "bag":
      return spec.items.reduce((total, item) => total + completionBound(item), 0);
    case "choice":
      return Math.max(...spec.options.map(completionBound));
    case "optional":
      return completionBound(spec.item);
    case "repeat":
      return Math.max(spec.min ?? 0, 1) * completionBound(spec.item);
    case "conditional":
      return Math.max(completionBound(spec.then), spec.else ? completionBound(spec.else) : 0);
  }
}

/**
 * The fewest tiles a match of `spec` takes, a conditional counted as its
 * longer branch: a required argument's tiles (two for a parameter without
 * `optionalValue`), a `seq` or bag the sum of its items, a choice its shortest
 * option, a repeat `min` repetitions of at least one tile each.
 */
function shortestMatch(spec: BrainActionCallSpec): number {
  switch (spec.type) {
    case "arg":
      return spec.required === false ? 0 : completionBound(spec);
    case "seq":
    case "bag":
      return spec.items.reduce((total, item) => total + shortestMatch(item), 0);
    case "choice":
      return Math.min(...spec.options.map(shortestMatch));
    case "optional":
      return 0;
    case "repeat":
      return (spec.min ?? 0) * Math.max(shortestMatch(spec.item), 1);
    case "conditional":
      return Math.max(shortestMatch(spec.then), spec.else ? shortestMatch(spec.else) : 0);
  }
}

/**
 * The most tiles the shortest completion of a started match of `spec` takes:
 * a lone parameter word its value; a `seq` the rest of a started item and the
 * shortest matches of the items after it; a bag the rest of one started item
 * and the shortest matches of all its items; a choice or a conditional its
 * worst option or branch; a repeat the rest of one repetition and `min - 1`
 * more. Every viable prefix of a call is completed by a legal sequence at most
 * `finishBound(spec) + shortestMatch(spec)` tiles longer, a tighter horizon
 * than `completionBound` where a spec has many optional items.
 */
function finishBound(spec: BrainActionCallSpec): number {
  switch (spec.type) {
    case "arg":
      return !spec.anonymous && parseTileId(spec.tileId)?.area === "parameter" && !spec.optionalValue ? 1 : 0;
    case "seq":
      return Math.max(
        0,
        ...spec.items.map(
          (item, k) =>
            finishBound(item) + spec.items.slice(k + 1).reduce((total, next) => total + shortestMatch(next), 0)
        )
      );
    case "bag":
      return Math.max(0, ...spec.items.map(finishBound)) + shortestMatch(spec);
    case "choice":
      return Math.max(...spec.options.map(finishBound));
    case "optional":
      return finishBound(spec.item);
    case "repeat":
      return finishBound(spec.item) + Math.max((spec.min ?? 0) - 1, 0) * Math.max(shortestMatch(spec.item), 1);
    case "conditional":
      return Math.max(finishBound(spec.then), spec.else ? finishBound(spec.else) : 0);
  }
}

/**
 * TEST-ONLY. The tight horizon of `spec`: the lesser of `finishBound(spec) +
 * shortestMatch(spec)` and `completionBound(spec)`. Every viable prefix of a
 * call is completed by a legal sequence at most this many tiles longer.
 */
const tightHorizon = (spec: BrainActionCallSpec): number =>
  Math.min(finishBound(spec) + shortestMatch(spec), completionBound(spec));

/** The horizon a picker comparison decides viability over (see `__test__PickerPlan`). */
const pickerHorizon = (spec: BrainActionCallSpec, plan: __test__PickerPlan): number =>
  plan.tightHorizon ? tightHorizon(spec) : completionBound(spec);

/**
 * The most times each word of `spec` occurs in a legal sequence, by word
 * name, and the most values (bare values and parameter values together);
 * infinite under a repeat with no `max`.
 */
function occurrenceBounds(spec: BrainActionCallSpec): { words: Map<string, number>; values: number } {
  const words = new Map<string, number>();
  let values = 0;
  const visit = (node: BrainActionCallSpec, times: number): void => {
    if (node.type === "arg") {
      const isParam = !node.anonymous && parseTileId(node.tileId)?.area === "parameter";
      if (node.anonymous || isParam) values += times;
      if (!node.anonymous) {
        const name = wordName(node.tileId);
        words.set(name, (words.get(name) ?? 0) + times);
      }
      return;
    }
    const inner = node.type === "repeat" ? times * (node.max ?? Number.POSITIVE_INFINITY) : times;
    for (const child of children(node)) visit(child, inner);
  };
  visit(spec, 1);
  return { words, values };
}

/**
 * TEST-ONLY. Whether a sequence is a viable prefix of `spec`: some legal
 * sequence (see `referenceVerdict`) extends it by at most `depth` tiles.
 * Answers are memoized per sequence. A sequence that holds a word, or values,
 * more often than any legal sequence does is dead without a verdict.
 */
export type __test__Viability = {
  viable(sequence: readonly GrammarSymbol[], depth: number): boolean;
  /** Every legal sequence that extends `sequence` by at most `depth` tiles, shortest extensions first. */
  extensions(sequence: readonly GrammarSymbol[], depth: number): Generator<GrammarSymbol[]>;
  /** The reference verdicts asked so far. */
  verdicts(): number;
};

/** The viability of prefixes of `spec` over `alphabet` (see `__test__Viability`). */
function createViability(
  spec: BrainActionCallSpec,
  alphabet: readonly GrammarSymbol[],
  types: GrammarTypes
): __test__Viability {
  const bounds = occurrenceBounds(spec);
  const legal = new Map<string, boolean>();
  /** Per sequence: the length of the shortest completion found, and the largest depth with none. */
  const shortest = new Map<string, number>();
  const noneWithin = new Map<string, number>();
  let verdicts = 0;
  const overflows = (sequence: readonly GrammarSymbol[]): boolean => {
    const counts = new Map<string, number>();
    let values = 0;
    for (const symbol of sequence) {
      if (symbol.kind === "value") values++;
      else counts.set(symbol.name, (counts.get(symbol.name) ?? 0) + 1);
    }
    if (values > bounds.values) return true;
    return [...counts].some(([name, count]) => count > (bounds.words.get(name) ?? 0));
  };
  const isLegal = (sequence: readonly GrammarSymbol[], key: string): boolean => {
    let known = legal.get(key);
    if (known === undefined) {
      verdicts++;
      known = referenceVerdict(spec, sequence, types).legal;
      legal.set(key, known);
    }
    return known;
  };
  const viable = (sequence: readonly GrammarSymbol[], depth: number): boolean => {
    const key = show(sequence);
    const found = shortest.get(key);
    if (found !== undefined && found <= depth) return true;
    if ((noneWithin.get(key) ?? -1) >= depth) return false;
    if (overflows(sequence)) {
      noneWithin.set(key, Number.POSITIVE_INFINITY);
      return false;
    }
    if (isLegal(sequence, key)) {
      shortest.set(key, 0);
      return true;
    }
    if (depth > 0) {
      for (const symbol of alphabet) {
        const next = [...sequence, symbol];
        if (viable(next, depth - 1)) {
          const length = (shortest.get(show(next)) ?? 0) + 1;
          shortest.set(key, Math.min(shortest.get(key) ?? length, length));
          return true;
        }
      }
    }
    noneWithin.set(key, depth);
    return false;
  };
  function* extensions(sequence: readonly GrammarSymbol[], depth: number): Generator<GrammarSymbol[]> {
    for (let length = 0; length <= depth; length++) yield* extensionsOf(sequence, length);
  }
  function* extensionsOf(sequence: readonly GrammarSymbol[], length: number): Generator<GrammarSymbol[]> {
    if (!viable(sequence, length)) return;
    if (length === 0) {
      yield [...sequence];
      return;
    }
    for (const symbol of alphabet) yield* extensionsOf([...sequence, symbol], length - 1);
  }
  return { viable, extensions, verdicts: () => verdicts };
}

/**
 * TEST-ONLY. What the rules allow after one viable prefix of a call: the
 * prefix, the symbols each of which leaves a viable prefix after it, and
 * whether the prefix is itself legal (the call complete).
 */
export type __test__AllowedNext = { prefix: GrammarSymbol[]; allowed: Set<string>; legal: boolean };

/**
 * TEST-ONLY. The viable prefixes of `spec` the comparison asks about, each
 * with what the rules allow next (see `__test__AllowedNext`): every viable
 * prefix up to `prefixLength` tiles, then the prefixes past that length of
 * `samples` seeded legal sequences of `sampleMin` to `sampleMax` tiles, where
 * the sequences one tile longer than the horizon number at most `budget`. The
 * horizon (`completionBound(spec)`, or the tight bound the plan may ask, see
 * `__test__PickerPlan`) is sound: `prefixLength` is the longest length within
 * `maxPrefix` whose sequences, the horizon and one tile longer, number at most
 * `budget`, and every "not allowed" is decided over every completion of up to
 * the horizon. `prefixLength` is below 0 when the budget does not reach the
 * empty prefix.
 */
function allowedNext(
  spec: BrainActionCallSpec,
  alphabet: readonly GrammarSymbol[],
  plan: __test__PickerPlan,
  types: GrammarTypes
): { prefixLength: number; horizon: number; questions: __test__AllowedNext[]; viability: __test__Viability } {
  const horizon = pickerHorizon(spec, plan);
  const reach = lengthWithin(alphabet, plan.budget, plan.maxPrefix + 1 + horizon);
  const prefixLength = Math.min(plan.maxPrefix, reach - 1 - horizon);
  const viability = createViability(spec, alphabet, types);
  const questions: __test__AllowedNext[] = [];
  const asked = new Set<string>();
  const ask = (prefix: GrammarSymbol[]): void => {
    const key = show(prefix);
    if (asked.has(key)) return;
    asked.add(key);
    const allowed = new Set<string>();
    for (const symbol of alphabet) {
      if (viability.viable([...prefix, symbol], horizon)) allowed.add(symbol.name);
    }
    questions.push({ prefix, allowed, legal: referenceVerdict(spec, prefix, types).legal });
  };
  const walk = (prefix: GrammarSymbol[]): void => {
    if (!viability.viable(prefix, horizon)) return;
    ask(prefix);
    if (prefix.length < prefixLength) for (const symbol of alphabet) walk([...prefix, symbol]);
  };
  if (prefixLength >= 0) walk([]);
  // A sampled prefix is asked only where the completions of one prefix fit the budget.
  if (plan.samples > 0 && lengthWithin(alphabet, plan.budget, horizon + 1) === horizon + 1) {
    const sampled = sampleSequences(spec, alphabet, plan.seed, plan.samples, plan.sampleMin, plan.sampleMax);
    for (const sequence of sampled.filter((s) => referenceVerdict(spec, s, types).legal)) {
      for (let end = Math.max(prefixLength + 1, 0); end <= sequence.length; end++) ask(sequence.slice(0, end));
    }
  }
  return { prefixLength, horizon, questions, viability };
}

/**
 * TEST-ONLY. One call under the picker comparison: its label, spec and
 * alphabet; `call`, the tile it is placed and parsed as on `side`; `grouped`,
 * an inline sensor of the same spec, placed inside an unclosed group on a
 * WHEN side to read the picker's completeness; and the catalogs the picker
 * offers from, which hold every word of the alphabet, the value tile the
 * harness places for each value of it, and the close paren.
 */
export type __test__PickerSubject = {
  label: string;
  spec: BrainActionCallSpec;
  alphabet: readonly GrammarSymbol[];
  call: IBrainActionTileDef;
  side: RuleSide;
  grouped: IBrainActionTileDef;
  catalogs: List<ITileCatalog>;
};

const kOpenParen = new BrainTileControlFlowDef(CoreControlFlowId.OpenParen);
const kCloseParen = new BrainTileControlFlowDef(CoreControlFlowId.CloseParen);

/**
 * A catalog of the harness's tile for each symbol of `alphabet`, the
 * parameter tile of each anonymous argument of `spec` (from the services'
 * catalog, else one made of the type its id names), and the close paren.
 */
function alphabetCatalog(
  harness: __test__GrammarHarness,
  services: BrainServices,
  spec: BrainActionCallSpec,
  alphabet: readonly GrammarSymbol[]
): TileCatalog {
  const catalog = new TileCatalog();
  const add = (tile: IBrainTileDef): void => {
    if (!catalog.has(tile.tileId)) catalog.add(tile);
  };
  for (const symbol of alphabet) add(harness.tileOf(symbol));
  const visit = (node: BrainActionCallSpec): void => {
    if (node.type === "arg" && node.anonymous && !catalog.has(node.tileId)) {
      const type = services.runtime.types.resolveByName(spelledAnonType(node) ?? "number");
      if (type === undefined) throw new Error(`no type for the anonymous argument ${node.tileId}`);
      add(services.edit.tiles.get(node.tileId) ?? new BrainTileParameterDef(parseTileId(node.tileId)?.id ?? "", type));
    }
    for (const child of children(node)) visit(child);
  };
  visit(spec);
  add(kCloseParen);
  return catalog;
}

/** TEST-ONLY. A picker subject for a spec of this kit's words: an actuator on a DO side, offered from its alphabet's tiles. */
function pickerSubject(
  harness: __test__GrammarHarness,
  services: BrainServices,
  spec: BrainActionCallSpec,
  label: string
): __test__PickerSubject {
  const alphabet = alphabetOf(spec);
  return {
    label,
    spec,
    alphabet,
    call: harness.mkCall(spec),
    side: RuleSide.Do,
    grouped: harness.mkSensor(spec, true),
    catalogs: List.from<ITileCatalog>([alphabetCatalog(harness, services, spec, alphabet)]),
  };
}

/**
 * TEST-ONLY. A picker subject for a catalog action: its own tile on the side
 * its kind places it on, offered from `catalogs` (which hold its words) and
 * from the harness's value tiles and the close paren.
 */
function catalogPickerSubject(
  harness: __test__GrammarHarness,
  services: BrainServices,
  action: CatalogAction,
  catalogs: readonly ITileCatalog[]
): __test__PickerSubject {
  const values = action.alphabet.filter((symbol) => symbol.kind === "value");
  return {
    label: action.tile.tileId,
    spec: action.spec,
    alphabet: action.alphabet,
    call: action.tile,
    side: action.side,
    grouped: harness.mkSensor(action.spec, true),
    catalogs: List.from<ITileCatalog>([...catalogs, alphabetCatalog(harness, services, action.spec, values)]),
  };
}

/**
 * TEST-ONLY. What the tile picker reads at the end of a prefix of a call: the
 * names of the alphabet's symbols whose tile `suggestTiles` returns at the end
 * of the side `[call, ...prefix]`, exact or with a conversion (for a value
 * symbol, the harness's value tile of its type), and whether it reads the call
 * complete: it offers the close paren at the end of `[(, grouped, ...prefix]`
 * on a WHEN side, as it does inside an unclosed group exactly when every call
 * in the group is complete (invariant 15 of
 * `tile-suggestions.instructions.md`).
 */
function pickerReading(
  harness: __test__GrammarHarness,
  services: BrainServices,
  subject: __test__PickerSubject,
  prefix: readonly GrammarSymbol[]
): { offered: Set<string>; complete: boolean } {
  const offerOf = (tiles: IBrainTileDef[], side: RuleSide): Set<string> => {
    const context = buildInsertionContext({
      side,
      existingTiles: List.from(tiles),
    });
    const result = suggestTiles(context, subject.catalogs, services);
    const ids = new Set<string>();
    for (const list of [result.exact, result.withConversion]) {
      for (let i = 0; i < list.size(); i++) ids.add(list.get(i).tileDef.tileId);
    }
    return ids;
  };
  const tiles = prefix.map(harness.tileOf);
  const ids = offerOf([subject.call, ...tiles], subject.side);
  const offered = new Set(subject.alphabet.filter((s) => ids.has(harness.tileOf(s).tileId)).map((s) => s.name));
  const complete = offerOf([kOpenParen, subject.grouped, ...tiles], RuleSide.When).has(kCloseParen.tileId);
  return { offered, complete };
}

/**
 * TEST-ONLY. The class of a question on which the picker, the rules and the
 * parser do not all agree: `picker-alone` when the parser agrees with the
 * rules, `inherited` when the picker agrees with the parser, `against-parser`
 * when the picker agrees with the rules and the parser does not.
 */
export type __test__PickerClass = "picker-alone" | "inherited" | "against-parser";

/** The class of the answers of the picker, the rules and the parser, or undefined when all three agree. */
function pickerClass(picker: boolean, rules: boolean, parser: boolean): __test__PickerClass | undefined {
  if (picker === rules && rules === parser) return undefined;
  if (rules === parser) return "picker-alone";
  return picker === parser ? "inherited" : "against-parser";
}

/**
 * TEST-ONLY. How a picker comparison draws its questions (see `allowedNext`):
 * the budget of sequences, the longest exhaustive prefix, and the seed, count
 * and lengths of the sampled legal sequences whose longer prefixes are asked.
 * With `tightHorizon` viability is decided over completions of up to the
 * lesser of `finishBound(spec) + shortestMatch(spec)` and
 * `completionBound(spec)` tiles, else `completionBound(spec)`.
 */
export type __test__PickerPlan = {
  budget: number;
  maxPrefix: number;
  seed: number;
  samples: number;
  sampleMin: number;
  sampleMax: number;
  tightHorizon?: boolean;
};

/** The argument spec of the slot `slotId` of `call`, or undefined. */
function slotSpec(call: IBrainActionTileDef, slotId: number | undefined): BrainActionCallArgSpec | undefined {
  const slot = call.action.callDef.argSlots.toArray().find((s) => s.slotId === slotId);
  return slot !== undefined && isDeclaredArgSlot(slot) ? slot.argSpec : undefined;
}

/**
 * Whether the value `symbol` may fill `arg` as type checking sees it: `arg`
 * (an anonymous argument by the type its tile id names, one naming no type
 * or the `any` type taking every value; a parameter by its tile's type, the
 * `any` type taking every value) takes the value's type itself or one a path
 * of registered conversions reaches within `MAX_COERCION_PATH_LENGTH` steps,
 * as type checking converts.
 */
function valueFits(
  harness: __test__GrammarHarness,
  services: BrainServices,
  arg: BrainActionCallArgSpec,
  symbol: GrammarSymbol
): boolean {
  const types = services.runtime.types;
  let argType: string | undefined;
  if (arg.anonymous) {
    const name = anonTypeOf(arg);
    if (name === undefined) return true;
    argType = types.resolveByName(name);
  } else {
    const tile = harness.tileOf({ name: wordName(arg.tileId), kind: "param", tileId: arg.tileId });
    argType = (tile as BrainTileParameterDef).dataType;
    if (argType === CoreTypeIds.Any) return true;
  }
  const valueType = types.resolveByName(symbol.valueType ?? "number");
  if (argType === undefined || valueType === undefined) return false;
  const path = services.shared.conversions.findBestPath(valueType, argType, MAX_COERCION_PATH_LENGTH);
  return argType === valueType || (path?.size() ?? 0) > 0;
}

/**
 * TEST-ONLY. The index, in a sequence that holds `prefix` and then `symbol`, of
 * the fill `symbol` belongs to: the word before it for a value after a
 * parameter word, whose value it is, else its own.
 */
function fillIndexOf(prefix: readonly GrammarSymbol[], symbol: GrammarSymbol): number {
  return symbol.kind === "value" && prefix[prefix.length - 1]?.kind === "param" ? prefix.length - 1 : prefix.length;
}

/**
 * TEST-ONLY. Whether `symbol` may fill `arg`, the argument a sequence fills
 * with it: a word always, whether or not an argument is given; a value only
 * when an argument is given and `valueFits` says it fits.
 */
function fitsArgument(
  harness: __test__GrammarHarness,
  services: BrainServices,
  symbol: GrammarSymbol,
  arg: BrainActionCallArgSpec | undefined
): boolean {
  return symbol.kind !== "value" || (arg !== undefined && valueFits(harness, services, arg, symbol));
}

/**
 * TEST-ONLY. Whether the parser accepts a legal sequence that extends
 * `sequence` by at most `horizon` tiles (`viability.extensions`, shortest
 * first), on the side `[call, ...that sequence]`: it parses clean and
 * `accepts` holds of its outcome. Returns the answer and the parses made,
 * stopping at the first such sequence.
 */
function parsesSomeExtension(
  harness: __test__GrammarHarness,
  call: IBrainActionTileDef,
  viability: __test__Viability,
  sequence: readonly GrammarSymbol[],
  horizon: number,
  accepts: (outcome: ParserOutcome) => boolean = () => true
): { found: boolean; parses: number } {
  let parses = 0;
  for (const extension of viability.extensions(sequence, horizon)) {
    parses++;
    const outcome = harness.outcome(call, extension);
    if (outcome.clean && accepts(outcome)) return { found: true, parses };
  }
  return { found: false, parses };
}

/**
 * TEST-ONLY. Whether the parser takes `symbol` after `prefix` on `subject`, as
 * `comparePicker` asks it: when the rules allow it (`allowed`, see
 * `allowedNext`), some legal sequence that extends the prefix and the symbol
 * within `horizon` parses clean, a value filling an argument that takes its
 * type (`fitsArgument`); when they do not, never, and a clean parse of the
 * prefix and the symbol throws. Returns the answer and the parses made.
 */
function parserTakesNext(
  harness: __test__GrammarHarness,
  services: BrainServices,
  subject: __test__PickerSubject,
  viability: __test__Viability,
  horizon: number,
  prefix: readonly GrammarSymbol[],
  symbol: GrammarSymbol,
  allowed: ReadonlySet<string>
): { takes: boolean; parses: number } {
  const next = [...prefix, symbol];
  if (!allowed.has(symbol.name)) {
    if (harness.outcome(subject.call, next).clean) {
      throw new Error(`${subject.label}: the parser accepts [${show(next)}], which the rules reject`);
    }
    return { takes: false, parses: 1 };
  }
  const at = fillIndexOf(prefix, symbol);
  const fits = (outcome: ParserOutcome): boolean =>
    fitsArgument(harness, services, symbol, slotSpec(subject.call, outcome.fills.find(([index]) => index === at)?.[1]));
  const found = parsesSomeExtension(harness, subject.call, viability, next, horizon, fits);
  return { takes: found.found, parses: found.parses };
}

/**
 * TEST-ONLY. The parser's own reach on `subject`: whether some sequence over
 * the subject's alphabet that extends `start` by at most `depth` tiles parses
 * clean on the side `[call, ...sequence]` and `accepts` holds of its outcome.
 * Every sequence is tried, legal or not, so the answer reads the parser alone;
 * each sequence is parsed once per reach, and `parses` counts those parses.
 */
function parserReach(
  harness: __test__GrammarHarness,
  subject: __test__PickerSubject
): {
  reaches: (start: readonly GrammarSymbol[], depth: number, accepts?: (outcome: ParserOutcome) => boolean) => boolean;
  parses: () => number;
} {
  const outcomes = new Map<string, ParserOutcome>();
  const outcomeOf = (sequence: readonly GrammarSymbol[]): ParserOutcome => {
    const key = show(sequence);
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
    accepts: (outcome: ParserOutcome) => boolean = () => true
  ): boolean => {
    const outcome = outcomeOf(start);
    if (outcome.clean && accepts(outcome)) return true;
    return depth > 0 && subject.alphabet.some((symbol) => reaches([...start, symbol], depth - 1, accepts));
  };
  return { reaches, parses: () => outcomes.size };
}

/**
 * TEST-ONLY. How many tiles past the horizon `comparePicker` asks the parser's
 * own reach (`parserReach`) where no legal extension within the horizon parses
 * clean: the parser's shortest clean completion can be longer than the rules'
 * where ordered matching stops short. The reach is asked only where every
 * sequence of that many tiles over the alphabet fits the plan's budget, and
 * only where the open end takes the tile (`trialPlacement`); where it does
 * not, `beyondOpenEnd` lists each question the reach still completes cleanly,
 * which the comparison would otherwise read as not taken.
 */
const kParserReach = 3;

/**
 * TEST-ONLY. Compare the tile picker with the reference and the parser on one
 * call, at each prefix `allowedNext` asks about. For each symbol t of the
 * alphabet: the rules allow t when the prefix followed by t is viable, a value
 * only where some legal sequence that extends them by at most
 * the horizon of `allowedNext` binds it to an argument that takes its type
 * (see `valueFits`); the picker offers t as `pickerReading` reads it; the
 * parser takes t when some such legal sequence parses clean, a value filling a
 * slot that takes its type, or else, the rules allowing t and the open end
 * taking it into the call (`trialPlacement`, a value into an argument that
 * takes its type), when the parser's own reach (`parserReach`) finds such a
 * clean sequence of up to `kParserReach` tiles past the horizon, where those
 * sequences fit the plan's budget (a sequence the rules reject is never
 * taken; a clean parse of the prefix and t, the rules rejecting it, throws). At each prefix the rules read the call complete when the prefix is
 * legal, the parser when it parses clean. Where the three differ (see
 * `pickerClass`) the entry reads `<label> | <class> | <what the picker does> |
 * [<prefix>] | <t>`, the picker doing `offers` or `withholds`, or for
 * completeness `<label> | <class> | complete|incomplete | [<prefix>]`. With
 * `askBeyondOpenEnd`, `beyondOpenEnd` lists each question `<label> |
 * [<prefix>] | <t>` the open end's bound hides: the open end does not take t
 * where the reach finds a clean sequence (`kParserReach`).
 */
function comparePicker(
  harness: __test__GrammarHarness,
  services: BrainServices,
  subject: __test__PickerSubject,
  plan: __test__PickerPlan,
  askBeyondOpenEnd = false
): {
  entries: string[];
  prefixLength: number;
  horizon: number;
  prefixes: number;
  parses: number;
  verdicts: number;
  beyondOpenEnd: string[];
} {
  const { prefixLength, horizon, questions, viability } = allowedNext(
    subject.spec,
    subject.alphabet,
    plan,
    harness.types
  );
  const entries: string[] = [];
  let parses = 0;
  const reach = parserReach(harness, subject);
  const beyondReach = parserReach(harness, subject);
  const beyondOpenEnd: string[] = [];
  const reachDepth = horizon + kParserReach;
  const reachFits = lengthWithin(subject.alphabet, plan.budget, reachDepth) === reachDepth;
  for (const { prefix, allowed, legal } of questions) {
    const reading = pickerReading(harness, services, subject, prefix);
    for (const symbol of subject.alphabet) {
      const next = [...prefix, symbol];
      // A value counts where the argument it fills takes its type (see `valueFits`).
      const at = fillIndexOf(prefix, symbol);
      const fits = (arg: BrainActionCallArgSpec | undefined): boolean => fitsArgument(harness, services, symbol, arg);
      let rules = false;
      for (const sequence of allowed.has(symbol.name) ? viability.extensions(next, horizon) : []) {
        const verdict = referenceVerdict(subject.spec, sequence, harness.types);
        // A call that consumes every tile, complete: legal, or with lone words missing their values.
        const whole = verdict.legal || (verdict.firstUnconsumed === sequence.length && !verdict.incomplete);
        rules = whole && verdict.bindings.some((b) => fits(b.fills.find(([index]) => index === at)?.[2]));
        if (rules) break;
      }
      const parsed = parserTakesNext(harness, services, subject, viability, horizon, prefix, symbol, allowed);
      parses += parsed.parses;
      const fitsFill = (outcome: ParserOutcome): boolean =>
        fits(slotSpec(subject.call, outcome.fills.find(([index]) => index === at)?.[1]));
      const openEndTakes = (): boolean => {
        const tiles = List.from<IBrainTileDef>([subject.call, ...prefix.map(harness.tileOf)]);
        const trial = trialPlacement(
          tiles,
          harness.tileOf(symbol),
          services.shared.conversions,
          services.runtime.types
        );
        return trial.call === 0 && !trial.holdsProblem && fits(slotSpec(subject.call, trial.slotId));
      };
      const asked = !parsed.takes && reachFits && allowed.has(symbol.name);
      const takes = parsed.takes || (asked && openEndTakes() && reach.reaches(next, reachDepth, fitsFill));
      if (askBeyondOpenEnd && asked && !openEndTakes() && beyondReach.reaches(next, reachDepth, fitsFill)) {
        beyondOpenEnd.push(`${subject.label} | [${show(prefix)}] | ${symbol.name}`);
      }
      const picker = reading.offered.has(symbol.name);
      const cls = pickerClass(picker, rules, takes);
      if (cls) {
        entries.push(
          `${subject.label} | ${cls} | ${picker ? "offers" : "withholds"} | [${show(prefix)}] | ${symbol.name}`
        );
      }
    }
    parses++;
    const cls = pickerClass(reading.complete, legal, harness.outcome(subject.call, prefix).clean);
    if (cls) {
      entries.push(`${subject.label} | ${cls} | ${reading.complete ? "complete" : "incomplete"} | [${show(prefix)}]`);
    }
  }
  parses += reach.parses();
  const verdicts = viability.verdicts();
  return { entries, prefixLength, horizon, prefixes: questions.length, parses, verdicts, beyondOpenEnd };
}

/**
 * TEST-ONLY. Compare the tile picker with the reference and the parser on one
 * catalog action (see `comparePicker` and `catalogPickerSubject`), offered
 * from `catalogs`, listing what the open end hides with `askBeyondOpenEnd`.
 */
function comparePickerOnCatalogAction(
  harness: __test__GrammarHarness,
  services: BrainServices,
  action: CatalogAction,
  catalogs: readonly ITileCatalog[],
  plan: __test__PickerPlan,
  askBeyondOpenEnd = false
): ReturnType<typeof comparePicker> {
  const subject = catalogPickerSubject(harness, services, action, catalogs);
  return comparePicker(harness, services, subject, plan, askBeyondOpenEnd);
}

// ---- Soundness of the picker's argument offers ----

/**
 * TEST-ONLY. The tiles among `offered`, the tiles the picker offers at the
 * position `context` describes, that the parse does not take where they are
 * placed (`untaken`). A word is taken when its trial (`trialPlacement`) names a
 * call and shows no problem; a tile that starts a value (a factory tried as a
 * value of the type it places, `trialValueTile`), an accessor, an infix
 * operator or a shaper when its trial shows no problem, or (`turnedAway`) when
 * the side with it placed holds a value its tier turned away, the picker
 * offers a tile after it, and a reader of `catalogs` over the held value's type
 * placed after it gives a trial with no problem. Any of them not so taken is
 * `heldOpen` when the side with it placed holds a value open at its end: its
 * trial holds the value with no problem in its own tree
 * (`PlacementTrial.holdsValue`; a word's names a call), the picker offers a tile
 * after it, and a reader over the held value's type gives a trial with no
 * problem placed after a value of that type standing for the held value from
 * where it starts. Every other tile is `untaken`.
 */
function judgeArgumentOffers(
  context: InsertionContext,
  offered: readonly IBrainTileDef[],
  catalogs: ReadonlyList<ITileCatalog>,
  services: BrainServices
): { untaken: IBrainTileDef[]; turnedAway: IBrainTileDef[]; heldOpen: IBrainTileDef[] } {
  const { conversions } = services.shared;
  const types = services.runtime.types;
  const before = context.tilesBefore ?? List.empty<IBrainTileDef>();
  const untaken: IBrainTileDef[] = [];
  const turnedAway: IBrainTileDef[] = [];
  const heldOpen: IBrainTileDef[] = [];
  const readers: IBrainTileDef[] = [];
  for (const catalog of catalogs.toArray()) {
    for (const tile of catalog.getAll().toArray()) {
      const infix = tile.kind === "operator" && (tile as BrainTileOperatorDef).op.parse.fixity === "infix";
      if (tile.kind === "accessor" || infix) readers.push(tile);
    }
  }
  /** Whether `reader` reads a value of `valueType`: an accessor of that struct, or an infix operator taking it first. */
  const readsType = (reader: IBrainTileDef, valueType: TypeId): boolean => {
    if (reader.kind === "accessor") return (reader as BrainTileAccessorDef).structTypeId === valueType;
    const overloads = (reader as BrainTileOperatorDef).op.overloads();
    for (let i = 0; i < overloads.size(); i++) {
      if (overloads.get(i).argTypes[0] === valueType) return true;
    }
    return false;
  };
  /**
   * The side with `placed` after the tiles, where the value its surplus holds
   * starts and that value's type, when its tier turned the value away and the
   * picker offers a tile after the side; undefined otherwise.
   */
  const heldAfter = (placed: IBrainTileDef) => {
    const tiles = List.from([...before.toArray(), placed]);
    const exprs = parseBrainTilesOpenEnd(tiles, conversions, types, services.app.localizer).exprs;
    const surplus = exprs.size() > 1 ? exprs.get(1) : undefined;
    if (surplus?.kind !== "errorExpr" || surplus.turnedAway !== true || surplus.expr === undefined) return undefined;
    const after = buildInsertionContext({ side: context.ruleSide, existingTiles: tiles, ruleDef: context.ruleDef });
    const offer = suggestTiles(after, catalogs, services);
    if (offer.exact.size() + offer.withConversion.size() === 0) return undefined;
    return { tiles, from: surplus.span.from, heldType: valueTypeOf(surplus.expr, conversions, types) };
  };
  /** Whether a reader over `heldType` gives a trial with no problem placed after `tiles`. */
  const readAfter = (tiles: ReadonlyList<IBrainTileDef>, heldType: TypeId | undefined): boolean =>
    heldType !== undefined &&
    readers.some(
      (reader) => readsType(reader, heldType) && !trialPlacement(tiles, reader, conversions, types).holdsProblem
    );
  /** How `placed`, whose trial `trial` shows a problem (or a word's names no call), is taken: a class, or untaken. */
  const takenHeld = (
    placed: IBrainTileDef,
    trial: PlacementTrial,
    word: boolean
  ): "turnedAway" | "heldOpen" | undefined => {
    const held = heldAfter(placed);
    if (held === undefined) return undefined;
    if (!word && readAfter(held.tiles, held.heldType)) return "turnedAway";
    if (!trial.holdsValue || (word && trial.call === undefined) || held.heldType === undefined) return undefined;
    const standing = List.from([...held.tiles.toArray().slice(0, held.from), trialValueTile(held.heldType)]);
    return readAfter(standing, held.heldType) ? "heldOpen" : undefined;
  };
  for (const tile of offered) {
    const word = tile.kind === "modifier" || tile.kind === "parameter";
    const infix = tile.kind === "operator" && (tile as BrainTileOperatorDef).op.parse.fixity === "infix";
    const judged = beginsOperand(tile) || tile.kind === "factory" || tile.kind === "accessor" || tile.kind === "shaper";
    if (!word && !judged && !infix) continue;
    const placed = tile.kind === "factory" ? trialValueTile(getTileOutputType(tile)!) : tile;
    const trial = trialPlacement(before, placed, conversions, types);
    if (!trial.holdsProblem && (!word || trial.call !== undefined)) continue;
    const taken = takenHeld(placed, trial, word);
    if (taken === "turnedAway") turnedAway.push(tile);
    else if (taken === "heldOpen") heldOpen.push(tile);
    else untaken.push(tile);
  }
  return { untaken, turnedAway, heldOpen };
}

// ---- Entries the picker's typing rule explains ----

/**
 * TEST-ONLY. One entry of a picker comparison read back from its text (see
 * `comparePicker`): its class, what the picker does, its prefix, and the
 * symbol asked about, none for a completeness entry.
 */
export type __test__PickerEntry = {
  cls: string;
  doing: string;
  prefix: readonly GrammarSymbol[];
  next?: GrammarSymbol;
};

/** TEST-ONLY. The parts of `entry`, an entry `comparePicker` wrote on `subject`. */
function pickerEntry(subject: __test__PickerSubject, entry: string): __test__PickerEntry {
  const parts = entry.split(" | ");
  const read = { cls: parts[1], doing: parts[2], prefix: symbols(subject.alphabet, parts[3].slice(1, -1)) };
  return parts[4] === undefined ? read : { ...read, next: symbols(subject.alphabet, parts[4])[0] };
}

/**
 * TEST-ONLY. The index in `prefix`, a sequence of the arguments of `call`, of
 * each value the parser fills into an argument that takes neither its type
 * nor one a registered conversion reaches (see `valueFits`), in fill order. A
 * parameter's value stands right after its word. The fills are those of the
 * parse with its end closed (`harness.outcome`) unless `fills` gives others.
 */
function unfittingValues(
  harness: __test__GrammarHarness,
  services: BrainServices,
  call: IBrainActionTileDef,
  prefix: readonly GrammarSymbol[],
  fills: readonly (readonly [number, number])[] = harness.outcome(call, prefix).fills
): number[] {
  const out: number[] = [];
  for (const [at, slot] of fills) {
    const valueAt = prefix[at]?.kind === "param" ? at + 1 : at;
    const value = prefix[valueAt];
    const arg = slotSpec(call, slot);
    if (value?.kind === "value" && arg !== undefined && !valueFits(harness, services, arg, value)) out.push(valueAt);
  }
  return out;
}

/**
 * TEST-ONLY. The index in the prefix of `entry`, a picker comparison entry on
 * `subject`, of each value `unfittingValues` gives that a later tile the call
 * consumes follows, when the entry is `picker-alone` and the picker withholds
 * a tile or reads the call incomplete; empty otherwise. No tile placed at the end mends such a value,
 * so the picker offers nothing there (invariant 23 of
 * `tile-suggestions.instructions.md`), while the comparison counts a value
 * only by its own type or a registered conversion and leaves the type of a
 * value it fills to type checking. An entry it explains is no picker defect;
 * `pickerOfferCounts` and `closedValueMismatch` show that it holds.
 */
function closedValuesExcusing(
  harness: __test__GrammarHarness,
  services: BrainServices,
  subject: __test__PickerSubject,
  entry: __test__PickerEntry
): number[] {
  if (entry.cls !== "picker-alone" || (entry.doing !== "withholds" && entry.doing !== "incomplete")) return [];
  const { consumed } = harness.outcome(subject.call, entry.prefix);
  return unfittingValues(harness, services, subject.call, entry.prefix).filter((at) => at < consumed - 1);
}

/**
 * TEST-ONLY. The index of the last tile of the prefix of `entry`, a picker
 * comparison entry on `subject`, when that tile is a value `unfittingValues`
 * gives over the fills of the open-end parse (`openEndCall`), and the only one
 * it gives, and the entry is `picker-alone` and the picker withholds a tile or
 * reads the call incomplete; undefined otherwise. It reads the open-end parse
 * because only that parse places a value that ends the tiles of a call that
 * waits for a required argument (`travel place 1`). Such a value is open and
 * waits for a reader, so the picker offers after it only accessors and infix
 * operators other than the assignment operator, which stands in no argument
 * value, or nothing (invariants 6 and 19 of `tile-suggestions.instructions.md`),
 * while the comparison leaves its type to type checking. The excuse holds for
 * whichever tile `entry.next` names: the comparisons' alphabets hold argument
 * tiles alone, each of which ends the value where it stands. An entry it
 * explains is no picker defect; `pickerOffers` and `waitingValueMismatch` show
 * that it holds.
 */
function waitingValueExcusing(
  harness: __test__GrammarHarness,
  services: BrainServices,
  subject: __test__PickerSubject,
  entry: __test__PickerEntry
): number | undefined {
  if (entry.cls !== "picker-alone" || (entry.doing !== "withholds" && entry.doing !== "incomplete")) return undefined;
  const last = entry.prefix.length - 1;
  const fills = openEndCall(harness, services, subject, entry.prefix).fills;
  const unfitting = unfittingValues(harness, services, subject.call, entry.prefix, fills);
  return unfitting.length > 0 && unfitting.every((at) => at === last) ? last : undefined;
}

/**
 * The open-end parse (`parseBrainTilesOpenEnd`) of `[call, ...prefix]` alone,
 * the call of `subject`: its expressions, the call's node, and the call's fills
 * as `harness.outcome` gives them (the prefix index of each argument's first
 * tile and the slot it fills).
 */
function openEndCall(
  harness: __test__GrammarHarness,
  services: BrainServices,
  subject: __test__PickerSubject,
  prefix: readonly GrammarSymbol[]
): { exprs: ReadonlyList<Expr>; call: Expr | undefined; fills: (readonly [number, number])[] } {
  const tiles = List.from<IBrainTileDef>([subject.call, ...prefix.map(harness.tileOf)]);
  const exprs = parseBrainTilesOpenEnd(
    tiles,
    services.shared.conversions,
    services.runtime.types,
    services.app.localizer
  ).exprs;
  const call = exprs.size() > 0 ? exprs.get(0) : undefined;
  if (call === undefined || (call.kind !== "actuator" && call.kind !== "sensor")) return { exprs, call, fills: [] };
  const fills = [...call.anons.toArray(), ...call.parameters.toArray(), ...call.modifiers.toArray()].map(
    (slot) => [slot.at - 1, slot.slotId] as const
  );
  return { exprs, call, fills };
}

/**
 * TEST-ONLY. The tiles `suggestTiles` offers at the end of `prefix` on
 * `subject`, from its catalogs, in both readings of `pickerReading`: `alone`
 * at the end of `[call, ...prefix]` on the subject's side, and `grouped` at
 * the end of `[(, grouped, ...prefix]` on a WHEN side.
 */
function pickerOffers(
  harness: __test__GrammarHarness,
  services: BrainServices,
  subject: __test__PickerSubject,
  prefix: readonly GrammarSymbol[]
): { alone: IBrainTileDef[]; grouped: IBrainTileDef[] } {
  const offered = (tiles: IBrainTileDef[], side: RuleSide): IBrainTileDef[] => {
    const context = buildInsertionContext({
      side,
      existingTiles: List.from(tiles),
    });
    const result = suggestTiles(context, subject.catalogs, services);
    return [...result.exact.toArray(), ...result.withConversion.toArray()].map((s) => s.tileDef);
  };
  const tiles = prefix.map(harness.tileOf);
  return {
    alone: offered([subject.call, ...tiles], subject.side),
    grouped: offered([kOpenParen, subject.grouped, ...tiles], RuleSide.When),
  };
}

/** TEST-ONLY. How many tiles `pickerOffers` gives in each of its readings. */
function pickerOfferCounts(
  harness: __test__GrammarHarness,
  services: BrainServices,
  subject: __test__PickerSubject,
  prefix: readonly GrammarSymbol[]
): { alone: number; grouped: number } {
  const { alone, grouped } = pickerOffers(harness, services, subject, prefix);
  return { alone: alone.length, grouped: grouped.length };
}

/**
 * TEST-ONLY. Whether type checking (`parseRule` over the subject's catalogs)
 * of `[call, ...prefix]` alone on the subject's side reports
 * `DataTypeMismatch` on an argument of the call, a bare value or a parameter
 * word with its value, that holds one of the values of `prefix` at the
 * indexes `closed` and ends before the end of the side.
 */
function closedValueMismatch(
  harness: __test__GrammarHarness,
  services: BrainServices,
  subject: __test__PickerSubject,
  prefix: readonly GrammarSymbol[],
  closed: readonly number[]
): boolean {
  // The call's tile stands at side index 0, so the prefix's value at `at` stands at `at + 1`.
  const end = prefix.length + 1;
  return mismatchedArgumentSpans(harness, services, subject, prefix).some(
    (span) => span.to < end && closed.some((at) => span.from <= at + 1 && at + 1 < span.to)
  );
}

/**
 * TEST-ONLY. Whether type checking (`computeExpectedTypes` and
 * `computeInferredTypes` over the subject's catalogs) of the open-end parse of
 * `[call, ...prefix]` alone, the reading the picker reads (`openEndCall`),
 * reports `DataTypeMismatch` on an argument of the call, a bare value or a
 * parameter word with its value, that ends at the end of the side, where the
 * last tile of `prefix` stands.
 */
function waitingValueMismatch(
  harness: __test__GrammarHarness,
  services: BrainServices,
  subject: __test__PickerSubject,
  prefix: readonly GrammarSymbol[]
): boolean {
  const { exprs, call } = openEndCall(harness, services, subject, prefix);
  if (call === undefined) return false;
  const env: TypeEnv = new Dict<number, TypeInfo>();
  for (const expr of exprs.toArray()) computeExpectedTypes(expr, env);
  const diags = exprs
    .toArray()
    .flatMap((expr) =>
      computeInferredTypes(
        expr,
        subject.catalogs,
        env,
        services.shared.conversions,
        services.runtime.types,
        services.app.localizer
      ).toArray()
    );
  // The call's tile stands at side index 0, so the side ends after the prefix's last tile.
  const end = prefix.length + 1;
  return argumentSpansWith(call, diags).some((span) => span.to === end);
}

/**
 * The spans, in side indexes, of the arguments of `call`, a bare value or a
 * parameter word with its value, on which one of `diags` reports
 * `DataTypeMismatch`.
 */
function argumentSpansWith(call: Expr, diags: readonly { code: number; nodeId: number }[]): Span[] {
  if (call.kind !== "actuator" && call.kind !== "sensor") return [];
  const spans = new Map<number, Span>();
  for (const args of [call.anons, call.parameters]) {
    for (let i = 0; i < args.size(); i++) {
      const arg = args.get(i).expr;
      if (arg.kind !== "empty") spans.set(arg.nodeId, arg.span);
    }
  }
  const mismatched: Span[] = [];
  for (const diag of diags) {
    const span = diag.code === TypeDiagCode.DataTypeMismatch ? spans.get(diag.nodeId) : undefined;
    if (span !== undefined) mismatched.push(span);
  }
  return mismatched;
}

/**
 * The spans, in side indexes, of the arguments of the call of `[call,
 * ...prefix]` alone on the subject's side, a bare value or a parameter word
 * with its value, on which type checking (`parseRule` over the subject's
 * catalogs) reports `DataTypeMismatch`.
 */
function mismatchedArgumentSpans(
  harness: __test__GrammarHarness,
  services: BrainServices,
  subject: __test__PickerSubject,
  prefix: readonly GrammarSymbol[]
): Span[] {
  const tiles = List.from<IBrainTileDef>([subject.call, ...prefix.map(harness.tileOf)]);
  const none = List.empty<IBrainTileDef>();
  const onWhen = subject.side === RuleSide.When;
  const parsed = parseRule(
    onWhen ? tiles : none,
    onWhen ? none : tiles,
    subject.catalogs,
    services.shared.conversions,
    services.runtime.types,
    services.app.localizer
  );
  const call = (onWhen ? parsed.whenParseResult : parsed.doParseResult).exprs.get(0);
  return argumentSpansWith(call, parsed.typeInfo.diags.toArray());
}

// ---- Fixtures by group ----

/**
 * TEST-ONLY. One group of a fixture: `key` names it (a printed spec, a case
 * name, a side group or a tile id), `header` states what the group is listed
 * under (`features: ...`, `inherited, features: ...`, `cause: ...` or
 * `outside the model: ...`), and `entries` are its entries. The
 * pair of header and key identifies the group.
 */
export type __test__FixtureGroup = { key: string; header: string; entries: readonly string[] };

/**
 * TEST-ONLY. How a fixture by group reads its entries: `kindOf` gives the kind
 * an entry is counted under, `cap` the most computed entries a failure prints,
 * and `regenerate` the command a failure tells the reader to run.
 */
export type __test__FixtureOptions = { kindOf: (entry: string) => string; cap: number; regenerate: string };

/** The second field of an entry `<key> | <kind> | ...`: the kind of a completeness entry. */
const entryKind = (entry: string): string => entry.split(" | ")[1] ?? "";

/** A 64-bit hash of `text` as 16 hex digits: two 32-bit FNV-1a style hashes of different seeds. */
function textHash(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
    h2 ^= h2 >>> 15;
  }
  const hex = (h: number): string => (h >>> 0).toString(16).padStart(8, "0");
  return `${hex(h1)}${hex(h2)}`;
}

/** The pair of header and key that identifies `group`, as a fixture line starts with it. */
const groupId = (group: { key: string; header: string }): string => `${group.header} | ${group.key}`;

/**
 * The fixture line of `group`: `<header> | <key> | <count by kind> | <hash>`,
 * the counts as `<kind> <n>` in kind order, the hash that of the sorted
 * entries joined by newlines.
 */
function groupLine(group: __test__FixtureGroup, kindOf: (entry: string) => string): string {
  const counts = new Map<string, number>();
  for (const entry of group.entries) counts.set(kindOf(entry), (counts.get(kindOf(entry)) ?? 0) + 1);
  const kinds = [...counts.keys()].sort().map((kind) => `${kind} ${counts.get(kind)}`);
  return `${groupId(group)} | ${kinds.join(", ")} | ${textHash([...group.entries].sort().join("\n"))}`;
}

/** The groups of `groups` that hold an entry, sorted by header, then key. */
const listedGroups = (groups: readonly __test__FixtureGroup[]): __test__FixtureGroup[] =>
  groups.filter((group) => group.entries.length > 0).sort((a, b) => (groupId(a) < groupId(b) ? -1 : 1));

/**
 * TEST-ONLY. The compact fixture text of `groups`: the `#` lines of `header`,
 * then one line per group that holds an entry (see `groupLine`), sorted by
 * header, then key.
 */
function renderGroupFixture(
  header: readonly string[],
  groups: readonly __test__FixtureGroup[],
  kindOf: (entry: string) => string = entryKind
): string {
  const lines = [...header.map((line) => `# ${line}`), "", ...listedGroups(groups).map((g) => groupLine(g, kindOf))];
  return `${lines.join("\n")}\n`;
}

/**
 * TEST-ONLY. The full listing of `groups`, for a path git ignores: the `#`
 * lines of `header`, then each group that holds an entry, headed by its
 * `<header> | <key>` line, with its entries sorted, one per line.
 */
function renderGroupListing(header: readonly string[], groups: readonly __test__FixtureGroup[]): string {
  const lines = header.map((line) => `# ${line}`);
  for (const group of listedGroups(groups)) lines.push("", `## ${groupId(group)}`, ...[...group.entries].sort());
  return `${lines.join("\n")}\n`;
}

/**
 * TEST-ONLY. Compare the computed `groups` with the compact fixture `text`,
 * exactly both ways: a group whose line differs (its count by kind or its
 * hash), a group the file lacks, and a line of the file no computed group has
 * each give one failure. A failure names its group, the line the file holds
 * and the one computed, prints the group's computed entries (at most
 * `options.cap`, with the total) and the regeneration command; a line no
 * computed group has names its group and the line alone. Returns the
 * failures, empty when the file matches.
 */
function compareGroupFixture(
  groups: readonly __test__FixtureGroup[],
  text: string,
  options: __test__FixtureOptions
): string[] {
  const listed = new Map<string, string>();
  for (const line of text.split("\n")) {
    if (line === "" || line.startsWith("#")) continue;
    const head = line.split(" | ").slice(0, -2).join(" | ");
    listed.set(head, line);
  }
  const failures: string[] = [];
  const computed = new Map(listedGroups(groups).map((group) => [groupId(group), group]));
  for (const [id, group] of computed) {
    const line = groupLine(group, options.kindOf);
    const held = listed.get(id);
    if (held === line) continue;
    const shown = [...group.entries].sort().slice(0, options.cap);
    failures.push(
      [
        `group ${id}: the fixture holds ${held === undefined ? "no line" : `"${held}"`}, the run computes "${line}"`,
        `computed entries (${shown.length} of ${group.entries.length}):`,
        ...shown.map((entry) => `  ${entry}`),
        `run ${options.regenerate} to rewrite the fixture, then review the diff`,
      ].join("\n")
    );
  }
  for (const [id, line] of listed) {
    if (!computed.has(id)) {
      failures.push(`group ${id}: the fixture holds "${line}", the run computes no entry; run ${options.regenerate}`);
    }
  }
  return failures;
}

/** TEST-ONLY. The call-spec grammar conformance kit; see the file header for the rules it is written from. */
export const __test__grammar = {
  m,
  mf,
  p,
  pf,
  pr,
  pv,
  anon,
  af,
  astr,
  aany,
  named,
  values: kValues,
  allLeafKinds: kAllLeafKinds,
  typedLeafKinds: kTypedLeafKinds,
  wideLeafKinds: kWideLeafKinds,
  repeatBounds: kRepeatBounds,
  soundnessKinds: SOUNDNESS_KINDS,
  children,
  size,
  alphabetOf,
  sequenceAlphabet,
  enumerateSequences,
  lengthWithin,
  show,
  symbols,
  printSpec,
  referenceVerdict,
  seededRandom,
  sampleSequences,
  widened,
  classify,
  diffAllowlist,
  isSoundnessEntry,
  specFeatures,
  createHarness,
  catalogActions,
  anonymousArgTypeDisagreements,
  compareCatalogAction,
  compareCatalogActionOverTypes,
  compareSequences,
  valueSymbol,
  shapesOfSize,
  enumerateTrees,
  sampleTrees,
  canonicalize,
  canonicalKey,
  nestedVerdict,
  classifyNested,
  valueTypeDisagreements,
  errorNodeMismatches,
  sideAlphabet,
  sampleSides,
  compareNested,
  showSide,
  withWordPrefix,
  completionBound,
  shortestMatch,
  finishBound,
  tightHorizon,
  createViability,
  allowedNext,
  pickerSubject,
  catalogPickerSubject,
  pickerReading,
  pickerClass,
  comparePicker,
  comparePickerOnCatalogAction,
  fillIndexOf,
  fitsArgument,
  parsesSomeExtension,
  parserTakesNext,
  parserReach,
  pickerEntry,
  unfittingValues,
  closedValuesExcusing,
  waitingValueExcusing,
  pickerOffers,
  pickerOfferCounts,
  judgeArgumentOffers,
  closedValueMismatch,
  waitingValueMismatch,
  valueFits,
  slotSpec,
  entryKind,
  textHash,
  renderGroupFixture,
  renderGroupListing,
  compareGroupFixture,
};

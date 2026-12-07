/**
 * Call-spec grammar conformance -- checks the parser against the grammar of
 * call specs by generation: for each call spec in `GRAMMAR_CASES`, every tile
 * sequence up to a length over that spec's own words and value, and a seeded
 * sample of longer sequences, is parsed after the call's tile and compared
 * with a reference matcher written from the definition below. The parser's
 * side of the same rules is described in `docs/devs/call-spec-matching.md`.
 *
 * The definition (`seq`, `choice`, `optional` and `repeat` keep their plain
 * meaning: all items in order, exactly one option, zero or one occurrence,
 * repetitions of the item within `min` and `max`, each consuming a tile):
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
 * B8. An item that can match with no tile (an `optional`, a `conditional`,
 *     whichever branch its condition picks, an argument declared `required:
 *     false`, a repeat whose `min` is 0, a choice with such an option, a `seq`
 *     or bag of such items) is satisfied without one.
 * B9. A named spec counts as matched, for a `conditional` that names it, only
 *     when it consumed a tile.
 * Outside a bag a `repeat` has no continuation, and its `min` applies where it
 * stands.
 *
 * The reference reads these points as follows where they leave a detail open:
 * a first match consumes at least one tile; a repeat inside a repeat's item,
 * and a choice or bag there, belongs to one repetition; an optional entered
 * without consuming a tile counts as skipped for B4; an inner bag item that
 * took no tile in its outer item's first match stays unmatched; a name
 * recorded inside a repeat's item is seen only within that repetition, and a
 * name recorded outside every repeat across the whole call. An incomplete
 * call consumes the arguments it holds along its spine (the root, and the
 * items of `seq`s and the branch of a `conditional` reached from it): the
 * items before the first one that does not match, the repetitions a repeat
 * there took, and the tiles a bag there matched. Anywhere else a spec that does not match consumes nothing: an
 * incomplete bag inside an `optional`, a `choice`, a repeat or a bag item does
 * not match.
 *
 * The universe is small and exact: modifiers, parameters each followed by one
 * number value (a parameter word without its value is a lone word, which
 * raises a diagnostic), and bare number values filling anonymous leaves. A
 * `conditional` appears only with a named spec it names.
 *
 * Soundness (the parser accepts only what the grammar allows) holds with no
 * exception, over the exhaustive sequences and the sample alike. Completeness
 * (the parser accepts everything the grammar allows) holds on the exhaustive
 * sequences except for the cases in `KNOWN_INCOMPLETENESS`, which is exact.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import type { BrainServices, IBrainTileDef } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { type ParseResult, parseBrainTiles } from "@wendoo/core/brain/compiler";
import {
  BrainTileActuatorDef,
  BrainTileLiteralDef,
  BrainTileModifierDef,
  BrainTileParameterDef,
} from "@wendoo/core/brain/tiles";
import {
  type BrainActionCallArgSpec,
  type BrainActionCallDef,
  type BrainActionCallSpec,
  bag,
  CoreTypeIds,
  choice,
  conditional,
  mkActionDescriptor,
  mkCallDef,
  mkModifierTileId,
  mkParameterTileId,
  mod,
  optional,
  param,
  repeated,
  seq,
  VOID_VALUE,
} from "@wendoo/core/runtime";

// ---- The universe ----

/** One tile of a generated sequence: a modifier word, a parameter word, or the number value `1`. */
type GrammarSymbol = { name: string; kind: "mod" | "param" | "value"; tileId: string };

const kValue: GrammarSymbol = { name: "1", kind: "value", tileId: "" };

/** The tile id of the modifier or parameter named `name` in this suite. */
const modId = (name: string): string => mkModifierTileId(`grammar.${name}`);
const paramId = (name: string): string => mkParameterTileId(`grammar.${name}`);

/** Spec builders over this suite's names. */
const m = (name: string): BrainActionCallArgSpec => mod(`grammar.${name}`);
const p = (name: string): BrainActionCallArgSpec => param(`grammar.${name}`);
const anon = (): BrainActionCallArgSpec => param("anon.number", { anonymous: true });
/** `spec` carrying the name `name`, for a `conditional` to name. */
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

const sizes = new Map<BrainActionCallSpec, number>();
/** The number of node occurrences in `spec`'s tree. */
function size(spec: BrainActionCallSpec): number {
  let known = sizes.get(spec);
  if (known === undefined) {
    known = 1 + children(spec).reduce((total, child) => total + size(child), 0);
    sizes.set(spec, known);
  }
  return known;
}

const offsets = new Map<BrainActionCallSpec, number[]>();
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

/** The symbols a spec's sequences are drawn from: its words, then the value when any argument takes one. */
function alphabetOf(spec: BrainActionCallSpec): GrammarSymbol[] {
  const words = new Map<string, GrammarSymbol>();
  let takesValue = false;
  const visit = (node: BrainActionCallSpec): void => {
    if (node.type === "arg") {
      if (node.anonymous) takesValue = true;
      else {
        const isParam = node.tileId.startsWith(paramId(""));
        if (isParam) takesValue = true;
        const name = node.tileId.slice((isParam ? paramId("") : modId("")).length);
        words.set(node.tileId, { name, kind: isParam ? "param" : "mod", tileId: node.tileId });
      }
    }
    for (const child of children(node)) visit(child);
  };
  visit(spec);
  const alphabet = [...words.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
  if (takesValue) alphabet.push(kValue);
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

/** The sequence written as its symbol names separated by spaces. */
const show = (sequence: readonly GrammarSymbol[]): string => sequence.map((s) => s.name).join(" ");

// ---- The reference matcher ----

/** An argument token: a modifier, a parameter with its value (or lone), or a bare value. */
type Token = { kind: GrammarSymbol["kind"]; tileId: string; at: number; end: number; lone: boolean };

function tokenize(sequence: readonly GrammarSymbol[]): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < sequence.length) {
    const symbol = sequence[i];
    const hasValue = symbol.kind === "param" && sequence[i + 1]?.kind === "value";
    const end = hasValue ? i + 2 : i + 1;
    tokens.push({ kind: symbol.kind, tileId: symbol.tileId, at: i, end, lone: symbol.kind === "param" && !hasValue });
    i = end;
  }
  return tokens;
}

/**
 * One way of matching a prefix of the tokens. `rec` holds, per occurrence id:
 * a repeat's total, a choice's option index, an optional's 1 (entered) or 0
 * (skipped), a conditional's 1 (`then`) or 0 (`else`), an argument's 1
 * (filled). `first` holds the bag items whose first match is done, and `ends`
 * the token position where each bag item's last match ended (B2). `names`
 * holds, per occurrence id, the name of a named spec that consumed a token
 * (B9). `complete`
 * is false once a bag on the spine has stopped with an item that has no first
 * match and cannot match empty.
 */
type RefState = {
  pos: number;
  rec: ReadonlyMap<number, number>;
  first: ReadonlySet<number>;
  ends: ReadonlyMap<number, number>;
  names: ReadonlyMap<number, string>;
  fills: readonly (readonly [number, BrainActionCallArgSpec])[];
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
const kBagItem: RefMode = { spine: false, inBagItem: true };
const kRepetition: RefMode = { spine: false, inBagItem: false };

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

/** Whether `spec` matches with no token (B8). */
function matchesEmpty(spec: BrainActionCallSpec): boolean {
  switch (spec.type) {
    case "arg":
      return spec.required === false;
    case "optional":
    case "conditional":
      return true;
    case "repeat":
      return (spec.min ?? 0) === 0;
    case "choice":
      return spec.options.some(matchesEmpty);
    default:
      return children(spec).every(matchesEmpty);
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
  const inner: RefMode = { spine: false, inBagItem: mode.inBagItem };
  switch (spec.type) {
    case "arg": {
      const empty = spec.required === false ? [s] : [];
      const token = tokens[s.pos];
      if (token === undefined || !argAccepts(spec, token)) return empty;
      return [...empty, { ...put(s, id, 1), pos: s.pos + 1, fills: [...s.fills, [token.at, spec]] }];
    }
    case "seq": {
      let states = [s];
      spec.items.forEach((item, k) => {
        states = states.flatMap((state) => refMatch(tokens, item, ids[k], state, mode));
      });
      return states;
    }
    case "choice":
      return spec.options.flatMap((option, k) => refMatch(tokens, option, ids[k], put(s, id, k), inner));
    case "optional":
      return [put(s, id, 0), ...refMatch(tokens, spec.item, ids[0], put(s, id, 1), inner)];
    case "repeat":
      return refRepetitions(tokens, spec, id, s, 0, mode.inBagItem ? 0 : (spec.min ?? 0));
    case "bag":
      return refBag(tokens, spec, id, s, mode.spine);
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
  const out = count >= least ? [here] : [];
  if (count >= (spec.max ?? Number.POSITIVE_INFINITY)) return out;
  for (const next of refRepetition(tokens, spec, id + 1, here)) {
    out.push(...refRepetitions(tokens, spec, id, next, count + 1, least));
  }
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
  return refMatch(tokens, spec.item, itemId, { ...s, rec, first, ends, names, complete: true }, kRepetition)
    .filter((r) => r.pos > s.pos && r.complete && refBounds(spec.item, itemId, r))
    .map((r) => ({ ...r, names, complete: s.complete }));
}

/**
 * Every way a bag matches from `s`: first matches and continuations in any
 * order (B1, B2). Off the spine a bag with an unmatched item that cannot match
 * empty does not match.
 */
function refBag(
  tokens: Token[],
  spec: BrainActionCallSpec & { type: "bag" },
  id: number,
  s: RefState,
  spine: boolean
): RefState[] {
  const ids = childIds(spec, id);
  const stops = spec.items.every((item, k) => s.first.has(ids[k]) || matchesEmpty(item));
  const out: RefState[] = stops || spine ? [{ ...s, complete: s.complete && stops }] : [];
  spec.items.forEach((item, k) => {
    const itemId = ids[k];
    let next: RefState[];
    if (!s.first.has(itemId)) {
      next = refMatch(tokens, item, itemId, s, kBagItem).map((r) => ({ ...r, first: new Set([...r.first, itemId]) }));
    } else {
      next = s.ends.get(itemId) === s.pos ? [] : refContinue(tokens, item, itemId, s);
    }
    for (const r of next) {
      if (r.pos > s.pos) out.push(...refBag(tokens, spec, id, withEnd(r, itemId), spine));
    }
  });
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
      const taken = s.rec.get(id);
      return taken === undefined ? [] : refContinue(tokens, spec.options[taken], ids[taken], s);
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

/** Whether every repeat `s` went through inside `spec` has its total within `min` (B4). */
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
 * The positions an incomplete match reaches along the spine: through a `seq`,
 * the items before one that does not match and how far that item reaches,
 * where an incomplete bag ends the reach; through a `conditional`, its branch;
 * a repeat reaches every repetition it takes, below its `min` too.
 */
function refSpinePositions(tokens: Token[], spec: BrainActionCallSpec, id: number, s: RefState): number[] {
  const ids = childIds(spec, id);
  switch (spec.type) {
    case "repeat":
      return refRepetitions(tokens, spec, id, s, 0, 0).map((r) => r.pos);
    case "conditional":
      if (refHasName(s, spec.condition)) return refSpinePositions(tokens, spec.then, ids[0], put(s, id, 1));
      if (spec.else) return refSpinePositions(tokens, spec.else, ids[1], put(s, id, 0));
      return [s.pos];
    case "seq": {
      const positions: number[] = [];
      let states = [s];
      spec.items.forEach((item, k) => {
        for (const state of states) positions.push(state.pos, ...refSpinePositions(tokens, item, ids[k], state));
        states = states.flatMap((state) => refMatch(tokens, item, ids[k], state, kSpine)).filter((r) => r.complete);
      });
      return positions;
    }
    default:
      return refMatch(tokens, spec, id, s, kSpine).map((r) => r.pos);
  }
}

/** Which tile fills which argument, and each repeat's total, in one legal match. */
type GrammarBinding = {
  fills: readonly (readonly [number, BrainActionCallArgSpec])[];
  repeats: ReadonlyMap<number, number>;
};

/**
 * The reference's answer for a sequence: legal with every binding that
 * matches it, or illegal with the index of the first tile the call does not
 * consume (the sequence's length when it consumes every tile but is
 * incomplete or holds a lone parameter word).
 */
type GrammarVerdict = { legal: true; bindings: GrammarBinding[] } | { legal: false; firstUnconsumed: number };

const argKeys = new Map<BrainActionCallArgSpec, number>();
/** A number naming one argument spec object, so two arguments of the same tile stay apart. */
function argKey(arg: BrainActionCallArgSpec): number {
  let key = argKeys.get(arg);
  if (key === undefined) {
    key = argKeys.size;
    argKeys.set(arg, key);
  }
  return key;
}

const kRefStart: RefState = {
  pos: 0,
  rec: new Map(),
  first: new Set(),
  ends: new Map(),
  names: new Map(),
  fills: [],
  complete: true,
};

/** The reference matcher: the verdict of the grammar on `sequence` as the arguments of a call to `spec`. */
function referenceVerdict(spec: BrainActionCallSpec, sequence: readonly GrammarSymbol[]): GrammarVerdict {
  const tokens = tokenize(sequence);
  const states = refMatch(tokens, spec, 0, kRefStart, kSpine);
  const legal = tokens.some((t) => t.lone)
    ? []
    : states.filter((s) => s.pos === tokens.length && s.complete && refBounds(spec, 0, s));
  if (legal.length > 0) {
    const bindings = new Map<string, GrammarBinding>();
    for (const s of legal) {
      const repeats = new Map<number, number>();
      const visit = (node: BrainActionCallSpec, id: number): void => {
        const total = s.rec.get(id);
        if (node.type === "repeat" && total !== undefined) repeats.set(id, total);
        if (node.type === "repeat") return;
        childIds(node, id).forEach((childId, k) => {
          visit(children(node)[k], childId);
        });
      };
      visit(spec, 0);
      const key = JSON.stringify([s.fills.map(([at, arg]) => [at, argKey(arg)]), [...repeats]]);
      bindings.set(key, { fills: s.fills, repeats });
    }
    return { legal: true, bindings: [...bindings.values()] };
  }
  const reached = Math.max(0, ...refSpinePositions(tokens, spec, 0, kRefStart));
  return { legal: false, firstUnconsumed: reached >= tokens.length ? sequence.length : tokens[reached].at };
}

// ---- The seeded sample ----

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
 * A random derivation of `spec`: the tiles of one way the grammar could match,
 * with repeat counts from `min` to up to 8 past it and a bag's items in random
 * order. A bag may move the tail of one item's tiles after the other items',
 * which is how a continuation looks. Most derivations are legal; some are not
 * (a moved tail that is not a repetition, a conditional taken unmet), and the
 * reference decides.
 */
function derive(spec: BrainActionCallSpec, alphabet: readonly GrammarSymbol[], rnd: () => number): GrammarSymbol[] {
  switch (spec.type) {
    case "arg": {
      if (spec.anonymous) return spec.required === false && rnd() < 0.3 ? [] : [kValue];
      const word = alphabet.find((s) => s.tileId === spec.tileId)!;
      return word.kind === "param" ? [word, kValue] : [word];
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
        .filter((item) => !matchesEmpty(item) || rnd() < 0.8)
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

/** The sampled lengths: past every case's exhaustive length. */
const kSampleMin = 8;
const kSampleMax = 12;

/**
 * `count` distinct sequences of `kSampleMin` to `kSampleMax` tiles for
 * `spec`, from `seed`: derivations of that length where one exists, about a
 * third of them perturbed, and perturbed derivations padded or cut to length
 * otherwise.
 */
function sampleSequences(spec: BrainActionCallSpec, alphabet: readonly GrammarSymbol[], seed: number, count: number) {
  const rnd = seededRandom(seed);
  const seen = new Set<string>();
  const out: GrammarSymbol[][] = [];
  for (let attempt = 0; out.length < count && attempt < count * 4; attempt++) {
    const length = kSampleMin + Math.floor(rnd() * (kSampleMax - kSampleMin + 1));
    let sequence = derive(spec, alphabet, rnd);
    for (let retry = 0; retry < 30 && (sequence.length < kSampleMin || sequence.length > kSampleMax); retry++) {
      sequence = derive(spec, alphabet, rnd);
    }
    const fits = sequence.length >= kSampleMin && sequence.length <= kSampleMax;
    if (!fits || rnd() < 0.3) sequence = perturb(sequence, alphabet, fits ? sequence.length : length, rnd);
    const key = show(sequence);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(sequence);
  }
  return out;
}

// ---- The comparison ----

/** What the parser made of a sequence: clean or not, the tiles the call consumed, its fills, the tiles a diagnostic covers. */
type ParserOutcome = {
  clean: boolean;
  consumed: number;
  fills: readonly (readonly [number, number])[];
  covered: ReadonlySet<number>;
};

/**
 * A disagreement between the parser and the reference. Soundness kinds:
 * `accepts-illegal` (clean, the reference rejects), `wrong-binding` (clean
 * and legal, but no reference binding fills the same slots), `overconsumes`
 * (the call consumes a tile the reference turns away), `unreported` (the
 * first tile the call leaves is covered by no diagnostic). Completeness kinds: `refuses`
 * (the reference accepts, the parser reports) and `stops-early` (both reject,
 * the call ends before the first tile the reference turns away).
 */
type MismatchKind = "accepts-illegal" | "wrong-binding" | "overconsumes" | "unreported" | "refuses" | "stops-early";

const SOUNDNESS_KINDS: readonly MismatchKind[] = ["accepts-illegal", "wrong-binding", "overconsumes", "unreported"];

/**
 * Compare the parser's `outcome` on a sequence of `length` tiles with the
 * reference's `verdict`. `slotsOf` gives the slots an argument spec may fill.
 */
function classify(
  verdict: GrammarVerdict,
  outcome: ParserOutcome,
  length: number,
  slotsOf: (arg: BrainActionCallArgSpec) => readonly number[]
): MismatchKind | undefined {
  if (outcome.consumed < length && !outcome.covered.has(outcome.consumed)) return "unreported";
  if (verdict.legal) {
    if (!outcome.clean) return "refuses";
    const parsed = [...outcome.fills].sort((a, b) => a[0] - b[0]);
    const same = (binding: GrammarBinding): boolean =>
      binding.fills.length === parsed.length &&
      binding.fills.every(([at, arg], k) => parsed[k][0] === at && slotsOf(arg).includes(parsed[k][1]));
    return verdict.bindings.some(same) ? undefined : "wrong-binding";
  }
  if (outcome.clean) return "accepts-illegal";
  if (outcome.consumed > verdict.firstUnconsumed) return "overconsumes";
  if (outcome.consumed < verdict.firstUnconsumed) return "stops-early";
  return undefined;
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

// ---- The specs under test ----

/** One call spec under test: its name, its spec, the alphabet of its sequences, and the longest sequence. */
type GrammarCase = { name: string; spec: BrainActionCallSpec; alphabet: GrammarSymbol[]; maxLength: number };

/**
 * The most sequences a case enumerates, and the longest sequence it
 * enumerates; each case takes the longest length within both.
 */
const kSequenceBudget = 8000;
const kMaxLength = 7;

function grammarCase(name: string, spec: BrainActionCallSpec): GrammarCase {
  const alphabet = alphabetOf(spec);
  let maxLength = 0;
  let total = 1;
  while (maxLength < kMaxLength && total + alphabet.length ** (maxLength + 1) <= kSequenceBudget) {
    maxLength++;
    total += alphabet.length ** maxLength;
  }
  return { name, spec, alphabet, maxLength };
}

const sharedRepeat = repeated(m("A"), { max: 2 });

const GRAMMAR_CASES: readonly GrammarCase[] = [
  grammarCase("plain optionals", bag(optional(m("A")), optional(m("B")), optional(p("P")))),
  grammarCase("required beside optionals", bag(m("A"), optional(m("B")), optional(p("P")))),
  grammarCase(
    "speed choice of repeats",
    bag(optional(choice(repeated(m("A"), { max: 3 }), repeated(m("B"), { max: 3 }))), optional(p("P")))
  ),
  grammarCase(
    "move shape",
    bag(
      optional(choice(m("F"), m("T"))),
      optional(choice(repeated(m("Q"), { max: 3 }), repeated(m("S"), { max: 3 }))),
      optional(p("P"))
    )
  ),
  grammarCase("repeat of a two-slot seq", bag(repeated(seq(m("A"), m("B")), { max: 2 }), optional(p("P")))),
  grammarCase("choice in repeat", bag(repeated(choice(m("A"), m("B")), { max: 3 }), optional(p("P")))),
  grammarCase("choice of word or value in repeat", bag(repeated(choice(m("A"), anon()), { max: 2 }), optional(p("P")))),
  grammarCase("repeat in required choice", bag(choice(repeated(m("A"), { max: 2 }), m("B")), optional(p("P")))),
  grammarCase(
    "one repeat spec in two places",
    bag(optional(seq(m("X"), sharedRepeat)), optional(seq(m("Y"), sharedRepeat)))
  ),
  grammarCase(
    "nested bag",
    bag(optional(bag(optional(choice(repeated(m("A")), repeated(m("B")))), optional(m("X")))), optional(p("P")))
  ),
  grammarCase("repeat with min 1", bag(repeated(m("A"), { min: 1, max: 2 }), optional(p("P")))),
  grammarCase("repeat with min 2", bag(repeated(m("A"), { min: 2, max: 3 }), optional(p("P")))),
  grammarCase("repeat with min 0 as an item", bag(repeated(m("A"), { max: 2 }), optional(p("P")))),
  grammarCase("seq with a repeat in bag", bag(seq(m("X"), repeated(m("Y"))), optional(p("P")))),
  grammarCase("optional in seq in bag", bag(seq(m("X"), optional(m("A"))), optional(p("P")))),
  grammarCase(
    "optional repeat in seq in bag",
    bag(seq(m("X"), optional(repeated(m("A"), { max: 2 }))), optional(p("P")))
  ),
  grammarCase(
    "two repeats in one seq item",
    bag(seq(repeated(m("A"), { max: 2 }), repeated(m("B"), { max: 2 })), optional(p("P")))
  ),
  grammarCase(
    "repeat in a repeat",
    bag(repeated(seq(m("X"), repeated(m("A"), { max: 2 })), { max: 2 }), optional(p("P")))
  ),
  grammarCase("repeated bare value", bag(repeated(anon(), { max: 2 }), optional(p("P")))),
  grammarCase("optional bare value", bag(optional(anon()), optional(p("P")))),
  grammarCase("top-level seq with a repeat", seq(m("X"), repeated(m("A"), { max: 2 }), optional(p("P")))),
  grammarCase("top-level choice of seqs", choice(seq(m("A"), m("B")), seq(m("A"), m("X")))),
  grammarCase("bag in a seq", seq(m("X"), bag(optional(m("A")), optional(m("B"))))),
  grammarCase(
    "repeat beside a seq sharing its first word",
    bag(repeated(m("A"), { max: 2 }), optional(seq(m("A"), m("B"))))
  ),
  grammarCase(
    "choice of repeats after a word in a seq",
    bag(seq(m("X"), optional(choice(repeated(m("A")), repeated(m("B"))))), optional(p("P")))
  ),
  // Named specs and the conditionals that name them (B9).
  grammarCase(
    "conditional on a named choice of repeats",
    bag(
      optional(named("speed", choice(repeated(m("Q"), { max: 3 }), repeated(m("S"), { max: 3 })))),
      optional(conditional("speed", optional(p("P"))))
    )
  ),
  grammarCase(
    "conditional on a named bare value that may be absent",
    bag(
      seq(m("X"), named("value", param("anon.number", { anonymous: true, required: false }))),
      optional(conditional("value", m("B"), m("Y")))
    )
  ),
  // A `min` that waits for the call's end beside an alternative that needs the same word.
  grammarCase(
    "choice of a min-2 repeat or a seq",
    bag(choice(repeated(m("A"), { min: 2, max: 3 }), seq(m("A"), m("B"))), optional(p("P")))
  ),
  grammarCase(
    "optional min-2 repeat beside an optional seq",
    bag(optional(repeated(m("A"), { min: 2, max: 3 })), optional(seq(m("A"), m("B"))))
  ),
  // How far an incomplete match consumes.
  grammarCase("top-level seq with a min-2 repeat", seq(m("X"), repeated(m("A"), { min: 2, max: 3 }), optional(p("P")))),
  grammarCase("required bag in an optional", bag(optional(bag(m("A"), m("B"))), optional(p("P")))),
  grammarCase("required bag as an item", bag(bag(m("A"), m("B")), optional(p("P")))),
  // Three levels of nesting.
  grammarCase(
    "repeat in a choice in a seq in a bag",
    bag(seq(m("X"), choice(repeated(m("A"), { max: 2 }), m("B"))), optional(p("P")))
  ),
  grammarCase(
    "bag in a bag in a bag",
    bag(optional(bag(optional(bag(optional(m("A")), optional(m("B")))), optional(m("X")))), optional(p("P")))
  ),
  grammarCase(
    "optional seq holding a repeat with min 1",
    bag(optional(seq(m("X"), repeated(m("A"), { min: 1, max: 2 }))), optional(p("P")))
  ),
  grammarCase(
    "two repeats around a word in an optional seq",
    bag(optional(seq(repeated(m("A"), { max: 2 }), m("X"), repeated(m("B"), { max: 2 }))), optional(p("P")))
  ),
  grammarCase(
    "choice of seqs, one holding a repeat",
    bag(choice(seq(m("A"), m("B")), seq(m("X"), repeated(m("A"), { max: 2 }))), optional(p("P")))
  ),
  grammarCase(
    "repeat of a choice of seqs",
    bag(repeated(choice(seq(m("A"), m("B")), m("X")), { max: 2 }), optional(p("P")))
  ),
  grammarCase(
    "bag with a repeat in an optional seq",
    bag(optional(seq(m("X"), bag(repeated(m("A"), { max: 2 }), optional(m("B"))))), optional(p("P")))
  ),
  grammarCase(
    "choice in a repeat in a seq in a bag",
    bag(seq(m("X"), repeated(choice(m("A"), m("B")), { max: 2 })), optional(p("P")))
  ),
  grammarCase(
    "optional in a seq in a choice in a repeat",
    bag(repeated(choice(seq(m("A"), optional(m("B"))), m("X")), { max: 2 }), optional(p("P")))
  ),
  grammarCase(
    "min-2 repeat in a nested bag",
    bag(optional(bag(repeated(m("A"), { min: 2, max: 3 }), optional(m("B")))), optional(p("P")))
  ),
  grammarCase(
    "optional repeat in a seq in a choice",
    bag(optional(choice(seq(optional(repeated(m("A"), { max: 2 })), m("B")), m("X"))), optional(p("P")))
  ),
  grammarCase("bag in a repeat", bag(repeated(bag(m("A"), optional(m("B"))), { max: 2 }), optional(p("P")))),
  grammarCase(
    "three items with repeats sharing a word",
    bag(
      optional(repeated(m("A"), { max: 2 })),
      optional(repeated(m("B"), { max: 2 })),
      optional(seq(m("X"), repeated(m("A"), { max: 2 })))
    )
  ),
  grammarCase("repeated parameter", bag(repeated(p("P"), { max: 2 }), optional(m("A")))),
  grammarCase(
    "bag with a min-1 repeat in a top-level seq",
    seq(m("X"), bag(repeated(m("A"), { min: 1, max: 2 }), optional(m("B"))))
  ),
  grammarCase(
    "choice of a repeat or a seq of a word and a repeat",
    bag(optional(choice(repeated(m("A"), { max: 2 }), seq(m("B"), repeated(m("A"), { max: 2 })))), optional(p("P")))
  ),
  grammarCase(
    "repeat in a seq in a repeat in a bag item",
    bag(optional(seq(m("X"), repeated(seq(m("A"), repeated(m("B"), { max: 2 })), { max: 2 }))), optional(p("P")))
  ),
  // A nested bag's items continue one after another within one continuation of the outer item.
  grammarCase(
    "nested bag continued item by item",
    bag(optional(bag(optional(repeated(m("A"), { max: 3 })), optional(repeated(m("B"), { max: 3 })))), optional(m("X")))
  ),
  // A name recorded inside a repetition is seen by that repetition alone.
  grammarCase(
    "conditional in a repetition on a named option",
    repeated(seq(choice(named("n", m("A")), m("B")), optional(conditional("n", m("Q")))), { max: 3 })
  ),
  grammarCase(
    "conditional in a repetition on a named option, in a bag",
    bag(
      repeated(seq(choice(named("n", m("A")), m("B")), optional(conditional("n", m("Q")))), { max: 3 }),
      optional(p("P"))
    )
  ),
  grammarCase(
    "conditional after a repeat on its named item",
    seq(repeated(named("n", m("A")), { max: 2 }), optional(conditional("n", m("Q"))), optional(m("X")))
  ),
  // An incomplete bag on the spine ends what the call consumes.
  grammarCase("bag before an optional in a top-level seq", seq(m("X"), bag(m("A"), m("B")), optional(p("P")))),
  grammarCase(
    "bag before an optional in a conditional branch",
    seq(named("x", m("X")), conditional("x", seq(bag(m("A"), m("B")), optional(p("P")))))
  ),
  // A first match that meets its `min` beside an alternative that leaves a later word to another item.
  grammarCase(
    "optional choice of a min-2 repeat or its word",
    bag(optional(choice(repeated(m("A"), { min: 2, max: 3 }), m("A"))), optional(m("X")))
  ),
  grammarCase(
    "min-2 repeat beside a max-1 repeat of its word",
    bag(optional(repeated(m("A"), { min: 2, max: 2 })), optional(repeated(m("A"), { max: 1 })), optional(m("X")))
  ),
  grammarCase(
    "min-2 repeat beside an optional of its word",
    bag(repeated(m("A"), { min: 2, max: 3 }), optional(m("A")), optional(m("X")))
  ),
];

/**
 * Every completeness mismatch the exhaustive comparison finds, grouped by
 * cause. An entry reads `<case> | <kind> | <sequence>` and names the shortest
 * sequence of a mismatch: its extensions are not listed. The list is exact: a
 * mismatch it does not hold fails, and so does an entry no mismatch matches.
 */
const KNOWN_INCOMPLETENESS: readonly { why: string; entries: readonly string[] }[] = [
  {
    why: "A bag item's repeat takes every word it accepts, up to its `max`, before a later item is tried, and the bag does not backtrack into an earlier item's match, so a word a later item's first match needs is taken by the repeat. The preference for a match that satisfies its `min` does not help here: the repeat's greedy match satisfies it.",
    entries: [
      "repeat beside a seq sharing its first word | refuses | A B",
      "repeat beside a seq sharing its first word | refuses | A A B",
      "optional min-2 repeat beside an optional seq | stops-early | A A B",
      "optional min-2 repeat beside an optional seq | refuses | A A A B",
    ],
  },
  {
    why: "A choice entered with no tile records its first option that matches empty, so a later continuation reaches only the repeats of that option, where the grammar leaves the option open.",
    entries: [
      "choice of repeats after a word in a seq | stops-early | X P B",
      "choice of repeats after a word in a seq | refuses | X P 1 B",
    ],
  },
  {
    why: "A bag step takes an item, and a choice an option, whose first match meets its `min` before one that leaves a `min` pending. When the match it takes holds the word a pending repeat needed, the repeat's later word cannot raise it to its `min`: the pending repeat either never had a first match, so the later word is its first match and stays below the `min`, or lies in the option the choice did not take. The parser does not go back to take the other item or option.",
    entries: [
      "optional choice of a min-2 repeat or its word | refuses | A X A",
      "min-2 repeat beside a max-1 repeat of its word | refuses | A X A",
      "min-2 repeat beside an optional of its word | refuses | A X A",
    ],
  },
];

// ---- The tests ----

/** The seed of the sample, and the number of sampled sequences per spec: a case's own and its widened one. */
const kSampleSeed = 20261207;
const kSamplesPerCase = 700;
/** The least share of sampled sequences the reference finds legal. */
const kLegalShare = 0.06;

describe("call-spec grammar conformance", () => {
  let services: BrainServices;
  let literal1: BrainTileLiteralDef;
  const tiles = new Map<string, IBrainTileDef>();

  before(() => {
    services = __test__createBrainServices();
    literal1 = new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services);
  });

  /** The tile of a symbol. */
  const tileOf = (symbol: GrammarSymbol): IBrainTileDef => {
    if (symbol.kind === "value") return literal1;
    let tile = tiles.get(symbol.tileId);
    if (!tile) {
      tile =
        symbol.kind === "mod"
          ? new BrainTileModifierDef(`grammar.${symbol.name}`)
          : new BrainTileParameterDef(`grammar.${symbol.name}`, CoreTypeIds.Number);
      tiles.set(symbol.tileId, tile);
    }
    return tile;
  };

  let nextFnId = 4200;
  /** An actuator whose call spec is `spec`. */
  const mkCall = (spec: BrainActionCallSpec): BrainTileActuatorDef => {
    const fnId = nextFnId++;
    const name = `grammar-call-${fnId}`;
    const fn = services.runtime.functions.register(fnId, name, false, { exec: () => VOID_VALUE }, mkCallDef(spec));
    return new BrainTileActuatorDef(name, mkActionDescriptor("actuator", fn));
  };

  /** The slots of the call def an argument spec occupies. */
  const slotLookup =
    (callDef: BrainActionCallDef) =>
    (arg: BrainActionCallArgSpec): number[] =>
      callDef.argSlots
        .toArray()
        .filter((slot) => "argSpec" in slot && slot.argSpec === arg)
        .map((slot) => slot.slotId);

  /** The parser's outcome on `sequence` after the call's tile, in sequence indexes. */
  const parseOutcome = (call: BrainTileActuatorDef, sequence: readonly GrammarSymbol[]): ParserOutcome => {
    const result: ParseResult = parseBrainTiles(
      List.from<IBrainTileDef>([call, ...sequence.map(tileOf)]),
      services.app.localizer
    );
    const expr = result.exprs.get(0);
    if (expr.kind !== "actuator") assert.fail(`expected an actuator, got ${expr.kind}`);
    const fills = [...expr.anons.toArray(), ...expr.parameters.toArray(), ...expr.modifiers.toArray()].map(
      (a) => [a.at - 1, a.slotId] as const
    );
    const covered = new Set<number>();
    for (const d of result.diags.toArray()) {
      for (let i = Math.max(d.span.from, 1); i < d.span.to; i++) covered.add(i - 1);
    }
    return { clean: result.diags.size() === 0, consumed: expr.span.to - 1, fills, covered };
  };

  /** Every mismatch over every case's exhaustive sequences, as allowlist entries. */
  const runExhaustive = (): { entries: string[]; compared: number } => {
    const entries: string[] = [];
    let compared = 0;
    for (const grammar of GRAMMAR_CASES) {
      const call = mkCall(grammar.spec);
      const slotsOf = slotLookup(call.action.callDef);
      const incomplete = new Set<string>();
      for (const sequence of enumerateSequences(grammar.alphabet, grammar.maxLength)) {
        compared++;
        const verdict = referenceVerdict(grammar.spec, sequence);
        const kind = classify(verdict, parseOutcome(call, sequence), sequence.length, slotsOf);
        if (!kind) continue;
        if (SOUNDNESS_KINDS.includes(kind)) {
          entries.push(`${grammar.name} | ${kind} | ${show(sequence)}`);
          continue;
        }
        // A completeness mismatch is listed at its shortest form: an extension
        // of a sequence that already mismatches is not listed again.
        const prefixes = sequence.map((_, end) => show(sequence.slice(0, end)));
        if (!prefixes.some((prefix) => incomplete.has(prefix))) {
          entries.push(`${grammar.name} | ${kind} | ${show(sequence)}`);
        }
        incomplete.add(show(sequence));
      }
    }
    return { entries, compared };
  };

  test("the parser agrees with the reference on every generated sequence, but for the listed incompleteness", () => {
    const { entries, compared } = runExhaustive();
    assert.ok(compared > 0);
    const unsound = entries.filter((entry) => SOUNDNESS_KINDS.some((kind) => entry.includes(` | ${kind} | `)));
    assert.deepEqual(unsound, [], "the parser accepts or consumes only what the grammar allows");
    const allowed = KNOWN_INCOMPLETENESS.flatMap((group) => group.entries);
    assert.deepEqual(diffAllowlist(entries, allowed), { unlisted: [], stale: [] });
  });

  test("the parser is sound on a seeded sample of longer sequences, a fair share of them legal", () => {
    const unsound: string[] = [];
    let compared = 0;
    let legal = 0;
    for (const [k, grammar] of GRAMMAR_CASES.entries()) {
      const wide = widened(grammar.spec);
      const specs = wide ? [grammar.spec, wide] : [grammar.spec];
      for (const [w, spec] of specs.entries()) {
        const call = mkCall(spec);
        const slotsOf = slotLookup(call.action.callDef);
        const label = w === 0 ? grammar.name : `${grammar.name} (widened)`;
        for (const sequence of sampleSequences(spec, grammar.alphabet, kSampleSeed + 2 * k + w, kSamplesPerCase)) {
          compared++;
          const verdict = referenceVerdict(spec, sequence);
          if (verdict.legal) legal++;
          const kind = classify(verdict, parseOutcome(call, sequence), sequence.length, slotsOf);
          if (kind && SOUNDNESS_KINDS.includes(kind)) unsound.push(`${label} | ${kind} | ${show(sequence)}`);
        }
      }
    }
    assert.deepEqual(unsound, [], "the parser accepts or consumes only what the grammar allows");
    assert.ok(compared >= GRAMMAR_CASES.length * kSamplesPerCase * 0.9, `${compared} sequences sampled`);
    assert.ok(legal >= compared * kLegalShare, `${legal} of ${compared} sampled sequences are legal`);
  });

  describe("the suite's mechanics", () => {
    const grammarNamed = (name: string): GrammarCase => GRAMMAR_CASES.find((c) => c.name === name)!;
    /** The symbols of the case named `name`, written as their names separated by spaces. */
    const symbols = (grammar: GrammarCase, text: string): GrammarSymbol[] =>
      text === "" ? [] : text.split(" ").map((name) => grammar.alphabet.find((s) => s.name === name)!);
    const verdictOf = (name: string, text: string): GrammarVerdict =>
      referenceVerdict(grammarNamed(name).spec, symbols(grammarNamed(name), text));

    test("the reference rejects the other option after a choice's first match", () => {
      assert.deepEqual(verdictOf("speed choice of repeats", "B A"), { legal: false, firstUnconsumed: 1 });
    });

    test("the reference rejects a repetition past max and accepts a continuation", () => {
      assert.deepEqual(verdictOf("speed choice of repeats", "A A A A"), { legal: false, firstUnconsumed: 3 });
      const verdict = verdictOf("speed choice of repeats", "A P 1 A");
      assert.ok(verdict.legal);
      assert.deepEqual(
        verdict.bindings.map((b) => b.fills.map(([at]) => at)),
        [[0, 1, 3]]
      );
    });

    test("the reference reports an unmet min in a bag as consuming every tile", () => {
      assert.deepEqual(verdictOf("repeat with min 2", "A"), { legal: false, firstUnconsumed: 1 });
    });

    test("the reference does not continue an item right after its own match", () => {
      // `seq(repeated(A), repeated(B))` holds its order: A after B continues
      // the item right after its own first match, which B2 forbids.
      assert.deepEqual(verdictOf("two repeats in one seq item", "B A"), { legal: false, firstUnconsumed: 1 });
      assert.deepEqual(verdictOf("two repeats in one seq item", "A B A B"), { legal: false, firstUnconsumed: 2 });
      assert.ok(verdictOf("two repeats in one seq item", "A B P 1 A").legal);
      assert.ok(verdictOf("two repeats in one seq item", "A P 1 B").legal);
    });

    test("the reference opens a conditional only on a named spec that consumed a tile", () => {
      assert.deepEqual(verdictOf("conditional on a named choice of repeats", "P 1"), {
        legal: false,
        firstUnconsumed: 0,
      });
      assert.ok(verdictOf("conditional on a named choice of repeats", "Q P 1").legal);
      assert.ok(verdictOf("conditional on a named bare value that may be absent", "X Y").legal);
      assert.deepEqual(verdictOf("conditional on a named bare value that may be absent", "X B"), {
        legal: false,
        firstUnconsumed: 1,
      });
    });

    test("an incomplete match consumes along the spine only", () => {
      // The repeat at the gap of a top-level seq holds its repetitions, and
      // nothing after the gap is consumed.
      assert.deepEqual(verdictOf("top-level seq with a min-2 repeat", "X P 1"), { legal: false, firstUnconsumed: 1 });
      assert.deepEqual(verdictOf("top-level seq with a min-2 repeat", "X A P 1"), {
        legal: false,
        firstUnconsumed: 2,
      });
      // An incomplete bag inside an optional does not match.
      assert.deepEqual(verdictOf("required bag in an optional", "A"), { legal: false, firstUnconsumed: 0 });
    });

    test("a clean parse of an illegal sequence is a soundness mismatch", () => {
      const outcome: ParserOutcome = { clean: true, consumed: 2, fills: [], covered: new Set() };
      assert.equal(
        classify({ legal: false, firstUnconsumed: 1 }, outcome, 2, () => []),
        "accepts-illegal"
      );
    });

    test("a refused legal sequence is a completeness mismatch", () => {
      const outcome: ParserOutcome = { clean: false, consumed: 1, fills: [], covered: new Set([1]) };
      assert.equal(
        classify({ legal: true, bindings: [] }, outcome, 2, () => []),
        "refuses"
      );
    });

    test("an unlisted mismatch and a stale entry both surface", () => {
      assert.deepEqual(diffAllowlist(["a | refuses | A"], ["b | refuses | B"]), {
        unlisted: ["a | refuses | A"],
        stale: ["b | refuses | B"],
      });
    });

    test("the sample is fixed by its seed and stays within its lengths", () => {
      const grammar = grammarNamed("move shape");
      const first = sampleSequences(grammar.spec, grammar.alphabet, 7, 50).map(show);
      assert.deepEqual(sampleSequences(grammar.spec, grammar.alphabet, 7, 50).map(show), first);
      assert.equal(new Set(first).size, first.length);
      for (const text of first) {
        const length = text.split(" ").length;
        assert.ok(length >= kSampleMin && length <= kSampleMax, text);
      }
    });
  });
});

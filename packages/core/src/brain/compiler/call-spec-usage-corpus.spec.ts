/**
 * The usage corpus's own expectations -- hand-worked rules over the actions of
 * `__test__usageCorpus` (`@wendoo/core/brain/compiler/__test__`), each worked
 * from `docs/devs/call-spec-matching.md`, not from a run of the parser.
 *
 * "Parsing" checks one call standing alone on its side: which tile fills which
 * argument, and the parse diagnostics up to the first tile the call turns
 * away, as `<code>@<index>` with indexes counted from the first argument tile
 * (the call's own tile is -1). The rules place no tile after a tile the call
 * turns away (N8), so a diagnostic past it is not compared.
 *
 * "Settling" compiles whole rules, parse and type inference, and checks where
 * each bare value ends after type checking and which diagnostics the rule
 * carries, for every kind of value a user places: a literal, a variable, a
 * sensor's result (an inline sensor with no argument, an inline sensor with a
 * modifier of its own), an output tile, a literal with an accessor, an
 * operator expression, a group, a value a registered conversion turns into an
 * option's type, and one no conversion reaches. The expectation is "Typed Bare
 * Values": the option of the value's inferred type, else the first option a
 * conversion reaches, else a mismatch naming every option.
 *
 * Side notation: a word is its corpus word (`toward`); `1`, `"s"` and `yes`
 * are the corpus literals of number, string and boolean; `#T` is the corpus
 * literal of type `T` and `$T` its variable; `@key` is the corpus sensor
 * `corpus.<key>` and `!key` the corpus actuator; `^name` is the output tile `name` of `scan`; `.T.field` is
 * the accessor of `field` on struct `T`; `+`, `<`, `not`, `(` and `)` are
 * core's operators and parentheses. An argument is named by its spec name,
 * else by its word or anonymous tile id less its area, with `#k` for the
 * `k`-th argument of a tile id the spec places more than once.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment, List } from "@wendoo/core";
import {
  type BrainServices,
  CoreControlFlowId,
  type IBrainActionTileDef,
  type IBrainTileDef,
  type ITileCatalog,
  mkAccessorTileId,
  mkControlFlowTileId,
  mkOperatorTileId,
} from "@wendoo/core/brain";
import { ParseDiagCode, parseRule, TypeDiagCode } from "@wendoo/core/brain/compiler";
import {
  type __test__GrammarHarness,
  __test__usageCorpus as corpus,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";
import { BrainTileActuatorDef, BrainTileParameterDef } from "@wendoo/core/brain/tiles";
import {
  type BrainActionCallDef,
  bag,
  CoreOpId,
  CoreTypeIds,
  choice,
  isDeclaredArgSlot,
  mkActionDescriptor,
  mkCallDef,
  mkOutputTileId,
  optional,
  param,
  VOID_VALUE,
} from "@wendoo/core/runtime";

/** An anonymous argument whose tile id spells the type named `type` (`anon.number`). */
const anonOf = (type: string) => param(`anon.${type}`, { anonymous: true });

/** The name of a parse or type diagnostic code. */
const codeName = (code: number): string => ParseDiagCode[code] ?? TypeDiagCode[code] ?? String(code);

/** Per slot of `callDef`, the name the file header gives its argument. */
function slotNames(callDef: BrainActionCallDef): string[] {
  const slots = callDef.argSlots.toArray();
  const short = slots.map((slot) =>
    isDeclaredArgSlot(slot)
      ? slot.argSpec.tileId.slice(slot.argSpec.tileId.indexOf("->") + 2).replace(corpus.prefix, "")
      : ""
  );
  return slots.map((slot, k) => {
    if (!isDeclaredArgSlot(slot)) return `presence ${k}`;
    if (slot.argSpec.name !== undefined) return slot.argSpec.name;
    const same = short.filter((id) => id === short[k]).length;
    return same > 1 ? `${short[k]}#${short.slice(0, k).filter((id) => id === short[k]).length}` : short[k];
  });
}

describe("the usage corpus's hand-worked rules", () => {
  let services: BrainServices;
  let catalog: ITileCatalog;
  let harness: __test__GrammarHarness;

  before(() => {
    const environment = createWendooEnvironment({ modules: [coreModule(), corpus.module()] });
    services = environment.brainServices;
    catalog = services.edit.tiles;
    harness = grammar.createHarness(services);
  });

  /** The tile of one side token (see the file header). */
  function tileOf(token: string): IBrainTileDef {
    const found = ((): IBrainTileDef | undefined => {
      if (token === "1") return corpus.valueTile(catalog, "number", "literal");
      if (token === '"s"') return corpus.valueTile(catalog, "string", "literal");
      if (token === "yes") return corpus.valueTile(catalog, "boolean", "literal");
      if (token.startsWith("#")) return corpus.valueTile(catalog, token.slice(1), "literal");
      if (token.startsWith("$")) return corpus.valueTile(catalog, token.slice(1), "variable");
      if (token.startsWith("@")) return catalog.get(`tile.sensor->${corpus.prefix}${token.slice(1)}`);
      if (token.startsWith("!")) return catalog.get(`tile.actuator->${corpus.prefix}${token.slice(1)}`);
      if (token.startsWith("^")) {
        const type = token === "^found" ? "Piece" : "Offset";
        return catalog.get(mkOutputTileId(corpus.typeIdOf(type), token.slice(1)));
      }
      if (token.startsWith(".")) {
        const [, type, field] = token.split(".");
        return catalog.get(mkAccessorTileId(corpus.typeIdOf(type), field));
      }
      const operators: Record<string, string> = { "+": CoreOpId.Add, "<": CoreOpId.LessThan, not: CoreOpId.Not };
      if (operators[token]) return catalog.get(mkOperatorTileId(operators[token]));
      if (token === "(") return catalog.get(mkControlFlowTileId(CoreControlFlowId.OpenParen));
      if (token === ")") return catalog.get(mkControlFlowTileId(CoreControlFlowId.CloseParen));
      return (
        catalog.get(`tile.modifier->${corpus.prefix}${token}`) ??
        catalog.get(`tile.parameter->${corpus.prefix}${token}`)
      );
    })();
    if (!found) throw new Error(`no tile for the side token ${token}`);
    return found;
  }

  /** The tiles of `side`, tokens separated by spaces. */
  const sideTiles = (side: string): IBrainTileDef[] => (side === "" ? [] : side.split(" ").map(tileOf));

  /** The corpus action `corpus.<key>`. */
  function action(key: string): IBrainActionTileDef {
    const tile =
      catalog.get(`tile.actuator->${corpus.prefix}${key}`) ?? catalog.get(`tile.sensor->${corpus.prefix}${key}`);
    if (!tile) throw new Error(`no corpus action ${key}`);
    return tile as IBrainActionTileDef;
  }

  describe("parsing", () => {
    /** One hand-worked call: its action, argument tiles, fills as `<index>:<argument>`, and diagnostics. */
    type ParseCase = { key: string; side: string; fills: readonly string[]; diags: readonly string[]; why: string };

    /**
     * What the parser makes of `key`'s call on `side`: its fills, and its
     * diagnostics up to the tile `expectedDiags` turns away, the last index
     * it names past the call's own tile (every diagnostic when it names none).
     */
    function parse(key: string, side: string, expectedDiags: readonly string[]) {
      const call = action(key);
      const names = slotNames(call.action.callDef);
      const outcome = harness.parseSide([call, ...sideTiles(side)], 1);
      const parsed = outcome.calls.get(-1);
      assert.ok(parsed, `${key} ${side}: the call is in the parse result`);
      const cut = Math.max(Number.NEGATIVE_INFINITY, ...expectedDiags.map((d) => Number(d.split("@")[1])));
      const diags = outcome.diags
        .filter((d) => cut < 0 || d.from <= cut)
        .map((d) => `${codeName(d.code)}@${d.from}`)
        .sort();
      const fills = [...parsed.fills].sort((a, b) => a[0] - b[0]).map(([at, slot]) => `${at}:${names[slot]}`);
      return { fills, diags };
    }

    const TURNED_WORD = ["UnexpectedExpressionAfterExpression", "UnexpectedTokenKindInExpression"];
    const turnedWord = (at: number): string[] => TURNED_WORD.map((code) => `${code}@${at}`);
    const turnedValue = (at: number): string[] => [`UnexpectedExpressionAfterExpression@${at}`];
    const incomplete = "ActionCallParseFailure@-1";

    const CASES: readonly ParseCase[] = [
      // A one-option choice around a bag of a number and a struct.
      {
        key: "score",
        side: "1 $Seat",
        fills: ["0:anon.number", "1:anon.Seat"],
        diags: [],
        why: "each value goes to the anonymous argument of its own type",
      },
      { key: "score", side: "$Seat 1", fills: ["0:anon.Seat", "1:anon.number"], diags: [], why: "in either order" },
      {
        key: "score",
        side: "$Seat .Seat.rank",
        fills: ["0:anon.number"],
        diags: [],
        why: "the accessor extends the value (W2); the compound value has no type at parse and takes the first anonymous argument",
      },
      {
        key: "score",
        side: "1 1",
        fills: ["0:anon.number"],
        diags: turnedValue(1),
        why: "a second number never fills the struct argument: an argument of the choice takes its type",
      },
      {
        key: "score",
        side: "$Seat $Seat",
        fills: ["0:anon.Seat"],
        diags: turnedValue(1),
        why: "likewise a second struct",
      },
      // A one-option choice around a bag of two words and three struct values.
      {
        key: "finish",
        side: "$Chime win $Flash",
        fills: ["0:anon.Chime", "1:win", "2:anon.Flash"],
        diags: [],
        why: "each value by type, the word by its own item",
      },
      {
        key: "finish",
        side: "$Flash $Seat lose",
        fills: ["0:anon.Flash", "1:anon.Seat", "2:lose"],
        diags: [],
        why: "any order",
      },
      {
        key: "finish",
        side: "lose $Seat $Flash $Chime",
        fills: ["0:lose", "1:anon.Seat", "2:anon.Flash", "3:anon.Chime"],
        diags: [],
        why: "every item once",
      },
      {
        key: "finish",
        side: "win lose",
        fills: ["0:win"],
        diags: turnedWord(1),
        why: "the word choice keeps the option its first match took (B2)",
      },
      {
        key: "finish",
        side: "$Flash $Flash",
        fills: ["0:anon.Flash"],
        diags: turnedValue(1),
        why: "one argument per type",
      },
      {
        key: "finish",
        side: "$Chime $Chime",
        fills: ["0:anon.Chime"],
        diags: turnedValue(1),
        why: "one argument per type",
      },
      {
        key: "finish",
        side: "$Seat $Seat",
        fills: ["0:anon.Seat"],
        diags: turnedValue(1),
        why: "one argument per type",
      },
      // A one-option choice around a bag of two struct values and a duration.
      {
        key: "burst",
        side: "$Piece $Piece",
        fills: ["0:anon.Piece"],
        diags: turnedValue(1),
        why: "a second Piece is refused: one argument per type",
      },
      {
        key: "burst",
        side: "$Flash duration 1 $Piece",
        fills: ["0:anon.Flash", "1:duration", "3:anon.Piece"],
        diags: [],
        why: "each value by type around the parameter",
      },
      // Movement.
      { key: "glide", side: "", fills: [], diags: [], why: "every item matches with no tile (B8)" },
      {
        key: "glide",
        side: "$Offset",
        fills: ["0:anon.Offset#2"],
        diags: [],
        why: "with neither word recorded both conditionals match with no tile, so the plain optional value takes it",
      },
      {
        key: "glide",
        side: "toward $Offset",
        fills: ["0:toward", "1:anon.Offset#0"],
        diags: [],
        why: "`toward` recorded, the first conditional's `then` is the first item that takes the value (O2)",
      },
      {
        key: "glide",
        side: "$Offset toward $Offset",
        fills: ["0:anon.Offset#2", "1:toward", "2:anon.Offset#0"],
        diags: [],
        why: "the first value comes before the word, the second after it",
      },
      {
        key: "glide",
        side: "away $Offset",
        fills: ["0:away", "1:anon.Offset#1"],
        diags: [],
        why: "the first conditional's `else` is the second, whose `then` holds once `away` is recorded",
      },
      {
        key: "glide",
        side: "toward away $Offset",
        fills: ["0:toward", "1:away", "2:anon.Offset#0"],
        diags: [],
        why: "with both words `toward` decides",
      },
      {
        key: "glide",
        side: "away toward $Piece",
        fills: ["0:away", "1:toward", "2:anon.Piece#0"],
        diags: [],
        why: "in either order of the words; the value's type picks its option",
      },
      { key: "glide", side: "slowly", fills: ["0:slowly"], diags: [], why: "one rate word" },
      {
        key: "glide",
        side: "slowly slowly slowly",
        fills: ["0:slowly", "1:slowly", "2:slowly"],
        diags: [],
        why: "up to the repeat's `max`",
      },
      {
        key: "glide",
        side: "slowly slowly slowly slowly",
        fills: ["0:slowly", "1:slowly", "2:slowly"],
        diags: turnedWord(3),
        why: "a tile beyond `max` is not consumed (B4)",
      },
      {
        key: "glide",
        side: "slowly speed 1",
        fills: ["0:slowly"],
        diags: turnedWord(1),
        why: "the choice keeps the rate option; the speed parameter is in another option (B2)",
      },
      ...["up", "down", "left", "right", "wander"].map((word) => ({
        key: "glide",
        side: word,
        fills: [`0:${word}`],
        diags: [],
        why: "each direction word by its own item",
      })),
      // A one-option choice around a bag of a choice of structs, a number, and words.
      {
        key: "place",
        side: "1 $Piece",
        fills: ["0:anon.number", "1:anon.Piece"],
        diags: [],
        why: "the number never fills a struct option: the wrapper's number argument takes its type",
      },
      { key: "place", side: "$Piece 1", fills: ["0:anon.Piece", "1:anon.number"], diags: [], why: "in either order" },
      // A repeated picture value continued after another item.
      {
        key: "show",
        side: "$Glyph duration 1 $Glyph",
        fills: ["0:image", "1:duration", "3:image"],
        diags: [],
        why: "the repeat continues after the parameter's value (B2)",
      },
      {
        key: "show",
        side: "$Glyph immediately $Glyph",
        fills: ["0:image", "1:immediately", "2:image"],
        diags: [],
        why: "the repeat continues after a modifier (B2)",
      },
      {
        key: "show",
        side: "duration 1 $Glyph $Glyph",
        fills: ["0:duration", "2:image", "3:image"],
        diags: [],
        why: "a first match after the parameter's value takes every picture it can",
      },
      // The four-type value.
      ...["1:number", '"s":string', "yes:boolean", "#buffer:buffer"].map((pair) => {
        const [token, type] = pair.split(":");
        return {
          key: "send",
          side: token,
          fills: [`0:anon.${type}`],
          diags: [],
          why: "a literal goes to its own type",
        };
      }),
      // A conditional item whose `then` is a parameter declared not required.
      {
        key: "recite",
        side: 'text "s"',
        fills: ["0:text"],
        diags: [],
        why: "no volume: the `else` repeat matches empty",
      },
      {
        key: "recite",
        side: 'text "s" echo 1',
        fills: ["0:text"],
        diags: turnedWord(2),
        why: "no volume: `echo` lies in the `then` branch the condition does not pick",
      },
      {
        key: "recite",
        side: 'text "s" again again',
        fills: ["0:text", "2:again", "3:again"],
        diags: [],
        why: "no volume: the `else` repeat",
      },
      {
        key: "recite",
        side: 'text "s" loudly',
        fills: ["0:text", "2:loudly"],
        diags: [],
        why: "volume: the `then` parameter declared not required matches with no tile (B8)",
      },
      {
        key: "recite",
        side: 'text "s" loudly echo 1',
        fills: ["0:text", "2:loudly", "3:echo"],
        diags: [],
        why: "volume: the `then` parameter",
      },
      {
        key: "recite",
        side: 'text "s" softly again',
        fills: ["0:text", "2:softly"],
        diags: turnedWord(3),
        why: "volume: `again` lies in the `else` branch the condition does not pick",
      },
      { key: "recite", side: "loudly", fills: ["0:loudly"], diags: [incomplete], why: "the required text is missing" },
      // One parameter tile in two named slots.
      {
        key: "travel",
        side: "place $Spot",
        fills: [],
        diags: [incomplete, ...turnedWord(0)],
        why: "the seq is a bag item, not on the spine: with its second slot missing it has no first match, so the call consumes nothing",
      },
      {
        key: "travel",
        side: "place $Spot place $Spot",
        fills: ["0:from", "2:to"],
        diags: [],
        why: "both slots in order",
      },
      // Required values at the top level.
      { key: "take-number", side: "", fills: [], diags: [incomplete], why: "the required bare value is missing" },
      {
        key: "wait",
        side: "1",
        fills: ["0:value"],
        diags: [incomplete],
        why: "a parameter with a default, outside every optional and with `required` undeclared, is required",
      },
      { key: "wait", side: "1 ticks 1", fills: ["0:value", "1:ticks"], diags: [], why: "both required arguments" },
      {
        key: "collect",
        side: '1 "s" $Spot',
        fills: ["0:value", "1:value", "2:value"],
        diags: [],
        why: "the untyped repeated value takes every type",
      },
      // One or more of a modifier and a parameter declared not required.
      { key: "chant", side: "", fills: [], diags: [incomplete], why: "the repeat's `min` of 1 is unmet" },
      {
        key: "chant",
        side: "loudly",
        fills: ["0:loudly"],
        diags: [],
        why: "the parameter declared not required stays empty",
      },
      {
        key: "chant",
        side: "loudly loudly pitch 1 times 1",
        fills: ["0:loudly", "1:loudly", "2:pitch", "4:times"],
        diags: [],
        why: "every item",
      },
      {
        key: "chant",
        side: "pitch 1",
        fills: ["0:pitch"],
        diags: [incomplete],
        why: "the repeat's `min` of 1 is unmet",
      },
      // A conditional naming a choice.
      { key: "dash", side: "", fills: [], diags: [incomplete], why: "no speed: the `else` bag needs `near`" },
      { key: "dash", side: "near", fills: ["0:near"], diags: [], why: "no speed: the `else` bag" },
      { key: "dash", side: "slowly far", fills: ["0:slowly", "1:far"], diags: [], why: "speed: the `then` seq" },
      {
        key: "dash",
        side: "slowly",
        fills: ["0:slowly"],
        diags: [incomplete],
        why: "speed: the `then` seq needs `far`",
      },
      {
        key: "dash",
        side: "slowly near",
        fills: ["0:slowly"],
        diags: [incomplete, ...turnedWord(1)],
        why: "speed: `near` lies in the `else` branch, and `far` is missing",
      },
      {
        key: "dash",
        side: "near slowly far",
        fills: ["0:near", "1:slowly"],
        diags: turnedWord(2),
        why: "the conditional took its `else` with `near` and keeps it",
      },
      {
        key: "dash",
        side: "speed 1 far",
        fills: ["0:speed", "2:far"],
        diags: [],
        why: "the speed parameter fills the named choice too, recording its name",
      },
    ];

    for (const c of CASES) {
      test(`${c.key} ${c.side || "(no argument)"}: ${c.why}`, () => {
        const { fills, diags } = parse(c.key, c.side, c.diags);
        assert.deepEqual({ fills, diags }, { fills: [...c.fills], diags: [...c.diags].sort() });
      });
    }
  });

  describe("settling", () => {
    /** The type name a type id spells between its angle brackets (`struct:<Spot>` -> `Spot`). */
    const typeName = (typeId: string): string => typeId.slice(typeId.indexOf("<") + 1, typeId.lastIndexOf(">"));

    /**
     * Compiles the rule `WHEN when DO doSide` and returns, for the call that
     * heads `doSide` (or `when` when `doSide` is empty), the argument each bare
     * value ends in after type checking, in placement order, and every
     * diagnostic of the rule: a parse code by name, `DataTypeConverted>T` for a
     * conversion to `T`, and `DataTypeMismatch>T|U|...` naming the types the
     * mismatch expected.
     */
    function settle(when: string, doSide: string) {
      const result = parseRule(
        List.from(sideTiles(when)),
        List.from(sideTiles(doSide)),
        List.from([catalog]),
        services.shared.conversions,
        services.runtime.types,
        services.app.localizer
      );
      const expr = (doSide !== "" ? result.doParseResult : result.whenParseResult).exprs.get(0) as unknown as {
        kind: string;
        tileDef: IBrainActionTileDef;
        anons: List<{ at: number; slotId: number }>;
      };
      assert.ok(expr.kind === "actuator" || expr.kind === "sensor", `${when} | ${doSide}: a call heads the side`);
      const names = slotNames(expr.tileDef.action.callDef);
      const anons = expr.anons
        .toArray()
        .sort((a, b) => a.at - b.at)
        .map((a) => names[a.slotId]);
      const diags = [
        ...result.parseResult.diags.toArray().map((d) => codeName(d.code)),
        ...result.typeInfo.diags.toArray().map((d) => {
          const params = d.params as { expectedTypeIds?: List<string> } | undefined;
          const expected = params?.expectedTypeIds?.toArray().map(typeName).join("|");
          return expected === undefined ? codeName(d.code) : `${codeName(d.code)}>${expected}`;
        }),
      ].sort();
      return { anons, diags };
    }

    /**
     * The conversions a value of each type has to the corpus's option types,
     * as the environment registers them: core's among number, string and
     * boolean, the enum's to string, and the corpus's `Spot` -> `buffer`.
     */
    const kConversions: Record<string, readonly string[]> = {
      number: ["string", "boolean"],
      string: ["number", "boolean"],
      boolean: ["number", "string"],
      Phase: ["string"],
      Spot: ["buffer"],
    };

    /**
     * Where "Typed Bare Values" settles a value of type `type` among
     * `options` (argument name and type, in declaration order): the option of
     * its type; else the first a conversion reaches, with `DataTypeConverted`;
     * else a mismatch naming every option, the value left in the first.
     */
    function byRule(options: readonly (readonly [string, string])[], type: string) {
      const exact = options.find(([, t]) => t === type);
      if (exact) return { anons: [exact[0]], diags: [] as string[] };
      const converted = options.find(([, t]) => kConversions[type]?.includes(t));
      if (converted) return { anons: [converted[0]], diags: [`DataTypeConverted>${converted[1]}`] };
      return { anons: [options[0][0]], diags: [`DataTypeMismatch>${options.map(([, t]) => t).join("|")}`] };
    }

    /**
     * One shape under the rule: the call's tiles before the value, the side it
     * heads, and its anonymous options in declaration order. `innerChoice`
     * and `mismatchTypes` state where the compiled rule departs from `byRule`
     * on this shape, each with its reason; both are departures of type
     * checking from "Typed Bare Values".
     */
    type Shape = {
      name: string;
      head: string;
      side: "when" | "do";
      options: readonly (readonly [string, string])[];
      innerChoice?: { options: readonly (readonly [string, string])[]; why: string };
      mismatchTypes?: { types: readonly string[]; why: string };
    };

    const SHAPES: readonly Shape[] = [
      {
        name: "four-type value",
        head: "!send",
        side: "do",
        options: [
          ["anon.number", "number"],
          ["anon.string", "string"],
          ["anon.boolean", "boolean"],
          ["anon.buffer", "buffer"],
        ],
      },
      {
        name: "sensor choice of three structs",
        head: "@nearest",
        side: "when",
        options: [
          ["anon.Glyph", "Glyph"],
          ["anon.Piece", "Piece"],
          ["anon.Plan", "Plan"],
        ],
      },
      {
        name: "one-option choice around structs and a number",
        head: "!place",
        side: "do",
        options: [
          ["anon.Glyph", "Glyph"],
          ["anon.Piece", "Piece"],
          ["anon.Plan", "Plan"],
          ["anon.number", "number"],
        ],
        innerChoice: {
          options: [
            ["anon.Glyph", "Glyph"],
            ["anon.Piece", "Piece"],
            ["anon.Plan", "Plan"],
          ],
          why:
            "the parser gives a value whose type it does not know, or whose type no argument takes, to the first " +
            "anonymous argument in declaration order, which lies in the inner choice of three structs; type checking " +
            "settles a value only among the options of the innermost choice holding its argument, so it never moves " +
            "the value to the wrapper's number argument: a compound number, or a string a conversion would turn " +
            "into a number, is a mismatch naming the three structs alone",
        },
      },
      {
        name: "one-option choice around a number and a struct",
        head: "!score",
        side: "do",
        options: [
          ["anon.number", "number"],
          ["anon.Seat", "Seat"],
        ],
      },
      {
        name: "one-option choice around three structs",
        head: "!finish",
        side: "do",
        options: [
          ["anon.Seat", "Seat"],
          ["anon.Flash", "Flash"],
          ["anon.Chime", "Chime"],
        ],
      },
      {
        name: "one-option choice around two structs and a duration",
        head: "!burst",
        side: "do",
        options: [
          ["anon.Piece", "Piece"],
          ["anon.Flash", "Flash"],
        ],
        mismatchTypes: {
          types: ["Piece", "Flash", "number"],
          why:
            "a mismatch names the type of every argument of the choice holding the value, the duration " +
            "parameter's number among them, though no bare value fills that parameter",
        },
      },
      {
        name: "one-option choice around a choice of two structs",
        head: "!play",
        side: "do",
        options: [
          ["anon.Chime", "Chime"],
          ["anon.Melody", "Melody"],
        ],
      },
      {
        name: "movement toward a target",
        head: "!glide toward",
        side: "do",
        options: [
          ["anon.Offset#0", "Offset"],
          ["anon.Piece#0", "Piece"],
        ],
      },
      {
        name: "movement away from a target",
        head: "!glide away",
        side: "do",
        options: [
          ["anon.Offset#1", "Offset"],
          ["anon.Piece#1", "Piece"],
        ],
      },
    ];

    /** The kinds of value a user places: the tiles of one, its inferred type, whether it needs `scan` in the rule. */
    const VALUES: readonly {
      kind: string;
      tiles: string;
      type: string;
      scan?: true;
      arithmeticOnly?: true;
      whenOnlyTile?: true;
    }[] = [
      { kind: "number literal", tiles: "1", type: "number" },
      { kind: "string literal", tiles: '"s"', type: "string" },
      { kind: "boolean literal", tiles: "yes", type: "boolean" },
      { kind: "buffer literal", tiles: "#buffer", type: "buffer" },
      { kind: "enum literal", tiles: "#Phase", type: "Phase" },
      ...["Spot", "Offset", "Piece", "Seat", "Glyph", "Plan", "Flash", "Chime", "Melody"].flatMap((type) => [
        { kind: `${type} literal`, tiles: `#${type}`, type },
        { kind: `${type} variable`, tiles: `$${type}`, type },
      ]),
      { kind: "inline sensor with no argument", tiles: "@self", type: "Piece" },
      { kind: "inline sensor with its own modifier", tiles: "@stick raw", type: "Spot" },
      { kind: "output tile", tiles: "^gap", type: "Offset", scan: true },
      { kind: "output tile", tiles: "^found", type: "Piece", scan: true },
      { kind: "literal with an accessor", tiles: "#Spot .Spot.x", type: "number" },
      { kind: "sensor result with an accessor", tiles: "@self .Piece.owner", type: "Seat" },
      { kind: "sensor result with a struct accessor", tiles: "@self .Piece.at", type: "Offset" },
      { kind: "arithmetic", tiles: "1 + 1", type: "number", arithmeticOnly: true },
      { kind: "string built with +", tiles: '"s" + "s"', type: "string", arithmeticOnly: true },
      { kind: "comparison", tiles: "1 < 1", type: "boolean", whenOnlyTile: true },
      { kind: "not", tiles: "not yes", type: "boolean" },
      { kind: "group around a variable", tiles: "( $Piece )", type: "Piece" },
      { kind: "group around a variable", tiles: "( $Spot )", type: "Spot" },
      { kind: "group around arithmetic", tiles: "( 1 + 1 )", type: "number" },
    ];

    /** Whether the parser knows the type of `tiles` before inference: a literal, a variable, a sensor call, an output tile, or a group around one. */
    const typedAtParse = (tiles: string): boolean => !/[+<.]|not/.test(tiles.replace(/^\( | \)$/g, ""));

    /** What the compiled rule gives `value` on `shape`: `byRule`, but where the shape states a departure. */
    function expectedOn(shape: Shape, value: (typeof VALUES)[number]) {
      const inner = shape.innerChoice;
      const outerOnly = shape.options.filter(([name]) => !inner?.options.some(([n]) => n === name));
      const parsedOuter = typedAtParse(value.tiles) && outerOnly.some(([, type]) => type === value.type);
      const settled = inner && !parsedOuter ? byRule(inner.options, value.type) : byRule(shape.options, value.type);
      const diags = settled.diags.map((d) =>
        shape.mismatchTypes && d.startsWith("DataTypeMismatch>")
          ? `DataTypeMismatch>${shape.mismatchTypes.types.join("|")}`
          : d
      );
      // Core places comparison tiles on the WHEN side only.
      return { anons: settled.anons, diags: value.whenOnlyTile ? [...diags, "TilePlacementSideMismatch"] : diags };
    }

    for (const shape of SHAPES) {
      for (const value of VALUES) {
        // On the WHEN side the value is a sensor's argument value, which takes
        // arithmetic only (N9), and an output tile needs `scan` heading the
        // WHEN side, which the shape's own sensor heads there: those kinds are
        // placed on DO shapes only.
        if (shape.side === "when" && (value.scan || (!value.arithmeticOnly && /[<]|not/.test(value.tiles)))) continue;
        const id = `${shape.head} ${value.tiles}`;
        test(`${shape.name}: ${value.kind} (${value.tiles}) settles by type${shape.innerChoice || shape.mismatchTypes ? ", as the shape's departure states" : ""}`, () => {
          const when = shape.side === "when" ? id : value.scan ? "@scan" : "";
          const doSide = shape.side === "do" ? id : "";
          const expected = expectedOn(shape, value);
          assert.deepEqual(settle(when, doSide), { anons: [...expected.anons], diags: [...expected.diags].sort() });
        });
      }
    }

    /** Rules with more than one value, or whose order matters, each with what the compiled rule gets. */
    const MANY: readonly { side: string; anons: readonly string[]; diags: readonly string[]; why: string }[] = [
      {
        side: "!score @self .Piece.owner 1 + 1",
        anons: ["anon.Seat", "anon.number"],
        diags: [],
        why: "two values of no type at parse fill the anonymous arguments in declaration order, and type checking moves each to the argument of its type",
      },
      {
        side: "!score 1 + 1 @self .Piece.owner",
        anons: ["anon.number", "anon.Seat"],
        diags: [],
        why: "in the other order the parser's slots are already the arguments of their types",
      },
      {
        side: "!score 1 + 1 1 + 1",
        anons: ["anon.number", "anon.number"],
        diags: [],
        why: "the parser gives the second number the struct argument, and type checking moves it to the number argument the first already fills: two values end in one argument, with no diagnostic (a departure of type checking from the rules)",
      },
      {
        side: "!place $Piece 1 + 1",
        anons: ["anon.Piece", "anon.number"],
        diags: [],
        why: "the struct takes its option of the inner choice, so the compound number takes the next free anonymous argument, the wrapper's number",
      },
      {
        side: "!place 1 + 1 $Piece",
        anons: ["anon.Glyph"],
        diags: ["DataTypeMismatch>Glyph|Piece|Plan", "UnexpectedExpressionAfterExpression"],
        why: "in the other order the compound number takes the inner choice's first option, and the struct, whose type an argument of the choice takes, fills no other: the struct is turned away and the number is a mismatch",
      },
      {
        side: "!send $Spot",
        anons: ["anon.buffer"],
        diags: ["DataTypeConverted>buffer"],
        why: "the struct is sent through the registered conversion to the buffer option, the fourth alternative",
      },
      {
        side: '!send "s" + "s"',
        anons: ["anon.string"],
        diags: [],
        why: "the parser gives the compound string the first option, and type checking moves it to the string option the parser did not take",
      },
      {
        side: "!banner 1 center",
        anons: ["anon.string"],
        diags: ["DataTypeConverted>string"],
        why: "the number, of a type no argument takes, fills the text argument first and is converted",
      },
      {
        side: "!banner center 1",
        anons: [],
        diags: ["UnexpectedExpressionAfterExpression"],
        why: "after the word the number is refused: a completeness mismatch of the corpus suite",
      },
      {
        side: "!glide $Piece",
        anons: ["anon.Offset#2"],
        diags: ["DataTypeMismatch>Offset"],
        why: "with no word the value fills the plain optional argument, outside every choice, whatever its type, and type checking reports the mismatch",
      },
    ];

    for (const c of MANY) {
      test(`${c.side}: ${c.why}`, () => {
        assert.deepEqual(settle("", c.side), {
          anons: [...c.anons],
          diags: [...c.diags].sort(),
        });
      });
    }

    /**
     * Rules whose bare value is a nested sensor call ("Nested Calls"): the
     * sensor takes its own words first (N3), it is one value of its output type
     * to the call around it (N5), and type checking settles that value as
     * "Typed Bare Values" says. `when` is the WHEN side, `side` the DO side.
     */
    const NESTED: readonly {
      when: string;
      side: string;
      anons: readonly string[];
      diags: readonly string[];
      why: string;
    }[] = [
      {
        when: "",
        side: "!send @stick raw",
        anons: ["anon.buffer"],
        diags: ["DataTypeConverted>buffer"],
        why: "the sensor's modifier binds to the sensor, its Spot reaches the four-type choice, no option takes it, and the conversion settles it in the buffer option",
      },
      {
        when: "",
        side: "!send @stick raw smoothed",
        anons: ["anon.buffer"],
        diags: ["DataTypeConverted>buffer"],
        why: "both of the sensor's modifiers bind to it",
      },
      {
        when: "",
        side: "!aim @stick smoothed",
        anons: ["anon.Spot"],
        diags: [],
        why: "the sensor's Spot fills the required struct argument",
      },
      {
        when: "",
        side: "!aim ( @stick )",
        anons: ["anon.Spot"],
        diags: [],
        why: "a group around a sensor call is one value of the sensor's type (N6)",
      },
      {
        when: "",
        side: "!score @stick raw",
        anons: ["anon.number"],
        diags: ["DataTypeMismatch>number|Seat"],
        why: "inside the one-option choice no argument takes a Spot and no conversion reaches one, so the value stays in the first anonymous argument with a mismatch naming both",
      },
      {
        when: "",
        side: "!score @self .Piece.owner",
        anons: ["anon.Seat"],
        diags: [],
        why: "the accessor directly after the inline sensor reads its result (W2); the Seat, of no type at parse, settles in the Seat argument",
      },
      {
        when: "",
        side: "!score @self .Piece.size + 1",
        anons: ["anon.number"],
        diags: [],
        why: "the sensor's result read by an accessor inside an operator expression is one number value",
      },
      {
        when: "",
        side: "!finish lose @self .Piece.owner",
        anons: ["anon.Seat"],
        diags: [],
        why: "inside the one-option choice around a bag of words and values, the accessor's Seat settles in the Seat argument",
      },
      {
        when: "",
        side: "!glide toward @self",
        anons: ["anon.Piece#0"],
        diags: [],
        why: "after its word the conditional's choice takes the sensor's Piece in its Piece option",
      },
      {
        when: "",
        side: "!glide toward @self .Piece.at",
        anons: ["anon.Offset#0"],
        diags: [],
        why: "the accessor's Offset, of no type at parse, takes the choice's first option, which is its type",
      },
      {
        when: "@nearest @steer left left",
        side: "",
        anons: ["anon.Glyph"],
        diags: ["DataTypeMismatch>Glyph|Piece|Plan"],
        why: "the first shared word binds to the inner sensor, the second, which the inner sensor has filled, closes it and binds to the outer one; the Offset fits no option of the outer choice",
      },
    ];

    for (const c of NESTED) {
      test(`${c.when} | ${c.side}: ${c.why}`, () => {
        assert.deepEqual(settle(c.when, c.side), {
          anons: [...c.anons],
          diags: [...c.diags].sort(),
        });
      });
    }

    /**
     * An anonymous argument of the core `any` type, as the TypeScript authoring
     * surface writes an untyped value (`anon.any`), in a choice beside a number
     * argument, before it (`!any-first`) and after it (`!any-last`). The parser
     * gives a value the first option that accepts its type ("Typed Bare
     * Values"), so the `any` option takes every value but a number after the
     * number option, and every value before it. Type checking settles the value
     * by exact type, else by conversion, and the `any` type is exact for no
     * value and reached by no conversion: it moves the value out of the `any`
     * option where another option takes its type or a conversion reaches one,
     * and reports a mismatch elsewhere. Each rule where it does is a departure
     * of type checking from "Typed Bare Values", stated with its reason.
     */
    describe("an anonymous argument of the `any` type in a choice", () => {
      before(() => {
        if (!catalog.has("tile.parameter->anon.any")) {
          catalog.registerTileDef(new BrainTileParameterDef("anon.any", CoreTypeIds.Any, { hidden: true }));
        }
        for (const [fnId, key, spec] of [
          [9810, "any-last", bag(optional(choice(anonOf("number"), anonOf("any"))))],
          [9811, "any-first", bag(optional(choice(anonOf("any"), anonOf("number"))))],
        ] as const) {
          const name = `${corpus.prefix}${key}`;
          const fn = services.runtime.functions.register(
            fnId,
            name,
            false,
            { exec: () => VOID_VALUE },
            mkCallDef(spec)
          );
          catalog.registerTileDef(new BrainTileActuatorDef(name, mkActionDescriptor("actuator", fn)));
        }
      });

      const kMovedByConversion =
        "type checking moves the string out of the `any` option to the number option a conversion reaches, and reports the conversion";
      const kMismatch =
        "no option has the struct's type and no conversion reaches one, so type checking reports a mismatch naming both options, though the `any` option the parser chose accepts it";
      const CASES: readonly { side: string; anons: readonly string[]; diags: readonly string[]; why: string }[] = [
        {
          side: "!any-last 1",
          anons: ["anon.number"],
          diags: [],
          why: "the number takes the number option, its own type",
        },
        {
          side: '!any-last "s"',
          anons: ["anon.number"],
          diags: ["DataTypeConverted>number"],
          why: `the parser gives the string the \`any\` option; ${kMovedByConversion} (a departure)`,
        },
        {
          side: "!any-last $Spot",
          anons: ["anon.any"],
          diags: ["DataTypeMismatch>number|any"],
          why: `the parser gives the struct the \`any\` option; ${kMismatch} (a departure)`,
        },
        {
          side: "!any-first 1",
          anons: ["anon.number"],
          diags: [],
          why: "the parser gives the number the `any` option, the first that accepts it; type checking moves it to the number option, its own type (a departure)",
        },
        {
          side: '!any-first "s"',
          anons: ["anon.number"],
          diags: ["DataTypeConverted>number"],
          why: `the parser gives the string the \`any\` option; ${kMovedByConversion} (a departure)`,
        },
        {
          side: "!any-first $Spot",
          anons: ["anon.any"],
          diags: ["DataTypeMismatch>any|number"],
          why: `the parser gives the struct the \`any\` option; ${kMismatch} (a departure)`,
        },
        {
          side: "!collect 1",
          anons: ["value"],
          diags: ["DataTypeMismatch>any"],
          why: "outside every choice the corpus's untyped value, whose parameter tile holds `any`, takes the number, and type checking reports a mismatch with `any`, which no value has (a departure)",
        },
      ];

      for (const c of CASES) {
        test(`${c.side}: ${c.why}`, () => {
          assert.deepEqual(settle("", c.side), { anons: [...c.anons], diags: [...c.diags].sort() });
        });
      }
    });
  });
});

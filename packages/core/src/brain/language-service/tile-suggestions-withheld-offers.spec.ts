/**
 * Written-out sides at which the tile picker withholds a named tile: each
 * case is the tiles of a side, its rule side, the tiles the picker must not
 * offer after them, and the rule that withholds them. Every withheld tile,
 * placed there, leads to no side the compiler accepts. A case fails when the
 * picker offers one of its withheld tiles there, whatever else it offers.
 *
 * The cases stand on the nested-call probe (`__fixtures__/nested-call-probe.ts`,
 * whose header lists every call, struct, conversion and family), one suite a
 * subject, each in the environment of core's module less its value shapers and
 * the probe module with the family the suite names (none for the assignments),
 * and, for the value shapers, on the picker scenarios
 * (`__fixtures__/picker-scenarios.ts`, whose header lists its tiles: core's
 * module, the usage corpus and the scenario module, core's value shapers
 * included). The invariants cited are those of
 * `.github/instructions/tile-suggestions.instructions.md`.
 *
 * The probe's sides are written in the usage corpus's side notation over the
 * probe's tiles: `1`, `"s"`, `yes` and `nil` the literals of a number, a
 * string, `true` and nil; `#T` the probe literal of the struct or enum `T`;
 * `$T` the probe variable of `T` (`Outer`, `Inner`, `any`, `number`); `@key`
 * a probe sensor and `!key` a probe actuator; `.T.field` an accessor; `(` and
 * `)`; core's operators by token (`+ - * / % < <= > >= == != and or not neg
 * =`); and any other word a probe modifier (`fast`, `slow`), a probe
 * parameter (`amount`, `outer`, `toggle`, `anything`) or an operator of the
 * family `hostOperators` (`over`, `loosely`, `tightly`). The scenarios' sides
 * are in that notation over their own tiles (`__test__usageCorpus.sideTiles`).
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import { type BrainServices, type IBrainTileDef, type ITileCatalog, RuleSide } from "@wendoo/core/brain";
import { __test__usageCorpus as corpus } from "@wendoo/core/brain/compiler/__test__";
import { buildInsertionContext, suggestTiles } from "@wendoo/core/brain/language-service";
import { CoreOpId } from "@wendoo/core/runtime";

import { type ProbeFamily, nestedCallProbe as probe } from "./__fixtures__/nested-call-probe";
import { pickerScenarios } from "./__fixtures__/picker-scenarios";

/** A written-out case: its rule side, its tiles in the side notation, the tiles withheld there, and the rule that withholds them. */
interface WithheldCase {
  readonly side: RuleSide;
  readonly tiles: string;
  readonly withheld: readonly string[];
  readonly why: string;
}

const WHEN = RuleSide.When;
const DO = RuleSide.Do;

/** Core's operators by the token of the side notation. */
const kOperatorTokens: Record<string, string> = {
  "+": CoreOpId.Add,
  "-": CoreOpId.Subtract,
  "*": CoreOpId.Multiply,
  "/": CoreOpId.Divide,
  "%": CoreOpId.Modulo,
  "<": CoreOpId.LessThan,
  "<=": CoreOpId.LessThanOrEqualTo,
  ">": CoreOpId.GreaterThan,
  ">=": CoreOpId.GreaterThanOrEqualTo,
  "==": CoreOpId.EqualTo,
  "!=": CoreOpId.NotEqualTo,
  and: CoreOpId.And,
  or: CoreOpId.Or,
  not: CoreOpId.Not,
  neg: CoreOpId.Negate,
  "=": CoreOpId.Assign,
};

/** The tile of one token of the probe's side notation (see the file header) in `catalog`. */
function probeTileOf(catalog: ITileCatalog, token: string): IBrainTileDef {
  const id = ((): string | undefined => {
    if (token === "1") return probe.literalId("number");
    if (token === '"s"') return probe.literalId("string");
    if (token === "yes") return probe.trueId;
    if (token === "nil") return "tile.literal->nil:<nil>->nil";
    if (token === "(") return probe.openParenId;
    if (token === ")") return probe.closeParenId;
    if (kOperatorTokens[token] !== undefined) return `tile.op->${kOperatorTokens[token]}`;
    if (token.startsWith("#")) return probe.literalId(token.slice(1));
    if (token.startsWith("$")) return probe.variableId(token.slice(1));
    if (token.startsWith("@")) return probe.sensorId(token.slice(1));
    if (token.startsWith("!")) return probe.actuatorId(token.slice(1));
    if (token.startsWith(".")) {
      const [, struct, field] = token.split(".");
      return probe.accessorId(struct, field);
    }
    return [probe.modifierId(token), probe.parameterId(token), probe.hostOperatorId(token)].find(
      (candidate) => catalog.get(candidate) !== undefined
    );
  })();
  const tile = id === undefined ? undefined : catalog.get(id);
  assert.ok(tile, `a tile for the token ${token}`);
  return tile;
}

/** An environment the cases of a suite stand in, and how its side notation reads a token. */
interface CaseEnvironment {
  readonly services: BrainServices;
  readonly catalogs: List<ITileCatalog>;
  readonly tileOf: (token: string) => IBrainTileDef;
}

/** The environment of core's module less its value shapers and the probe module with `families`. */
function probeEnvironment(...families: ProbeFamily[]): CaseEnvironment {
  const env = probe.createEnvironment(...families);
  return { ...env, tileOf: (token) => probeTileOf(env.catalog, token) };
}

/** The environment of the picker scenarios. */
function scenarioEnvironment(): CaseEnvironment {
  const env = pickerScenarios.createEnvironment();
  return { ...env, tileOf: (token) => corpus.tileOfToken(env.catalog, token) };
}

/** Asserts that the picker offers none of the case's withheld tiles after its tiles in `env`. */
function assertWithholds(env: CaseEnvironment, { side, tiles, withheld, why }: WithheldCase): void {
  const placed = tiles.split(" ").map(env.tileOf);
  const context = buildInsertionContext({ side, existingTiles: List.from(placed) });
  const offer = suggestTiles(context, env.catalogs, env.services);
  const offered = new Set([...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef.tileId));
  for (const token of withheld) {
    assert.ok(!offered.has(env.tileOf(token).tileId), `${token} withheld after ${tiles}: ${why}`);
  }
}

/** Declares one test a case of `cases`, each asked in the environment `create` gives once for the suite. */
function withheldSuite(name: string, create: () => CaseEnvironment, cases: readonly WithheldCase[]): void {
  describe(name, () => {
    let env: CaseEnvironment;
    before(() => {
      env = create();
    });
    for (const withheldCase of cases) {
      const sideName = withheldCase.side === WHEN ? "WHEN" : "DO";
      test(`${sideName} ${withheldCase.tiles} withholds ${withheldCase.withheld.join(" ")}`, () => {
        assertWithholds(env, withheldCase);
      });
    }
  });
}

withheldSuite(
  "struct sensors a word ends right after their tile, only after a value or another word, or not at all (family `endingWord`)",
  () => probeEnvironment("endingWord"),
  [
    {
      side: DO,
      tiles: "!takeNumber #Outer",
      withheld: ["amount"],
      why: "the `Outer` waits for the accessor `n` to make it the number `takeNumber` takes, and the call's words wait with it (invariant 6)",
    },
    {
      side: WHEN,
      tiles: "@outerWordLast #Inner",
      withheld: ["fast"],
      why: "the `Inner` standing as the number of `outerWordLast` waits for the accessor `m`, and the call's words wait with it (invariant 6)",
    },
    {
      side: WHEN,
      tiles: "neg #Outer",
      withheld: ["+", "and", "<"],
      why: "`neg` resolves over no `Outer`, so the `Outer` waits for an accessor to a number, and no operator reads `neg` over it (invariant 19)",
    },
    {
      side: WHEN,
      tiles: "nil == #Inner",
      withheld: ["and", "=="],
      why: "the `Inner` right operand of `equal to` over the nil literal waits for an accessor, and either operator takes the whole comparison as its left operand, leaving the `Inner` unread (invariant 19)",
    },
    {
      side: WHEN,
      tiles: "@checkInner ( nil == #Outer",
      withheld: [")", "and"],
      why: "in a group that is a call's struct argument, the `Outer` right operand of `equal to` over the nil literal waits for an accessor, and neither the closing parenthesis of a group holding more than it nor `and` reads it (invariant 19)",
    },
    {
      side: WHEN,
      tiles: "@watch outer nil #Inner",
      withheld: ["and", "=="],
      why: "after the value of the parameter `outer`, the `Inner` standing as the bare number of `watch` waits for the accessor `m`, and a comparison or `and` there ends the call with it unread (invariant 19)",
    },
    {
      side: WHEN,
      tiles: "@checkInner ( 1",
      withheld: [")"],
      why: "closed, the group holds a number, which no operator in the sensor's argument makes an `Inner` (invariant 15)",
    },
    {
      side: WHEN,
      tiles: "@watch outer ( nil",
      withheld: ["==", "!="],
      why: "a comparison makes a boolean, which reaches no `Outer` where the group stands as the value of `outer` (invariant 5)",
    },
    {
      side: WHEN,
      tiles: "@outerWordLast 1",
      withheld: ["neg", "not"],
      why: "after its number `outerWordLast` takes only `fast`, so no value starts there (invariant 3)",
    },
    {
      side: WHEN,
      tiles: "@outerAmountNumberSlow",
      withheld: ["neg", "not"],
      why: "`outerAmountNumberSlow` starts with the word `amount`, so no value starts right after its tile (invariant 3)",
    },
    {
      side: WHEN,
      tiles: "@watch outer",
      withheld: ["neg", "not"],
      why: "the value of `outer` is an `Outer`, and neither operator's result is one (invariant 3)",
    },
    {
      side: WHEN,
      tiles: "@checkInner ( nil )",
      withheld: ["neg", "not"],
      why: "the closed group fills the one argument of `checkInner`, so no value starts after it (invariant 3)",
    },
    {
      side: WHEN,
      tiles: "@outerWordLast (",
      withheld: ["fast"],
      why: "a word of the call after its unclosed group leaves the group unclosed at a tile (invariant 7)",
    },
    {
      side: WHEN,
      tiles: "@outerMaybeWordFirst slow",
      withheld: [".Outer.n"],
      why: "`slow` waits for its number, and an accessor after it ends the call incomplete (invariant 7)",
    },
    {
      side: DO,
      tiles: "!pair outer",
      withheld: ["amount"],
      why: "the word `outer` takes no lone word, and a word after it leaves it lone before the end (invariant 7)",
    },
  ]
);

withheldSuite(
  "struct sensors whose bare value of one type leaves their word reachable and of another does not (family `valueTypeChoice`)",
  () => probeEnvironment("valueTypeChoice"),
  [
    {
      side: WHEN,
      tiles: "@outerMaybeNumberFastOrText #Inner",
      withheld: ["fast"],
      why: "no option takes an `Inner`, so it waits for an accessor to a number or a string, and the call's words wait with it (invariant 6)",
    },
    {
      side: WHEN,
      tiles: "@outerMaybeNumberFastOrTextSlowOrFlag #Outer",
      withheld: ["fast", "slow"],
      why: "no option takes an `Outer`, so it waits for an accessor, and the call's words wait with it (invariant 6)",
    },
    {
      side: WHEN,
      tiles: "@outerMaybeNumberMaybeTextMaybeFast #Inner",
      withheld: ["1", '"s"', "fast"],
      why: "the `Inner` waits for an accessor to a number or a string, and only its readers are offered after it (invariant 19)",
    },
    {
      side: WHEN,
      tiles: "@outerMaybeInnerFastOrNumber #Outer",
      withheld: ["fast"],
      why: "no conversion makes an `Outer` an `Inner`, so it waits for the accessor `inner`, and the call's words wait with it (invariant 6)",
    },
    {
      side: WHEN,
      tiles: "nil == #Outer .Outer.inner",
      withheld: ["and", "=="],
      why: "the `Inner` that `inner` reads off the right operand of `equal to` over the nil literal waits for an accessor, and either operator takes the whole comparison (invariant 19)",
    },
    {
      side: WHEN,
      tiles: "@outerMaybeInnerFastOrOuter ( nil != #Inner",
      withheld: [")", "and"],
      why: "in a group that is the bare value of a struct sensor's choice, the `Inner` right operand of `not equal to` over the nil literal waits for an accessor (invariant 19)",
    },
    {
      side: DO,
      tiles: "!takeFlag not #Outer",
      withheld: ["+", "and"],
      why: "`not` resolves over no `Outer`, so the `Outer` waits for the accessor `flag`, and no operator reads `not` over it (invariant 19)",
    },
    {
      side: WHEN,
      tiles: "@outerMaybeInnerFastOrOuter ( 1",
      withheld: [")"],
      why: "closed, the group holds a number, which no option takes and no operator in the sensor's argument makes an `Inner` or an `Outer` (invariant 15)",
    },
    {
      side: WHEN,
      tiles: '@sizeOfInner ( "s"',
      withheld: [")"],
      why: "closed, the group holds a string, which no operator in the sensor's argument makes an `Inner` (invariant 15)",
    },
    {
      side: WHEN,
      tiles: "@outerMaybeInnerFastOrOuter",
      withheld: ["neg"],
      why: "`neg` makes a number, and the bare value takes an `Inner` or an `Outer` (invariant 3)",
    },
    {
      side: WHEN,
      tiles: "@outerMaybeAnythingFastOrText #Inner",
      withheld: ["neg", "not"],
      why: "the `Inner` fills the bare value of the `any` option, after which only `fast` goes into the call (invariant 3)",
    },
    {
      side: WHEN,
      tiles: "@outerMaybeInnerFastOrOuter ( nil ) fast",
      withheld: ["neg", "not"],
      why: "`fast` ends the call, and no value starts after it (invariant 3)",
    },
    {
      side: WHEN,
      tiles: "@outerMaybeInnerFastOrOuter ( nil == 1",
      withheld: ["fast"],
      why: "a word of the call after its unclosed group leaves the group unclosed at a tile (invariant 7)",
    },
    {
      side: WHEN,
      tiles: "@outerMaybeAnythingFastOrText ( yes",
      withheld: ["fast"],
      why: "a word of the call after its unclosed group leaves the group unclosed at a tile (invariant 7)",
    },
    {
      side: DO,
      tiles: "!mix toggle",
      withheld: ["fast", "outer", "anything"],
      why: "the word `toggle` takes no lone word, and a word after it leaves it lone before the end (invariant 7)",
    },
  ]
);

withheldSuite(
  "struct values whose accessors reach the base calls' types one to three deep (family `deepStruct`)",
  () => probeEnvironment("deepStruct"),
  [
    {
      side: WHEN,
      tiles: "nil == #Crate .Crate.note",
      withheld: ["and", "=="],
      why: "the `Note` right operand of `equal to` over the nil literal waits for the accessor `text`, and either operator takes the whole comparison (invariant 19)",
    },
    {
      side: WHEN,
      tiles: "nil == #Husk .Husk.shell",
      withheld: ["and", "=="],
      why: "the `Shell` right operand of `equal to` over the nil literal waits for an accessor, and either operator takes the whole comparison (invariant 19)",
    },
    {
      side: DO,
      tiles: "!takeInner #Husk",
      withheld: ["fast"],
      why: "the `Husk` waits for the accessors `shell`, `outer` and `inner`, and the call's words wait with it (invariant 6)",
    },
    {
      side: WHEN,
      tiles: "@numberOf #Shell",
      withheld: ["slow", "<"],
      why: "the `Shell` waits for the accessor `outer` to make it the `Outer` `numberOf` takes, and neither the call's word nor a comparison reads it (invariants 6 and 19)",
    },
    {
      side: DO,
      tiles: "!takeNumber #Shell .Shell.outer",
      withheld: ["amount"],
      why: "the `Outer` that `outer` reads off the `Shell` waits for the accessor `n`, and the call's words wait with it (invariant 6)",
    },
    {
      side: DO,
      tiles: "!mix fast #Note",
      withheld: ["anything", "outer", "toggle"],
      why: "the `Note` standing as the bare number of `mix` waits for the accessor `text`, and the call's words wait with it (invariant 6)",
    },
    {
      side: DO,
      tiles: "!takeAnything neg #Crate",
      withheld: ["+", "and"],
      why: "`neg` resolves over no `Crate`, so the `Crate` waits for accessors, and no operator reads `neg` over it (invariant 19)",
    },
    {
      side: WHEN,
      tiles: "@numberOf ( nil",
      withheld: ["==", "!="],
      why: "a comparison makes a boolean, which reaches no `Outer` where the group stands as the bare value of `numberOf` (invariant 5)",
    },
    {
      side: DO,
      tiles: "!takeAnything #Crate",
      withheld: ["neg", "not"],
      why: "the `Crate` fills the one argument of `takeAnything`, so no value starts after it (invariant 3)",
    },
    {
      side: DO,
      tiles: "!takeOuter #Shell .Shell.outer",
      withheld: ["neg", "not"],
      why: "the `Outer` read off the `Shell` fills the one argument of `takeOuter`, so no value starts after it (invariant 3)",
    },
    {
      side: DO,
      tiles: "!takeText #Note .Note.text",
      withheld: ["neg", "not"],
      why: "the string read off the `Note` fills the one argument of `takeText`, so no value starts after it (invariant 3)",
    },
    {
      side: DO,
      tiles: "!pair outer #Husk",
      withheld: ["amount"],
      why: "the `Husk` value of `outer` waits for the accessors `shell` and `outer`, and the call's words wait with it (invariant 6)",
    },
    {
      side: DO,
      tiles: "!pair outer (",
      withheld: ["amount"],
      why: "a word of the call after its unclosed group leaves the group unclosed at a tile (invariant 7)",
    },
    {
      side: DO,
      tiles: "!mix anything",
      withheld: ["fast", "outer", "toggle"],
      why: "the word `anything` takes no lone word, and a word after it leaves it lone before the end (invariant 7)",
    },
  ]
);

withheldSuite(
  "a host's types, its overloads of core operators and its own operators (family `hostOperators`)",
  () => probeEnvironment("hostOperators"),
  [
    {
      side: WHEN,
      tiles: "neg #Dial",
      withheld: ["+", "over", "loosely"],
      why: "`neg` resolves over no `Dial`, so the `Dial` waits for the accessor `level`, and no operator reads `neg` over it (invariant 19)",
    },
    {
      side: DO,
      tiles: "!takeNumber #Dial",
      withheld: ["amount"],
      why: "the `Dial` waits for `level` or `add` to make it a number, and the call's words wait with it (invariant 6)",
    },
    {
      side: WHEN,
      tiles: "@numberThenSlow #Mood",
      withheld: ["slow"],
      why: "the `Mood` standing as the number of `numberThenSlow` waits for `over` and an arithmetic operator after it, and the call's words wait with it (invariant 6)",
    },
    {
      side: WHEN,
      tiles: "@watch #Gauge",
      withheld: ["and", "loosely", "outer"],
      why: "the `Gauge` standing as the bare number of `watch` waits for `sub`, and neither another operator nor the call's word reads it (invariants 6 and 19)",
    },
    {
      side: DO,
      tiles: "!takeFlag not #Leaf",
      withheld: ["+", "over"],
      why: "`not` resolves over no `Leaf`, so the `Leaf` waits for a reader, and no operator reads `not` over it (invariant 19)",
    },
    {
      side: DO,
      tiles: "!takeNumber #Dial",
      withheld: ["-"],
      why: "`sub` takes a `Dial` only with an `Inner`, to an `Outer`, which reaches no number (invariant 5)",
    },
    {
      side: DO,
      tiles: "!takeText #Leaf",
      withheld: ["*"],
      why: "`mul` makes a `Leaf` of two, which no operator carries on to the string `takeText` takes (invariant 5)",
    },
    {
      side: DO,
      tiles: "!takeFlag @flagOf",
      withheld: ["loosely", "tightly"],
      why: "the host's operators make an `Inner` of two booleans, which reaches no boolean (invariant 5)",
    },
    {
      side: WHEN,
      tiles: "@checkInner ( #Mood",
      withheld: [")"],
      why: "closed, the group holds a `Mood`, which no operator in the sensor's argument makes an `Inner` (invariant 15)",
    },
    {
      side: DO,
      tiles: "!takeInner ( #Dial",
      withheld: [")"],
      why: "closed, the group holds a `Dial`, which no accessor or operator makes an `Inner` (invariant 15)",
    },
    {
      side: WHEN,
      tiles: "#Mood +",
      withheld: ["not"],
      why: "`add` takes a `Mood` only with a number, and `not` makes a boolean (invariant 3)",
    },
    {
      side: WHEN,
      tiles: "#Gauge -",
      withheld: ["not"],
      why: "`sub` takes a `Gauge` only with a number, and `not` makes a boolean (invariant 3)",
    },
    {
      side: DO,
      tiles: "!takeText @numberFast",
      withheld: ["neg", "not"],
      why: "`numberFast` takes only its word `fast`, so no value starts after its tile (invariant 3)",
    },
    {
      side: WHEN,
      tiles: "( @sizeOfInner",
      withheld: ["neg"],
      why: "`sizeOfInner` takes an `Inner`, and `neg` makes a number (invariant 3)",
    },
    {
      side: WHEN,
      tiles: "#Seal *",
      withheld: ["neg", "not"],
      why: "`mul` takes a `Seal` only with a `Seal`, and neither operator makes one (invariant 3)",
    },
  ]
);

withheldSuite("assignments over the probe's variables", () => probeEnvironment(), [
  {
    side: DO,
    tiles: "$number = $Inner",
    withheld: ["="],
    why: "the `Inner` assigned to `$number` waits for the accessor `m`, and an assignment to `$Inner` stores an `Inner`, which `$number` does not take (invariant 19)",
  },
  {
    side: DO,
    tiles: "$number = $Outer .Outer.inner",
    withheld: ["="],
    why: "the field `inner` assigned to `$number` waits for the accessor `m`, and an assignment to the field stores an `Inner`, which `$number` does not take (invariant 19)",
  },
  {
    side: DO,
    tiles: "neg #Inner",
    withheld: ["+", "and"],
    why: "`neg` resolves over no `Inner`, so the `Inner` waits for the accessor `m`, and no operator reads `neg` over it (invariant 19)",
  },
  {
    side: DO,
    tiles: "$any = not $Outer",
    withheld: ["+", "and"],
    why: "`not` resolves over no `Outer`, so the `Outer` waits for the accessor `flag`, and no operator reads `not` over it (invariant 19)",
  },
  {
    side: DO,
    tiles: "$number + ( #Outer )",
    withheld: ["+", "and"],
    why: "the closed group holding an `Outer` waits for the accessor `n`, and an operator after it takes the whole sum (invariant 19)",
  },
  {
    side: DO,
    tiles: "$number + ( neg $Inner",
    withheld: [")", "+"],
    why: "`neg` resolves over no `Inner`, so the `Inner` waits for the accessor `m`, and neither the closing parenthesis nor an operator reads it (invariant 19)",
  },
  {
    side: DO,
    tiles: "$number = $any = ( $Outer )",
    withheld: ["="],
    why: "the group is the value of an assignment to `$any` standing as the value of an assignment to `$number`, held to a number, and the assignment operator reads no group (invariants 10 and 19)",
  },
  {
    side: DO,
    tiles: "$number = $any = ( neg #Inner",
    withheld: [")", "+"],
    why: "in a group that is the value of an assignment to `$any` standing as another assignment's value, the `Inner` under `neg` waits for the accessor `m` (invariant 19)",
  },
  {
    side: DO,
    tiles: "$number = $any = $Inner",
    withheld: ["="],
    why: "`$any` stores the `Inner` as it is, which `$number` does not take, so it waits for the accessor `m`, and an assignment to `$Inner` stores an `Inner` (invariants 10 and 19)",
  },
]);

withheldSuite("value shapers and the values around them (picker scenarios)", scenarioEnvironment, [
  {
    side: WHEN,
    tiles: "@level ~capped #Spot",
    withheld: ["<"],
    why: "the `Spot` standing as the required number of `capped` waits for an accessor, and a comparison there ends the shaper's call with it unread (invariant 19)",
  },
  {
    side: WHEN,
    tiles: "@level ~smoothed #Spot",
    withheld: ["<"],
    why: "the `Spot` standing as the optional number of `smoothed` waits for an accessor, and a comparison there ends the shaper's call with it unread (invariant 19)",
  },
  {
    side: WHEN,
    tiles: "@level ~piece-at #Spot",
    withheld: ["earliest"],
    why: "the `Spot` standing as the number of `piece-at` waits for an accessor, and the call's words wait with it (invariant 6)",
  },
  {
    side: WHEN,
    tiles: "@level &threshold &above #Spot",
    withheld: ["&below", "and"],
    why: "the `Spot` value of `above` waits for an accessor, and neither the call's word nor `and` reads it (invariants 6 and 19)",
  },
  {
    side: WHEN,
    tiles: "@level &mapped",
    withheld: ["&as", "&output-to"],
    why: "`mapped`'s output words are valid only once its input `to` is placed (the call spec's conditional on the input `to`)",
  },
  {
    side: DO,
    tiles: "!nudge @jitter &mapped &from 1",
    withheld: ["&as", "&output-to"],
    why: "`from` places no input `to`, so `mapped`'s output words stay invalid (the call spec's conditional on the input `to`)",
  },
  {
    side: WHEN,
    tiles: "@level &mapped &input-to 1",
    withheld: ["&input-to"],
    why: "`mapped` takes one input `to`, and after it the `to` on offer is the output `to` (the call spec's bag holds the input `to` once)",
  },
  {
    side: DO,
    tiles: "!nudge @jitter &mapped &input-to 1 &as 1",
    withheld: ["&input-to"],
    why: "`mapped` takes one input `to`, placed already before `as` (the call spec's bag holds the input `to` once)",
  },
  {
    side: WHEN,
    tiles: "$Spot",
    withheld: ["&changed"],
    why: "`changed` reads a value of the kinds number, Boolean, string or enum, or one a registered conversion turns into a number, Boolean or string, and a `Spot` is a struct that converts to a buffer alone (invariants 23 and 27, `typeShaperOperand`)",
  },
  {
    side: DO,
    tiles: "!take-flag $any",
    withheld: ["&changed"],
    why: "`changed` reads a value of the kinds number, Boolean, string or enum, or one a registered conversion turns into a number, Boolean or string, and the `any` type is of none of them and converts to none (invariants 23 and 27, `typeShaperOperand`)",
  },
  {
    side: WHEN,
    tiles: "$Spot",
    withheld: ["&smoothed"],
    why: "`smoothed` reads a number, and a `Spot` is a struct that converts to a buffer alone (invariants 23 and 27, `typeShaperOperand`)",
  },
  {
    side: DO,
    tiles: "!nudge $Spot",
    withheld: ["&smoothed"],
    why: "`smoothed` reads a number, and a `Spot` is a struct that converts to a buffer alone (invariants 23 and 27, `typeShaperOperand`)",
  },
  {
    side: WHEN,
    tiles: "@level &ramp #Spot",
    withheld: ["<"],
    why: "the `Spot` standing as the optional number of `ramp` waits for an accessor, and a comparison there ends the shaper's call with it unread (invariant 19)",
  },
  {
    side: WHEN,
    tiles: "@level + #Spot",
    withheld: ["+", "and", "<"],
    why: "the `Spot` right operand of `add` waits for an accessor, and an operator after it takes the whole sum (invariant 19)",
  },
  {
    side: WHEN,
    tiles: "@level < #Spot",
    withheld: ["and", "<"],
    why: "the `Spot` right operand of `less than` waits for an accessor, and an operator after it takes the whole comparison (invariant 19)",
  },
  {
    side: WHEN,
    tiles: "yes and #Spot",
    withheld: ["and"],
    why: "the `Spot` right operand of `and` converts to no boolean and waits for an accessor, and `and` after it takes the whole expression (invariant 19)",
  },
  {
    side: WHEN,
    tiles: "@level + #Piece ~seat-of",
    withheld: ["+", "and", "<"],
    why: "the `Seat` `seat-of` makes of the right operand of `add` waits for an accessor, and an operator after it takes the whole sum (invariants 19 and 27)",
  },
  {
    side: WHEN,
    tiles: "@locate #Spot",
    withheld: ["raw"],
    why: "the `Spot` standing as the bare number of `locate` waits for an accessor, and the call's words wait with it (invariant 6)",
  },
  {
    side: WHEN,
    tiles: "@level &count + #Spot",
    withheld: ["+", "and", "<"],
    why: "the `Spot` right operand of `add` over the output of `count` waits for an accessor, and an operator after it takes the whole sum (invariant 19)",
  },
  {
    side: DO,
    tiles: "!hop strength 1 + #Spot",
    withheld: ["+", "and"],
    why: "in the value of the parameter `strength`, the `Spot` right operand of `add` waits for an accessor, and an operator after it takes the whole sum (invariant 19)",
  },
]);

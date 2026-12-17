/**
 * The tile picker after an open value that is not accepted where it stands:
 * a complete value of a known type that its place does not take -- an
 * argument (a bare value or a parameter's value) or an assignment's target,
 * taking neither its type nor one a registered conversion reaches from it --
 * waits for a reader (invariants 6 and 19 of
 * `tile-suggestions.instructions.md`). After it `suggestTiles` offers only its
 * readers -- the accessors of its type, for a struct; the infix operators it
 * offers over the type of what they take as their own left operand, the value
 * or the prefix operator expression over it with no group between them, with
 * a result accepted where that expression stands; and the assignment operator
 * where the value is an l-value outside every argument value whose target
 * stores a type accepted there, as a target taking every value does -- and
 * what may stand before them, only where a reader reads the value with that
 * tile placed: the closing parenthesis of a group holding exactly the value,
 * or the prefix operator expression over it, where a reader reads the closed
 * group. Where no reader exists it offers nothing: a word of the call, a
 * further value and a closing parenthesis around more than the value end the
 * value where it stands, which type checking then rejects, and an infix
 * operator is a reader by its own result alone. The nil literal filling a
 * target waits for nothing: type checking takes it in any slot.
 *
 * A value an argument of the `any` type holds, and a value a registered
 * conversion fits, are accepted where they stand and wait for nothing.
 *
 * The sides are on the usage corpus (`__test__usageCorpus`): `banner` takes a
 * string and the words `top`, `center` and `full`; `beep` a number and the
 * parameter `duration`; `burst` a `Piece`, a `Flash` and `duration`; `travel`
 * the `Spot` parameter `place` twice; `place` a `Glyph`, `Piece` or `Plan` in
 * one choice, a number and position words; `configure` the parameter
 * `fallback` of the `any` type among others; `aim` a `Spot`. No operator takes
 * a buffer, and no conversion reaches a buffer, a struct or a `Spot` from a
 * number, a string or a buffer, so none of those values has a reader there.
 *
 * The probe module (`probeModule`) registers the sensor `keeps`, a boolean
 * taking a buffer, a conversion from a boolean to a buffer, and one from the
 * struct `Flash` to a number, by which `neg` takes a `Flash`. Only the
 * arithmetic operators extend a sensor's argument value; a comparison placed
 * after a bare value of `keeps` ends it. Inside a group of its own the value
 * is extended by every operator, so a number there, bare or under `neg`, has
 * readers, the comparisons, whose boolean result converts to the buffer
 * `keeps` takes.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { coreModule, createHostSensor, createWendooEnvironment, List, type WendooModule } from "@wendoo/core";
import {
  type BrainServices,
  CoreControlFlowId,
  type IBrainActionTileDef,
  type IBrainTileDef,
  mkControlFlowTileId,
  mkLiteralTileId,
  mkOperatorTileId,
  RuleSide,
} from "@wendoo/core/brain";
import { __test__removeCoreValueShapers } from "@wendoo/core/brain/__test__";
import { parseRule, TypeDiagCode } from "@wendoo/core/brain/compiler";
import { __test__usageCorpus as corpus, __test__grammar as grammar } from "@wendoo/core/brain/compiler/__test__";
import { buildInsertionContext, suggestTiles } from "@wendoo/core/brain/language-service";
import { type BrainTileOperatorDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  bag,
  CoreOpId,
  CoreTypeIds,
  FALSE_VALUE,
  mkBufferValueFromHex,
  mkCallDef,
  mkNumberValue,
  param,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
} from "@wendoo/core/runtime";

/**
 * The probe sensor `probe.keeps`, a boolean taking one bare buffer, a
 * conversion from a boolean to a buffer, and one from the corpus struct
 * `Flash` to a number.
 */
function probeModule(): WendooModule {
  return {
    id: "waiting-value-probe",
    install(api) {
      api.registerHostSensor(
        createHostSensor({
          key: "probe.keeps",
          actionId: TARGET_ACTION_ID_BASE + 910,
          fnId: TARGET_FUNC_ID_BASE + 910,
          callDef: mkCallDef(bag(param("anon.buffer", { anonymous: true }))),
          fn: { exec: () => FALSE_VALUE },
          outputType: CoreTypeIds.Boolean,
        })
      );
      api.registerConversion({
        id: TARGET_FUNC_ID_BASE + 911,
        fromType: CoreTypeIds.Boolean,
        toType: CoreTypeIds.Buffer,
        cost: 1,
        fn: { exec: () => mkBufferValueFromHex("01") },
      });
      api.registerConversion({
        id: TARGET_FUNC_ID_BASE + 912,
        fromType: corpus.typeIdOf("Flash"),
        toType: CoreTypeIds.Number,
        cost: 1,
        fn: { exec: () => mkNumberValue(0) },
      });
    },
  };
}

const kCloseParen = mkControlFlowTileId(CoreControlFlowId.CloseParen);
const kRank = "tile.accessor->struct:<Seat>->rank";
const kAssign = mkOperatorTileId(CoreOpId.Assign);
/** A variable of the `any` type. */
const kAnything = new BrainTileVariableDef("probe.anything", "anything", CoreTypeIds.Any, "probe-anything");

/** The comparisons, each of which reads a number to a boolean. */
const kComparisons = [
  CoreOpId.EqualTo,
  CoreOpId.NotEqualTo,
  CoreOpId.LessThan,
  CoreOpId.LessThanOrEqualTo,
  CoreOpId.GreaterThan,
  CoreOpId.GreaterThanOrEqualTo,
].map(mkOperatorTileId);

describe("the tile picker after an open value not accepted where it stands", () => {
  let services: BrainServices;
  let tile: (name: string) => IBrainTileDef;
  let aimSensor: IBrainActionTileDef;

  before(() => {
    services = __test__removeCoreValueShapers(
      createWendooEnvironment({ modules: [coreModule(), corpus.module(), probeModule()] }).brainServices
    );
    const catalog = services.edit.tiles;
    const harness = grammar.createHarness(services, { firstFnId: 55000 });
    const aim = catalog.get("tile.actuator->corpus.aim") as IBrainActionTileDef;
    aimSensor = harness.mkSensor(aim.action.callDef.callSpec, true);
    tile = (name) => {
      if (name === "(") return catalog.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
      if (name === ")") return catalog.get(kCloseParen)!;
      if (name === "aim-sensor") return aimSensor;
      if (name === "keeps") return catalog.get("tile.sensor->probe.keeps")!;
      if (name === "equal-to") return catalog.get(mkOperatorTileId(CoreOpId.EqualTo))!;
      if (name === "neg") return catalog.get(mkOperatorTileId(CoreOpId.Negate))!;
      if (name === "=") return catalog.get(kAssign)!;
      if (name === "$anything") return kAnything;
      if (name === "1") return corpus.valueTile(catalog, "number", "literal");
      if (name === "nil") return catalog.get(mkLiteralTileId(CoreTypeIds.Nil, "nil"))!;
      if (name.startsWith(".")) {
        const [, struct, field] = name.split(".");
        return catalog.get(`tile.accessor->struct:<${struct}>->${field}`)!;
      }
      if (name.startsWith("$")) return corpus.valueTile(catalog, name.slice(1), "variable");
      if (name.startsWith("#")) return catalog.get(`tile.parameter->corpus.${name.slice(1)}`)!;
      const found =
        catalog.get(`tile.actuator->corpus.${name}`) ??
        catalog.get(`tile.sensor->corpus.${name}`) ??
        catalog.get(`tile.modifier->corpus.${name}`);
      assert.ok(found, name);
      return found;
    };
  });

  /** The tile ids the picker offers after `names` on `side`, sorted. */
  const offers = (names: string[], side: RuleSide = RuleSide.Do): string[] => {
    const context = buildInsertionContext({ side, existingTiles: List.from(names.map(tile)) });
    const offer = suggestTiles(context, List.from([services.edit.tiles]), services);
    return [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef.tileId).sort();
  };

  /**
   * Whether the compiler accepts `names` alone on `side`: no parse diagnostic
   * and no type diagnostic but `DataTypeConverted`.
   */
  const accepts = (names: string[], side: RuleSide = RuleSide.Do): boolean => {
    const tiles = List.from(names.map(tile));
    const none = List.empty<IBrainTileDef>();
    const onWhen = side === RuleSide.When;
    const rule = parseRule(
      onWhen ? tiles : none,
      onWhen ? none : tiles,
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    return (
      (onWhen ? rule.whenParseResult : rule.doParseResult).diags.size() === 0 &&
      rule.typeInfo.diags.toArray().every((diag) => diag.code === TypeDiagCode.DataTypeConverted)
    );
  };

  /**
   * Asserts that `found` holds each of `readers` and holds infix operators
   * alone: no closing parenthesis, no word of the call and no value start (a
   * prefix operator among them).
   */
  const assertReadersOnly = (found: string[], readers: readonly string[]): void => {
    for (const reader of readers) assert.ok(found.includes(reader), `${reader} in ${found.join(" ")}`);
    for (const tileId of found) {
      const offered = services.edit.tiles.get(tileId);
      const infix = offered?.kind === "operator" && (offered as BrainTileOperatorDef).op.parse.fixity === "infix";
      assert.ok(infix, `${tileId} is not an infix operator`);
    }
  };

  test("nothing is offered after a bare value of a type no reader reads to the argument's type", () => {
    // A buffer in `banner`'s string argument: `top` would end it there.
    assert.deepEqual(offers(["banner", "$buffer"]), []);
    // A buffer in `beep`'s number argument: `duration` would end it there.
    assert.deepEqual(offers(["beep", "$buffer"]), []);
    // A number in `burst`'s `Piece` argument: a `Flash` would end it there.
    assert.deepEqual(offers(["burst", "1"]), []);
    // A buffer in `place`'s struct argument, after a position word.
    assert.deepEqual(offers(["place", "above", "$buffer"]), []);
    // A number in the buffer argument of `keeps`: a comparison would end it,
    // and the arithmetic operators give a number, which the argument does not take.
    assert.deepEqual(offers(["keeps", "1"], RuleSide.When), []);
  });

  test("nothing is offered after a parameter's value of a type no reader reads to the parameter's type", () => {
    // A number as the value of the first `place`, a `Spot`: the second `place` would end it.
    assert.deepEqual(offers(["travel", "#place", "1"]), []);
  });

  test("nothing is offered after a value in a group of its own that no reader reads, the closing parenthesis included", () => {
    assert.deepEqual(offers(["burst", "(", "1"]), []);
    assert.deepEqual(offers(["banner", "(", "$buffer"]), []);
  });

  test("on a WHEN side in a group, nothing is offered after the inline sensor's value that no reader reads", () => {
    // An equal-to or the closing parenthesis would end the number in the
    // sensor's `Spot` argument.
    assert.deepEqual(offers(["(", "aim-sensor", "1"], RuleSide.When), []);
  });

  test("a number in a group of its own with readers is offered its readers, and the side a reader leads to is accepted", () => {
    // The comparisons read the number to a boolean, which converts to the
    // buffer `keeps` takes. The closing parenthesis is not offered: once the
    // group closes, a comparison ends the sensor's argument value instead of
    // reading the group.
    assertReadersOnly(offers(["keeps", "(", "1"], RuleSide.When), kComparisons);
    assert.equal(accepts(["keeps", "(", "1", ")"], RuleSide.When), false);
    assert.deepEqual(offers(["keeps", "(", "1", ")"], RuleSide.When), []);
    assert.equal(accepts(["keeps", "(", "1", "equal-to", "1", ")"], RuleSide.When), true);
  });

  test("a number in a group inside a group keeps its closing parenthesis, which a comparison reads", () => {
    // The inner group closes inside the outer one, where every operator
    // extends the value, so a comparison reads the closed inner group.
    const side = ["keeps", "(", "(", "1"];
    const found = offers(side, RuleSide.When);
    assert.ok(found.includes(kCloseParen), found.join(" "));
    assertReadersOnly(
      found.filter((tileId) => tileId !== kCloseParen),
      kComparisons
    );
    assert.equal(accepts([...side, ")", "equal-to", "1", ")"], RuleSide.When), true);
  });

  test("a number under a prefix operator in a group of its own is offered the comparisons that read the prefix expression", () => {
    // A comparison takes `neg 1` as its left operand and reads it to a boolean,
    // which converts to the buffer `keeps` takes.
    const side = ["keeps", "(", "neg", "1"];
    assertReadersOnly(offers(side, RuleSide.When), kComparisons);
    assert.equal(accepts([...side, "equal-to", "1", ")"], RuleSide.When), true);
  });

  test("a number under two prefix operators in a group of its own is offered the comparisons that read the outer prefix expression", () => {
    const side = ["keeps", "(", "neg", "neg", "1"];
    assertReadersOnly(offers(side, RuleSide.When), kComparisons);
    assert.equal(accepts([...side, "equal-to", "1", ")"], RuleSide.When), true);
  });

  test("a struct under a prefix operator in a group of its own is offered the comparisons that read the prefix expression, and its accessor", () => {
    // `neg` takes a `Flash` by its conversion to a number, and the number its
    // field `strength` gives; a comparison makes a boolean of either, which
    // converts to the buffer `keeps` takes.
    const side = ["keeps", "(", "neg", "$Flash"];
    const strength = "tile.accessor->struct:<Flash>->strength";
    const found = offers(side, RuleSide.When);
    assert.ok(found.includes(strength), found.join(" "));
    assertReadersOnly(
      found.filter((tileId) => tileId !== strength),
      kComparisons
    );
    assert.equal(accepts([...side, "equal-to", "1", ")"], RuleSide.When), true);
    assert.ok(offers([...side, ".Flash.strength"], RuleSide.When).includes(mkOperatorTileId(CoreOpId.EqualTo)));
    assert.equal(accepts([...side, ".Flash.strength", "equal-to", "1", ")"], RuleSide.When), true);
  });

  test("nothing is offered after a value under a prefix operator that no reader reads", () => {
    // A number in `burst`'s `Piece` argument: no operator over `neg 1` gives a `Piece`.
    assert.deepEqual(offers(["burst", "neg", "1"]), []);
    // In the sensor's argument value a comparison ends the value instead of reading `neg 1`.
    assert.deepEqual(offers(["keeps", "neg", "1"], RuleSide.When), []);
  });

  test("a struct in a group of its own whose accessor is accepted keeps its closing parenthesis", () => {
    // `rank`, a number, is what `beep` takes, and `tag`, a string, converts to
    // one; an accessor reads the closed group as it reads the value.
    const side = ["beep", "(", "$Seat"];
    assert.deepEqual(offers(side), [kCloseParen, kRank, "tile.accessor->struct:<Seat>->tag"].sort());
    assert.equal(accepts([...side, ")", ".Seat.rank"]), true);
  });

  test("the nil literal fills a typed argument as placed and waits for nothing: the call's words are offered", () => {
    // Type checking takes the nil literal in any slot, bare or as a parameter's value.
    const words = offers(["beep", "nil"]);
    assert.ok(words.includes("tile.parameter->corpus.duration"), words.join(" "));
    assert.ok(accepts(["beep", "nil", "#duration", "1"]));
  });

  test("the assignment operator reads a waiting value it can assign to, where the target takes every value", () => {
    // `$anything` waits as the value assigned to a number; an assignment to it
    // stores the value it is given, which `$number` then takes.
    assert.deepEqual(offers(["$number", "=", "$anything"]), [kAssign]);
    assert.equal(accepts(["$number", "=", "$anything"]), false);
    assert.equal(accepts(["$number", "=", "$anything", "=", "1"]), true);
  });

  test("the assignment operator reads no waiting value whose target type the place does not take, nor one in an argument", () => {
    // A buffer converts to no number, so an assignment to `$buffer` stores a
    // value `$number` does not take; no other reader reads a buffer.
    assert.deepEqual(offers(["$number", "=", "$buffer"]), []);
    // The assignment operator does not stand in an argument value.
    assert.deepEqual(offers(["beep", "$anything"]), []);
  });

  test("a value an argument of the `any` type holds waits for nothing: the call's words are offered", () => {
    const words = offers(["configure", "#fallback", "$buffer"]);
    assert.ok(words.includes("tile.parameter->corpus.amount"), words.join(" "));
    assert.ok(accepts(["configure", "#fallback", "$buffer", "#amount", "1"]));
  });

  test("a value a conversion fits waits for nothing: the call's words are offered", () => {
    // A string converts to the number `beep` takes.
    const words = offers(["beep", "$string"]);
    assert.ok(words.includes("tile.parameter->corpus.duration"), words.join(" "));
    assert.ok(accepts(["beep", "$string", "#duration", "1"]));
  });
});

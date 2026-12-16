/**
 * The tile picker inside the argument value of a call whose result waits for
 * a reader (invariant 22 of `tile-suggestions.instructions.md`). Such a call
 * takes a tile into its arguments only where something makes its result
 * readable: a reader of the closed group holding exactly the call, an infix
 * operator reading its result, or a word that ends it: a modifier, or the
 * word of a parameter that declares `optionalValue`, with which as its last
 * tile the call is complete. The picker asks this of a single word, tried
 * where the question stands. Where the call's open argument value is not
 * settled -- it is unfinished, a group or a call inside it is open, or a bare
 * value waits for a reader -- the word is tried after a finished value
 * standing in for the whole value, from the tile where the value starts: of
 * the parameter's type for a parameter's value, and for a bare value of each
 * type the call's anonymous arguments declare and of a type none declares,
 * any one of which keeps the call readable; a word placed at the position
 * itself would go into the inner call or the unclosed group, never to the
 * waiting call. Unless a reader reads the closed group holding exactly
 * the call or an infix operator reads its result, an argument tile goes into
 * the waiting call only where it is itself such a word, or the call takes one
 * right after it; and the call's bare value takes a type only where the call
 * takes such a word after a finished value of that type standing for the
 * whole value, from the tile where the value starts, so a value inside a group
 * opened there, and an accessor after a struct there, is offered by the type
 * it gives that whole value.
 *
 * A word that ends the call keeps its result readable only where a reader
 * reads the result once the call has ended: the result reaches where the call
 * stands, or an accessor offered after it reaches a type taken there. Where
 * none does, the call takes nothing, though a word ends it.
 *
 * The stated limit: a struct sensor whose ending word another tile -- a value
 * or another word -- must precede is offered where its result waits only as
 * the whole content of a group, whose closed form an accessor reads; a word
 * that starts a sequence ending on a parameter's value goes into a waiting
 * call only in a group. Its tests assert the positive in a group, and that on
 * a side holding the sensor bare by editing, once the tiles before its ending
 * word stand, the word is offered and the side walks to an accepted side.
 *
 * The sides are on the nested-call probe (`__fixtures__/nested-call-probe.ts`,
 * its header lists every call and its spec), in the environment of the family
 * that holds the sensors a suite names, except two tests on the usage corpus
 * (`__test__usageCorpus`), which nest an inline twin of the corpus's head-only
 * `steer` in another call's argument (`corpusWithInlineSteer`). `takeNumber`
 * takes a number, so the struct `Outer` every `outer...` sensor gives waits there for
 * a reader; the accessor `n` reads it to a number. Every walk to an accepted
 * side places each tile where the picker offers it and ends on a side
 * `parseRule` gives no parse diagnostic and no type diagnostic but
 * `DataTypeConverted`.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment, List } from "@wendoo/core";
import { type BrainServices, type IBrainTileDef, type ITileCatalog, RuleSide, TilePlacement } from "@wendoo/core/brain";
import { parseRule, TypeDiagCode } from "@wendoo/core/brain/compiler";
import { __test__usageCorpus as corpus } from "@wendoo/core/brain/compiler/__test__";
import { buildInsertionContext, suggestTiles } from "@wendoo/core/brain/language-service";
import { BrainTileSensorDef } from "@wendoo/core/brain/tiles";
import { CoreOpId } from "@wendoo/core/runtime";

import { type ProbeFamily, nestedCallProbe as probe } from "./__fixtures__/nested-call-probe";

/**
 * The usage corpus's services, with an inline twin of its head-only `steer`
 * registered: the same action under an inline sensor tile, which stands in
 * another call's argument where the head-only one may not.
 */
function corpusWithInlineSteer(): { services: BrainServices; steer: IBrainTileDef } {
  const services = createWendooEnvironment({ modules: [coreModule(), corpus.module()] }).brainServices;
  const headOnly = services.edit.tiles.get("tile.sensor->corpus.steer") as BrainTileSensorDef;
  const steer = new BrainTileSensorDef("corpus.steer-inline", headOnly.action, {
    placement: TilePlacement.EitherSide | TilePlacement.Inline,
  });
  services.edit.tiles.registerTileDef(steer);
  return { services, steer };
}

/** The tile id of a core operator. */
const opId = (op: string): string => `tile.op->${op}`;

/**
 * Asks the picker and the compiler about sides in `services` with the one
 * catalog `catalog`; `tileOf` resolves a short name to a tile.
 */
function questions(services: BrainServices, catalog: ITileCatalog, tileOf: (name: string) => IBrainTileDef) {
  const catalogs = List.from([catalog]);
  /** The tiles the picker offers after `tiles` on `side`. */
  const offerTiles = (tiles: readonly IBrainTileDef[], side: RuleSide): IBrainTileDef[] => {
    const context = buildInsertionContext({ side, existingTiles: List.from(tiles) });
    const offer = suggestTiles(context, catalogs, services);
    return [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef);
  };
  /** The tile ids the picker offers after `names` on `side`. */
  const offers = (names: readonly string[], side: RuleSide): string[] =>
    offerTiles(names.map(tileOf), side).map((tile) => tile.tileId);
  /** Whether the compiler accepts `tiles` alone on `side`: no parse diagnostic, no type diagnostic but `DataTypeConverted`. */
  const acceptsTiles = (tiles: readonly IBrainTileDef[], side: RuleSide): boolean => {
    const placed = List.from(tiles);
    const none = List.empty<IBrainTileDef>();
    const onWhen = side === RuleSide.When;
    const rule = parseRule(
      onWhen ? placed : none,
      onWhen ? none : placed,
      catalogs,
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    return (
      (onWhen ? rule.whenParseResult : rule.doParseResult).diags.size() === 0 &&
      rule.typeInfo.diags.toArray().every((diag) => diag.code === TypeDiagCode.DataTypeConverted)
    );
  };
  /** Places each of `steps` after `names` where the picker offers it, then asserts the side is accepted. */
  const walksToAccepted = (names: readonly string[], steps: readonly string[], side: RuleSide): void => {
    const placed = [...names];
    for (const step of steps) {
      const offered = offers(placed, side);
      assert.ok(offered.includes(tileOf(step).tileId), `${step} offered after ${placed.join(" ")}`);
      placed.push(step);
    }
    assert.ok(acceptsTiles(placed.map(tileOf), side), `${placed.join(" ")} accepted`);
  };
  /** Asserts that each of `offered` is offered after `names` on the DO side and none of `withheld` is. */
  const offersAndWithholds = (names: readonly string[], offered: readonly string[], withheld: readonly string[]) => {
    const ids = offers(names, RuleSide.Do);
    for (const name of offered) {
      assert.ok(ids.includes(tileOf(name).tileId), `${name} offered after ${names.join(" ")}`);
    }
    for (const name of withheld) {
      assert.ok(!ids.includes(tileOf(name).tileId), `${name} withheld after ${names.join(" ")}`);
    }
  };
  return { offers, walksToAccepted, offersAndWithholds };
}

/** The questions of `questions` over core's module and the probe module of `family`, with the tests' short names. */
function probeQuestions(family: ProbeFamily) {
  const services = createWendooEnvironment({ modules: [coreModule(), probe.module(family)] }).brainServices;
  const catalog = services.edit.tiles;
  /** The tile id of a short name: a parenthesis, a probe value or word, an `Outer` accessor, or a probe call. */
  const idOf = (name: string): string => {
    if (name === "(") return probe.openParenId;
    if (name === ")") return probe.closeParenId;
    if (name === "1") return probe.literalId("number");
    if (name === "text") return probe.literalId("string");
    if (name === "true") return probe.trueId;
    if (name === "$Inner") return probe.literalId("Inner");
    if (name === "$Outer") return probe.literalId("Outer");
    if (name === "neg") return opId(CoreOpId.Negate);
    if (name === ".m" || name === ".s") return probe.accessorId("Inner", name.slice(1));
    if (name.startsWith(".")) return probe.accessorId("Outer", name.slice(1));
    if (name === "fast" || name === "slow") return probe.modifierId(name);
    if (name === "amount" || name === "toggle") return probe.parameterId(name);
    if (name === "takeNumber") return probe.actuatorId(name);
    return probe.sensorId(name);
  };
  const tileOf = (name: string): IBrainTileDef => {
    const found = catalog.get(idOf(name));
    assert.ok(found, idOf(name));
    return found;
  };
  return { tileOf, ask: questions(services, catalog, tileOf) };
}

describe("a call whose result waits for a reader while a value inside its argument is open", () => {
  let tileOf: (name: string) => IBrainTileDef;
  let ask: ReturnType<typeof questions>;

  before(() => {
    ({ tileOf, ask } = probeQuestions("endingWord"));
  });

  test("after a struct sensor with arguments and the same sensor inside its number, the inner call's accessors, modifier and number are offered", () => {
    // `fast` placed here goes to the inner `outerOf`; once the inner call's
    // value is finished, the outer `outerOf` takes `fast` too, after which
    // its accessor `n` reads its result to the number `takeNumber` takes.
    const side = ["takeNumber", "outerOf", "outerOf"];
    const offered = ask.offers(side, RuleSide.Do);
    for (const name of [".n", "fast", "1"]) {
      assert.ok(offered.includes(tileOf(name).tileId), `${name} in ${offered.join(" ")}`);
    }
    ask.walksToAccepted(side, [".n", "fast", ".n"], RuleSide.Do);
  });

  test("after a struct sensor with arguments and an unclosed group holding a number, the closing parenthesis and the arithmetic operators are offered", () => {
    const side = ["takeNumber", "outerOf", "(", "1"];
    const offered = ask.offers(side, RuleSide.Do);
    for (const id of [
      probe.closeParenId,
      ...[CoreOpId.Add, CoreOpId.Subtract, CoreOpId.Multiply, CoreOpId.Divide].map(opId),
    ]) {
      assert.ok(offered.includes(id), `${id} in ${offered.join(" ")}`);
    }
    ask.walksToAccepted(side, [")", "fast", ".n"], RuleSide.Do);
  });

  test("after a struct sensor with arguments and a sensor requiring a struct, a value of that struct and one a conversion reaches are offered", () => {
    // `sizeOfInner` is incomplete: a word placed here would stand in its
    // missing value. A boolean reaches the `Inner` it requires by conversion.
    const side = ["takeNumber", "outerOf", "sizeOfInner"];
    const offered = ask.offers(side, RuleSide.Do);
    for (const name of ["$Inner", "true"]) {
      assert.ok(offered.includes(tileOf(name).tileId), `${name} in ${offered.join(" ")}`);
    }
    ask.walksToAccepted(side, ["true", "fast", ".n"], RuleSide.Do);
  });

  test("three calls deep, the innermost call's word is offered and the walk ends on the outer waiting call's word", () => {
    // `numberOf` fits the number `outerOf` takes; the innermost `outerOf` fits
    // the `Outer` `numberOf` takes; only the outer `outerOf` waits.
    const side = ["takeNumber", "outerOf", "numberOf", "outerOf"];
    assert.ok(ask.offers(side, RuleSide.Do).includes(tileOf("fast").tileId));
    ask.walksToAccepted(side, ["fast", "slow", "fast", ".n"], RuleSide.Do);
  });

  test("a waiting call that declares no word offers nothing inside its argument where nothing can make its result readable, and is not offered where its result waits", () => {
    // `outerFrom` takes no word, and no operator reads an `Outer` to a number.
    assert.deepEqual(ask.offers(["takeNumber", "outerFrom", "outerOf"], RuleSide.Do), []);
    assert.deepEqual(ask.offers(["takeNumber", "outerFrom", "(", "1"], RuleSide.Do), []);
    assert.ok(!ask.offers(["takeNumber"], RuleSide.Do).includes(tileOf("outerFrom").tileId));
  });

  test("a waiting call whose result a closed group makes readable is offered the closing parenthesis, then the accessor", () => {
    const offered = ask.offers(["takeNumber", "(", "outerOf", "1"], RuleSide.Do);
    assert.ok(offered.includes(probe.closeParenId), offered.join(" "));
    ask.walksToAccepted(["takeNumber", "(", "outerOf", "1"], [")", ".n"], RuleSide.Do);
    // The same holds for a call that declares no word.
    ask.walksToAccepted(["takeNumber", "(", "outerFrom", "1"], [")", ".n"], RuleSide.Do);
  });

  test("a sensor whose word comes before its required value is not offered where its result waits, and nothing is offered inside it there", () => {
    // `outerWordFirst` is seq(optional fast, number): `fast` leaves it waiting
    // for its number, and after the number no word ends it.
    assert.ok(!ask.offers(["takeNumber"], RuleSide.Do).includes(tileOf("outerWordFirst").tileId));
    for (const side of [
      ["takeNumber", "outerWordFirst"],
      ["takeNumber", "outerWordFirst", "fast"],
      ["takeNumber", "outerWordFirst", "fast", "1"],
      ["takeNumber", "outerWordFirst", "fast", "outerOf"],
      ["takeNumber", "outerWordFirst", "fast", "(", "1"],
    ]) {
      assert.deepEqual(ask.offers(side, RuleSide.Do), [], side.join(" "));
    }
    ask.walksToAccepted(["takeNumber", "("], ["outerWordFirst", "fast", "1", ")", ".n"], RuleSide.Do);
  });

  test("a sensor whose words come before a parameter's value that ends it is not offered where its result waits, and nothing is offered inside it there", () => {
    // `outerMaybeFastAmount` is seq(optional fast, amount): its last tile is
    // the value of `amount`, which does not declare `optionalValue`.
    assert.ok(!ask.offers(["takeNumber"], RuleSide.Do).includes(tileOf("outerMaybeFastAmount").tileId));
    for (const side of [
      ["takeNumber", "outerMaybeFastAmount"],
      ["takeNumber", "outerMaybeFastAmount", "fast"],
      ["takeNumber", "outerMaybeFastAmount", "amount"],
    ]) {
      assert.deepEqual(ask.offers(side, RuleSide.Do), [], side.join(" "));
    }
    ask.walksToAccepted(["takeNumber", "("], ["outerMaybeFastAmount", "amount", "1", ")", ".n"], RuleSide.Do);
  });

  test("a sensor complete with no argument whose word starts a sequence is offered with its accessors where its result waits, its word only in a group", () => {
    // `outerMaybeWordFirst` is optional(seq(slow, number)): `slow` leaves it
    // waiting for its number, after which no word ends it.
    assert.ok(ask.offers(["takeNumber"], RuleSide.Do).includes(tileOf("outerMaybeWordFirst").tileId));
    const offered = ask.offers(["takeNumber", "outerMaybeWordFirst"], RuleSide.Do);
    assert.ok(offered.includes(tileOf(".n").tileId), offered.join(" "));
    assert.ok(!offered.includes(tileOf("slow").tileId), offered.join(" "));
    ask.walksToAccepted(["takeNumber", "outerMaybeWordFirst"], [".n"], RuleSide.Do);
    ask.walksToAccepted(["takeNumber", "("], ["outerMaybeWordFirst", "slow", "1", ")", ".n"], RuleSide.Do);
  });
});

describe("the bare value of a waiting call takes a type only where the call stays readable with a value of that type", () => {
  // Each sensor here gives an `Outer`, which waits in `takeNumber` for a
  // reader, and a word placed right after its tile ends it, so it is offered
  // bare. A value of a type goes into its bare argument only where the call
  // takes a word that ends it after a finished value of that type standing for
  // the whole value: the operands inside a group opened there, the accessors
  // after a struct value there, and the value at the argument's start are all
  // held to it. A string selects a choice option with no word, after which
  // nothing reads the result; the same tile standing as the whole content of a
  // group of its own is read once that group closes. A value standing in the
  // argument that selects an option with no word as it stands leaves the call
  // readable where a value of another type keeps the word reachable, and the
  // accessors that give such a type are offered after it.
  let ask: ReturnType<typeof questions>;

  before(() => {
    ({ ask } = probeQuestions("valueTypeChoice"));
  });

  test("`outerMaybeNumberFastOrText`: a number goes into a group in its argument and a string does not; after an `Inner` there `m` is offered and `s` is not", () => {
    // choice(seq(optional number, fast), string): the string option has no word.
    const sensor = "outerMaybeNumberFastOrText";
    ask.offersAndWithholds(["takeNumber", sensor], ["1", "fast"], ["text"]);
    ask.offersAndWithholds(["takeNumber", sensor, "("], ["1"], ["text"]);
    ask.offersAndWithholds(["takeNumber", sensor, "$Inner"], [".m"], [".s"]);
    ask.walksToAccepted(["takeNumber", sensor], ["(", "1", ")", "fast", ".n"], RuleSide.Do);
    ask.walksToAccepted(["takeNumber", sensor], ["$Inner", ".m", "fast", ".n"], RuleSide.Do);
  });

  test("`outerMaybeNumberFastOrText` as the whole content of a group of its own takes a string, since an accessor reads the closed group", () => {
    const sensor = "outerMaybeNumberFastOrText";
    ask.offersAndWithholds(["takeNumber", "(", sensor], ["text"], []);
    ask.offersAndWithholds(["takeNumber", "(", sensor, "("], ["text"], []);
    ask.offersAndWithholds(["takeNumber", "(", sensor, "$Inner"], [".s"], []);
    ask.walksToAccepted(["takeNumber", "(", sensor], ["text", ")", ".n"], RuleSide.Do);
    ask.walksToAccepted(["takeNumber", "(", sensor], ["$Inner", ".s", ")", ".n"], RuleSide.Do);
  });

  test("`outerMaybeNumberMaybeTextMaybeFast`: both bare types leave its word reachable, so nothing is withheld", () => {
    // bag(optional number, optional string, optional fast).
    const sensor = "outerMaybeNumberMaybeTextMaybeFast";
    ask.offersAndWithholds(["takeNumber", sensor], ["1", "text", "fast", ".n"], []);
    ask.offersAndWithholds(["takeNumber", sensor, "("], ["1", "text"], []);
    ask.offersAndWithholds(["takeNumber", sensor, "$Inner"], [".m", ".s"], []);
    ask.walksToAccepted(["takeNumber", sensor], ["(", "text", ")", "fast", ".n"], RuleSide.Do);
    ask.walksToAccepted(["takeNumber", sensor], ["$Inner", ".s", "fast", ".n"], RuleSide.Do);
  });

  test("`outerMaybeAnythingFastOrText`: a string goes where its trial says, to the `any` option, so it is offered with every other value and the prefix operators", () => {
    // choice(seq(optional any, fast), string): every value, a string
    // included, takes the `any` option, whose word stays reachable; each type
    // is asked by its own trial.
    const sensor = "outerMaybeAnythingFastOrText";
    ask.offersAndWithholds(["takeNumber", sensor], ["1", "text", "$Outer", "neg", "fast"], []);
    ask.offersAndWithholds(["takeNumber", sensor, "("], ["1", "text", "$Outer", "neg"], []);
    ask.offersAndWithholds(["takeNumber", sensor, "neg"], ["1"], []);
    ask.offersAndWithholds(["takeNumber", sensor, "$Inner"], [".m", ".s"], []);
    ask.walksToAccepted(["takeNumber", sensor], ["(", "text", ")", "fast", ".n"], RuleSide.Do);
    ask.walksToAccepted(["takeNumber", sensor], ["(", "neg", "1", ")", "fast", ".n"], RuleSide.Do);
    ask.walksToAccepted(["takeNumber", sensor], ["$Inner", ".s", "fast", ".n"], RuleSide.Do);
  });

  test("`outerMaybeInnerFastOrNumber`: after an `Outer` in its argument `inner` is offered and `n` is not; in a group an `Inner` is and a number is not", () => {
    // choice(seq(optional Inner, fast), number): the number option has no word.
    const sensor = "outerMaybeInnerFastOrNumber";
    ask.offersAndWithholds(["takeNumber", sensor], ["$Inner", "$Outer", "fast"], ["1"]);
    ask.offersAndWithholds(["takeNumber", sensor, "$Outer"], [".inner"], [".n"]);
    ask.offersAndWithholds(["takeNumber", sensor, "("], ["$Inner"], ["1"]);
    ask.offersAndWithholds(["takeNumber", sensor, "$Inner"], ["fast"], [".m"]);
    ask.walksToAccepted(["takeNumber", sensor], ["$Outer", ".inner", "fast", ".n"], RuleSide.Do);
    ask.walksToAccepted(["takeNumber", sensor], ["(", "$Inner", ")", "fast", ".n"], RuleSide.Do);
  });

  test("`outerMaybeNumberFastOrTextSlowOrFlag`: a number and a string go into a group in its argument and a boolean does not", () => {
    // choice(seq(optional number, fast), seq(string, slow), boolean): the
    // boolean option has no word.
    const sensor = "outerMaybeNumberFastOrTextSlowOrFlag";
    ask.offersAndWithholds(["takeNumber", sensor], ["1", "text", "fast"], ["true"]);
    ask.offersAndWithholds(["takeNumber", sensor, "("], ["1", "text"], ["true"]);
    ask.walksToAccepted(["takeNumber", sensor], ["(", "1", ")", "fast", ".n"], RuleSide.Do);
    ask.walksToAccepted(["takeNumber", sensor], ["(", "text", ")", "slow", ".n"], RuleSide.Do);
  });

  test("`outerMaybeInnerFastOrOuter`: an `Outer` in its argument, bare or in a group, takes the option with no word as it stands, and `inner` is offered after it and `n` is not", () => {
    // choice(seq(optional Inner, fast), Outer): after an `Inner` standing for
    // the whole value `fast` ends the call, and the `Outer` field `inner`
    // gives one.
    const sensor = "outerMaybeInnerFastOrOuter";
    ask.offersAndWithholds(["takeNumber", sensor], ["$Outer", "fast"], []);
    ask.offersAndWithholds(["takeNumber", sensor, "$Outer"], [".inner"], [".n"]);
    ask.offersAndWithholds(["takeNumber", sensor, "(", "$Outer"], [".inner"], [".n"]);
    ask.walksToAccepted(["takeNumber", sensor], ["$Outer", ".inner", "fast", ".n"], RuleSide.Do);
    ask.walksToAccepted(["takeNumber", sensor], ["(", "$Outer", ".inner", ")", "fast", ".n"], RuleSide.Do);
  });

  test("`outerMaybeInnerFastOrOuter` with a struct sensor in its argument whose `Outer` takes the option with no word offers that sensor's arguments, and the walk reads it through `inner`", () => {
    // The inner sensor's result is an `Outer`, which the outer call's option
    // with no word declares; once `fast` ends the inner call, its accessor
    // `inner` gives the `Inner` after which `fast` ends the outer call.
    const side = ["takeNumber", "outerMaybeInnerFastOrOuter", "outerMaybeNumberFastOrTextSlowOrFlag"];
    ask.offersAndWithholds(side, ["fast", "1"], []);
    ask.walksToAccepted(side, ["fast", ".inner", "fast", ".n"], RuleSide.Do);
  });

  test("`outerMaybeNumberFastOrAnything`: an `Outer` in its argument takes the `any` option, which has no word, as it stands, and `n` is offered after it and `flag` is not", () => {
    // choice(seq(optional number, fast), any): after a number standing for
    // the whole value `fast` ends the call; a boolean takes the `any` option.
    const sensor = "outerMaybeNumberFastOrAnything";
    ask.offersAndWithholds(["takeNumber", sensor], ["$Outer", "1", "fast"], []);
    ask.offersAndWithholds(["takeNumber", sensor, "$Outer"], [".n"], [".flag"]);
    ask.offersAndWithholds(["takeNumber", sensor, "(", "$Outer"], [".n"], [".flag"]);
    ask.walksToAccepted(["takeNumber", sensor], ["$Outer", ".n", "fast", ".n"], RuleSide.Do);
    ask.walksToAccepted(["takeNumber", sensor], ["(", "$Outer", ".n", ")", "fast", ".n"], RuleSide.Do);
  });
});

describe("a parameter's value in a waiting call is offered by the parameter's one type", () => {
  let ask: ReturnType<typeof questions>;

  before(() => {
    ({ ask } = probeQuestions("endingWord"));
  });

  test("a value of the parameter's type and one that converts to it are offered, bare and in a group, and walk to an accepted side", () => {
    // `outerAmountToggleSlow` is seq(amount, toggle, slow), placed bare here
    // by editing: no word ends it right after its tile. After `toggle`'s
    // value, whatever its type, `slow` ends the call; a number reaches the
    // boolean `toggle` takes by core's conversion.
    const side = ["takeNumber", "outerAmountToggleSlow", "amount", "1", "toggle"];
    ask.offersAndWithholds(side, ["true", "1"], []);
    ask.offersAndWithholds([...side, "("], ["true", "1"], []);
    ask.walksToAccepted(side, ["(", "true", ")", "slow", ".n"], RuleSide.Do);
    ask.walksToAccepted(side, ["(", "1", ")", "slow", ".n"], RuleSide.Do);
  });
});

describe("the stated limit: a struct sensor whose ending word another tile must precede is read in a group, and bare once that tile stands", () => {
  let ask: ReturnType<typeof questions>;

  before(() => {
    ({ ask } = probeQuestions("endingWord"));
  });

  /**
   * In a group of its own the sensor is offered and walks through `before`
   * and its ending word `word` to an accepted side; on the side holding it
   * bare by editing, once the tiles of `before` stand, `word` is offered and
   * the accessor `n` after it reads the result to an accepted side.
   */
  const holdsTheLimit = (sensor: string, before: readonly string[], word: string): void => {
    ask.walksToAccepted(["takeNumber", "("], [sensor, ...before, word, ")", ".n"], RuleSide.Do);
    ask.walksToAccepted(["takeNumber", sensor, ...before], [word, ".n"], RuleSide.Do);
  };

  test("`outerNumberMaybeFast` (a required value beside an optional word) is read in a group, and bare its word is offered once its value stands", () => {
    holdsTheLimit("outerNumberMaybeFast", ["1"], "fast");
  });

  test("`outerWordLast` (a word after a value in a sequence) is read in a group, and bare its word is offered once its value stands", () => {
    holdsTheLimit("outerWordLast", ["1"], "fast");
  });

  test("`outerAmountNumberSlow` (a parameter and a value before the word) is read in a group, and bare its word is offered once both stand", () => {
    holdsTheLimit("outerAmountNumberSlow", ["amount", "1", "1"], "slow");
  });

  test("`outerAmountToggleSlow` (two parameters before the word) is read in a group, and bare its word is offered once both stand", () => {
    holdsTheLimit("outerAmountToggleSlow", ["amount", "1", "toggle", "true"], "slow");
  });

  test("`outerNumberFastOrText` (a choice of which only the number's option reaches a word) is read in a group, and bare its word is offered once its number stands", () => {
    holdsTheLimit("outerNumberFastOrText", ["1"], "fast");
  });

  test("`outerFastAndSlow` (two required words) is read in a group, and bare its second word is offered once its first stands", () => {
    holdsTheLimit("outerFastAndSlow", ["fast"], "slow");
  });

  test("`outerFastThenSlow` (a sequence of two words) is read in a group, and bare its second word is offered once its first stands", () => {
    holdsTheLimit("outerFastThenSlow", ["fast"], "slow");
  });

  test("`outerMaybeFastSlowAmount` (complete alone) is read by its accessors right after its tile, and its word `slow`, which starts a sequence ending on a value, is offered in a group", () => {
    // `fast` ends the call where its result waits; `slow` leaves it waiting
    // for `amount` and its value, so no single word right after `slow` ends it.
    ask.walksToAccepted(["takeNumber"], ["outerMaybeFastSlowAmount", ".n"], RuleSide.Do);
    ask.walksToAccepted(["takeNumber"], ["outerMaybeFastSlowAmount", "fast", ".n"], RuleSide.Do);
    ask.walksToAccepted(
      ["takeNumber", "("],
      ["outerMaybeFastSlowAmount", "slow", "amount", "1", ")", ".n"],
      RuleSide.Do
    );
  });
});

describe("a corpus sensor whose result waits while an unclosed group in its argument is open", () => {
  test("after `within steer ( <a Seat>` the closing parenthesis is offered", () => {
    // `steer` gives an `Offset`, which `within`'s number argument does not
    // take; once its `Seat` value is finished it takes a direction word.
    const { services, steer } = corpusWithInlineSteer();
    const catalog = services.edit.tiles;
    const tileOf = (name: string): IBrainTileDef => {
      if (name === "steer") return steer;
      if (name === "(") return catalog.get(probe.openParenId)!;
      if (name === ")") return catalog.get(probe.closeParenId)!;
      if (name === "$Seat") return corpus.valueTile(catalog, "Seat", "variable");
      if (name === ".dx") return catalog.get("tile.accessor->struct:<Offset>->dx")!;
      const found = catalog.get(`tile.sensor->corpus.${name}`) ?? catalog.get(`tile.modifier->corpus.${name}`);
      assert.ok(found, name);
      return found;
    };
    const ask = questions(services, catalog, tileOf);
    const side = ["within", "steer", "(", "$Seat"];
    const offered = ask.offers(side, RuleSide.When);
    assert.ok(offered.includes(probe.closeParenId), offered.join(" "));
    ask.walksToAccepted(side, [")", "up", ".dx"], RuleSide.When);
  });
});

describe("a word that ends a call keeps its result readable only where a reader reads the result once the call has ended", () => {
  test("by editing, a number sensor in an `Outer` argument takes nothing: no reader makes a number an `Outer`", () => {
    // `slow` ends `numberOf`, but its number then waits for a reader no tile brings.
    const sides = probe.sides();
    assert.deepEqual(sides.offers(["takeOuter", "numberOf"]), []);
    assert.deepEqual(sides.offers(["takeOuter", "numberOf", "$Outer"]), []);
  });

  test("a struct sensor whose accessor reaches the argument's type takes its word and its value", () => {
    const sides = probe.sides();
    for (const next of ["fast", "1"]) assert.equal(sides.offered(["takeNumber", "outerOf"], next), true, next);
    sides.walks(["takeNumber"], ["outerOf", "fast", ".Outer.n"]);
    sides.walks(["takeNumber"], ["outerOf", "1", "fast", ".Outer.n"]);
  });

  test("on the usage corpus, a struct sensor no accessor of which reaches the argument's type takes nothing inside it, and one whose accessor does takes its word", () => {
    // `steer` gives an `Offset` (two numbers); `nearest` takes a `Glyph`,
    // `Piece` or `Plan`, which no accessor of an `Offset` reaches. In
    // `within`, a number argument, the accessor `dx` reads it.
    const { services, steer } = corpusWithInlineSteer();
    const catalog = services.edit.tiles;
    const tileOf = (name: string): IBrainTileDef => {
      if (name === "steer") return steer;
      if (name === ".dx") return catalog.get("tile.accessor->struct:<Offset>->dx")!;
      const found = catalog.get(`tile.sensor->corpus.${name}`) ?? catalog.get(`tile.modifier->corpus.${name}`);
      assert.ok(found, name);
      return found;
    };
    const ask = questions(services, catalog, tileOf);
    assert.deepEqual(ask.offers(["nearest", "steer"], RuleSide.When), []);
    assert.ok(ask.offers(["within", "steer"], RuleSide.When).includes(tileOf("up").tileId));
    ask.walksToAccepted(["within", "steer"], ["up", ".dx"], RuleSide.When);
  });
});

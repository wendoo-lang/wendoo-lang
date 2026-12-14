/**
 * The tile picker inside the argument value of a call whose result waits for
 * a reader (invariant 22 of `tile-suggestions.instructions.md`). Such a call
 * takes a tile into its arguments only where something makes its result
 * readable: a reader of the closed group holding exactly the call, an infix
 * operator reading its result, or a word that ends it: a modifier, or the
 * word of a parameter that declares `optionalValue`, with which as its last
 * tile the call is complete. The picker asks this of a single word, tried
 * where the question stands. Where a tile placed at the position goes inside
 * the call's open argument value -- the value is unfinished, or a group or a
 * call inside it is open -- the word is tried after a finished value standing
 * in for the whole value, from the tile where the value starts, of the type of
 * the argument that value fills as the tiles stand; a word placed at the
 * position itself would go into the inner call or the unclosed group, never
 * to the waiting call. Unless a reader reads the closed group holding exactly
 * the call or an infix operator reads its result, an argument tile goes into
 * the waiting call only where it is itself such a word, or the call takes one
 * right after it.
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
 * its header lists every call and its spec), except the last suite's, which
 * are on the usage corpus (`__test__usageCorpus`). `takeNumber` takes a
 * number, so the struct `Outer` every `outer...` sensor gives waits there for
 * a reader; the accessor `n` reads it to a number. Every walk to an accepted
 * side places each tile where the picker offers it and ends on a side
 * `parseRule` gives no parse diagnostic and no type diagnostic but
 * `DataTypeConverted`.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment, List } from "@wendoo/core";
import { type BrainServices, type IBrainTileDef, type ITileCatalog, RuleSide } from "@wendoo/core/brain";
import { parseRule, TypeDiagCode } from "@wendoo/core/brain/compiler";
import { __test__usageCorpus as corpus } from "@wendoo/core/brain/compiler/__test__";
import { buildInsertionContext, suggestTiles } from "@wendoo/core/brain/language-service";
import { CoreOpId } from "@wendoo/core/runtime";

import { nestedCallProbe as probe } from "./__fixtures__/nested-call-probe";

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
  return { offers, walksToAccepted };
}

/** The questions of `questions` over core's module and the probe module, with the short names the tests use. */
function probeQuestions() {
  const services = createWendooEnvironment({ modules: [coreModule(), probe.module()] }).brainServices;
  const catalog = services.edit.tiles;
  /** The tile id of a short name: a parenthesis, a probe value or word, an `Outer` accessor, or a probe call. */
  const idOf = (name: string): string => {
    if (name === "(") return probe.openParenId;
    if (name === ")") return probe.closeParenId;
    if (name === "1") return probe.literalId("number");
    if (name === "true") return probe.trueId;
    if (name === "$Inner") return probe.literalId("Inner");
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
    ({ tileOf, ask } = probeQuestions());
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

describe("the stated limit: a struct sensor whose ending word another tile must precede is read in a group, and bare once that tile stands", () => {
  let ask: ReturnType<typeof questions>;

  before(() => {
    ({ ask } = probeQuestions());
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
    const services = createWendooEnvironment({ modules: [coreModule(), corpus.module()] }).brainServices;
    const catalog = services.edit.tiles;
    const tileOf = (name: string): IBrainTileDef => {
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

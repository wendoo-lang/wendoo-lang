/**
 * The tile picker judges a value by one reach through operators ("The Tile
 * Picker Against the Rules" of `docs/devs/call-spec-matching.md`): a complete
 * expression of a type reaches a type its place takes when it is taken where
 * it stands, or an infix operator other than assignment that the picker offers
 * there binds to the whole expression and gives, over some right operand, a
 * type that reaches in turn, each operator binding no tighter than the one
 * before it. A closed group of a struct type is also taken where an accessor
 * reads it to a field that reaches; an operator expression outside a group
 * takes no accessor. A call open at the expression's end keeps the operators
 * its last argument value takes (after a sensor's argument value, the
 * arithmetic ones), so none of them carries the expression on; where a value
 * starts, a sensor that one word right after its tile ends is judged as
 * ending in that word, holding none, and any other sensor not complete alone
 * as ending in its argument value. Every infix operator offer, the right
 * operand's target, the closing parenthesis, a value start, the accessors
 * after a value and the nil literal read that reach.
 *
 * The sides are on the nested-call probe (`__fixtures__/nested-call-probe.ts`,
 * whose header lists every call, struct and operator). `checkInner`, a
 * statement-level sensor, takes an `Inner`, which a boolean converts to; a
 * number, a string or an enum reaches it only through a comparison, which the
 * value mode of a sensor's argument does not take outside a group, and which is
 * placed on a WHEN side only. `watch outer` takes an `Outer`, which no boolean
 * reaches. Each offered path is walked to a side `parseRule` gives no parse
 * diagnostic and no type diagnostic but `DataTypeConverted`, placing each tile
 * where the picker offers it.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { List } from "@wendoo/core";
import { type IBrainTileDef, RuleSide } from "@wendoo/core/brain";
import { parseRule, TypeDiagCode } from "@wendoo/core/brain/compiler";
import { buildInsertionContext, suggestTiles } from "@wendoo/core/brain/language-service";
import { BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import { CoreOpId, CoreTypeIds } from "@wendoo/core/runtime";

import { type ProbeFamily, nestedCallProbe as probe } from "./__fixtures__/nested-call-probe";

/** The struct whose accessor each short name `.field` of the tests names. */
const kFieldOwners: Record<string, string> = {
  m: "Inner",
  s: "Inner",
  n: "Outer",
  flag: "Outer",
  inner: "Outer",
  level: "Dial",
  txt: "Leaf",
};

/** The core operators the tests name, by short name. */
const kOperators: Record<string, string> = {
  add: CoreOpId.Add,
  sub: CoreOpId.Subtract,
  mul: CoreOpId.Multiply,
  lt: CoreOpId.LessThan,
  eq: CoreOpId.EqualTo,
  ne: CoreOpId.NotEqualTo,
  and: CoreOpId.And,
  or: CoreOpId.Or,
  not: CoreOpId.Not,
  neg: CoreOpId.Negate,
};

/** A variable of the nil type, which equal-to compares with nil. */
const kNilVariable = new BrainTileVariableDef("nest.var.nil", "nest.nil", CoreTypeIds.Nil, "nest.var.nil");

/** The picker and compiler questions over the probe environment of `families`, by the tests' short names. */
function probeQuestions(...families: ProbeFamily[]) {
  const env = probe.createEnvironment(...families);
  env.catalog.registerTileDef(kNilVariable);
  /** The tile id of a short name: a parenthesis, an operator, a literal, a probe value, accessor, word or call. */
  const idOf = (name: string): string => {
    if (name === "(") return probe.openParenId;
    if (name === ")") return probe.closeParenId;
    if (name in kOperators) return `tile.op->${kOperators[name]}`;
    if (name === "loosely" || name === "tightly" || name === "over") return probe.hostOperatorId(name);
    if (name === "true") return probe.trueId;
    if (name === "nil") return "tile.literal->nil:<nil>->nil";
    if (name === "1") return probe.literalId("number");
    if (name === "text") return probe.literalId("string");
    if (name === "$nil") return kNilVariable.tileId;
    if (name === "$InnerVar") return probe.variableId("Inner");
    if (name.startsWith("$")) return probe.literalId(name.slice(1));
    if (name.startsWith(".")) return probe.accessorId(kFieldOwners[name.slice(1)], name.slice(1));
    if (name === "fast" || name === "slow") return probe.modifierId(name);
    if (name === "outer") return probe.parameterId(name);
    if (name.startsWith("take")) return probe.actuatorId(name);
    return probe.sensorId(name);
  };
  const tileOf = (name: string): IBrainTileDef => {
    const found = env.catalog.get(idOf(name));
    assert.ok(found, idOf(name));
    return found;
  };
  /** The tile ids the picker offers after `names` on `side`. */
  const offers = (names: readonly string[], side: RuleSide): string[] => {
    const context = buildInsertionContext({ side, existingTiles: List.from(names.map(tileOf)) });
    const offer = suggestTiles(context, env.catalogs, env.services);
    return [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef.tileId);
  };
  /** Whether the compiler accepts `names` alone on `side`: no parse diagnostic, no type diagnostic but `DataTypeConverted`. */
  const accepts = (names: readonly string[], side: RuleSide): boolean => {
    const placed = List.from(names.map(tileOf));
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
  /** Asserts that each of `offered` is offered after `names` on `side` and none of `withheld` is. */
  const offersAndWithholds = (
    names: readonly string[],
    side: RuleSide,
    offered: readonly string[],
    withheld: readonly string[]
  ): void => {
    const ids = offers(names, side);
    for (const name of offered) assert.ok(ids.includes(idOf(name)), `${name} offered after ${names.join(" ")}`);
    for (const name of withheld) assert.ok(!ids.includes(idOf(name)), `${name} withheld after ${names.join(" ")}`);
  };
  /** Asserts that the infix operators offered after `names` on `side` are exactly `operators`. */
  const offersOperatorsExactly = (names: readonly string[], side: RuleSide, operators: readonly string[]): void => {
    const found = offers(names, side).filter((id) => id.startsWith("tile.op->"));
    assert.deepEqual(found.sort(), operators.map(idOf).sort(), `the operators after ${names.join(" ")}`);
  };
  /** Places each of `steps` after `names` where the picker offers it, then asserts the side is accepted. */
  const walksToAccepted = (names: readonly string[], steps: readonly string[], side: RuleSide): void => {
    const placed = [...names];
    for (const step of steps) {
      assert.ok(offers(placed, side).includes(idOf(step)), `${step} offered after ${placed.join(" ")}`);
      placed.push(step);
    }
    assert.ok(accepts(placed, side), `${placed.join(" ")} accepted`);
  };
  return { offers, accepts, offersAndWithholds, offersOperatorsExactly, walksToAccepted };
}

const W = RuleSide.When;
const D = RuleSide.Do;

describe("a value an infix operator carries on to a type its place takes", () => {
  const ask = probeQuestions("hostOperators");

  test("in a sensor's argument group where an Inner is taken, a number, a string and an enum start a comparison", () => {
    ask.offersAndWithholds(["checkInner", "("], W, ["1", "text", "$Mood", "nil"], []);
    ask.walksToAccepted(["checkInner", "("], ["1", "lt", "1", ")"], W);
    ask.walksToAccepted(["checkInner", "("], ["text", "eq", "text", ")"], W);
    ask.walksToAccepted(["checkInner", "("], ["$Mood", "eq", "$Mood", ")"], W);
  });

  test("a number waiting in that group offers the comparisons and the arithmetic operators", () => {
    ask.offersAndWithholds(["checkInner", "(", "1"], W, ["lt", "eq", "add", "mul"], [")"]);
    ask.walksToAccepted(["checkInner", "(", "1"], ["add", "1", "lt", "1", ")"], W);
  });

  test("after a sum in that group, an operator binding to its right operand or to the whole is offered and the group does not close", () => {
    // `mul` binds to the last number, `add` and `lt` to the sum; closed, the sum is a number no `Inner` takes, and a
    // comparison cannot follow the group in the sensor's argument.
    ask.offersAndWithholds(["checkInner", "(", "1", "add", "1"], W, ["mul", "add", "lt"], [")"]);
    ask.offersAndWithholds(["checkInner", "(", "1", "add", "1", "lt", "1"], W, [")"], []);
    assert.equal(ask.accepts(["checkInner", "(", "1", "add", "1", ")"], W), false);
  });

  test("the same number bare in the sensor's argument offers nothing, and a number is not offered there", () => {
    // In a sensor's argument value only arithmetic extends a value, and arithmetic makes no boolean of a number.
    assert.deepEqual(ask.offers(["checkInner", "1"], W), []);
    ask.offersAndWithholds(["checkInner"], W, ["("], ["1", "text", "$Mood"]);
  });

  test("a struct whose accessor gives a number is offered in that group, the accessor after it, the comparison after that", () => {
    ask.offersAndWithholds(["checkInner", "("], W, ["$Dial"], ["$Seal"]);
    // `sub` gives an `Outer` from a `Dial` and an `Inner`, which the accessor `inner` reads once the group closes.
    ask.offersAndWithholds(["checkInner", "(", "$Dial"], W, [".level", "add", "sub"], []);
    ask.offersAndWithholds(["checkInner", "(", "$Dial", ".level"], W, ["lt", "eq"], [")"]);
    ask.walksToAccepted(["checkInner", "("], ["$Dial", ".level", "lt", "1", ")"], W);
    ask.walksToAccepted(["checkInner", "("], ["$Dial", "add", "1", "lt", "1", ")"], W);
    ask.walksToAccepted(["checkInner", "("], ["$Dial", "sub", "$Inner", ")", ".inner"], W);
  });

  test("after a struct value in that group, an accessor whose field a comparison carries on is offered", () => {
    ask.offersAndWithholds(["checkInner", "(", "$Outer"], W, [".n", ".flag", ".inner"], []);
    ask.walksToAccepted(["checkInner", "(", "$Outer"], [".n", "lt", "1", ")"], W);
  });

  test("on a DO side, where no comparison is placed, a number is not offered where only an Inner is taken", () => {
    ask.offersAndWithholds(["takeInner", "("], D, ["true", "$InnerVar"], ["1", "text", "$Mood"]);
  });
});

describe("the nil literal and the nil type", () => {
  const ask = probeQuestions("hostOperators");

  test("after AND and OR the nil literal is offered, and after it only equal-to and not-equal-to", () => {
    for (const op of ["and", "or"]) {
      ask.offersAndWithholds(["true", op], W, ["nil"], []);
      ask.offersOperatorsExactly(["true", op, "nil"], W, ["eq", "ne"]);
      ask.walksToAccepted(["true", op], ["nil", "eq", "nil"], W);
    }
  });

  test("an enum is offered after AND and in the group of nil equal-to", () => {
    ask.offersAndWithholds(["true", "and"], W, ["$Mood"], []);
    ask.walksToAccepted(["true", "and"], ["$Mood", "eq", "$Mood"], W);
    ask.offersAndWithholds(["nil", "eq", "("], W, ["$Mood"], []);
    ask.walksToAccepted(["nil", "eq", "("], ["$Mood", "eq", "$Mood", ")"], W);
  });

  test("a variable of the nil type is offered where equal-to carries it, and taken where an operator resolves over nil", () => {
    ask.offersAndWithholds(["true", "and"], W, ["$nil"], []);
    ask.offersOperatorsExactly(["true", "and", "$nil"], W, ["eq", "ne"]);
    ask.walksToAccepted(["true", "and"], ["$nil", "eq", "nil"], W);
    ask.offersAndWithholds(["nil", "eq"], W, ["$nil"], []);
    ask.walksToAccepted(["nil", "eq"], ["$nil"], W);
    // Equal-to after a number takes a number or nil on the right: the variable is taken as it is, and waits for nothing.
    ask.offersAndWithholds(["1", "eq"], W, ["$nil"], []);
    ask.walksToAccepted(["1", "eq"], ["$nil", "and", "true"], W);
  });
});

describe("the nil literal filling an argument", () => {
  // No host operator stands here: in the family `hostOperators`, `loosely` makes an `Inner`, and so an `Outer`, of
  // the boolean a comparison gives.
  const ask = probeQuestions("deepStruct");

  test("where no boolean reaches the argument, no comparison is offered and its group closes", () => {
    ask.offersAndWithholds(["watch", "outer", "(", "nil"], W, [")"], ["eq", "ne"]);
    ask.walksToAccepted(["watch", "outer", "(", "nil"], [")"], W);
  });

  test("where a boolean reaches the argument, the comparisons with nil are offered", () => {
    ask.offersAndWithholds(["checkInner", "(", "nil"], W, ["eq", "ne", ")"], []);
    ask.walksToAccepted(["checkInner", "(", "nil"], ["eq", "nil", ")"], W);
  });
});

describe("a call whose result waits where a boolean bare value leaves it no ending word", () => {
  // `outerMaybeNumberFastOrTextSlowOrFlag` takes choice(seq(optional number, fast), seq(string, slow), boolean): a
  // boolean selects the option with no word, after which nothing reads its `Outer` where `watch` takes a number.
  const ask = probeQuestions("valueTypeChoice");
  const sensor = "outerMaybeNumberFastOrTextSlowOrFlag";

  test("after a number in the group of its bare value, arithmetic is offered and no comparison", () => {
    ask.offersAndWithholds(["watch", sensor, "(", "1"], W, ["add", "mul", ")"], ["lt", "eq", "ne"]);
    ask.walksToAccepted(["watch", sensor, "(", "1"], ["add", "1", ")", "fast", ".n"], W);
  });
});

describe("the operators a host registers", () => {
  const ask = probeQuestions("hostOperators");

  test("the right operand is offered by the types over which the operator gives a result that reaches", () => {
    // `add` gives a number from a `Dial` and a number, an `Outer` from a `Dial` and a string.
    ask.offersAndWithholds(["takeNumber", "$Dial", "add"], D, ["1"], ["text"]);
    ask.walksToAccepted(["takeNumber", "$Dial", "add"], ["1"], D);
    ask.offersAndWithholds(["takeOuter", "$Dial", "add"], D, ["text"], ["1"]);
    ask.walksToAccepted(["takeOuter", "$Dial", "add"], ["text"], D);
  });

  test("a value that fits the right operand only by a conversion the compiler does not apply is not offered and waits", () => {
    // A boolean converts to an `Inner`, but `sub` resolves over a `Dial` and a boolean to no overload.
    ask.offersAndWithholds(["takeOuter", "$Dial", "sub"], D, ["$Inner"], ["true"]);
    ask.walksToAccepted(["takeOuter", "$Dial", "sub"], ["$Inner"], D);
    assert.deepEqual(ask.offers(["takeOuter", "$Dial", "sub", "true"], D), []);
    assert.equal(ask.accepts(["takeOuter", "$Dial", "sub", "true"], D), false);
  });

  test("an operator none of whose results reaches is not offered, and a struct an operator reads is carried on by it", () => {
    ask.offersAndWithholds(["takeNumber"], D, ["$Dial"], ["$Seal"]);
    ask.offersAndWithholds(["takeNumber", "$Dial"], D, ["add", ".level"], ["sub"]);
    ask.walksToAccepted(["takeNumber"], ["$Dial", "add", "1"], D);
  });

  test("an operator binds no tighter than the one before it: after a comparison only the looser host operator is offered", () => {
    // `1 lt 1 loosely true` reads as `(1 lt 1) loosely true`, an `Inner`; `tightly` would bind to the last number.
    ask.offersAndWithholds(["checkInner", "(", "1", "lt", "1"], W, ["loosely"], ["tightly"]);
    ask.walksToAccepted(["checkInner", "("], ["1", "lt", "1", "loosely", "true", ")"], W);
  });
});

describe("a closed group an accessor reads", () => {
  // `add` takes a `Mood` with a number to a `Leaf`, whose field `txt` is the string `takeText` takes; `mul` takes two
  // `Leaf`s to a `Leaf`. An accessor reads a closed group or a primary, never an operator expression outside a group.
  const ask = probeQuestions("hostOperators");

  test("in a group, the number an operator makes a struct of is offered, then the closing parenthesis and the accessor", () => {
    ask.offersAndWithholds(["takeText", "(", "$Mood"], D, ["add"], []);
    ask.offersAndWithholds(["takeText", "(", "$Mood", "add"], D, ["1"], []);
    ask.offersAndWithholds(["takeText", "(", "$Mood", "add", "1"], D, [")"], []);
    ask.walksToAccepted(["takeText", "("], ["$Mood", "add", "1", ")", ".txt"], D);
  });

  test("after the struct in a group, the operator from that struct to itself is offered and walks through the accessor", () => {
    ask.offersAndWithholds(["takeText", "(", "$Leaf"], D, ["mul", ".txt", ")"], []);
    ask.walksToAccepted(["takeText", "(", "$Leaf"], ["mul", "$Leaf", ")", ".txt"], D);
  });

  test("bare in an actuator's argument, the number is not offered where only the accessor of a closed group reads the result", () => {
    // An enum converts to a string, so `add` takes the enum with a string to a string, which `takeText` takes.
    ask.offersAndWithholds(["takeText", "$Mood", "add"], D, ["text"], ["1"]);
    ask.walksToAccepted(["takeText", "$Mood", "add"], ["text"], D);
    assert.equal(ask.accepts(["takeText", "$Mood", "add", "1"], D), false);
  });
});

describe("a call that holds the end of an expression", () => {
  // `over` takes a `Mood` with a number or a boolean to a `Gauge`, which only `sub` carries on, to a number. After a
  // sensor's argument value every arithmetic operator binds inside that argument, never to the whole expression the
  // sensor ends; so a sensor ending `$Mood over ...` is taken only where its argument value leaves `sub` free.
  const ask = probeQuestions("hostOperators");

  test("a sensor complete alone is offered after the host operator and walks through the carrying operator", () => {
    ask.offersAndWithholds(["takeNumber", "$Mood", "over"], D, ["someNumber", "numberOf", "flagOf", "1"], []);
    ask.walksToAccepted(["takeNumber", "$Mood", "over"], ["someNumber", "sub", "1"], D);
  });

  test("a sensor complete only with its argument is not offered bare after the host operator", () => {
    ask.offersAndWithholds(["takeNumber", "$Mood", "over"], D, ["("], ["sizeOfInner"]);
  });

  test("in a group the sensor complete only with its argument is offered, and the side walks to an accepted side", () => {
    ask.offersAndWithholds(["takeNumber", "$Mood", "over", "("], D, ["sizeOfInner"], []);
    ask.walksToAccepted(["takeNumber", "$Mood", "over", "("], ["sizeOfInner", "$Inner", ")", "sub", "1"], D);
  });

  test("by editing, with that sensor and its argument placed bare, nothing is offered", () => {
    assert.deepEqual(ask.offers(["takeNumber", "$Mood", "over", "sizeOfInner"], D), []);
    assert.deepEqual(ask.offers(["takeNumber", "$Mood", "over", "sizeOfInner", "$Inner"], D), []);
    assert.equal(ask.accepts(["takeNumber", "$Mood", "over", "sizeOfInner", "$Inner"], D), false);
  });

  test("after a sensor complete alone, the carrying operator is offered and an argument value only where a word ends the call after it", () => {
    // `flagOf` takes an optional number and declares no word: after a number there, `sub` binds inside its argument.
    ask.offersAndWithholds(["takeNumber", "$Mood", "over", "flagOf"], D, ["sub"], ["1"]);
    ask.walksToAccepted(["takeNumber", "$Mood", "over", "flagOf"], ["sub", "1"], D);
    // `numberOf` takes an optional `Outer` and the word `slow`, which ends it right away or after the value.
    ask.offersAndWithholds(["takeNumber", "$Mood", "over", "numberOf"], D, ["sub", "slow", "$Outer"], []);
    ask.walksToAccepted(["takeNumber", "$Mood", "over", "numberOf"], ["slow", "sub", "1"], D);
    ask.walksToAccepted(["takeNumber", "$Mood", "over", "numberOf"], ["$Outer", "slow", "sub", "1"], D);
  });

  test("a sensor that one word right after its tile ends is offered bare after the host operator and walks through its word and the carrying operator", () => {
    // `fast` ends `numberFast` and holds no argument value, so `sub` binds to `$Mood over numberFast fast` whole.
    ask.offersAndWithholds(["takeNumber", "$Mood", "over"], D, ["numberFast"], []);
    ask.walksToAccepted(["takeNumber", "$Mood", "over"], ["numberFast", "fast", "sub", "1"], D);
  });

  test("a sensor whose ending word comes only after a value is not offered bare after the host operator, and is offered in a group", () => {
    // `numberThenSlow` takes a number before `slow`: the picker judges it as ending in that argument value, which takes
    // `sub` (the limit of invariant 22 of `tile-suggestions.instructions.md`); a group closed after `slow` leaves `sub`
    // free.
    ask.offersAndWithholds(["takeNumber", "$Mood", "over"], D, ["("], ["numberThenSlow"]);
    assert.ok(ask.accepts(["takeNumber", "$Mood", "over", "numberThenSlow", "1", "slow", "sub", "1"], D));
    ask.offersAndWithholds(["takeNumber", "$Mood", "over", "("], D, ["numberThenSlow"], []);
    ask.walksToAccepted(["takeNumber", "$Mood", "over", "("], ["numberThenSlow", "1", "slow", ")", "sub", "1"], D);
  });
});

describe("a prefix operator whose result an infix operator carries on", () => {
  // `neg` gives a number. Where a boolean is taken exactly, a comparison binding below `neg` carries the number on
  // to it; where a number is taken, `not` is not offered: its boolean reaches a number only by a conversion.
  const ask = probeQuestions("hostOperators");

  test("after AND, after OR in a group, and after a comparison and AND, negation is offered and walks through a comparison", () => {
    ask.offersAndWithholds(["true", "and"], W, ["neg"], []);
    ask.walksToAccepted(["true", "and"], ["neg", "1", "lt", "1"], W);
    ask.offersAndWithholds(["true", "or", "("], W, ["neg"], []);
    ask.walksToAccepted(["true", "or", "("], ["neg", "1", "lt", "1", ")"], W);
    ask.offersAndWithholds(["1", "lt", "1", "and"], W, ["neg"], []);
    ask.walksToAccepted(["1", "lt", "1", "and"], ["neg", "1", "lt", "1"], W);
  });

  test("where a number is taken, a prefix operator whose boolean converts to one is not offered", () => {
    ask.offersAndWithholds(["takeNumber", "1", "add"], D, ["neg"], ["not"]);
  });
});

describe("an infix operator after a call under a prefix operator", () => {
  // `sizeOfInner` gives a number, which waits in the group of `checkInner`'s `Inner`; the comparison takes the
  // prefix expression over the call as its own left operand, and ends the call.
  const ask = probeQuestions("hostOperators");

  test("after a negated call in an argument's group, the comparisons are offered and walk to an accepted side", () => {
    ask.offersAndWithholds(["checkInner", "(", "neg", "sizeOfInner", "$Inner"], W, ["lt", "eq"], []);
    ask.walksToAccepted(["checkInner", "(", "neg", "sizeOfInner", "$Inner"], ["lt", "1", ")"], W);
  });
});

describe("an operator standing where no right operand gives a result that reaches", () => {
  test("by editing, nothing is offered for its right operand", () => {
    // `sub` gives an `Outer` from a `Dial`, which `takeNumber` does not take and no operator carries on.
    const host = probeQuestions("hostOperators");
    assert.deepEqual(host.offers(["takeNumber", "$Dial", "sub"], D), []);
    // A number is not an `Outer`, and no comparison makes one: no boolean reaches an `Outer`.
    const base = probeQuestions("deepStruct");
    assert.deepEqual(base.offers(["watch", "outer", "(", "1", "add"], W), []);
  });
});

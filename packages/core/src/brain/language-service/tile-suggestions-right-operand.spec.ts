/**
 * The tile picker holds the right operand of an infix operator to one target
 * (invariant 8 of `tile-suggestions.instructions.md`), read where the operand
 * starts and after a value standing there (`rightOperandTarget`). The target
 * is read off the operator's overloads over the left operand's type: a value
 * of a type over which, with the left operand's type, the operator resolves
 * to a result that reaches where the operator's expression stands (the reach,
 * invariant 5) is held to the right type the overloads share where it fits
 * that type, and else to its own type; every other value is held to none. The
 * nil literal is taken where an overload takes the left operand's type with
 * nil on the right to a result that reaches.
 *
 * Where the operand starts -- right after the operator, under prefix
 * operators there, and in an empty group that is the operand or the operand
 * of those prefix operators -- a value tile is offered when its type reaches a
 * type the target takes: as it is, through accessors, or carried on by an
 * operator (invariant 11). After a value standing as the right operand, a
 * value the target does not take waits for a reader (invariant 19): only the
 * accessors that reach a type the target takes are offered, an infix operator
 * only where its result reaches where it binds (invariant 5), and a closing
 * parenthesis only where a reader reads the closed group.
 *
 * The sides are on the nested-call probe (`__fixtures__/nested-call-probe.ts`,
 * its header lists every call and struct). Core's `equal to` and `not equal
 * to` over a nil left operand have overloads with nil, a number, a boolean and
 * a string on the right, and none with a probe struct, so they share no right
 * type: an `Outer` (fields `n` a number, `flag` a boolean, `inner` an `Inner`
 * of a number `m` and a string `s`) waits there for its accessors. The family
 * `deepStruct` adds, among others, `Shell` (fields `outer` an `Outer`, `note`
 * a `Note` holding a string `text`): a number two accessors away (`outer`,
 * then `n`), a string two (`note`, then `text`); and `Tag`, with no field.
 * `checkInner` is a head-only sensor taking an `Inner`, which a boolean
 * reaches by conversion; `outerOf` an inline `Outer` sensor taking an optional
 * number and an optional `fast`, which ends it.
 * Every walk to an accepted side places each tile where the picker offers it
 * and ends on a side `parseRule` gives no parse diagnostic and no type
 * diagnostic but `DataTypeConverted`.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { coreModule, createWendooEnvironment, List, type WendooModule } from "@wendoo/core";
import { type IBrainTileDef, RuleSide } from "@wendoo/core/brain";
import { __test__removeCoreValueShapers } from "@wendoo/core/brain/__test__";
import { parseRule, TypeDiagCode } from "@wendoo/core/brain/compiler";
import { buildInsertionContext, suggestTiles } from "@wendoo/core/brain/language-service";
import { BrainTileShaperDef } from "@wendoo/core/brain/tiles";
import { CoreOpId, CoreTypeIds, FALSE_VALUE, mkNumberValue, TARGET_FUNC_ID_BASE } from "@wendoo/core/runtime";

import { type ProbeFamily, nestedCallProbe as probe } from "./__fixtures__/nested-call-probe";

/** The struct whose accessor each short name `.field` of the tests names. */
const kFieldOwners: Record<string, string> = {
  m: "Inner",
  s: "Inner",
  n: "Outer",
  flag: "Outer",
  inner: "Outer",
  outer: "Shell",
  note: "Shell",
};

/** The operators the tests name, by their short names. */
const kOperators: Record<string, string> = {
  eq: CoreOpId.EqualTo,
  ne: CoreOpId.NotEqualTo,
  add: CoreOpId.Add,
  and: CoreOpId.And,
  or: CoreOpId.Or,
  not: CoreOpId.Not,
  neg: CoreOpId.Negate,
  "=": CoreOpId.Assign,
};

/** The tile id of a short name: a parenthesis, an operator, a literal, a probe value, accessor, word or call. */
function idOf(name: string): string {
  if (name === "(") return probe.openParenId;
  if (name === ")") return probe.closeParenId;
  if (name === "nil") return "tile.literal->nil:<nil>->nil";
  if (name === "true") return probe.trueId;
  if (name in kOperators) return `tile.op->${kOperators[name]}`;
  if (name.startsWith("$$")) return probe.variableId(name.slice(2));
  if (name.startsWith("$")) return probe.literalId(name.slice(1));
  if (name.startsWith(".")) return probe.accessorId(kFieldOwners[name.slice(1)], name.slice(1));
  if (name === "fast") return probe.modifierId(name);
  if (name.startsWith("take")) return probe.actuatorId(name);
  return probe.sensorId(name);
}

/** An environment's services and catalogs, as `nestedCallProbe.createEnvironment` gives them. */
type Environment = ReturnType<typeof probe.createEnvironment>;

/** The picker and compiler questions over `env`, by the tests' short names. */
function questionsOver(env: Environment) {
  const tileOf = (name: string): IBrainTileDef => {
    const found = env.catalog.get(idOf(name));
    assert.ok(found, idOf(name));
    return found;
  };
  /** The tile ids the picker offers after `names` on `side`, sorted. */
  const offers = (names: readonly string[], side: RuleSide): string[] => {
    const context = buildInsertionContext({ side, existingTiles: List.from(names.map(tileOf)) });
    const offer = suggestTiles(context, env.catalogs, env.services);
    return [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef.tileId).sort();
  };
  /**
   * Whether the compiler accepts `names` alone on `side`: no parse diagnostic,
   * no type diagnostic but `DataTypeConverted`.
   */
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
  /** Asserts that the picker offers exactly the tiles `expected` names after `names` on `side`. */
  const offersExactly = (names: readonly string[], side: RuleSide, expected: readonly string[]): void => {
    assert.deepEqual(offers(names, side), expected.map(idOf).sort(), `offered after ${names.join(" ")}`);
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
  /** The tile ids of the catalog's shapers that read and produce a bit, sorted. */
  const bitShapers = (): string[] =>
    env.catalog
      .getAll()
      .toArray()
      .filter((tile) => tile instanceof BrainTileShaperDef && tile.signature.produces === "bit")
      .map((tile) => tile.tileId)
      .sort();
  return { offers, offersAndWithholds, offersExactly, walksToAccepted, bitShapers };
}

/** The questions over the probe environment of `families`. */
function probeQuestions(...families: ProbeFamily[]) {
  return questionsOver(probe.createEnvironment(...families));
}

/** The infix operators of core's catalog that a struct right operand of `nil eq` must not be followed by. */
const kInfixOperators = ["eq", "ne", "add", "and", "or"];

describe("a struct standing as the right operand of `nil eq` or `nil ne` waits for its accessors", () => {
  const ask = probeQuestions();
  const W = RuleSide.When;

  for (const op of ["eq", "ne"]) {
    test(`at the side's root, after \`nil ${op} $Outer\` only the accessors reaching a type \`${op}\` resolves over are offered`, () => {
      // Every field of `Outer` reaches a number, a boolean or a string; no
      // operator reads an `Outer` to a type the target takes, and no group is open.
      ask.offersExactly(["nil", op, "$Outer"], W, [".n", ".flag", ".inner"]);
      ask.offersExactly(["nil", op, "$Outer", ".inner"], W, [".m", ".s"]);
      ask.walksToAccepted(["nil", op], ["$Outer", ".n"], W);
      ask.walksToAccepted(["nil", op], ["$Outer", ".inner", ".s"], W);
    });

    test(`in an argument's group, after \`checkInner ( nil ${op} $Outer\` only the accessors are offered, and no closing parenthesis`, () => {
      // The group holds more than the waiting value, so no reader reads the
      // closed group: closing it would leave `$Outer` unread.
      ask.offersExactly(["checkInner", "(", "nil", op, "$Outer"], W, [".n", ".flag", ".inner"]);
      ask.walksToAccepted(["checkInner", "(", "nil", op], ["$Outer", ".n", ")"], W);
    });
  }

  test("after the accessor that gives a number the infix operators and the bit shapers are offered, and `and true` after it is accepted", () => {
    // The number is taken where it stands, so the operators are offered as
    // after any value: those that bind tighter than `eq` read the number, the
    // others take `nil eq $Outer . n`, a boolean. The side is complete, so the
    // trailing chain takes each of core's bit shapers.
    const operators = ["add", "and", "div", "eq", "ge", "gt", "le", "lt", "mod", "mul", "ne", "or", "sub"];
    assert.deepEqual(ask.offers(["nil", "eq", "$Outer", ".n"], W), [
      ...operators.map((op) => `tile.op->${op}`),
      ...ask.bitShapers(),
    ]);
    ask.walksToAccepted(["nil", "eq", "$Outer", ".n"], ["and", "true"], W);
  });

  test("after `nil eq $Outer and`, a side only editing reaches, whose `nil eq $Outer` does not resolve, nothing is offered", () => {
    assert.deepEqual(ask.offers(["nil", "eq", "$Outer", "and"], W), []);
  });
});

describe("a struct some accessors from a type `nil eq` resolves over", () => {
  const ask = probeQuestions("deepStruct");
  const W = RuleSide.When;

  test("`Shell`, two accessors from a number, is offered after `nil eq` and walks there; `Tag`, which reaches none, is not", () => {
    ask.offersAndWithholds(["nil", "eq"], W, ["$Shell"], ["$Tag"]);
    ask.offersExactly(["nil", "eq", "$Shell"], W, [".outer", ".note"]);
    ask.offersAndWithholds(["nil", "eq", "$Shell", ".outer"], W, [".n", ".flag", ".inner"], kInfixOperators);
    ask.walksToAccepted(["nil", "eq"], ["$Shell", ".outer", ".n"], W);
  });
});

describe("an empty group as the right operand of `nil eq`", () => {
  const ask = probeQuestions("deepStruct");
  const W = RuleSide.When;

  for (const groups of [["("], ["(", "("]]) {
    const side = ["nil", "eq", ...groups];
    test(`after \`${side.join(" ")}\` the values the target takes, the structs reaching one and the nil literal are offered`, () => {
      // `Tag` has no field and `eq` does not resolve over it with a nil.
      ask.offersAndWithholds(side, W, ["$number", "$string", "$$number", "true", "$Outer", "$Shell", "nil"], ["$Tag"]);
      ask.walksToAccepted(side, ["$number", ...groups.map(() => ")")], W);
      ask.walksToAccepted(side, ["nil", ...groups.map(() => ")")], W);
    });
  }

  test("after `nil eq ( $Outer` the struct waits: its accessors and, since an accessor reads the closed group, the closing parenthesis", () => {
    ask.offersExactly(["nil", "eq", "(", "$Outer"], W, [".n", ".flag", ".inner", ")"]);
    // The closed group stands as the right operand and waits as the struct did.
    ask.offersExactly(["nil", "eq", "(", "$Outer", ")"], W, [".n", ".flag", ".inner"]);
    ask.walksToAccepted(["nil", "eq", "("], ["$Outer", ")", ".n"], W);
    ask.walksToAccepted(["nil", "eq", "("], ["$Outer", ".inner", ".m", ")"], W);
  });
});

describe("under a prefix operator in the right operand of `nil eq`", () => {
  const ask = probeQuestions("deepStruct");
  const W = RuleSide.When;

  test("at the side's root, the values `neg` takes to a number are offered, a struct reaching one among them", () => {
    ask.offersAndWithholds(
      ["nil", "eq", "neg"],
      W,
      ["$number", "$$number", "someNumber", "$Outer", "$Shell"],
      ["$Tag"]
    );
    ask.walksToAccepted(["nil", "eq", "neg"], ["$Shell", ".outer", ".n"], W);
  });

  test("inside an argument's group, `checkInner ( nil eq neg` offers the values `neg` takes to a number", () => {
    // `checkInner` takes an `Inner`; the operand of `neg` is held to what
    // `nil eq` resolves over, not to the argument's type.
    ask.offersAndWithholds(["checkInner", "(", "nil", "eq", "neg"], W, ["$number", "$$number", "$Outer"], ["$Tag"]);
    ask.walksToAccepted(["checkInner", "(", "nil", "eq", "neg"], ["$number", ")"], W);
    ask.walksToAccepted(["checkInner", "(", "nil", "eq", "neg"], ["$Outer", ".n", ")"], W);
  });
});

describe("a struct-valued sensor as the right operand of `nil eq`", () => {
  const ask = probeQuestions();
  const W = RuleSide.When;

  test("`outerOf`, which `fast` ends, is offered and then offers its word, its number and its accessors, and no infix operator", () => {
    ask.offersAndWithholds(["nil", "eq"], W, ["outerOf"], []);
    ask.offersAndWithholds(["nil", "eq", "outerOf"], W, ["fast", "$number", ".n", ".flag", ".inner"], kInfixOperators);
    ask.offersExactly(["nil", "eq", "outerOf", "fast"], W, [".n", ".flag", ".inner"]);
    ask.walksToAccepted(["nil", "eq"], ["outerOf", "fast", ".n"], W);
    ask.walksToAccepted(["nil", "eq"], ["outerOf", "$number", "fast", ".flag"], W);
  });
});

/**
 * The offers at positions where the overloads over the left operand's type
 * share one right type, so the target holds to it each value the operator
 * takes to a result that reaches and that fits that type (the nil literal is
 * taken where `equal to` takes it, and where `nil equal to nil` carries it on
 * to a type the operator takes, as after `someFlag and` and in a group after
 * `someNumber add`; `neg` is offered after `someFlag and` and `someFlag and (`,
 * since a comparison carries its number on to a boolean): where the operand
 * starts, in a group, under a prefix operator, in an argument's group, and
 * after a struct value there, which waits for its accessors. Each list holds every tile id
 * offered there, less the leading `tile.`, whichever list of the offer holds
 * it, so a change to how the one-type target is read that adds or drops a tile
 * at one of these positions fails here.
 */
const kSharedTypeOffers: readonly { side: RuleSide; names: readonly string[]; offered: string }[] = [
  {
    side: RuleSide.When,
    names: ["someNumber", "eq"],
    offered: `
      cf->open-paren lit.factory->number lit.factory->string literal->boolean:<boolean>->false
      literal->boolean:<boolean>->true literal->nil:<nil>->nil literal->number:<number>->nest.number
      literal->string:<string>->nest.string literal->struct:<Inner>->nest.inner
      literal->struct:<Outer>->nest.outer op->neg sensor->current-page sensor->nest.flagOf
      sensor->nest.numberOf sensor->nest.outerOf sensor->nest.sizeOfInner sensor->nest.someFlag
      sensor->nest.someNumber sensor->nest.someOuter sensor->on-page-entered sensor->previous-page
      sensor->random sensor->sensor.timeout var->nest.var.Inner var->nest.var.Outer var->nest.var.number
      var.factory->boolean var.factory->number var.factory->string
    `,
  },
  {
    side: RuleSide.When,
    names: ["someNumber", "eq", "("],
    offered: `
      cf->open-paren lit.factory->number lit.factory->string literal->boolean:<boolean>->false
      literal->boolean:<boolean>->true literal->nil:<nil>->nil literal->number:<number>->nest.number
      literal->string:<string>->nest.string literal->struct:<Inner>->nest.inner
      literal->struct:<Outer>->nest.outer op->neg sensor->current-page sensor->nest.flagOf
      sensor->nest.numberOf sensor->nest.outerFrom sensor->nest.outerOf sensor->nest.sizeOfInner
      sensor->nest.someFlag sensor->nest.someNumber sensor->nest.someOuter sensor->on-page-entered
      sensor->previous-page sensor->random sensor->sensor.timeout var->nest.var.Inner var->nest.var.Outer
      var->nest.var.number var.factory->boolean var.factory->number var.factory->string
    `,
  },
  {
    side: RuleSide.When,
    names: ["someNumber", "eq", "neg"],
    offered: `
      cf->open-paren lit.factory->number lit.factory->string literal->boolean:<boolean>->false
      literal->boolean:<boolean>->true literal->number:<number>->nest.number
      literal->string:<string>->nest.string literal->struct:<Inner>->nest.inner
      literal->struct:<Outer>->nest.outer op->neg op->not sensor->current-page sensor->nest.flagOf
      sensor->nest.numberOf sensor->nest.outerOf sensor->nest.sizeOfInner sensor->nest.someFlag
      sensor->nest.someNumber sensor->nest.someOuter sensor->on-page-entered sensor->previous-page
      sensor->random sensor->sensor.timeout var->nest.var.Inner var->nest.var.Outer var->nest.var.number
      var.factory->boolean var.factory->number var.factory->string
    `,
  },
  {
    side: RuleSide.When,
    names: ["someNumber", "eq", "$Outer"],
    offered: `
      accessor->struct:<Outer>->flag accessor->struct:<Outer>->inner accessor->struct:<Outer>->n
    `,
  },
  {
    side: RuleSide.When,
    names: ["someNumber", "eq", "(", "$Outer"],
    offered: `
      accessor->struct:<Outer>->flag accessor->struct:<Outer>->inner accessor->struct:<Outer>->n
      cf->close-paren
    `,
  },
  {
    side: RuleSide.When,
    names: ["someNumber", "add"],
    offered: `
      cf->open-paren lit.factory->number lit.factory->string literal->boolean:<boolean>->false
      literal->boolean:<boolean>->true literal->number:<number>->nest.number
      literal->string:<string>->nest.string literal->struct:<Inner>->nest.inner
      literal->struct:<Outer>->nest.outer op->neg sensor->current-page sensor->nest.flagOf
      sensor->nest.numberOf sensor->nest.outerOf sensor->nest.sizeOfInner sensor->nest.someFlag
      sensor->nest.someNumber sensor->nest.someOuter sensor->on-page-entered sensor->previous-page
      sensor->random sensor->sensor.timeout var->nest.var.Inner var->nest.var.Outer var->nest.var.number
      var.factory->boolean var.factory->number var.factory->string
    `,
  },
  {
    side: RuleSide.When,
    names: ["someNumber", "add", "("],
    offered: `
      cf->open-paren lit.factory->number lit.factory->string literal->boolean:<boolean>->false
      literal->boolean:<boolean>->true literal->nil:<nil>->nil literal->number:<number>->nest.number
      literal->string:<string>->nest.string literal->struct:<Inner>->nest.inner
      literal->struct:<Outer>->nest.outer op->neg sensor->current-page sensor->nest.flagOf
      sensor->nest.numberOf sensor->nest.outerFrom sensor->nest.outerOf sensor->nest.sizeOfInner
      sensor->nest.someFlag sensor->nest.someNumber sensor->nest.someOuter sensor->on-page-entered
      sensor->previous-page sensor->random sensor->sensor.timeout var->nest.var.Inner var->nest.var.Outer
      var->nest.var.number var.factory->boolean var.factory->number var.factory->string
    `,
  },
  {
    side: RuleSide.When,
    names: ["someNumber", "add", "neg"],
    offered: `
      cf->open-paren lit.factory->number lit.factory->string literal->boolean:<boolean>->false
      literal->boolean:<boolean>->true literal->number:<number>->nest.number
      literal->string:<string>->nest.string literal->struct:<Inner>->nest.inner
      literal->struct:<Outer>->nest.outer op->neg op->not sensor->current-page sensor->nest.flagOf
      sensor->nest.numberOf sensor->nest.outerOf sensor->nest.sizeOfInner sensor->nest.someFlag
      sensor->nest.someNumber sensor->nest.someOuter sensor->on-page-entered sensor->previous-page
      sensor->random sensor->sensor.timeout var->nest.var.Inner var->nest.var.Outer var->nest.var.number
      var.factory->boolean var.factory->number var.factory->string
    `,
  },
  {
    side: RuleSide.When,
    names: ["someNumber", "add", "$Outer"],
    offered: `
      accessor->struct:<Outer>->flag accessor->struct:<Outer>->inner accessor->struct:<Outer>->n
    `,
  },
  {
    side: RuleSide.When,
    names: ["someNumber", "add", "(", "$Outer"],
    offered: `
      accessor->struct:<Outer>->flag accessor->struct:<Outer>->inner accessor->struct:<Outer>->n
      cf->close-paren
    `,
  },
  {
    side: RuleSide.When,
    names: ["someFlag", "and"],
    offered: `
      cf->open-paren lit.factory->number lit.factory->string literal->boolean:<boolean>->false
      literal->boolean:<boolean>->true literal->nil:<nil>->nil literal->number:<number>->nest.number
      literal->string:<string>->nest.string literal->struct:<Inner>->nest.inner
      literal->struct:<Outer>->nest.outer op->neg op->not sensor->current-page sensor->nest.flagOf
      sensor->nest.numberOf sensor->nest.outerOf sensor->nest.sizeOfInner sensor->nest.someFlag
      sensor->nest.someNumber sensor->nest.someOuter sensor->on-page-entered sensor->previous-page
      sensor->random sensor->sensor.timeout var->nest.var.Inner var->nest.var.Outer var->nest.var.number
      var.factory->boolean var.factory->number var.factory->string
    `,
  },
  {
    side: RuleSide.When,
    names: ["someFlag", "and", "("],
    offered: `
      cf->open-paren lit.factory->number lit.factory->string literal->boolean:<boolean>->false
      literal->boolean:<boolean>->true literal->nil:<nil>->nil literal->number:<number>->nest.number
      literal->string:<string>->nest.string literal->struct:<Inner>->nest.inner
      literal->struct:<Outer>->nest.outer op->neg op->not sensor->current-page sensor->nest.flagOf
      sensor->nest.numberOf sensor->nest.outerFrom sensor->nest.outerOf sensor->nest.sizeOfInner
      sensor->nest.someFlag sensor->nest.someNumber sensor->nest.someOuter sensor->on-page-entered
      sensor->previous-page sensor->random sensor->sensor.timeout var->nest.var.Inner var->nest.var.Outer
      var->nest.var.number var.factory->boolean var.factory->number var.factory->string
    `,
  },
  {
    side: RuleSide.When,
    names: ["someFlag", "and", "not"],
    offered: `
      cf->open-paren lit.factory->number lit.factory->string literal->boolean:<boolean>->false
      literal->boolean:<boolean>->true literal->number:<number>->nest.number
      literal->string:<string>->nest.string literal->struct:<Inner>->nest.inner
      literal->struct:<Outer>->nest.outer op->neg op->not sensor->current-page sensor->nest.flagOf
      sensor->nest.numberOf sensor->nest.outerOf sensor->nest.sizeOfInner sensor->nest.someFlag
      sensor->nest.someNumber sensor->nest.someOuter sensor->on-page-entered sensor->previous-page
      sensor->random sensor->sensor.timeout var->nest.var.Inner var->nest.var.Outer var->nest.var.number
      var.factory->boolean var.factory->number var.factory->string
    `,
  },
  {
    side: RuleSide.When,
    names: ["someFlag", "and", "$Outer"],
    offered: `
      accessor->struct:<Outer>->flag accessor->struct:<Outer>->inner accessor->struct:<Outer>->n
    `,
  },
  {
    side: RuleSide.When,
    names: ["someFlag", "and", "(", "$Outer"],
    offered: `
      accessor->struct:<Outer>->flag accessor->struct:<Outer>->inner accessor->struct:<Outer>->n
      cf->close-paren
    `,
  },
  {
    side: RuleSide.When,
    names: ["checkInner", "(", "someNumber", "eq", "neg"],
    offered: `
      cf->open-paren lit.factory->number lit.factory->string literal->boolean:<boolean>->false
      literal->boolean:<boolean>->true literal->number:<number>->nest.number
      literal->string:<string>->nest.string literal->struct:<Inner>->nest.inner
      literal->struct:<Outer>->nest.outer op->neg op->not sensor->current-page sensor->nest.flagOf
      sensor->nest.numberOf sensor->nest.outerOf sensor->nest.sizeOfInner sensor->nest.someFlag
      sensor->nest.someNumber sensor->nest.someOuter sensor->on-page-entered sensor->previous-page
      sensor->random sensor->sensor.timeout var->nest.var.Inner var->nest.var.Outer var->nest.var.number
      var.factory->boolean var.factory->number var.factory->string
    `,
  },
  {
    side: RuleSide.Do,
    names: ["takeNumber", "someNumber", "add", "("],
    offered: `
      cf->open-paren lit.factory->number lit.factory->string literal->boolean:<boolean>->false
      literal->boolean:<boolean>->true literal->number:<number>->nest.number
      literal->string:<string>->nest.string literal->struct:<Inner>->nest.inner
      literal->struct:<Outer>->nest.outer op->neg sensor->current-page sensor->nest.flagOf
      sensor->nest.numberOf sensor->nest.outerFrom sensor->nest.outerOf sensor->nest.sizeOfInner
      sensor->nest.someFlag sensor->nest.someNumber sensor->nest.someOuter sensor->on-page-entered
      sensor->previous-page sensor->random sensor->sensor.timeout var->nest.var.Inner var->nest.var.Outer
      var->nest.var.number var.factory->boolean var.factory->number var.factory->string
    `,
  },
];

describe("where the overloads share one right type the offers are the pinned ones", () => {
  const ask = probeQuestions();

  for (const { side, names, offered } of kSharedTypeOffers) {
    test(`after \`${names.join(" ")}\` on ${side === RuleSide.When ? "WHEN" : "DO"}`, () => {
      const pinned = offered
        .trim()
        .split(/\s+/)
        .map((id) => `tile.${id}`)
        .sort();
      assert.deepEqual(ask.offers(names, side), pinned);
    });
  }
});

describe("a host's overloads that share no right type over a struct left operand", () => {
  // A host module adds `equal to` (WHEN side) and `add` (either side) over an
  // `Inner` with a number and with a string on the right: the overloads share
  // no right type, so an `Outer` there waits for the accessors reaching a
  // number or a string. `flag` gives a boolean, which neither operator over an
  // `Inner` resolves over: `resolveBinaryOperator` converts a right operand
  // only to the left operand's type, and the boolean -> `Inner` conversion
  // meets no overload of two `Inner`s; no conversion takes an `Inner` to a
  // boolean.
  const inner = probe.typeIdOf("Inner");
  const hostOverloads: WendooModule = {
    id: "right-operand-host-overloads",
    install(api) {
      const overloads = api.brainServices.edit.operatorOverloads;
      let fnId = TARGET_FUNC_ID_BASE + 1400;
      for (const [op, resultType, result] of [
        [CoreOpId.EqualTo, CoreTypeIds.Boolean, FALSE_VALUE],
        [CoreOpId.Add, CoreTypeIds.Number, mkNumberValue(0)],
      ] as const) {
        for (const rightType of [CoreTypeIds.Number, CoreTypeIds.String]) {
          overloads.binary(op, inner, rightType, resultType, fnId++, { exec: () => result }, false);
        }
      }
    },
  };
  const services = __test__removeCoreValueShapers(
    createWendooEnvironment({ modules: [coreModule(), probe.module(), hostOverloads] }).brainServices
  );
  const ask = questionsOver({ services, catalog: services.edit.tiles, catalogs: List.from([services.edit.tiles]) });
  const W = RuleSide.When;

  test("where the operand starts, the number, the string and a struct reaching them are offered, and the boolean is not", () => {
    ask.offersAndWithholds(["$Inner", "eq"], W, ["$number", "$string", "$Outer"], ["true"]);
  });

  test("after `$Inner eq $Outer` only the accessors reaching a number or a string are offered", () => {
    ask.offersExactly(["$Inner", "eq", "$Outer"], W, [".n", ".inner"]);
    ask.walksToAccepted(["$Inner", "eq"], ["$Outer", ".inner", ".s"], W);
  });

  test("as an assigned value whose target takes every value, after `$$any = $Inner add $Outer` only the accessors reaching a number or a string are offered", () => {
    ask.offersExactly(["$$any", "=", "$Inner", "add", "$Outer"], RuleSide.Do, [".n", ".inner"]);
    ask.walksToAccepted(["$$any", "=", "$Inner", "add"], ["$Outer", ".n"], RuleSide.Do);
  });
});

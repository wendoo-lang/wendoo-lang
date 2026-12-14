/**
 * The tile picker follows accessors as far as they reach (invariant 11 of
 * `tile-suggestions.instructions.md`). A value of a struct type reaches a type
 * accepted where it stands when its own type fits there, or an accessor the
 * picker offers after it reads a field whose type reaches one. Where a value
 * starts, a struct value is offered when its type reaches an accepted type;
 * after a value, an accessor is offered when its field's type does. The two
 * read one function, so a struct offered for a path is followed by each
 * accessor of the path in turn, and a field off every path is not offered.
 *
 * The sides are on the nested-call probe (`__fixtures__/nested-call-probe.ts`,
 * its header lists every call and struct), in the environment of the family
 * `deepStruct`, whose struct values reach the probe's types through accessors:
 * `Shell` reaches an `Inner` through two (`outer`, then `inner`), `Husk`
 * through three (`shell`, `outer`, `inner`), `Crate` reaches a string alone
 * through two (`note`, then `text`), and `Tag` has no field. `takeInner` takes
 * an `Inner`, `takeNumber` a number; no conversion reaches an `Inner` from a
 * number or a string, so `n` and `note` are off every path to an `Inner`. The
 * last suite adds the family `valueTypeChoice` for a call whose result waits
 * for a reader. Every walk to an accepted side places each tile where the
 * picker offers it and ends on a side `parseRule` gives no parse diagnostic and
 * no type diagnostic but `DataTypeConverted`.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { List } from "@wendoo/core";
import { type IBrainTileDef, RuleSide } from "@wendoo/core/brain";
import { parseRule, TypeDiagCode } from "@wendoo/core/brain/compiler";
import { buildInsertionContext, suggestTiles } from "@wendoo/core/brain/language-service";
import { CoreOpId } from "@wendoo/core/runtime";

import { type ProbeFamily, nestedCallProbe as probe } from "./__fixtures__/nested-call-probe";

/** The struct whose accessor each short name `.field` of the tests names; `.note` names `Shell`'s. */
const kFieldOwners: Record<string, string> = {
  m: "Inner",
  s: "Inner",
  n: "Outer",
  flag: "Outer",
  inner: "Outer",
  outer: "Shell",
  note: "Shell",
  shell: "Husk",
  text: "Note",
};

/** The picker and compiler questions over the probe environment of `families`, by the tests' short names. */
function probeQuestions(...families: ProbeFamily[]) {
  const env = probe.createEnvironment(...families);
  /** The tile id of a short name: a parenthesis, an operator, a probe value, accessor, word or call. */
  const idOf = (name: string): string => {
    if (name === "(") return probe.openParenId;
    if (name === ")") return probe.closeParenId;
    if (name === "neg") return `tile.op->${CoreOpId.Negate}`;
    if (name === "=") return `tile.op->${CoreOpId.Assign}`;
    if (name === "$InnerVar") return probe.variableId("Inner");
    if (name.startsWith("$")) return probe.literalId(name.slice(1));
    if (name.startsWith(".")) return probe.accessorId(kFieldOwners[name.slice(1)], name.slice(1));
    if (name === "fast") return probe.modifierId(name);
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
  /** Places each of `steps` after `names` where the picker offers it, then asserts the side is accepted. */
  const walksToAccepted = (names: readonly string[], steps: readonly string[], side: RuleSide): void => {
    const placed = [...names];
    for (const step of steps) {
      assert.ok(offers(placed, side).includes(idOf(step)), `${step} offered after ${placed.join(" ")}`);
      placed.push(step);
    }
    assert.ok(accepts(placed, side), `${placed.join(" ")} accepted`);
  };
  return { offersAndWithholds, walksToAccepted };
}

describe("a struct value two and three accessors from an accepted type", () => {
  const ask = probeQuestions("deepStruct");

  test("in an argument, `Shell` and `Husk` are offered and `Crate` and `Tag` are not, and each walks its path to an accepted side", () => {
    ask.offersAndWithholds(["takeInner"], RuleSide.Do, ["$Shell", "$Husk"], ["$Crate", "$Tag"]);
    ask.walksToAccepted(["takeInner"], ["$Shell", ".outer", ".inner"], RuleSide.Do);
    ask.walksToAccepted(["takeInner"], ["$Husk", ".shell", ".outer", ".inner"], RuleSide.Do);
    ask.offersAndWithholds(["checkInner"], RuleSide.When, ["$Shell", "$Husk"], ["$Crate", "$Tag"]);
    ask.walksToAccepted(["checkInner"], ["$Shell", ".outer", ".inner"], RuleSide.When);
    ask.walksToAccepted(["checkInner"], ["$Husk", ".shell", ".outer", ".inner"], RuleSide.When);
  });

  test("after each value on the path, the accessor of the path is offered and one off every path is not", () => {
    // `note` gives a `Note`, whose string reaches no `Inner`; `n` gives a
    // number, which reaches no `Inner` either. `flag` gives a boolean, which
    // the probe converts to an `Inner`.
    ask.offersAndWithholds(["takeInner", "$Shell"], RuleSide.Do, [".outer"], [".note"]);
    ask.offersAndWithholds(["takeInner", "$Shell", ".outer"], RuleSide.Do, [".inner", ".flag"], [".n"]);
    ask.offersAndWithholds(["takeInner", "$Husk"], RuleSide.Do, [".shell"], []);
    ask.offersAndWithholds(["takeInner", "$Husk", ".shell"], RuleSide.Do, [".outer"], [".note"]);
    ask.offersAndWithholds(["takeInner", "$Husk", ".shell", ".outer"], RuleSide.Do, [".inner"], [".n"]);
  });

  test("from the side holding the three-deep struct, its first accessor is offered and its path walks to an accepted side", () => {
    ask.offersAndWithholds(["takeInner", "$Husk"], RuleSide.Do, [".shell"], []);
    ask.walksToAccepted(["takeInner", "$Husk"], [".shell", ".outer", ".inner"], RuleSide.Do);
  });

  test("inside a group, `Shell` and `Husk` are offered and `Crate` and `Tag` are not, and the closed group is accepted", () => {
    ask.offersAndWithholds(["takeInner", "("], RuleSide.Do, ["$Shell", "$Husk"], ["$Crate", "$Tag"]);
    ask.walksToAccepted(["takeInner", "("], ["$Shell", ".outer", ".inner", ")"], RuleSide.Do);
    ask.walksToAccepted(["takeInner", "("], ["$Husk", ".shell", ".outer", ".inner", ")"], RuleSide.Do);
  });

  test("as an assigned value, `Shell` and `Husk` are offered and `Crate` and `Tag` are not, and each walks to an accepted assignment", () => {
    ask.offersAndWithholds(["$InnerVar", "="], RuleSide.Do, ["$Shell", "$Husk"], ["$Crate", "$Tag"]);
    ask.walksToAccepted(["$InnerVar", "="], ["$Shell", ".outer", ".inner"], RuleSide.Do);
    ask.walksToAccepted(["$InnerVar", "="], ["$Husk", ".shell", ".outer", ".inner"], RuleSide.Do);
  });

  test("under a prefix operator whose operand type the deep field has, `Shell` and `Husk` are offered and `Tag` is not", () => {
    // `neg` takes the number `n` gives, and `takeNumber` its result.
    ask.offersAndWithholds(["takeNumber", "neg"], RuleSide.Do, ["$Shell", "$Husk"], ["$Tag"]);
    ask.walksToAccepted(["takeNumber", "neg"], ["$Shell", ".outer", ".n"], RuleSide.Do);
    ask.walksToAccepted(["takeNumber", "neg"], ["$Husk", ".shell", ".outer", ".n"], RuleSide.Do);
  });
});

describe("the bare value of a waiting call takes a struct whose accessors reach a type that keeps the call readable", () => {
  // `outerMaybeNumberFastOrText` is choice(seq(optional number, fast),
  // string): after a number `fast` ends it, and a string selects the option
  // with no word, after which nothing reads its `Outer` where `takeNumber`
  // takes a number. `Shell` reaches a number through `outer` and `n`; `Crate`
  // reaches only a string, through `note` and `text`.
  const ask = probeQuestions("valueTypeChoice", "deepStruct");
  const sensor = "outerMaybeNumberFastOrText";

  test("`Shell` is offered in its argument and `Crate` is not; after `Shell` the path's accessor is offered and `note` is not", () => {
    ask.offersAndWithholds(["takeNumber", sensor], RuleSide.Do, ["$Shell"], ["$Crate"]);
    ask.offersAndWithholds(["takeNumber", sensor, "$Shell"], RuleSide.Do, [".outer"], [".note"]);
    ask.walksToAccepted(["takeNumber", sensor], ["$Shell", ".outer", ".n", "fast", ".n"], RuleSide.Do);
  });
});

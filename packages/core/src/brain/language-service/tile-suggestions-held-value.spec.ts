/**
 * The tile picker inside and after a value its tier turned away, read as any
 * open value (invariant 24 of `tile-suggestions.instructions.md`), and a value
 * offered for a reader only where it stands as placed (invariant 11).
 *
 * The sides stand on the nested-call probe (`__fixtures__/nested-call-probe.ts`)
 * with its family `heldValue`: `holdOuterNumber` and `checkOuterNumber` hold
 * an `Outer` and a number told apart by type (a one-option choice around a
 * bag), `numberOfOuterNumber` is an inline number sensor of the same spec, and
 * `holdOuterInner` holds an `Outer` and an `Inner`. After `holdOuterNumber
 * $Outer` a second `Outer` value lies in the tier of the filled `Outer`
 * argument: the open-end parse turns it away and its surplus holds it
 * (`ErrorExpr.turnedAway`). A reader that makes a number of it (`n`, or
 * `inner` then `m`) is taken by the free number argument. Base calls:
 * `outerOf` (an `Outer`; an optional number, an optional word `fast`),
 * `outerFrom` (an `Outer`; a required number, no word), `someOuter` (an
 * `Outer`, no argument), `takeNumber` (an actuator taking a number and a word
 * `amount` with a number), `mix` (an actuator with an optional number and
 * words). The family's sensors:
 * `outerFastOrAmount` (an optional `fast`, an optional `amount` with its
 * number), `outerNumberSlow` (a number, then `slow`), `outerOfInner` (an
 * optional `Inner`, an optional `fast`). The tests of a struct an accessor
 * path reaches take the family `deepStruct` too: `Shell` has the fields
 * `outer` (an `Outer`) and `note` (a `Note` holding a string).
 *
 * A held call is a call whose result waits for a reader (invariant 22): it
 * takes a tile into its arguments where a word that ends it stays reachable,
 * so its words and values are offered, and a sensor whose ending word a value
 * must precede is offered only as the whole content of a group. The calls
 * around a held value take nothing while it stands: their tiles' trials show
 * the side's surplus. Each offered path is walked, each tile offered where it
 * is placed, to a side the compiler accepts: `parseRule` gives it no parse
 * diagnostic, and no type diagnostic but `DataTypeConverted`.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { RuleSide } from "@wendoo/core/brain";
import { CoreOpId, CoreTypeIds, NIL_VALUE, TARGET_FUNC_ID_BASE } from "@wendoo/core/runtime";

import { nestedCallProbe } from "./__fixtures__/nested-call-probe";
import { pickerScenarios, type ScenarioEnvironment } from "./__fixtures__/picker-scenarios";

describe("the tile picker reads a value its tier turned away as an open value", () => {
  let sides: ReturnType<typeof nestedCallProbe.sides>;

  before(() => {
    sides = nestedCallProbe.sides("heldValue");
  });

  test("after a held call, its word, a value for it and its accessors are offered", () => {
    const side = ["holdOuterNumber", "$Outer", "outerOf"];
    assert.equal(sides.holdsTurnedAwayValue(side), true);
    for (const next of ["fast", "1", ".Outer.n"]) assert.equal(sides.offered(side, next), true, next);
    sides.walks(["holdOuterNumber"], ["$Outer", "outerOf", "fast", ".Outer.n"]);
    sides.walks(["holdOuterNumber"], ["$Outer", "outerOf", "1", "fast", ".Outer.n"]);
  });

  test("inside a held call, after its value, its word and `add` are offered, and a number after `add`", () => {
    const side = ["holdOuterNumber", "$Outer", "outerOf", "1"];
    assert.equal(sides.offered(side, "fast"), true);
    assert.equal(sides.offered(side, "add"), true);
    assert.equal(sides.offered([...side, "add"], "1"), true);
    sides.walks(side, ["add", "1", "fast", ".Outer.n"]);
  });

  test("a lone parameter word of a held call is offered its value", () => {
    sides.walks(["holdOuterNumber"], ["$Outer", "outerFastOrAmount", "amount", "1", "fast", ".Outer.n"]);
  });

  test("a sensor a value must precede the word of is offered in a group only, then its number, `)` and an accessor", () => {
    const held = ["holdOuterNumber", "$Outer"];
    // Bare, its result could be read only after two more tiles (invariant 22's limit).
    assert.equal(sides.offered(held, "outerNumberSlow"), false);
    assert.equal(sides.offered(held, "outerFrom"), false);
    sides.walks(held, ["(", "outerNumberSlow", "1", "slow", ")", ".Outer.n"]);
    sides.walks(held, ["(", "outerFrom", "1", ")", ".Outer.n"]);
  });

  test("a call waiting for a reader inside a held call is offered the reader its argument takes", () => {
    const side = ["holdOuterNumber", "$Outer", "outerOfInner", "someOuter"];
    assert.equal(sides.offered(side, ".Outer.inner"), true);
    sides.walks(["holdOuterNumber", "$Outer"], ["outerOfInner", "someOuter", ".Outer.inner", "fast", ".Outer.n"]);
  });

  test("the calls around the held value offer none of their words while it stands", () => {
    const side = ["mix", "numberOfOuterNumber", "$Outer", "$Outer"];
    assert.equal(sides.holdsTurnedAwayValue(side), true);
    for (const word of ["fast", "amount"]) assert.equal(sides.offered(side, word), false, word);
    assert.equal(sides.offered(["takeNumber", "numberOfOuterNumber", "$Outer", "$Outer"], "amount"), false);
    sides.walks(["mix", "numberOfOuterNumber", "$Outer"], ["$Outer", ".Outer.n", "fast"]);
  });

  test("by editing, a held call no reader makes a value its holder takes offers nothing, at its end or inside it", () => {
    // `holdOuterNumber 1` fills the number argument; the held `numberOf` is a
    // number, and no reader makes a number an `Outer`.
    const held = ["holdOuterNumber", "1", "numberOf"];
    assert.equal(sides.holdsTurnedAwayValue(held), true);
    assert.deepEqual(sides.offers(held), []);
    assert.deepEqual(sides.offers([...held, "$Outer"]), []);
    assert.deepEqual(sides.offers([...held, "("]), []);
  });

  test("on a WHEN side, the statement holder reads its held value as the actuator does", () => {
    sides.walks(["checkOuterNumber"], ["$Outer", "outerOf", "fast", ".Outer.n"], RuleSide.When);
  });
});

describe("a value offered for a reader stands as placed", () => {
  let sides: ReturnType<typeof nestedCallProbe.sides>;

  before(() => {
    sides = nestedCallProbe.sides("heldValue", "deepStruct");
  });

  test("a struct a call outside an unclosed group takes is not offered for its reader inside the group", () => {
    // `holdOuterNumber ( numberOfOuterNumber $Outer $Outer`: `holdOuterNumber`
    // takes the second `Outer`, and the group is unclosed at a tile.
    assert.equal(sides.offered(["holdOuterNumber", "(", "numberOfOuterNumber", "$Outer"], "$Outer"), false);
    assert.deepEqual(sides.offers(["holdOuterNumber", "(", "numberOfOuterNumber", "$Outer", "$Outer"]), []);
  });

  test("by editing, an accessor whose field would not stand where the value starts is not offered", () => {
    // A `Shell` fills the free number argument (the third tier); its field
    // `outer`, an `Outer`, would go to `holdOuterNumber` outside the group.
    const side = ["holdOuterNumber", "(", "numberOfOuterNumber", "$Outer", "shell"];
    assert.equal(sides.offered(side, ".Shell.outer"), false);
  });

  test("a struct its tier turns away and holds is offered, and followed by its reader", () => {
    // `takeNumber` takes no `Outer`: the second one is held, and `n` makes the number the free argument of
    // `numberOfOuterNumber` takes.
    sides.walks(["takeNumber", "(", "numberOfOuterNumber", "$Outer"], ["$Outer", ".Outer.n", ")"]);
  });

  test("a struct an accessor path reaches through a type that stands is offered, and each accessor after it", () => {
    sides.walks(["takeNumber", "(", "numberOfOuterNumber", "$Outer"], ["shell", ".Shell.outer", ".Outer.n", ")"]);
  });

  test("the side the stated limit withholds, written with the reader's value first, is offered tile by tile", () => {
    sides.walks(["holdOuterNumber"], ["(", "numberOfOuterNumber", "$Outer", ".Outer.n", "$Outer", ")"]);
  });
});

/**
 * A struct sensor a required word ends, standing where its holder's argument
 * of its type is filled, on the scenario tileset (`__fixtures__/picker-scenarios.ts`):
 * `stow` holds a `Piece`, a `Seat` and a number told apart by type, and `pick`
 * gives a `Piece` and takes
 * `choice(seq(optional anon(number), m(earliest)), anon(Seat))`. After
 * `stow $Piece`, `pick` is a second `Piece`, which its tier, the filled
 * `Piece` argument, turns away into the surplus, where the picker reads it as
 * a held value. The trial of `earliest` after `pick` holds the call with no
 * problem inside it, so the call stands as placed, as a value tile of its type
 * does there, and the word ends it.
 */
describe("a struct sensor a required word ends, as the second value of a filled type", () => {
  let env: ScenarioEnvironment;

  before(() => {
    env = pickerScenarios.createEnvironment();
  });

  test("the sensor is offered after the filled argument, and each tile of the side after it is offered and accepted", () => {
    for (const rule of [
      "WHEN DO !stow $Piece @pick earliest .Piece.owner",
      "WHEN DO !stow $Piece @pick 1 earliest .Piece.size",
      "WHEN DO !stow $Piece 1 @pick earliest .Piece.owner",
    ]) {
      assert.deepEqual(pickerScenarios.judgeRules(env, rule), { problems: [], missing: [] }, rule);
    }
  });
});

/**
 * A closing parenthesis is offered for a group that opens inside the held
 * value, never for one that opened before it: that group holds the call that
 * turned the value away, and closing it ends the call with the value still
 * held, which no tile mends (diagnostic 1003). The class needs a held value
 * that is an operator expression the picker reads as settled, inside a group
 * that opened before its holder. No family of the nested-call probe has one,
 * so this environment registers three overloads of core operators on the
 * family `heldValue`: `Inner add number -> number` (so `add` reads the held
 * `Inner`), `Inner add string -> Outer` (its right operand decides the result)
 * and `Outer sub Inner -> boolean` (a reader that leads the side on). With the
 * conversions boolean -> `Inner` -> `Outer`, after
 * `takeNumber ( numberOfOuterNumber $Outer $Outer . inner add text` the held
 * value is an `Outer`.
 */
describe("a closing parenthesis never closes a group around a held value's holder", () => {
  let sides: ReturnType<typeof nestedCallProbe.sides>;

  before(() => {
    sides = nestedCallProbe.sides("heldValue");
    const inner = nestedCallProbe.typeIdOf("Inner");
    const outer = nestedCallProbe.typeIdOf("Outer");
    const overloads: [string, string, string, string][] = [
      [CoreOpId.Add, inner, CoreTypeIds.Number, CoreTypeIds.Number],
      [CoreOpId.Add, inner, CoreTypeIds.String, outer],
      [CoreOpId.Subtract, outer, inner, CoreTypeIds.Boolean],
    ];
    for (const [k, [opId, left, right, result]] of overloads.entries()) {
      sides.services.edit.operatorOverloads.binary(
        opId,
        left,
        right,
        result,
        TARGET_FUNC_ID_BASE + 1900 + k,
        { exec: () => NIL_VALUE },
        false
      );
    }
  });

  test("after a held operator expression inside a group that opened before its holder, `)` is not offered", () => {
    const side = ["takeNumber", "(", "numberOfOuterNumber", "$Outer", "$Outer", ".Outer.inner", "add", "text"];
    assert.equal(sides.holdsTurnedAwayValue(side), true);
    assert.equal(sides.offered(side, ")"), false);
    assert.equal(sides.accepts([...side, ")"]), false);
    // The side is reached along offers, and the reader that is live there is still offered and leads on.
    sides.walks(["takeNumber", "("], [...side.slice(2), "sub", "inner", ")"]);
  });

  test("a group that opens inside a held value still closes", () => {
    sides.walks(["holdOuterNumber", "$Outer"], ["(", "outerFrom", "1", ")", ".Outer.n"]);
  });
});

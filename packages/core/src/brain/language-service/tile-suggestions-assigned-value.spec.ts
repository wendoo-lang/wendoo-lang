/**
 * The tile picker holds an assigned value to what its assignment takes
 * (invariant 10 of `tile-suggestions.instructions.md`): a value of a type is
 * taken where the typing rule stores it in the target (`resolveAssignment`,
 * no mismatch) and the assignment's result, of the type it stores, settles
 * where the assignment stands: at the side's root, as the value of an
 * enclosing assignment by this same rule, or, in a group, as the closed group
 * is read (an operand, or a struct an accessor reads). A target that takes
 * every value stores the value's own type, so `$number = $any = v` holds `v`
 * to what `$number` takes. The nil literal stores the target's type. The rule
 * is read where the value starts and after a value standing there.
 *
 * The same question offers a variable whose type takes every value where a
 * value starts outside every argument value: it is offered, beside what the
 * start offers by fit, where the assignment operator placed after it binds to
 * it and that assignment takes some value, so the reader offered after a
 * waiting `$any` and the `$any` offered for that reader agree. Right after an
 * assignment operator and in a group the operator binds to the variable; as an
 * infix operator's bare right operand or a prefix operator's operand it takes
 * the larger expression as its target, so the variable is not offered there.
 *
 * The sides stand on the DO side of the nested-call probe's base calls
 * (`__fixtures__/nested-call-probe.ts`), where the assignment operator is
 * placed, but where a test names the WHEN side, where it is not: `$number`,
 * `$any`, `$Outer` and `$Inner` are its variables of a number, the `any` type,
 * an `Outer` (fields `n` a number, `flag` a boolean, `inner` an `Inner`) and an
 * `Inner` (fields `m` a number, `s` a string); `1`, `text` and `inner` its
 * literals of a number, a string and an `Inner`. `outerOf` is an inline
 * `Outer` sensor taking an optional number and an optional word `fast`;
 * `takeNumber` an actuator taking a number. Each offered path is walked,
 * each tile offered where it is placed, to a side the compiler accepts:
 * `parseRule` gives it no parse diagnostic, and no type diagnostic but
 * `DataTypeConverted`. Where a side is reached by editing, the tiles before
 * the position are not the picker's offers.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { RuleSide } from "@wendoo/core/brain";

import { nestedCallProbe } from "./__fixtures__/nested-call-probe";

const nil = "nil";

describe("an assigned value is held to what its assignment takes", () => {
  let sides: ReturnType<typeof nestedCallProbe.sides>;

  before(() => {
    sides = nestedCallProbe.sides();
  });

  test("after `$number = $any =`, the nil literal is not offered: it would store an `any` in `$number`", () => {
    assert.equal(sides.offered(["$number", "=", "$any", "="], nil), false);
    assert.equal(sides.accepts(["$number", "=", "$any", "=", nil]), false);
    sides.walks(["$number", "=", "$any", "="], ["1"]);
  });

  test("the nil literal stores the target's type: after `not ( $any =` it is not offered, a number is", () => {
    // `$any = nil` stores an `any`, which `not` does not take; `$any = 1` stores a number, which it does.
    assert.equal(sides.offered(["not", "(", "$any", "="], nil), false);
    assert.equal(sides.accepts(["not", "(", "$any", "=", nil, ")"]), false);
    sides.walks(["not", "("], ["$any", "=", "1", ")"]);
  });

  test("the nil literal is offered where the target's type settles", () => {
    sides.walks(["$number", "="], [nil]);
    sides.walks(["$any", "="], [nil]);
    sides.walks(["$Outer", "=", "$Inner", "="], [nil]);
  });

  test("a call waiting for a reader in `$number = $any =` is offered the accessor that makes a number, and no argument or `=`", () => {
    const side = ["$number", "=", "$any", "=", "outerOf", "fast"];
    assert.equal(sides.offered(side, ".Outer.n"), true);
    for (const next of ["1", "="]) assert.equal(sides.offered(side, next), false, next);
    sides.walks(["$number", "=", "$any", "="], ["outerOf", "fast", ".Outer.n"]);
  });

  test("a struct waiting after `$number = $any =` is offered the accessor that reaches a number and no `=`", () => {
    const side = ["$number", "=", "$any", "=", "$Outer"];
    assert.equal(sides.offered(side, ".Outer.n"), true);
    assert.equal(sides.offered(side, "="), false);
    sides.walks(["$number", "=", "$any", "="], ["$Outer", ".Outer.n"]);
    // By editing: an `Inner` there is read by its number field.
    sides.walks(["$number", "=", "$any", "=", "$Inner"], [".Inner.m"]);
    assert.equal(sides.offered(["$number", "=", "$any", "=", "$Inner"], "="), false);
  });

  test("an assignment in a group that is a right operand takes what the closed group's operand takes", () => {
    const side = ["$number", "add", "(", "$number", "="];
    assert.equal(sides.offered(side, "1"), true);
    assert.equal(sides.offered(side, "$Outer"), true);
    assert.equal(sides.offered(side, "inner"), true);
    sides.walks(side, ["1", ")"]);
    sides.walks(side, ["$Outer", ".Outer.n", ")"]);
  });

  test("an assignment whose closed group an accessor reads takes a struct whose field settles", () => {
    sides.walks(["$number", "="], ["(", "$any", "=", "$Outer", ")", ".Outer.n"]);
  });

  test("a field is a target like a variable", () => {
    sides.walks(["$Outer", ".Outer.n", "="], ["1"]);
    sides.walks(["$Outer", ".Outer.n", "="], [nil]);
    sides.walks(["$Outer", ".Outer.inner", "="], ["$Inner"]);
  });

  test("`$Outer = $Inner =` takes what an `Inner` target stores, and that must settle in `$Outer`", () => {
    const side = ["$Outer", "=", "$Inner", "="];
    assert.equal(sides.offered(side, "$Inner"), true);
    assert.equal(sides.offered(side, "1"), false);
    sides.walks(side, ["inner"]);
    sides.walks(side, ["$Outer", ".Outer.inner"]);
  });

  test("a root assignment to the `any` variable takes every value", () => {
    const side = ["$any", "="];
    for (const next of ["$Outer", "$Inner", "1", "text", nil, "(", "outerOf"]) {
      assert.equal(sides.offered(side, next), true, next);
    }
    sides.walks(side, ["text"]);
  });

  test("by editing, a chain whose stored type cannot settle offers nothing, no opening parenthesis either", () => {
    assert.deepEqual(sides.offers(["$number", "=", "$Outer", "="]), []);
  });

  test("the `any` variable is offered where a typed assigned value starts, for the assignment that reads it", () => {
    assert.equal(sides.offered(["$number", "="], "$any"), true);
    assert.deepEqual(sides.offers(["$number", "=", "$any"]), [sides.tileId("=")]);
    sides.walks(["$number", "="], ["$any", "=", "1"]);
    sides.walks(["$Outer", ".Outer.n", "="], ["$any", "=", "1"]);
    sides.walks(["$number", "=", "$any", "="], ["$any", "=", "1"]);
  });

  test("the `any` variable is offered in a group, where the assignment operator binds to it", () => {
    sides.walks(["$number", "="], ["(", "$any", "=", "1", ")"]);
    sides.walks(["$number", "add"], ["(", "$any", "=", "1", ")"]);
    sides.walks(["$number", "="], ["neg", "(", "$any", "=", "1", ")"]);
  });

  test("the `any` variable is not offered where the assignment operator would take a larger target", () => {
    // `$number add $any =` assigns to `$number add $any`, and `neg $any =` to `neg $any`.
    assert.equal(sides.offered(["$number", "add"], "$any"), false);
    assert.equal(sides.offered(["$number", "=", "neg"], "$any"), false);
    assert.equal(sides.offered(["neg"], "$any"), false);
  });

  test("on the WHEN side, where the assignment operator is not placed, the `any` variable is not offered for it", () => {
    assert.equal(sides.offered(["$number", "add", "("], "$any", RuleSide.When), false);
    assert.equal(sides.offered(["$number", "add", "("], "1", RuleSide.When), true);
  });

  test("inside an argument value the `any` variable is not offered for an assignment", () => {
    // An assignment there is a problem the parser reports (`AssignmentInArgumentValue`).
    assert.equal(sides.offered(["takeNumber"], "$any"), false);
    assert.equal(sides.offered(["takeNumber", "("], "$any"), false);
  });

  test("where nothing restricts the start, the `any` variable is offered as a value", () => {
    assert.equal(sides.offered([], "$any"), true);
    assert.equal(sides.offered(["("], "$any"), true);
    sides.walks([], ["$any", "=", "1"]);
  });
});

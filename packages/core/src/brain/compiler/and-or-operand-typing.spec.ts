/**
 * The typing rule of `and` and `or` (`resolveBinaryOperator` in `value-type.ts`), as type inference
 * applies it to a parsed side. The rule a user holds is "each side is read as true or false":
 *
 * - the overload of both operand types as they are applies when there is one (core registers one,
 *   over two booleans);
 * - else each operand that is not a boolean converts to a boolean on its own, by a registered
 *   conversion of at most `MAX_COERCION_PATH_LENGTH` steps, and the overload of two booleans
 *   applies;
 * - an operand of a type with no conversion to a boolean (a struct with none registered, a value of
 *   the `any` type or of the unknown type, the nil literal) leaves the operator unresolved: a type
 *   problem (`NoOverloadForBinaryOp`) that evaluates to nothing.
 *
 * Every other infix operator follows its own rule: the overload of the operand types as they are,
 * else one operand converted to the other's type. `plus` is the control: two booleans have no
 * `plus` overload and neither converts to the other's type, so they stay a type problem, although
 * both would reach the number overload if each converted on its own.
 *
 * Type inference stores each operand's conversion on that operand's node (`TypeInfo.conversion`),
 * which the emitter reads (`emitShortCircuit` in `rule-compiler.ts`), and reports one informational
 * `DataTypeConverted` diagnostic on each converted operand's node.
 *
 * Side notation: `yes` a boolean literal, `1` a number literal, `"s"` a string literal, `$lamp` a
 * variable of the struct `TypingLamp` (a conversion to a boolean registered), `$crate` a variable
 * of the struct `TypingCrate` (none registered), `$any` a variable of the `any` type, `$unknown` a
 * variable of the unknown type, `nil` core's nil literal; `and`, `or`, `plus` core's operators.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List } from "@wendoo/core";
import { type BrainServices, type IBrainTileDef, type ITileCatalog, mkOperatorTileId } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { type BinaryOpExpr, parseRule, TypeDiagCode } from "@wendoo/core/brain/compiler";
import { BrainTileLiteralDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import { CoreOpId, CoreTypeIds, TRUE_VALUE, type TypeId } from "@wendoo/core/runtime";

/** The operand tokens of the table, and whether a value of each converts to a boolean (or is one). */
const OPERANDS: readonly { token: string; boolean: "is" | "converts" | "none" }[] = [
  { token: "yes", boolean: "is" },
  { token: "1", boolean: "converts" },
  { token: '"s"', boolean: "converts" },
  { token: "$lamp", boolean: "converts" },
  { token: "$crate", boolean: "none" },
  { token: "$any", boolean: "none" },
  { token: "$unknown", boolean: "none" },
  { token: "nil", boolean: "none" },
];

describe("`and` and `or` convert each operand to a boolean on its own", () => {
  let services: BrainServices;
  const tiles: Record<string, IBrainTileDef> = {};

  before(() => {
    services = __test__createBrainServices();
    const types = services.runtime.types;
    const lamp: TypeId = types.addStructType("TypingLamp", { atomId: 29301, fields: List.empty() });
    const crate: TypeId = types.addStructType("TypingCrate", { atomId: 29302, fields: List.empty() });
    services.shared.conversions.register({
      id: 29303,
      fromType: lamp,
      toType: CoreTypeIds.Boolean,
      cost: 1,
      fn: { exec: () => TRUE_VALUE },
    });
    const catalog = services.edit.tiles;
    const own: Record<string, IBrainTileDef> = {
      yes: new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, services),
      "1": new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services),
      '"s"': new BrainTileLiteralDef(CoreTypeIds.String, "s", {}, services),
      $lamp: new BrainTileVariableDef("typing.lamp", "lamp", lamp, "typing-var-lamp"),
      $crate: new BrainTileVariableDef("typing.crate", "crate", crate, "typing-var-crate"),
      $any: new BrainTileVariableDef("typing.any", "anything", CoreTypeIds.Any, "typing-var-any"),
      $unknown: new BrainTileVariableDef("typing.unknown", "unknown", CoreTypeIds.Unknown, "typing-var-unknown"),
    };
    for (const tile of Object.values(own)) catalog.registerTileDef(tile);
    Object.assign(tiles, own);
    tiles.nil = new BrainTileLiteralDef(CoreTypeIds.Nil, undefined, {}, services);
    tiles.and = catalog.get(mkOperatorTileId(CoreOpId.And))!;
    tiles.or = catalog.get(mkOperatorTileId(CoreOpId.Or))!;
    tiles.plus = catalog.get(mkOperatorTileId(CoreOpId.Add))!;
  });

  /** How type inference typed the one binary operation of `side` (tokens separated by spaces, a WHEN side). */
  function typing(side: string) {
    const list = List.from(
      side.split(" ").map((token) => {
        const tile = tiles[token];
        if (!tile) throw new Error(`no tile for the side token ${token}`);
        return tile;
      })
    );
    const result = parseRule(
      list,
      List.empty<IBrainTileDef>(),
      List.from<ITileCatalog>([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    assert.equal(result.parseResult.diags.size(), 0, `${side}: no parse diagnostic`);
    const expr = result.whenParseResult.exprs.get(0) as BinaryOpExpr;
    assert.equal(expr.kind, "binaryOp", `${side}: one binary operation`);
    const env = result.typeInfo.typeEnv;
    const diags = result.typeInfo.diags.toArray();
    const convertedDiagsOn = (nodeId: number) =>
      diags.filter((d) => d.code === TypeDiagCode.DataTypeConverted && d.nodeId === nodeId).length;
    return {
      resolved: env.get(expr.nodeId)?.overload !== undefined && env.get(expr.nodeId)?.failed !== true,
      result: env.get(expr.nodeId)?.inferred,
      leftConverted: env.get(expr.left.nodeId)?.conversion !== undefined,
      rightConverted: env.get(expr.right.nodeId)?.conversion !== undefined,
      leftDiags: convertedDiagsOn(expr.left.nodeId),
      rightDiags: convertedDiagsOn(expr.right.nodeId),
      convertedDiags: diags.filter((d) => d.code === TypeDiagCode.DataTypeConverted).length,
      noOverload: diags.filter((d) => d.code === TypeDiagCode.NoOverloadForBinaryOp).length,
    };
  }

  for (const op of ["and", "or"]) {
    test(`\`${op}\` over every pair of operand types: resolves when each operand is or converts to a boolean, converting each that is not one`, () => {
      for (const left of OPERANDS) {
        for (const right of OPERANDS) {
          const side = `${left.token} ${op} ${right.token}`;
          const resolves = left.boolean !== "none" && right.boolean !== "none";
          const actual = typing(side);
          assert.equal(actual.resolved, resolves, `${side}: resolves`);
          if (resolves) {
            assert.equal(actual.result, CoreTypeIds.Boolean, `${side}: the overload of two booleans`);
            assert.equal(actual.noOverload, 0, `${side}: no type problem`);
          } else {
            assert.equal(actual.noOverload, 1, `${side}: one type problem`);
          }
          assert.equal(actual.leftConverted, resolves && left.boolean === "converts", `${side}: left converts`);
          assert.equal(actual.rightConverted, resolves && right.boolean === "converts", `${side}: right converts`);
        }
      }
    });
  }

  test("the conversion diagnostic is reported once on each converted operand", () => {
    for (const [side, left, right] of [
      ["1 and 1", 1, 1],
      ['"s" or $lamp', 1, 1],
      ["1 or yes", 1, 0],
      ["yes and $lamp", 0, 1],
      ["yes or yes", 0, 0],
    ] as const) {
      const actual = typing(side);
      assert.equal(actual.leftDiags, left, `${side}: on the left operand`);
      assert.equal(actual.rightDiags, right, `${side}: on the right operand`);
      assert.equal(actual.convertedDiags, left + right, `${side}: none elsewhere`);
    }
  });

  test("`plus` follows the rule of one operand converted to the other's type", () => {
    // Two booleans: no overload, and a boolean does not convert to a boolean, so no operand converts.
    const twoBooleans = typing("yes plus yes");
    assert.equal(twoBooleans.resolved, false, "yes plus yes is a type problem");
    assert.equal(twoBooleans.leftConverted || twoBooleans.rightConverted, false, "no operand converts");
    // A boolean and a string: the boolean converts to a string and the string overload applies.
    const mixed = typing('yes plus "s"');
    assert.equal(mixed.resolved, true, 'yes plus "s" resolves');
    assert.equal(mixed.result, CoreTypeIds.String, "the overload of two strings");
    assert.deepEqual([mixed.leftConverted, mixed.rightConverted], [true, false], "the left operand alone converts");
  });
});

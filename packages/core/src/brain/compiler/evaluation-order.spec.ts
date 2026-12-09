/**
 * `argumentEvaluationOrder`: the order in which a call's placed argument
 * values evaluate. Values evaluate in placement order, except that every
 * value of a repeated argument evaluates in the argument's one step, which
 * stands where the argument's first value stands. A lone parameter word and
 * a modifier place no value and are in no step. The compiler emits a call's
 * values by these steps, and the provider order reads them.
 *
 * Each test parses one side and reads the steps of its root call as the `at`
 * (the index of the first tile) of each value, one inner list per step.
 *
 * Fixture tiles, all registered in this file's own services; every value is
 * the Number literal `seven`:
 *
 * - `act`: an actuator taking an optional bare Number, the Number parameters
 *   `speed` and `turn`, the Number parameter `flag` declaring
 *   `optionalValue`, and the modifier `fast`.
 * - `pair`: an actuator taking two bare Numbers in sequence, each its own slot.
 * - `gather`: an actuator taking any number of bare Numbers, gathered into one
 *   list, and the parameter `speed`.
 * - `both`: an actuator taking any number of bare Numbers and any number of
 *   `item` values, each gathered into its own list, the parameter `speed` and
 *   the modifier `fast`.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List } from "@wendoo/core";
import type { BrainServices, IBrainTileDef } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { argumentEvaluationOrder, parseBrainTiles } from "@wendoo/core/brain/compiler";
import {
  BrainTileActuatorDef,
  BrainTileLiteralDef,
  BrainTileModifierDef,
  BrainTileParameterDef,
} from "@wendoo/core/brain/tiles";
import {
  type BrainActionCallSpec,
  bag,
  CoreParameterId,
  CoreTypeIds,
  mkActionDescriptor,
  mkCallDef,
  mod,
  optional,
  param,
  repeated,
  seq,
  VOID_VALUE,
} from "@wendoo/core/runtime";

let world: BrainServices;
let act: BrainTileActuatorDef;
let pair: BrainTileActuatorDef;
let gather: BrainTileActuatorDef;
let both: BrainTileActuatorDef;
let speed: BrainTileParameterDef;
let turn: BrainTileParameterDef;
let flag: BrainTileParameterDef;
let item: BrainTileParameterDef;
let fast: BrainTileModifierDef;
let seven: BrainTileLiteralDef;

before(() => {
  world = __test__createBrainServices();
  const fns = world.runtime.functions;
  const bare = (name: string) => param(CoreParameterId.AnonymousNumber, { name, anonymous: true });
  const actuator = (fnId: number, name: string, spec: BrainActionCallSpec) =>
    new BrainTileActuatorDef(
      name,
      mkActionDescriptor("actuator", fns.register(fnId, name, false, { exec: () => VOID_VALUE }, mkCallDef(spec)))
    );

  speed = new BrainTileParameterDef("evalorder.speed", CoreTypeIds.Number);
  turn = new BrainTileParameterDef("evalorder.turn", CoreTypeIds.Number);
  flag = new BrainTileParameterDef("evalorder.flag", CoreTypeIds.Number);
  item = new BrainTileParameterDef("evalorder.item", CoreTypeIds.Number);
  fast = new BrainTileModifierDef("evalorder.fast");
  act = actuator(
    4980,
    "evalorder-act",
    bag(
      optional(bare("value")),
      optional(param("evalorder.speed")),
      optional(param("evalorder.turn")),
      optional(param("evalorder.flag", { optionalValue: true })),
      optional(mod("evalorder.fast"))
    )
  );
  pair = actuator(4981, "evalorder-pair", seq(bare("first"), bare("second")));
  gather = actuator(
    4982,
    "evalorder-gather",
    bag(repeated(bare("value"), { min: 0 }), optional(param("evalorder.speed")))
  );
  both = actuator(
    4983,
    "evalorder-both",
    bag(
      repeated(bare("value"), { min: 0 }),
      repeated(param("evalorder.item"), { min: 0 }),
      optional(param("evalorder.speed")),
      optional(mod("evalorder.fast"))
    )
  );
  seven = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, world);
  for (const tile of [speed, turn, flag, item, fast, act, pair, gather, both, seven]) {
    world.edit.tiles.registerTileDef(tile);
  }
});

/** The steps of the root call of `tiles`, parsed as one side, as the `at` of each value, step by step. */
function steps(tiles: IBrainTileDef[]): number[][] {
  const exprs = parseBrainTiles(
    List.from(tiles),
    world.shared.conversions,
    world.runtime.types,
    world.app.localizer
  ).exprs;
  const call = exprs.get(0);
  assert.equal(exprs.size(), 1, "the side parses to one expression");
  assert.ok(call.kind === "actuator", "the side is one actuator call");
  return argumentEvaluationOrder(call)
    .toArray()
    .map((step) => step.values.toArray().map((value) => value.at));
}

/** Whether each step of the root call of `tiles` is a repeated argument's, step by step. */
function repeatedSteps(tiles: IBrainTileDef[]): boolean[] {
  const exprs = parseBrainTiles(
    List.from(tiles),
    world.shared.conversions,
    world.runtime.types,
    world.app.localizer
  ).exprs;
  const call = exprs.get(0);
  assert.ok(call.kind === "actuator", "the side is one actuator call");
  return argumentEvaluationOrder(call)
    .toArray()
    .map((step) => step.repeated);
}

describe("argumentEvaluationOrder", () => {
  test("bare values only: each bare value is its own step, in placement order", () => {
    assert.deepEqual(steps([pair, seven, seven]), [[1], [2]]);
  });

  test("parameter values only: each parameter is its own step, in placement order", () => {
    assert.deepEqual(steps([act, turn, seven, speed, seven]), [[1], [3]]);
  });

  test("bare and parameter values mixed: one step each, in placement order", () => {
    assert.deepEqual(steps([act, speed, seven, seven, turn, seven]), [[1], [3], [4]]);
  });

  test("one repeated argument: its values are one step, where its first value stands", () => {
    // gather 7 speed 7 7: the bare values at 1 and 4 form the repeated argument's
    // step at 1; the speed value, placed between them, evaluates after both.
    assert.deepEqual(steps([gather, seven, speed, seven, seven]), [[1, 4], [2]]);
    assert.deepEqual(repeatedSteps([gather, seven, speed, seven, seven]), [true, false]);
  });

  test("two repeated arguments interleaved: each argument is one step, where its own first value stands", () => {
    // both 7 item 7 7 item 7 speed 7: bare values at 1 and 4, item values at
    // 2 and 5, the speed value at 7.
    assert.deepEqual(steps([both, seven, item, seven, seven, item, seven, speed, seven]), [[1, 4], [2, 5], [7]]);
    // both item 7 7 item 7 7: item values at 1 and 4, bare values at 3 and 6.
    assert.deepEqual(steps([both, item, seven, seven, item, seven, seven]), [
      [1, 4],
      [3, 6],
    ]);
  });

  test("a lone parameter word between values is in no step and leaves their order", () => {
    // act speed 7 flag turn 7 7: flag at 3 carries no value.
    assert.deepEqual(steps([act, speed, seven, flag, turn, seven, seven]), [[1], [4], [6]]);
  });

  test("a modifier between values is in no step and leaves their order", () => {
    assert.deepEqual(steps([act, speed, seven, fast, seven]), [[1], [4]]);
    // A modifier between two values of a repeated argument leaves them one step.
    assert.deepEqual(steps([both, seven, fast, seven]), [[1, 3]]);
  });
});

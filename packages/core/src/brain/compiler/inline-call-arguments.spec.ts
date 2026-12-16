/**
 * Parser tests for action calls nested in value expressions: an inline sensor
 * takes the arguments its call spec declares, and a sensor call nested in
 * another call's argument value, inline or head-only, claims every
 * argument word and bare value its own spec accepts before the enclosing call
 * sees them. Each tree is asserted through `render`, which names every call
 * with its span and every argument with `at`, the index of its first tile.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import {
  type BrainServices,
  CoreControlFlowId,
  type IBrainTileDef,
  mkVariableTileId,
  TilePlacement,
} from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { Expr, ParseResult, SlotExpr } from "@wendoo/core/brain/compiler";
import { diagnosticSeverity, ParseDiagCode, parseBrainTiles, parseRule } from "@wendoo/core/brain/compiler";
import {
  BrainTileAccessorDef,
  BrainTileActuatorDef,
  BrainTileControlFlowDef,
  BrainTileLiteralDef,
  BrainTileModifierDef,
  BrainTileOperatorDef,
  BrainTileParameterDef,
  BrainTileSensorDef,
  BrainTileVariableDef,
} from "@wendoo/core/brain/tiles";
import {
  type BrainActionCallSpec,
  bag,
  CoreParameterId,
  CoreTypeIds,
  choice,
  isDeclaredArgSlot,
  mkActionDescriptor,
  mkCallDef,
  mkParameterTileId,
  mkTypeId,
  mod,
  NativeType,
  optional,
  param,
  repeated,
  seq,
  VOID_VALUE,
} from "@wendoo/core/runtime";

const kSpeedId = "inlinecall.speed";
const kPeriodId = "inlinecall.period";
const kForwardId = "inlinecall.forward";
const kLeftId = "inlinecall.left";
const kNearId = "inlinecall.near";
const kSoftId = "inlinecall.soft";
const kSpinSpeedId = "inlinecall.spin-speed";
const kSpinSecondsId = "inlinecall.spin-seconds";

let services: BrainServices;

/** The display name `render` gives each tile; built in `before`. */
const names = new Map<IBrainTileDef, string>();
/** The label `render` gives each anonymous slot, keyed by the slot's tile id. */
const anonLabels = new Map<string, string>();

let paramSpeed: BrainTileParameterDef;
let paramPeriod: BrainTileParameterDef;
let modForward: BrainTileModifierDef;
let modLeft: BrainTileModifierDef;
let modNear: BrainTileModifierDef;
let modSoft: BrainTileModifierDef;

/** Inline Number sensor taking an optional `period`. */
let wave: BrainTileSensorDef;
/** `wave` whose `period` declares `optionalValue`. */
let waveOV: BrainTileSensorDef;
/** Inline Number sensor taking an optional bare Number. */
let jitter: BrainTileSensorDef;
/** Inline Number sensor whose `period` is required. */
let crest: BrainTileSensorDef;
/** Inline Number sensor whose spec is `seq(period, bare Number)`. */
let track: BrainTileSensorDef;
/** Inline Number sensor whose spec is `choice(near, bare Number)`. */
let pick: BrainTileSensorDef;
/** Inline Number sensor whose spec is `near` repeated. */
let pulse: BrainTileSensorDef;
/** Inline Number sensor whose spec is a bag of an optional `period` and an optional `near`. */
let blink: BrainTileSensorDef;
/** Inline Number sensor taking an optional `speed` and an optional `period`. */
let sway: BrainTileSensorDef;
/** Inline Number sensor taking the modifier `near` and an optional bare Number. */
let drift: BrainTileSensorDef;
/** Inline sensor reading a struct with the field `x`, taking an optional bare Number. */
let locate: BrainTileSensorDef;
/** Inline Number sensor whose spec is `choice(bare String, bare Number)`. */
let sort: BrainTileSensorDef;
/** Inline Number sensor whose spec is `choice(bare String, bare Boolean)`. */
let flip: BrainTileSensorDef;

/** Actuator taking a bare speed, an optional bare number of seconds, and the modifier `left`. */
let spin: BrainTileActuatorDef;
/** Actuator taking an optional `speed`, the modifier `forward`, and an optional `period`. */
let move: BrainTileActuatorDef;
/** `move` whose `speed` and `period` declare `optionalValue`. */
let moveOV: BrainTileActuatorDef;
/** Actuator taking an optional bare value and the modifier `soft`. */
let tow: BrainTileActuatorDef;
/** Actuator taking an optional bare value and an optional `speed`. */
let haul: BrainTileActuatorDef;

/** Head-only sensor taking an optional bare value. */
let timer: BrainTileSensorDef;
/** Head-only sensor taking the modifier `near`. */
let sees: BrainTileSensorDef;
/** Head-only sensor taking the modifier `soft`. */
let ping: BrainTileSensorDef;
/** Head-only sensor taking an optional bare value and an optional `speed`. */
let gauge: BrainTileSensorDef;

let lit1: BrainTileLiteralDef;
let lit2: BrainTileLiteralDef;
let lit3: BrainTileLiteralDef;
let lit5: BrainTileLiteralDef;
let lit7: BrainTileLiteralDef;
let litHalf: BrainTileLiteralDef;
let varDelay: BrainTileVariableDef;
/** Variable holding `locate`'s struct type. */
let varPos: BrainTileVariableDef;
/** Accessor of the field `x` of `locate`'s struct type. */
let accX: BrainTileAccessorDef;
let opAdd: BrainTileOperatorDef;
let opSubtract: BrainTileOperatorDef;
let opMultiply: BrainTileOperatorDef;
let opGreater: BrainTileOperatorDef;
let opAssign: BrainTileOperatorDef;
let opNot: BrainTileOperatorDef;
let opNegate: BrainTileOperatorDef;
let openParen: BrainTileControlFlowDef;
let closeParen: BrainTileControlFlowDef;

before(() => {
  services = __test__createBrainServices();
  let nextFnId = 4300;

  function entry(name: string, callSpec: BrainActionCallSpec) {
    return services.runtime.functions.register(
      nextFnId++,
      name,
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(callSpec)
    );
  }

  function inlineSensor(
    name: string,
    callSpec: BrainActionCallSpec,
    display = name,
    outputType: string = CoreTypeIds.Number
  ): BrainTileSensorDef {
    const id = `inlinecall.${name}`;
    const tile = new BrainTileSensorDef(id, mkActionDescriptor("sensor", entry(id, callSpec), outputType), {
      placement: TilePlacement.EitherSide | TilePlacement.Inline,
    });
    names.set(tile, display);
    return tile;
  }

  function headOnlySensor(name: string, callSpec: BrainActionCallSpec): BrainTileSensorDef {
    const id = `inlinecall.${name}`;
    const tile = new BrainTileSensorDef(id, mkActionDescriptor("sensor", entry(id, callSpec), CoreTypeIds.Number));
    names.set(tile, name);
    return tile;
  }

  function actuator(name: string, callSpec: BrainActionCallSpec, display = name): BrainTileActuatorDef {
    const id = `inlinecall.${name}`;
    const tile = new BrainTileActuatorDef(id, mkActionDescriptor("actuator", entry(id, callSpec)));
    names.set(tile, display);
    return tile;
  }

  function named<T extends IBrainTileDef>(tile: T, name: string): T {
    names.set(tile, name);
    return tile;
  }

  const anonNumber = () => param(CoreParameterId.AnonymousNumber, { anonymous: true });
  const anonString = () => param(CoreParameterId.AnonymousString, { anonymous: true });
  const anonBoolean = () => param(CoreParameterId.AnonymousBoolean, { anonymous: true });
  anonLabels.set(mkParameterTileId(CoreParameterId.AnonymousNumber), "#");
  anonLabels.set(mkParameterTileId(CoreParameterId.AnonymousString), "#str");
  anonLabels.set(mkParameterTileId(CoreParameterId.AnonymousBoolean), "#bool");
  anonLabels.set(mkParameterTileId(kSpinSpeedId), "#speed");
  anonLabels.set(mkParameterTileId(kSpinSecondsId), "#seconds");

  paramSpeed = named(new BrainTileParameterDef(kSpeedId, CoreTypeIds.Number), "speed");
  paramPeriod = named(new BrainTileParameterDef(kPeriodId, CoreTypeIds.Number), "period");
  modForward = named(new BrainTileModifierDef(kForwardId), "forward");
  modLeft = named(new BrainTileModifierDef(kLeftId), "left");
  modNear = named(new BrainTileModifierDef(kNearId), "near");
  modSoft = named(new BrainTileModifierDef(kSoftId), "soft");

  wave = inlineSensor("wave", bag(optional(param(kPeriodId))));
  waveOV = inlineSensor("wave-ov", bag(optional(param(kPeriodId, { optionalValue: true }))), "wave");
  jitter = inlineSensor("jitter", bag(optional(anonNumber())));
  crest = inlineSensor("crest", bag(param(kPeriodId)));
  track = inlineSensor("track", seq(param(kPeriodId), anonNumber()));
  pick = inlineSensor("pick", choice(mod(kNearId), anonNumber()));
  pulse = inlineSensor("pulse", repeated(mod(kNearId), { min: 1 }));
  blink = inlineSensor("blink", bag(optional(param(kPeriodId)), optional(mod(kNearId))));
  sway = inlineSensor("sway", bag(optional(param(kSpeedId)), optional(param(kPeriodId))));
  drift = inlineSensor("drift", bag(optional(mod(kNearId)), optional(anonNumber())));
  const spotTypeId = mkTypeId(NativeType.Struct, "inlinecall-spot");
  locate = inlineSensor("locate", bag(optional(anonNumber())), "locate", spotTypeId);
  sort = inlineSensor("sort", choice(anonString(), anonNumber()));
  flip = inlineSensor("flip", choice(anonString(), anonBoolean()));

  spin = actuator(
    "spin",
    bag(
      param(kSpinSpeedId, { anonymous: true }),
      optional(param(kSpinSecondsId, { anonymous: true })),
      optional(mod(kLeftId))
    )
  );
  move = actuator("move", bag(optional(param(kSpeedId)), optional(mod(kForwardId)), optional(param(kPeriodId))));
  moveOV = actuator(
    "move-ov",
    bag(
      optional(param(kSpeedId, { optionalValue: true })),
      optional(mod(kForwardId)),
      optional(param(kPeriodId, { optionalValue: true }))
    ),
    "move"
  );
  tow = actuator("tow", bag(optional(anonNumber()), optional(mod(kSoftId))));
  haul = actuator("haul", bag(optional(anonNumber()), optional(param(kSpeedId))));

  timer = headOnlySensor("timer", bag(optional(anonNumber())));
  sees = headOnlySensor("sees", bag(optional(mod(kNearId))));
  ping = headOnlySensor("ping", bag(optional(mod(kSoftId))));
  gauge = headOnlySensor("gauge", bag(optional(anonNumber()), optional(param(kSpeedId))));

  lit1 = named(new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services), "1");
  lit2 = named(new BrainTileLiteralDef(CoreTypeIds.Number, 2, {}, services), "2");
  lit3 = named(new BrainTileLiteralDef(CoreTypeIds.Number, 3, {}, services), "3");
  lit5 = named(new BrainTileLiteralDef(CoreTypeIds.Number, 5, {}, services), "5");
  lit7 = named(new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, services), "7");
  litHalf = named(new BrainTileLiteralDef(CoreTypeIds.Number, 0.5, {}, services), "0.5");
  varDelay = named(
    new BrainTileVariableDef(mkVariableTileId("inlinecall-delay"), "delay", CoreTypeIds.Number, "inlinecall-delay"),
    "$delay"
  );
  varPos = named(
    new BrainTileVariableDef(mkVariableTileId("inlinecall-pos"), "pos", spotTypeId, "inlinecall-pos"),
    "$pos"
  );
  accX = named(new BrainTileAccessorDef(spotTypeId, "x", CoreTypeIds.Number), "x");
  opAdd = named(new BrainTileOperatorDef("add", {}, services), "+");
  opSubtract = named(new BrainTileOperatorDef("sub", {}, services), "-");
  opMultiply = named(new BrainTileOperatorDef("mul", {}, services), "*");
  opGreater = named(new BrainTileOperatorDef("gt", {}, services), ">");
  opAssign = named(new BrainTileOperatorDef("assign", {}, services), "=");
  opNot = named(new BrainTileOperatorDef("not", {}, services), "NOT");
  opNegate = named(new BrainTileOperatorDef("neg", {}, services), "NEG");
  openParen = new BrainTileControlFlowDef(CoreControlFlowId.OpenParen);
  closeParen = new BrainTileControlFlowDef(CoreControlFlowId.CloseParen);
});

// ---- Helpers ----

function parse(tiles: IBrainTileDef[]): ParseResult {
  return parseBrainTiles(List.from(tiles), services.shared.conversions, services.runtime.types, services.app.localizer);
}

function nameOf(tile: IBrainTileDef): string {
  const name = names.get(tile);
  if (name === undefined) assert.fail(`no test name for tile ${tile.tileId}`);
  return name;
}

/** The label of the anonymous slot `entry` fills in a call of `tile`. */
function anonLabel(tile: BrainTileActuatorDef | BrainTileSensorDef, entry: SlotExpr): string {
  const slots = tile.action.callDef.argSlots;
  for (let i = 0; i < slots.size(); i++) {
    const slot = slots.get(i);
    if (slot.slotId === entry.slotId && isDeclaredArgSlot(slot)) return anonLabels.get(slot.argSpec.tileId) ?? "#?";
  }
  return "#?";
}

/**
 * A one-line rendering of `expr`. A call renders as `name[from-to](args)`, its
 * arguments ordered by `at` and each prefixed with `at:`: a bare value as
 * `#label=value`, a modifier as its name, a parameter as `name=value`, or as
 * its name alone when the word is lone. An operation and an assignment render
 * parenthesized, an accessor as `object.field`, and an error node as
 * `!(inner)`.
 */
function render(expr: Expr): string {
  switch (expr.kind) {
    case "sensor":
    case "actuator": {
      const args: { at: number; text: string }[] = [];
      for (const anon of expr.anons.toArray()) {
        args.push({ at: anon.at, text: `${anonLabel(expr.tileDef, anon)}=${render(anon.expr)}` });
      }
      for (const modifier of expr.modifiers.toArray()) {
        args.push({ at: modifier.at, text: render(modifier.expr) });
      }
      for (const parameter of expr.parameters.toArray()) {
        args.push({ at: parameter.at, text: render(parameter.expr) });
      }
      args.sort((a, b) => a.at - b.at);
      const head = `${nameOf(expr.tileDef)}[${expr.span.from}-${expr.span.to}]`;
      return args.length === 0 ? head : `${head}(${args.map((arg) => `${arg.at}:${arg.text}`).join(" ")})`;
    }
    case "parameter":
      return expr.value === undefined ? nameOf(expr.tileDef) : `${nameOf(expr.tileDef)}=${render(expr.value)}`;
    case "modifier":
    case "literal":
    case "variable":
      return nameOf(expr.tileDef);
    case "binaryOp":
      return `(${render(expr.left)} ${nameOf(expr.operator)} ${render(expr.right)})`;
    case "unaryOp":
      return `(${nameOf(expr.operator)} ${render(expr.operand)})`;
    case "fieldAccess":
      return `${render(expr.object)}.${nameOf(expr.accessor)}`;
    case "assignment":
      return `(${render(expr.target)} = ${render(expr.value)})`;
    case "errorExpr":
      return expr.expr === undefined ? "!" : `!(${render(expr.expr)})`;
    default:
      return `<${expr.kind}>`;
  }
}

/** The rendering of every top-level expression of `result`, joined by ` ; `. */
function tree(result: ParseResult): string {
  return result.exprs
    .toArray()
    .map((expr) => render(expr))
    .join(" ; ");
}

/** Every diagnostic of `result` as `[code, from, to]`. */
function diags(result: ParseResult): [number, number, number][] {
  return result.diags.toArray().map((diag) => [diag.code, diag.span.from, diag.span.to]);
}

/**
 * The position diagnostics of `tiles` standing as a WHEN side: every
 * `HeadOnlySensorOutOfPosition` the rule's check reports, as `[code, from, to]`.
 */
function positionDiags(tiles: IBrainTileDef[]): [number, number, number][] {
  const result = parseRule(
    List.from(tiles),
    List.empty<IBrainTileDef>(),
    List.from([services.edit.tiles]),
    services.shared.conversions,
    services.runtime.types,
    services.app.localizer
  );
  return result.whenParseResult.diags
    .toArray()
    .filter((diag) => diag.code === ParseDiagCode.HeadOnlySensorOutOfPosition)
    .map((diag) => [diag.code, diag.span.from, diag.span.to]);
}

/** Assert that `tiles` parse to `expected` (see `tree`) with exactly `expectedDiags`. */
function expectParse(tiles: IBrainTileDef[], expected: string, expectedDiags: [number, number, number][] = []): void {
  const result = parse(tiles);
  assert.equal(tree(result), expected);
  assert.deepEqual(diags(result), expectedDiags);
}

// ---- Tests ----

describe("an inline call", () => {
  test("WHEN wave period 2 > 0.5: the call's result is a comparison operand", () => {
    expectParse([wave, paramPeriod, lit2, opGreater, litHalf], "(wave[0-3](1:period=2) > 0.5)");
  });

  test("DO move speed wave period 2: the call is a parameter's value", () => {
    expectParse([move, paramSpeed, wave, paramPeriod, lit2], "move[0-5](1:speed=wave[2-5](3:period=2))");
  });

  test("WHEN (wave period 2) > 0.5: parentheses close the call", () => {
    expectParse([openParen, wave, paramPeriod, lit2, closeParen, opGreater, litHalf], "(wave[1-4](2:period=2) > 0.5)");
  });
});

describe("argument words bind to the innermost call", () => {
  test("DO move speed wave period 2 forward: forward binds to move and closes wave", () => {
    expectParse(
      [move, paramSpeed, wave, paramPeriod, lit2, modForward],
      "move[0-6](1:speed=wave[2-5](3:period=2) 5:forward)"
    );
  });

  test("DO move speed wave forward period 2: forward closes wave and period goes to move", () => {
    expectParse(
      [move, paramSpeed, wave, modForward, paramPeriod, lit2],
      "move[0-6](1:speed=wave[2-3] 3:forward 4:period=2)"
    );
  });
});

describe("bare values bind to the innermost call", () => {
  test("WHEN jitter + 1 > 2: no value is open after jitter, so + takes its result", () => {
    expectParse([jitter, opAdd, lit1, opGreater, lit2], "((jitter[0-1] + 1) > 2)");
  });

  test("WHEN jitter 3 > 0.5: 3 is jitter's bare value", () => {
    expectParse([jitter, lit3, opGreater, litHalf], "(jitter[0-2](1:#=3) > 0.5)");
  });

  test("DO move speed jitter 3: jitter 3 is the value of speed", () => {
    expectParse([move, paramSpeed, jitter, lit3], "move[0-4](1:speed=jitter[2-4](3:#=3))");
  });

  test("DO spin jitter 2: 2 is jitter's, so spin has no seconds", () => {
    expectParse([spin, jitter, lit2], "spin[0-3](1:#speed=jitter[1-3](2:#=2))");
  });

  test("DO spin jitter 1 2: jitter is filled, so 2 is spin's seconds", () => {
    expectParse([spin, jitter, lit1, lit2], "spin[0-4](1:#speed=jitter[1-3](2:#=1) 3:#seconds=2)");
  });

  test("DO spin jitter left 2: left closes jitter, so 2 is spin's seconds", () => {
    expectParse([spin, jitter, modLeft, lit2], "spin[0-4](1:#speed=jitter[1-2] 2:left 3:#seconds=2)");
  });

  test("DO spin (jitter) 2: parentheses close jitter, so 2 is spin's seconds", () => {
    expectParse([spin, openParen, jitter, closeParen, lit2], "spin[0-5](1:#speed=jitter[2-3] 4:#seconds=2)");
  });

  test("1 * jitter 3 + 2: an inline call as the right operand of a tighter operator takes the arithmetic after it", () => {
    expectParse([lit1, opMultiply, jitter, lit3, opAdd, lit2], "(1 * jitter[2-6](3:#=(3 + 2)))");
  });
});

describe("parameters whose value is optional", () => {
  test("DO move speed: speed is lone at the end of the side", () => {
    const result = parse([moveOV, paramSpeed]);
    assert.equal(tree(result), "move[0-2](1:speed)");
    assert.deepEqual(diags(result), []);
    const call = result.exprs.get(0);
    if (call.kind !== "actuator") assert.fail(`expected an actuator, got ${call.kind}`);
    const word = call.parameters.get(0).expr;
    if (word.kind !== "parameter") assert.fail(`expected a parameter, got ${word.kind}`);
    assert.deepEqual(word.span, { from: 1, to: 2 }, "the lone word spans its own tile");
  });

  test("DO move speed spin 1: spin is the next action, so speed is lone", () => {
    // spin starts the side's surplus, one problem over it, not parsed.
    expectParse([moveOV, paramSpeed, spin, lit1], "move[0-2](1:speed) ; !", [
      [ParseDiagCode.UnexpectedActionCallAfterExpression, 2, 4],
    ]);
  });

  test("DO move speed + 1: speed is lone, and an operator after an actuator's lone word does not parse", () => {
    // `+` does not begin an operand, so speed is lone; the actuator has no
    // result for `+` to take, so `+` starts the side's surplus, reported once
    // with the code of a stray operator.
    expectParse([moveOV, paramSpeed, opAdd, lit1], "move[0-2](1:speed) ; !", [
      [ParseDiagCode.UnexpectedOperatorInExpression, 2, 4],
    ]);
  });

  test("DO move speed jitter: jitter begins an operand, so it is speed's value", () => {
    expectParse([moveOV, paramSpeed, jitter], "move[0-3](1:speed=jitter[2-3])");
  });

  test("WHEN wave period > 0.5: period is lone, so > takes wave's result", () => {
    expectParse([waveOV, paramPeriod, opGreater, litHalf], "(wave[0-2](1:period) > 0.5)");
  });

  test("DO move speed wave period forward: period is lone and forward closes wave", () => {
    expectParse(
      [moveOV, paramSpeed, waveOV, paramPeriod, modForward],
      "move[0-5](1:speed=wave[2-4](3:period) 4:forward)"
    );
  });

  test("DO spin wave period 2: 2 is period's value, not spin's seconds", () => {
    expectParse([spin, waveOV, paramPeriod, lit2], "spin[0-4](1:#speed=wave[1-4](2:period=2))");
  });

  test("DO move speed wave period period 2: wave's period is lone and the second period binds to move", () => {
    expectParse(
      [moveOV, paramSpeed, waveOV, paramPeriod, paramPeriod, lit2],
      "move[0-6](1:speed=wave[2-4](3:period) 4:period=2)"
    );
  });

  test("( wave period ) + 1: period is lone before the closing parenthesis, and + takes the group's result", () => {
    expectParse([openParen, waveOV, paramPeriod, closeParen, opAdd, lit1], "(wave[1-3](2:period) + 1)");
  });
});

describe("argument values are arithmetic", () => {
  test("wave period 1 + 1: the sum is the period", () => {
    expectParse([wave, paramPeriod, lit1, opAdd, lit1], "wave[0-5](1:period=(1 + 1))");
  });

  test("1 + wave period 2: an operand before the call adds to the call's result", () => {
    expectParse([lit1, opAdd, wave, paramPeriod, lit2], "(1 + wave[2-5](3:period=2))");
  });

  test("(wave period 2) + 1: arithmetic on the result after parentheses close the call", () => {
    expectParse([openParen, wave, paramPeriod, lit2, closeParen, opAdd, lit1], "(wave[1-4](2:period=2) + 1)");
  });

  test("timer $delay * 2: a head-only sensor's bare value is the product", () => {
    expectParse([timer, varDelay, opMultiply, lit2], "timer[0-4](1:#=($delay * 2))");
  });
});

describe("an argument tile declared by an inner and an enclosing call", () => {
  test("move speed wave period 2: the innermost open call claims period", () => {
    expectParse([move, paramSpeed, wave, paramPeriod, lit2], "move[0-5](1:speed=wave[2-5](3:period=2))");
  });

  test("move speed (wave) period 2: parentheses close wave, so period binds to move", () => {
    expectParse(
      [move, paramSpeed, openParen, wave, closeParen, paramPeriod, lit2],
      "move[0-7](1:speed=wave[3-4] 5:period=2)"
    );
  });

  test("move speed wave forward period 2: forward closes wave, so period binds to move", () => {
    expectParse(
      [move, paramSpeed, wave, modForward, paramPeriod, lit2],
      "move[0-6](1:speed=wave[2-3] 3:forward 4:period=2)"
    );
  });

  test("move speed wave period 2 period 3: a second period the inner spec does not accept binds to move", () => {
    expectParse(
      [move, paramSpeed, wave, paramPeriod, lit2, paramPeriod, lit3],
      "move[0-7](1:speed=wave[2-5](3:period=2) 5:period=3)"
    );
  });

  test("tow ping soft soft: the nested sensor claims the first soft and the enclosing call the second", () => {
    expectParse([tow, ping, modSoft, modSoft], "tow[0-4](1:#=ping[1-3](2:soft) 3:soft)");
  });

  test("move speed sway speed wave period 1 period 2 period 3: each period goes to the innermost open call", () => {
    expectParse(
      [move, paramSpeed, sway, paramSpeed, wave, paramPeriod, lit1, paramPeriod, lit2, paramPeriod, lit3],
      "move[0-11](1:speed=sway[2-9](3:speed=wave[4-7](5:period=1) 7:period=2) 9:period=3)"
    );
  });

  test("a fourth period after all three calls placed theirs is an error", () => {
    expectParse(
      [
        move,
        paramSpeed,
        sway,
        paramSpeed,
        wave,
        paramPeriod,
        lit1,
        paramPeriod,
        lit2,
        paramPeriod,
        lit3,
        paramPeriod,
        lit5,
      ],
      "move[0-11](1:speed=sway[2-9](3:speed=wave[4-7](5:period=1) 7:period=2) 9:period=3) ; !",
      [[ParseDiagCode.UnexpectedTokenKindInExpression, 11, 13]]
    );
  });
});

describe("closing a call is final", () => {
  test("spin wave left period 2: after left closes wave, period does not go back to wave", () => {
    expectParse([spin, wave, modLeft, paramPeriod, lit2], "spin[0-3](1:#speed=wave[1-2] 2:left) ; !", [
      [ParseDiagCode.UnexpectedTokenKindInExpression, 3, 5],
    ]);
  });

  test("spin jitter 1 2: after jitter's bare value is filled, the next bare value goes to spin", () => {
    expectParse([spin, jitter, lit1, lit2], "spin[0-4](1:#speed=jitter[1-3](2:#=1) 3:#seconds=2)");
  });

  test("move speed sway speed wave forward period 2: forward closes wave and sway, so period binds to move", () => {
    expectParse(
      [move, paramSpeed, sway, paramSpeed, wave, modForward, paramPeriod, lit2],
      "move[0-8](1:speed=sway[2-5](3:speed=wave[4-5]) 5:forward 6:period=2)"
    );
  });
});

describe("an incomplete inline call", () => {
  test("an unplaced required argument reports ActionCallParseFailure and the call keeps its result", () => {
    const result = parse([crest, opGreater, litHalf]);
    assert.equal(tree(result), "(crest[0-1] > 0.5)");
    assert.deepEqual(diags(result), [[ParseDiagCode.ActionCallParseFailure, 0, 1]]);
    assert.equal(diagnosticSeverity(ParseDiagCode.ActionCallParseFailure), "warning");
  });

  test("an unplaced required argument of a nested inline call leaves the enclosing call's words to it", () => {
    expectParse([move, paramSpeed, crest, modForward], "move[0-4](1:speed=crest[2-3] 3:forward)", [
      [ParseDiagCode.ActionCallParseFailure, 2, 3],
    ]);
  });

  test("a lone word without optionalValue reports ExpectedExpressionInSubExpr at the word and keeps the word", () => {
    const result = parse([wave, paramPeriod, opGreater, litHalf]);
    assert.equal(tree(result), "(wave[0-2](1:period) > 0.5)");
    assert.deepEqual(diags(result), [[ParseDiagCode.ExpectedExpressionInSubExpr, 1, 2]]);
    assert.equal(diagnosticSeverity(ParseDiagCode.ExpectedExpressionInSubExpr), "warning");
    const comparison = result.exprs.get(0);
    if (comparison.kind !== "binaryOp" || comparison.left.kind !== "sensor") assert.fail("expected sensor > value");
    const word = comparison.left.parameters.get(0).expr;
    assert.equal(word.kind, "parameter");
    assert.deepEqual(word.span, { from: 1, to: 2 });
  });

  test("a lone word without optionalValue in a nested inline call leaves the enclosing call's modifier to it", () => {
    expectParse([move, paramSpeed, wave, paramPeriod, modForward], "move[0-5](1:speed=wave[2-4](3:period) 4:forward)", [
      [ParseDiagCode.ExpectedExpressionInSubExpr, 3, 4],
    ]);
  });

  test("a lone word with optionalValue is a complete argument and reports nothing", () => {
    expectParse([waveOV, paramPeriod, opGreater, litHalf], "(wave[0-2](1:period) > 0.5)");
    expectParse(
      [moveOV, paramSpeed, waveOV, paramPeriod, modForward],
      "move[0-5](1:speed=wave[2-4](3:period) 4:forward)"
    );
  });
});

describe("a nested head-only sensor takes its own arguments", () => {
  test("timer sees near: near goes to the nested sensor", () => {
    expectParse([timer, sees, modNear], "timer[0-3](1:#=sees[1-3](2:near))");
  });

  test("tow ping soft: when both calls declare soft, the nested sensor claims it", () => {
    expectParse([tow, ping, modSoft], "tow[0-3](1:#=ping[1-3](2:soft))");
  });

  test("timer gauge speed 7: the nested sensor takes its parameter and the parameter's value", () => {
    expectParse([timer, gauge, paramSpeed, lit7], "timer[0-4](1:#=gauge[1-4](2:speed=7))");
  });

  test("timer timer ( 7 ): the nested sensor takes the parenthesized group as its bare value", () => {
    expectParse([timer, timer, openParen, lit7, closeParen], "timer[0-5](1:#=timer[1-5](2:#=7))");
  });

  test("tow timer gauge speed 7 soft: three calls deep, a word no inner call accepts reaches the outermost", () => {
    expectParse(
      [tow, timer, gauge, paramSpeed, lit7, modSoft],
      "tow[0-6](1:#=timer[1-5](2:#=gauge[2-5](3:speed=7)) 5:soft)"
    );
  });

  test("inside a parenthesis group a nested sensor takes its full grammar", () => {
    expectParse([timer, openParen, sees, modNear, closeParen], "timer[0-5](1:#=sees[2-4](3:near))");
    expectParse([timer, openParen, gauge, paramSpeed, lit7, closeParen], "timer[0-6](1:#=gauge[2-5](3:speed=7))");
  });

  test("timer NOT sees near: under a prefix operator in a value the nested sensor takes its modifier", () => {
    expectParse([timer, opNot, sees, modNear], "timer[0-4](1:#=(NOT sees[2-4](3:near)))");
  });

  test("timer 1 + gauge speed 7: as a right operand of an arithmetic operator in a value the nested sensor takes its parameter", () => {
    expectParse([timer, lit1, opAdd, gauge, paramSpeed, lit7], "timer[0-6](1:#=(1 + gauge[3-6](4:speed=7)))");
  });
});

describe("a head-only sensor directly after a parameter word", () => {
  // The parser reads every sensor call as a value wherever it stands; where a
  // head-only sensor may stand is the rule's position check, at its own tile.
  test("is the word's value, and the position check reports it at its tile", () => {
    expectParse([gauge, paramSpeed, gauge], "gauge[0-3](1:speed=gauge[2-3])");
    assert.deepEqual(positionDiags([gauge, paramSpeed, gauge]), [[ParseDiagCode.HeadOnlySensorOutOfPosition, 2, 3]]);
  });

  test("after a nested call's parameter word, is the word's value, and each nested head-only call is reported", () => {
    expectParse([timer, gauge, paramSpeed, gauge], "timer[0-4](1:#=gauge[1-4](2:speed=gauge[3-4]))");
    assert.deepEqual(positionDiags([timer, gauge, paramSpeed, gauge]), [
      [ParseDiagCode.HeadOnlySensorOutOfPosition, 1, 2],
      [ParseDiagCode.HeadOnlySensorOutOfPosition, 3, 4],
    ]);
  });
});

describe("inline calls with structured specs nested in an enclosing call", () => {
  test("a seq spec takes its parameter and then its bare value", () => {
    expectParse(
      [move, paramSpeed, track, paramPeriod, lit2, lit5, modForward],
      "move[0-7](1:speed=track[2-6](3:period=2 5:#=5) 6:forward)"
    );
  });

  test("a choice spec takes one alternative and then closes", () => {
    expectParse([move, paramSpeed, pick, lit3, modForward], "move[0-5](1:speed=pick[2-4](3:#=3) 4:forward)");
    expectParse([move, paramSpeed, pick, modNear, modForward], "move[0-5](1:speed=pick[2-4](3:near) 4:forward)");
  });

  test("a repeat spec takes every repetition before the enclosing call's word", () => {
    expectParse(
      [move, paramSpeed, pulse, modNear, modNear, modForward],
      "move[0-6](1:speed=pulse[2-5](3:near 4:near) 5:forward)"
    );
  });

  test("a bag spec takes its items in any order before the enclosing call's word", () => {
    expectParse(
      [move, paramSpeed, blink, modNear, paramPeriod, lit2, modForward],
      "move[0-7](1:speed=blink[2-6](3:near 4:period=2) 6:forward)"
    );
  });
});

describe("a prefix operator after a complete value begins a further operand", () => {
  test("DO spin jitter 1 NEG 2: NEG ends jitter's value, so NEG 2 is spin's seconds", () => {
    expectParse([spin, jitter, lit1, opNegate, lit2], "spin[0-5](1:#speed=jitter[1-3](2:#=1) 3:#seconds=(NEG 2))");
  });

  test("DO spin 1 NEG 2: NEG 2 is spin's second bare value", () => {
    expectParse([spin, lit1, opNegate, lit2], "spin[0-4](1:#speed=1 2:#seconds=(NEG 2))");
  });

  test("jitter 1 NEG 2: at the head of a side, NEG 2 is the side's surplus", () => {
    expectParse([jitter, lit1, opNegate, lit2], "jitter[0-2](1:#=1) ; !", [
      [ParseDiagCode.UnexpectedExpressionAfterExpression, 2, 4],
    ]);
  });

  test("DO move speed wave period 1 NEG 2: NEG 2 is not period's value, and with no bare slot in move it is the side's surplus", () => {
    expectParse(
      [move, paramSpeed, wave, paramPeriod, lit1, opNegate, lit2],
      "move[0-5](1:speed=wave[2-5](3:period=1)) ; !",
      [[ParseDiagCode.UnexpectedExpressionAfterExpression, 5, 7]]
    );
  });

  test("DO haul speed 1 NEG 2: NEG ends speed's value and begins haul's bare value", () => {
    expectParse([haul, paramSpeed, lit1, opNegate, lit2], "haul[0-5](1:speed=1 3:#=(NEG 2))");
  });

  test("DO spin timer 1 NEG 2: NEG ends the head-only sensor's value, so NEG 2 is spin's seconds", () => {
    expectParse([spin, timer, lit1, opNegate, lit2], "spin[0-5](1:#speed=timer[1-3](2:#=1) 3:#seconds=(NEG 2))");
  });

  test("DO spin timer 1 NOT sees near: NOT ends the head-only sensor's value and begins spin's seconds", () => {
    expectParse(
      [spin, timer, lit1, opNot, sees, modNear],
      "spin[0-6](1:#speed=timer[1-3](2:#=1) 3:#seconds=(NOT sees[4-6](5:near)))"
    );
  });
});

describe("a prefix operator where an operand starts", () => {
  test("1 + NEG 2: a prefix operator is an infix operator's right operand", () => {
    expectParse([lit1, opAdd, opNegate, lit2], "(1 + (NEG 2))");
  });

  test("DO spin NEG NEG 2: two prefix operators in a row begin one operand", () => {
    expectParse([spin, opNegate, opNegate, lit2], "spin[0-4](1:#speed=(NEG (NEG 2)))");
  });

  test("jitter NEG 1: after the sensor tile, NEG begins jitter's bare value", () => {
    expectParse([jitter, opNegate, lit1], "jitter[0-3](1:#=(NEG 1))");
  });

  test("drift near NEG 1: after a modifier, NEG begins the bare value", () => {
    expectParse([drift, modNear, opNegate, lit1], "drift[0-4](1:near 2:#=(NEG 1))");
  });

  test("drift near - 1: after a modifier, subtract takes the call's result", () => {
    expectParse([drift, modNear, opSubtract, lit1], "(drift[0-2](1:near) - 1)");
  });

  test("wave period NEG 2: after a parameter word, NEG begins the word's value", () => {
    expectParse([wave, paramPeriod, opNegate, lit2], "wave[0-4](1:period=(NEG 2))");
  });
});

describe("accessors around an inline call", () => {
  test("locate .x > 0.5: after a call with no arguments, the accessor takes the call's result", () => {
    expectParse([locate, accX, opGreater, litHalf], "(locate[0-1].x > 0.5)");
  });

  test("jitter $pos .x: after an argument value, the accessor belongs to the value", () => {
    expectParse([jitter, varPos, accX], "jitter[0-3](1:#=$pos.x)");
  });

  test("( locate 1 ) .x: after a parenthesized call, the accessor takes the call's result", () => {
    expectParse([openParen, locate, lit1, closeParen, accX], "locate[1-3](2:#=1).x");
  });

  test("DO spin locate .x 2: the accessor takes locate's result, and 2 is spin's next bare value", () => {
    expectParse([spin, locate, accX, lit2], "spin[0-4](1:#speed=locate[1-2].x 3:#seconds=2)");
  });
});

describe("an inline call in an assignment", () => {
  test("$delay = jitter 3 + 1: the assigned value is the call with the sum as its bare value", () => {
    expectParse([varDelay, opAssign, jitter, lit3, opAdd, lit1], "($delay = jitter[2-6](3:#=(3 + 1)))");
  });

  test("jitter 3 = 1: an inline call as the target reports InvalidAssignmentTarget", () => {
    expectParse([jitter, lit3, opAssign, lit1], "!(jitter[0-2](1:#=3))", [
      [ParseDiagCode.InvalidAssignmentTarget, 0, 4],
    ]);
  });
});

describe("an unclosed group holding an inline call", () => {
  test("DO spin ( jitter 1 2: the second literal does not join the group's expression and is spin's seconds", () => {
    expectParse([spin, openParen, jitter, lit1, lit2], "spin[0-5](1:#speed=jitter[2-4](3:#=1) 4:#seconds=2)", [
      [ParseDiagCode.ExpectedClosingParen, 1, 4],
    ]);
  });
});

describe("a choice of typed alternatives over a nested call", () => {
  test("sort crest: the String alternative rejects the Number call, which the Number alternative takes once", () => {
    expectParse([sort, crest], "sort[0-2](1:#=crest[1-2])", [[ParseDiagCode.ActionCallParseFailure, 1, 2]]);
  });

  test("flip crest: no alternative takes a number and a conversion reaches both, so the first, the String alternative, takes the Number call once", () => {
    expectParse([flip, crest], "flip[0-2](1:#str=crest[1-2])", [[ParseDiagCode.ActionCallParseFailure, 1, 2]]);
  });
});

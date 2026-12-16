/**
 * Tests for `buildAppendSpine`: the right spine of a parsed side down to the
 * append position. Each spine is asserted whole through `renderSpine`, at the
 * prefixes of a side that matter; property tests then tie the walk, and
 * `infixBinding` over its levels, to the parser at every prefix of every side.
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
import {
  __test__buildAppendSpine,
  __test__createBrainServices,
  __test__enclosingLevel,
  __test__infixBinding,
  __test__segmentCalls,
} from "@wendoo/core/brain/__test__";
import type { ActuatorExpr, BinaryOpExpr, Expr, ParseResult, SensorExpr, Span } from "@wendoo/core/brain/compiler";
import { parseBrainTiles } from "@wendoo/core/brain/compiler";
import { countUnclosedParens } from "@wendoo/core/brain/language-service";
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
  isDeclaredArgSlot,
  mkActionDescriptor,
  mkCallDef,
  mkTypeId,
  mod,
  NativeType,
  optional,
  param,
  VOID_VALUE,
} from "@wendoo/core/runtime";

type AppendSpine = ReturnType<typeof __test__buildAppendSpine>;
type SpineLevel = ReturnType<AppendSpine["levels"]["get"]>;

let services: BrainServices;

/** The name each tile renders as; built in `before`. */
const names = new Map<IBrainTileDef, string>();

let paramSpeed: BrainTileParameterDef;
let paramPeriod: BrainTileParameterDef;
let modForward: BrainTileModifierDef;
let modLeft: BrainTileModifierDef;
let modNear: BrainTileModifierDef;

/** Inline Number sensor taking an optional `period`. */
let wave: BrainTileSensorDef;
/** `wave` whose `period` declares `optionalValue`. */
let waveOV: BrainTileSensorDef;
/** Inline Number sensor taking an optional bare Number. */
let jitter: BrainTileSensorDef;
/** Inline Number sensor taking the modifier `near`, an optional `period` and an optional bare Number. */
let probe: BrainTileSensorDef;
/** Inline sensor reading a struct with the field `x`. */
let locate: BrainTileSensorDef;

/** Actuator taking a bare speed, an optional bare number of seconds, and the modifier `left`. */
let spin: BrainTileActuatorDef;
/** Actuator taking an optional `speed`, the modifier `forward`, and an optional `period`. */
let move: BrainTileActuatorDef;
/** `move` whose `speed` and `period` declare `optionalValue`. */
let moveOV: BrainTileActuatorDef;

/** Head-only sensor taking an optional bare value. */
let timer: BrainTileSensorDef;
/** Head-only sensor taking an optional bare value and an optional `speed`. */
let gauge: BrainTileSensorDef;

let lit1: BrainTileLiteralDef;
let lit2: BrainTileLiteralDef;
let lit3: BrainTileLiteralDef;
let litHalf: BrainTileLiteralDef;
let varDelay: BrainTileVariableDef;
/** Variable holding `locate`'s struct type. */
let varPos: BrainTileVariableDef;
/** Accessor of the field `x` of `locate`'s struct type. */
let accX: BrainTileAccessorDef;
let opAdd: BrainTileOperatorDef;
let opMultiply: BrainTileOperatorDef;
let opGreater: BrainTileOperatorDef;
let opAssign: BrainTileOperatorDef;
let opPower: BrainTileOperatorDef;
let opEqual: BrainTileOperatorDef;
let opAnd: BrainTileOperatorDef;
let opOr: BrainTileOperatorDef;
let opNot: BrainTileOperatorDef;
let opNegate: BrainTileOperatorDef;
let openParen: BrainTileControlFlowDef;
let closeParen: BrainTileControlFlowDef;

/** The argument words the property test appends. */
let words: IBrainTileDef[];

before(() => {
  services = __test__createBrainServices();
  let nextFnId = 4500;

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
    const id = `spine.${name}`;
    const tile = new BrainTileSensorDef(id, mkActionDescriptor("sensor", entry(id, callSpec), outputType), {
      placement: TilePlacement.EitherSide | TilePlacement.Inline,
    });
    names.set(tile, display);
    return tile;
  }

  function headOnlySensor(name: string, callSpec: BrainActionCallSpec): BrainTileSensorDef {
    const id = `spine.${name}`;
    const tile = new BrainTileSensorDef(id, mkActionDescriptor("sensor", entry(id, callSpec), CoreTypeIds.Number));
    names.set(tile, name);
    return tile;
  }

  function actuator(name: string, callSpec: BrainActionCallSpec, display = name): BrainTileActuatorDef {
    const id = `spine.${name}`;
    const tile = new BrainTileActuatorDef(id, mkActionDescriptor("actuator", entry(id, callSpec)));
    names.set(tile, display);
    return tile;
  }

  function named<T extends IBrainTileDef>(tile: T, name: string): T {
    names.set(tile, name);
    return tile;
  }

  const anonNumber = () => param(CoreParameterId.AnonymousNumber, { anonymous: true });
  const kSpeedId = "spine.speed";
  const kPeriodId = "spine.period";
  const kForwardId = "spine.forward";
  const kLeftId = "spine.left";
  const kNearId = "spine.near";

  paramSpeed = named(new BrainTileParameterDef(kSpeedId, CoreTypeIds.Number), "speed");
  paramPeriod = named(new BrainTileParameterDef(kPeriodId, CoreTypeIds.Number), "period");
  modForward = named(new BrainTileModifierDef(kForwardId), "forward");
  modLeft = named(new BrainTileModifierDef(kLeftId), "left");
  modNear = named(new BrainTileModifierDef(kNearId), "near");
  words = [paramSpeed, paramPeriod, modForward, modLeft, modNear];

  wave = inlineSensor("wave", bag(optional(param(kPeriodId))));
  waveOV = inlineSensor("wave-ov", bag(optional(param(kPeriodId, { optionalValue: true }))), "wave");
  jitter = inlineSensor("jitter", bag(optional(anonNumber())));
  probe = inlineSensor("probe", bag(optional(mod(kNearId)), optional(param(kPeriodId)), optional(anonNumber())));
  const spotTypeId = mkTypeId(NativeType.Struct, "spine-spot");
  locate = inlineSensor("locate", bag(optional(anonNumber())), "locate", spotTypeId);

  spin = actuator(
    "spin",
    bag(
      param("spine.spin-speed", { anonymous: true }),
      optional(param("spine.spin-seconds", { anonymous: true })),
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

  timer = headOnlySensor("timer", bag(optional(anonNumber())));
  gauge = headOnlySensor("gauge", bag(optional(anonNumber()), optional(param(kSpeedId))));

  lit1 = named(new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services), "1");
  lit2 = named(new BrainTileLiteralDef(CoreTypeIds.Number, 2, {}, services), "2");
  lit3 = named(new BrainTileLiteralDef(CoreTypeIds.Number, 3, {}, services), "3");
  litHalf = named(new BrainTileLiteralDef(CoreTypeIds.Number, 0.5, {}, services), "0.5");
  varDelay = named(
    new BrainTileVariableDef(mkVariableTileId("spine-delay"), "delay", CoreTypeIds.Number, "spine-delay"),
    "$delay"
  );
  varPos = named(new BrainTileVariableDef(mkVariableTileId("spine-pos"), "pos", spotTypeId, "spine-pos"), "$pos");
  accX = named(new BrainTileAccessorDef(spotTypeId, "x", CoreTypeIds.Number), "x");
  opAdd = named(new BrainTileOperatorDef("add", {}, services), "+");
  opMultiply = named(new BrainTileOperatorDef("mul", {}, services), "*");
  opGreater = named(new BrainTileOperatorDef("gt", {}, services), ">");
  opAssign = named(new BrainTileOperatorDef("assign", {}, services), "=");
  opPower = named(new BrainTileOperatorDef("pow", {}, services), "^");
  opEqual = named(new BrainTileOperatorDef("eq", {}, services), "==");
  opAnd = named(new BrainTileOperatorDef("and", {}, services), "AND");
  opOr = named(new BrainTileOperatorDef("or", {}, services), "OR");
  opNot = named(new BrainTileOperatorDef("not", {}, services), "NOT");
  opNegate = named(new BrainTileOperatorDef("neg", {}, services), "NEG");
  openParen = named(new BrainTileControlFlowDef(CoreControlFlowId.OpenParen), "(");
  closeParen = named(new BrainTileControlFlowDef(CoreControlFlowId.CloseParen), ")");
});

// ---- Helpers ----

function nameOf(tile: IBrainTileDef): string {
  const name = names.get(tile);
  if (name === undefined) assert.fail(`no test name for tile ${tile.tileId}`);
  return name;
}

/** The first expression of the parse of `tiles`. */
function rootOf(tiles: IBrainTileDef[]): Expr {
  return parseBrainTiles(
    List.from(tiles),
    services.shared.conversions,
    services.runtime.types,
    services.app.localizer
  ).exprs.get(0);
}

/** A short rendering of `expr`: a call by its name, operations parenthesized, an error node as `!`. */
function brief(expr: Expr): string {
  switch (expr.kind) {
    case "sensor":
    case "actuator":
    case "literal":
    case "variable":
      return nameOf(expr.tileDef);
    case "binaryOp":
      return `(${brief(expr.left)} ${nameOf(expr.operator)} ${brief(expr.right)})`;
    case "unaryOp":
      return `(${nameOf(expr.operator)} ${brief(expr.operand)})`;
    case "assignment":
      return `(${brief(expr.target)} = ${brief(expr.value)})`;
    case "fieldAccess":
      return `${brief(expr.object)}.${nameOf(expr.accessor)}`;
    case "errorExpr":
      return "!";
    default:
      return `<${expr.kind}>`;
  }
}

/**
 * A one-line rendering of `spine`, four fields joined by ` | `:
 * - the levels, outermost first, joined by ` > `, each as `kind:` then `e`
 *   (expression) or `a` (arithmetic) and its floor; an argument value level
 *   names its owner call in parentheses;
 * - the open calls, innermost last, each as `name@i` with `i` the index of its
 *   enclosing level, or `-` when no call is open;
 * - the leaf: `hole(op)@i`, `emptyGroup@i`, `callEnd(name word)` or
 *   `value(expr)@i`, with `i` the index of its level;
 * - the group barrier.
 */
function renderSpine(spine: AppendSpine): string {
  const levels = spine.levels.toArray();
  const at = (level: SpineLevel) => levels.indexOf(level);
  const levelText = levels
    .map((level) => {
      const owner = level.owner === undefined ? "" : `(${nameOf(level.owner.call.tileDef)})`;
      return `${level.kind}${owner}:${level.mode === "arithmetic" ? "a" : "e"}${level.minPrecedence}`;
    })
    .join(" > ");
  const calls = spine.calls.toArray();
  const callText =
    calls.length === 0 ? "-" : calls.map((call) => `${nameOf(call.call.tileDef)}@${at(call.enclosing)}`).join(" ");
  const leaf = spine.leaf;
  let leafText: string;
  switch (leaf.kind) {
    case "hole":
      leafText = `hole(${leaf.parent === undefined ? "" : nameOf(leaf.parent.operator)})@${at(leaf.level)}`;
      break;
    case "emptyGroup":
      leafText = `emptyGroup@${at(leaf.level)}`;
      break;
    case "callEnd":
      leafText = `callEnd(${nameOf(leaf.call.call.tileDef)}${leaf.word === undefined ? "" : ` ${nameOf(leaf.word.expr.tileDef)}`})`;
      break;
    case "value":
      leafText = `value(${brief(leaf.expr)})@${at(leaf.level)}`;
      break;
  }
  return `${levelText} | ${callText} | ${leafText} | ${spine.groupBarrier}`;
}

/** A side, and the spine expected at each listed prefix length of it. */
type SpineCase = {
  title: string;
  tiles: () => IBrainTileDef[];
  spines: Record<number, string>;
  /** Leaves the side out of the group-count property; the case's title states why. */
  rootGroupsUnknown?: true;
};

const cases: SpineCase[] = [];

/** Register `entries` as tests under `title` and keep them for the property test. */
function describeCases(title: string, entries: SpineCase[]): void {
  cases.push(...entries);
  describe(title, () => {
    for (const entry of entries) {
      test(entry.title, () => {
        const tiles = entry.tiles();
        for (const [length, expected] of Object.entries(entry.spines)) {
          const prefix = tiles.slice(0, Number(length));
          assert.equal(
            renderSpine(__test__buildAppendSpine(rootOf(prefix))),
            expected,
            `prefix of ${length}: ${prefix.map(nameOf).join(" ")}`
          );
        }
      });
    }
  });
}

// ---- Examples ----

describeCases("the samples of docs/specs/inline-action-arguments.md", [
  {
    title: "wave period 2 > 0.5: the comparison takes the closed call's result",
    tiles: () => [wave, paramPeriod, lit2, opGreater, litHalf],
    spines: {
      1: "expressionRoot:e0 | wave@0 | callEnd(wave) | -1",
      2: "expressionRoot:e0 | wave@0 | callEnd(wave period) | -1",
      3: "expressionRoot:e0 > argumentValue(wave):a0 | wave@0 | value(2)@1 | -1",
      4: "expressionRoot:e0 | - | hole(>)@0 | -1",
      5: "expressionRoot:e0 > rightOperand:e101 | - | value(0.5)@1 | -1",
    },
  },
  {
    title: "move speed wave period 2 forward: wave is open in move's value until forward closes it",
    tiles: () => [move, paramSpeed, wave, paramPeriod, lit2, modForward],
    spines: {
      1: "statementRoot:e0 | move@0 | callEnd(move) | -1",
      2: "statementRoot:e0 | move@0 | callEnd(move speed) | -1",
      3: "statementRoot:e0 > argumentValue(move):e0 | move@0 wave@1 | callEnd(wave) | -1",
      4: "statementRoot:e0 > argumentValue(move):e0 | move@0 wave@1 | callEnd(wave period) | -1",
      5: "statementRoot:e0 > argumentValue(move):e0 > argumentValue(wave):a0 | move@0 wave@1 | value(2)@2 | -1",
      6: "statementRoot:e0 | move@0 | callEnd(move) | -1",
    },
  },
  {
    title: "spin jitter 1 2: a filled jitter closes and 2 is spin's value",
    tiles: () => [spin, jitter, lit1, lit2],
    spines: {
      1: "statementRoot:e0 | spin@0 | callEnd(spin) | -1",
      2: "statementRoot:e0 > argumentValue(spin):e0 | spin@0 jitter@1 | callEnd(jitter) | -1",
      3: "statementRoot:e0 > argumentValue(spin):e0 > argumentValue(jitter):a0 | spin@0 jitter@1 | value(1)@2 | -1",
      4: "statementRoot:e0 > argumentValue(spin):e0 | spin@0 | value(2)@1 | -1",
    },
  },
  {
    title: "spin jitter left 2: left closes jitter and ends spin",
    tiles: () => [spin, jitter, modLeft, lit2],
    spines: {
      3: "statementRoot:e0 | spin@0 | callEnd(spin) | -1",
      4: "statementRoot:e0 > argumentValue(spin):e0 | spin@0 | value(2)@1 | -1",
    },
  },
  {
    title: "spin ( jitter ) 2: jitter is open inside the group and closed after it",
    tiles: () => [spin, openParen, jitter, closeParen, lit2],
    spines: {
      2: "statementRoot:e0 > argumentValue(spin):e0 > group:e0 | spin@0 | emptyGroup@2 | 2",
      3: "statementRoot:e0 > argumentValue(spin):e0 > group:e0 | spin@0 jitter@2 | callEnd(jitter) | 2",
      4: "statementRoot:e0 > argumentValue(spin):e0 | spin@0 | value(jitter)@1 | -1",
      5: "statementRoot:e0 > argumentValue(spin):e0 | spin@0 | value(2)@1 | -1",
    },
  },
  {
    title: "move speed and wave period: a lone word ends its call, with or without optionalValue",
    tiles: () => [move, paramSpeed, wave, paramPeriod],
    spines: {
      2: "statementRoot:e0 | move@0 | callEnd(move speed) | -1",
      4: "statementRoot:e0 > argumentValue(move):e0 | move@0 wave@1 | callEnd(wave period) | -1",
    },
  },
  {
    title: "move speed wave period with optionalValue: the lone words read the same",
    tiles: () => [moveOV, paramSpeed, waveOV, paramPeriod],
    spines: {
      2: "statementRoot:e0 | move@0 | callEnd(move speed) | -1",
      4: "statementRoot:e0 > argumentValue(move):e0 | move@0 wave@1 | callEnd(wave period) | -1",
    },
  },
  {
    title: "wave period: an inline call's lone word ends it at the expression root",
    tiles: () => [waveOV, paramPeriod],
    spines: {
      2: "expressionRoot:e0 | wave@0 | callEnd(wave period) | -1",
    },
  },
]);

describeCases("nested calls", [
  {
    title: "timer probe near period 2 3: a head-only sensor's bare value holds probe with all its arguments",
    tiles: () => [timer, probe, modNear, paramPeriod, lit2, lit3],
    spines: {
      1: "expressionRoot:e0 | timer@0 | callEnd(timer) | -1",
      2: "expressionRoot:e0 > argumentValue(timer):a0 | timer@0 probe@1 | callEnd(probe) | -1",
      3: "expressionRoot:e0 > argumentValue(timer):a0 | timer@0 probe@1 | callEnd(probe) | -1",
      4: "expressionRoot:e0 > argumentValue(timer):a0 | timer@0 probe@1 | callEnd(probe period) | -1",
      5: "expressionRoot:e0 > argumentValue(timer):a0 > argumentValue(probe):a0 | timer@0 probe@1 | value(2)@2 | -1",
      6: "expressionRoot:e0 > argumentValue(timer):a0 > argumentValue(probe):a0 | timer@0 probe@1 | value(3)@2 | -1",
    },
  },
  {
    title: "timer probe period jitter 1: three calls are open, innermost last",
    tiles: () => [timer, probe, paramPeriod, jitter, lit1],
    spines: {
      4: "expressionRoot:e0 > argumentValue(timer):a0 > argumentValue(probe):a0 | timer@0 probe@1 jitter@2 | callEnd(jitter) | -1",
      5: "expressionRoot:e0 > argumentValue(timer):a0 > argumentValue(probe):a0 > argumentValue(jitter):a0 | timer@0 probe@1 jitter@2 | value(1)@3 | -1",
    },
  },
  {
    title: "gauge probe near period jitter 1 speed 2: gauge's word closes the calls inside it",
    tiles: () => [gauge, probe, modNear, paramPeriod, jitter, lit1, paramSpeed, lit2],
    spines: {
      6: "expressionRoot:e0 > argumentValue(gauge):a0 > argumentValue(probe):a0 > argumentValue(jitter):a0 | gauge@0 probe@1 jitter@2 | value(1)@3 | -1",
      7: "expressionRoot:e0 | gauge@0 | callEnd(gauge speed) | -1",
      8: "expressionRoot:e0 > argumentValue(gauge):a0 | gauge@0 | value(2)@1 | -1",
    },
  },
]);

describeCases("operators", [
  {
    title: "NOT jitter 1: a call under a prefix operator is open",
    tiles: () => [opNot, jitter, lit1],
    spines: {
      1: "expressionRoot:e0 | - | hole(NOT)@0 | -1",
      2: "expressionRoot:e0 > prefixOperand:e150 | jitter@1 | callEnd(jitter) | -1",
      3: "expressionRoot:e0 > prefixOperand:e150 > argumentValue(jitter):a0 | jitter@1 | value(1)@2 | -1",
    },
  },
  {
    title: "NOT NEG jitter 1: prefix operators nest",
    tiles: () => [opNot, opNegate, jitter, lit1],
    spines: {
      2: "expressionRoot:e0 > prefixOperand:e150 | - | hole(NEG)@1 | -1",
      3: "expressionRoot:e0 > prefixOperand:e150 > prefixOperand:e150 | jitter@2 | callEnd(jitter) | -1",
      4: "expressionRoot:e0 > prefixOperand:e150 > prefixOperand:e150 > argumentValue(jitter):a0 | jitter@2 | value(1)@3 | -1",
    },
  },
  {
    title: "1 + 2 * jitter 3: each right operand's floor is its operator's precedence plus one",
    tiles: () => [lit1, opAdd, lit2, opMultiply, jitter, lit3],
    spines: {
      2: "expressionRoot:e0 | - | hole(+)@0 | -1",
      3: "expressionRoot:e0 > rightOperand:e121 | - | value(2)@1 | -1",
      4: "expressionRoot:e0 > rightOperand:e121 | - | hole(*)@1 | -1",
      5: "expressionRoot:e0 > rightOperand:e121 > rightOperand:e131 | jitter@2 | callEnd(jitter) | -1",
      6: "expressionRoot:e0 > rightOperand:e121 > rightOperand:e131 > argumentValue(jitter):a0 | jitter@2 | value(3)@3 | -1",
    },
  },
  {
    title: "1 * 2 + jitter: a call is the right operand of the lower-precedence operator",
    tiles: () => [lit1, opMultiply, lit2, opAdd, jitter],
    spines: {
      5: "expressionRoot:e0 > rightOperand:e121 | jitter@1 | callEnd(jitter) | -1",
    },
  },
  {
    title: "wave period 1 + jitter: a right operand inside a sensor's argument value stays arithmetic",
    tiles: () => [wave, paramPeriod, lit1, opAdd, jitter],
    spines: {
      4: "expressionRoot:e0 > argumentValue(wave):a0 | wave@0 | hole(+)@1 | -1",
      5: "expressionRoot:e0 > argumentValue(wave):a0 > rightOperand:a121 | wave@0 jitter@2 | callEnd(jitter) | -1",
    },
  },
  {
    title: "move speed 1 > jitter: an actuator's argument value takes a comparison",
    tiles: () => [move, paramSpeed, lit1, opGreater, jitter],
    spines: {
      4: "statementRoot:e0 > argumentValue(move):e0 | move@0 | hole(>)@1 | -1",
      5: "statementRoot:e0 > argumentValue(move):e0 > rightOperand:e101 | move@0 jitter@2 | callEnd(jitter) | -1",
    },
  },
  {
    title: "$delay = jitter 1: an assigned value's floor is the assignment operator's precedence",
    tiles: () => [varDelay, opAssign, jitter, lit1],
    spines: {
      2: "expressionRoot:e0 | - | hole(=)@0 | -1",
      3: "expressionRoot:e0 > assignedValue:e10 | jitter@1 | callEnd(jitter) | -1",
      4: "expressionRoot:e0 > assignedValue:e10 > argumentValue(jitter):a0 | jitter@1 | value(1)@2 | -1",
    },
  },
]);

describeCases("parenthesized groups", [
  {
    title: "1 + ( jitter 2 ): a call is open inside an unclosed group and closed by its parenthesis",
    tiles: () => [lit1, opAdd, openParen, jitter, lit2, closeParen],
    spines: {
      3: "expressionRoot:e0 > rightOperand:e121 > group:e0 | - | emptyGroup@2 | 2",
      4: "expressionRoot:e0 > rightOperand:e121 > group:e0 | jitter@2 | callEnd(jitter) | 2",
      5: "expressionRoot:e0 > rightOperand:e121 > group:e0 > argumentValue(jitter):a0 | jitter@2 | value(2)@3 | 2",
      6: "expressionRoot:e0 > rightOperand:e121 | - | value(jitter)@1 | -1",
    },
  },
  {
    title: "( jitter 2 ): a group at the root",
    tiles: () => [openParen, jitter, lit2, closeParen],
    spines: {
      1: "expressionRoot:e0 > group:e0 | - | emptyGroup@1 | 1",
      2: "expressionRoot:e0 > group:e0 | jitter@1 | callEnd(jitter) | 1",
      3: "expressionRoot:e0 > group:e0 > argumentValue(jitter):a0 | jitter@1 | value(2)@2 | 1",
      4: "expressionRoot:e0 | - | value(jitter)@0 | -1",
    },
  },
  {
    title: "wave period ( 1 > 2: a group inside a sensor's argument value is expression mode",
    tiles: () => [wave, paramPeriod, openParen, lit1, opGreater, lit2],
    spines: {
      3: "expressionRoot:e0 > argumentValue(wave):a0 > group:e0 | wave@0 | emptyGroup@2 | 2",
      4: "expressionRoot:e0 > argumentValue(wave):a0 > group:e0 | wave@0 | value(1)@2 | 2",
      5: "expressionRoot:e0 > argumentValue(wave):a0 > group:e0 | wave@0 | hole(>)@2 | 2",
      6: "expressionRoot:e0 > argumentValue(wave):a0 > group:e0 > rightOperand:e101 | wave@0 | value(2)@3 | 2",
    },
  },
  {
    title: "( 1 + ( jitter: the barrier is the innermost unclosed group",
    tiles: () => [openParen, lit1, opAdd, openParen, jitter],
    spines: {
      4: "expressionRoot:e0 > group:e0 > rightOperand:e121 > group:e0 | - | emptyGroup@3 | 3",
      5: "expressionRoot:e0 > group:e0 > rightOperand:e121 > group:e0 | jitter@3 | callEnd(jitter) | 3",
    },
  },
  {
    title: "( ( jitter: directly nested unclosed groups each add a level",
    tiles: () => [openParen, openParen, jitter],
    spines: {
      2: "expressionRoot:e0 > group:e0 > group:e0 | - | emptyGroup@2 | 2",
      3: "expressionRoot:e0 > group:e0 > group:e0 | jitter@2 | callEnd(jitter) | 2",
    },
  },
  {
    title: "move speed ( ( 2 ) forward: a closed group directly inside an unclosed one keeps the outer level",
    tiles: () => [move, paramSpeed, openParen, openParen, lit2, closeParen, modForward],
    spines: {
      5: "statementRoot:e0 > argumentValue(move):e0 > group:e0 > group:e0 | move@0 | value(2)@3 | 3",
      6: "statementRoot:e0 > argumentValue(move):e0 > group:e0 | move@0 | value(2)@2 | 2",
      7: "statementRoot:e0 | move@0 | callEnd(move) | -1",
    },
  },
  {
    title: "( ( 1 ): every group directly around a closed root counts as closed",
    tiles: () => [openParen, openParen, lit1, closeParen],
    spines: {
      4: "expressionRoot:e0 | - | value(1)@0 | -1",
    },
    rootGroupsUnknown: true,
  },
]);

describeCases("an empty side and an empty closed group", [
  {
    title:
      "( ): an empty group closes at its parenthesis and holds the error node of its missing expression, a closed group and a value",
    tiles: () => [openParen, closeParen],
    spines: {
      2: "expressionRoot:e0 | - | value(!)@0 | -1",
    },
  },
  {
    title: "an empty side is a hole with no parent",
    tiles: () => [],
    spines: {
      0: "expressionRoot:e0 | - | hole()@0 | -1",
    },
  },
]);

/**
 * A closed group ends the spine at a `value` leaf in every operand position,
 * whatever its expression holds: the walk does not enter a closed group, and an
 * error node inside one, the empty or unfinished expression of `( )` or
 * `( 1 + )`, is no hole at the append position. Whether the tiles before the
 * position hold a problem no appended tile mends is the picker's question
 * (invariant 7 of `.github/instructions/tile-suggestions.instructions.md`), not
 * the spine's.
 */
describeCases("a closed group holding an error node", [
  {
    title: "1 + ( ): as an infix operator's right operand",
    tiles: () => [lit1, opAdd, openParen, closeParen],
    spines: {
      4: "expressionRoot:e0 > rightOperand:e121 | - | value(!)@1 | -1",
    },
  },
  {
    title: "NOT ( ): as a prefix operator's operand",
    tiles: () => [opNot, openParen, closeParen],
    spines: {
      3: "expressionRoot:e0 > prefixOperand:e150 | - | value(!)@1 | -1",
    },
  },
  {
    title: "( 1 + ): at the root, holding an operation whose right operand is missing",
    tiles: () => [openParen, lit1, opAdd, closeParen],
    spines: {
      4: "expressionRoot:e0 | - | value((1 + !))@0 | -1",
    },
  },
  {
    title: "( NOT ): at the root, holding a prefix operation whose operand is missing",
    tiles: () => [openParen, opNot, closeParen],
    spines: {
      3: "expressionRoot:e0 | - | value((NOT !))@0 | -1",
    },
  },
  {
    title: "jitter ( ): as a bare value",
    tiles: () => [jitter, openParen, closeParen],
    spines: {
      3: "expressionRoot:e0 > argumentValue(jitter):a0 | jitter@0 | value(!)@1 | -1",
    },
  },
  {
    title: "move speed ( 1 + ): as a parameter's value",
    tiles: () => [move, paramSpeed, openParen, lit1, opAdd, closeParen],
    spines: {
      6: "statementRoot:e0 > argumentValue(move):e0 | move@0 | value((1 + !))@1 | -1",
    },
  },
  {
    title: "$delay = ( ): as an assigned value",
    tiles: () => [varDelay, opAssign, openParen, closeParen],
    spines: {
      4: "expressionRoot:e0 > assignedValue:e10 | - | value(!)@1 | -1",
    },
  },
  {
    title: "( ( 1 + ) ): directly nested closed groups",
    tiles: () => [openParen, openParen, lit1, opAdd, closeParen, closeParen],
    spines: {
      5: "expressionRoot:e0 | - | value((1 + !))@0 | -1",
      6: "expressionRoot:e0 | - | value((1 + !))@0 | -1",
    },
    rootGroupsUnknown: true,
  },
  {
    title: "( 1 + ( ) ): a closed group holding a closed group that holds a problem",
    tiles: () => [openParen, lit1, opAdd, openParen, closeParen, closeParen],
    spines: {
      5: "expressionRoot:e0 > group:e0 > rightOperand:e121 | - | value(!)@2 | 1",
      6: "expressionRoot:e0 | - | value((1 + !))@0 | -1",
    },
  },
  {
    title: "( 1 = 2 ): holding an assignment to a target that takes none",
    tiles: () => [openParen, lit1, opAssign, lit2, closeParen],
    spines: {
      5: "expressionRoot:e0 | - | value(!)@0 | -1",
    },
  },
  {
    title: "jitter ( 1 + 2 ): a closed group holding no error node",
    tiles: () => [jitter, openParen, lit1, opAdd, lit2, closeParen],
    spines: {
      6: "expressionRoot:e0 > argumentValue(jitter):a0 | jitter@0 | value((1 + 2))@1 | -1",
    },
  },
]);

describeCases("field access", [
  {
    title: "locate x: an accessor after a call closes it",
    tiles: () => [locate, accX],
    spines: {
      1: "expressionRoot:e0 | locate@0 | callEnd(locate) | -1",
      2: "expressionRoot:e0 | - | value(locate.x)@0 | -1",
    },
  },
  {
    title: "jitter $pos x: an accessor after an argument value extends the value",
    tiles: () => [jitter, varPos, accX],
    spines: {
      3: "expressionRoot:e0 > argumentValue(jitter):a0 | jitter@0 | value($pos.x)@1 | -1",
    },
  },
  {
    title: "( locate ) x: an accessor after a closed group",
    tiles: () => [openParen, locate, closeParen, accX],
    spines: {
      4: "expressionRoot:e0 | - | value(locate.x)@0 | -1",
    },
  },
]);

describeCases("the root level", [
  {
    title: "timer: a head-only sensor at the head is an expression root",
    tiles: () => [timer],
    spines: { 1: "expressionRoot:e0 | timer@0 | callEnd(timer) | -1" },
  },
  {
    title: "move: an actuator is a statement root",
    tiles: () => [move],
    spines: { 1: "statementRoot:e0 | move@0 | callEnd(move) | -1" },
  },
  {
    title: "jitter: an inline sensor at the head is an expression root",
    tiles: () => [jitter],
    spines: { 1: "expressionRoot:e0 | jitter@0 | callEnd(jitter) | -1" },
  },
  {
    title: "( timer ): a parenthesized head-only sensor is an expression root",
    tiles: () => [openParen, timer, closeParen],
    spines: {
      2: "expressionRoot:e0 > group:e0 | timer@1 | callEnd(timer) | 1",
      3: "expressionRoot:e0 | - | value(timer)@0 | -1",
    },
  },
]);

// ---- Helpers on the spine ----

/** The spine of the parse of `tiles`. */
function spineOf(tiles: IBrainTileDef[]): AppendSpine {
  return __test__buildAppendSpine(rootOf(tiles));
}

/** `level` of `spine` as `kind@index`, or `none` when undefined. */
function levelText(spine: AppendSpine, level: SpineLevel | undefined): string {
  return level === undefined ? "none" : `${level.kind}@${spine.levels.indexOf(level)}`;
}

describe("infixBinding", () => {
  /** Where `operator` appended after `tiles` binds: its level, then the calls it ends, innermost first. */
  function binding(tiles: IBrainTileDef[], operator: BrainTileOperatorDef): string {
    const spine = spineOf(tiles);
    const found = __test__infixBinding(spine, operator);
    if (found === undefined) return "none";
    const closes = found.closes.toArray().map((call) => nameOf(call.call.tileDef));
    return closes.length === 0
      ? levelText(spine, found.level)
      : `${levelText(spine, found.level)} closes ${closes.join(" ")}`;
  }

  test("a value leaf binds an operator at the first level its precedence reaches", () => {
    assert.equal(binding([lit1, opAdd, lit2], opMultiply), "rightOperand@1");
    assert.equal(binding([lit1, opAdd, lit2], opAdd), "expressionRoot@0");
    assert.equal(binding([lit1, opAdd, lit2], opGreater), "expressionRoot@0");
  });

  test("an arithmetic operator extends a sensor's argument value; any other operator ends the call", () => {
    assert.equal(binding([wave, paramPeriod, lit2], opAdd), "argumentValue@1");
    assert.equal(binding([wave, paramPeriod, lit2], opGreater), "expressionRoot@0 closes wave");
    assert.equal(binding([move, paramSpeed, wave, paramPeriod, lit2], opAdd), "argumentValue@2");
    assert.equal(binding([move, paramSpeed, wave, paramPeriod, lit2], opGreater), "argumentValue@1 closes wave");
    assert.equal(binding([varDelay, opAssign, jitter, lit1], opGreater), "assignedValue@1 closes jitter");
  });

  test("a call end binds an operator outside the call, past a prefix operator's floor", () => {
    assert.equal(binding([opNot, jitter], opGreater), "expressionRoot@0 closes jitter");
    assert.equal(binding([opNot, jitter], opMultiply), "expressionRoot@0 closes jitter");
  });

  test("an open group takes an operator that ends the calls inside it; an arithmetic one extends a sensor's value there", () => {
    assert.equal(binding([openParen, timer, lit1], opGreater), "group@1 closes timer");
    assert.equal(binding([openParen, timer, lit1], opAdd), "argumentValue@2");
  });

  test("no level takes an operator after a missing operand or at an actuator's statement-level call", () => {
    assert.equal(binding([lit1, opAdd], opAdd), "none");
    assert.equal(binding([openParen], opAdd), "none");
    assert.equal(binding([move], opAdd), "none");
    assert.equal(binding([move, paramSpeed], opGreater), "none");
  });

  test("a head-only sensor at the head is an expression root: an operator after it takes its result", () => {
    assert.equal(binding([timer], opAdd), "expressionRoot@0 closes timer");
    assert.equal(binding([timer, jitter, lit1], opGreater), "expressionRoot@0 closes jitter timer");
    assert.equal(binding([timer, jitter, lit1], opAdd), "argumentValue@2");
  });
});

describe("segmentCalls", () => {
  /** The calls of `tiles`' spine inside its innermost open group, innermost last, or `-`. */
  function segment(tiles: IBrainTileDef[]): string {
    const calls = __test__segmentCalls(spineOf(tiles)).toArray();
    return calls.length === 0 ? "-" : calls.map((call) => nameOf(call.call.tileDef)).join(" ");
  }

  test("every open call when no group is open", () => {
    assert.equal(segment([move, paramSpeed, wave]), "move wave");
  });

  test("only the calls inside the innermost open group", () => {
    assert.equal(segment([spin, openParen, jitter]), "jitter");
    assert.equal(segment([spin, openParen, lit1]), "-");
    assert.equal(segment([spin, openParen, jitter, closeParen]), "spin");
  });
});

describe("enclosingLevel", () => {
  test("the innermost level of the listed kinds, at or outside the given index", () => {
    const standing = List.from<SpineLevel["kind"]>(["argumentValue", "rightOperand"]);
    const negatedGroup = spineOf([move, paramSpeed, opNegate, openParen, lit1]);
    assert.equal(
      levelText(negatedGroup, __test__enclosingLevel(negatedGroup, negatedGroup.levels.size() - 1, standing)),
      "argumentValue@1"
    );
    const negatedOperand = spineOf([lit1, opAdd, opNegate, lit2]);
    assert.equal(
      levelText(negatedOperand, __test__enclosingLevel(negatedOperand, negatedOperand.levels.size() - 1, standing)),
      "rightOperand@1"
    );
    const root = List.from<SpineLevel["kind"]>(["expressionRoot"]);
    assert.equal(levelText(negatedGroup, __test__enclosingLevel(negatedGroup, 1, root)), "none");
  });
});

// ---- Property ----

type CallExpr = SensorExpr | ActuatorExpr;

/** Every sensor and actuator call in `expr`, its own node included. */
function callsIn(expr: Expr, into: CallExpr[]): CallExpr[] {
  switch (expr.kind) {
    case "binaryOp":
      callsIn(expr.left, into);
      callsIn(expr.right, into);
      break;
    case "unaryOp":
      callsIn(expr.operand, into);
      break;
    case "assignment":
      callsIn(expr.target, into);
      callsIn(expr.value, into);
      break;
    case "fieldAccess":
      callsIn(expr.object, into);
      break;
    case "errorExpr":
      if (expr.expr !== undefined) callsIn(expr.expr, into);
      break;
    case "sensor":
    case "actuator":
      into.push(expr);
      for (const anon of expr.anons.toArray()) callsIn(anon.expr, into);
      for (const parameter of expr.parameters.toArray()) {
        if (parameter.expr.kind === "parameter" && parameter.expr.value !== undefined) {
          callsIn(parameter.expr.value, into);
        }
      }
      break;
    default:
      break;
  }
  return into;
}

/** The index after the last tile `expr` covers; 0 for an empty expression. */
function endOf(expr: Expr): number {
  if (expr.kind === "empty" || expr.span === undefined) return 0;
  return expr.span.to;
}

/** Whether `call`'s spec declares `word` and no argument of `call` holds it yet. */
function takesWord(call: CallExpr, word: IBrainTileDef): boolean {
  const slots = call.tileDef.action.callDef.argSlots;
  let declared = false;
  for (let i = 0; i < slots.size(); i++) {
    const slot = slots.get(i);
    if (isDeclaredArgSlot(slot) && slot.argSpec.tileId === word.tileId) declared = true;
  }
  const holds = [...call.parameters.toArray(), ...call.modifiers.toArray()].some(
    (arg) => (arg.expr.kind === "parameter" || arg.expr.kind === "modifier") && arg.expr.tileDef === word
  );
  return declared && !holds;
}

/** The call of `root` that has an argument starting at tile index `at`, or undefined. */
function callWithArgumentAt(root: Expr, at: number): CallExpr | undefined {
  return callsIn(root, []).find((call) =>
    [...call.parameters.toArray(), ...call.modifiers.toArray()].some((arg) => arg.at === at)
  );
}

describe("the walk agrees with the parser", () => {
  test("at every prefix of every side: spine ends, open calls, groups, and the owner of an appended word", () => {
    assert.ok(cases.length > 0);
    for (const entry of cases) {
      const tiles = entry.tiles();
      for (let length = 0; length <= tiles.length; length++) {
        const prefix = tiles.slice(0, length);
        const label = `prefix: ${prefix.map(nameOf).join(" ")}`;
        const result = parseBrainTiles(
          List.from(prefix),
          services.shared.conversions,
          services.runtime.types,
          services.app.localizer
        );
        assert.equal(result.exprs.size(), 1, label);
        const root = result.exprs.get(0);
        if (holdsErrorCoveringTile(root)) continue;
        const spine = __test__buildAppendSpine(root);
        const levels = spine.levels.toArray();
        const calls = spine.calls.toArray();
        const appendAt = length;

        // Every node on the spine ends at the append position, or is a closed
        // group followed by nothing but closing parentheses.
        const endsAtAppend = (node: Expr) => {
          const end = endOf(node);
          if (end === appendAt) return true;
          return (
            node.parenGroup === "closed" && end < appendAt && prefix.slice(end).every((tile) => tile === closeParen)
          );
        };
        for (const level of levels) assert.ok(endsAtAppend(level.node), `${label}: level ${level.kind}`);
        for (const call of calls) assert.equal(call.call.span.to, appendAt, label);
        const leaf = spine.leaf;
        if (leaf.kind === "value") assert.ok(endsAtAppend(leaf.expr), label);

        // The leaf sits in the innermost level; a call end is the innermost call's.
        const innermost = levels[levels.length - 1];
        if (leaf.kind === "callEnd") {
          assert.equal(leaf.call, calls[calls.length - 1], label);
          assert.equal(leaf.call.enclosing, innermost, label);
        } else {
          assert.equal(leaf.level, innermost, label);
        }

        // The open calls are exactly the calls ending at the append position, outermost first.
        const expectedCalls = callsIn(root, [])
          .filter((call) => call.span.to === appendAt)
          .sort((a, b) => a.span.from - b.span.from);
        assert.deepEqual(
          calls.map((call) => call.call),
          expectedCalls,
          label
        );
        for (const level of levels) {
          if (level.kind === "argumentValue")
            assert.ok(level.owner !== undefined && calls.includes(level.owner), label);
        }

        // The barrier is the last group level. After a complete leaf, closing
        // parentheses appended up to the number of group levels close those
        // groups, and one more starts a second expression. That holds when
        // every unclosed opening parenthesis of the prefix is a group level:
        // one whose group ended at a tile it does not take is no level, and an
        // appended closing parenthesis pairs with it, so the tiles up to it
        // become that group's surplus.
        const groupIndexes = levels.flatMap((level, i) => (level.kind === "group" ? [i] : []));
        assert.equal(spine.groupBarrier, groupIndexes.length === 0 ? -1 : groupIndexes[groupIndexes.length - 1], label);
        const opensOperand = leaf.kind === "hole" || leaf.kind === "emptyGroup";
        const unclosed = countUnclosedParens(List.from(prefix));
        assert.ok(opensOperand || entry.rootGroupsUnknown === true || groupIndexes.length <= unclosed, label);
        if (!opensOperand && entry.rootGroupsUnknown !== true && groupIndexes.length === unclosed) {
          const closers = (count: number) => Array.from({ length: count }, () => closeParen);
          const exprCount = (count: number) =>
            parseBrainTiles(
              List.from([...prefix, ...closers(count)]),
              services.shared.conversions,
              services.runtime.types,
              services.app.localizer
            ).exprs.size();
          assert.equal(exprCount(groupIndexes.length), 1, `${label}: closing every group level`);
          assert.equal(exprCount(groupIndexes.length + 1), 2, `${label}: closing one more`);
        }

        // An appended argument word binds to the innermost open call that takes
        // it. At a hole or an empty group outside every argument value it binds
        // to no call: there it is a stray tile. At one in an argument value the
        // operand stays missing and the word is left to the calls, as after a
        // complete value; every group level of a prefix is a group with no
        // closing parenthesis, which lets the word through.
        const leftToCalls = opensOperand && inArgumentValue(levels);
        for (const word of words) {
          const owner =
            opensOperand && !leftToCalls ? undefined : [...calls].reverse().find((call) => takesWord(call.call, word));
          const reparsed = parseBrainTiles(
            List.from([...prefix, word]),
            services.shared.conversions,
            services.runtime.types,
            services.app.localizer
          ).exprs.get(0);
          const taker = callWithArgumentAt(reparsed, appendAt);
          const wordLabel = `${label} + ${nameOf(word)}`;
          if (owner === undefined) {
            assert.equal(taker, undefined, wordLabel);
          } else {
            assert.ok(taker !== undefined, wordLabel);
            assert.equal(taker.tileDef, owner.call.tileDef, wordLabel);
            assert.equal(taker.span.from, owner.call.span.from, wordLabel);
          }
        }
      }
    }
  });
});

/** Whether the innermost of `levels` lies in an argument value. */
function inArgumentValue(levels: readonly SpineLevel[]): boolean {
  return levels.some((level) => level.kind === "argumentValue");
}

type InfixExpr = BinaryOpExpr | Extract<Expr, { kind: "assignment" }>;

/**
 * Whether `root` holds an error node that covers a tile. The picker builds no
 * spine over such tiles (they hold a problem no appended tile mends), and
 * `buildAppendSpine` reads every error node it reaches as a missing operand,
 * so the properties skip them.
 */
function holdsErrorCoveringTile(root: Expr): boolean {
  return nodesIn(root).some((node) => node.kind === "errorExpr" && node.span.from < node.span.to);
}

/** Every node of `expr`, its own included, error nodes' inner expressions and argument values searched too. */
function nodesIn(expr: Expr, into: Expr[] = []): Expr[] {
  into.push(expr);
  switch (expr.kind) {
    case "binaryOp":
      nodesIn(expr.left, into);
      nodesIn(expr.right, into);
      break;
    case "unaryOp":
      nodesIn(expr.operand, into);
      break;
    case "assignment":
      nodesIn(expr.target, into);
      nodesIn(expr.value, into);
      break;
    case "fieldAccess":
      nodesIn(expr.object, into);
      break;
    case "errorExpr":
      if (expr.expr !== undefined) nodesIn(expr.expr, into);
      break;
    case "sensor":
    case "actuator":
      for (const anon of expr.anons.toArray()) nodesIn(anon.expr, into);
      for (const parameter of expr.parameters.toArray()) {
        if (parameter.expr.kind === "parameter" && parameter.expr.value !== undefined) {
          nodesIn(parameter.expr.value, into);
        }
      }
      break;
    default:
      break;
  }
  return into;
}

/**
 * The infix operations of `result` whose operator is `operator` and whose right
 * operand starts at tile index `rightAt`.
 */
function operationsWithRightAt(result: ParseResult, operator: BrainTileOperatorDef, rightAt: number): InfixExpr[] {
  const found: InfixExpr[] = [];
  for (const root of result.exprs.toArray()) {
    for (const node of nodesIn(root)) {
      if (node.kind !== "binaryOp" && node.kind !== "assignment") continue;
      const right = node.kind === "binaryOp" ? node.right : node.value;
      if (node.operator === operator && right.kind !== "empty" && right.span?.from === rightAt) found.push(node);
    }
  }
  return found;
}

/** Whether every diagnostic code of `after` occurs in `before` at least as often. */
function addsNoDiagnostic(before: ParseResult, after: ParseResult): boolean {
  const remaining = before.diags.toArray().map((diag) => diag.code);
  for (const diag of after.diags.toArray()) {
    const at = remaining.indexOf(diag.code);
    if (at < 0) return false;
    remaining.splice(at, 1);
  }
  return true;
}

/** The tiles `expr` covers, as `from-to`, or `none` for an expression without a span. */
function extentText(expr: Expr): string {
  const span: Span | undefined = expr.kind === "empty" ? undefined : expr.span;
  return span === undefined ? "none" : `${span.from}-${span.to}`;
}

describe("infixBinding agrees with the parser", () => {
  test("at every prefix of every side, for an operator of each precedence tier: the left operand, the calls it ends, and each level's floor and mode", () => {
    // Power is the infix operator above the arithmetic ones that is not arithmetic.
    const operators = [opPower, opMultiply, opAdd, opGreater, opEqual, opAnd, opOr, opAssign];
    const lowest = Math.min(...operators.map((operator) => operator.op.parse.precedence));
    let pairs = 0;
    let accepted = 0;
    let unbound = 0;
    let levelsChecked = 0;
    for (const entry of cases) {
      const tiles = entry.tiles();
      for (let length = 0; length <= tiles.length; length++) {
        const prefix = tiles.slice(0, length);
        const before = parseBrainTiles(
          List.from(prefix),
          services.shared.conversions,
          services.runtime.types,
          services.app.localizer
        );
        if (holdsErrorCoveringTile(before.exprs.get(0))) continue;
        const spine = __test__buildAppendSpine(before.exprs.get(0));
        const leaf = spine.leaf;
        const start =
          leaf.kind === "value"
            ? spine.levels.indexOf(leaf.level)
            : leaf.kind === "callEnd"
              ? spine.levels.indexOf(leaf.call.enclosing)
              : -1;
        // The levels an infix operator reaches: from the start outward, through
        // the first one that takes every operator or is a statement root.
        let reachedFrom = start;
        while (reachedFrom > 0) {
          const level = spine.levels.get(reachedFrom);
          if (level.kind === "statementRoot" || (level.mode === "expression" && level.minPrecedence <= lowest)) break;
          reachedFrom--;
        }
        // Each reached level whose decision on some operator a re-parse confirmed:
        // `admits` when the operator bound there, `rejects` when it passed it.
        const admits = new Set<number>();
        const rejects = new Set<number>();

        for (const operator of operators) {
          pairs++;
          const label = `${prefix.map(nameOf).join(" ")} + ${nameOf(operator)} 1`;
          const after = parseBrainTiles(
            List.from([...prefix, operator, lit1]),
            services.shared.conversions,
            services.runtime.types,
            services.app.localizer
          );
          const taken = operationsWithRightAt(after, operator, length + 1);
          const binding = __test__infixBinding(spine, operator);
          if (binding === undefined) {
            unbound++;
            assert.deepEqual(taken.map(extentText), [], `${label}: no level takes the operator`);
            for (let i = start; i >= 0 && i >= reachedFrom; i--) rejects.add(i);
            continue;
          }
          if (after.exprs.size() !== 1 || !addsNoDiagnostic(before, after)) continue;
          accepted++;
          assert.equal(taken.length, 1, `${label}: the operator is an infix operation`);
          const operation = taken[0];
          const left = operation.kind === "binaryOp" ? operation.left : operation.target;
          assert.equal(
            `${left.kind} ${extentText(left)}`,
            `${binding.level.node.kind} ${extentText(binding.level.node)}`,
            `${label}: the left operand is the predicted level's node`
          );

          const end = length + 2;
          const reparsedCalls = after.exprs.toArray().flatMap((root) => callsIn(root, []));
          const ended = spine.calls
            .toArray()
            .filter((open) => {
              const counterpart = reparsedCalls.find(
                (call) => call.tileDef === open.call.tileDef && call.span.from === open.call.span.from
              );
              assert.ok(counterpart !== undefined, `${label}: ${nameOf(open.call.tileDef)} is still a call`);
              return counterpart.span.to !== end;
            })
            .map((open) => open.call.span.from)
            .sort((a, b) => a - b);
          const predicted = binding.closes
            .toArray()
            .map((open) => open.call.span.from)
            .sort((a, b) => a - b);
          assert.deepEqual(ended, predicted, `${label}: the calls the operator ends`);

          const bound = spine.levels.indexOf(binding.level);
          admits.add(bound);
          for (let i = start; i > bound; i--) rejects.add(i);
        }

        // Each reached level's floor and mode are confirmed by some operator: a
        // level that rejects one of the operators was seen rejecting one, and
        // every other reached level was seen taking one.
        for (let i = start; i >= 0 && i >= reachedFrom; i--) {
          const level = spine.levels.get(i);
          const levelLabel = `${prefix.map(nameOf).join(" ")}: level ${level.kind}@${i}`;
          const rejectsSome =
            level.kind === "statementRoot" ||
            level.mode === "arithmetic" ||
            operators.some((operator) => operator.op.parse.precedence < level.minPrecedence);
          if (rejectsSome) assert.ok(rejects.has(i), `${levelLabel} rejects an operator`);
          else assert.ok(admits.has(i), `${levelLabel} takes an operator`);
          levelsChecked++;
        }
      }
    }
    // Coverage floors: a property over a shrinking set of sides would pass vacuously.
    assert.ok(pairs >= 1448, `the prefix and operator pairs shrank to ${pairs}`);
    assert.ok(accepted >= 535, `the pairs the parser accepts and the binding is compared on shrank to ${accepted}`);
    assert.ok(unbound >= 842, `the pairs no level takes shrank to ${unbound}`);
    assert.ok(levelsChecked >= 163, `the levels whose floor and mode are confirmed shrank to ${levelsChecked}`);
  });
});

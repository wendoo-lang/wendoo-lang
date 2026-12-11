import { createDefaultLocalizer } from "../../localization/localizer";
import { List, type ReadonlyList } from "../../platform/list";
import { findPresenceSlotId, type IConversionRegistry, type ITypeRegistry, type TypeId } from "../../runtime";
import { parseBrainTilesOpenEnd } from "../compiler/parser";
import type { ActuatorExpr, Expr, ParameterExpr, SensorExpr } from "../compiler/types";
import { type IBrainTileDef, mkVariableTileId } from "../interfaces";
import { BrainTileVariableDef } from "../tiles/variables";

/** Locale the trial parse names tiles in. */
const kTrialParseLocalizer = createDefaultLocalizer();

/** Whether `expr` is a lone parameter word: a parameter node with no value. */
function isLoneWord(expr: Expr): expr is ParameterExpr {
  return expr.kind === "parameter" && expr.value === undefined;
}

/** Whether the parameter filling slot `slotId` of `actionExpr`'s call declares `optionalValue`. */
export function declaresOptionalValue(actionExpr: ActuatorExpr | SensorExpr, slotId: number): boolean {
  return findPresenceSlotId(actionExpr.tileDef.action.callDef.argSlots, slotId) !== undefined;
}

/**
 * Whether `test` holds for `expr` or for a node inside it, at any depth: the
 * operands, an assignment's target and value, an accessed object, a
 * parameter's value, every argument of a call, and an error node's expression
 * and trailing expression.
 */
function someNode(expr: Expr, test: (node: Expr) => boolean): boolean {
  if (test(expr)) return true;
  const inner = (node: Expr | undefined): boolean => node !== undefined && someNode(node, test);
  switch (expr.kind) {
    case "errorExpr":
      return inner(expr.expr) || inner(expr.trailing);
    case "binaryOp":
      return inner(expr.left) || inner(expr.right);
    case "unaryOp":
      return inner(expr.operand);
    case "assignment":
      return inner(expr.target) || inner(expr.value);
    case "parameter":
      return inner(expr.value);
    case "fieldAccess":
      return inner(expr.object);
    case "sensor":
    case "actuator":
      for (const args of [expr.anons, expr.parameters, expr.modifiers]) {
        for (let i = 0; i < args.size(); i++) {
          if (someNode(args.get(i).expr, test)) return true;
        }
      }
      return false;
    case "literal":
    case "variable":
    case "output":
    case "modifier":
    case "empty":
      return false;
    default: {
      const _exhaustive: never = expr;
      return false;
    }
  }
}

/**
 * Whether `expr` holds, among its operands, assignment values, accessed objects
 * and argument values to any depth, a lone word of a parameter that does not
 * declare `optionalValue` and does not end the tiles before the position: no
 * placed tile gives it its value.
 *
 * @param sideEnd Index after the last tile before the position; undefined
 *   when a tile outside `expr` ends those tiles.
 */
export function holdsStrandedLoneWord(expr: Expr, sideEnd: number | undefined): boolean {
  const holds = (inner: Expr) => holdsStrandedLoneWord(inner, sideEnd);
  switch (expr.kind) {
    case "binaryOp":
      return holds(expr.left) || holds(expr.right);
    case "unaryOp":
      return holds(expr.operand);
    case "assignment":
      return holds(expr.value);
    case "fieldAccess":
      return holds(expr.object);
    case "sensor":
    case "actuator": {
      for (let i = 0; i < expr.parameters.size(); i++) {
        const slot = expr.parameters.get(i);
        const word = slot.expr;
        if (word.kind === "parameter" && word.value !== undefined && holds(word.value)) return true;
        if (!isLoneWord(word) || declaresOptionalValue(expr, slot.slotId)) continue;
        if (word.span.to !== sideEnd) return true;
      }
      for (let i = 0; i < expr.anons.size(); i++) {
        if (holds(expr.anons.get(i).expr)) return true;
      }
      return false;
    }
    default:
      return false;
  }
}

/**
 * Whether `expr` holds a problem its parse tree shows and no appended tile
 * mends: an error node other than the missing operand at the append position
 * (the zero-width node at `sideEnd` where the next tile goes), or an
 * assignment node inside an argument value, at any depth below a call's bare
 * value or parameter's value. The walk visits operands, an assignment's target
 * and value, an accessed object, a parameter's value and every argument of a call.
 *
 * @param sideEnd Index after the last tile before the position; undefined
 *   when a tile outside `expr` ends those tiles.
 * @param inArgumentValue Whether `expr` lies inside an argument value.
 */
export function holdsUnmendableProblem(expr: Expr, sideEnd: number | undefined, inArgumentValue: boolean): boolean {
  const holds = (inner: Expr) => holdsUnmendableProblem(inner, sideEnd, inArgumentValue);
  switch (expr.kind) {
    case "errorExpr":
      return expr.span.from !== sideEnd || expr.span.to !== sideEnd;
    case "binaryOp":
      return holds(expr.left) || holds(expr.right);
    case "unaryOp":
      return holds(expr.operand);
    case "assignment":
      return inArgumentValue || holds(expr.target) || holds(expr.value);
    case "parameter":
      return expr.value !== undefined && holds(expr.value);
    case "fieldAccess":
      return holds(expr.object);
    case "sensor":
    case "actuator":
      for (const args of [expr.anons, expr.parameters, expr.modifiers]) {
        for (let i = 0; i < args.size(); i++) {
          if (holdsUnmendableProblem(args.get(i).expr, sideEnd, true)) return true;
        }
      }
      return false;
    case "literal":
    case "variable":
    case "output":
    case "modifier":
    case "empty":
      return false;
    default: {
      const _exhaustive: never = expr;
      return false;
    }
  }
}

/**
 * Whether `exprs`, the open-end parse (see `parseBrainTilesOpenEnd`) of
 * `tileCount` tiles, shows a problem no tile placed after them mends: the
 * side's surplus (a second entry), a problem `holdsUnmendableProblem` finds, a
 * lone word `holdsStrandedLoneWord` finds, a call marked `incomplete` that ends
 * before the end of the tiles, or a node marked `unclosedAtTile`. Reads the
 * tree only.
 */
export function showsUnmendableProblem(exprs: ReadonlyList<Expr>, tileCount: number): boolean {
  if (exprs.size() > 1) return true;
  if (exprs.size() === 0) return false;
  const expr = exprs.get(0);
  if (holdsUnmendableProblem(expr, tileCount, false) || holdsStrandedLoneWord(expr, tileCount)) return true;
  return someNode(
    expr,
    (node) =>
      node.unclosedAtTile === true ||
      ((node.kind === "sensor" || node.kind === "actuator") && node.incomplete === true && node.span.to < tileCount)
  );
}

/**
 * What the open-end parse of the tiles before a position with a candidate tile
 * appended says of the candidate (see `trialPlacement`): `call`, the index of
 * the tile of the call whose argument starts at the candidate, and `slotId`,
 * that argument's declared slot, both undefined when no argument starts there;
 * and `holdsProblem`, whether the parse shows a problem no tile placed after
 * it mends (see `showsUnmendableProblem`).
 */
export type PlacementTrial = {
  call: number | undefined;
  slotId: number | undefined;
  holdsProblem: boolean;
};

/**
 * Parse `tilesBefore` with `candidate` appended, its end open (see
 * `parseBrainTilesOpenEnd`), and return what the tree says of the candidate
 * (see `PlacementTrial`). An argument starts at the candidate when it is a
 * modifier or parameter word there, a bare value whose first tile it is, or
 * the value of the parameter word right before it. Build a value of a type for
 * which no tile is at hand with `trialValueTile`.
 */
export function trialPlacement(
  tilesBefore: ReadonlyList<IBrainTileDef>,
  candidate: IBrainTileDef,
  conversions: IConversionRegistry,
  typeRegistry: ITypeRegistry
): PlacementTrial {
  const tiles = List.from(tilesBefore.toArray());
  tiles.push(candidate);
  const at = tilesBefore.size();
  const exprs = parseBrainTilesOpenEnd(tiles, conversions, typeRegistry, kTrialParseLocalizer).exprs;
  const trial: PlacementTrial = {
    call: undefined,
    slotId: undefined,
    holdsProblem: showsUnmendableProblem(exprs, tiles.size()),
  };
  const startsAtCandidate = (node: Expr): boolean => {
    if (node.kind !== "sensor" && node.kind !== "actuator") return false;
    for (const args of [node.anons, node.parameters, node.modifiers]) {
      for (let i = 0; i < args.size(); i++) {
        const slot = args.get(i);
        const valueOfWordBefore = slot.at === at - 1 && slot.expr.kind === "parameter" && slot.expr.value !== undefined;
        if (slot.at === at || valueOfWordBefore) {
          trial.call = node.span.from;
          trial.slotId = slot.slotId;
          return true;
        }
      }
    }
    return false;
  };
  exprs.forEach((expr) => {
    someNode(expr, startsAtCandidate);
  });
  return trial;
}

/**
 * A value tile of type `typeId` for `trialPlacement` to place where no catalog
 * tile of that type is at hand: a variable of that type, which the parser
 * reads as one operand of the type, as it reads any value tile of the type.
 */
export function trialValueTile(typeId: TypeId): IBrainTileDef {
  const id = `trial.${typeId}`;
  return new BrainTileVariableDef(mkVariableTileId(id), id, typeId, id);
}

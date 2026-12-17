import { createDefaultLocalizer } from "../../localization/localizer";
import { Dict } from "../../platform/dict";
import { List, type ReadonlyList } from "../../platform/list";
import { findPresenceSlotId, type IConversionRegistry, type ITypeRegistry, type TypeId } from "../../runtime";
import { parseBrainTilesOpenEnd } from "../compiler/parser";
import { type CallExpr, callSpanOf, type Expr, type ParameterExpr } from "../compiler/types";
import { type IBrainTileDef, mkVariableTileId } from "../interfaces";
import { BrainTileVariableDef } from "../tiles/variables";

/** Locale the trial parse names tiles in. */
const kTrialParseLocalizer = createDefaultLocalizer();

/** Whether `expr` is a lone parameter word: a parameter node with no value. */
function isLoneWord(expr: Expr): expr is ParameterExpr {
  return expr.kind === "parameter" && expr.value === undefined;
}

/** Whether the parameter filling slot `slotId` of `actionExpr`'s call declares `optionalValue`. */
export function declaresOptionalValue(actionExpr: CallExpr, slotId: number): boolean {
  return findPresenceSlotId(actionExpr.tileDef.action.callDef.argSlots, slotId) !== undefined;
}

/**
 * Whether `test` holds for `expr` or for a node inside it, at any depth: the
 * operands, an assignment's target and value, an accessed object, a
 * parameter's value, a shaper's signal, every argument of a call, and an error
 * node's expression and trailing expression.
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
    case "shaper":
    case "sensor":
    case "actuator":
      if (expr.kind === "shaper" && inner(expr.signal)) return true;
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
 * Whether `expr` holds, among its operands, assignment values, accessed
 * objects, shapers' signals and argument values to any depth, a lone word of
 * a parameter that does not declare `optionalValue` and does not end the
 * tiles before the position: no placed tile gives it its value.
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
    case "shaper":
    case "sensor":
    case "actuator": {
      if (expr.kind === "shaper" && holds(expr.signal)) return true;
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
 * and value, an accessed object, a parameter's value, a shaper's signal and
 * every argument of a call.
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
    case "shaper":
    case "sensor":
    case "actuator":
      if (expr.kind === "shaper" && holds(expr.signal)) return true;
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
  return treeShowsUnmendableProblem(exprs.get(0), tileCount, false);
}

/**
 * Whether `expr`, an expression of the open-end parse of `tileCount` tiles,
 * shows a problem no tile placed after them mends, by the predicates
 * `showsUnmendableProblem` reads (the side's surplus aside); `inArgumentValue`
 * as for `holdsUnmendableProblem`.
 */
function treeShowsUnmendableProblem(expr: Expr, tileCount: number, inArgumentValue: boolean): boolean {
  if (holdsUnmendableProblem(expr, tileCount, inArgumentValue) || holdsStrandedLoneWord(expr, tileCount)) return true;
  return someNode(
    expr,
    (node) =>
      node.unclosedAtTile === true ||
      ((node.kind === "sensor" || node.kind === "actuator" || node.kind === "shaper") &&
        node.incomplete === true &&
        node.span.to < tileCount)
  );
}

/**
 * What the open-end parse of the tiles before a position with a candidate
 * appended says of it (see `trialPlacement`): `call` and `slotId`, the tile
 * index of the call whose argument starts at the candidate and that argument's
 * slot, undefined where none does; `callComplete`, whether that call is
 * complete with the candidate last, false where none; `holdsProblem`, whether
 * the parse shows a problem no later tile mends (`showsUnmendableProblem`; for
 * a trial into a held value, see `PlacementTrials`); `holdsValue`, whether it
 * ends in a surplus holding a value its tier turned away (`ErrorExpr.turnedAway`)
 * whose own tree shows no such problem.
 */
export type PlacementTrial = {
  call: number | undefined;
  slotId: number | undefined;
  callComplete: boolean;
  holdsProblem: boolean;
  holdsValue: boolean;
};

/**
 * Parse `tilesBefore` with `candidate` appended, its end open (see
 * `parseBrainTilesOpenEnd`), and return what the tree says of the candidate
 * (see `PlacementTrial`). An argument starts at the candidate when it is a
 * modifier or parameter word there, a bare value whose first tile it is, or
 * the value of the parameter word right before it. Build a value of a type for
 * which no tile is at hand with `trialValueTile`. `heldFrom` is as for
 * `PlacementTrials`: where the value the reading of the whole side holds starts.
 */
export function trialPlacement(
  tilesBefore: ReadonlyList<IBrainTileDef>,
  candidate: IBrainTileDef,
  conversions: IConversionRegistry,
  typeRegistry: ITypeRegistry,
  heldFrom?: number
): PlacementTrial {
  const at = tilesBefore.size();
  const intoHeldFrom = heldFrom !== undefined && at > heldFrom ? heldFrom : undefined;
  return readTrial(parsePlaced(tilesBefore, candidate, conversions, typeRegistry), at, intoHeldFrom);
}

/** The open-end parse of `tilesBefore` with `candidate` appended. */
function parsePlaced(
  tilesBefore: ReadonlyList<IBrainTileDef>,
  candidate: IBrainTileDef,
  conversions: IConversionRegistry,
  typeRegistry: ITypeRegistry
): ReadonlyList<Expr> {
  const tiles = List.from(tilesBefore.toArray());
  tiles.push(candidate);
  return parseBrainTilesOpenEnd(tiles, conversions, typeRegistry, kTrialParseLocalizer).exprs;
}

/**
 * What `exprs`, the open-end parse of tiles whose last, at index `at`, is a
 * candidate, says of it (see `trialPlacement`). `intoHeldFrom` is the index
 * where a held value starts when every tile placed stands after it (see
 * `PlacementTrials`), else undefined.
 */
function readTrial(exprs: ReadonlyList<Expr>, at: number, intoHeldFrom: number | undefined): PlacementTrial {
  const surplus = exprs.size() > 1 ? exprs.get(1) : undefined;
  const turnedAway = surplus?.kind === "errorExpr" && surplus.turnedAway === true ? surplus : undefined;
  const held = turnedAway?.expr;
  const holdsValue = held !== undefined && !treeShowsUnmendableProblem(held, at + 1, true);
  const intoHeld = held !== undefined && intoHeldFrom !== undefined && turnedAway!.span.from === intoHeldFrom;
  const trial: PlacementTrial = {
    call: undefined,
    slotId: undefined,
    callComplete: false,
    holdsProblem: intoHeld ? !holdsValue : showsUnmendableProblem(exprs, at + 1),
    holdsValue,
  };
  const startsAtCandidate = (node: Expr): boolean => {
    if (node.kind !== "sensor" && node.kind !== "actuator" && node.kind !== "shaper") return false;
    for (const args of [node.anons, node.parameters, node.modifiers]) {
      for (let i = 0; i < args.size(); i++) {
        const slot = args.get(i);
        const valueOfWordBefore = slot.at === at - 1 && slot.expr.kind === "parameter" && slot.expr.value !== undefined;
        if (slot.at === at || valueOfWordBefore) {
          trial.call = callSpanOf(node).from;
          trial.slotId = slot.slotId;
          trial.callComplete = node.incomplete !== true;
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
 * A value tile of type `typeId` for a trial (`trialPlacement`,
 * `PlacementTrials.ofValue`) to place where no catalog tile of that type is at
 * hand: a variable of that type, which the parser reads as one operand of the
 * type, as it reads any value tile of the type.
 */
export function trialValueTile(typeId: TypeId): IBrainTileDef {
  const id = `trial.${typeId}`;
  return new BrainTileVariableDef(mkVariableTileId(id), id, typeId, id);
}

/**
 * Counts the parses of tiles a tile-picker question makes (see `suggestTiles`):
 * `parses` every parse made, `trials` every trial read (a trial reuses a parse
 * made for the same tiles).
 */
export interface ParseMeter {
  parses: number;
  trials: number;
}

/**
 * The trials of one position over `tiles`, the tiles before it, each parse made
 * once: a candidate after them (`of`, its tree `treeOf`), a value of a type
 * after the first `start` (`ofValue`), a candidate after the first `start` and
 * a value (`ofAfterValue`) or after all and further tiles (`ofAfter`); and
 * whether a call tile is complete alone (`placedCallComplete`). `heldFrom` is
 * where the value the reading of `tiles` holds starts, if any: a trial whose
 * tiles all go after it and whose parse holds a value starting there shows the
 * problems of that value's tree alone. Live for one question; `meter` counts
 * each parse.
 */
export class PlacementTrials {
  private readonly parsed = new Dict<string, ReadonlyList<Expr>>();
  private readonly trials = new Dict<string, PlacementTrial>();

  constructor(
    private readonly tiles: ReadonlyList<IBrainTileDef>,
    private readonly conversions: IConversionRegistry,
    private readonly typeRegistry: ITypeRegistry,
    private readonly meter: ParseMeter | undefined,
    private readonly heldFrom?: number
  ) {}

  /** The trial of `candidate` placed after every tile (see `trialPlacement`). */
  of(candidate: IBrainTileDef): PlacementTrial {
    return this.trialAt(this.tiles.size(), candidate);
  }

  /** The open-end parse of every tile with `candidate` after them, the parse `of` reads. */
  treeOf(candidate: IBrainTileDef): ReadonlyList<Expr> {
    return this.parse(this.tiles.size(), [], candidate);
  }

  /** The trial of a value of type `typeId` placed after the first `start` tiles. */
  ofValue(start: number, typeId: TypeId): PlacementTrial {
    return this.trialAt(start, trialValueTile(typeId));
  }

  /** The trial of `candidate` placed after the first `start` tiles and a value of type `typeId`. */
  ofAfterValue(start: number, typeId: TypeId, candidate: IBrainTileDef): PlacementTrial {
    return this.trialAt(start, candidate, [trialValueTile(typeId)]);
  }

  /** The trial of `candidate` placed after every tile and the tiles `placed`. */
  ofAfter(placed: readonly IBrainTileDef[], candidate: IBrainTileDef): PlacementTrial {
    return this.trialAt(this.tiles.size(), candidate, placed);
  }

  /**
   * Whether the sensor or actuator tile `candidate` heads a call the parse of
   * it alone reads complete, with no argument; false when no call node starts
   * at it.
   */
  placedCallComplete(candidate: IBrainTileDef): boolean {
    const at = 0;
    const exprs = this.parse(at, [], candidate);
    let complete = false;
    exprs.forEach((expr) => {
      someNode(expr, (node) => {
        if ((node.kind !== "sensor" && node.kind !== "actuator") || node.span.from !== at) return false;
        complete = node.incomplete !== true;
        return true;
      });
    });
    return complete;
  }

  private trialAt(start: number, candidate: IBrainTileDef, placed: readonly IBrainTileDef[] = []): PlacementTrial {
    const key = `${start}|${placed.map((tile) => tile.tileId).join(",")}|${candidate.tileId}`;
    const known = this.trials.get(key);
    if (known !== undefined) return known;
    let at = start;
    for (const _tile of placed) at++;
    const intoHeldFrom = this.heldFrom !== undefined && start > this.heldFrom ? this.heldFrom : undefined;
    const trial = readTrial(this.parse(start, placed, candidate), at, intoHeldFrom);
    if (this.meter !== undefined) this.meter.trials++;
    this.trials.set(key, trial);
    return trial;
  }

  private parse(start: number, placed: readonly IBrainTileDef[], candidate: IBrainTileDef): ReadonlyList<Expr> {
    const key = `${start}|${placed.map((tile) => tile.tileId).join(",")}|${candidate.tileId}`;
    const known = this.parsed.get(key);
    if (known !== undefined) return known;
    const before = List.from((start >= this.tiles.size() ? this.tiles : this.tiles.slice(0, start)).toArray());
    for (const tile of placed) before.push(tile);
    const exprs = parsePlaced(before, candidate, this.conversions, this.typeRegistry);
    if (this.meter !== undefined) this.meter.parses++;
    this.parsed.set(key, exprs);
    return exprs;
  }
}

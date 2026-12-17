import { List, type ReadonlyList } from "../../platform/list";
import { isArithmeticOperator, type ValueMode } from "../compiler/parser";
import {
  type AssignmentExpr,
  type BinaryOpExpr,
  type CallExpr,
  type ErrorExpr,
  type Expr,
  isChainShaper,
  type ParameterExpr,
  type SlotExpr,
  type Span,
  type UnaryOpExpr,
} from "../compiler/types";
import type { BrainTileOperatorDef } from "../tiles/operators";

/**
 * The kind of parse context a {@link SpineLevel} is.
 * - `statementRoot`: the side's root when it is an actuator call outside any
 *   group, or the last shaper of a trailing chain (see `isChainShaper`). No
 *   operator or accessor extends either: an actuator has no result, and only
 *   a further bit-producing shaper follows a chain.
 * - `expressionRoot`: any other expression of the side.
 * - `argumentValue`: a bare value or a parameter's value of an open call.
 * - `rightOperand`: the right operand of an infix operator.
 * - `prefixOperand`: the operand of a prefix operator.
 * - `assignedValue`: the value of an assignment.
 * - `group`: the inside of a parenthesized group with no closing parenthesis.
 */
export type SpineLevelKind =
  | "statementRoot"
  | "expressionRoot"
  | "argumentValue"
  | "rightOperand"
  | "prefixOperand"
  | "assignedValue"
  | "group";

/** An expression parse context on the right spine of a side. */
export interface SpineLevel {
  readonly kind: SpineLevelKind;
  /**
   * The expression the parser built in this context. Its tiles, followed by
   * the closing parentheses of any closed groups holding it, end at the append
   * position. A group level's node is the expression inside the group.
   */
  readonly node: Expr;
  /**
   * Which infix operators extend `node`: `arithmetic` in an argument value of a
   * sensor or shaper call and in the operands inside it outside any
   * parenthesized group;
   * `expression` everywhere else, a group inside such a value and the operands
   * inside that group included.
   */
  readonly mode: ValueMode;
  /**
   * The lowest precedence of an infix operator that extends `node`: an infix
   * operator's precedence plus one for its right operand, the assignment
   * operator's precedence for an assigned value, a prefix operator's precedence
   * for its operand, and 0 for every other level.
   */
  readonly minPrecedence: number;
  /** The call whose argument value this level is; set on `argumentValue` levels only. */
  readonly owner?: OpenCall;
  /**
   * The index where the tiles of `node` start, its groups' opening
   * parentheses included, when it is a bare value an anonymous argument's
   * tier turned away, held by the side's surplus (see `ErrorExpr.turnedAway`):
   * it stands where a bare value starts there, in no argument of `owner`, the
   * innermost open call of the reading, which need not be a call whose tier
   * turned the value away. Undefined on every other level.
   */
  readonly turnedAwayAt?: number;
}

/**
 * A sensor, actuator or shaper call open at the append position: it stands on
 * the right spine, no closing parenthesis follows it, and its span reaches the
 * append position, so a tile appended there can bind to it.
 */
export interface OpenCall {
  readonly call: CallExpr;
  /** The level whose node ends with this call. */
  readonly enclosing: SpineLevel;
  /**
   * Which infix operators extend an argument value of the call: `arithmetic`
   * for a sensor or a shaper, `expression` for an actuator.
   */
  readonly argValueMode: ValueMode;
}

/**
 * What stands last on the right spine, directly before the append position: a
 * missing operand (`hole`), an opening parenthesis with nothing after it
 * (`emptyGroup`), the end of the innermost open call (`callEnd`), or a
 * complete operand (`value`).
 */
export type SpineLeaf =
  | {
      /** An operand is expected and none stands there. */
      readonly kind: "hole";
      /** The level whose node is `parent`; with no parent, the level the hole stands in. */
      readonly level: SpineLevel;
      /**
       * The operation whose operand is missing; undefined for an empty side and
       * for an error covering no tile outside any group.
       */
      readonly parent: BinaryOpExpr | UnaryOpExpr | AssignmentExpr | undefined;
    }
  | {
      /** An opening parenthesis is the side's last tile; an error covering no tile stands directly inside it. */
      readonly kind: "emptyGroup";
      /** The group level of that parenthesis. */
      readonly level: SpineLevel;
    }
  | {
      /** The innermost open call ends with its own tile, a modifier, or a parameter word that has no value. */
      readonly kind: "callEnd";
      readonly call: OpenCall;
      /** That parameter word's argument when the call ends with one; undefined otherwise. */
      readonly word: (SlotExpr & { expr: ParameterExpr }) | undefined;
    }
  | {
      /**
       * A complete operand: a literal, variable, output or page tile, a field
       * access, or a parenthesized group with its closing parenthesis. No call
       * inside it is open.
       */
      readonly kind: "value";
      readonly level: SpineLevel;
      readonly expr: Expr;
    };

/** The right spine of a parsed side, from its root down to the append position. */
export interface AppendSpine {
  /** The parse contexts on the spine, outermost first; the first is the root level. */
  readonly levels: ReadonlyList<SpineLevel>;
  /** The calls open at the append position, outermost first and innermost last. */
  readonly calls: ReadonlyList<OpenCall>;
  readonly leaf: SpineLeaf;
  /** Index into `levels` of the innermost `group` level, or -1 when there is none. */
  readonly groupBarrier: number;
}

/**
 * The level `operand` opens as the right operand of the infix operator, the
 * value of the assignment, or the operand of the prefix operator `parent`,
 * inside a level of mode `mode`. Its floor is the operator's precedence plus
 * one for a right operand, and the operator's precedence otherwise.
 */
export function operandLevel(
  parent: BinaryOpExpr | AssignmentExpr | UnaryOpExpr,
  operand: Expr,
  mode: ValueMode
): SpineLevel {
  const precedence = parent.operator.op.parse.precedence;
  if (parent.kind === "binaryOp") {
    return { kind: "rightOperand", node: operand, mode, minPrecedence: rightOperandFloor(precedence) };
  }
  if (parent.kind === "assignment") return { kind: "assignedValue", node: operand, mode, minPrecedence: precedence };
  return { kind: "prefixOperand", node: operand, mode, minPrecedence: precedence };
}

/**
 * The floor of the right operand of an infix operator of `precedence` other
 * than assignment: an operator of the same or a lower precedence appended
 * after that operand binds outside it, to the whole operator expression.
 */
export function rightOperandFloor(precedence: number): number {
  return precedence + 1;
}

/**
 * Whether `operator`, an infix operator appended after the node of `level`,
 * binds at that level: the level is no `statementRoot`, the operator's
 * precedence reaches the level's floor, and the level's mode takes it (see
 * `isArithmeticOperator`).
 */
export function levelTakesOperator(level: SpineLevel, operator: BrainTileOperatorDef): boolean {
  if (level.kind === "statementRoot") return false;
  if (operator.op.parse.precedence < level.minPrecedence) return false;
  return level.mode === "expression" || isArithmeticOperator(operator.op.id);
}

/** The open call `call` ending the node of the level `enclosing`. */
export function openCallAt(call: CallExpr, enclosing: SpineLevel): OpenCall {
  return { call, enclosing, argValueMode: call.kind === "actuator" ? "expression" : "arithmetic" };
}

/**
 * The level `value`, a bare value or a parameter's value of the open call
 * `call`, opens; with `turnedAwayAt`, a bare value whose tiles start at that
 * index that an anonymous argument's tier turned away, held in no argument of
 * `call` (see `SpineLevel.turnedAwayAt`).
 */
export function argumentValueLevel(call: OpenCall, value: Expr, turnedAwayAt?: number): SpineLevel {
  const level: SpineLevel = {
    kind: "argumentValue",
    node: value,
    mode: call.argValueMode,
    minPrecedence: 0,
    owner: call,
  };
  return turnedAwayAt !== undefined ? { ...level, turnedAwayAt } : level;
}

/** The tiles `expr` covers: its span, or no tile at `at` for an empty expression. */
function extentOf(expr: Expr, at: number): Span {
  if (expr.kind === "empty") return { from: at, to: at };
  return expr.span;
}

/**
 * Whether `expr`, an operand whose tiles would start at `at`, is missing: the
 * parser found no tile for it and recorded an error covering no tile there.
 */
function isMissingOperand(expr: Expr, at: number): boolean {
  if (expr.kind !== "errorExpr") return false;
  const span = extentOf(expr, at);
  return span.from === at && span.to === at;
}

/**
 * Index of the infix operator tile of `node`, whose left operand is `left`.
 * The parenthesized groups directly around `left` all stand before the
 * operator, so they are closed and their closing parentheses match the opening
 * ones between the start of `node` and the start of `left`.
 */
function infixOperatorAt(node: BinaryOpExpr | AssignmentExpr, left: Expr): number {
  const leftSpan = extentOf(left, node.span.from);
  return leftSpan.to + (leftSpan.from - node.span.from);
}

/**
 * Whether `root`, a side's first expression, is an actuator call at the head
 * of the side, outside any parenthesized group, or a trailing chain, whose
 * root is its last shaper (`isChainShaper`).
 */
function isStatementCall(root: Expr): boolean {
  return root.parenGroup === undefined && (root.kind === "actuator" || isChainShaper(root));
}

/** The argument of `call` that starts at the largest tile index, or undefined when it has none. */
function lastArgument(call: CallExpr): SlotExpr | undefined {
  let last: SlotExpr | undefined;
  const consider = (args: ReadonlyList<SlotExpr>) => {
    for (let i = 0; i < args.size(); i++) {
      const arg = args.get(i);
      if (last === undefined || arg.at > last.at) last = arg;
    }
  };
  consider(call.anons);
  consider(call.parameters);
  consider(call.modifiers);
  return last;
}

/**
 * Walks the right spine of `root`, a side's first expression parsed from tile
 * 0, to the end of its tiles and the closing parentheses of the groups holding
 * it: each node passed adds the levels it opens and records each call as open,
 * up to a {@link SpineLeaf}. The root level is `statementRoot` for an actuator
 * call outside any group and for a trailing chain, else `expressionRoot`; the
 * innermost `group` level is the group barrier; groups directly around a closed
 * `root` count as closed. An error node reached is a missing operand: call it
 * for a `root` whose right spine holds none covering a tile outside a closed
 * group. With `turnedAway`, the walk goes on from the innermost open call into
 * the value that surplus holds (`SpineLevel.turnedAwayAt`).
 */
export function buildAppendSpine(root: Expr, turnedAway?: ErrorExpr): AppendSpine {
  const levels = List.empty<SpineLevel>();
  const calls = List.empty<OpenCall>();
  let groupBarrier = -1;
  let level: SpineLevel = {
    kind: isStatementCall(root) ? "statementRoot" : "expressionRoot",
    node: root,
    mode: "expression",
    minPrecedence: 0,
  };
  levels.push(level);
  const enter = (inner: SpineLevel) => {
    levels.push(inner);
    level = inner;
    if (inner.kind === "group") groupBarrier = levels.size() - 1;
  };
  const finish = (leaf: SpineLeaf): AppendSpine => ({ levels, calls, leaf, groupBarrier });

  // Walk from `start`, the node of the current level whose tiles, its groups'
  // opening parentheses included, start at `startAt`, to the leaf before `appendAt`.
  const walk = (start: Expr, startAt: number, appendAt: number): AppendSpine => {
    let node = start;
    // Index where the tiles of `node`'s operand position start, its groups' opening parentheses included.
    let operandAt = startAt;
    while (true) {
      const span = extentOf(node, operandAt);
      // The groups opened between `operandAt` and the node's first tile hold the
      // node: the innermost `closes` of them are closed, one per closing
      // parenthesis after the node; each other one adds a group level, outermost first.
      const opens = span.from - operandAt;
      const closes = appendAt - span.to;
      for (let i = closes; i < opens; i++) {
        enter({ kind: "group", node, mode: "expression", minPrecedence: 0 });
      }
      // A node held by a closed group is a value; no call inside it is open.
      if (closes > 0) return finish({ kind: "value", level, expr: node });

      switch (node.kind) {
        case "empty":
          return finish({ kind: "hole", level, parent: undefined });
        case "errorExpr":
          // The missing operand: an empty group directly inside an unclosed
          // group, and a parentless hole elsewhere.
          return finish(opens > 0 ? { kind: "emptyGroup", level } : { kind: "hole", level, parent: undefined });
        case "binaryOp":
        case "assignment": {
          // A missing right operand is a hole; operand levels keep the enclosing
          // level's mode (see `operandLevel`).
          const right = node.kind === "binaryOp" ? node.right : node.value;
          const rightAt = infixOperatorAt(node, node.kind === "binaryOp" ? node.left : node.target) + 1;
          if (isMissingOperand(right, rightAt)) return finish({ kind: "hole", level, parent: node });
          enter(operandLevel(node, right, level.mode));
          node = right;
          operandAt = rightAt;
          break;
        }
        case "unaryOp": {
          // A missing operand is a hole; prefix operators nest to any depth.
          const operandStart = span.from + 1;
          if (isMissingOperand(node.operand, operandStart)) return finish({ kind: "hole", level, parent: node });
          enter(operandLevel(node, node.operand, level.mode));
          node = node.operand;
          operandAt = operandStart;
          break;
        }
        case "sensor":
        case "actuator":
        case "shaper": {
          // The call is open; a shaper's signal stands before its call, off the
          // spine. With no argument, a modifier, or a parameter word without a
          // value last, the call ends the spine; a bare value or a parameter's
          // value last adds an argument value level the call owns.
          const call = openCallAt(node, level);
          calls.push(call);
          const last = lastArgument(node);
          if (last === undefined || last.expr.kind === "modifier")
            return finish({ kind: "callEnd", call, word: undefined });
          let value: Expr = last.expr;
          operandAt = last.at;
          if (last.expr.kind === "parameter") {
            if (last.expr.value === undefined) {
              return finish({ kind: "callEnd", call, word: { slotId: last.slotId, at: last.at, expr: last.expr } });
            }
            value = last.expr.value;
            operandAt = last.at + 1;
          }
          enter(argumentValueLevel(call, value));
          node = value;
          break;
        }
        default:
          // A field access, literal, variable, output or page tile.
          return finish({ kind: "value", level, expr: node });
      }
    }
  };

  const rootSpine =
    root.parenGroup === "closed" ? finish({ kind: "value", level, expr: root }) : walk(root, 0, extentOf(root, 0).to);
  const held = turnedAway?.expr;
  const owner = calls.size() > 0 ? calls.get(calls.size() - 1) : undefined;
  if (turnedAway === undefined || held === undefined || owner === undefined) return rootSpine;
  // The levels inside the owner's last value give way to the held value.
  while (levels.get(levels.size() - 1) !== owner.enclosing) levels.pop();
  groupBarrier = -1;
  for (let i = 0; i < levels.size(); i++) {
    if (levels.get(i).kind === "group") groupBarrier = i;
  }
  level = owner.enclosing;
  enter(argumentValueLevel(owner, held, turnedAway.span.from));
  return walk(held, turnedAway.span.from, turnedAway.span.to);
}

/**
 * The innermost level of `spine` at index `from` or outside it whose kind is
 * one of `kinds`, or undefined when there is none.
 */
export function enclosingLevel(
  spine: AppendSpine,
  from: number,
  kinds: ReadonlyList<SpineLevelKind>
): SpineLevel | undefined {
  for (let i = from; i >= 0; i--) {
    const level = spine.levels.get(i);
    if (kinds.contains(level.kind)) return level;
  }
  return undefined;
}

/**
 * The calls open at the append position that stand inside the innermost
 * unclosed group, innermost last: every open call when no group is open. A
 * tile appended there binds to one of these calls or to none: a call outside
 * the group takes no tile until the group closes.
 */
export function segmentCalls(spine: AppendSpine): ReadonlyList<OpenCall> {
  const inside = List.empty<OpenCall>();
  for (let i = 0; i < spine.calls.size(); i++) {
    const call = spine.calls.get(i);
    if (spine.levels.indexOf(call.enclosing) >= spine.groupBarrier) inside.push(call);
  }
  return inside.asReadonly();
}

/**
 * Where an infix operator appended at the position binds: `level` is the
 * level whose node becomes the operator's left operand, and `closes` lists
 * the open calls the operator ends on its way there, innermost first.
 */
export interface InfixBinding {
  readonly level: SpineLevel;
  readonly closes: ReadonlyList<OpenCall>;
}

/**
 * Where the parser binds `operator` appended at the position of `spine`, or
 * undefined when no level takes it: after a hole or an empty group, and when
 * the only level that would take it is a `statementRoot`. From
 * the leaf's level, or for a `callEnd` leaf from the innermost call's enclosing
 * level, the operator ending that call, the walk goes outward to the first
 * level whose floor the operator's precedence reaches and whose mode takes it
 * (see `isArithmeticOperator`); leaving an `argumentValue` level ends its
 * owner call.
 */
export function infixBinding(spine: AppendSpine, operator: BrainTileOperatorDef): InfixBinding | undefined {
  const leaf = spine.leaf;
  const closes = List.empty<OpenCall>();
  let from: number;
  if (leaf.kind === "value") {
    from = spine.levels.indexOf(leaf.level);
  } else if (leaf.kind === "callEnd") {
    closes.push(leaf.call);
    from = spine.levels.indexOf(leaf.call.enclosing);
  } else {
    return undefined;
  }
  for (let i = from; i >= 0; i--) {
    const level = spine.levels.get(i);
    if (level.kind === "statementRoot") return undefined;
    if (levelTakesOperator(level, operator)) return { level, closes: closes.asReadonly() };
    if (level.owner !== undefined) closes.push(level.owner);
  }
  return undefined;
}

/**
 * Core type definitions for the brain parser and AST.
 *
 * This module contains pure type definitions with no circular dependencies.
 * It forms the foundation layer that both ifaces.ts and implementation files can import.
 */

import type { Dict } from "../../platform/dict";
import type { List, ReadonlyList } from "../../platform/list";
import type { Conversion, OpOverload, TypeId } from "../../runtime";
import type {
  BrainTileAccessorDef,
  BrainTileActuatorDef,
  BrainTileLiteralDef,
  BrainTileModifierDef,
  BrainTileOperatorDef,
  BrainTileOutputDef,
  BrainTileParameterDef,
  BrainTileSensorDef,
  BrainTileShaperDef,
  BrainTileVariableDef,
} from "../tiles";
import type { DiagCode, DiagParams, ParseDiagCode } from "./diagnostics";

/**
 * Parse diagnostic with source location. Classify its severity with
 * `diagnosticSeverity(code)`.
 */
export interface ParseDiag {
  code: DiagCode;
  message: string;
  span: Span;
  /** Machine-readable values the diagnostic carries (see `DiagParams`); absent when it carries none. */
  params?: DiagParams;
}

/**
 * Complete parse result including both AST and diagnostics.
 *
 * Philosophy: We always return a result, even on errors. This allows:
 * - IDE features (autocomplete, hover) to work on partially-valid input
 * - Multiple errors to be reported in a single parse pass
 * - Incremental parsing where some regions have errors but others are valid
 */
export interface ParseResult {
  /**
   * The side's expressions. From `parseBrainTiles`: the side's expression (an
   * `empty` node for an empty side) and, when tiles remain after it, the
   * side's surplus, one error node holding nothing over those tiles to the end.
   */
  exprs: ReadonlyList<Expr>;
  /**
   * The parse diagnostics. One stands for each error node in `exprs` (see
   * `ErrorExpr`) and one for each incomplete call node (see
   * `SensorExpr.incomplete`); the others report problems no node stands for.
   * From `parseBrainTiles` they are in tile order: by span start, then span
   * end, then code.
   */
  diags: ReadonlyList<ParseDiag>;
  /** Next available node ID after parsing (for chaining multiple parse passes with unique IDs). */
  nextNodeId: number;
}

/**
 * Source location span using half-open interval [from, to).
 * This convention (inclusive start, exclusive end) simplifies span arithmetic:
 * - Empty spans are valid (from === to)
 * - Adjacent spans naturally compose (span1.to === span2.from)
 * - Span length is simply (to - from)
 */
export type Span = {
  from: number; // inclusive
  to: number; // exclusive
};

/**
 * Whether the parenthesized group holding an expression has been closed by a
 * closing paren tile (`"closed"`) or is still open at the end of the tile list
 * (`"unclosed"`).
 */
export type ParenGroupState = "closed" | "unclosed";

/**
 * The parenthesized-group markers every AST node carries. `parenGroup` is how
 * the group holding the node ended, absent when no group holds it; the
 * innermost group wins when groups nest directly around the same node.
 * `unclosedAtTile` is set when a group holding the node, alone or among groups
 * nested directly around it, has no closing parenthesis and ended at a tile
 * its expression does not take, before the end of the tiles: no tile placed
 * after them closes that group.
 */
export type ParenGrouped = {
  parenGroup?: ParenGroupState;
  unclosedAtTile?: true;
  /**
   * The tiles of each group directly around the node, innermost first: from its
   * opening parenthesis through its closing one, or through the last tile it
   * holds when it has none. Absent when no group holds the node. The node's own
   * `span` leaves these parentheses out.
   */
  groupSpans?: List<Span>;
};

/** A single arg slot bound to an expression, used by sensors/actuators/parameters. */
export type SlotExpr = {
  slotId: number;
  expr: Expr;
  /** Index, in the rule side's tiles, of the tile the argument starts at. */
  at: number;
};

/** AST node for a binary operator expression (e.g. `a + b`). */
export type BinaryOpExpr = {
  nodeId: number;
  kind: "binaryOp";
  operator: BrainTileOperatorDef;
  left: Expr;
  right: Expr;
  span: Span;
} & ParenGrouped;
/** AST node for a prefix/postfix unary operator expression (e.g. `-x`). */
export type UnaryOpExpr = {
  nodeId: number;
  kind: "unaryOp";
  operator: BrainTileOperatorDef;
  operand: Expr;
  span: Span;
} & ParenGrouped;
/** AST node for a literal value tile. */
export type LiteralExpr = {
  nodeId: number;
  kind: "literal";
  tileDef: BrainTileLiteralDef;
  span: Span;
} & ParenGrouped;
/** AST node for a variable read tile. */
export type VariableExpr = {
  nodeId: number;
  kind: "variable";
  tileDef: BrainTileVariableDef;
  span: Span;
} & ParenGrouped;
/** AST node for a sensor output value-tile (an inline read of a backing rule variable). */
export type OutputExpr = {
  nodeId: number;
  kind: "output";
  tileDef: BrainTileOutputDef;
  span: Span;
} & ParenGrouped;
/** AST node for an assignment to a variable or struct field. */
export type AssignmentExpr = {
  nodeId: number;
  kind: "assignment";
  /** The assignment operator tile. */
  operator: BrainTileOperatorDef;
  /**
   * The variable or field assigned, or an error node where the target is
   * itself a problem: such an assignment is not type-checked, has the failed
   * type, and compiles to its target's error node alone; the value is dropped.
   */
  target: VariableExpr | FieldAccessExpr | ErrorExpr;
  value: Expr;
  span: Span;
} & ParenGrouped;
/**
 * AST node for a named parameter passed to a sensor, actuator or shaper: its
 * word and the value after it. `value` is absent when the word is lone (no
 * value follows it), and `span` then covers the word alone.
 */
export type ParameterExpr = {
  nodeId: number;
  kind: "parameter";
  tileDef: BrainTileParameterDef;
  value?: Expr;
  span: Span;
} & ParenGrouped;
/** AST node for a modifier (flag/option) tile. */
export type ModifierExpr = {
  nodeId: number;
  kind: "modifier";
  tileDef: BrainTileModifierDef;
  span: Span;
} & ParenGrouped;
/** AST node for an actuator call: anonymous args, named parameters, and modifier flags. */
export type ActuatorExpr = {
  nodeId: number;
  kind: "actuator";
  tileDef: BrainTileActuatorDef;
  anons: List<SlotExpr>;
  parameters: List<SlotExpr>;
  modifiers: List<SlotExpr>;
  span: Span;
  /** Set when the call is incomplete; absent when it is complete (see `SensorExpr.incomplete`). */
  incomplete?: true;
} & ParenGrouped;
/** AST node for a sensor call: anonymous args, named parameters, and modifier flags. */
export type SensorExpr = {
  nodeId: number;
  kind: "sensor";
  tileDef: BrainTileSensorDef;
  anons: List<SlotExpr>;
  parameters: List<SlotExpr>;
  modifiers: List<SlotExpr>;
  span: Span;
  /**
   * Set when the call's arguments do not all match its spec: a required
   * argument unplaced, a repeat below its `min`, or, in an open-end parse, a
   * match kept at the end of the tiles (see `parseBrainTilesOpenEnd`); absent
   * when the call is complete. The parse result (`parseBrainTiles` and
   * `parseBrainTilesOpenEnd`) reports `ActionCallParseFailure` over the call's
   * span for each such node. A lone parameter word is a problem of its own and
   * does not set it.
   */
  incomplete?: true;
} & ParenGrouped;
/**
 * AST node for a shaper call: the shaper reads `signal`, the expression
 * before it, and takes its own arguments as a call does. A bit-producing
 * shaper is a link of a side's trailing chain (see `isChainShaper`); a
 * value-producing one reads the operand directly before it. `span` covers the
 * signal, its group's opening parenthesis included, and the call; `callSpan`
 * covers the call alone, from the shaper's tile to its last argument.
 * `incomplete` is as for `SensorExpr`, and its diagnostic spans `callSpan`.
 */
export type ShaperExpr = {
  nodeId: number;
  kind: "shaper";
  tileDef: BrainTileShaperDef;
  signal: Expr;
  anons: List<SlotExpr>;
  parameters: List<SlotExpr>;
  modifiers: List<SlotExpr>;
  span: Span;
  callSpan: Span;
  incomplete?: true;
} & ParenGrouped;
/** An action call node: a sensor's, an actuator's or a shaper's call. */
export type CallExpr = SensorExpr | ActuatorExpr | ShaperExpr;
/** The tiles of `call`'s own call: its tile through its last argument, a shaper's signal left out. */
export function callSpanOf(call: CallExpr): Span {
  return call.kind === "shaper" ? call.callSpan : call.span;
}
/** Whether `expr` is a link of a trailing chain: a shaper node whose shaper produces a bit, and so reads one. */
export function isChainShaper(expr: Expr): expr is ShaperExpr {
  return expr.kind === "shaper" && expr.tileDef.signature.produces === "bit";
}
/** AST node for a field access on a struct expression (e.g. `obj.field`). */
export type FieldAccessExpr = {
  nodeId: number;
  kind: "fieldAccess";
  object: Expr;
  accessor: BrainTileAccessorDef;
  span: Span;
} & ParenGrouped;
/** AST node representing an intentionally empty input slot. */
export type EmptyExpr = { nodeId: number; kind: "empty" } & ParenGrouped;
/**
 * AST node representing a parse error. The node is its parse diagnostic:
 * `parseBrainTiles` reports one diagnostic with its `code`, `message`, `span`
 * and `params` for each error node in the tree, and none for a node it left
 * out of the tree.
 */
export type ErrorExpr = {
  nodeId: number;
  kind: "errorExpr";
  /**
   * The expression the problem is about, when the parser parsed one. A stray
   * tile's node in operand position holds the operand that directly follows
   * it, when one does, and the expression goes on over the node; the node of
   * a group's surplus holds the group's expression; the node of a side's
   * surplus marked `turnedAway` holds the value its tier turned away.
   */
  expr?: Expr;
  /**
   * Set on the side's surplus node of an open-end parse (see
   * `parseBrainTilesOpenEnd`) when the surplus starts with a bare value an
   * anonymous argument's tier turned away and that value runs to the end of
   * the tiles: `expr` holds it, and `span.from` is where its tiles start, its
   * groups' opening parentheses included. The node reports its own diagnostic
   * alone, as with the end closed. Absent otherwise.
   */
  turnedAway?: true;
  /**
   * An expression parsed after `expr` that belongs to the same problem: the
   * value of an assignment whose target takes no assignment.
   */
  trailing?: Expr;
  code: ParseDiagCode;
  message: string;
  span: Span;
  /** Machine-readable values the diagnostic carries (see `DiagParams`); absent when it carries none. */
  params?: DiagParams;
} & ParenGrouped;

/**
 * Expression AST discriminated union representing all parseable brain tile constructs.
 *
 * Design notes:
 * - Uses discriminated union (not classes) for cross-platform serialization and pattern matching
 * - Every variant except 'empty' includes a span for precise source mapping
 * - Sensors and actuators share structure but are kept distinct for type safety
 * - Anonymous args vs named parameters vs modifiers are segregated to enforce grammar rules
 * - 'errorExpr' can wrap partial expressions, allowing recovery and continued parsing
 */
export type Expr =
  | BinaryOpExpr
  | UnaryOpExpr
  | LiteralExpr
  | VariableExpr
  | OutputExpr
  | AssignmentExpr
  | ParameterExpr
  | ModifierExpr
  | ActuatorExpr
  | SensorExpr
  | ShaperExpr
  | FieldAccessExpr
  | EmptyExpr
  | ErrorExpr;

/**
 * Visitor interface for traversing and transforming Expr trees.
 * Each method corresponds to a specific Expr variant and receives a strongly-typed Expr object.
 *
 * The visitor pattern decouples AST traversal from AST structure, enabling:
 * - Multiple backends (VM interpreter, code generator, optimizer) without modifying AST
 * - Type-safe exhaustive handling of all Expr variants via acceptExprVisitor
 * - Composable transformations (e.g., visitors that wrap other visitors)
 * - Strong typing ensures all fields are accessible in each visitor method
 */
export interface ExprVisitor<T> {
  visitBinaryOp(expr: BinaryOpExpr): T;
  visitUnaryOp(expr: UnaryOpExpr): T;
  visitLiteral(expr: LiteralExpr): T;
  visitVariable(expr: VariableExpr): T;
  visitOutput(expr: OutputExpr): T;
  visitAssignment(expr: AssignmentExpr): T;
  visitParameter(expr: ParameterExpr): T;
  visitModifier(expr: ModifierExpr): T;
  visitActuator(expr: ActuatorExpr): T;
  visitSensor(expr: SensorExpr): T;
  visitShaper(expr: ShaperExpr): T;
  visitFieldAccess(expr: FieldAccessExpr): T;
  visitEmpty(expr: EmptyExpr): T;
  visitError(expr: ErrorExpr): T;
}

/**
 * Accept a visitor and dispatch to the appropriate visit method based on the Expr kind.
 *
 * This function centralizes the type discrimination logic, ensuring:
 * - Exhaustive handling (TypeScript enforces all cases)
 * - Consistent visitor invocation across all consumers
 * - Single point of modification if Expr variants change
 */
export function acceptExprVisitor<T>(expr: Expr, visitor: ExprVisitor<T>): T {
  switch (expr.kind) {
    case "binaryOp":
      return visitor.visitBinaryOp(expr);
    case "unaryOp":
      return visitor.visitUnaryOp(expr);
    case "literal":
      return visitor.visitLiteral(expr);
    case "variable":
      return visitor.visitVariable(expr);
    case "output":
      return visitor.visitOutput(expr);
    case "assignment":
      return visitor.visitAssignment(expr);
    case "parameter":
      return visitor.visitParameter(expr);
    case "modifier":
      return visitor.visitModifier(expr);
    case "actuator":
      return visitor.visitActuator(expr);
    case "sensor":
      return visitor.visitSensor(expr);
    case "shaper":
      return visitor.visitShaper(expr);
    case "fieldAccess":
      return visitor.visitFieldAccess(expr);
    case "empty":
      return visitor.visitEmpty(expr);
    case "errorExpr":
      return visitor.visitError(expr);
  }
}

/** Per-node type information: inferred type, expected type, and optional overload/conversion bindings. */
export type TypeInfo = {
  inferred: TypeId;
  expected: TypeId;
  isLVal?: boolean;
  overload?: OpOverload;
  conversion?: Conversion;
  /**
   * For a field-access node, the numeric id of the accessed field, resolved
   * during inference against the OBJECT's concrete struct type. Undefined when
   * the object is not a concrete struct with that field; the emitter then reads
   * the field with no guard on the object.
   */
  fieldId?: number;
  /**
   * True when the node has the failed type (see `kFailedType`): its problem,
   * or one in an operand or value it absorbs, is reported. `inferred` then
   * holds the unknown type for an error node or an operator, and its value's
   * inferred type for an assignment or a parameter word. Absent otherwise.
   */
  failed?: true;
};

/**
 * Type-checking diagnostic attached to a specific AST node. Classify its
 * severity with `diagnosticSeverity(code)`.
 */
export type TypeInfoDiag = {
  code: DiagCode;
  nodeId: number;
  message: string;
  /** Machine-readable values the diagnostic carries (see `DiagParams`); absent when it carries none. */
  params?: DiagParams;
};

/** Map from AST `nodeId` to its {@link TypeInfo}. */
export type TypeEnv = Dict<number, TypeInfo>;

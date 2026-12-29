/**
 * Brain tile parser - converts sequences of brain tiles into an expression AST.
 *
 * This parser implements a Pratt parser (top-down operator precedence) for expressions,
 * combined with a grammar-based parser for sensor/actuator call specifications.
 */

import type { Localizer } from "../../localization/localizer";
import { Dict } from "../../platform/dict";
import { Error } from "../../platform/error";
import { List, type ReadonlyList } from "../../platform/list";
import { StringUtils as SU } from "../../platform/string";
import { UniqueSet } from "../../platform/uniqueset";
import {
  anonymousArgsWithin,
  type BrainActionCallArgSpec,
  type BrainActionCallSpec,
  CoreOpId,
  CoreTypeIds,
  CoreTypeNames,
  type IConversionRegistry,
  type ITypeRegistry,
  isDeclaredArgSlot,
  MAX_COERCION_PATH_LENGTH,
  type TypeId,
} from "../../runtime";
import {
  type BrainTileKind,
  CoreControlFlowId,
  type IBrainTileDef,
  type ITileCatalog,
  isHeadOnlyTileDef,
  parseTileId,
  precedingSiblingConsumerEligible,
  RuleSide,
  RuleTriggerMode,
} from "../interfaces";
import {
  type BrainTileAccessorDef,
  type BrainTileActuatorDef,
  type BrainTileControlFlowDef,
  type BrainTileLiteralDef,
  type BrainTileModifierDef,
  type BrainTileOperatorDef,
  type BrainTileOutputDef,
  BrainTilePageDef,
  type BrainTileParameterDef,
  type BrainTileSensorDef,
  type BrainTileShaperDef,
  type BrainTileVariableDef,
  tileLabel,
} from "../tiles";
import { type DiagParams, ParseDiagCode } from "./diagnostics";
import { mapExprs } from "./expr-mapper";
import { isLValue } from "./lvalue";
import { missingCapabilities, missingOutput, type ProviderScope, providersSeenAt } from "./provider-scope";
import type {
  ActuatorExpr,
  CallExpr,
  ErrorExpr,
  Expr,
  FieldAccessExpr,
  ParenGroupState,
  ParseDiag,
  ParseResult,
  SensorExpr,
  SlotExpr,
  Span,
  VariableExpr,
} from "./types";
import { callSpanOf } from "./types";
import { fitValueToTarget, takesEveryValue, valueTypeOf } from "./value-type";

/**
 * Record on `expr` that a parenthesized group over the tiles `span`, its
 * parentheses included, holds it, and how that group ended. Call it for the
 * innermost of directly nested groups first: `parenGroup` keeps that group's
 * state, and `groupSpans` lists every group in the order of the calls.
 */
function markParenGroup(expr: Expr, state: ParenGroupState, span: Span): void {
  if (expr.parenGroup === undefined) expr.parenGroup = state;
  if (expr.groupSpans === undefined) expr.groupSpans = List.empty<Span>();
  expr.groupSpans.push(span);
}

/** The parse diagnostic an error node stands for (see `ErrorExpr`). */
type ErrorExprDiag = ParseDiag & { code: ParseDiagCode };

/**
 * Build error node `nodeId` for `diag`, holding `expr`, the expression the
 * problem is about, and `trailing`, an expression parsed after it that belongs
 * to the same problem, when given. Every error node of a parse is built here.
 */
function mkErrorExpr(nodeId: number, diag: ErrorExprDiag, expr?: Expr, trailing?: Expr): ErrorExpr {
  const node: ErrorExpr = {
    nodeId,
    kind: "errorExpr",
    code: diag.code,
    message: diag.message,
    span: diag.span,
  };
  if (diag.params !== undefined) node.params = diag.params;
  if (expr !== undefined) node.expr = expr;
  if (trailing !== undefined) node.trailing = trailing;
  return node;
}

/** Whether diagnostic `a` comes after `b` in tile order: by span start, then span end, then code. */
function followsInTileOrder(a: ParseDiag, b: ParseDiag): boolean {
  if (a.span.from !== b.span.from) return a.span.from > b.span.from;
  if (a.span.to !== b.span.to) return a.span.to > b.span.to;
  return a.code > b.code;
}

/** Insert `diag` into `diags`, a list in tile order, after every diagnostic it does not precede. */
function insertInTileOrder(diags: List<ParseDiag>, diag: ParseDiag): void {
  let at = diags.size();
  while (at > 0 && followsInTileOrder(diags.get(at - 1), diag)) at--;
  diags.insert(at, diag);
}

/**
 * The diagnostic an incomplete call node stands for (see `SensorExpr.incomplete`),
 * over the call's own tiles (`callSpanOf`).
 */
function incompleteCallDiag(call: CallExpr): ParseDiag {
  return {
    code: ParseDiagCode.ActionCallParseFailure,
    message: "Failed to parse action call - required arguments missing or invalid",
    span: callSpanOf(call),
    params: { tileId: call.tileDef.tileId, tileKind: call.tileDef.kind },
  };
}

/**
 * Insert into `diags`, a list in tile order, the diagnostic of each error node
 * and each incomplete call node in `expr`, in tree order: a node before the
 * nodes inside it.
 */
function addErrorNodeDiags(expr: Expr, diags: List<ParseDiag>): void {
  switch (expr.kind) {
    case "errorExpr": {
      const diag: ParseDiag = { code: expr.code, message: expr.message, span: expr.span };
      if (expr.params !== undefined) diag.params = expr.params;
      insertInTileOrder(diags, diag);
      // A surplus holding a turned-away value is one problem, the node's own.
      if (expr.expr !== undefined && expr.turnedAway !== true) addErrorNodeDiags(expr.expr, diags);
      if (expr.trailing !== undefined) addErrorNodeDiags(expr.trailing, diags);
      return;
    }
    case "binaryOp":
      addErrorNodeDiags(expr.left, diags);
      addErrorNodeDiags(expr.right, diags);
      return;
    case "unaryOp":
      addErrorNodeDiags(expr.operand, diags);
      return;
    case "assignment":
      addErrorNodeDiags(expr.target, diags);
      addErrorNodeDiags(expr.value, diags);
      return;
    case "parameter":
      if (expr.value !== undefined) addErrorNodeDiags(expr.value, diags);
      return;
    case "fieldAccess":
      addErrorNodeDiags(expr.object, diags);
      return;
    case "shaper":
    case "sensor":
    case "actuator":
      if (expr.incomplete) insertInTileOrder(diags, incompleteCallDiag(expr));
      if (expr.kind === "shaper") addErrorNodeDiags(expr.signal, diags);
      for (const slots of [expr.anons, expr.parameters, expr.modifiers]) {
        for (let s = 0; s < slots.size(); s++) addErrorNodeDiags(slots.get(s).expr, diags);
      }
      return;
    case "literal":
    case "variable":
    case "output":
    case "modifier":
    case "empty":
      return;
    default: {
      const _exhaustive: never = expr;
      return;
    }
  }
}

/**
 * Build the diagnostic message and params for an assignment whose target is a
 * writable field hanging off a read-only base. Names the specific read-only
 * element in the access chain: a read-only field, a sensor whose result is
 * read-only, an output whose value is read-only, or a literal under a field
 * that is not routed. `params` is undefined when the chain bottoms out at none
 * of these.
 */
function describeReadOnlyResultAssignment(
  target: FieldAccessExpr,
  localizer: Localizer
): {
  message: string;
  params?: DiagParams;
} {
  let cur: Expr = target.object;
  while (cur.kind === "fieldAccess") {
    if (cur.accessor.readOnly) {
      const field = tileLabel(cur.accessor, localizer);
      return {
        message: `Cannot assign to a field of read-only field "${field}"`,
        params: { fieldName: cur.accessor.fieldName, fieldLabel: field },
      };
    }
    cur = cur.object;
  }
  if (cur.kind === "sensor") {
    const sensorLabel = tileLabel(cur.tileDef, localizer);
    return {
      message: `Cannot assign to a field of "${sensorLabel}" because its result is read-only`,
      params: { tileId: cur.tileDef.tileId, tileLabel: sensorLabel },
    };
  }
  if (cur.kind === "output") {
    const outputLabel = tileLabel(cur.tileDef, localizer);
    return {
      message: `Cannot assign to a field of "${outputLabel}" because its value is read-only`,
      params: { tileId: cur.tileDef.tileId, tileLabel: outputLabel },
    };
  }
  if (cur.kind === "literal") {
    const literalLabel = tileLabel(cur.tileDef, localizer);
    return {
      message: `Cannot assign to a field of "${literalLabel}" because it is a fixed value`,
      params: { tileId: cur.tileDef.tileId, tileLabel: literalLabel },
    };
  }
  return { message: `Cannot assign to a field of a read-only value` };
}

/**
 * Which infix operators extend a value being parsed.
 * - `expression`: every infix operator, comparisons, logic and assignment included.
 * - `arithmetic`: add, subtract, multiply, divide and modulo only. Any other
 *   operator tile ends the value and is left unconsumed.
 */
export type ValueMode = "expression" | "arithmetic";

/**
 * Whether `opId` names an arithmetic operator: add, subtract, multiply, divide
 * or modulo. These are the operators that extend an argument value of a sensor
 * call; every other infix operator outside a parenthesized group ends that
 * value.
 */
export function isArithmeticOperator(opId: string): boolean {
  return (
    opId === CoreOpId.Add ||
    opId === CoreOpId.Subtract ||
    opId === CoreOpId.Multiply ||
    opId === CoreOpId.Divide ||
    opId === CoreOpId.Modulo
  );
}

/**
 * Parsing options that control recursive descent behavior.
 * These are threaded through recursive calls to handle context-sensitive parsing.
 */
type ParseOpts = {
  /**
   * Whether `nextTok` ends the enclosing context for good: the end of the side,
   * or the closing parenthesis of an enclosing group. Every expression and every
   * call nested in that context ends there, whatever its grammar would accept.
   * Any other tile ends an expression or a call only when its grammar, the
   * minimum precedence, or the value mode does not let it take the tile.
   */
  stop: (nextTok: IBrainTileDef | undefined) => boolean;
  /** Minimum precedence for operators to consume (enables Pratt parsing) */
  minOperatorPrecedence: number;
  /**
   * Which infix operators extend the value being parsed. An argument value takes
   * the mode of its call (see `ActionCallContext.argValueMode`), the operands
   * inside a value keep the value's mode, and a parenthesized group and the
   * side's own expression are `expression`.
   */
  valueMode: ValueMode;
  /**
   * When true, the expression being parsed lies inside an argument value: a
   * bare value or a parameter's value, the operands and parenthesized groups
   * inside it, and the calls nested there with their own argument values. An
   * assignment operator here reports `AssignmentInArgumentValue`.
   */
  inArgumentValue?: boolean;
  /**
   * When true, the expression being parsed lies in an argument value and in
   * no group that closes inside it: the value itself, the operands inside it,
   * and groups with no matching closing parenthesis. A parameter word or a
   * modifier at an operand position here, that a call tile before it in the
   * same group names, is not consumed: the operand is missing, and the word is
   * left to the calls (see `leavesWord`). Every argument value starts with it
   * set, and a group with a matching closing parenthesis clears it.
   */
  leavesArgumentWords?: boolean;
  /**
   * The layout of the outermost choice whose options are being parsed or
   * continued (see `parseChoiceSpec`, `continueWithin`): an anonymous argument
   * there takes a bare value only when it lies in the value's tier among that
   * choice's anonymous arguments (see `tierTakes`).
   */
  tierChoice?: SpecLayout;
  /**
   * When true, the spec being parsed lies in a bag item and outside every
   * repetition: a repeat here does not check its `min` (see `boundsHold`).
   * Set by parseBagSpec, cleared for each repetition of a repeat.
   */
  inBagItem?: boolean;
};

/**
 * One parse of an argument value that a side remembers (see `parseArgValue`):
 * the `stop` and `valueMode` it was parsed under, the value, the tile index
 * where it ended, the diagnostics it reported that no node stands for, in
 * order (undefined when it reported none; the diagnostics of the value's
 * error nodes and incomplete call nodes are not among them), the parse
 * remembered at the same tile under another `stop` or `valueMode`, if any,
 * the value's type once `typed` (see `typeArgValue`), and whether an
 * anonymous argument's tier turned the value away at least once in the parse
 * (`turnedAway`, see `parseArgSpec`).
 */
type ArgValueParse = {
  stop: ParseOpts["stop"];
  valueMode: ValueMode;
  expr: Expr;
  end: number;
  diags: List<ParseDiag> | undefined;
  other: ArgValueParse | undefined;
  typed: boolean;
  typeId: TypeId | undefined;
  turnedAway: boolean;
};

/**
 * NUD (Null Denotation) handler - parses a token in prefix position.
 * Part of Pratt parsing terminology: NUD handles tokens that start expressions,
 * while LED (Left Denotation, not explicitly named here) handles infix operators.
 */
type NudHandler = (tok: IBrainTileDef, startPos: number, opts: ParseOpts) => Expr;

/**
 * Context for parsing action call arguments.
 * Packages all the mutable state needed during call spec parsing.
 */
type ActionCallContext = {
  /** Accumulated anonymous arguments */
  anons: List<SlotExpr>;
  /** Accumulated named parameters */
  parameters: List<SlotExpr>;
  /** Accumulated modifiers */
  modifiers: List<SlotExpr>;
  /** Lookup map from argSpec reference to slot ID */
  argSpecToSlotId: Dict<BrainActionCallArgSpec, number>;
  /** The mode of the call's argument values: `arithmetic` for a sensor or a shaper, `expression` for an actuator. */
  argValueMode: ValueMode;
  /** The call's per-node match record, shared by every context of one call. */
  state: SpecMatchState;
};

/**
 * How `tryParseWithBacktrack` runs a spec. `match` counts the attempt when it
 * consumed a tile; `bounded` also needs the repeats inside to satisfy their
 * `min` (see `boundsHold`); `matchOrEmpty` counts any successful parse;
 * `repetition` parses one repetition of a repeat's item afresh and needs its
 * bounds to hold; `continuation` continues an earlier match (see
 * `continueCallSpec`) and counts when it consumed a tile.
 */
type AttemptKind = "match" | "bounded" | "matchOrEmpty" | "repetition" | "continuation";

/** One journaled write to a {@link SpecMatchState}: the store value or the recorded name it replaced. */
type SpecMatchJournalEntry =
  | { kind: "value"; store: Dict<number, number>; id: number; prev: number | undefined }
  | { kind: "name"; id: number; prev: string | undefined };

/**
 * The shape of one spec node, computed once per call: its node count, its
 * children's preorder offsets from it, whether a `repeat` lies inside it,
 * whether a `repeat` with a `min` above 0 does, and for a choice the types of
 * the anonymous arguments inside it (undefined for any other node).
 */
type SpecLayout = {
  size: number;
  offsets: number[];
  hasRepeat: boolean;
  hasMin: boolean;
  choiceTypes: ChoiceTypes | undefined;
};

/**
 * The types the anonymous arguments inside a choice take, at any depth:
 * `names`, each type name once (see `anonTypeName`) in declaration order;
 * `acceptsAll`, whether one of them accepts every type; and, filled by the
 * parser on first use, `targets`, the types of the arguments at parse as
 * `anonymousArgTypeAtParse` gives them, each type once (the `any` type for an
 * argument that accepts every type; a name that resolves to no type is left
 * out), and `tiers`, the tier of each value type asked.
 */
type ChoiceTypes = {
  names: string[];
  acceptsAll: boolean;
  targets: TypeId[] | undefined;
  tiers: Dict<TypeId, ChoiceTier> | undefined;
};

/**
 * The tier of a bare value's type among the anonymous arguments of a choice
 * (see `docs/devs/call-spec-matching.md`, "Typed Bare Values"): `exact` when
 * an argument accepts the type, else `converted` when a registered conversion
 * reaches the type of an argument, with those types, else `any`.
 */
type ChoiceTier = { kind: "exact" | "converted" | "any"; converted: TypeId[] };

/**
 * The `any` tier: every anonymous argument of the choice, for a value with no
 * type or one neither the exact nor the converted tier holds.
 */
const kAnyTier: ChoiceTier = { kind: "any", converted: [] };

/**
 * The record a call's spec matching keeps, shared by every context of the
 * call. A spec node occurrence is named by its preorder index in the call spec
 * tree, the root being 0 (see `childId`). Per occurrence it holds the value
 * the match recorded, whether a bag item had its first match, and where a bag
 * item's last match ended, and the name of a named spec occurrence that
 * consumed a tile; per call, the lone words it took that no tile can give a
 * value (`addStrandedWord`). Every write is journaled: `undo(mark())`
 * restores the record as it was at the mark. The rules it serves are in
 * `docs/devs/call-spec-matching.md`.
 */
class SpecMatchState {
  private readonly values = new Dict<number, number>();
  private readonly firstMatches = new Dict<number, number>();
  private readonly ends = new Dict<number, number>();
  private readonly names = new Dict<number, string>();
  private readonly stranded = new Dict<number, number>();
  private readonly journal = List.empty<SpecMatchJournalEntry>();
  private readonly layouts = new Dict<BrainActionCallSpec, SpecLayout>();
  /**
   * Whether an attempt of the call was kept at the open end (see
   * `tryParseWithBacktrack`). Not journaled: a kept attempt leaves the parser
   * at the end of the tiles with no stranded word in the call, so every
   * attempt of the call around it ends there too, past its start, with none
   * added, and counts or is kept; no step of the call undoes it.
   */
  keptAtEnd = false;

  /** The value recorded for occurrence `id`, or undefined when it has none. */
  get(id: number): number | undefined {
    return this.values.get(id);
  }

  /** Record `value` for occurrence `id`. */
  set(id: number, value: number): void {
    this.write(this.values, id, value);
  }

  /** Whether the bag item occurrence `id` has had its first match. */
  isFirstMatched(id: number): boolean {
    return this.firstMatches.has(id);
  }

  /** Record that the bag item occurrence `id` has had its first match. */
  setFirstMatched(id: number): void {
    this.write(this.firstMatches, id, 1);
  }

  /** The tile index where the last match of bag item occurrence `id` ended, or undefined. */
  endOf(id: number): number | undefined {
    return this.ends.get(id);
  }

  /** Record that the last match of bag item occurrence `id` ended at tile index `pos`. */
  setEnd(id: number, pos: number): void {
    this.write(this.ends, id, pos);
  }

  /**
   * Record that the call took, at tile index `at`, a lone word of a parameter
   * without `optionalValue` that a tile follows: no tile placed later gives it
   * its value.
   */
  addStrandedWord(at: number): void {
    this.write(this.stranded, at, 1);
  }

  /** Whether the call holds a lone word `addStrandedWord` recorded. */
  holdsStrandedWord(): boolean {
    return !this.stranded.isEmpty();
  }

  /** Whether the record holds the name `name` at some occurrence. */
  hasName(name: string): boolean {
    let found = false;
    this.names.forEach((recorded) => {
      if (recorded === name) found = true;
    });
    return found;
  }

  /** Record that the occurrence `id` of a spec named `name` consumed a tile. */
  addName(id: number, name: string): void {
    if (this.names.get(id) === name) return;
    this.writeName(id, name);
  }

  /** Drop the record of `spec`, at occurrence `id`, and of every occurrence inside it, names included. */
  clearSubtree(spec: BrainActionCallSpec, id: number): void {
    const limit = id + this.layout(spec).size;
    for (let n = id; n < limit; n++) {
      if (this.values.has(n)) this.write(this.values, n, undefined);
      if (this.firstMatches.has(n)) this.write(this.firstMatches, n, undefined);
      if (this.ends.has(n)) this.write(this.ends, n, undefined);
      if (this.names.has(n)) this.writeName(n, undefined);
    }
  }

  /** Drop the names recorded by `spec`, at occurrence `id`, and by every occurrence inside it. */
  clearNames(spec: BrainActionCallSpec, id: number): void {
    const limit = id + this.layout(spec).size;
    for (let n = id; n < limit; n++) {
      if (this.names.has(n)) this.writeName(n, undefined);
    }
  }

  /** A point in the journal to pass to `undo`. */
  mark(): number {
    return this.journal.size();
  }

  /** Revert every write made since `mark`. */
  undo(mark: number): void {
    while (this.journal.size() > mark) {
      const entry = this.journal.pop()!;
      if (entry.kind === "name") {
        if (entry.prev === undefined) this.names.delete(entry.id);
        else this.names.set(entry.id, entry.prev);
      } else if (entry.prev === undefined) entry.store.delete(entry.id);
      else entry.store.set(entry.id, entry.prev);
    }
  }

  /**
   * The occurrence id of child `k` of `spec`, at occurrence `id`: a seq's or
   * bag's items, a choice's options, an optional's or repeat's item, a
   * conditional's `then` and then its `else`.
   */
  childId(spec: BrainActionCallSpec, id: number, k: number): number {
    return id + this.layout(spec).offsets[k];
  }

  /** The layout of `spec`, computed on first use. */
  layout(spec: BrainActionCallSpec): SpecLayout {
    const known = this.layouts.get(spec);
    if (known !== undefined) return known;
    const offsets: number[] = [];
    let size = 1;
    let hasRepeat = spec.type === "repeat";
    let hasMin = spec.type === "repeat" && (spec.min ?? 0) > 0;
    for (const child of specChildren(spec)) {
      const inner = this.layout(child);
      offsets.push(size);
      size += inner.size;
      hasRepeat = hasRepeat || inner.hasRepeat;
      hasMin = hasMin || inner.hasMin;
    }
    let choiceTypes: ChoiceTypes | undefined;
    if (spec.type === "choice") {
      choiceTypes = { names: [], acceptsAll: false, targets: undefined, tiers: undefined };
      for (const arg of anonymousArgsWithin(spec)) {
        const name = anonTypeName(arg);
        if (name === undefined) choiceTypes.acceptsAll = true;
        else if (!choiceTypes.names.includes(name)) choiceTypes.names.push(name);
      }
    }
    const layout: SpecLayout = { size, offsets, hasRepeat, hasMin, choiceTypes };
    this.layouts.set(spec, layout);
    return layout;
  }

  private write(store: Dict<number, number>, id: number, value: number | undefined): void {
    this.journal.push({ kind: "value", store, id, prev: store.get(id) });
    if (value === undefined) store.delete(id);
    else store.set(id, value);
  }

  private writeName(id: number, name: string | undefined): void {
    this.journal.push({ kind: "name", id, prev: this.names.get(id) });
    if (name === undefined) this.names.delete(id);
    else this.names.set(id, name);
  }
}

/**
 * Recursive descent parser for brain tile expressions with Pratt-style operator precedence.
 *
 * Architecture:
 * - Token stream is provided externally (brain tiles are already-tokenized by their nature)
 * - Parser owns diagnostic collection (errors don't stop parsing)
 * - Supports bounded parsing (from/to) for incremental parsing scenarios
 * - Combines Pratt parsing (expressions) with grammar-based parsing (action calls)
 */
class BrainParser {
  private i = 0;
  /**
   * The diagnostics reported so far for problems no node stands for. An error
   * node and an incomplete call node are each their own diagnostic, so none is
   * reported here for them (see `result`).
   */
  private readonly diags: List<ParseDiag> = List.from([]);
  private readonly nudHandlers: Dict<BrainTileKind, NudHandler>;
  private readonly to: number;
  private readonly from: number;
  private nodeIdCounter: number = 0;
  /**
   * The argument values parsed so far, by the tile index each starts at (see
   * `parseArgValue`); created with the first one.
   */
  private argValues: Dict<number, ArgValueParse> | undefined;
  /**
   * The tile index of the matching closing parenthesis of each opening one
   * that has one in the parser's range, by the opening one's index (see
   * `matchingCloseParen`); computed on first use.
   */
  private matchedOpenParens: Dict<number, number> | undefined;
  /**
   * The index of the innermost opening parenthesis with a match whose group
   * holds each tile of the parser's range, -1 for a tile no such group holds,
   * by the tile's offset from `from` (see `closedGroupAt`); computed with
   * `matchedOpenParens`.
   */
  private closedGroups: List<number> | undefined;
  /** The words each call spec names (see `specWords`), computed on first use per spec. */
  private readonly wordsBySpec = new Dict<BrainActionCallSpec, UniqueSet<string>>();

  /**
   * @param openEnd Whether the end of the range is open: the tiles are the
   *   start of a side and more may follow (see `tryParseWithBacktrack`).
   */
  constructor(
    private readonly src: ReadonlyList<IBrainTileDef>,
    private readonly conversions: IConversionRegistry,
    private readonly typeRegistry: ITypeRegistry,
    private readonly localizer: Localizer,
    to: number = -1,
    from: number = 0,
    startNodeId: number = 0,
    private readonly openEnd: boolean = false
  ) {
    this.nodeIdCounter = startNodeId;
    // Normalize negative 'to' to mean "end of stream" for convenience
    if (to < 0) {
      to = this.src.size();
    }
    this.to = to;
    this.from = from;

    // Validate bounds early to catch configuration errors
    if (this.from < 0 || this.to > this.src.size() || this.from > this.to) {
      throw new Error(`BrainParser: invalid from/to range (${this.from}, ${this.to})`);
    }
    this.i = this.from;

    /**
     * Register NUD handlers for tokens that can start expressions.
     * Using arrow functions instead of method references for Roblox-TS compatibility
     * (Roblox-TS doesn't support `this` binding with method references in Map constructors).
     *
     * A sensor tile in operand position is parsed as an action call with its
     * arguments (see `parseNudSensor`). An actuator in operand position reports
     * `UnexpectedTokenKindInExpression`.
     */
    this.nudHandlers = new Dict<BrainTileKind, NudHandler>([
      ["literal", (tok, startPos, opts) => this.parseNudLiteral(tok, startPos, opts)],
      ["variable", (tok, startPos, opts) => this.parseNudVariable(tok, startPos, opts)],
      ["output", (tok, startPos, opts) => this.parseNudOutput(tok, startPos, opts)],
      ["operator", (tok, startPos, opts) => this.parseNudOperator(tok, startPos, opts)],
      ["controlFlow", (tok, startPos, opts) => this.parseNudControlFlow(tok, startPos, opts)],
      ["sensor", (tok, startPos, opts) => this.parseNudSensor(tok, startPos, opts)],
      ["page", (tok, startPos, opts) => this.parseNudLiteral(tok, startPos, opts)],
    ]);
  }

  private nextNodeId(): number {
    return this.nodeIdCounter++;
  }

  /**
   * Main entry point for parsing - consumes entire token stream.
   * Returns both the parsed expressions and any diagnostics encountered.
   * Empty input is valid and produces an empty expression.
   */
  parse(): ParseResult {
    const exprs = List.empty<Expr>();
    const first = this.peek();
    if (first === undefined) exprs.push({ nodeId: this.nextNodeId(), kind: "empty" });
    else this.parseTop(first, exprs);
    return this.result(exprs);
  }

  /**
   * The parse result of `exprs`: the diagnostics reported for problems no node
   * stands for, and one diagnostic for each error node and each incomplete call
   * node in `exprs`, in the order `ParseResult.diags` states.
   */
  private result(exprs: ReadonlyList<Expr>): ParseResult {
    const diags = List.empty<ParseDiag>();
    for (let d = 0; d < this.diags.size(); d++) insertInTileOrder(diags, this.diags.get(d));
    for (let e = 0; e < exprs.size(); e++) addErrorNodeDiags(exprs.get(e), diags);
    return { exprs, diags: diags.asReadonly(), nextNodeId: this.nodeIdCounter };
  }

  /**
   * Parse the side from its first tile, `first`, into `exprs`: an expression
   * or an actuator's call with the trailing chain after it (`parseChain`),
   * then, when a tile remains, the side's surplus to the end of the range,
   * not parsed: one error node with the diagnostic `followingTileDiag` gives
   * its first tile, or `strayTileDiag`'s for a shaper right after an
   * actuator's call, which has no result. It holds nothing, except with the
   * end open where a bare value an anonymous argument's tier turned away
   * starts there and runs to the end (`turnedAwayValueAt`): the node holds it
   * and is `turnedAway`.
   */
  private parseTop(first: IBrainTileDef, exprs: List<Expr>): void {
    const opts: ParseOpts = { stop: (nextTok) => !nextTok, minOperatorPrecedence: 0, valueMode: "expression" };
    const call = statementCallTile(first);
    const head = call !== undefined ? this.parseActionCall(call, opts) : this.parseExpression(opts);
    const side = this.parseChain(head, opts);
    exprs.push(side);
    const surplus = this.peek();
    if (surplus === undefined) return;
    const span = { from: this.i, to: this.to };
    const unread = side.kind === "actuator" && surplus.kind === "shaper";
    const held = this.openEnd ? this.turnedAwayValueAt(this.i) : undefined;
    const diag = unread ? strayTileDiag(surplus, span) : followingTileDiag(surplus, span);
    const node = mkErrorExpr(this.nextNodeId(), diag, held);
    if (held !== undefined) node.turnedAway = true;
    exprs.push(node);
    this.i = this.to;
  }

  /**
   * The bare value starting at tile `at` that an anonymous argument's tier
   * turned away in this parse and that runs to the end of the range, or
   * undefined when there is none: the newest remembered parse at `at` that
   * does (see `parseArgValue`). Two such parses under another `stop` or
   * `valueMode` are the same tree: a value that reaches the end met no
   * operator its mode leaves and no closing parenthesis its stop ends at.
   */
  private turnedAwayValueAt(at: number): Expr | undefined {
    for (let parsed = this.argValues?.get(at); parsed !== undefined; parsed = parsed.other) {
      if (parsed.turnedAway && parsed.end === this.to) return parsed.expr;
    }
    return undefined;
  }

  /**
   * Take the trailing chain after `head`, the side's first expression, parsed
   * from the start of the range: while the next tile is a shaper that reads
   * and produces a bit (see `chainShaperTile`), parse its call with what
   * stands before it as its signal (see `parseActionCall`). Returns the node
   * of the chain's last shaper, or `head` when no such shaper follows it. The
   * rule is in `docs/devs/call-spec-matching.md` ("The Trailing Chain").
   */
  private parseChain(head: Expr, opts: ParseOpts): Expr {
    let signal = head;
    for (let tok = chainShaperTile(this.peek()); tok !== undefined; tok = chainShaperTile(this.peek())) {
      signal = this.parseActionCall(tok, opts, signal, this.from);
    }
    return signal;
  }

  /**
   * Parse the call at the current tile, `actionTok`, with its arguments by its
   * call spec grammar: an actuator's statement-level call, a sensor call in
   * operand position, or a shaper's call, whose node holds `signal`, the
   * expression whose tiles start at `signalFrom`, and spans from there. A
   * sensor's and a shaper's argument values are `arithmetic`, an actuator's
   * `expression`. The call ends at the first tile its spec does not accept,
   * or at `opts.stop`, and leaves that tile unconsumed; it is marked
   * `incomplete` when its arguments do not all match, or when it kept a match
   * at the open end (see `tryParseWithBacktrack`).
   */
  private parseActionCall(actionTok: BrainTileSensorDef | BrainTileActuatorDef, opts: ParseOpts): Expr;
  private parseActionCall(actionTok: BrainTileShaperDef, opts: ParseOpts, signal: Expr, signalFrom: number): Expr;
  private parseActionCall(
    actionTok: BrainTileSensorDef | BrainTileActuatorDef | BrainTileShaperDef,
    opts: ParseOpts,
    signal?: Expr,
    signalFrom?: number
  ): Expr {
    const startPos = this.i;
    this.consume();
    const callDef = actionTok.action.callDef;
    const callSpec = callDef.callSpec;

    // Build lookup map from argSpec to slotId for O(1) access during parsing
    const argSpecToSlotId = new Dict<BrainActionCallArgSpec, number>();
    for (let i = 0; i < callDef.argSlots.size(); i++) {
      const slot = callDef.argSlots.get(i);
      if (isDeclaredArgSlot(slot)) argSpecToSlotId.set(slot.argSpec, slot.slotId);
    }

    const ctx: ActionCallContext = {
      anons: List.empty<SlotExpr>(),
      parameters: List.empty<SlotExpr>(),
      modifiers: List.empty<SlotExpr>(),
      argSpecToSlotId,
      argValueMode: actionTok.kind === "actuator" ? "expression" : "arithmetic",
      state: new SpecMatchState(),
    };

    const complete =
      this.parseCallSpec(callSpec, 0, opts, ctx) && this.boundsHold(callSpec, 0, ctx.state) && !ctx.state.keptAtEnd;
    const span = { from: startPos, to: this.i };
    let call: CallExpr;
    if (actionTok.kind === "shaper") {
      call = {
        nodeId: this.nextNodeId(),
        kind: "shaper",
        tileDef: actionTok,
        // The overloads give a shaper's call its signal and where it starts.
        signal: signal as Expr,
        anons: ctx.anons,
        parameters: ctx.parameters,
        modifiers: ctx.modifiers,
        span: { from: signalFrom as number, to: this.i },
        callSpan: span,
      };
    } else {
      call =
        actionTok.kind === "actuator"
          ? {
              nodeId: this.nextNodeId(),
              kind: "actuator",
              tileDef: actionTok,
              anons: ctx.anons,
              parameters: ctx.parameters,
              modifiers: ctx.modifiers,
              span,
            }
          : {
              nodeId: this.nextNodeId(),
              kind: "sensor",
              tileDef: actionTok,
              anons: ctx.anons,
              parameters: ctx.parameters,
              modifiers: ctx.modifiers,
              span,
            };
    }
    if (!complete) call.incomplete = true;
    return call;
  }

  /**
   * Parse `spec`, at occurrence `id`, and return true when it matched. The
   * grammar works like parser combinators: an `arg` matches one argument tile
   * or bare value, a `seq` its items in order, a `choice` one option, an
   * `optional` zero or one occurrence, a `repeat` repetitions within bounds, a
   * `bag` its items in any order, and a `conditional` a branch picked by a
   * named spec. Arguments accumulate in `ctx`, and the parse records what it
   * went through in `ctx.state` (see `SpecMatchState`).
   */
  private parseCallSpec(spec: BrainActionCallSpec, id: number, opts: ParseOpts, ctx: ActionCallContext): boolean {
    const startPos = this.i;
    let matched = false;

    switch (spec.type) {
      case "arg":
        matched = spec.required === false ? this.parseOptionalArg(spec, opts, ctx) : this.parseArgSpec(spec, opts, ctx);
        if (matched && this.i > startPos) ctx.state.set(id, 1);
        break;
      case "seq":
        matched = this.parseSeqSpec(spec, id, opts, ctx);
        break;
      case "choice":
        matched = this.parseChoiceSpec(spec, id, opts, ctx);
        break;
      case "optional":
        matched = this.parseOptionalSpec(spec, id, opts, ctx);
        break;
      case "repeat":
        matched = this.parseRepeatSpec(spec, id, opts, ctx);
        break;
      case "bag":
        matched = this.parseBagSpec(spec, id, opts, ctx);
        break;
      case "conditional":
        matched = this.parseConditionalSpec(spec, id, opts, ctx);
        break;
      default: {
        const _exhaustive: never = spec;
        break;
      }
    }

    // Record the name only when the spec consumed a tile: a conditional sees it
    // as met then (B9 in docs/devs/call-spec-matching.md).
    if (matched && spec.name && this.i > startPos) ctx.state.addName(id, spec.name);
    return matched;
  }

  /**
   * Continue the earlier match of `spec`, at occurrence `id`, with further
   * repetitions of one repeat that match went through; a nested bag continues
   * its items one after another, each under its own adjacency rule. Returns
   * true when tiles were consumed; a continuation that returns false has
   * consumed none.
   * Call it through `tryParseWithBacktrack` with the `continuation` kind.
   */
  private continueCallSpec(spec: BrainActionCallSpec, id: number, opts: ParseOpts, ctx: ActionCallContext): boolean {
    const continued = this.continueWithin(spec, id, opts, ctx);
    if (continued && spec.name) ctx.state.addName(id, spec.name);
    return continued;
  }

  /** The body of `continueCallSpec`, before the spec's name is recorded. */
  private continueWithin(spec: BrainActionCallSpec, id: number, opts: ParseOpts, ctx: ActionCallContext): boolean {
    const state = ctx.state;
    switch (spec.type) {
      case "arg":
        return false;
      case "seq": {
        let k = 0;
        for (const item of spec.items) {
          if (this.continueCallSpec(item, state.childId(spec, id, k), opts, ctx)) return true;
          k++;
        }
        return false;
      }
      case "bag": {
        let continued = false;
        while (this.continueBagStep(spec, id, opts, ctx)) continued = true;
        return continued;
      }
      case "choice": {
        const taken = state.get(id);
        if (taken === undefined) return false;
        // A bare value the continuation takes is held to its tier among the
        // anonymous arguments of the outermost choice, as in a first match.
        const tierOpts: ParseOpts = opts.tierChoice ? opts : { ...opts, tierChoice: state.layout(spec) };
        return this.continueCallSpec(spec.options[taken], state.childId(spec, id, taken), tierOpts, ctx);
      }
      case "optional":
        return state.get(id) === 1 && this.continueCallSpec(spec.item, id + 1, opts, ctx);
      case "conditional": {
        const branch = state.get(id);
        if (branch === 1) return this.continueCallSpec(spec.then, id + 1, opts, ctx);
        if (branch === 0 && spec.else) return this.continueCallSpec(spec.else, state.childId(spec, id, 1), opts, ctx);
        return false;
      }
      case "repeat": {
        const total = state.get(id);
        if (total === undefined) return false;
        const count = this.parseRepetitions(spec, id + 1, total, opts, ctx);
        if (count === total) return false;
        state.set(id, count);
        return true;
      }
      default: {
        const _exhaustive: never = spec;
        return _exhaustive;
      }
    }
  }

  /**
   * Continue the first item of `spec`, at occurrence `id`, in declaration
   * order, that has had its first match and continues (see `continueBagItem`).
   * Returns true when an item consumed tiles.
   */
  private continueBagStep(
    spec: BrainActionCallSpec & { type: "bag" },
    id: number,
    opts: ParseOpts,
    ctx: ActionCallContext
  ): boolean {
    const state = ctx.state;
    let k = 0;
    for (const item of spec.items) {
      const itemId = state.childId(spec, id, k);
      if (state.isFirstMatched(itemId) && this.continueBagItem(item, itemId, opts, ctx)) return true;
      k++;
    }
    return false;
  }

  /**
   * Continue `item`, the bag item at occurrence `itemId` that has had its first
   * match, unless its last match ended at the current tile. Records where the
   * continuation ended and returns true when it consumed tiles.
   */
  private continueBagItem(item: BrainActionCallSpec, itemId: number, opts: ParseOpts, ctx: ActionCallContext): boolean {
    const state = ctx.state;
    if (!state.layout(item).hasRepeat || state.endOf(itemId) === this.i) return false;
    if (!this.tryParseWithBacktrack(item, itemId, opts, ctx, "continuation")) return false;
    state.setEnd(itemId, this.i);
    return true;
  }

  /**
   * Whether every repeat the match recorded in `state` went through inside
   * `spec`, at occurrence `id`, has a total of at least its `min`. A repeat
   * inside a repetition is checked when that repetition ends, and an optional
   * entered with no tile holds as a skipped one.
   */
  private boundsHold(spec: BrainActionCallSpec, id: number, state: SpecMatchState): boolean {
    switch (spec.type) {
      case "arg":
        return true;
      case "seq":
      case "bag": {
        let k = 0;
        for (const item of spec.items) {
          const itemId = state.childId(spec, id, k);
          const reached = spec.type === "seq" || state.isFirstMatched(itemId);
          if (reached && !this.boundsHold(item, itemId, state)) return false;
          k++;
        }
        return true;
      }
      case "choice": {
        const taken = state.get(id);
        return taken === undefined || this.boundsHold(spec.options[taken], state.childId(spec, id, taken), state);
      }
      case "optional":
        if (state.get(id) !== 1 || !this.consumedWithin(spec.item, id + 1, state)) return true;
        return this.boundsHold(spec.item, id + 1, state);
      case "conditional": {
        const branch = state.get(id);
        if (branch === 1) return this.boundsHold(spec.then, id + 1, state);
        if (branch === 0 && spec.else) return this.boundsHold(spec.else, state.childId(spec, id, 1), state);
        return true;
      }
      case "repeat": {
        const total = state.get(id);
        return total === undefined || total >= (spec.min ?? 0);
      }
      default: {
        const _exhaustive: never = spec;
        return _exhaustive;
      }
    }
  }

  /** Whether the match recorded in `state` filled an argument inside `spec`, at occurrence `id`. */
  private consumedWithin(spec: BrainActionCallSpec, id: number, state: SpecMatchState): boolean {
    switch (spec.type) {
      case "arg":
        return state.get(id) === 1;
      case "seq":
      case "bag": {
        let k = 0;
        for (const item of spec.items) {
          if (this.consumedWithin(item, state.childId(spec, id, k), state)) return true;
          k++;
        }
        return false;
      }
      case "choice": {
        const taken = state.get(id);
        return taken !== undefined && this.consumedWithin(spec.options[taken], state.childId(spec, id, taken), state);
      }
      case "optional":
        return state.get(id) === 1 && this.consumedWithin(spec.item, id + 1, state);
      case "conditional": {
        const branch = state.get(id);
        if (branch === 1) return this.consumedWithin(spec.then, id + 1, state);
        if (branch === 0 && spec.else) return this.consumedWithin(spec.else, state.childId(spec, id, 1), state);
        return false;
      }
      case "repeat":
        return (state.get(id) ?? 0) > 0;
      default: {
        const _exhaustive: never = spec;
        return _exhaustive;
      }
    }
  }

  /**
   * Try to parse `spec`, at occurrence `id`, as `kind` directs (see
   * `AttemptKind`). An attempt that counts commits the arguments it parsed to
   * `ctx` and returns true. With the end open, an attempt that does not count
   * but consumed a tile and stands at the end of the tiles found the end at a
   * required item or holds a repeat below its `min` (a spec that fails at a
   * tile leaves the parser at or before it); it is kept, committed as one that
   * counts and `keptAtEnd` set, unless the call holds a lone word of a
   * parameter without `optionalValue` that a tile follows
   * (`SpecMatchState.holdsStrandedWord`). Any other attempt restores the
   * parser position, the diagnostics and what it recorded in `ctx.state`, and
   * returns false.
   */
  private tryParseWithBacktrack(
    spec: BrainActionCallSpec,
    id: number,
    opts: ParseOpts,
    ctx: ActionCallContext,
    kind: AttemptKind = "match"
  ): boolean {
    const savePos = this.i;
    const saveDiagCount = this.diags.size();
    const saveState = ctx.state.mark();
    const tempCtx: ActionCallContext = {
      anons: List.empty<SlotExpr>(),
      parameters: List.empty<SlotExpr>(),
      modifiers: List.empty<SlotExpr>(),
      argSpecToSlotId: ctx.argSpecToSlotId,
      argValueMode: ctx.argValueMode,
      state: ctx.state,
    };

    if (kind === "repetition") ctx.state.clearSubtree(spec, id);
    const parsed =
      kind === "continuation"
        ? this.continueCallSpec(spec, id, opts, tempCtx)
        : this.parseCallSpec(spec, id, opts, tempCtx);
    const checksBounds = kind === "repetition" || kind === "bounded";
    const counts =
      parsed &&
      (this.i > savePos || kind === "matchOrEmpty") &&
      (!checksBounds || this.boundsHold(spec, id, ctx.state));
    const kept = !counts && this.openEnd && this.i > savePos && this.i === this.to && !ctx.state.holdsStrandedWord();
    if (kept) ctx.state.keptAtEnd = true;
    if (counts || kept) {
      ctx.anons.push(...tempCtx.anons.toArray());
      ctx.parameters.push(...tempCtx.parameters.toArray());
      ctx.modifiers.push(...tempCtx.modifiers.toArray());
      return true;
    }

    this.rollback(savePos, saveDiagCount);
    ctx.state.undo(saveState);
    return false;
  }

  /** Restore the parser position to `pos` and drop every diagnostic after the first `diagCount`. */
  private rollback(pos: number, diagCount: number): void {
    this.i = pos;
    while (this.diags.size() > diagCount) {
      this.diags.pop();
    }
  }

  /**
   * Parse an argument declared `required: false` as that argument inside an
   * `optional`: when it does not match, the parser position and diagnostics are
   * restored and it matches with no tile. Always returns true.
   */
  private parseOptionalArg(
    spec: BrainActionCallSpec & { type: "arg" },
    opts: ParseOpts,
    ctx: ActionCallContext
  ): boolean {
    const savePos = this.i;
    const saveDiagCount = this.diags.size();
    if (!this.parseArgSpec(spec, opts, ctx)) this.rollback(savePos, saveDiagCount);
    return true;
  }

  /**
   * Parse a single argument as a required one: a bare value (spec.anonymous)
   * at a tile that begins an operand (see `beginsOperand`), or the modifier or
   * parameter tile of `spec.tileId`. A parameter's value is the expression
   * after it when the next tile begins an operand; otherwise the word is lone
   * and reports `ExpectedExpressionInSubExpr` unless its parameter declares
   * `optionalValue`. Values are parsed as argument values (`inArgumentValue`)
   * in the call's `argValueMode` under `opts.stop`. Every recorded argument
   * carries `at`, the index of its first tile. Returns false, with the parser
   * and its diagnostics as they were, when the argument does not match: a bare
   * value outside its tier is turned away at its first tile.
   */
  private parseArgSpec(spec: BrainActionCallSpec & { type: "arg" }, opts: ParseOpts, ctx: ActionCallContext): boolean {
    const nextTok = this.peek();
    if (!nextTok || opts.stop(nextTok)) return false;

    if (spec.anonymous) {
      if (!beginsOperand(nextTok)) return false;
      const anonPos = this.i;
      const diagCount = this.diags.size();
      const anonValue = this.parseArgValue(opts.stop, ctx.argValueMode);
      if (opts.tierChoice !== undefined) {
        this.typeArgValue(anonValue);
        const tier = this.choiceTier(opts.tierChoice, anonValue.typeId);
        if (!tierTakes(tier, anonymousArgTypeAtParse(spec, this.typeRegistry), anonValue.typeId)) {
          anonValue.turnedAway = true;
          this.rollback(anonPos, diagCount);
          return false;
        }
      }
      const slotId = ctx.argSpecToSlotId.get(spec)!;
      ctx.anons.push({ slotId, expr: anonValue.expr, at: anonPos });
      return true;
    }

    // Check for specific tile match
    if (nextTok.kind === "modifier") {
      const modTok = nextTok as BrainTileModifierDef;
      if (modTok.tileId === spec.tileId) {
        const modPos = this.i;
        this.consume();
        const slotId = ctx.argSpecToSlotId.get(spec)!;
        ctx.modifiers.push({
          slotId,
          at: modPos,
          expr: {
            nodeId: this.nextNodeId(),
            kind: "modifier",
            tileDef: modTok,
            span: { from: modPos, to: this.i },
          },
        });
        return true;
      }
    } else if (nextTok.kind === "parameter") {
      const paramTok = nextTok as BrainTileParameterDef;
      if (paramTok.tileId === spec.tileId) {
        const paramPos = this.i;
        this.consume();
        const value = beginsOperand(this.peek()) ? this.parseArgValue(opts.stop, ctx.argValueMode).expr : undefined;
        if (value === undefined && spec.optionalValue !== true) {
          if (this.i < this.to) ctx.state.addStrandedWord(paramPos);
          this.diags.push({
            code: ParseDiagCode.ExpectedExpressionInSubExpr,
            message: `Expected a value after the parameter`,
            span: { from: paramPos, to: this.i },
            params: { tileId: paramTok.tileId },
          });
        }
        const slotId = ctx.argSpecToSlotId.get(spec)!;
        ctx.parameters.push({
          slotId,
          at: paramPos,
          expr: {
            nodeId: this.nextNodeId(),
            kind: "parameter",
            tileDef: paramTok,
            value,
            span: { from: paramPos, to: this.i },
          },
        });
        return true;
      }
    }

    // No match - fail (return false)
    // The wrapping seq/choice/optional will determine if this is acceptable
    return false;
  }

  /**
   * Parse the argument value at the current tile, a bare value or a
   * parameter's value, as an expression under `stop` in `valueMode`, and
   * return the side's record of that parse. When the side has already parsed a
   * value at this tile under the same `stop` and `valueMode`, the remembered
   * parse is replayed: the same record is returned, the parser moves to where
   * it ended, and its diagnostics are reported again. The rule is in
   * `docs/devs/call-spec-matching.md`.
   */
  private parseArgValue(stop: ParseOpts["stop"], valueMode: ValueMode): ArgValueParse {
    // A remembered parse depends only on what it is keyed by. The start tile:
    // the tiles from there up to `to`, the parenthesis pairing
    // `matchingCloseParen` reads, and the localizer are fixed for the parser;
    // the test that leaves an argument word (`leavesWord`) reads only the tiles
    // and that pairing.
    // `stop`, by identity: every stop condition reads only the tile it is given
    // and the condition it wraps. A stop changes how a value parses only at a
    // closing parenthesis, the one tile a stop accepts before the end of the
    // side: under a stop that ends there the operand there is missing, and
    // under one that does not it is an error node for that tile.
    // `valueMode`. The other options are fixed here (the
    // enclosing choice's and bag's options do not reach a value), and a nested
    // call keeps its match record in a context of its own, so nothing of the
    // enclosing call is read. Whether the end is open is fixed for the parser,
    // as is the end itself, so it is no part of the key: a value whose nested
    // calls kept a match at the end of the tiles keeps those matches in every
    // replay (see `tryParseWithBacktrack`). Nothing changes the value or
    // its diagnostics after the parse, and the value's type depends only on the
    // value and on the registries, which are fixed for the parser. The node id
    // counter is not replayed: the value keeps its first ids, and a value
    // reaches a side's tree at most once, since the tree consumes each tile
    // once, so ids in the tree stay unique. The diagnostics of the value's
    // error nodes and incomplete call nodes travel with the nodes (see
    // `result`).
    const replayed = this.replayArgValue(stop, valueMode);
    if (replayed !== undefined) return replayed;
    const startPos = this.i;
    const diagStart = this.diags.size();
    // The body of `parseExpression` is inlined, and the lookup and the record
    // sit in helpers, to keep the stack a nesting level takes close to that of
    // a plain expression: nesting depth is bounded by the stack.
    const opts: ParseOpts = {
      stop,
      minOperatorPrecedence: 0,
      valueMode,
      inArgumentValue: true,
      leavesArgumentWords: true,
    };
    const expr = this.parseInfixTail(this.parseNud(opts), startPos, opts);
    return this.rememberArgValue(startPos, diagStart, opts, expr);
  }

  /**
   * Replay the remembered parse of the argument value at the current tile
   * under `stop` in `valueMode` (see `parseArgValue`) and return its record, or
   * return undefined when the side has none.
   */
  private replayArgValue(stop: ParseOpts["stop"], valueMode: ValueMode): ArgValueParse | undefined {
    let parsed = this.argValues?.get(this.i);
    while (parsed !== undefined && (parsed.stop !== stop || parsed.valueMode !== valueMode)) parsed = parsed.other;
    if (parsed === undefined) return undefined;
    const diags = parsed.diags;
    if (diags !== undefined) {
      for (let d = 0; d < diags.size(); d++) this.diags.push(diags.get(d));
    }
    this.i = parsed.end;
    return parsed;
  }

  /**
   * Remember `expr`, the argument value parsed from `startPos` to the current
   * tile under `opts`, with the diagnostics reported after the first
   * `diagStart` (see `parseArgValue`), and return the record.
   */
  private rememberArgValue(startPos: number, diagStart: number, opts: ParseOpts, expr: Expr): ArgValueParse {
    let diags: List<ParseDiag> | undefined;
    if (this.diags.size() > diagStart) {
      diags = List.empty<ParseDiag>();
      for (let d = diagStart; d < this.diags.size(); d++) diags.push(this.diags.get(d));
    }
    if (this.argValues === undefined) this.argValues = new Dict<number, ArgValueParse>();
    const other = this.argValues.get(startPos);
    const parsed: ArgValueParse = {
      stop: opts.stop,
      valueMode: opts.valueMode,
      expr,
      end: this.i,
      diags,
      other,
      typed: false,
      typeId: undefined,
      turnedAway: false,
    };
    this.argValues.set(startPos, parsed);
    return parsed;
  }

  /**
   * Record on `parsed` the type of the argument value it holds, by the typing
   * rule of `valueTypeOf`; it stays undefined for a value with no type.
   * Computed once per remembered value.
   */
  private typeArgValue(parsed: ArgValueParse): void {
    if (parsed.typed) return;
    parsed.typeId = valueTypeOf(parsed.expr, this.conversions, this.typeRegistry);
    parsed.typed = true;
  }

  /**
   * The tier of a value of type `typeId` among the anonymous arguments of the
   * choice laid out as `layout` (see `ChoiceTier`): `any` for a value with no
   * type; `exact` when the type at parse of an argument (see
   * `anonymousArgTypeAtParse`) takes every value (`takesEveryValue`) or is the
   * value's; else `converted` with the argument types a registered conversion
   * reaches from the value's type within `MAX_COERCION_PATH_LENGTH` steps, when
   * there is one; else `any`. Each argument type is resolved once per layout,
   * each value type's tier computed once per layout.
   */
  private choiceTier(layout: SpecLayout, typeId: TypeId | undefined): ChoiceTier {
    const types = layout.choiceTypes!;
    if (typeId === undefined) return kAnyTier;
    const known = types.tiers?.get(typeId);
    if (known !== undefined) return known;
    if (types.targets === undefined) {
      types.targets = types.acceptsAll ? [CoreTypeIds.Any] : [];
      for (const name of types.names) {
        const target = this.typeRegistry.resolveByName(name);
        if (target !== undefined && !types.targets.includes(target)) types.targets.push(target);
      }
    }
    let tier: ChoiceTier;
    if (types.targets.some(takesEveryValue) || types.targets.includes(typeId)) {
      tier = { kind: "exact", converted: [] };
    } else {
      const converted: TypeId[] = [];
      for (const target of types.targets) {
        const path = this.conversions.findBestPath(typeId, target, MAX_COERCION_PATH_LENGTH);
        if (path !== undefined && path.size() > 0) converted.push(target);
      }
      tier = converted[0] !== undefined ? { kind: "converted", converted } : kAnyTier;
    }
    if (types.tiers === undefined) types.tiers = new Dict<TypeId, ChoiceTier>();
    types.tiers.set(typeId, tier);
    return tier;
  }

  /** Parse all items in sequence. */
  private parseSeqSpec(
    spec: BrainActionCallSpec & { type: "seq" },
    id: number,
    opts: ParseOpts,
    ctx: ActionCallContext
  ): boolean {
    let k = 0;
    for (const item of spec.items) {
      if (!this.parseCallSpec(item, ctx.state.childId(spec, id, k), opts, ctx)) return false;
      k++;
    }
    return true;
  }

  /**
   * Parse exactly one of the options, recording the index of the option taken.
   * Every attempt over the options is made under the tiers of the outermost
   * choice (`tierChoice`: an enclosing choice's when one holds `spec`, else
   * `spec`'s own), where a bare value fills only an anonymous argument of its
   * tier (see `tierTakes`). An option that consumes a tile with its repeats at
   * their `min` is taken first, then one that leaves a `min` pending; when no
   * option consumes a tile, the choice matches empty through the first option
   * that matches empty.
   */
  private parseChoiceSpec(
    spec: BrainActionCallSpec & { type: "choice" },
    id: number,
    opts: ParseOpts,
    ctx: ActionCallContext
  ): boolean {
    const tierOpts: ParseOpts = opts.tierChoice ? opts : { ...opts, tierChoice: ctx.state.layout(spec) };
    if (this.tryChoiceOptions(spec, id, tierOpts, ctx, "bounded")) return true;
    if (ctx.state.layout(spec).hasMin && this.tryChoiceOptions(spec, id, tierOpts, ctx, "match")) return true;
    return this.tryChoiceOptions(spec, id, tierOpts, ctx, "matchOrEmpty");
  }

  /** Take the first option, in order, that parses as `kind` directs, recording its index. */
  private tryChoiceOptions(
    spec: BrainActionCallSpec & { type: "choice" },
    id: number,
    opts: ParseOpts,
    ctx: ActionCallContext,
    kind: AttemptKind
  ): boolean {
    let k = 0;
    for (const option of spec.options) {
      if (this.tryParseWithBacktrack(option, ctx.state.childId(spec, id, k), opts, ctx, kind)) {
        ctx.state.set(id, k);
        return true;
      }
      k++;
    }
    return false;
  }

  /**
   * Parse zero or one occurrence, recording whether the optional was entered:
   * it is entered when its item parses, with or without consuming a tile.
   */
  private parseOptionalSpec(
    spec: BrainActionCallSpec & { type: "optional" },
    id: number,
    opts: ParseOpts,
    ctx: ActionCallContext
  ): boolean {
    const entered = this.tryParseWithBacktrack(spec.item, id + 1, opts, ctx, "matchOrEmpty");
    ctx.state.set(id, entered ? 1 : 0);
    return true; // Optional always succeeds
  }

  /**
   * Parse repetitions of the item, up to `max`, recording the repeat's total.
   * Each repetition consumes at least one tile and parses the item afresh.
   * The repeat fails below `min`, except in a bag item (`opts.inBagItem`),
   * where `min` bounds the total at the end of the call (see `boundsHold`).
   */
  private parseRepeatSpec(
    spec: BrainActionCallSpec & { type: "repeat" },
    id: number,
    opts: ParseOpts,
    ctx: ActionCallContext
  ): boolean {
    const count = this.parseRepetitions(spec, id + 1, 0, opts, ctx);
    ctx.state.set(id, count);
    return opts.inBagItem === true || count >= (spec.min ?? 0);
  }

  /**
   * Parse repetitions of `spec`'s item, at occurrence `itemId`, starting from
   * `count` repetitions already taken and stopping at `spec.max` or at the
   * first repetition that does not parse. Returns the count reached. A name
   * recorded inside the item is seen within its own repetition only: each
   * repetition starts without one, and none is left when the repeat stops.
   */
  private parseRepetitions(
    spec: BrainActionCallSpec & { type: "repeat" },
    itemId: number,
    count: number,
    opts: ParseOpts,
    ctx: ActionCallContext
  ): number {
    const max = spec.max ?? 999999; // Stands for no upper bound.
    const itemOpts: ParseOpts = opts.inBagItem ? { ...opts, inBagItem: false } : opts;
    let total = count;
    while (total < max && this.tryParseWithBacktrack(spec.item, itemId, itemOpts, ctx, "repetition")) {
      total++;
    }
    ctx.state.clearNames(spec.item, itemId);
    return total;
  }

  /**
   * Parse items in any order (unordered bag). Each step takes the first item,
   * in declaration order, that makes its first match or continues an earlier
   * one, and the steps repeat until none consumes a tile. A first match that
   * leaves a repeat's `min` pending is taken only when no item makes one that
   * does not. The bag fails when an item without a first match cannot match
   * empty once the steps end (see `specMatchesEmpty`). The rules are in
   * `docs/devs/call-spec-matching.md`.
   */
  private parseBagSpec(
    spec: BrainActionCallSpec & { type: "bag" },
    id: number,
    opts: ParseOpts,
    ctx: ActionCallContext
  ): boolean {
    const state = ctx.state;
    const itemOpts: ParseOpts = opts.inBagItem ? opts : { ...opts, inBagItem: true };
    const hasMin = state.layout(spec).hasMin;
    let progressed = true;
    while (progressed) {
      progressed =
        this.advanceBag(spec, id, itemOpts, ctx, "bounded") ||
        (hasMin && this.advanceBag(spec, id, itemOpts, ctx, "match"));
    }

    let k = 0;
    for (const item of spec.items) {
      if (!state.isFirstMatched(state.childId(spec, id, k)) && !specMatchesEmpty(item, state)) return false;
      k++;
    }
    return true;
  }

  /**
   * Take one step of a bag: the first item, in declaration order, that makes
   * its first match as `firstKind` directs or, when `firstKind` is `bounded`,
   * continues. Returns true when an item consumed tiles.
   */
  private advanceBag(
    spec: BrainActionCallSpec & { type: "bag" },
    id: number,
    itemOpts: ParseOpts,
    ctx: ActionCallContext,
    firstKind: AttemptKind
  ): boolean {
    const state = ctx.state;
    let k = 0;
    for (const item of spec.items) {
      const itemId = state.childId(spec, id, k);
      if (!state.isFirstMatched(itemId)) {
        if (this.tryParseWithBacktrack(item, itemId, itemOpts, ctx, firstKind)) {
          state.setFirstMatched(itemId);
          state.setEnd(itemId, this.i);
          return true;
        }
      } else if (firstKind === "bounded" && this.continueBagItem(item, itemId, itemOpts, ctx)) {
        return true;
      }
      k++;
    }
    return false;
  }

  /**
   * Parse a conditional spec, recording the branch parsed: `then` when the
   * record holds the name its condition names (see `SpecMatchState.hasName`),
   * `else` otherwise. With no `else` and the condition unmet, it matches empty.
   */
  private parseConditionalSpec(
    spec: BrainActionCallSpec & { type: "conditional" },
    id: number,
    opts: ParseOpts,
    ctx: ActionCallContext
  ): boolean {
    if (ctx.state.hasName(spec.condition)) {
      ctx.state.set(id, 1);
      return this.parseCallSpec(spec.then, id + 1, opts, ctx);
    }
    if (spec.else) {
      ctx.state.set(id, 0);
      return this.parseCallSpec(spec.else, ctx.state.childId(spec, id, 1), opts, ctx);
    }
    return true;
  }

  /**
   * Parse an expression using Pratt parsing (top-down operator precedence):
   * the operand at the current tile (see `parseNud`), then the accessors and
   * infix operators after it (see `parseInfixTail`).
   */
  private parseExpression(opts: ParseOpts): Expr {
    const startPos = this.i;
    const left = this.parseNud(opts);
    return this.parseInfixTail(left, startPos, opts);
  }

  /**
   * Extend `left`, an operand parsed from `startPos`, with what follows it:
   * accessors and, in the `expression` value mode, value-producing shapers,
   * each wrapping what stands before it, then infix operators of at least
   * `opts.minOperatorPrecedence` (assignment right-associative), only
   * arithmetic ones in the `arithmetic` mode. An assignment whose target takes
   * none and is no error node is an error node holding target and value, of
   * code `AssignmentInArgumentValue` in an argument value, else of the
   * target's problem (`assignmentTargetDiag`); any other assignment there
   * reports that code on its operator tile and parses on. The rules:
   * docs/devs/call-spec-matching.md (N9, W2, Value Shapers).
   */
  private parseInfixTail(left: Expr, startPos: number, opts: ParseOpts): Expr {
    while (true) {
      const nextTok = this.peek();
      if (!nextTok || opts.stop(nextTok)) {
        break;
      }

      // Field accessor tiles bind at maximum precedence (tighter than any operator).
      // They wrap the left expression in a FieldAccessExpr:
      //   [$pos] [x]  ->  FieldAccess(variable(pos), "x")
      if (nextTok.kind === "accessor") {
        this.consume();
        const accessorTok = nextTok as BrainTileAccessorDef;
        left = {
          nodeId: this.nextNodeId(),
          kind: "fieldAccess",
          object: left,
          accessor: accessorTok,
          span: { from: startPos, to: this.i },
        };
        continue;
      }

      // A value-producing shaper reads the operand before it; an argument value
      // of a sensor or a shaper, `arithmetic`, ends at it (see `valueShaperTile`).
      const shaperTok = opts.valueMode === "expression" ? valueShaperTile(nextTok) : undefined;
      if (shaperTok !== undefined) {
        left = this.parseActionCall(shaperTok, opts, left, startPos);
        continue;
      }

      if (nextTok.kind !== "operator") {
        break;
      }

      const opTok = nextTok as BrainTileOperatorDef;
      const op = opTok.op;

      // A prefix operator begins a further operand; it takes no left operand.
      if (op.parse.fixity === "prefix") {
        break;
      }

      if (opts.valueMode === "arithmetic" && !isArithmeticOperator(op.id)) {
        break;
      }

      const opPrecedence = op.parse.precedence;
      if (opPrecedence < opts.minOperatorPrecedence) {
        break; // Precedence too low, let parent handle it
      }

      const opPos = this.i;
      this.consume(); // Consume operator

      // Parse right-hand side with adjusted precedence
      const right = this.parseExpression({
        stop: opts.stop,
        minOperatorPrecedence: op.id === CoreOpId.Assign ? opPrecedence : opPrecedence + 1,
        valueMode: opts.valueMode,
        inArgumentValue: opts.inArgumentValue,
        leavesArgumentWords: opts.leavesArgumentWords,
      });

      if (op.id === CoreOpId.Assign) {
        const code = ParseDiagCode.AssignmentInArgumentValue;
        const message = `An assignment cannot be the value of an argument`;
        // A target that is an error node is its own problem and is not judged.
        const target = left.kind === "errorExpr" || takesAssignment(left) ? left : undefined;
        if (target === undefined) {
          const diag: ErrorExprDiag =
            opts.inArgumentValue === true
              ? { code, message, span: { from: startPos, to: this.i } }
              : this.assignmentTargetDiag(left, startPos);
          return mkErrorExpr(this.nextNodeId(), diag, left, right);
        }
        if (opts.inArgumentValue === true) this.diags.push({ code, message, span: { from: opPos, to: opPos + 1 } });
        left = {
          nodeId: this.nextNodeId(),
          kind: "assignment",
          operator: opTok,
          target,
          value: right,
          span: { from: startPos, to: this.i },
        };
      } else {
        left = {
          nodeId: this.nextNodeId(),
          kind: "binaryOp",
          operator: opTok,
          left,
          right,
          span: { from: startPos, to: this.i },
        };
      }
    }

    return left;
  }

  /**
   * The diagnostic of an assignment, from `startPos` to the current tile, whose
   * target `target` takes no assignment: `InvalidAssignmentTarget` for a target
   * that is neither a variable nor a field access, `ReadOnlyFieldAssignment` for
   * a read-only field, and `ReadOnlyResultFieldAssignment` for a writable field
   * on a read-only base (a field with storage on a base with none).
   */
  private assignmentTargetDiag(target: Expr, startPos: number): ErrorExprDiag {
    const span = { from: startPos, to: this.i };
    if (target.kind !== "fieldAccess") {
      return {
        code: ParseDiagCode.InvalidAssignmentTarget,
        message: `Invalid assignment target - expected variable or field access`,
        span,
      };
    }
    if (target.accessor.readOnly) {
      const fieldLabel = tileLabel(target.accessor, this.localizer);
      return {
        code: ParseDiagCode.ReadOnlyFieldAssignment,
        message: `Cannot assign to read-only field "${fieldLabel}"`,
        span,
        params: { fieldName: target.accessor.fieldName, fieldLabel },
      };
    }
    const described = describeReadOnlyResultAssignment(target, this.localizer);
    return {
      code: ParseDiagCode.ReadOnlyResultFieldAssignment,
      message: described.message,
      span,
      params: described.params,
    };
  }

  /**
   * Parse NUD (null denotation) - a token in prefix position - by the handler
   * of its kind. At the end of the side, at a tile `opts.stop` ends the
   * expression at, or, where `opts.leavesArgumentWords` holds, at an argument
   * word a call tile before it names (see `leavesWord`), no operand stands:
   * nothing is consumed and the operand is a zero-width error node reporting
   * `ExpectedExpressionInSubExpr`, so the tile is left to what it ends. Any
   * other tile that has no handler, or that its handler refuses (a non-prefix
   * operator, a control flow tile other than an opening parenthesis), is a
   * stray tile (see `parseStrayTile`).
   */
  private parseNud(opts: ParseOpts): Expr {
    const startPos = this.i;
    const tok = this.peek();
    if (!tok || opts.stop(tok) || (opts.leavesArgumentWords === true && this.leavesWord(tok, startPos))) {
      return mkErrorExpr(this.nextNodeId(), {
        code: ParseDiagCode.ExpectedExpressionInSubExpr,
        message: !tok
          ? `Expected expression, found end of input`
          : isArgumentWord(tok)
            ? `Expected expression before the argument word`
            : `Expected expression, found closing parenthesis`,
        span: { from: startPos, to: startPos },
      });
    }
    this.consume();

    const handler = this.nudHandlers.get(tok.kind);
    if (handler) {
      return handler(tok, startPos, opts);
    }
    return this.parseStrayTile(tok, startPos, opts);
  }

  /**
   * The error node of `tok`, a stray tile at `startPos` in operand position
   * that the parser has consumed (see `strayTileDiag`). When the tile after it
   * begins an operand, the node holds that operand (`expr`), parsed under
   * `opts`, so the expression goes on over the node as if the stray tile were
   * absent; otherwise it holds nothing and stands as the operand.
   */
  private parseStrayTile(tok: IBrainTileDef, startPos: number, opts: ParseOpts): ErrorExpr {
    const nodeId = this.nextNodeId();
    const diag = strayTileDiag(tok, { from: startPos, to: startPos + 1 });
    const operand = beginsOperand(this.peek()) ? this.parseNud(opts) : undefined;
    return mkErrorExpr(nodeId, diag, operand);
  }

  private parseNudLiteral(tok: IBrainTileDef, startPos: number, opts: ParseOpts): Expr {
    return {
      nodeId: this.nextNodeId(),
      kind: "literal",
      tileDef: tok as BrainTileLiteralDef,
      span: { from: startPos, to: this.i },
    };
  }

  private parseNudVariable(tok: IBrainTileDef, startPos: number, opts: ParseOpts): Expr {
    return {
      nodeId: this.nextNodeId(),
      kind: "variable",
      tileDef: tok as BrainTileVariableDef,
      span: { from: startPos, to: this.i },
    };
  }

  private parseNudOutput(tok: IBrainTileDef, startPos: number, opts: ParseOpts): Expr {
    return {
      nodeId: this.nextNodeId(),
      kind: "output",
      tileDef: tok as BrainTileOutputDef,
      span: { from: startPos, to: this.i },
    };
  }

  /**
   * Handle a sensor tile in operand position, wherever it stands: backs up to
   * the sensor tile and parses it with `parseActionCall`, so the sensor takes
   * every argument its call spec accepts and yields a `sensor` node with its
   * anonymous values, parameters, modifiers, and span. Accessors and operators
   * after the call apply to its result. Where a head-only sensor may stand is
   * a check of its own (see `validateHeadOnlySensors`).
   */
  private parseNudSensor(tok: IBrainTileDef, startPos: number, opts: ParseOpts): Expr {
    this.i = startPos;
    return this.parseActionCall(tok as BrainTileSensorDef, opts);
  }

  /**
   * Handle an operator in operand position: a prefix operator and its operand,
   * or a stray tile for any other operator (see `parseStrayTile`).
   */
  private parseNudOperator(tok: IBrainTileDef, startPos: number, opts: ParseOpts): Expr {
    const opTok = tok as BrainTileOperatorDef;
    const op = opTok.op;
    if (op.parse.fixity !== "prefix") return this.parseStrayTile(tok, startPos, opts);
    // Parse operand with same precedence as the operator (right-associative for unary)
    const right = this.parseExpression({
      stop: opts.stop,
      minOperatorPrecedence: op.parse.precedence,
      valueMode: opts.valueMode,
      inArgumentValue: opts.inArgumentValue,
      leavesArgumentWords: opts.leavesArgumentWords,
    });
    return {
      nodeId: this.nextNodeId(),
      kind: "unaryOp",
      operator: opTok,
      operand: right,
      span: { from: startPos, to: this.i },
    };
  }

  /**
   * Handle a control flow tile in prefix position. An opening parenthesis
   * starts a group, an ordinary expression. In a group with a matching closing
   * parenthesis (see `matchingCloseParen`), the tiles between the expression
   * and it are its surplus, not parsed: one error node over them, of the first
   * surplus tile's code (`followingTileDiag`), holding the expression; the
   * group consumes the parenthesis. A group with none ends at the first tile
   * its expression does not take, reports `ExpectedClosingParen`, and marks its
   * expression `unclosedAtTile` when that tile is before the end of the tiles.
   * A group with no expression holds the zero-width error node of the missing
   * one. Any other control flow tile is a stray tile (see `parseStrayTile`).
   */
  private parseNudControlFlow(tok: IBrainTileDef, startPos: number, opts: ParseOpts): Expr {
    const cfTok = tok as BrainTileControlFlowDef;
    if (cfTok.cfId === CoreControlFlowId.OpenParen) {
      const match = this.matchingCloseParen(startPos);
      const groupOpts: ParseOpts = {
        // Stop at closing paren or outer stop condition
        stop: (nextTok) => {
          if (
            nextTok &&
            nextTok.kind === "controlFlow" &&
            (nextTok as BrainTileControlFlowDef).cfId === CoreControlFlowId.CloseParen
          ) {
            return true;
          }
          return opts.stop(nextTok);
        },
        minOperatorPrecedence: 0, // Reset precedence inside parens
        valueMode: "expression",
        inArgumentValue: opts.inArgumentValue,
        // A group with no match lets a word end it and reach the calls outside.
        leavesArgumentWords: match === undefined ? opts.leavesArgumentWords : undefined,
      };
      let expr = this.parseExpression(groupOpts);
      if (match !== undefined && this.i < match) {
        const span = { from: this.i, to: match };
        expr = mkErrorExpr(this.nextNodeId(), followingTileDiag(this.src.get(this.i), span), expr);
        this.i = match;
      }

      // Expect and consume the closing parenthesis
      const closeParen = this.peek();
      if (
        closeParen?.kind === "controlFlow" &&
        (closeParen as BrainTileControlFlowDef).cfId === CoreControlFlowId.CloseParen
      ) {
        this.consume();
        markParenGroup(expr, "closed", { from: startPos, to: this.i });
        return expr;
      } else {
        // Missing closing paren - report error but return the inner expression for recovery
        this.diags.push({
          code: ParseDiagCode.ExpectedClosingParen,
          message: `Expected closing parenthesis`,
          span: { from: startPos, to: this.i },
        });
        markParenGroup(expr, "unclosed", { from: startPos, to: this.i });
        if (closeParen !== undefined) expr.unclosedAtTile = true;
        return expr;
      }
    }
    return this.parseStrayTile(tok, startPos, opts);
  }

  /**
   * The tile ids of the parameter words and modifiers `spec` names, anywhere
   * in its tree; computed once per spec.
   */
  private specWords(spec: BrainActionCallSpec): UniqueSet<string> {
    const known = this.wordsBySpec.get(spec);
    if (known !== undefined) return known;
    const names = new UniqueSet<string>();
    const visit = (node: BrainActionCallSpec): void => {
      if (node.type === "arg") {
        if (node.anonymous !== true) names.add(node.tileId);
        return;
      }
      for (const child of specChildren(node)) visit(child);
    };
    visit(spec);
    this.wordsBySpec.set(spec, names);
    return names;
  }

  /** Look at current token without consuming it */
  private peek(): IBrainTileDef | undefined {
    if (this.i >= this.to) {
      return undefined; // EOF
    }
    return this.src.get(this.i);
  }

  /** Consume current token and advance position */
  private consume(): IBrainTileDef | undefined {
    const tok = this.peek();
    if (tok) {
      this.i++;
    }
    return tok;
  }

  /**
   * The tile index of the closing parenthesis that matches the opening one at
   * tile index `at`, or undefined when it has none: the parenthesis tiles of
   * the parser's range paired as brackets pair, an opening one left unpaired
   * at the end having none. Reads the tiles alone; the pairing is computed
   * once, on first use.
   */
  private matchingCloseParen(at: number): number | undefined {
    return this.pairParens().get(at);
  }

  /**
   * The index of the innermost opening parenthesis with a matching closing
   * one whose group holds the tile at `at` (the parentheses themselves belong
   * to the group around them), or -1 when no such group holds it. A group with
   * no matching closing parenthesis holds no tile here.
   */
  private closedGroupAt(at: number): number {
    this.pairParens();
    return (this.closedGroups as List<number>).get(at - this.from);
  }

  /** The pairing of the parser range's parentheses (see `matchingCloseParen`), computed once. */
  private pairParens(): Dict<number, number> {
    if (this.matchedOpenParens !== undefined) return this.matchedOpenParens;
    const matched = new Dict<number, number>();
    const open = List.empty<number>();
    for (let k = this.from; k < this.to; k++) {
      const tok = this.src.get(k);
      if (tok.kind !== "controlFlow") continue;
      const cfId = (tok as BrainTileControlFlowDef).cfId;
      if (cfId === CoreControlFlowId.OpenParen) open.push(k);
      else if (cfId === CoreControlFlowId.CloseParen) {
        const opener = open.pop();
        if (opener !== undefined) matched.set(opener, k);
      }
    }
    const groups = List.empty<number>();
    const enclosing = List.empty<number>();
    const innermost = (): number => (enclosing.size() > 0 ? enclosing.get(enclosing.size() - 1) : -1);
    for (let k = this.from; k < this.to; k++) {
      if (enclosing.size() > 0 && matched.get(innermost()) === k) enclosing.pop();
      groups.push(innermost());
      if (matched.get(k) !== undefined) enclosing.push(k);
    }
    this.matchedOpenParens = matched;
    this.closedGroups = groups;
    return matched;
  }

  /**
   * Whether `tok`, at tile index `at`, is an argument word that a call tile
   * before it in the same group names: a sensor, actuator or shaper tile at a
   * lower index, held by the same groups that close (see `closedGroupAt`), whose
   * call spec has a parameter word or modifier of that tile id.
   */
  private leavesWord(tok: IBrainTileDef, at: number): boolean {
    if (!isArgumentWord(tok)) return false;
    const group = this.closedGroupAt(at);
    for (let k = at - 1; k >= this.from; k--) {
      const call = this.src.get(k);
      if (call.kind !== "sensor" && call.kind !== "actuator" && call.kind !== "shaper") continue;
      if (this.closedGroupAt(k) !== group) continue;
      const spec = (call as BrainTileSensorDef | BrainTileActuatorDef | BrainTileShaperDef).action.callDef.callSpec;
      if (this.specWords(spec).has(tok.tileId)) return true;
    }
    return false;
  }
}

//--------------------------------------------------
// Helpers

/**
 * The diagnostic of `tok`, a tile that begins no operand, over `span`: the
 * tile alone where it stands as an operand, or the whole surplus of a side or
 * a group that starts at it. An infix operator reports
 * `UnexpectedOperatorInExpression`, a control flow tile
 * `UnexpectedControlFlowInExpression`, a shaper `ShaperWithoutSignal`, any
 * other tile `UnexpectedTokenKindInExpression`.
 */
function strayTileDiag(tok: IBrainTileDef, span: Span): ErrorExprDiag {
  if (tok.kind === "shaper") {
    return {
      code: ParseDiagCode.ShaperWithoutSignal,
      message: `Shaper '${tok.tileId}' has no signal before it to read`,
      span,
      params: { tileId: tok.tileId, tileKind: tok.kind },
    };
  }
  if (tok.kind === "operator") {
    const opTok = tok as BrainTileOperatorDef;
    return {
      code: ParseDiagCode.UnexpectedOperatorInExpression,
      message: `Unexpected operator '${opTok.op.id}' in expression`,
      span,
      params: { tileId: opTok.tileId, operatorId: opTok.op.id },
    };
  }
  if (tok.kind === "controlFlow") {
    const cfTok = tok as BrainTileControlFlowDef;
    return {
      code: ParseDiagCode.UnexpectedControlFlowInExpression,
      message: `Unexpected control flow token '${cfTok.cfId}' in expression`,
      span,
      params: { tileId: cfTok.tileId, controlFlowId: cfTok.cfId },
    };
  }
  return {
    code: ParseDiagCode.UnexpectedTokenKindInExpression,
    message: `Unexpected token of kind '${tok.kind}' in expression`,
    span,
    params: { tileId: tok.tileId, tileKind: tok.kind },
  };
}

/**
 * The diagnostic, over `span`, of what starts at `tok` after a complete
 * expression that does not take it: for a shaper, `ShaperOutsideChain` when
 * it produces a bit (after a group's expression) and `ValueShaperAfterChain`
 * when it produces a value (after a trailing chain); a stray tile's (see
 * `strayTileDiag`) when `tok` begins no operand and no call,
 * `UnexpectedActionCallAfterExpression` when it is an actuator, else
 * `UnexpectedExpressionAfterExpression`.
 */
function followingTileDiag(tok: IBrainTileDef, span: Span): ErrorExprDiag {
  if (tok.kind === "shaper") {
    const params = { tileId: tok.tileId, tileKind: tok.kind };
    if (valueShaperTile(tok) !== undefined) {
      return {
        code: ParseDiagCode.ValueShaperAfterChain,
        message: `Shaper '${tok.tileId}' produces a value, so it stands before the chain of shapers at the end of a side`,
        span,
        params,
      };
    }
    return {
      code: ParseDiagCode.ShaperOutsideChain,
      message: `Shaper '${tok.tileId}' stands only in the chain at the end of a side, outside every group`,
      span,
      params,
    };
  }
  const call = statementCallTile(tok);
  if (call !== undefined) {
    return {
      code: ParseDiagCode.UnexpectedActionCallAfterExpression,
      message: `Unexpected action call '${call.tileId}' after expression`,
      span,
      params: { tileId: call.tileId },
    };
  }
  if (!beginsOperand(tok)) return strayTileDiag(tok, span);
  return {
    code: ParseDiagCode.UnexpectedExpressionAfterExpression,
    message: `Unexpected expression after previous expression`,
    span,
  };
}

/**
 * The shaper `tok` is when the trailing chain of a side takes it: a shaper
 * that reads and produces a bit. Undefined for every other tile and for
 * `undefined`, the end of the side.
 */
function chainShaperTile(tok: IBrainTileDef | undefined): BrainTileShaperDef | undefined {
  if (tok?.kind !== "shaper") return undefined;
  const signature = (tok as BrainTileShaperDef).signature;
  return signature.reads === "bit" && signature.produces === "bit" ? (tok as BrainTileShaperDef) : undefined;
}

/**
 * The shaper `tok` is when it produces a value, which binds to the operand
 * before it in an `expression` value (see `parseInfixTail`). Undefined for
 * every other tile.
 */
function valueShaperTile(tok: IBrainTileDef): BrainTileShaperDef | undefined {
  if (tok.kind !== "shaper") return undefined;
  const shaper = tok as BrainTileShaperDef;
  return shaper.signature.produces === "value" ? shaper : undefined;
}

/** Whether `tok` is an argument word: a parameter word or a modifier. */
function isArgumentWord(tok: IBrainTileDef): boolean {
  return tok.kind === "parameter" || tok.kind === "modifier";
}

/** Whether `target` takes an assignment: a variable, or a field access that is an l-value (see `isLValue`). */
function takesAssignment(target: Expr): target is VariableExpr | FieldAccessExpr {
  return target.kind === "variable" || (target.kind === "fieldAccess" && isLValue(target));
}

/**
 * The statement-level call `tok` heads when it starts an expression of the
 * side: `tok` itself when it is an actuator, else undefined.
 */
function statementCallTile(tok: IBrainTileDef): BrainTileActuatorDef | undefined {
  if (tok.kind === "actuator") return tok as BrainTileActuatorDef;
  return undefined;
}

/**
 * The children of a call spec node, in order: a seq's or bag's items, a
 * choice's options, an optional's or repeat's item, a conditional's `then`
 * and then its `else` when present. An argument has none.
 */
function specChildren(spec: BrainActionCallSpec): readonly BrainActionCallSpec[] {
  switch (spec.type) {
    case "arg":
      return [];
    case "seq":
    case "bag":
      return spec.items;
    case "choice":
      return spec.options;
    case "optional":
    case "repeat":
      return [spec.item];
    case "conditional":
      return spec.else ? [spec.then, spec.else] : [spec.then];
    default: {
      const _exhaustive: never = spec;
      return _exhaustive;
    }
  }
}

/**
 * The type an anonymous argument takes, as its tile id spells it (`number` for
 * `anon.number`), or undefined when it accepts every type: its tile id names
 * no type, or names the core `any` type (`anon.any`).
 */
function anonTypeName(spec: BrainActionCallArgSpec): string | undefined {
  const parsed = parseTileId(spec.tileId);
  if (!parsed) return undefined;
  const kAnonPrefix = "anon.";
  if (!SU.startsWith(parsed.id, kAnonPrefix)) return undefined;
  const name = SU.substring(parsed.id, SU.length(kAnonPrefix));
  return name === CoreTypeNames.Any ? undefined : name;
}

/**
 * Whether an anonymous argument whose type at parse is `argType` (see
 * `anonymousArgTypeAtParse`) lies in `tier`, the tier of a bare value of type
 * `valueType`: in the `exact` tier when its type takes every value
 * (`takesEveryValue`) or is the value's, in the `converted` tier when its type
 * is one the tier holds, in the `any` tier always. An argument with no type at
 * parse lies only in the `any` tier.
 */
function tierTakes(tier: ChoiceTier, argType: TypeId | undefined, valueType: TypeId | undefined): boolean {
  if (tier.kind === "any") return true;
  if (argType === undefined) return false;
  if (tier.kind === "exact") return takesEveryValue(argType) || argType === valueType;
  return tier.converted.includes(argType);
}

/**
 * The type the anonymous argument `spec` takes at parse: the core `any` type
 * when it accepts every type (see `anonTypeName`), else the type its tile id
 * names as `typeRegistry` resolves that name, or undefined when no type has
 * it. An argument with no type here lies in no value's exact or converted
 * tier.
 */
export function anonymousArgTypeAtParse(spec: BrainActionCallArgSpec, typeRegistry: ITypeRegistry): TypeId | undefined {
  const name = anonTypeName(spec);
  return name === undefined ? CoreTypeIds.Any : typeRegistry.resolveByName(name);
}

/**
 * Whether a call spec node can match without any tile, with the names recorded
 * in `state`: an argument declared `required: false`, an optional, a repeat
 * with a `min` of 0, a choice with such an option, a seq or bag of such items,
 * and a conditional whose branch its condition picks can (its `then` when the
 * name is recorded, else its `else`; with no `else` it can).
 */
function specMatchesEmpty(spec: BrainActionCallSpec, state: SpecMatchState): boolean {
  switch (spec.type) {
    case "arg":
      return spec.required === false;
    case "optional":
      return true;
    case "conditional":
      if (state.hasName(spec.condition)) return specMatchesEmpty(spec.then, state);
      return spec.else === undefined || specMatchesEmpty(spec.else, state);
    case "repeat":
      return (spec.min ?? 0) === 0;
    case "seq":
    case "bag":
      for (const item of spec.items) {
        if (!specMatchesEmpty(item, state)) return false;
      }
      return true;
    case "choice":
      for (const option of spec.options) {
        if (specMatchesEmpty(option, state)) return true;
      }
      return false;
    default: {
      const _exhaustive: never = spec;
      return _exhaustive;
    }
  }
}

//--------------------------------------------------
// Public API

/**
 * Parse a slice of brain tiles into an {@link ParseResult}.
 *
 * @param src - The full source list of tiles.
 * @param conversions - Conversion registry the type of an argument value is resolved with.
 * @param typeRegistry - Type registry the type of an argument value is resolved with.
 * @param localizer - Locale the diagnostics name tiles in.
 * @param to - Exclusive end index (`-1` means end of `src`).
 * @param from - Inclusive start index.
 * @param startNodeId - First node id to assign during parsing; the result's `nextNodeId` continues from here.
 */
export function parseBrainTiles(
  src: ReadonlyList<IBrainTileDef>,
  conversions: IConversionRegistry,
  typeRegistry: ITypeRegistry,
  localizer: Localizer,
  to: number = -1,
  from: number = 0,
  startNodeId: number = 0
): ParseResult {
  const parser = new BrainParser(src, conversions, typeRegistry, localizer, to, from, startNodeId);
  return parser.parse();
}

/**
 * Parse `src`, the start of a side that more tiles may follow, with its end
 * open: in a call's spec matching, an attempt that consumed a tile and falls
 * short only for want of a further tile is kept, its arguments in the call,
 * and the call is marked `incomplete`; everything else parses as
 * `parseBrainTiles` parses it. The rule is in `docs/devs/call-spec-matching.md`
 * ("Open-End Parsing").
 */
export function parseBrainTilesOpenEnd(
  src: ReadonlyList<IBrainTileDef>,
  conversions: IConversionRegistry,
  typeRegistry: ITypeRegistry,
  localizer: Localizer
): ParseResult {
  return new BrainParser(src, conversions, typeRegistry, localizer, -1, 0, 0, true).parse();
}

/**
 * Whether `tok` begins an operand: a literal (nil, boolean and enum literals
 * included), a page tile, a variable, an output, a sensor, an opening
 * parenthesis, or a prefix operator. False for every other tile, and for
 * `undefined`, the end of the side.
 */
export function beginsOperand(tok: IBrainTileDef | undefined): boolean {
  if (tok === undefined) return false;
  switch (tok.kind) {
    case "literal":
    case "page":
    case "variable":
    case "output":
      return true;
    case "sensor":
      return true;
    case "controlFlow":
      return (tok as BrainTileControlFlowDef).cfId === CoreControlFlowId.OpenParen;
    case "operator":
      return (tok as BrainTileOperatorDef).op.parse.fixity === "prefix";
    default:
      return false;
  }
}

/**
 * Validate that every tile in a rule side's tile list is allowed on that side
 * by its placement flags. A tile with no placement flags is allowed on either
 * side. Returns one {@link ParseDiagCode.TilePlacementSideMismatch} diagnostic
 * per offending tile, spanning the tile's index in `tiles`, naming the tile by
 * its {@link tileLabel} in `localizer`'s locale.
 */
export function validateTilePlacement(
  tiles: ReadonlyList<IBrainTileDef>,
  side: RuleSide,
  localizer: Localizer
): List<ParseDiag> {
  const diags = List.empty<ParseDiag>();
  for (let i = 0; i < tiles.size(); i++) {
    const tile = tiles.get(i);
    const placement = tile.placement;
    if (placement !== undefined && (placement & side) === 0) {
      const label = tileLabel(tile, localizer);
      const sideName = side === RuleSide.When ? "WHEN" : "DO";
      diags.push({
        code: ParseDiagCode.TilePlacementSideMismatch,
        message: `Tile "${label}" cannot be used on the ${sideName} side`,
        span: { from: i, to: i + 1 },
        params: { tileId: tile.tileId, tileLabel: label, side },
      });
    }
  }
  return diags;
}

/**
 * Whether the tile at `index` of a side's `tiles` stands at the side's head:
 * every tile before it is a prefix operator or an opening parenthesis. `index`
 * may be the tile count, the position after the tiles. The head of a WHEN side
 * is the one place a head-only sensor stands (see `isHeadOnlyTileDef`).
 */
export function isSideHead(tiles: ReadonlyList<IBrainTileDef>, index: number): boolean {
  for (let i = 0; i < index; i++) {
    const tile = tiles.get(i);
    if (tile.kind === "operator" && (tile as BrainTileOperatorDef).op.parse.fixity === "prefix") continue;
    if (tile.kind === "controlFlow" && (tile as BrainTileControlFlowDef).cfId === CoreControlFlowId.OpenParen) continue;
    return false;
  }
  return true;
}

/**
 * The calls of `exprs`, the parse of a side's `tiles`, at any depth, that a
 * head-only sensor heads (see `isHeadOnlyTileDef`) and whose tile is not at the
 * side's head (see `isSideHead`), in no set order. A tile the parse holds in no
 * call node, as in an unparsed surplus, is not among them.
 */
export function headOnlySensorsOffHead(
  tiles: ReadonlyList<IBrainTileDef>,
  exprs: ReadonlyList<Expr>
): List<SensorExpr> {
  const offHead = List.empty<SensorExpr>();
  mapExprs(exprs).forEach((node) => {
    if (node.kind !== "sensor" || !isHeadOnlyTileDef(node.tileDef)) return;
    if (!isSideHead(tiles, node.span.from)) offHead.push(node);
  });
  return offHead;
}

/**
 * Validate that every head-only sensor call of a WHEN side's `tiles` stands at
 * the side's head (see `headOnlySensorsOffHead`, over `exprs`, the parse of
 * `tiles`). Returns one {@link ParseDiagCode.HeadOnlySensorOutOfPosition}
 * diagnostic per offending call, spanning its sensor tile, naming the tile by
 * its {@link tileLabel} in `localizer`'s locale.
 */
export function validateHeadOnlySensors(
  tiles: ReadonlyList<IBrainTileDef>,
  exprs: ReadonlyList<Expr>,
  localizer: Localizer
): List<ParseDiag> {
  const diags = List.empty<ParseDiag>();
  const offHead = headOnlySensorsOffHead(tiles, exprs);
  for (let i = 0; i < offHead.size(); i++) {
    const sensor = offHead.get(i);
    const label = tileLabel(sensor.tileDef, localizer);
    insertInTileOrder(diags, {
      code: ParseDiagCode.HeadOnlySensorOutOfPosition,
      message: `Tile "${label}" can only start a WHEN side`,
      span: { from: sensor.span.from, to: sensor.span.from + 1 },
      params: { tileId: sensor.tileDef.tileId, tileLabel: label },
    });
  }
  return diags;
}

/**
 * Validate that no tile declaring
 * {@link CoreCapabilityBits.RequiresPrecedingSiblingRule} appears in a rule with
 * no rule above it at its own nesting level (`hasPrecedingSibling` false).
 * Returns one {@link ParseDiagCode.NoPrecedingSiblingRule} diagnostic per
 * offending tile, spanning the tile's index in `tiles`, naming the tile by its
 * {@link tileLabel} in `localizer`'s locale.
 */
export function validatePrecedingSiblingConsumers(
  tiles: ReadonlyList<IBrainTileDef>,
  hasPrecedingSibling: boolean,
  localizer: Localizer
): List<ParseDiag> {
  const diags = List.empty<ParseDiag>();
  if (hasPrecedingSibling) return diags;
  for (let i = 0; i < tiles.size(); i++) {
    const tile = tiles.get(i);
    if (precedingSiblingConsumerEligible(tile, hasPrecedingSibling)) continue;
    const label = tileLabel(tile, localizer);
    diags.push({
      code: ParseDiagCode.NoPrecedingSiblingRule,
      message: `Tile "${label}" needs a rule above it at the same level`,
      span: { from: i, to: i + 1 },
      params: { tileId: tile.tileId, tileLabel: label },
    });
  }
  return diags;
}

/**
 * Validate that a rule's trigger mode has the preceding sibling it reads.
 * `otherwise` complements the rule above it and `then` follows the rule above
 * it, so neither is legal in the first rule at its own nesting level; each
 * reports its own code, spanning the head of the WHEN side.
 *
 * @param trigger - The rule's trigger mode.
 * @param hasPrecedingSibling - Whether the rule has a rule above it at its own
 *   nesting level.
 * @returns One diagnostic when the mode needs a preceding sibling and has none,
 *   an empty list otherwise.
 */
export function validateTriggerMode(trigger: RuleTriggerMode, hasPrecedingSibling: boolean): List<ParseDiag> {
  const diags = List.empty<ParseDiag>();
  if (hasPrecedingSibling || trigger === RuleTriggerMode.When) {
    return diags;
  }
  const otherwiseMode = trigger === RuleTriggerMode.Otherwise;
  diags.push({
    code: otherwiseMode
      ? ParseDiagCode.OtherwiseTriggerNoPrecedingSiblingRule
      : ParseDiagCode.ThenTriggerNoPrecedingSiblingRule,
    message: otherwiseMode
      ? "An 'otherwise' rule needs a rule above it at the same level to complement"
      : "A 'then' rule needs a rule above it at the same level to follow",
    span: { from: 0, to: 0 },
  });
  return diags;
}

/**
 * Validate that every output tile of a rule side sees a provider of its
 * `outputKey` (see `providersSeenAt`, over `exprs`, the parse of `tiles`, and
 * `surroundings`, see `sideSurroundings`). Returns one
 * {@link ParseDiagCode.OutputTileMissingProvider} diagnostic per offending
 * tile, spanning the tile's index in `tiles`, naming the tile by its
 * {@link tileLabel} in `localizer`'s locale.
 */
export function validateOutputProviders(
  tiles: ReadonlyList<IBrainTileDef>,
  exprs: ReadonlyList<Expr>,
  surroundings: ProviderScope,
  localizer: Localizer
): List<ParseDiag> {
  const diags = List.empty<ParseDiag>();
  for (let i = 0; i < tiles.size(); i++) {
    const tile = tiles.get(i);
    if (tile.kind !== "output") continue;
    if (!missingOutput(tile, providersSeenAt(tiles, exprs, i, surroundings))) continue;
    const label = tileLabel(tile, localizer);
    diags.push({
      code: ParseDiagCode.OutputTileMissingProvider,
      message: `Tile "${label}" needs the action that gives its value before it in this rule, or in a rule around it`,
      span: { from: i, to: i + 1 },
      params: { tileId: tile.tileId, tileLabel: label, outputKey: (tile as BrainTileOutputDef).outputKey },
    });
  }
  return diags;
}

/**
 * Whether a tile is valid with respect to the WHEN result available at its
 * position. A tile that declares `consumesWhenResult(T)` requires a WHEN
 * result fitting `T` as a target (`fitValueToTarget`): it is valid only when
 * `availableType` is present and is `T`, converts to `T`, or `T` takes every
 * value. A tile that declares nothing is always valid.
 */
export function whenResultConsumerEligible(
  tileDef: IBrainTileDef,
  availableType: TypeId | undefined,
  conversions: IConversionRegistry
): boolean {
  const required = tileDef.consumesWhenResult();
  if (required === undefined) return true;
  return availableType !== undefined && fitValueToTarget(availableType, required, conversions) !== undefined;
}

/**
 * Validate that every tile in a rule side's tile list that declares
 * `consumesWhenResult(T)` has a compatible WHEN result available:
 * `availableWhenResultType` must be present and be `T` exactly or convert to
 * `T`. Returns one {@link ParseDiagCode.TileWhenResultUnavailable} diagnostic
 * per offending tile, spanning the tile's index in `tiles`, naming the tile by
 * its {@link tileLabel} in `localizer`'s locale. The message names the
 * required type by its registered name when `typeRegistry` knows it.
 */
export function validateWhenResultConsumers(
  tiles: ReadonlyList<IBrainTileDef>,
  availableWhenResultType: TypeId | undefined,
  conversions: IConversionRegistry,
  typeRegistry: ITypeRegistry,
  localizer: Localizer
): List<ParseDiag> {
  const diags = List.empty<ParseDiag>();
  for (let i = 0; i < tiles.size(); i++) {
    const tile = tiles.get(i);
    if (whenResultConsumerEligible(tile, availableWhenResultType, conversions)) continue;
    const required = tile.consumesWhenResult()!;
    const label = tileLabel(tile, localizer);
    const typeName = typeRegistry.get(required)?.name ?? required;
    diags.push({
      code: ParseDiagCode.TileWhenResultUnavailable,
      message: `Tile "${label}" requires the WHEN to produce a ${typeName} result, but no compatible WHEN result is available here`,
      span: { from: i, to: i + 1 },
      params: {
        tileId: tile.tileId,
        tileLabel: label,
        expectedTypeIds: List.from([required]),
        actualTypeIds: availableWhenResultType === undefined ? undefined : List.from([availableWhenResultType]),
      },
    });
  }
  return diags;
}

/**
 * The visible sensor tiles in `catalogs` whose `capabilities()` cover every bit
 * in `neededBits`, deduplicated by label, in catalog order. Each label is the
 * tile's {@link tileLabel} in `localizer`'s locale. `labels` and
 * `tileIds` are parallel: entry `i` of each names the same tile.
 */
function capabilityProviders(
  neededBits: List<number>,
  catalogs: ReadonlyList<ITileCatalog>,
  localizer: Localizer
): { labels: List<string>; tileIds: List<string> } {
  const labels = List.empty<string>();
  const tileIds = List.empty<string>();
  const seen = new UniqueSet<string>();
  for (let ci = 0; ci < catalogs.size(); ci++) {
    const all = catalogs.get(ci).getAll();
    for (let i = 0; i < all.size(); i++) {
      const tile = all.get(i);
      if (tile.kind !== "sensor" || tile.hidden === true || tile.deprecated === true) continue;
      const provided = tile.capabilities();
      if (provided.isEmpty()) continue;
      let coversAll = true;
      for (let b = 0; b < neededBits.size(); b++) {
        if (provided.get(neededBits.get(b)) === 0) {
          coversAll = false;
          break;
        }
      }
      if (!coversAll) continue;
      const label = tileLabel(tile, localizer);
      if (seen.has(label)) continue;
      seen.add(label);
      labels.push(label);
      tileIds.push(tile.tileId);
    }
  }
  return { labels, tileIds };
}

/**
 * Validate that every tile of a rule side sees providers covering its
 * `requirements()` bits (see `providersSeenAt`, over `exprs`, the parse of
 * `tiles`, and `surroundings`, see `sideSurroundings`). Returns one
 * {@link ParseDiagCode.TileRequirementsNotProvided} diagnostic per offending
 * tile, spanning the tile's index in `tiles`, naming the tile by its
 * {@link tileLabel} in `localizer`'s locale. The message suggests the
 * sensors of `catalogs` that provide the missing bits, by the same label.
 */
export function validateCapabilityRequirements(
  tiles: ReadonlyList<IBrainTileDef>,
  exprs: ReadonlyList<Expr>,
  surroundings: ProviderScope,
  catalogs: ReadonlyList<ITileCatalog>,
  localizer: Localizer
): List<ParseDiag> {
  const diags = List.empty<ParseDiag>();
  for (let i = 0; i < tiles.size(); i++) {
    const tile = tiles.get(i);
    if (tile.requirements().isEmpty()) continue;
    const uncovered = missingCapabilities(tile, providersSeenAt(tiles, exprs, i, surroundings));
    if (uncovered.size() === 0) continue;
    const label = tileLabel(tile, localizer);
    const providers = capabilityProviders(uncovered, catalogs, localizer);
    let providerText = "";
    for (let j = 0; j < providers.labels.size(); j++) {
      if (j > 0) providerText += " or ";
      providerText += `"${providers.labels.get(j)}"`;
    }
    const message =
      providers.labels.size() > 0
        ? `Tile "${label}" needs a sensor like ${providerText} before it in this rule, or in a rule around it`
        : `Tile "${label}" needs a providing sensor before it in this rule, or in a rule around it`;
    diags.push({
      code: ParseDiagCode.TileRequirementsNotProvided,
      message,
      span: { from: i, to: i + 1 },
      params: {
        tileId: tile.tileId,
        tileLabel: label,
        providerTileIds: providers.tileIds.size() > 0 ? providers.tileIds.asReadonly() : undefined,
      },
    });
  }
  return diags;
}

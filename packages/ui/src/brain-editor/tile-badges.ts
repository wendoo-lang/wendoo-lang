import type {
  ActuatorExpr,
  AssignmentExpr,
  BinaryOpExpr,
  EmptyExpr,
  ErrorExpr,
  Expr,
  ExprVisitor,
  FieldAccessExpr,
  IBrainActionTileDef,
  IBrainTileDef,
  LiteralExpr,
  ModifierExpr,
  OutputExpr,
  ParameterExpr,
  ParseResult,
  SensorExpr,
  ShaperExpr,
  Span,
  UnaryOpExpr,
  VariableExpr,
} from "@wendoo/core/brain";
import { acceptExprVisitor, isActionTileDef } from "@wendoo/core/brain";
import type { DiagCode, TypeInfoDiag } from "@wendoo/core/brain/compiler";
import { callSpanOf, diagnosticSeverity, ParseDiagCode, TypeDiagCode } from "@wendoo/core/brain/compiler";

/** Badge attached to a tile in the editor to surface a parser or type-checker diagnostic. */
export interface TileBadge {
  /**
   * The badge's kind, drawn red for "error" and yellow for "warning": the
   * severity the build gives the diagnostic's code (see `diagBadgeKind`). A
   * broken-tile badge is an error.
   */
  type: "error" | "warning";
  message: string;
}

/**
 * The kind of badge a diagnostic of `code` takes: the severity
 * `diagnosticSeverity` gives the code, "error" for a problem that stops the
 * brain from building and "warning" for a problem the brain still builds with;
 * undefined for an "info" code, which takes no badge.
 */
export function diagBadgeKind(code: DiagCode): TileBadge["type"] | undefined {
  const severity = diagnosticSeverity(code);
  return severity === "info" ? undefined : severity;
}

/** Fixed, generic message shown on a rule tile whose underlying user-authored definition failed to compile. */
export const BROKEN_TILE_BADGE_MESSAGE = "Tile has a compile error";

/**
 * Overlays broken-tile error badges onto a per-side badge map. For each action
 * tile the `isBrokenTile` predicate reports broken, sets an error badge at that
 * tile's index, overriding any per-rule badge already present at that index.
 * Non-action tiles (which carry no `action` descriptor) are skipped. Mutates
 * and returns `badges`.
 */
export function applyBrokenTileBadges(
  tiles: readonly IBrainTileDef[],
  badges: Map<number, TileBadge>,
  isBrokenTile: (tile: IBrainActionTileDef) => boolean
): Map<number, TileBadge> {
  tiles.forEach((tileDef, index) => {
    if (isActionTileDef(tileDef) && isBrokenTile(tileDef)) {
      badges.set(index, { type: "error", message: BROKEN_TILE_BADGE_MESSAGE });
    }
  });
  return badges;
}

const parseDiagMessages: Record<number, string> = {
  [ParseDiagCode.UnexpectedActionCallAfterExpression]: "Unexpected action after expression",
  [ParseDiagCode.UnexpectedExpressionAfterExpression]: "Unexpected expression",
  [ParseDiagCode.ActionCallParseFailure]: "Missing or invalid action arguments",
  [ParseDiagCode.ExpectedExpressionInSubExpr]: "Expected expression",
  [ParseDiagCode.UnexpectedTokenKindInExpression]: "Unexpected token",
  [ParseDiagCode.UnexpectedOperatorInExpression]: "Unexpected operator",
  [ParseDiagCode.ExpectedClosingParen]: "Missing closing parenthesis",
  [ParseDiagCode.UnexpectedControlFlowInExpression]: "Unexpected control flow",
  [ParseDiagCode.NoPrecedingSiblingRule]: "Needs a rule above it",
  [ParseDiagCode.OtherwiseTriggerNoPrecedingSiblingRule]: "Needs a rule above it to complement",
  [ParseDiagCode.ThenTriggerNoPrecedingSiblingRule]: "Needs a rule above it to follow",
  [ParseDiagCode.UnknownOperator]: "Unknown operator",
  [ParseDiagCode.InvalidAssignmentTarget]: "Invalid assignment target",
  [ParseDiagCode.ReadOnlyFieldAssignment]: "Cannot assign to read-only field",
  [ParseDiagCode.ReadOnlyResultFieldAssignment]: "Cannot assign to a field of this value",
  [ParseDiagCode.TilePlacementSideMismatch]: "Cannot be used on this side",
  [ParseDiagCode.OutputTileMissingProvider]:
    "Needs the tile that gives this value, placed before it or in a rule around it",
  [ParseDiagCode.TileRequirementsNotProvided]: "Needs another tile before it, or in a rule around it",
  [ParseDiagCode.TileWhenResultUnavailable]: "Needs a WHEN that gives the right kind of result",
  [ParseDiagCode.AssignmentInArgumentValue]: "An assignment cannot be an argument value",
  [ParseDiagCode.HeadOnlySensorOutOfPosition]: "Can only start a WHEN side",
  [ParseDiagCode.ShaperWithoutSignal]: "Needs a signal before it to read",
  [ParseDiagCode.ShaperOutsideChain]: "Can only end a WHEN side",
  [ParseDiagCode.ValueShaperAfterChain]: "Must come before the shapers that end the side",
};

const typeDiagMessages: Record<number, string> = {
  [TypeDiagCode.NoOverloadForBinaryOp]: "No matching operator for these types",
  [TypeDiagCode.NoOverloadForUnaryOp]: "No matching operator for this type",
  [TypeDiagCode.DataTypeMismatch]: "Type mismatch",
  [TypeDiagCode.TileTypeMismatch]: "Type mismatch",
  [TypeDiagCode.TileNotFound]: "Tile not found",
  [TypeDiagCode.DataTypeConverted]: "Type conversion applied",
  [TypeDiagCode.AccessorBaseTypeMismatch]: "This field does not belong to this value",
};

function diagMessage(code: number): string {
  return parseDiagMessages[code] ?? typeDiagMessages[code] ?? "Parse error";
}

/** The diagnostics a rule's trigger mode raises where its position rejects that mode. */
const triggerDiagCodes: readonly number[] = [
  ParseDiagCode.OtherwiseTriggerNoPrecedingSiblingRule,
  ParseDiagCode.ThenTriggerNoPrecedingSiblingRule,
];

/**
 * The badge a rule's trigger-mode switch carries, read from the WHEN-side parse
 * result the rule typechecked to: a badge summarising the trigger-mode
 * diagnostic that result holds, of that diagnostic's kind (`diagBadgeKind`),
 * and undefined where it holds none.
 */
export function computeTriggerBadge(parseResult: ParseResult): TileBadge | undefined {
  const diags = parseResult.diags;
  for (let i = 0; i < diags.size(); i++) {
    const code = diags.get(i).code;
    const kind = diagBadgeKind(code);
    if (triggerDiagCodes.includes(code) && kind !== undefined) {
      return { type: kind, message: diagMessage(code) };
    }
  }
  return undefined;
}

/**
 * Builds a nodeId -> Expr lookup from a per-side parse result's expression list.
 * Used to resolve TypeInfoDiag nodeIds to tile spans.
 */
export function buildNodeMap(parseResult: ParseResult): Map<number, Expr> {
  const map = new Map<number, Expr>();
  const collector = new NodeMapCollector(map);
  for (let i = 0; i < parseResult.exprs.size(); i++) {
    acceptExprVisitor(parseResult.exprs.get(i), collector);
  }
  return map;
}

/**
 * Computes a map of tile index -> badge from a per-side parse result and the
 * rule's type diagnostics, each on the span of the node `nodeMap` resolves, a
 * shaper's own call (`callSpanOf`) for a shaper node. A badge takes the kind of
 * its diagnostic (`diagBadgeKind`); an "info" one adds none. Every error node
 * paints the tiles of its span, the side's surplus included. Each diagnostic
 * then badges the first tile of its span no diagnostic of an equal or narrower
 * span has reached (the tile before an empty span); a warning leaves an
 * error's badge standing. An error left with no tile takes the first tile of
 * its span showing a warning; a warning left with none adds nothing.
 */
export function computeTileBadges(
  parseResult: ParseResult,
  typeDiags: ReadonlyArray<TypeInfoDiag>,
  nodeMap: Map<number, Expr>
): Map<number, TileBadge> {
  const badges = new Map<number, TileBadge>();
  const exprs = parseResult.exprs;

  if (exprs.size() === 0) return badges;

  const firstExprNodes = new Map<number, Expr>();
  acceptExprVisitor(exprs.get(0), new NodeMapCollector(firstExprNodes));
  for (const node of firstExprNodes.values()) {
    if (node.kind === "errorExpr") markSpanWithBadge(badges, node.span, node.code, "Parse error");
  }

  for (let i = 1; i < exprs.size(); i++) {
    const surplus = exprs.get(i);
    if (surplus.kind === "errorExpr") {
      markSpanWithBadge(badges, surplus.span, surplus.code, "Unexpected expression");
    }
  }

  // The width of the narrowest diagnostic that has reached each tile.
  const diagSpanWidth = new Map<number, number>();
  const placeDiag = (code: DiagCode, span: Span): void => {
    const kind = diagBadgeKind(code);
    if (kind === undefined) return;
    const msg = diagMessage(code);
    const width = span.to - span.from;
    const first = width === 0 && span.from > 0 ? span.from - 1 : span.from;
    const last = width === 0 && span.from > 0 ? span.from : span.to;
    for (let i = first; i < last; i++) {
      const prevWidth = diagSpanWidth.get(i);
      if (prevWidth !== undefined && width >= prevWidth) continue;
      diagSpanWidth.set(i, width);
      if (kind === "error" || badges.get(i)?.type !== "error") badges.set(i, { type: kind, message: msg });
      return;
    }
    // Left with no tile: an error takes the first tile of its span that shows a warning.
    if (kind !== "error") return;
    for (let i = first; i < last; i++) {
      if (badges.get(i)?.type === "warning") {
        badges.set(i, { type: kind, message: msg });
        return;
      }
    }
  };

  parseResult.diags.forEach((diag) => {
    placeDiag(diag.code, diag.span);
  });
  for (const diag of typeDiags) {
    const node = nodeMap.get(diag.nodeId);
    if (!node || !("span" in node) || !node.span) continue;
    placeDiag(diag.code, node.kind === "shaper" ? callSpanOf(node) : (node.span as Span));
  }

  return badges;
}

/** Marks every tile index in `span` with the badge of a diagnostic of `code` showing `message`. */
function markSpanWithBadge(badges: Map<number, TileBadge>, span: Span, code: DiagCode, message: string): void {
  for (let i = span.from; i < span.to; i++) {
    setBadge(badges, i, code, message);
  }
}

/**
 * Sets the badge of a diagnostic of `code` showing `message` on a tile index,
 * where an error badge already there is not replaced by a warning badge. An
 * "info" code sets nothing.
 */
function setBadge(badges: Map<number, TileBadge>, tileIndex: number, code: DiagCode, message: string): void {
  const kind = diagBadgeKind(code);
  if (kind === undefined) return;
  if (kind === "warning" && badges.get(tileIndex)?.type === "error") return;
  badges.set(tileIndex, { type: kind, message });
}

class NodeMapCollector implements ExprVisitor<void> {
  constructor(private readonly map: Map<number, Expr>) {}

  private add(expr: Expr & { nodeId: number }): void {
    this.map.set(expr.nodeId, expr);
  }

  visitBinaryOp(expr: BinaryOpExpr): void {
    this.add(expr);
    acceptExprVisitor(expr.left, this);
    acceptExprVisitor(expr.right, this);
  }
  visitUnaryOp(expr: UnaryOpExpr): void {
    this.add(expr);
    acceptExprVisitor(expr.operand, this);
  }
  visitLiteral(expr: LiteralExpr): void {
    this.add(expr);
  }
  visitVariable(expr: VariableExpr): void {
    this.add(expr);
  }
  visitOutput(expr: OutputExpr): void {
    this.add(expr);
  }
  visitAssignment(expr: AssignmentExpr): void {
    this.add(expr);
    acceptExprVisitor(expr.target, this);
    acceptExprVisitor(expr.value, this);
  }
  visitParameter(expr: ParameterExpr): void {
    this.add(expr);
    if (expr.value !== undefined) acceptExprVisitor(expr.value, this);
  }
  visitModifier(expr: ModifierExpr): void {
    this.add(expr);
  }
  visitActuator(expr: ActuatorExpr): void {
    this.add(expr);
    this.visitSlots(expr);
  }
  visitSensor(expr: SensorExpr): void {
    this.add(expr);
    this.visitSlots(expr);
  }
  visitShaper(expr: ShaperExpr): void {
    this.add(expr);
    acceptExprVisitor(expr.signal, this);
    this.visitSlots(expr);
  }
  visitFieldAccess(expr: FieldAccessExpr): void {
    this.add(expr);
    acceptExprVisitor(expr.object, this);
  }
  visitEmpty(expr: EmptyExpr): void {
    this.add(expr);
  }
  visitError(expr: ErrorExpr): void {
    this.add(expr);
    if (expr.expr) acceptExprVisitor(expr.expr, this);
    if (expr.trailing) acceptExprVisitor(expr.trailing, this);
  }

  private visitSlots(expr: ActuatorExpr | SensorExpr | ShaperExpr): void {
    for (const slotList of [expr.anons, expr.parameters, expr.modifiers]) {
      slotList.forEach((slot) => {
        acceptExprVisitor(slot.expr, this);
      });
    }
  }
}

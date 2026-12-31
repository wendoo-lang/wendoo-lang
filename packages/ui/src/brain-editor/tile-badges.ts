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
  /** True for the badge of a tile whose underlying user-authored definition failed to compile. */
  isOfBrokenTile?: true;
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
export const BROKEN_TILE_BADGE_MESSAGE = "The code of this tile has an error.";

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
      badges.set(index, { type: "error", message: BROKEN_TILE_BADGE_MESSAGE, isOfBrokenTile: true });
    }
  });
  return badges;
}

/** Shown where a tile stands after something that it cannot follow. */
const kDoesNotFollow = "This tile does not fit after the one before it.";
const kDoesNotFit = "This tile does not fit here.";
const kReadOnly = "The field here can be read but not set.";
const kNeedsRuleAbove = "This needs a rule above it, at the same level.";
const kIsUnknown = "This tile is not known here.";
const kWrongKind = "A different kind of value is needed here.";

/** What a badge says for each parse diagnostic, in words for someone new to brains. */
const parseDiagMessages: Record<number, string> = {
  [ParseDiagCode.UnexpectedActionCallAfterExpression]: kDoesNotFollow,
  [ParseDiagCode.UnexpectedExpressionAfterExpression]: kDoesNotFollow,
  [ParseDiagCode.ActionCallParseFailure]: "This tile needs something more, or something else, after it.",
  [ParseDiagCode.ExpectedExpressionInSubExpr]: "This tile needs a value after it.",
  [ParseDiagCode.UnexpectedTokenKindInExpression]: kDoesNotFit,
  [ParseDiagCode.UnexpectedOperatorInExpression]: "This tile needs a value before it.",
  [ParseDiagCode.ExpectedClosingParen]: "A closing parenthesis is missing.",
  [ParseDiagCode.UnexpectedControlFlowInExpression]: kDoesNotFit,
  [ParseDiagCode.NoPrecedingSiblingRule]: kNeedsRuleAbove,
  [ParseDiagCode.OtherwiseTriggerNoPrecedingSiblingRule]: kNeedsRuleAbove,
  [ParseDiagCode.ThenTriggerNoPrecedingSiblingRule]: kNeedsRuleAbove,
  [ParseDiagCode.UnknownOperator]: kIsUnknown,
  [ParseDiagCode.InvalidAssignmentTarget]: "Only a variable or a field can be set.",
  [ParseDiagCode.ReadOnlyFieldAssignment]: kReadOnly,
  [ParseDiagCode.ReadOnlyResultFieldAssignment]: kReadOnly,
  [ParseDiagCode.TilePlacementSideMismatch]: "This tile belongs on the other side of the rule.",
  [ParseDiagCode.OutputTileMissingProvider]:
    "This tile needs the tile that gives its value, before it or in a rule around it.",
  [ParseDiagCode.TileRequirementsNotProvided]: "This tile needs another one before it, or in a rule around it.",
  [ParseDiagCode.TileWhenResultUnavailable]: "This tile needs a result from WHEN that it can use.",
  [ParseDiagCode.AssignmentInArgumentValue]: "Nothing can be set inside another tile's value.",
  [ParseDiagCode.HeadOnlySensorOutOfPosition]: "This tile can only be the first in WHEN.",
  [ParseDiagCode.ShaperWithoutSignal]: "This tile has nothing before it to work on.",
  [ParseDiagCode.ShaperOutsideChain]: "This tile can only be at the end of WHEN.",
  [ParseDiagCode.ValueShaperAfterChain]: "This tile must stand further to the left.",
};

/** What a badge says for each type diagnostic that takes one. */
const typeDiagMessages: Record<number, string> = {
  [TypeDiagCode.NoOverloadForBinaryOp]: "These values do not work together.",
  [TypeDiagCode.NoOverloadForUnaryOp]: "This tile does not work with the value after it.",
  [TypeDiagCode.DataTypeMismatch]: kWrongKind,
  [TypeDiagCode.TileTypeMismatch]: kWrongKind,
  [TypeDiagCode.TileNotFound]: kIsUnknown,
  [TypeDiagCode.AccessorBaseTypeMismatch]: "This value does not have the field after it.",
};

function diagMessage(code: number): string {
  return parseDiagMessages[code] ?? typeDiagMessages[code] ?? "There is a problem with this tile.";
}

/**
 * Has the badge on each placeholder of a tile that the project no longer has,
 * as one from a removed library, say so. Mutates and returns `badges`.
 */
export function applyMissingTileBadges(
  tiles: readonly IBrainTileDef[],
  badges: Map<number, TileBadge>
): Map<number, TileBadge> {
  tiles.forEach((tileDef, index) => {
    const badge = badges.get(index);
    if (tileDef.kind === "missing" && badge) badges.set(index, { ...badge, message: kIsUnknown });
  });
  return badges;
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
    if (node.kind === "errorExpr") markSpanWithBadge(badges, node.span, node.code);
  }

  for (let i = 1; i < exprs.size(); i++) {
    const surplus = exprs.get(i);
    if (surplus.kind === "errorExpr") markSpanWithBadge(badges, surplus.span, surplus.code);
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

/** Marks every tile index in `span` with the badge of a diagnostic of `code`. */
function markSpanWithBadge(badges: Map<number, TileBadge>, span: Span, code: DiagCode): void {
  for (let i = span.from; i < span.to; i++) {
    setBadge(badges, i, code);
  }
}

/**
 * Sets the badge of a diagnostic of `code` on a tile index,
 * where an error badge already there is not replaced by a warning badge. An
 * "info" code sets nothing.
 */
function setBadge(badges: Map<number, TileBadge>, tileIndex: number, code: DiagCode): void {
  const kind = diagBadgeKind(code);
  if (kind === undefined) return;
  if (kind === "warning" && badges.get(tileIndex)?.type === "error") return;
  badges.set(tileIndex, { type: kind, message: diagMessage(code) });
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

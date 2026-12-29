import type { Expr, ParseResult, Span } from "@wendoo/core/brain";
import { callSpanOf, isChainShaper } from "@wendoo/core/brain/compiler";
import { CoreOpId } from "@wendoo/core/runtime";

/** The id of the operator joining `expr`'s two sides when it is an AND or an OR, else undefined. */
function joiningOperator(expr: Expr): string | undefined {
  if (expr.kind !== "binaryOp") return undefined;
  const id = expr.operator.op.id;
  return id === CoreOpId.And || id === CoreOpId.Or ? id : undefined;
}

/** The expressions standing directly inside `expr`. */
function partsOf(expr: Expr): Expr[] {
  switch (expr.kind) {
    case "binaryOp":
      return [expr.left, expr.right];
    case "unaryOp":
      return [expr.operand];
    case "assignment":
      return [expr.target, expr.value];
    case "fieldAccess":
      return [expr.object];
    case "parameter":
      return expr.value === undefined ? [] : [expr.value];
    case "errorExpr":
      return [expr.expr, expr.trailing].filter((part) => part !== undefined);
    case "sensor":
    case "actuator":
    case "shaper": {
      const args = [expr.anons, expr.parameters, expr.modifiers].flatMap((slots) => slots.toArray());
      return [...(expr.kind === "shaper" ? [expr.signal] : []), ...args.map((slot) => slot.expr)];
    }
    case "literal":
    case "variable":
    case "output":
    case "modifier":
    case "empty":
      return [];
  }
}

/** The tiles `expr` associates by itself, its groups' parentheses left out; undefined for a node that associates none. */
function associatedSpan(expr: Expr): Span | undefined {
  if (expr.kind === "empty" || expr.kind === "errorExpr") return undefined;
  return isChainShaper(expr) ? callSpanOf(expr) : expr.span;
}

/**
 * The tiles of one rule side that belong together, as `parseResult`, the
 * side's own parse, reads them: a span for each call with its arguments,
 * parameter with its value, operation with its operands, field access, and
 * parenthesized group, wherever it covers more than one tile. A chain of one
 * AND or OR operator is a single association; one joining the main conditions
 * of the side, or of a group, adds none of its own. A shaper ending the side
 * associates its own call alone. An error node is no association; what parsed
 * inside it is read as anywhere else. Spans are distinct and in tile order,
 * each before the spans inside it.
 */
export function associationSpans(parseResult: ParseResult): Span[] {
  const spans = new Map<string, Span>();
  const add = (span: Span): void => {
    if (span.to - span.from > 1) spans.set(`${span.from}-${span.to}`, span);
  };

  // `joinedBy` is the AND or OR of the chain `expr` stands directly in, and
  // "whole" where `expr` holds the main conditions of the side or of a group.
  const visit = (expr: Expr, joinedBy: string | undefined): void => {
    expr.groupSpans?.forEach(add);
    const context = expr.groupSpans === undefined ? joinedBy : "whole";
    const joins = joiningOperator(expr);
    const continuesChain = joins !== undefined && (context === "whole" || context === joins);
    const own = continuesChain ? undefined : associatedSpan(expr);
    if (own !== undefined) add(own);

    const holdsMainConditions = context === "whole" && (expr.kind === "errorExpr" || isChainShaper(expr));
    partsOf(expr).forEach((part, index) => {
      visit(part, holdsMainConditions && index === 0 ? "whole" : joins);
    });
  };

  parseResult.exprs.forEach((expr) => {
    visit(expr, "whole");
  });
  return [...spans.values()].sort((a, b) => a.from - b.from || b.to - a.to);
}

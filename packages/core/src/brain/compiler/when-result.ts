/**
 * The WHEN result a rule gives its DO side: the type of the value the runtime
 * captures at the end of the WHEN side, by the typing rule of `value-type.ts`.
 * The editor's check (`parseRule`), the build (`BrainCompiler`) and the tile
 * picker read it here.
 */

import { createDefaultLocalizer } from "../../localization/localizer";
import { CoreTypeIds, type IConversionRegistry, type ITypeRegistry, type TypeId } from "../../runtime";
import { type IBrainRuleDef, RuleSide, RuleTriggerMode } from "../interfaces";
import { parseBrainTiles } from "./parser";
import { type Expr, isChainShaper } from "./types";
import { isVoidType, valueTypeOf } from "./value-type";

/** Localizer of the parses here; their diagnostics are not read. */
const kWhenResultParseLocalizer = createDefaultLocalizer();

/**
 * The signal of the trailing chain `expr` ends in, the expression before its
 * first shaper (see `isChainShaper`); `expr` itself when it ends in no chain.
 * A value-producing shaper is part of the signal, as any operand is.
 */
export function chainSignalOf(expr: Expr): Expr {
  let signal = expr;
  while (isChainShaper(signal)) signal = signal.signal;
  return signal;
}

/** Whether the trailing chain `expr` ends in holds a shaper whose signature declares `inverts`. */
function chainInverts(expr: Expr): boolean {
  for (let link = expr; isChainShaper(link); link = link.signal) {
    const signature = link.tileDef.signature;
    if (signature.produces === "bit" && signature.inverts === true) return true;
  }
  return false;
}

/**
 * The WHEN-result type a parsed WHEN expression produces: the type of the
 * value the DO side reads, by `valueTypeOf` with `conversions` and
 * `typeRegistry` of the expression before its trailing chain
 * (`chainSignalOf`). A value-bearing event sensor yields its `outputType` and
 * a comparison yields `Boolean`. Returns undefined when the value has no such
 * type or has the void type, in either spelling (see `isVoidType`), and when
 * the chain holds an inverting shaper anywhere (`ShaperSignature`'s `inverts`).
 */
export function whenExprResultType(
  expr: Expr,
  conversions: IConversionRegistry,
  typeRegistry: ITypeRegistry
): TypeId | undefined {
  if (chainInverts(expr)) return undefined;
  const typeId = valueTypeOf(chainSignalOf(expr), conversions, typeRegistry);
  return typeId === undefined || isVoidType(typeId) ? undefined : typeId;
}

/**
 * The WHEN result a rule's own WHEN side gives its DO side. A WHEN side with
 * an expression (`whenExpr`, its first parsed expression) gives
 * `whenExprResultType` of it. An empty WHEN side (`whenExpr` undefined) gives
 * `Boolean` under an `otherwise` or `then` trigger, whose arming read
 * produces it, and under `when` the enclosing rule's result, which
 * `enclosingWhenResult` returns (undefined for a rule with none).
 */
export function ruleWhenResultType(
  whenExpr: Expr | undefined,
  trigger: RuleTriggerMode,
  enclosingWhenResult: () => TypeId | undefined,
  conversions: IConversionRegistry,
  typeRegistry: ITypeRegistry
): TypeId | undefined {
  if (whenExpr !== undefined) return whenExprResultType(whenExpr, conversions, typeRegistry);
  return trigger !== RuleTriggerMode.When ? CoreTypeIds.Boolean : enclosingWhenResult();
}

/**
 * Derives the type of a rule's WHEN result: the value the rule's DO side
 * reads, the WHEN side's value or, under a trailing chain, its signal's, by
 * `ruleWhenResultType` over the WHEN side parsed with `conversions` and
 * `typeRegistry` (`parseBrainTiles`), the enclosing rules read the same way.
 * Returns undefined when no typable WHEN result is produced.
 */
export function getRuleWhenResultType(
  ruleDef: IBrainRuleDef,
  conversions: IConversionRegistry,
  typeRegistry: ITypeRegistry
): TypeId | undefined {
  const whenTiles = ruleDef.when().tiles();
  const whenExpr =
    whenTiles.size() > 0
      ? parseBrainTiles(whenTiles, conversions, typeRegistry, kWhenResultParseLocalizer).exprs.get(0)
      : undefined;
  return ruleWhenResultType(
    whenExpr,
    ruleDef.trigger(),
    () => {
      const enclosing = ruleDef.ancestor();
      return enclosing !== undefined ? getRuleWhenResultType(enclosing, conversions, typeRegistry) : undefined;
    },
    conversions,
    typeRegistry
  );
}

/**
 * The WHEN-result type available to a tile placed on `ruleSide` of `ruleDef`.
 *
 * A DO-side tile reads this rule's own WHEN result (with the empty-WHEN ancestor
 * fall-through of `getRuleWhenResultType`). A WHEN-side tile reads the ancestor's
 * WHEN result -- the rule's own result is not captured while its WHEN is
 * being evaluated -- so a root rule's WHEN side has none. Each WHEN side is
 * read as `getRuleWhenResultType` reads it. Returns undefined when no rule is
 * supplied or no enclosing rule produces a typable WHEN result.
 */
export function availableWhenResultType(
  ruleDef: IBrainRuleDef | undefined,
  ruleSide: RuleSide,
  conversions: IConversionRegistry,
  typeRegistry: ITypeRegistry
): TypeId | undefined {
  if (ruleDef === undefined) return undefined;
  if (ruleSide === RuleSide.When) {
    const ancestor = ruleDef.ancestor();
    return ancestor ? getRuleWhenResultType(ancestor, conversions, typeRegistry) : undefined;
  }
  return getRuleWhenResultType(ruleDef, conversions, typeRegistry);
}

export { BrainCompiler, compileBrain } from "./brain-compiler";
export { ConstantPool } from "./constant-pool";
export {
  type BrainBuildDiagnostic,
  BrainBuildError,
  type BrainBuildResult,
  CompilationDiagCode,
  type DiagCode,
  type DiagnosticSeverity,
  type DiagParams,
  diagnosticSeverity,
  isBrainBuildError,
  LinkDiagCode,
  ParseDiagCode,
  summarizeBrainBuildDiagnostics,
  TypeDiagCode,
} from "./diagnostics";
export { BytecodeEmitter } from "./emitter";
export { argumentEvaluationOrder } from "./evaluation-order";
export { mapExprs } from "./expr-mapper";
export { runBrainLinkPipeline } from "./link-brain";
export { linkBrainProgram } from "./linker";
export {
  beginsOperand,
  parseBrainTiles,
  parseBrainTilesOpenEnd,
  validateCapabilityRequirements,
  validateOutputProviders,
  validatePrecedingSiblingConsumers,
  validateTriggerMode,
  validateWhenResultConsumers,
  whenResultConsumerEligible,
} from "./parser";
export {
  ancestorProviderScope,
  emptyProviderScope,
  type ProviderScope,
  providersMet,
  providersSeenAt,
  ruleSideSurroundings,
  sideSurroundings,
} from "./provider-scope";
export { actionFuncIds, reachableFunctions } from "./reachable-functions";
export type { CompilationDiag } from "./rule-compiler";
export { treeshakeProgram } from "./tree-shaker";
export type {
  ActuatorExpr,
  BinaryOpExpr,
  CallExpr,
  Expr,
  ExprVisitor,
  FieldAccessExpr,
  LiteralExpr,
  ParameterExpr,
  ParseDiag,
  ParseResult,
  SensorExpr,
  ShaperExpr,
  SlotExpr,
  Span,
  TypeInfoDiag,
  UnaryOpExpr,
  VariableExpr,
} from "./types";
export { acceptExprVisitor, callSpanOf, isChainShaper } from "./types";
export {
  checkedTypeOf,
  fitValueToTarget,
  isUnknownType,
  resolvesOverLeftOperand,
  takesEveryValue,
  type ValueFit,
  valueTypeOf,
} from "./value-type";
export {
  availableWhenResultType,
  getRuleWhenResultType,
  ruleWhenResultType,
  whenExprResultType,
} from "./when-result";

import type { Localizer } from "../../localization/localizer";
import { Dict } from "../../platform/dict";
import { List, type ReadonlyList } from "../../platform/list";
import { UniqueSet } from "../../platform/uniqueset";
import type { IConversionRegistry, ITypeRegistry, TypeId } from "../../runtime";
import type { Instr } from "../../runtime/bytecode";
import type { Value } from "../../runtime/value";
import { BitSet, type ReadonlyBitSet } from "../../util/bitset";
import { type IBrainTileDef, type ITileCatalog, RuleSide, RuleTriggerMode } from "../interfaces";
import { computeExpectedTypes } from "./expected-types";
import { mapExprs } from "./expr-mapper";
import { computeInferredTypes } from "./inferred-types";
import {
  parseBrainTiles,
  validateCapabilityRequirements,
  validateHeadOnlySensors,
  validateOutputProviders,
  validatePrecedingSiblingConsumers,
  validateTilePlacement,
  validateTriggerMode,
  validateWhenResultConsumers,
} from "./parser";
import { type ProviderScope, sideSurroundings } from "./provider-scope";
import type { Expr, ParseDiag, ParseResult, TypeEnv, TypeInfo, TypeInfoDiag } from "./types";
import { ruleWhenResultType } from "./when-result";

/** Combined parse + type-check result for a single rule's `when` and `do` sides. */
export interface TypecheckResult {
  /**
   * Result of compiling brain tiles to CST (concrete syntax tree). May contain multiple expressions
   * if there were parse errors. The first expression is always the main one. The rest are partial
   * expressions for error recovery and maximal information.
   */
  parseResult: ParseResult & {
    /**
     * Mapping of CST node IDs to their expressions.
     */
    nodes: Dict<number, Expr>;
  };
  /** Per-side parse results (before combining). Spans are relative to each side's tile list. */
  whenParseResult: ParseResult;
  doParseResult: ParseResult;
  /**
   * Type annotations and diagnostics generated from CST analysis (main expression only).
   */
  typeInfo: {
    typeEnv: TypeEnv;
    diags: ReadonlyList<TypeInfoDiag>;
  };
}

/**
 * Returns `result` with `extra` appended to its diagnostics, after the
 * parser's (or `result` unchanged when `extra` is empty).
 */
function appendParseDiags(result: ParseResult, extra: ReadonlyList<ParseDiag>): ParseResult {
  if (extra.size() === 0) {
    return result;
  }
  return { ...result, diags: List.from(result.diags.toArray()).concat(List.from(extra.toArray())) };
}

/**
 * Parse and type-check a rule's `when` and `do` tile lists, returning combined and per-side results
 * with each side's validator diagnostics (see the `validate*` functions of `parser.ts`).
 * @param inheritedOutputKeys - Output keys the ancestor rules provide (see `ancestorProviderScope`).
 * @param inheritedCapabilities - Capability bits the ancestor rules provide; gated tiles follow `providersSeenAt`.
 * @param inheritedWhenResultType - The nearest enclosing rule's WHEN-result type (see `getRuleWhenResultType`).
 * @param hasPrecedingSiblingRule - Whether a rule stands above this one at its nesting level; defaults to `true`.
 * @param trigger - The rule's trigger mode (see `validateTriggerMode`, `ruleWhenResultType`); defaults to `when`.
 */
export function parseRule(
  whenSrc: ReadonlyList<IBrainTileDef>,
  doSrc: ReadonlyList<IBrainTileDef>,
  catalogs: ReadonlyList<ITileCatalog>,
  conversions: IConversionRegistry,
  typeRegistry: ITypeRegistry,
  localizer: Localizer,
  inheritedOutputKeys?: UniqueSet<string>,
  inheritedCapabilities?: ReadonlyBitSet,
  inheritedWhenResultType?: TypeId,
  hasPrecedingSiblingRule: boolean = true,
  trigger: RuleTriggerMode = RuleTriggerMode.When
): TypecheckResult {
  const whenParsed = parseBrainTiles(whenSrc, conversions, typeRegistry, localizer);
  const doParsed = parseBrainTiles(doSrc, conversions, typeRegistry, localizer, -1, 0, whenParsed.nextNodeId);

  // What each side's tiles see from outside the side (see `sideSurroundings`).
  const ancestors: ProviderScope = {
    capabilities: inheritedCapabilities ?? new BitSet(),
    outputKeys: inheritedOutputKeys ?? new UniqueSet<string>(),
  };
  const whenSurroundings = sideSurroundings(RuleSide.When, whenSrc, ancestors);
  const doSurroundings = sideSurroundings(RuleSide.Do, whenSrc, ancestors);

  // The WHEN result available per side: WHEN-side tiles read the enclosing
  // rule's result; DO-side tiles read the one this rule's WHEN side gives.
  const whenSideWhenResult = inheritedWhenResultType;
  const doSideWhenResult = ruleWhenResultType(
    whenSrc.size() > 0 ? whenParsed.exprs.get(0) : undefined,
    trigger,
    () => inheritedWhenResultType,
    conversions,
    typeRegistry
  );

  // Each side also carries the placement, output-provider,
  // capability-requirement, WHEN-result, and preceding-sibling diagnostics for
  // its own tiles; the WHEN side additionally carries the head-only position
  // and trigger-mode diagnostics.
  const whenParseResult = appendParseDiags(
    appendParseDiags(
      appendParseDiags(
        appendParseDiags(
          appendParseDiags(
            appendParseDiags(
              appendParseDiags(whenParsed, validateTilePlacement(whenSrc, RuleSide.When, localizer)),
              validateHeadOnlySensors(whenSrc, whenParsed.exprs, localizer)
            ),
            validateOutputProviders(whenSrc, whenParsed.exprs, whenSurroundings, localizer)
          ),
          validateCapabilityRequirements(whenSrc, whenParsed.exprs, whenSurroundings, catalogs, localizer)
        ),
        validateWhenResultConsumers(whenSrc, whenSideWhenResult, conversions, typeRegistry, localizer)
      ),
      validatePrecedingSiblingConsumers(whenSrc, hasPrecedingSiblingRule, localizer)
    ),
    validateTriggerMode(trigger, hasPrecedingSiblingRule)
  );
  const doParseResult = appendParseDiags(
    appendParseDiags(
      appendParseDiags(
        appendParseDiags(
          appendParseDiags(doParsed, validateTilePlacement(doSrc, RuleSide.Do, localizer)),
          validateOutputProviders(doSrc, doParsed.exprs, doSurroundings, localizer)
        ),
        validateCapabilityRequirements(doSrc, doParsed.exprs, doSurroundings, catalogs, localizer)
      ),
      validateWhenResultConsumers(doSrc, doSideWhenResult, conversions, typeRegistry, localizer)
    ),
    validatePrecedingSiblingConsumers(doSrc, hasPrecedingSiblingRule, localizer)
  );

  // Combine parse results
  const allExprs = List.from(whenParseResult.exprs.toArray()).concat(List.from(doParseResult.exprs.toArray()));
  const allDiags = List.from(whenParseResult.diags.toArray()).concat(List.from(doParseResult.diags.toArray()));

  // Type checking across both when and do expressions
  const typeEnv: TypeEnv = new Dict<number, TypeInfo>();

  // Type check WHEN expressions
  for (let i = 0; i < whenParseResult.exprs.size(); i++) {
    const expr = whenParseResult.exprs.get(i);
    computeExpectedTypes(expr, typeEnv);
  }

  // Type check DO expressions
  for (let i = 0; i < doParseResult.exprs.size(); i++) {
    const expr = doParseResult.exprs.get(i);
    computeExpectedTypes(expr, typeEnv);
  }

  // Compute inferred types for both sides
  const typeDiags = List.empty<TypeInfoDiag>();
  for (let i = 0; i < whenParseResult.exprs.size(); i++) {
    const expr = whenParseResult.exprs.get(i);
    const diags = computeInferredTypes(expr, catalogs, typeEnv, conversions, typeRegistry, localizer);
    for (let j = 0; j < diags.size(); j++) {
      typeDiags.push(diags.get(j));
    }
  }
  for (let i = 0; i < doParseResult.exprs.size(); i++) {
    const expr = doParseResult.exprs.get(i);
    const diags = computeInferredTypes(expr, catalogs, typeEnv, conversions, typeRegistry, localizer);
    for (let j = 0; j < diags.size(); j++) {
      typeDiags.push(diags.get(j));
    }
  }
  return {
    parseResult: {
      exprs: allExprs,
      diags: allDiags,
      nextNodeId: doParseResult.nextNodeId,
      nodes: mapExprs(allExprs),
    },
    whenParseResult,
    doParseResult,
    typeInfo: {
      typeEnv,
      diags: typeDiags,
    },
  };
}

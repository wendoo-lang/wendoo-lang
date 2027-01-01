import { assertUnreachable, List } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import {
  ContextTypeIds,
  CoreOpId,
  CoreTypeIds,
  conversionFnName,
  type EnumTypeDef,
  type ITypeRegistry,
  isBytecodeConversion,
  isSharedHostFnConversion,
  type ListTypeDef,
  mkNumberValue,
  mkOutputVarKey,
  mkStringValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  type NullableTypeDef,
  type ShaperSignature,
  type StructFieldDef,
  type StructTypeDef,
  type TypeDef,
  type TypeId,
  type UnionTypeDef,
  type Value,
} from "@wendoo/core/runtime";
import ts from "typescript";
import { argPropertyName, collectArgSlots } from "./arg-spec-utils.js";
import { firstDeclaredSlotId } from "./call-def-builder.js";
import { spanOf } from "./descriptor.js";
import { CompileDiagCode, LoweringDiagCode } from "./diag-codes.js";
import { qualifiedDeclarationName } from "./extension-mounts.js";
import type { IrNode, IrSourceSpan } from "./ir.js";
import { type LocalMetadata, type ScopeMetadata, ScopeStack } from "./scope.js";
import { parseQualifiedClassName, scopedOutputName } from "./symbol-keys.js";
import {
  ambientTypeTokenName,
  isWendooModuleDeclaration,
  resolveTypeNameExpression,
  shorthandValueExpression,
  structTypeCallExpression,
  structTypeConfigObject,
  tileOutputType,
} from "./type-ref.js";
import type { ArtifactStructTypeInfo, AuthoredTileDisplay, CompileDiagnostic, ExtractedDescriptor } from "./types.js";

const TRUE_VALUE: Value = { t: 2, v: true };
const FALSE_VALUE: Value = { t: 2, v: false };

/** A lowered function: IR body plus the slot/scope metadata needed by the emitter. */
export interface FunctionEntry {
  ir: IrNode[];
  numParams: number;
  numLocals: number;
  name: string;
  injectCtxTypeId?: TypeId;
  /** Whether parameter 0 is a receiver, counted in `numParams`. */
  takesReceiver?: boolean;
  scopeMetadata?: ScopeMetadata[];
  localMetadata?: LocalMetadata[];
  isGenerated?: boolean;
  parentName?: string;
  sourceFileName?: string;
  functionSpan?: IrSourceSpan;
}

/** A function imported from another user-tile source file by the lowering phase. */
export interface ImportedFunction {
  node: ts.FunctionDeclaration;
}

/** An exported top-level variable of an imported user-tile source file. */
export interface ImportedVariable {
  declaration: ts.VariableDeclaration;
}

/** A class declaration imported from another user-tile source file. */
export interface ImportedClass {
  node: ts.ClassDeclaration;
  name: string;
  sourceFile: ts.SourceFile;
}

/** An enum declaration imported from another user-tile source file. */
export interface ImportedEnum {
  node: ts.EnumDeclaration;
  name: string;
  sourceFile: ts.SourceFile;
}

/** An interface declaration imported from another user-tile source file. */
export interface ImportedInterface {
  node: ts.InterfaceDeclaration;
  name: string;
  sourceFile: ts.SourceFile;
}

/** A type alias imported from another user-tile source file. */
export interface ImportedTypeAlias {
  node: ts.TypeAliasDeclaration;
  name: string;
  sourceFile: ts.SourceFile;
}

/** A class of the program, identified by `node`: two modules can each declare a class of one name. */
interface ClassInfo {
  node: ts.ClassDeclaration;
  name: string;
  sourceFile: ts.SourceFile;
  /** The struct type of its instances. */
  typeId: TypeId;
  constructorFuncId: number;
  methodFuncIds: Map<string, number>;
  staticFieldSlots: Map<string, number>;
  staticMethodFuncIds: Map<string, number>;
  getterFuncIds: Map<string, number>;
  setterFuncIds: Map<string, number>;
  staticGetterFuncIds: Map<string, number>;
  staticSetterFuncIds: Map<string, number>;
}

/** Function-table key of static method `name` of `ci`, by which `PushFunctionRef` names it. */
function staticMethodKey(ci: ClassInfo, name: string): string {
  return `<static:${ci.name}.${name}@${ci.sourceFile.fileName}>`;
}

/** Function-table key of instance method `name` of `ci`, by which `PushFunctionRef` names it. */
function methodKey(ci: ClassInfo, name: string): string {
  return `<method:${ci.name}.${name}@${ci.sourceFile.fileName}>`;
}

/** Function-table key of method `name` of the System `identity`, by which `PushFunctionRef` names it. */
function systemMethodKey(identity: string, name: string): string {
  return `<system-method:${identity}.${name}>`;
}

/** A function-like config member of a `System({...})` (method shorthand, function, or arrow). */
type SystemFnNode = ts.MethodDeclaration | ts.FunctionExpression | ts.ArrowFunction;

/**
 * A `const X = System({...})` binding collected during lowering. The value of
 * `X` is the state, in the store slot `localSlot`. A state that is a struct also
 * holds each method's function in a field of the method's name. The runtime calls
 * the generated init and think wrappers, which call the user's `init` and `think`.
 */
interface SystemBinding {
  /** Stable cross-module identity (`<declaring-file>::<binding-name>`); the store key. */
  identity: string;
  /** Display / debug name from `config.name`. */
  name: string;
  /** Program-local System store slot. */
  localSlot: number;
  /** Registered state struct type id, or `undefined` when the state shape did not resolve. */
  stateTypeId: TypeId | undefined;
  /** The `state` initializer expression, lowered into the store by the init wrapper. */
  stateNode: ts.Expression;
  /** Generated ctx-injected init wrapper func id; see {@link generateSystemInitWrapper}. */
  initWrapperFuncId: number;
  /** Generated ctx-injected think wrapper func id, when a `think` is declared. */
  thinkWrapperFuncId?: number;
  /** User `init` body func id (struct-receiver + ctx), when declared. */
  userInitFuncId?: number;
  /** User `init` body node, when declared. */
  initNode?: SystemFnNode;
  /** User `think` body func id (struct-receiver + ctx), when declared. */
  userThinkFuncId?: number;
  /** User `think` body node, when declared. */
  thinkNode?: SystemFnNode;
  /** Method name -> func id of its function, whose receiver is parameter 0. */
  methodFuncIds: Map<string, number>;
  /** Method name -> body node. */
  methodNodes: Map<string, SystemFnNode>;
}

interface InterfaceInfo {
  node: ts.InterfaceDeclaration;
  name: string;
  sourceFile: ts.SourceFile;
}

interface TypeAliasInfo {
  node: ts.TypeAliasDeclaration;
  name: string;
  sourceFile: ts.SourceFile;
}

export { qualifiedClassName } from "./symbol-keys.js";

function resolveAliasedSymbol(symbol: ts.Symbol | undefined, checker?: ts.TypeChecker): ts.Symbol | undefined {
  if (!symbol || !checker || !(symbol.flags & ts.SymbolFlags.Alias)) {
    return symbol;
  }
  return checker.getAliasedSymbol(symbol);
}

function isUserSourceDecl(decl: ts.Declaration): boolean {
  const sf = decl.getSourceFile();
  return !sf.fileName.endsWith(".d.ts");
}

/** Result of lowering a TS source file to IR functions ready for emission. */
export interface ProgramLoweringResult {
  functions: FunctionEntry[];
  entryFuncId: number;
  /**
   * Func id of the module-scope initializer body. Runs once per
   * `(brainInstance, callSiteId)`, on the first allocation of the action's
   * callsite, before any activation hook. Set when the action contains
   * top-level `let`/`const` initializers, imported initializers, static
   * class fields, or any other top-level statement that is code.
   */
  initializerFuncId?: number;
  /**
   * Func id of the per-page-activation entry hook. Runs every time the
   * owning page is activated. Set when the action declares an
   * `onPageEntered` handler.
   */
  activationFuncId?: number;
  /**
   * Func id of the per-page-deactivation hook. Runs every time the owning
   * page is deactivated, before fiber cancellation. Set when the action
   * declares an `onPageExited` handler.
   */
  deactivationFuncId?: number;
  numStateSlots: number;
  functionTable: Map<string, number>;
  diagnostics: CompileDiagnostic[];
  /**
   * Systems (user-code shared singletons) referenced by this program, each with
   * its program-local store slot and generated init/think wrapper func ids. The
   * linker resolves `identity` to a brain-global store slot and registers each
   * System once across all artifacts.
   */
  systems: LoweredSystem[];
  /** Struct types this program declared or imported, in collection order. */
  structTypes: ArtifactStructTypeInfo[];
}

/** A System referenced by a lowered program, carrying program-local ids for the linker to remap. */
export interface LoweredSystem {
  /** Stable cross-module identity (`<declaring-file>::<binding-name>`); the store key. */
  identity: string;
  /** Display / debug name from the `System({ name })` config. */
  name: string;
  /** Program-local System store slot (operand of `LOAD_SYSTEM_VAR` / `STORE_SYSTEM_VAR`). */
  localSlot: number;
  /** Program-local func id of the generated ctx-injected init wrapper. */
  initFuncId: number;
  /** Program-local func id of the generated ctx-injected think wrapper, if a `think` is declared. */
  thinkFuncId?: number;
}

interface LoopContext {
  continueLabel: number;
  breakLabel: number;
}

interface LowerContext {
  services: BrainServices;
  /** Namespace of the project being compiled; prefixes every symbol key minted from its content. */
  projectNamespace: string;
  checker: ts.TypeChecker;
  paramsSymbol: ts.Symbol | undefined;
  paramLocals: Map<string, number>;
  /**
   * Action arg property name -> its positional local slot (locals `1..N`), set
   * for a sensor/actuator `onExecute` that declares args. Consulted only by the
   * `args.<prop>` access path. Bare identifiers and assignment targets resolve
   * against {@link scopeStack}; a local with the same name as an arg shadows it.
   * Absent outside `onExecute`.
   */
  argLocals?: Map<string, number>;
  scopeStack: ScopeStack;
  ir: IrNode[];
  diagnostics: CompileDiagnostic[];
  loopStack: LoopContext[];
  breakStack: number[];
  nextLabelId: number;
  /** The call-site slot of each module-level variable, by its declaration (see {@link variableKey}). */
  callsiteVars: Map<ts.VariableDeclaration, number>;
  functionTable: Map<string, number>;
  capturedVars?: Map<string, number>;
  funcIdCounter: { value: number };
  closureFunctions: Map<number, FunctionEntry>;
  thisLocalIndex?: number;
  /**
   * The local that holds what this function gives when it ends without a value
   * of its own: in a constructor, the instance. Absent, it gives nothing.
   */
  endValueLocal?: number;
  /**
   * Registered struct type id of `this` inside a System method body. Set only
   * when lowering a System `init` / `think` / method, whose `this` is the
   * anonymous state struct the TS type resolver does not map to a registry name.
   */
  thisStructTypeId?: TypeId;
  /**
   * The enclosing System's method name -> func id map: the names that are a
   * method of the System in an access `this.<name>`. Set alongside
   * {@link thisStructTypeId} when lowering a System `init` / `think` / method body.
   */
  thisSystemMethodFuncIds?: Map<string, number>;
  staticClassInfo?: ClassInfo;
  currentFunctionName: string;
  currentReturnTypeId?: TypeId;
  /**
   * The output type of the tile, set only in the body of its entry function: what
   * that body returns is handed over under it (see {@link emitHandOver}).
   */
  tileOutputTypeId?: TypeId;
  /**
   * The part of a `?.` chain that is evaluated ahead of the rest: the value of
   * `targetExpr` is in local `localIndex`. `objectIndex` is the local of the object
   * it was read from, set where it is a callee whose call passes that object.
   */
  optionalChainSubstitution?: { targetExpr: ts.Expression; localIndex: number; objectIndex?: number };
  classInfos: ClassInfo[];
  /**
   * System bindings in scope, keyed by the resolved declaration symbol of the
   * `const X = System({...})` variable. A reference to such a symbol lowers to
   * `LOAD_SYSTEM_VAR`. Absent in contexts that cannot reach a System.
   */
  systemBindings?: Map<ts.Symbol, SystemBinding>;
  /**
   * Declared outputs of the enclosing sensor, mapping each output name to its
   * resolved value {@link TypeId}. A `setOutput(ctx, name, value)` call resolves
   * `name` here to form the backing rule-variable key. Set only when lowering a
   * sensor `onExecute` that declares `outputs`; absent elsewhere, so `setOutput`
   * outside a sensor body is diagnosed.
   */
  sensorOutputs?: Map<string, TypeId>;
  /**
   * Every output name the enclosing sensor declares, including any whose declared
   * type did not resolve. Set alongside {@link sensorOutputs}.
   */
  sensorOutputNames?: Set<string>;
  hoistedFunctionNodes?: Set<ts.Node>;
  /**
   * Locals of the capturing nested function declarations hoisted in this body
   * whose closure is not stored yet: each is added when its declaration is
   * hoisted and removed once its declaration statement stores the closure. A
   * reference to one in between is refused with
   * `CapturingFunctionUsedBeforeDeclaration`.
   */
  pendingFunctionLocals?: Set<number>;
  /**
   * The module-level `const` bindings whose initializer is lowered again at each
   * reference, keyed by declaration symbol: those a System's code references, and
   * those of a fixed value that an exported function of an imported module
   * references. A System fiber has no per-callsite slot to read a `const` from.
   * Set on the bodies of top-level functions and of a System's `init`, `think`
   * and methods, on the function declarations nested in those, and on a System's
   * `init` state wrapper.
   */
  inlineConsts?: Map<ts.Symbol, ts.Expression>;
  /**
   * Const symbols currently being inlined, guarding the re-lowering recursion in
   * {@link lowerIdentifier} against a cyclic `const` reference. Created alongside
   * {@link inlineConsts}.
   */
  inliningConsts?: Set<ts.Symbol>;
  /**
   * The words that name the body being lowered in a diagnostic (e.g.
   * "`onPageEntered`"), set where the runtime never lets that body wait, also when it
   * is declared `async`. Undefined in any other body, which can still fault at an
   * `await` when a body that cannot wait calls it.
   */
  nonSuspendableContext?: string;
  /** The `await` whose suspension was emitted last, with the async host call it waits for. */
  servedAwait?: ts.AwaitExpression;
}

function allocLabel(ctx: LowerContext): number {
  return ctx.nextLabelId++;
}

function pushLoopContext(continueLabel: number, breakLabel: number, ctx: LowerContext): void {
  ctx.loopStack.push({ continueLabel, breakLabel });
  ctx.breakStack.push(breakLabel);
}

function popLoopContext(ctx: LowerContext): void {
  ctx.loopStack.pop();
  ctx.breakStack.pop();
}

/**
 * Emits a test of the value on top of the stack. Where it is nothing, it and the
 * `beneath` values under it are replaced by nothing, and the program goes on at
 * `endLabel`, which the caller places after the code that uses them.
 */
function emitNilGuard(ctx: LowerContext, beneath = 0): { endLabel: number } {
  const keepLabel = allocLabel(ctx);
  const endLabel = allocLabel(ctx);
  ctx.ir.push({ kind: "Dup" });
  ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Nil });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: keepLabel });
  for (let i = 0; i <= beneath; i++) ctx.ir.push({ kind: "Pop" });
  ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
  ctx.ir.push({ kind: "Jump", labelId: endLabel });
  ctx.ir.push({ kind: "Label", labelId: keepLabel });
  return { endLabel };
}

/**
 * The nearest link of the `?.` chain ending in `expr` that is written with `?.`;
 * undefined when `expr` ends no chain. A `!` between two links (`a?.b!.c`) is part
 * of the chain, as in TypeScript.
 */
function findOptionalChainRoot(
  expr: ts.Expression
): ts.PropertyAccessExpression | ts.ElementAccessExpression | ts.CallExpression | undefined {
  let current: ts.Expression = expr;
  while (true) {
    if (
      (ts.isPropertyAccessExpression(current) ||
        ts.isElementAccessExpression(current) ||
        ts.isCallExpression(current)) &&
      ts.isOptionalChain(current)
    ) {
      if (current.questionDotToken) return current;
      current = current.expression;
    } else if (ts.isNonNullChain(current)) {
      current = current.expression;
    } else {
      return undefined;
    }
  }
}

function resolveOperator(opId: string, argTypes: string[], services: BrainServices): string | undefined {
  return services.edit.operatorOverloads.resolve(opId, argTypes)?.overload.fnEntry?.name;
}

// Operator resolution with type expansion: if a direct overload lookup fails,
// expand union/struct types into their constituent members and check whether
// ALL members map to the same operator function. This allows e.g. (A | B) + Number
// to resolve when both A + Number and B + Number use the same underlying function.
function resolveOperatorWithExpansion(opId: string, argTypes: string[], services: BrainServices): string | undefined {
  const direct = resolveOperator(opId, argTypes, services);
  if (direct) return direct;

  if (argTypes.length === 1) {
    const members = expandTypeIdMembers(argTypes[0], services);
    if (members.length === 1 && members[0] === argTypes[0]) return undefined;
    let resolved: string | undefined;
    for (const m of members) {
      const fn = resolveOperator(opId, [m], services);
      if (!fn) return undefined;
      if (resolved === undefined) {
        resolved = fn;
      } else if (resolved !== fn) {
        return undefined;
      }
    }
    return resolved;
  }

  if (argTypes.length === 2) {
    const lhsMembers = expandTypeIdMembers(argTypes[0], services);
    const rhsMembers = expandTypeIdMembers(argTypes[1], services);
    if (
      lhsMembers.length === 1 &&
      lhsMembers[0] === argTypes[0] &&
      rhsMembers.length === 1 &&
      rhsMembers[0] === argTypes[1]
    ) {
      return undefined;
    }
    let resolved: string | undefined;
    for (const l of lhsMembers) {
      for (const r of rhsMembers) {
        const fn = resolveOperator(opId, [l, r], services);
        if (!fn) return undefined;
        if (resolved === undefined) {
          resolved = fn;
        } else if (resolved !== fn) {
          return undefined;
        }
      }
    }
    return resolved;
  }

  return undefined;
}

interface SingleStepConversionResolution {
  fromTypeId: string;
  toTypeId: string;
  fnName: string;
}

interface BinaryOperatorResolution {
  operatorFnName: string;
  conversion?: SingleStepConversionResolution & { operand: "left" | "right" };
}

type TargetTypedConversionResolution =
  | { kind: "none" }
  | { kind: "convert"; conversion: SingleStepConversionResolution }
  | { kind: "convert-members"; fnName: string }
  | { kind: "missing" }
  | { kind: "ambiguous" };

function resolveRegisteredEnumTypeIdFromSymbol(
  sym: ts.Symbol,
  services: BrainServices,
  projectNamespace: string,
  checker?: ts.TypeChecker
): string | undefined {
  const resolvedSym = resolveAliasedSymbol(sym, checker);
  if (!resolvedSym) return undefined;

  const registry = services.runtime.types;
  const typeId = registry.resolveByName(resolveRegistryName(resolvedSym, projectNamespace, checker));
  if (!typeId) return undefined;

  const typeDef = registry.get(typeId);
  if (!typeDef || typeDef.coreType !== NativeType.Enum) {
    return undefined;
  }

  return typeId;
}

function resolveRegisteredEnumTypeId(
  type: ts.Type,
  services: BrainServices,
  projectNamespace: string,
  checker?: ts.TypeChecker
): string | undefined {
  const sym = type.getSymbol() ?? type.aliasSymbol;
  if (!sym) return undefined;
  return resolveRegisteredEnumTypeIdFromSymbol(sym, services, projectNamespace, checker);
}

/**
 * Resolve an enum-literal type (a single member type, the enum type itself,
 * or a union of member literals of one enum) to the registered enum's typeId.
 * Returns undefined for any other type, including a union that mixes members
 * of different enums or non-enum constituents.
 */
function resolveEnumLiteralTypeId(
  type: ts.Type,
  services: BrainServices,
  projectNamespace: string,
  checker?: ts.TypeChecker
): string | undefined {
  if (type.isUnion()) {
    let resolved: string | undefined;
    for (const member of type.types) {
      const memberId = resolveEnumMemberOwnerTypeId(member, services, projectNamespace, checker);
      if (!memberId || (resolved !== undefined && resolved !== memberId)) {
        return undefined;
      }
      resolved = memberId;
    }
    return resolved;
  }
  return resolveEnumMemberOwnerTypeId(type, services, projectNamespace, checker);
}

function resolveEnumMemberOwnerTypeId(
  type: ts.Type,
  services: BrainServices,
  projectNamespace: string,
  checker?: ts.TypeChecker
): string | undefined {
  if (!(type.flags & ts.TypeFlags.EnumLiteral)) {
    return undefined;
  }
  const sym = resolveAliasedSymbol(type.getSymbol() ?? type.aliasSymbol, checker);
  if (!sym) return undefined;
  const memberDecl = sym.getDeclarations()?.find(ts.isEnumMember);
  if (memberDecl && checker) {
    const enumSym = checker.getSymbolAtLocation(memberDecl.parent.name);
    if (!enumSym) return undefined;
    return resolveRegisteredEnumTypeIdFromSymbol(enumSym, services, projectNamespace, checker);
  }
  return resolveRegisteredEnumTypeIdFromSymbol(sym, services, projectNamespace, checker);
}

/**
 * Strips the parentheses, `as` casts, and non-null assertions around `expr` and
 * returns the expression they wrap; `expr` itself when it has none. A cast can
 * convert a member of an enum in its operand ({@link castMemberView}), so the
 * value of `expr` is not always that of the expression returned.
 */
function unwrapTransparentExpression(expr: ts.Expression): ts.Expression {
  let current = expr;
  while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isNonNullExpression(current)) {
    current = current.expression;
  }
  return current;
}

function resolveDeclaredEnumTypeId(exprNode: ts.Expression, ctx: LowerContext): string | undefined {
  const targetExpr = unwrapTransparentExpression(exprNode);
  if (!ts.isIdentifier(targetExpr)) {
    return undefined;
  }

  const symbol = ctx.checker.getSymbolAtLocation(targetExpr);
  const declaration = symbol?.valueDeclaration;
  if (!symbol || !declaration) {
    return undefined;
  }

  const declaredType = ctx.checker.getTypeOfSymbolAtLocation(symbol, declaration);
  return resolveRegisteredEnumTypeId(declaredType, ctx.services, ctx.projectNamespace, ctx.checker);
}

function resolveExpressionTypeId(exprNode: ts.Expression, ctx: LowerContext): string | undefined {
  if (ts.isStringLiteral(exprNode)) {
    const enumValue = tryResolveEnumValue(exprNode, ctx);
    if (enumValue && enumValue.t === NativeType.Enum) {
      return enumValue.typeId;
    }
  }

  // A struct factory call produces the declared struct type.
  if (ts.isCallExpression(exprNode) && ts.isIdentifier(exprNode.expression)) {
    const structDef = resolveStructTypeFactory(exprNode.expression, ctx);
    if (structDef) {
      return structDef.typeId;
    }
  }

  if (ts.isPropertyAccessExpression(exprNode)) {
    const enumAccess = resolveEnumPropertyAccess(exprNode.expression, exprNode.name.text, ctx);
    if (enumAccess?.kind === "member" && enumAccess.value.t === NativeType.Enum) {
      return enumAccess.value.typeId;
    }
  }

  const declaredEnumTypeId = resolveDeclaredEnumTypeId(exprNode, ctx);
  if (declaredEnumTypeId) {
    return declaredEnumTypeId;
  }

  const exprType = ctx.checker.getTypeAtLocation(exprNode);
  return tsTypeToTypeId(exprType, ctx.checker, ctx.services, ctx.projectNamespace);
}

function resolveSingleStepConversion(
  fromTypeId: string,
  toTypeId: string,
  services: BrainServices
): SingleStepConversionResolution | undefined {
  if (fromTypeId === toTypeId) {
    return undefined;
  }

  const conversionPath = services.shared.conversions.findBestPath(fromTypeId, toTypeId, 1);
  const conversion = conversionPath?.at(0);
  if (!conversion) {
    return undefined;
  }

  // A bytecode conversion lives in another artifact; user-code expressions can
  // only reach host-function conversions, so it does not apply here.
  if (isBytecodeConversion(conversion)) {
    return undefined;
  }

  // A shared-host-function conversion dispatches to a function registered
  // independently of the (from, to) pair; resolve its name by funcId.
  if (isSharedHostFnConversion(conversion)) {
    const entry = services.runtime.functions.getSyncById(conversion.id);
    if (!entry) {
      return undefined;
    }
    return {
      fromTypeId: conversion.fromType,
      toTypeId: conversion.toType,
      fnName: entry.name,
    };
  }

  return {
    fromTypeId: conversion.fromType,
    toTypeId: conversion.toType,
    fnName: conversionFnName(conversion.fromType, conversion.toType),
  };
}

/** Converts the value on top of the stack by a host conversion; `written` is the expression that gives it, when it is known. */
function emitSingleStepConversion(
  conversion: SingleStepConversionResolution,
  ctx: LowerContext,
  written?: ts.Expression
): void {
  emitHandOver(conversion.fromTypeId, written, ctx);
  ctx.ir.push({ kind: "HostCall", fnName: conversion.fnName, argc: 1 });
}

function resolveExpandedTargetTypeIds(expectedTypeId: TypeId, services: BrainServices): TypeId[] {
  const registry = services.runtime.types;
  const typeDef = registry.get(expectedTypeId);
  if (!typeDef) {
    return [expectedTypeId];
  }

  if (typeDef.nullable) {
    return [(typeDef as NullableTypeDef).baseTypeId, CoreTypeIds.Nil];
  }

  if (typeDef.coreType === NativeType.Union) {
    const memberTypeIds: TypeId[] = [];
    (typeDef as UnionTypeDef).memberTypeIds.forEach((memberTypeId) => {
      memberTypeIds.push(memberTypeId);
    });
    return memberTypeIds;
  }

  return [expectedTypeId];
}

/**
 * True when a value of struct type `sourceTypeId` stands where struct type
 * `targetTypeId` is expected: each field of the target is a field of the source
 * of a compatible type, or an instance accessor or method of the source's class
 * whose type fits it ({@link memberFits}). A nullable struct type is compared as its base.
 * A `nominal` type is compatible with itself alone. `compared` holds the pairs of
 * types met so far, which are not compared again: a type can hold itself.
 */
function isStructCompatible(
  sourceTypeId: TypeId,
  targetTypeId: TypeId,
  ctx: LowerContext,
  compared: Set<string> = new Set()
): boolean {
  if (sourceTypeId === targetTypeId) return true;
  const pair = `${sourceTypeId}|${targetTypeId}`;
  if (compared.has(pair)) return true;
  compared.add(pair);
  const registry = ctx.services.runtime.types;
  const structOf = (typeId: TypeId): StructTypeDef | undefined => {
    const def = registry.get(typeId);
    const base = def?.nullable ? registry.get((def as NullableTypeDef).baseTypeId) : def;
    return base?.coreType === NativeType.Struct ? (base as StructTypeDef) : undefined;
  };
  const source = structOf(sourceTypeId);
  const target = structOf(targetTypeId);
  if (!source || !target || source.nominal || target.nominal) return false;
  const sourceClass = classOfTypeId(source.typeId, ctx);
  let compatible = true;
  target.fields.forEach(({ name, typeId }) => {
    if (!compatible) return;
    const field = findStructField(source, name);
    compatible = field
      ? isStructCompatible(field.typeId, typeId, ctx, compared)
      : sourceClass !== undefined && memberFits(sourceClass, name, typeId, ctx, compared);
  });
  return compatible;
}

/**
 * True when class `ci` has an instance accessor `name`, or a method `name` that is a
 * function value ({@link isMethodValue}), whose type stands where a field of type
 * `targetTypeId` is expected: the same type, a compatible struct type, or one of those
 * where the field can also hold nothing. `compared` is that of {@link isStructCompatible}.
 */
function memberFits(
  ci: ClassInfo,
  name: string,
  targetTypeId: TypeId,
  ctx: LowerContext,
  compared: Set<string>
): boolean {
  if (!declaresAccessor(ci, name) && !isMethodValue(ci, name)) return false;
  const property = ctx.checker.getTypeAtLocation(ci.node).getProperty(name);
  const memberTypeId =
    property &&
    tsTypeToTypeId(
      ctx.checker.getTypeOfSymbolAtLocation(property, ci.node),
      ctx.checker,
      ctx.services,
      ctx.projectNamespace
    );
  if (!memberTypeId) return false;
  if (memberTypeId === targetTypeId) return true;
  const target = ctx.services.runtime.types.get(targetTypeId);
  const presentTypeId = target?.nullable ? (target as NullableTypeDef).baseTypeId : targetTypeId;
  return isStructCompatible(memberTypeId, presentTypeId, ctx, compared);
}

function isSatisfiedWithoutTargetTypeConversion(
  sourceTypeId: TypeId,
  expectedTypeId: TypeId,
  ctx: LowerContext
): boolean {
  if (sourceTypeId === expectedTypeId || expectedTypeId === CoreTypeIds.Any || sourceTypeId === CoreTypeIds.Any) {
    return true;
  }

  const registry = ctx.services.runtime.types;
  const sourceDef = registry.get(sourceTypeId);
  const expectedDef = registry.get(expectedTypeId);
  if (!sourceDef || !expectedDef) {
    return false;
  }

  if (sourceDef.coreType === NativeType.Struct && expectedDef.coreType === NativeType.Struct) {
    return isStructCompatible(sourceTypeId, expectedTypeId, ctx);
  }

  if (sourceDef.coreType === NativeType.List && expectedDef.coreType === NativeType.List) {
    return true;
  }

  if (sourceDef.coreType === NativeType.Map && expectedDef.coreType === NativeType.Map) {
    return true;
  }

  if (sourceDef.coreType === NativeType.Function && expectedDef.coreType === NativeType.Function) {
    return true;
  }

  return false;
}

function resolveTargetTypedConversion(
  sourceTypeId: TypeId,
  expectedTypeId: TypeId,
  ctx: LowerContext
): TargetTypedConversionResolution {
  const { services } = ctx;
  if (isSatisfiedWithoutTargetTypeConversion(sourceTypeId, expectedTypeId, ctx)) {
    return { kind: "none" };
  }

  const candidateTypeIds = resolveExpandedTargetTypeIds(expectedTypeId, services);
  for (const candidateTypeId of candidateTypeIds) {
    if (isSatisfiedWithoutTargetTypeConversion(sourceTypeId, candidateTypeId, ctx)) {
      return { kind: "none" };
    }
  }

  const candidateConversions: SingleStepConversionResolution[] = [];
  for (const candidateTypeId of candidateTypeIds) {
    const conversion = resolveSingleStepConversion(sourceTypeId, candidateTypeId, services);
    if (conversion) {
      candidateConversions.push(conversion);
    }
  }

  if (candidateConversions.length === 1) {
    return { kind: "convert", conversion: candidateConversions[0] };
  }

  if (candidateConversions.length > 1) {
    return { kind: "ambiguous" };
  }

  const membersConversion = enumMembersConversion(sourceTypeId, expectedTypeId, ctx);
  if (membersConversion) {
    return { kind: "convert-members", fnName: membersConversion };
  }

  return { kind: "missing" };
}

/**
 * The function that converts a member of an enum to its number or its text, where a
 * value of type `sourceTypeId`, which can admit other types beside enums, is given where
 * `expectedTypeId` is expected. Undefined where the source admits no enum, where the
 * expected type admits one of its enums, where another type of the source, nothing aside,
 * does not stand under the expected type as it is, and where one of the enums converts to
 * no number or text the expected type admits.
 */
function enumMembersConversion(sourceTypeId: TypeId, expectedTypeId: TypeId, ctx: LowerContext): string | undefined {
  const sourceDefs = admittedTypeDefs(sourceTypeId, ctx.services);
  const enums = sourceDefs.filter((def) => def.coreType === NativeType.Enum);
  if (enums.length === 0) return undefined;
  const expectedDefs = admittedTypeDefs(expectedTypeId, ctx.services);
  if (enums.some((enumDef) => expectedDefs.some((def) => def.typeId === enumDef.typeId))) return undefined;
  const fits = sourceDefs.every(
    (source) =>
      source.coreType === NativeType.Enum ||
      source.typeId === CoreTypeIds.Nil ||
      expectedDefs.some((expected) => isSatisfiedWithoutTargetTypeConversion(source.typeId, expected.typeId, ctx))
  );
  if (!fits) return undefined;
  const targets = [CoreTypeIds.Number, CoreTypeIds.String].filter((target) =>
    expectedDefs.some((def) => def.typeId === target)
  );
  return conversionOfEnums(enums, targets, ctx);
}

function emitTargetTypeConversionDiagnostic(
  sourceTypeId: TypeId,
  expectedTypeId: TypeId,
  siteDescription: string,
  isAmbiguous: boolean,
  diagNode: ts.Node,
  ctx: LowerContext
): void {
  const message = isAmbiguous
    ? `No unique conversion from ${sourceTypeId} to expected type ${expectedTypeId} for ${siteDescription}`
    : `No conversion from ${sourceTypeId} to expected type ${expectedTypeId} for ${siteDescription}`;
  ctx.diagnostics.push(makeDiag(LoweringDiagCode.NoConversionToTargetType, message, diagNode));
}

/**
 * Lowers `exprNode` as a value given where `expectedTypeId` is expected, and converts it
 * where its static type does not stand there as it is: by the one conversion from that
 * type, or, where the type admits enums beside other types, by converting a member of an
 * enum and leaving any other value ({@link enumMembersConversion}). Reports
 * `NoConversionToTargetType` at `diagNode`, naming `siteDescription`, where no conversion
 * applies or several do. Converts and reports nothing where either type is not known.
 */
function lowerExpressionWithExpectedType(
  exprNode: ts.Expression,
  expectedTypeId: TypeId | undefined,
  siteDescription: string,
  diagNode: ts.Node,
  ctx: LowerContext
): void {
  lowerExpression(exprNode, ctx);

  if (!expectedTypeId) {
    return;
  }

  const sourceTypeId = resolveExpressionTypeId(exprNode, ctx);
  if (!sourceTypeId) {
    return;
  }

  const resolution = resolveTargetTypedConversion(sourceTypeId, expectedTypeId, ctx);
  if (resolution.kind === "none") {
    return;
  }

  if (resolution.kind === "convert") {
    emitSingleStepConversion(resolution.conversion, ctx, exprNode);
    return;
  }

  if (resolution.kind === "convert-members") {
    emitEnumResultConversion(resolution.fnName, ctx);
    return;
  }

  emitTargetTypeConversionDiagnostic(
    sourceTypeId,
    expectedTypeId,
    siteDescription,
    resolution.kind === "ambiguous",
    diagNode,
    ctx
  );
}

function resolveSignatureReturnTypeId(
  signatureDecl: ts.SignatureDeclarationBase,
  checker: ts.TypeChecker,
  services: BrainServices,
  projectNamespace: string
): TypeId | undefined {
  const signature = checker.getSignatureFromDeclaration(signatureDecl as ts.SignatureDeclaration);
  if (!signature) {
    return undefined;
  }

  return tsTypeToTypeId(checker.getReturnTypeOfSignature(signature), checker, services, projectNamespace);
}

/**
 * Check a shaper's `onSignal` against its signature, by the annotated or
 * inferred types: the `signal` parameter must be of the type the shaper reads
 * (Boolean for a bit), compared with `undefined` and `null` removed. A bit
 * producer must return Boolean as written; a value producer its output type or
 * `undefined`, compared with `undefined` and `null` removed. A body returning
 * no value is reported. An `async` body is judged by what its `Promise`
 * resolves to; a body not declared `async` may not return a `Promise`, alone
 * or in a union. Returns one diagnostic per problem.
 */
export function checkShaperBodyTypes(...args: Parameters<typeof checkShaperBodyTypesBody>): CompileDiagnostic[] {
  const derivationDiags: CompileDiagnostic[] = [];
  const diagnostics = withDerivationDiagnostics(derivationDiags, args[0].getSourceFile(), () =>
    checkShaperBodyTypesBody(...args)
  );
  return [...diagnostics, ...derivationDiags];
}

function checkShaperBodyTypesBody(
  funcNode: ts.FunctionExpression | ts.MethodDeclaration | ts.ArrowFunction,
  isAsync: boolean,
  signature: ShaperSignature,
  checker: ts.TypeChecker,
  services: BrainServices,
  projectNamespace: string
): CompileDiagnostic[] {
  const diagnostics: CompileDiagnostic[] = [];
  const typeName = (typeId: TypeId): string => {
    const name = services.runtime.types.get(typeId)?.name ?? typeId;
    return parseQualifiedClassName(name)?.binding ?? name;
  };
  const presentTypeId = (type: ts.Type): TypeId | undefined =>
    tsTypeToTypeId(checker.getNonNullableType(type), checker, services, projectNamespace);

  const readTypeId = signature.reads === "bit" ? CoreTypeIds.Boolean : signature.inputType;
  const signalParam = funcNode.parameters[1];
  if (signalParam && readTypeId !== undefined) {
    const signalType = checker.getTypeAtLocation(signalParam.name);
    if (presentTypeId(signalType) !== readTypeId) {
      let advice = "Name the type in `input` with a type token, or annotate `signal` with the input type.";
      if (signature.reads === "bit") {
        advice = "A shaper with no `input` reads the signal's true or false; declare `input` to read a value.";
      } else if (services.runtime.types.get(readTypeId)?.coreType === NativeType.Enum) {
        advice = `Annotate \`signal\` with the enum type \`${typeName(readTypeId)}\`.`;
      }
      diagnostics.push(
        makeCompileDiag(
          CompileDiagCode.ShaperSignalTypeMismatch,
          `\`onSignal\` reads \`${typeName(readTypeId)}\`, but its \`signal\` parameter is \`${checker.typeToString(signalType)}\`. ${advice}`,
          signalParam
        )
      );
    }
  }

  const tsSignature = checker.getSignatureFromDeclaration(funcNode);
  if (!tsSignature) return diagnostics;
  const returnType = checker.getReturnTypeOfSignature(tsSignature);
  const anchor = funcNode.type ?? funcNode.name ?? funcNode;
  if (!isAsync && holdsPromise(returnType)) {
    diagnostics.push(
      makeCompileDiag(
        CompileDiagCode.ShaperPromiseWithoutAsync,
        "`onSignal` returns a `Promise` but is not declared `async`. Declare it `async onSignal(...)` to make the shaper asynchronous, or return the value itself.",
        anchor
      )
    );
    return diagnostics;
  }
  const resultType = isAsync ? (checker.getAwaitedType(returnType) ?? returnType) : returnType;
  const returned = checker.typeToString(resultType);
  if (signature.produces === "bit") {
    if (tsTypeToTypeId(resultType, checker, services, projectNamespace) !== CoreTypeIds.Boolean) {
      diagnostics.push(
        makeCompileDiag(
          CompileDiagCode.ShaperReturnTypeMismatch,
          `\`onSignal\` must return \`boolean\`, but it returns \`${returned}\`. A shaper with no \`output\` produces true or false; declare \`output\` to produce a value.`,
          anchor
        )
      );
    }
    return diagnostics;
  }
  const returnsNoValue = (resultType.flags & ts.TypeFlags.Void) !== 0;
  if (!returnsNoValue && checker.getNonNullableType(resultType).flags & ts.TypeFlags.Never) return diagnostics;
  if (returnsNoValue || presentTypeId(resultType) !== signature.outputType) {
    diagnostics.push(
      makeCompileDiag(
        CompileDiagCode.ShaperReturnTypeMismatch,
        `\`onSignal\` must return \`${typeName(signature.outputType)}\` or \`undefined\`, but it returns \`${returned}\`.`,
        anchor
      )
    );
  }
  return diagnostics;
}

/** Whether `type` is a `Promise` or a `PromiseLike`, or a union holding one. */
function holdsPromise(type: ts.Type): boolean {
  if (type.isUnion()) return type.types.some(holdsPromise);
  const name = type.getSymbol()?.getName();
  return name === "Promise" || name === "PromiseLike";
}

function resolveVariableDeclarationTargetTypeId(decl: ts.VariableDeclaration, ctx: LowerContext): TypeId | undefined {
  const targetType = ctx.checker.getTypeAtLocation(decl.name);
  return tsTypeToTypeId(targetType, ctx.checker, ctx.services, ctx.projectNamespace);
}

/**
 * The type an argument at `argIndex` of `callExpr` is converted to: its
 * parameter's type in the resolved signature (the rest parameter's for an index
 * past the last), with `undefined` added for a parameter that has a default,
 * which the call may give nothing. Undefined when the call has no resolved
 * signature or no parameter takes the index.
 */
function resolveCallArgumentTargetTypeId(
  callExpr: ts.CallExpression | ts.NewExpression,
  argIndex: number,
  ctx: LowerContext
): TypeId | undefined {
  const signature = ctx.checker.getResolvedSignature(callExpr);
  if (!signature) {
    return undefined;
  }

  const parameters = signature.getParameters();
  if (parameters.length === 0) {
    return undefined;
  }

  let parameterIndex = argIndex;
  if (parameterIndex >= parameters.length) {
    const lastParam = parameters[parameters.length - 1];
    const lastDeclaration = lastParam.valueDeclaration ?? lastParam.declarations?.[0];
    if (!lastDeclaration || !ts.isParameter(lastDeclaration) || !lastDeclaration.dotDotDotToken) {
      return undefined;
    }
    parameterIndex = parameters.length - 1;
  }

  const parameter = parameters[parameterIndex];
  const declaration = parameter.valueDeclaration ?? parameter.declarations?.[0];
  const parameterType = ctx.checker.getTypeOfSymbolAtLocation(parameter, declaration ?? callExpr.expression);
  const targetType =
    declaration && ts.isParameter(declaration) && declaration.initializer
      ? ctx.checker.getNullableType(parameterType, ts.TypeFlags.Undefined)
      : parameterType;
  return tsTypeToTypeId(targetType, ctx.checker, ctx.services, ctx.projectNamespace);
}

interface RestParamInfo {
  restIndex: number;
  listTypeId: string;
}

function resolveRestParamInfo(
  callExpr: ts.CallExpression | ts.NewExpression,
  ctx: LowerContext
): RestParamInfo | undefined {
  const signature = ctx.checker.getResolvedSignature(callExpr);
  if (!signature) return undefined;

  const parameters = signature.getParameters();
  if (parameters.length === 0) return undefined;

  const lastParam = parameters[parameters.length - 1];
  const lastDeclaration = lastParam.valueDeclaration ?? lastParam.declarations?.[0];
  if (!lastDeclaration || !ts.isParameter(lastDeclaration) || !lastDeclaration.dotDotDotToken) {
    return undefined;
  }

  const paramType = ctx.checker.getTypeOfSymbolAtLocation(lastParam, lastDeclaration);
  const listTypeId = resolveListTypeId(paramType, ctx);
  if (!listTypeId) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveRestParamListType, "Cannot resolve list type for rest parameter", callExpr)
    );
    return undefined;
  }

  return { restIndex: parameters.length - 1, listTypeId };
}

/**
 * Lowers the arguments of `callExpr` against its resolved signature: each
 * argument converted to its parameter's type, the arguments from the rest
 * parameter's position on gathered into one list. With `omitted` "pad", a
 * parameter the call gives no argument is passed nothing and a rest parameter
 * an empty list; "leave" passes the call's own arguments, and an empty rest
 * list when they end exactly at the rest parameter. `onSplitSpread` is given the
 * local of a spread list that fills parameters before the rest one. Returns how
 * many values it pushed, or the argument count after reporting a misplaced spread.
 */
function lowerCallArgumentsWithTargetTypes(
  callExpr: ts.CallExpression | ts.NewExpression,
  ctx: LowerContext,
  omitted: "pad" | "leave" = "pad",
  onSplitSpread?: (list: number) => void
): number {
  const restInfo = resolveRestParamInfo(callExpr, ctx);
  const args: readonly ts.Expression[] = callExpr.arguments ?? [];

  const spreadIndex = args.findIndex((arg) => ts.isSpreadElement(arg));

  if (spreadIndex >= 0) {
    if (spreadIndex < args.length - 1) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.SpreadMustBeLastArgument,
          "Spread argument must be the last argument",
          args[spreadIndex]
        )
      );
      return args.length;
    }

    if (!restInfo) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.SpreadRequiresRestTarget,
          "Spread in function call requires target to have a rest parameter",
          args[spreadIndex]
        )
      );
      return args.length;
    }

    const spreadElement = args[spreadIndex] as ts.SpreadElement;
    if (refuseSpreadOfNonList(spreadElement, ctx)) return args.length;

    for (let argIndex = 0; argIndex < Math.min(restInfo.restIndex, spreadIndex); argIndex++) {
      const argument = args[argIndex];
      const expectedTypeId = resolveCallArgumentTargetTypeId(callExpr, argIndex, ctx);
      lowerExpressionWithExpectedType(argument, expectedTypeId, `function argument ${argIndex + 1}`, argument, ctx);
    }

    if (spreadIndex === restInfo.restIndex) {
      lowerExpression(spreadElement.expression, ctx);
    } else if (spreadIndex < restInfo.restIndex) {
      // The spread list's first elements fill the parameters before the rest
      // one (an index past its end reads nothing); the rest list holds the
      // elements after them.
      const spreadLocal = ctx.scopeStack.allocLocal();
      lowerExpression(spreadElement.expression, ctx);
      ctx.ir.push({ kind: "StoreLocal", index: spreadLocal });
      onSplitSpread?.(spreadLocal);
      const fixedCount = restInfo.restIndex - spreadIndex;
      for (let offset = 0; offset < fixedCount; offset++) {
        ctx.ir.push({ kind: "LoadLocal", index: spreadLocal });
        ctx.ir.push({ kind: "PushConst", value: mkNumberValue(offset) });
        ctx.ir.push({ kind: "ListGet" });
      }
      const restListLocal = ctx.scopeStack.allocLocal();
      ctx.ir.push({ kind: "ListNew", typeId: restInfo.listTypeId });
      ctx.ir.push({ kind: "StoreLocal", index: restListLocal });
      emitPushListElementsFrom(spreadLocal, fixedCount, restListLocal, ctx, callExpr);
      ctx.ir.push({ kind: "LoadLocal", index: restListLocal });
    } else {
      const restListLocal = ctx.scopeStack.allocLocal();
      ctx.ir.push({ kind: "ListNew", typeId: restInfo.listTypeId });
      ctx.ir.push({ kind: "StoreLocal", index: restListLocal });

      for (let argIndex = restInfo.restIndex; argIndex < spreadIndex; argIndex++) {
        ctx.ir.push({ kind: "LoadLocal", index: restListLocal });
        lowerExpression(args[argIndex], ctx);
        ctx.ir.push({ kind: "ListPush" });
        ctx.ir.push({ kind: "StoreLocal", index: restListLocal });
      }

      emitPushAllFromList(spreadElement.expression, restListLocal, ctx, callExpr);
      ctx.ir.push({ kind: "LoadLocal", index: restListLocal });
    }

    return restInfo.restIndex + 1;
  }

  if (!restInfo || args.length <= restInfo.restIndex) {
    for (let argIndex = 0; argIndex < args.length; argIndex++) {
      const argument = args[argIndex];
      const expectedTypeId = resolveCallArgumentTargetTypeId(callExpr, argIndex, ctx);
      lowerExpressionWithExpectedType(argument, expectedTypeId, `function argument ${argIndex + 1}`, argument, ctx);
    }
    const padTo =
      omitted === "pad"
        ? (restInfo?.restIndex ?? ctx.checker.getResolvedSignature(callExpr)?.getParameters().length ?? 0)
        : args.length;
    for (let argIndex = args.length; argIndex < padTo; argIndex++) {
      ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
    }
    if (restInfo && Math.max(args.length, padTo) === restInfo.restIndex) {
      ctx.ir.push({ kind: "ListNew", typeId: restInfo.listTypeId });
      return restInfo.restIndex + 1;
    }
    return Math.max(args.length, padTo);
  }

  for (let argIndex = 0; argIndex < restInfo.restIndex; argIndex++) {
    const argument = args[argIndex];
    const expectedTypeId = resolveCallArgumentTargetTypeId(callExpr, argIndex, ctx);
    lowerExpressionWithExpectedType(argument, expectedTypeId, `function argument ${argIndex + 1}`, argument, ctx);
  }

  ctx.ir.push({ kind: "ListNew", typeId: restInfo.listTypeId });
  for (let argIndex = restInfo.restIndex; argIndex < args.length; argIndex++) {
    const argument = args[argIndex];
    lowerExpression(argument, ctx);
    ctx.ir.push({ kind: "ListPush" });
  }

  return restInfo.restIndex + 1;
}

function emitOperandConversion(
  conversion: SingleStepConversionResolution & { operand: "left" | "right" },
  ctx: LowerContext
): void {
  if (conversion.operand === "left") {
    ctx.ir.push({ kind: "Swap" });
    emitSingleStepConversion(conversion, ctx);
    ctx.ir.push({ kind: "Swap" });
    return;
  }

  emitSingleStepConversion(conversion, ctx);
}

function resolveBinaryOperatorCandidate(
  opId: string,
  leftTypeId: string,
  rightTypeId: string,
  operand: "left" | "right",
  services: BrainServices
): BinaryOperatorResolution | undefined {
  const sourceTypeId = operand === "left" ? leftTypeId : rightTypeId;
  const targetTypeId = operand === "left" ? rightTypeId : leftTypeId;
  const conversion = resolveSingleStepConversion(sourceTypeId, targetTypeId, services);
  if (!conversion) {
    return undefined;
  }

  const operatorFnName = resolveOperatorWithExpansion(opId, [targetTypeId, targetTypeId], services);
  if (!operatorFnName) {
    return undefined;
  }

  return {
    operatorFnName,
    conversion: {
      ...conversion,
      operand,
    },
  };
}

function describeBinaryOperatorCandidate(candidate: BinaryOperatorResolution): string {
  if (!candidate.conversion) {
    return "direct overload";
  }

  return `${candidate.conversion.operand} operand ${candidate.conversion.fromTypeId} -> ${candidate.conversion.toTypeId}`;
}

/**
 * The number or the text type a value of type `typeId` computes as. There is one where
 * the type admits one or more enums whose members all have numbers, and beside them at
 * most `number`, and in the same way for enums of texts and `string`. Undefined for any
 * other type, one that admits nothing (`undefined`) included. The value on the stack can
 * be a member or no member: convert it with {@link emitMemberForView}.
 */
function enumOperandView(typeId: TypeId | undefined, ctx: LowerContext): TypeId | undefined {
  const defs = admittedTypeDefs(typeId, ctx.services);
  const enums = defs.filter((def) => def.coreType === NativeType.Enum);
  if (enums.length === 0) return undefined;
  if (typeId !== undefined && ctx.services.runtime.types.get(typeId)?.nullable) return undefined;
  for (const [target, valueType] of [
    [CoreTypeIds.Number, "number"],
    [CoreTypeIds.String, "string"],
  ] as const) {
    const isOfTarget = (def: TypeDef): boolean => {
      if (def.coreType !== NativeType.Enum) return def.typeId === target;
      const symbols = (def as EnumTypeDef).symbols;
      return symbols.size() > 0 && typeof symbols.get(0).value === valueType;
    };
    if (defs.every(isOfTarget)) return target;
  }
  return undefined;
}

/** True when the type `typeId` admits an enum, alone or beside other types. */
function admitsEnumType(typeId: TypeId | undefined, ctx: LowerContext): boolean {
  return admittedTypeDefs(typeId, ctx.services).some((def) => def.coreType === NativeType.Enum);
}

/** Converts the value on top of the stack to its number or its text where it is a member of an enum, of any enum. */
function emitMemberToOwnValue(ctx: LowerContext): void {
  emitEnumResultConversion(ENUM_TO_VALUE_FN, ctx);
}

/**
 * Converts the value on top of the stack, a value with the view `view`
 * ({@link enumOperandView}, {@link castMemberView}), where it is a member of an enum, of
 * any enum: to the text of its value for the view `string`, and to its own value for
 * `number`.
 */
function emitMemberForView(view: TypeId, ctx: LowerContext): void {
  if (view === CoreTypeIds.String) {
    emitEnumMemberToText(ctx);
  } else {
    emitMemberToOwnValue(ctx);
  }
}

/**
 * The view a member of an enum in the operand of `cast` is converted to
 * ({@link emitMemberForView}): `number`, for the member's own value, where the type of the
 * cast names a number and no text, and `string`, for the text of that value, where it names
 * a text and no number. Undefined where the cast converts nothing: the type of its operand
 * admits no enum, or the type of the cast names an enum, both a number and a text, or
 * neither.
 */
function castMemberView(cast: ts.AsExpression, ctx: LowerContext): TypeId | undefined {
  if (!admitsEnumType(resolveExpressionTypeId(cast.expression, ctx), ctx)) return undefined;
  const target = ctx.checker.getTypeAtLocation(cast);
  if (admitsEnum(target)) return undefined;
  const toNumber = namesTypeOf(target, ts.TypeFlags.NumberLike);
  const toText = namesTypeOf(target, ts.TypeFlags.StringLike);
  if (toNumber === toText) return undefined;
  return toNumber ? CoreTypeIds.Number : CoreTypeIds.String;
}

/**
 * Emits the operator `opId` on the two operands on the stack, the values of `leftNode`
 * and `rightNode`, by the static types of the two. Returns false, with a diagnostic at
 * `diagNode`, where a type is not known or no overload takes the operands.
 */
function emitBinaryOperatorForNodes(
  opId: string,
  leftNode: ts.Expression,
  rightNode: ts.Expression,
  diagNode: ts.Node,
  ctx: LowerContext
): boolean {
  const lhsTypeId = resolveExpressionTypeId(leftNode, ctx);
  const rhsTypeId = resolveExpressionTypeId(rightNode, ctx);

  if (!lhsTypeId || !rhsTypeId) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotDetermineTypesForBinaryOp, "Cannot determine types for binary operator", diagNode)
    );
    return false;
  }

  return emitBinaryOperatorForTypes(opId, lhsTypeId, rhsTypeId, leftNode, rightNode, diagNode, ctx);
}

/**
 * Emits the operator `opId` on the two operands on the stack, of types `lhsTypeId` and
 * `rhsTypeId`: an overload that takes them, or one that takes them once a single operand
 * is converted. Where there is neither and an operand has a view as a number or a text
 * ({@link enumOperandView}), a member in it is converted for that view and the operator is
 * that of the viewed types. Returns false, with a diagnostic at `diagNode`, where no
 * overload is found or the conversion is ambiguous.
 */
function emitBinaryOperatorForTypes(
  opId: string,
  lhsTypeId: TypeId,
  rhsTypeId: TypeId,
  leftNode: ts.Expression,
  rightNode: ts.Expression,
  diagNode: ts.Node,
  ctx: LowerContext
): boolean {
  const directResolution = resolveOperatorWithExpansion(opId, [lhsTypeId, rhsTypeId], ctx.services);
  if (directResolution) {
    emitHandOverAll([lhsTypeId, rhsTypeId], [leftNode, rightNode], ctx);
    ctx.ir.push({ kind: "HostCall", fnName: directResolution, argc: 2 });
    return true;
  }

  const rightCandidate = resolveBinaryOperatorCandidate(opId, lhsTypeId, rhsTypeId, "right", ctx.services);
  const leftCandidate = resolveBinaryOperatorCandidate(opId, lhsTypeId, rhsTypeId, "left", ctx.services);

  if (rightCandidate && leftCandidate) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.AmbiguousImplicitBinaryConversion,
        `Ambiguous implicit conversion for ${opId}(${lhsTypeId}, ${rhsTypeId}): ${describeBinaryOperatorCandidate(rightCandidate)} or ${describeBinaryOperatorCandidate(leftCandidate)}`,
        diagNode
      )
    );
    return false;
  }

  const resolved = rightCandidate ?? leftCandidate;
  if (!resolved) {
    const leftView = enumOperandView(lhsTypeId, ctx);
    const rightView = enumOperandView(rhsTypeId, ctx);
    if (leftView || rightView) {
      if (rightView) emitMemberForView(rightView, ctx);
      if (leftView) {
        ctx.ir.push({ kind: "Swap" });
        emitMemberForView(leftView, ctx);
        ctx.ir.push({ kind: "Swap" });
      }
      return emitBinaryOperatorForTypes(
        opId,
        leftView ?? lhsTypeId,
        rightView ?? rhsTypeId,
        leftNode,
        rightNode,
        diagNode,
        ctx
      );
    }
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.NoOperatorOverload,
        `No operator overload for ${opId}(${lhsTypeId}, ${rhsTypeId})`,
        diagNode
      )
    );
    return false;
  }

  if (resolved.conversion) {
    emitOperandConversion(resolved.conversion, ctx);
    // The conversion gives a value of its type; the other operand is handed over under the same type, which both
    // operands of the overload have.
    const { operand, toTypeId } = resolved.conversion;
    emitHandOverAll(operand === "left" ? [undefined, toTypeId] : [toTypeId, undefined], [leftNode, rightNode], ctx);
  }

  ctx.ir.push({ kind: "HostCall", fnName: resolved.operatorFnName, argc: 2 });
  return true;
}

/** Lower a validated descriptor's TS source to IR functions, producing a {@link ProgramLoweringResult}. */
export function lowerProgram(...args: Parameters<typeof lowerProgramBody>): ProgramLoweringResult {
  const derivationDiags: CompileDiagnostic[] = [];
  const result = withDerivationDiagnostics(derivationDiags, args[0], () => lowerProgramBody(...args));
  result.diagnostics.push(...derivationDiags);
  return result;
}

function lowerProgramBody(
  sourceFile: ts.SourceFile,
  descriptor: ExtractedDescriptor,
  checker: ts.TypeChecker,
  services: BrainServices,
  projectNamespace: string,
  importedFunctions?: ImportedFunction[],
  importedVariables?: ImportedVariable[],
  importedModules: ts.SourceFile[] = [],
  importedClasses?: ImportedClass[],
  importedEnums?: ImportedEnum[],
  importedInterfaces?: ImportedInterface[],
  importedTypeAliases?: ImportedTypeAlias[],
  inlinedSystemConsts?: InlinedSystemConst[],
  carriedPrivateFunctions?: ts.FunctionDeclaration[],
  importedStructTypeDecls?: ImportedStructTypeDecl[]
): ProgramLoweringResult {
  const diagnostics: CompileDiagnostic[] = [];
  const callsiteVars = new Map<ts.VariableDeclaration, number>();
  const functionTable = new Map<string, number>();
  // Module-level function-table contributors (helpers and classes) in func-id
  // reservation order. Body lowering walks this list in the same order, so each
  // lowered entry's index in the function array equals its reserved func id.
  const moduleFunctionDecls: ({ kind: "helper"; node: ts.FunctionDeclaration } | { kind: "class"; info: ClassInfo })[] =
    [];
  const classInfos: ClassInfo[] = [];
  const interfaceInfos: InterfaceInfo[] = [];
  const typeAliasInfos: TypeAliasInfo[] = [];
  const localEnumNodes: ts.EnumDeclaration[] = [];
  const funcIdCounter = { value: 0 };
  const closureFunctions = new Map<number, FunctionEntry>();

  // Module-level variables (outside the descriptor's default export) are stored
  // as "callsite variables" -- a separate namespace from function-local variables.
  // Callsite vars are distinct per user tile instance, persist across invocations.
  let nextCallsiteVar = 0;

  // The consts lowered again at each reference, by declaration symbol (see
  // `LowerContext.inlineConsts`). Those of co-located Systems are added below.
  const inlineConsts = new Map<ts.Symbol, ts.Expression>();
  for (const ic of inlinedSystemConsts ?? []) {
    inlineConsts.set(ic.symbol, ic.initializer);
  }

  // `const X = System({...})` bindings: a brain-global store separate from
  // callsite vars. Collected here (local and imported), then registered below.
  const systemBindings = new Map<ts.Symbol, SystemBinding>();
  const systemDecls: { symbol: ts.Symbol; declName: string; config: ts.ObjectLiteralExpression }[] = [];
  let nextSystemSlot = 0;
  const collectSystemDecl = (nameNode: ts.Identifier, initializer: ts.Expression | undefined): boolean => {
    const config = systemConfigObject(initializer);
    if (!config) return false;
    const symbol = checker.getSymbolAtLocation(nameNode);
    if (!symbol) {
      diagnostics.push(
        makeDiag(
          LoweringDiagCode.SystemBindingUnresolvable,
          `Cannot resolve the declaration of System '${nameNode.text}'.`,
          nameNode
        )
      );
      return true;
    }
    if (!systemBindings.has(symbol) && !systemDecls.some((d) => d.symbol === symbol)) {
      systemDecls.push({ symbol, declName: nameNode.text, config });
    }
    return true;
  };

  // `const X = StructType({...})` bindings: gathered here across the entry
  // module and every imported module, then resolved and registered as one set
  // (register-if-absent, keyed by `<namespace>:<file>::<binding>` identity). Field
  // resolution never depends on declaration or import-visit order.
  const structTypes: ArtifactStructTypeInfo[] = [];
  const pendingStructTypeDecls: PendingStructTypeDecl[] = [];
  const collectedStructIdentities = new Set<string>();
  const collectStructTypeDecl = (nameNode: ts.Identifier, initializer: ts.Expression | undefined): boolean => {
    const call = structTypeCallExpression(initializer);
    if (!call) return false;
    const config = structTypeConfigObject(initializer);
    if (!config) {
      diagnostics.push(
        makeDiag(
          LoweringDiagCode.StructTypeConfigNotObjectLiteral,
          `\`StructType\` for '${nameNode.text}' requires a single inline object-literal config.`,
          call
        )
      );
      return true;
    }
    const identity = qualifiedDeclarationName(projectNamespace, config.getSourceFile().fileName, nameNode.text);
    if (collectedStructIdentities.has(identity)) return true;
    collectedStructIdentities.add(identity);
    pendingStructTypeDecls.push({ identity, declName: nameNode.text, config });
    return true;
  };

  // Reserves the func ids of a class and a slot for each static field, once per
  // declaration. The ids are reserved in the order `lowerClassDeclaration` lowers
  // the bodies: constructor, methods, static methods, accessors in member order.
  const collectClass = (node: ts.ClassDeclaration, name: string, declaringFile: ts.SourceFile): void => {
    if (classInfos.some((ci) => ci.node === node)) return;
    const info: ClassInfo = {
      node,
      name,
      sourceFile: declaringFile,
      typeId: mkTypeId(NativeType.Struct, qualifiedDeclarationName(projectNamespace, declaringFile.fileName, name)),
      constructorFuncId: funcIdCounter.value++,
      methodFuncIds: new Map(),
      staticFieldSlots: new Map(),
      staticMethodFuncIds: new Map(),
      getterFuncIds: new Map(),
      setterFuncIds: new Map(),
      staticGetterFuncIds: new Map(),
      staticSetterFuncIds: new Map(),
    };
    for (const member of node.members) {
      if (!ts.isMethodDeclaration(member) || !ts.isIdentifier(member.name) || hasStaticModifier(member)) continue;
      const funcId = funcIdCounter.value++;
      info.methodFuncIds.set(member.name.text, funcId);
      functionTable.set(methodKey(info, member.name.text), funcId);
    }
    for (const member of node.members) {
      if (!ts.isMethodDeclaration(member) || !ts.isIdentifier(member.name) || !hasStaticModifier(member)) continue;
      const funcId = funcIdCounter.value++;
      info.staticMethodFuncIds.set(member.name.text, funcId);
      functionTable.set(staticMethodKey(info, member.name.text), funcId);
    }
    for (const member of node.members) {
      if (!member.name || !ts.isIdentifier(member.name)) continue;
      const isStatic = hasStaticModifier(member);
      if (ts.isPropertyDeclaration(member) && isStatic) {
        info.staticFieldSlots.set(member.name.text, nextCallsiteVar++);
      } else if (ts.isGetAccessorDeclaration(member)) {
        (isStatic ? info.staticGetterFuncIds : info.getterFuncIds).set(member.name.text, funcIdCounter.value++);
      } else if (ts.isSetAccessorDeclaration(member)) {
        (isStatic ? info.staticSetterFuncIds : info.setterFuncIds).set(member.name.text, funcIdCounter.value++);
      }
    }
    classInfos.push(info);
    moduleFunctionDecls.push({ kind: "class", info });
  };

  const entryFuncId = funcIdCounter.value++;

  for (const stmt of sourceFile.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      functionTable.set(moduleFunctionKey(stmt), funcIdCounter.value++);
      moduleFunctionDecls.push({ kind: "helper", node: stmt });
    } else if (ts.isEnumDeclaration(stmt)) {
      localEnumNodes.push(stmt);
    } else if (ts.isClassDeclaration(stmt) && stmt.name) {
      collectClass(stmt, stmt.name.text, sourceFile);
    } else if (ts.isInterfaceDeclaration(stmt) && stmt.name) {
      interfaceInfos.push({ node: stmt, name: stmt.name.text, sourceFile });
    } else if (ts.isTypeAliasDeclaration(stmt) && stmt.name) {
      typeAliasInfos.push({ node: stmt, name: stmt.name.text, sourceFile });
    } else if (ts.isVariableStatement(stmt) && !isInsideDescriptor(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) {
          if (collectSystemDecl(decl.name, decl.initializer)) continue;
          if (collectStructTypeDecl(decl.name, decl.initializer)) continue;
          if (!callsiteVars.has(variableKey(decl, checker)))
            callsiteVars.set(variableKey(decl, checker), nextCallsiteVar++);
        }
      }
    }
  }

  if (importedVariables) {
    for (const { declaration } of importedVariables) {
      const { name, initializer } = declaration;
      if (ts.isIdentifier(name) && collectSystemDecl(name, initializer)) continue;
      if (ts.isIdentifier(name) && collectStructTypeDecl(name, initializer)) continue;
      if (!callsiteVars.has(variableKey(declaration, checker))) {
        callsiteVars.set(variableKey(declaration, checker), nextCallsiteVar++);
      }
    }
  }

  for (const file of importedModules) {
    for (const decl of topLevelVariables(file)) {
      if (systemConfigObject(decl.initializer) || structTypeCallExpression(decl.initializer)) continue;
      if (!callsiteVars.has(variableKey(decl, checker)))
        callsiteVars.set(variableKey(decl, checker), nextCallsiteVar++);
    }
  }

  if (importedStructTypeDecls) {
    for (const decl of importedStructTypeDecls) {
      collectStructTypeDecl(decl.nameNode, decl.initializer);
    }
  }

  structTypes.push(
    ...registerCollectedStructTypes(pendingStructTypeDecls, checker, services, projectNamespace, diagnostics)
  );

  if (importedFunctions) {
    for (const imp of importedFunctions) {
      const declaredName = imp.node.name?.text;
      if (!declaredName) continue;
      if (!functionTable.has(moduleFunctionKey(imp.node))) {
        functionTable.set(moduleFunctionKey(imp.node), funcIdCounter.value++);
        moduleFunctionDecls.push({ kind: "helper", node: imp.node });
      }
    }
  }

  if (carriedPrivateFunctions) {
    for (const node of carriedPrivateFunctions) {
      if (!node.name) continue;
      const key = moduleFunctionKey(node);
      if (!functionTable.has(key)) {
        functionTable.set(key, funcIdCounter.value++);
        moduleFunctionDecls.push({ kind: "helper", node });
      }
    }
  }

  for (const file of importedModules) {
    for (const stmt of file.statements) {
      if (!ts.isFunctionDeclaration(stmt) || !stmt.name || !stmt.body) continue;
      if (functionTable.has(moduleFunctionKey(stmt))) continue;
      functionTable.set(moduleFunctionKey(stmt), funcIdCounter.value++);
      moduleFunctionDecls.push({ kind: "helper", node: stmt });
    }
  }

  for (const ic of importedClasses ?? []) {
    collectClass(ic.node, ic.name, ic.sourceFile);
  }

  if (importedInterfaces) {
    for (const ii of importedInterfaces) {
      if (!interfaceInfos.some((existing) => existing.name === ii.name)) {
        interfaceInfos.push({ node: ii.node, name: ii.name, sourceFile: ii.sourceFile });
      }
    }
  }

  if (importedTypeAliases) {
    for (const ita of importedTypeAliases) {
      if (!typeAliasInfos.some((existing) => existing.name === ita.name)) {
        typeAliasInfos.push({ node: ita.node, name: ita.name, sourceFile: ita.sourceFile });
      }
    }
  }

  let userOnPageEnteredFuncId: number | undefined;
  if (descriptor.onPageEnteredNode) {
    userOnPageEnteredFuncId = funcIdCounter.value++;
  }

  const hasInitializers = hasTopLevelInitializers(sourceFile) || sourceFile.statements.some(isModuleLevelCode);
  const hasImportedInitializers = importedModules.some((file) =>
    topLevelVariables(file).some((d) => d.initializer && callsiteVars.has(variableKey(d, checker)))
  );
  const hasStaticFields = classInfos.some((ci) => ci.staticFieldSlots.size > 0);
  let initializerFuncId: number | undefined;
  if (hasInitializers || hasImportedInitializers || hasStaticFields) {
    initializerFuncId = funcIdCounter.value++;
  }

  let activationFuncId: number | undefined;
  if (userOnPageEnteredFuncId !== undefined) {
    activationFuncId = funcIdCounter.value++;
  }

  let deactivationFuncId: number | undefined;
  if (descriptor.onPageExitedNode) {
    deactivationFuncId = funcIdCounter.value++;
  }

  const functions: FunctionEntry[] = [];

  registerUserEnumTypes(localEnumNodes, importedEnums ?? [], checker, diagnostics, services, projectNamespace);

  // Reserve all user-declared named types before finalizing any: a field
  // naming another user class, interface, or type alias resolves to its
  // qualified reservation regardless of declaration or import-visit order.
  const reservedClasses: { info: ClassInfo; typeId: string }[] = [];
  for (const ci of classInfos) {
    const typeId = reserveClassStructType(ci, services, projectNamespace);
    if (typeId) reservedClasses.push({ info: ci, typeId });
  }

  const reservedInterfaces: { info: InterfaceInfo; typeId: string }[] = [];
  for (const ii of interfaceInfos) {
    const typeId = reserveInterfaceStructType(ii, checker, diagnostics, services, projectNamespace);
    if (typeId) reservedInterfaces.push({ info: ii, typeId });
  }

  const reservedTypeAliases: { info: TypeAliasInfo; typeId: string }[] = [];
  for (const tai of typeAliasInfos) {
    const typeId = reserveTypeAliasStructType(tai, checker, diagnostics, services, projectNamespace);
    if (typeId) reservedTypeAliases.push({ info: tai, typeId });
  }

  for (const { info, typeId } of reservedClasses) {
    finalizeClassStructType(info, typeId, checker, diagnostics, services, projectNamespace);
  }

  for (const { info, typeId } of reservedInterfaces) {
    finalizeInterfaceStructType(info, typeId, checker, diagnostics, services, projectNamespace);
  }

  for (const { info, typeId } of reservedTypeAliases) {
    finalizeTypeAliasStructType(info, typeId, checker, diagnostics, services, projectNamespace);
  }

  // Register each System's state struct type and reserve its func ids (methods,
  // user init/think bodies, and the generated wrappers) before any body is
  // lowered, so references resolve and func ids stay contiguous. State field
  // types resolve against the completed registry: every user-declared named
  // type (StructType, enum, class, interface, type alias) registers above.
  // Reservation order here must match the push order in the System
  // body-lowering pass below.
  const orderedSystemBindings: SystemBinding[] = [];
  for (const decl of systemDecls) {
    const parts = extractSystemConfig(decl.config, diagnostics);
    if (!parts) continue;
    const stateDef = autoRegisterAnonymousStruct(
      checker.getTypeAtLocation(parts.stateNode),
      checker,
      services,
      projectNamespace
    );
    if (!stateDef) {
      diagnostics.push(
        makeDiag(
          LoweringDiagCode.SystemStateUnresolvable,
          "`System` `state` must be a non-empty object of VM-representable fields (numbers, strings, booleans, enums, or struct values such as class, interface, type alias, or StructType instances).",
          parts.stateNode
        )
      );
      continue;
    }
    const localSlot = nextSystemSlot++;
    const methodFuncIds = new Map<string, number>();
    const systemIdentity = qualifiedDeclarationName(
      projectNamespace,
      decl.config.getSourceFile().fileName,
      decl.declName
    );
    parts.methodNodes.forEach((_node, methodName) => {
      const funcId = funcIdCounter.value++;
      methodFuncIds.set(methodName, funcId);
      functionTable.set(systemMethodKey(systemIdentity, methodName), funcId);
    });
    const userInitFuncId = parts.initNode ? funcIdCounter.value++ : undefined;
    const userThinkFuncId = parts.thinkNode ? funcIdCounter.value++ : undefined;
    const initWrapperFuncId = funcIdCounter.value++;
    const thinkWrapperFuncId = parts.thinkNode ? funcIdCounter.value++ : undefined;
    const binding: SystemBinding = {
      identity: systemIdentity,
      name: parts.name,
      localSlot,
      stateTypeId: stateDef.typeId,
      stateNode: parts.stateNode,
      initWrapperFuncId,
      thinkWrapperFuncId,
      userInitFuncId,
      initNode: parts.initNode,
      userThinkFuncId,
      thinkNode: parts.thinkNode,
      methodFuncIds,
      methodNodes: parts.methodNodes,
    };
    systemBindings.set(decl.symbol, binding);
    orderedSystemBindings.push(binding);
  }

  // Co-located Systems (defined in this module) reference module-level `const`s
  // whose per-callsite backing store is not bound in the System fiber; add them
  // to the inline map.
  const coLocatedSystemConfigs = systemDecls
    .filter((decl) => decl.config.getSourceFile() === sourceFile)
    .map((decl) => decl.config);
  for (const ic of collectCoLocatedSystemConsts(coLocatedSystemConfigs, sourceFile, checker, diagnostics)) {
    inlineConsts.set(ic.symbol, ic.initializer);
  }

  const onExecEntry = lowerOnExecuteBody(
    descriptor,
    sourceFile,
    checker,
    callsiteVars,
    functionTable,
    diagnostics,
    funcIdCounter,
    closureFunctions,
    services,
    projectNamespace,
    classInfos,
    systemBindings
  );
  functions.push(onExecEntry);

  for (const decl of moduleFunctionDecls) {
    if (decl.kind === "helper") {
      functions.push(
        lowerHelperFunction(
          decl.node,
          checker,
          callsiteVars,
          functionTable,
          diagnostics,
          funcIdCounter,
          closureFunctions,
          services,
          projectNamespace,
          classInfos,
          systemBindings,
          inlineConsts
        )
      );
    } else {
      functions.push(
        ...lowerClassDeclaration(
          decl.info,
          checker,
          callsiteVars,
          functionTable,
          diagnostics,
          funcIdCounter,
          closureFunctions,
          services,
          projectNamespace,
          classInfos
        )
      );
    }
  }

  if (descriptor.onPageEnteredNode) {
    const entry = lowerOnPageEnteredBody(
      descriptor,
      checker,
      callsiteVars,
      functionTable,
      diagnostics,
      funcIdCounter,
      closureFunctions,
      services,
      projectNamespace,
      classInfos,
      systemBindings
    );
    functions.push(entry);
  }

  if (initializerFuncId !== undefined) {
    const initEntry = generateModuleInitWithImports(
      sourceFile,
      checker,
      callsiteVars,
      functionTable,
      diagnostics,
      funcIdCounter,
      closureFunctions,
      importedModules,
      classInfos,
      services,
      projectNamespace,
      systemBindings
    );
    functions.push(initEntry);
  }

  if (activationFuncId !== undefined) {
    const activationEntry = generateActivationFunction(descriptor.name, userOnPageEnteredFuncId);
    functions.push(activationEntry);
  }

  if (deactivationFuncId !== undefined) {
    const exitEntry = lowerOnPageExitedBody(
      descriptor,
      checker,
      callsiteVars,
      functionTable,
      diagnostics,
      funcIdCounter,
      closureFunctions,
      services,
      projectNamespace,
      classInfos,
      systemBindings
    );
    functions.push(exitEntry);
  }

  // System bodies and generated wrappers. Pushed after the page hooks and
  // before closures so each entry's array index equals its reserved func id.
  const systems: LoweredSystem[] = [];
  for (const binding of orderedSystemBindings) {
    binding.methodNodes.forEach((node, methodName) => {
      functions.push({
        ...lowerSystemFnEntry(
          node,
          `${binding.name}.${methodName}`,
          checker,
          callsiteVars,
          functionTable,
          diagnostics,
          funcIdCounter,
          closureFunctions,
          services,
          projectNamespace,
          classInfos,
          systemBindings,
          binding.stateTypeId,
          binding.methodFuncIds,
          inlineConsts
        ),
        takesReceiver: true,
      });
    });
    if (binding.initNode) {
      functions.push(
        lowerSystemFnEntry(
          binding.initNode,
          `${binding.name}.init`,
          checker,
          callsiteVars,
          functionTable,
          diagnostics,
          funcIdCounter,
          closureFunctions,
          services,
          projectNamespace,
          classInfos,
          systemBindings,
          binding.stateTypeId,
          binding.methodFuncIds,
          inlineConsts
        )
      );
    }
    if (binding.thinkNode) {
      functions.push(
        lowerSystemFnEntry(
          binding.thinkNode,
          `${binding.name}.think`,
          checker,
          callsiteVars,
          functionTable,
          diagnostics,
          funcIdCounter,
          closureFunctions,
          services,
          projectNamespace,
          classInfos,
          systemBindings,
          binding.stateTypeId,
          binding.methodFuncIds,
          inlineConsts
        )
      );
    }
    functions.push(
      generateSystemInitWrapper(
        binding,
        checker,
        callsiteVars,
        functionTable,
        diagnostics,
        funcIdCounter,
        closureFunctions,
        services,
        projectNamespace,
        classInfos,
        systemBindings,
        inlineConsts
      )
    );
    if (binding.thinkNode && binding.thinkWrapperFuncId !== undefined && binding.userThinkFuncId !== undefined) {
      functions.push(
        generateSystemThinkWrapper(
          binding.name,
          binding.localSlot,
          binding.userThinkFuncId,
          binding.thinkNode.parameters.length
        )
      );
    }
    systems.push({
      identity: binding.identity,
      name: binding.name,
      localSlot: binding.localSlot,
      initFuncId: binding.initWrapperFuncId,
      thinkFuncId: binding.thinkWrapperFuncId,
    });
  }

  const closureEntries = Array.from(closureFunctions.entries())
    .sort(([a], [b]) => a - b)
    .map(([, entry]) => entry);
  functions.push(...closureEntries);

  return {
    functions,
    entryFuncId,
    initializerFuncId,
    activationFuncId,
    deactivationFuncId,
    numStateSlots: nextCallsiteVar,
    functionTable,
    diagnostics,
    systems,
    structTypes,
  };
}

function lowerOnPageEnteredBody(
  descriptor: ExtractedDescriptor,
  checker: ts.TypeChecker,
  callsiteVars: Map<ts.VariableDeclaration, number>,
  functionTable: Map<string, number>,
  sharedDiagnostics: CompileDiagnostic[],
  funcIdCounter: { value: number },
  closureFunctions: Map<number, FunctionEntry>,
  services: BrainServices,
  projectNamespace: string,
  classInfos: ClassInfo[],
  systemBindings: Map<ts.Symbol, SystemBinding>
): FunctionEntry {
  const ir: IrNode[] = [];
  const funcNode = descriptor.onPageEnteredNode!;

  const paramLocals = new Map<string, number>();
  const ctxParam = funcNode.parameters[0];
  if (ctxParam && ts.isIdentifier(ctxParam.name)) {
    paramLocals.set(ctxParam.name.text, 0);
  }

  const scopeStack = new ScopeStack(1);
  const funcScopeId = scopeStack.initFunctionScope(0, `${descriptor.name}.onPageEntered`);

  if (ctxParam && ts.isIdentifier(ctxParam.name)) {
    scopeStack.addParameterMetadata(ctxParam.name.text, 0, funcScopeId);
  }

  const ctx: LowerContext = {
    services,
    projectNamespace,
    checker,
    paramsSymbol: undefined,
    paramLocals,
    scopeStack,
    ir,
    diagnostics: sharedDiagnostics,
    loopStack: [],
    breakStack: [],
    nextLabelId: 0,
    callsiteVars,
    functionTable,
    funcIdCounter,
    closureFunctions,
    currentFunctionName: `${descriptor.name}.onPageEntered`,
    currentReturnTypeId: resolveSignatureReturnTypeId(funcNode, checker, services, projectNamespace),
    classInfos,
    systemBindings,
    nonSuspendableContext: "`onPageEntered`",
  };

  const body = funcNode.body;
  if (!body || !ts.isBlock(body)) {
    sharedDiagnostics.push({
      code: LoweringDiagCode.OnPageEnteredHasNoBody,
      message: "onPageEntered function has no body",
      severity: "error",
    });
    scopeStack.finalizeFunctionScope(ir.length);
    return {
      ir,
      numParams: 1,
      numLocals: scopeStack.nextLocal,
      name: `${descriptor.name}.onPageEntered`,
      scopeMetadata: [...scopeStack.scopeMetadata],
      localMetadata: [...scopeStack.localMetadata],
      isGenerated: false,
      sourceFileName: funcNode.getSourceFile()?.fileName,
      functionSpan: spanFromNode(funcNode),
    };
  }

  if (ctxParam && ts.isIdentifier(ctxParam.name)) lowerParameterPrologueEntry(ctxParam, 0, ctx);
  lowerEntryExtraParameters(funcNode.parameters, 1, ctx);
  lowerStatements(body.statements, ctx);

  ir.push({ kind: "PushConst", value: NIL_VALUE });
  ir.push({ kind: "Return" });

  scopeStack.finalizeFunctionScope(ir.length);
  return {
    ir,
    numParams: 1,
    numLocals: scopeStack.nextLocal,
    name: `${descriptor.name}.onPageEntered`,
    scopeMetadata: [...scopeStack.scopeMetadata],
    localMetadata: [...scopeStack.localMetadata],
    isGenerated: false,
    sourceFileName: funcNode.getSourceFile()?.fileName,
    functionSpan: spanFromNode(funcNode),
  };
}

function lowerOnPageExitedBody(
  descriptor: ExtractedDescriptor,
  checker: ts.TypeChecker,
  callsiteVars: Map<ts.VariableDeclaration, number>,
  functionTable: Map<string, number>,
  sharedDiagnostics: CompileDiagnostic[],
  funcIdCounter: { value: number },
  closureFunctions: Map<number, FunctionEntry>,
  services: BrainServices,
  projectNamespace: string,
  classInfos: ClassInfo[],
  systemBindings: Map<ts.Symbol, SystemBinding>
): FunctionEntry {
  const ir: IrNode[] = [];
  const funcNode = descriptor.onPageExitedNode!;

  const paramLocals = new Map<string, number>();
  const ctxParam = funcNode.parameters[0];
  if (ctxParam && ts.isIdentifier(ctxParam.name)) {
    paramLocals.set(ctxParam.name.text, 0);
  }

  const scopeStack = new ScopeStack(1);
  const funcScopeId = scopeStack.initFunctionScope(0, `${descriptor.name}.onPageExited`);

  if (ctxParam && ts.isIdentifier(ctxParam.name)) {
    scopeStack.addParameterMetadata(ctxParam.name.text, 0, funcScopeId);
  }

  const ctx: LowerContext = {
    services,
    projectNamespace,
    checker,
    paramsSymbol: undefined,
    paramLocals,
    scopeStack,
    ir,
    diagnostics: sharedDiagnostics,
    loopStack: [],
    breakStack: [],
    nextLabelId: 0,
    callsiteVars,
    functionTable,
    funcIdCounter,
    closureFunctions,
    currentFunctionName: `${descriptor.name}.onPageExited`,
    currentReturnTypeId: resolveSignatureReturnTypeId(funcNode, checker, services, projectNamespace),
    classInfos,
    systemBindings,
    nonSuspendableContext: "`onPageExited`",
  };

  const body = funcNode.body;
  if (!body || !ts.isBlock(body)) {
    sharedDiagnostics.push({
      code: LoweringDiagCode.OnPageExitedHasNoBody,
      message: "onPageExited function has no body",
      severity: "error",
    });
    scopeStack.finalizeFunctionScope(ir.length);
    return {
      ir,
      numParams: 1,
      numLocals: scopeStack.nextLocal,
      name: `${descriptor.name}.onPageExited`,
      injectCtxTypeId: ContextTypeIds.Context,
      scopeMetadata: [...scopeStack.scopeMetadata],
      localMetadata: [...scopeStack.localMetadata],
      isGenerated: false,
      sourceFileName: funcNode.getSourceFile()?.fileName,
      functionSpan: spanFromNode(funcNode),
    };
  }

  if (ctxParam && ts.isIdentifier(ctxParam.name)) lowerParameterPrologueEntry(ctxParam, 0, ctx);
  lowerEntryExtraParameters(funcNode.parameters, 1, ctx);
  lowerStatements(body.statements, ctx);

  ir.push({ kind: "PushConst", value: NIL_VALUE });
  ir.push({ kind: "Return" });

  scopeStack.finalizeFunctionScope(ir.length);
  return {
    ir,
    numParams: 1,
    numLocals: scopeStack.nextLocal,
    name: `${descriptor.name}.onPageExited`,
    injectCtxTypeId: ContextTypeIds.Context,
    scopeMetadata: [...scopeStack.scopeMetadata],
    localMetadata: [...scopeStack.localMetadata],
    isGenerated: false,
    sourceFileName: funcNode.getSourceFile()?.fileName,
    functionSpan: spanFromNode(funcNode),
  };
}

function generateActivationFunction(name: string, userOnPageEnteredFuncId: number | undefined): FunctionEntry {
  const ir: IrNode[] = [];

  if (userOnPageEnteredFuncId !== undefined) {
    ir.push({ kind: "LoadLocal", index: 0 });
    ir.push({ kind: "Call", funcIndex: userOnPageEnteredFuncId, argc: 1 });
    ir.push({ kind: "Pop" });
  }

  ir.push({ kind: "PushConst", value: NIL_VALUE });
  ir.push({ kind: "Return" });

  return {
    ir,
    numParams: 1,
    numLocals: 1,
    name: `${name}.<activation>`,
    injectCtxTypeId: ContextTypeIds.Context,
    isGenerated: true,
  };
}

/** Returns the `System({...})` config object literal when `expr` is a `System(...)` call, else undefined. */
export function systemConfigObject(expr: ts.Expression | undefined): ts.ObjectLiteralExpression | undefined {
  if (!expr || !ts.isCallExpression(expr)) return undefined;
  if (!ts.isIdentifier(expr.expression) || expr.expression.text !== "System") return undefined;
  const arg = expr.arguments[0];
  return arg && ts.isObjectLiteralExpression(arg) ? arg : undefined;
}

function propertyNameText(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return undefined;
}

/** A System's config members split into state, lifecycle, and methods. */
interface SystemConfigParts {
  name: string;
  stateNode: ts.Expression;
  initNode?: SystemFnNode;
  thinkNode?: SystemFnNode;
  methodNodes: Map<string, SystemFnNode>;
}

/** Pull a function-like config member out of a method shorthand or a property whose value is a function/arrow. */
function systemMemberFn(member: ts.ObjectLiteralElementLike): SystemFnNode | undefined {
  if (ts.isMethodDeclaration(member)) return member;
  if (ts.isPropertyAssignment(member)) {
    const init = member.initializer;
    if (ts.isFunctionExpression(init) || ts.isArrowFunction(init)) return init;
  }
  return undefined;
}

/**
 * Parse a `System({...})` config object literal into its parts. Every member is
 * validated: a malformed or unrecognized member (spread, computed key, getter,
 * a non-string `name`, a non-object `state`, a non-function `init`/`think`/
 * method) reports a diagnostic. Returns `undefined` when `name` or `state` is
 * missing or invalid (the System cannot be built); otherwise returns the parts,
 * with any individually-invalid `init`/`think`/method omitted.
 */
function extractSystemConfig(
  config: ts.ObjectLiteralExpression,
  diagnostics: CompileDiagnostic[]
): SystemConfigParts | undefined {
  let name: string | undefined;
  let stateNode: ts.Expression | undefined;
  let initNode: SystemFnNode | undefined;
  let thinkNode: SystemFnNode | undefined;
  const methodNodes = new Map<string, SystemFnNode>();
  let sawName = false;
  let sawState = false;

  for (const member of config.properties) {
    if (!member.name) {
      diagnostics.push(
        makeDiag(
          LoweringDiagCode.SystemMemberNotMethod,
          "Spread members are not supported in a `System` config.",
          member
        )
      );
      continue;
    }
    const key = propertyNameText(member.name);
    if (key === undefined) {
      diagnostics.push(
        makeDiag(
          LoweringDiagCode.SystemMemberNotMethod,
          "Computed member names are not supported in a `System` config.",
          member.name
        )
      );
      continue;
    }

    if (key === "name") {
      sawName = true;
      if (ts.isPropertyAssignment(member) && ts.isStringLiteralLike(member.initializer)) {
        name = member.initializer.text;
      } else {
        diagnostics.push(
          makeDiag(
            LoweringDiagCode.SystemNameNotStringLiteral,
            "`System` config `name` must be a string literal.",
            member
          )
        );
      }
      continue;
    }
    if (key === "state") {
      sawState = true;
      if (ts.isPropertyAssignment(member)) {
        stateNode = member.initializer;
      } else {
        diagnostics.push(
          makeDiag(LoweringDiagCode.SystemStateNotObject, "`System` config `state` must be an object.", member)
        );
      }
      continue;
    }
    if (key === "init" || key === "think") {
      const fn = systemMemberFn(member);
      if (fn) {
        if (key === "init") initNode = fn;
        else thinkNode = fn;
      } else {
        diagnostics.push(
          makeDiag(
            LoweringDiagCode.SystemLifecycleNotFunction,
            `\`System\` config \`${key}\` must be a method or inline function.`,
            member
          )
        );
      }
      continue;
    }
    const fn = systemMemberFn(member);
    if (fn) {
      methodNodes.set(key, fn);
    } else {
      diagnostics.push(
        makeDiag(
          LoweringDiagCode.SystemMemberNotMethod,
          `\`System\` member '${key}' must be a method (use a method or inline function).`,
          member
        )
      );
    }
  }

  if (name === undefined) {
    if (!sawName) {
      diagnostics.push(
        makeDiag(LoweringDiagCode.SystemNameNotStringLiteral, "`System` config requires a string `name`.", config)
      );
    }
    return undefined;
  }
  if (stateNode === undefined) {
    if (!sawState) {
      diagnostics.push(
        makeDiag(LoweringDiagCode.SystemStateNotObject, "`System` config requires a `state` object.", config)
      );
    }
    return undefined;
  }
  return { name, stateNode, initNode, thinkNode, methodNodes };
}

/**
 * A `const X = StructType(...)` declaration collected from an imported module
 * (exported or not); the entry compile registers its type so references in
 * re-lowered bodies resolve.
 */
export interface ImportedStructTypeDecl {
  nameNode: ts.Identifier;
  initializer: ts.Expression;
}

/** Validated members of a `StructType({...})` config. Field types are canonical registry names, not yet resolved against the registry. */
interface StructTypeConfigParts {
  name: string;
  accessors: boolean;
  variables: boolean;
  fields: { name: string; typeName: string; typeExpr: ts.Expression }[];
  /** What `accessors` declares the tiles of the fields it names show, by field name. */
  accessorDisplays: ReadonlyMap<string, AuthoredTileDisplay>;
  /** What `variables` declares its tile shows; absent when it is a boolean. */
  variableDisplay?: AuthoredTileDisplay;
}

/**
 * The members of the object literal `value` of a `StructType` config, by name,
 * each written as `name: value` or as a shorthand. `where` names the object in
 * a message. Anything else pushes a diagnostic; returns undefined when one was
 * pushed.
 */
function readStructTypeObject(
  where: string,
  value: ts.Expression,
  checker: ts.TypeChecker,
  diagnostics: CompileDiagnostic[]
): Map<string, { nameNode: ts.Node; value: ts.Expression }> | undefined {
  const reject = (message: string, node: ts.Node): undefined => {
    diagnostics.push(makeDiag(LoweringDiagCode.StructTypeMemberInvalid, `\`StructType\` ${where} ${message}`, node));
    return undefined;
  };
  if (!ts.isObjectLiteralExpression(value)) return reject("must be an object literal.", value);
  const members = new Map<string, { nameNode: ts.Node; value: ts.Expression }>();
  let failed = false;
  for (const prop of value.properties) {
    const name = prop.name && propertyNameText(prop.name);
    let member: ts.Expression | undefined;
    if (ts.isPropertyAssignment(prop)) member = prop.initializer;
    else if (ts.isShorthandPropertyAssignment(prop)) member = shorthandValueExpression(prop, checker);
    if (name === undefined || member === undefined) {
      reject("members must be written as `name: value`, or as the name of a variable declared with a value.", prop);
      failed = true;
      continue;
    }
    members.set(name, { nameNode: prop.name!, value: member });
  }
  return failed ? undefined : members;
}

/**
 * Read a `{ label, icon }` object of the `StructType` config `config`, each
 * member an optional string literal. `where` names the object in a message.
 * The icon's span is that of `config` where a shorthand took its literal from
 * another file. Returns undefined when a diagnostic was pushed.
 */
function readTileDisplay(
  where: string,
  value: ts.Expression,
  config: ts.ObjectLiteralExpression,
  checker: ts.TypeChecker,
  diagnostics: CompileDiagnostic[]
): AuthoredTileDisplay | undefined {
  const members = readStructTypeObject(where, value, checker, diagnostics);
  if (!members) return undefined;
  const display: AuthoredTileDisplay = {};
  let failed = false;
  for (const [name, member] of members) {
    if ((name === "label" || name === "icon") && ts.isStringLiteral(member.value)) {
      display[name] = member.value.text;
      if (name === "icon") {
        display.iconSpan = spanOf(member.value.getSourceFile() === config.getSourceFile() ? member.value : config);
      }
      continue;
    }
    const known = name === "label" || name === "icon";
    diagnostics.push(
      makeDiag(
        LoweringDiagCode.StructTypeMemberInvalid,
        known
          ? `\`StructType\` ${where} \`${name}\` must be a string literal.`
          : `\`StructType\` ${where} takes \`label\` and \`icon\`, not \`${name}\`.`,
        known ? member.value : member.nameNode
      )
    );
    failed = true;
  }
  return failed ? undefined : display;
}

/**
 * Extract and validate a `StructType({...})` config: a string `name`, a
 * non-empty `fields` object of `name: type` entries (types normalized to
 * canonical registry names through the type-name expression forms), and
 * optional `accessors` and `variables`, each a boolean literal or an object
 * literal of the labels and icons of the tiles it derives. Each malformed member
 * pushes its own diagnostic; returns undefined when any member fails.
 */
export function extractStructTypeConfig(
  config: ts.ObjectLiteralExpression,
  checker: ts.TypeChecker,
  projectNamespace: string,
  diagnostics: CompileDiagnostic[]
): StructTypeConfigParts | undefined {
  let name: string | undefined;
  let accessors = false;
  let variables = false;
  let fieldsNode: ts.ObjectLiteralExpression | undefined;
  let sawFields = false;
  let failed = false;
  let accessorMembers: ReturnType<typeof readStructTypeObject>;
  const accessorDisplays = new Map<string, AuthoredTileDisplay>();
  let variableDisplay: AuthoredTileDisplay | undefined;

  const readBooleanMember = (memberName: string, value: ts.Expression): boolean => {
    if (value.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (value.kind === ts.SyntaxKind.FalseKeyword) return false;
    diagnostics.push(
      makeDiag(
        LoweringDiagCode.StructTypeMemberInvalid,
        `\`StructType\` \`${memberName}\` must be a boolean literal or an object literal.`,
        value
      )
    );
    failed = true;
    return false;
  };

  for (const prop of config.properties) {
    if (ts.isSpreadAssignment(prop)) {
      diagnostics.push(
        makeDiag(
          LoweringDiagCode.StructTypeMemberInvalid,
          "`StructType` config members must be written as `name: value`; spread is not supported.",
          prop
        )
      );
      failed = true;
      continue;
    }

    let memberName: string | undefined;
    let value: ts.Expression | undefined;
    const propertyName = ts.isPropertyAssignment(prop) ? propertyNameText(prop.name) : undefined;
    if (ts.isPropertyAssignment(prop) && propertyName !== undefined) {
      memberName = propertyName;
      value = prop.initializer;
    } else if (ts.isShorthandPropertyAssignment(prop)) {
      memberName = prop.name.text;
      if (memberName === "fields") {
        sawFields = true;
      }
      value = shorthandValueExpression(prop, checker);
      if (!value) {
        diagnostics.push(
          makeDiag(
            LoweringDiagCode.StructTypeMemberInvalid,
            `\`StructType\` \`${memberName}\` does not resolve to a declared value.`,
            prop
          )
        );
        failed = true;
        continue;
      }
    } else {
      diagnostics.push(
        makeDiag(
          LoweringDiagCode.StructTypeMemberInvalid,
          "`StructType` config members must be written as `name: value`; an accessor, a method, or a computed member name is not supported.",
          prop
        )
      );
      failed = true;
      continue;
    }

    switch (memberName) {
      case "name":
        if (ts.isStringLiteral(value)) {
          name = value.text;
        } else {
          diagnostics.push(
            makeDiag(
              LoweringDiagCode.StructTypeNameNotStringLiteral,
              "`StructType` `name` must be a string literal.",
              value
            )
          );
          failed = true;
        }
        break;
      case "fields":
        sawFields = true;
        if (ts.isObjectLiteralExpression(value)) {
          fieldsNode = value;
        } else {
          diagnostics.push(
            makeDiag(
              LoweringDiagCode.StructTypeMemberInvalid,
              "`StructType` `fields` must be an object literal of `name: type` entries.",
              value
            )
          );
          failed = true;
        }
        break;
      case "accessors":
        if (ts.isObjectLiteralExpression(value)) {
          accessors = true;
          accessorMembers = readStructTypeObject("`accessors`", value, checker, diagnostics);
          if (!accessorMembers) failed = true;
        } else {
          accessors = readBooleanMember("accessors", value);
        }
        break;
      case "variables":
        if (ts.isObjectLiteralExpression(value)) {
          variables = true;
          variableDisplay = readTileDisplay("`variables`", value, config, checker, diagnostics);
          if (!variableDisplay) failed = true;
        } else {
          variables = readBooleanMember("variables", value);
        }
        break;
    }
  }

  if (name === undefined && !failed) {
    diagnostics.push(
      makeDiag(LoweringDiagCode.StructTypeNameNotStringLiteral, "`StructType` config requires a string `name`.", config)
    );
    failed = true;
  }
  if (fieldsNode === undefined && !sawFields) {
    diagnostics.push(
      makeDiag(LoweringDiagCode.StructTypeMemberInvalid, "`StructType` config requires a `fields` object.", config)
    );
    failed = true;
  }

  const fields: { name: string; typeName: string; typeExpr: ts.Expression }[] = [];
  const declaredFieldNames = new Set<string>();
  if (fieldsNode) {
    for (const prop of fieldsNode.properties) {
      let fieldName: string | undefined;
      let typeExpr: ts.Expression | undefined;
      if (ts.isPropertyAssignment(prop) && (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) {
        fieldName = prop.name.text;
        typeExpr = prop.initializer;
      } else if (ts.isShorthandPropertyAssignment(prop)) {
        fieldName = prop.name.text;
        typeExpr = shorthandValueExpression(prop, checker);
      }
      if (fieldName === undefined) {
        diagnostics.push(
          makeDiag(
            LoweringDiagCode.StructTypeMemberInvalid,
            "Each `StructType` field must be a `name: type` entry.",
            prop
          )
        );
        failed = true;
        continue;
      }
      declaredFieldNames.add(fieldName);
      if (typeExpr === undefined) {
        diagnostics.push(
          makeDiag(
            LoweringDiagCode.StructTypeFieldTypeUnresolvable,
            `\`StructType\` field '${fieldName}' does not resolve to a declared type value.`,
            prop
          )
        );
        failed = true;
        continue;
      }
      if (fields.some((field) => field.name === fieldName)) {
        diagnostics.push(
          makeDiag(
            LoweringDiagCode.StructTypeDuplicateField,
            `\`StructType\` field '${fieldName}' is declared more than once.`,
            prop
          )
        );
        failed = true;
        continue;
      }
      const resolved = resolveTypeNameExpression(typeExpr, checker, projectNamespace);
      if ("error" in resolved) {
        diagnostics.push(
          makeDiag(
            LoweringDiagCode.StructTypeFieldTypeUnresolvable,
            `\`StructType\` field '${fieldName}' type ${resolved.error}.`,
            typeExpr
          )
        );
        failed = true;
        continue;
      }
      fields.push({ name: fieldName, typeName: resolved.name, typeExpr });
    }

    for (const [fieldName, member] of accessorMembers ?? []) {
      const display = readTileDisplay(`\`accessors\` '${fieldName}'`, member.value, config, checker, diagnostics);
      if (display) {
        accessorDisplays.set(fieldName, display);
      } else {
        failed = true;
      }
      if (!declaredFieldNames.has(fieldName)) {
        diagnostics.push(
          makeDiag(
            LoweringDiagCode.StructTypeMemberInvalid,
            `\`StructType\` \`accessors\` names '${fieldName}', which is not one of its \`fields\`.`,
            member.nameNode
          )
        );
        failed = true;
      }
    }

    if (fields.length === 0 && !failed) {
      diagnostics.push(
        makeDiag(
          LoweringDiagCode.StructTypeMemberInvalid,
          "`StructType` `fields` must declare at least one field.",
          fieldsNode
        )
      );
      failed = true;
    }
  }

  if (failed || name === undefined) {
    return undefined;
  }
  return { name, accessors, variables, fields, accessorDisplays, variableDisplay };
}

/** A `const X = StructType({...})` declaration gathered during collection, awaiting resolution and registration. */
interface PendingStructTypeDecl {
  /** Cross-module identity: `<declaring-file>::<binding-name>`. */
  identity: string;
  /** The declared binding name, used in diagnostics. */
  declName: string;
  config: ts.ObjectLiteralExpression;
}

/**
 * Resolve and register every gathered `StructType({...})` declaration against
 * the completed set, in dependency order; a struct-typed field resolves no
 * matter where its declaration sits. A field naming a declaration on the
 * current visit path closes a containment cycle and fails with
 * {@link LoweringDiagCode.StructTypeRecursiveField}; a field naming a
 * declaration that failed for its own reasons fails without a second
 * diagnostic. Returns artifact metadata for every registered declaration in
 * collection order.
 */
function registerCollectedStructTypes(
  pending: PendingStructTypeDecl[],
  checker: ts.TypeChecker,
  services: BrainServices,
  projectNamespace: string,
  diagnostics: CompileDiagnostic[]
): ArtifactStructTypeInfo[] {
  const registry = services.runtime.types;
  const extracted = new Map<string, { decl: PendingStructTypeDecl; parts: StructTypeConfigParts }>();
  const failed = new Set<string>();
  for (const decl of pending) {
    const parts = extractStructTypeConfig(decl.config, checker, projectNamespace, diagnostics);
    if (parts) {
      extracted.set(decl.identity, { decl, parts });
    } else {
      failed.add(decl.identity);
    }
  }

  const registered = new Map<string, ArtifactStructTypeInfo>();
  const VISITING = 1;
  const DONE = 2;
  const visitState = new Map<string, number>();
  const visitPath: string[] = [];

  const declNameOf = (identity: string): string => extracted.get(identity)?.decl.declName ?? identity;

  const finalize = (identity: string): void => {
    if (failed.has(identity)) return;
    const entry = extracted.get(identity)!;
    const fields: { name: string; typeId: TypeId }[] = [];
    for (const field of entry.parts.fields) {
      const fieldTypeId = registry.resolveByName(field.typeName);
      if (fieldTypeId === undefined) {
        // A field naming a declaration that already failed carries no second
        // diagnostic; that declaration's own diagnostic names the root cause.
        if (!failed.has(field.typeName)) {
          diagnostics.push(
            makeDiag(
              LoweringDiagCode.StructTypeFieldTypeUnresolvable,
              `\`StructType\` field '${field.name}' names unknown type "${field.typeName}".`,
              field.typeExpr
            )
          );
        }
        failed.add(identity);
        continue;
      }
      fields.push({ name: field.name, typeId: fieldTypeId });
    }
    if (failed.has(identity)) return;
    let typeId = registry.resolveByName(identity);
    if (typeId === undefined) {
      typeId = registry.withOwner("dynamic", () =>
        registry.addStructType(identity, {
          fields: List.from(
            fields.map((field, index) => ({ name: field.name, typeId: field.typeId, fieldIndex: index }))
          ),
        })
      );
    }
    registered.set(identity, {
      identity,
      name: entry.parts.name,
      typeId,
      accessors: entry.parts.accessors,
      variables: entry.parts.variables,
      fields: fields.map((field) => ({ ...field, ...entry.parts.accessorDisplays.get(field.name) })),
      ...(entry.parts.variableDisplay && { variableDisplay: entry.parts.variableDisplay }),
    });
  };

  const visit = (identity: string): void => {
    if (visitState.get(identity) === DONE) return;
    visitState.set(identity, VISITING);
    visitPath.push(identity);
    const entry = extracted.get(identity)!;
    for (const field of entry.parts.fields) {
      const dep = extracted.get(field.typeName);
      if (!dep) continue;
      if (visitState.get(field.typeName) === VISITING) {
        const cycle = visitPath.slice(visitPath.indexOf(field.typeName));
        const pathNames = [identity, ...cycle.slice(0, -1), identity].map(declNameOf);
        diagnostics.push(
          makeDiag(
            LoweringDiagCode.StructTypeRecursiveField,
            `\`StructType\` '${declNameOf(identity)}' field '${field.name}' creates a containment cycle: ${pathNames.join(" -> ")}. A struct value cannot contain its own type.`,
            field.typeExpr
          )
        );
        for (const member of cycle) {
          failed.add(member);
        }
        continue;
      }
      visit(field.typeName);
    }
    visitPath.pop();
    visitState.set(identity, DONE);
    finalize(identity);
  };

  for (const decl of pending) {
    if (extracted.has(decl.identity)) {
      visit(decl.identity);
    }
  }

  const infos: ArtifactStructTypeInfo[] = [];
  for (const decl of pending) {
    const info = registered.get(decl.identity);
    if (info) infos.push(info);
  }
  return infos;
}

/** Name-keyed declarations gathered from a set of a project's modules. */
export interface GatheredNamedDeclarations {
  structTypes: ImportedStructTypeDecl[];
  enums: ImportedEnum[];
  classes: ImportedClass[];
  interfaces: ImportedInterface[];
  typeAliases: ImportedTypeAlias[];
  /** `const X = System({...})` config objects; each System's state struct registers. */
  systemConfigs: ts.ObjectLiteralExpression[];
}

/** Registry facts produced by {@link registerGatheredNamedDeclarations}. */
export interface GatheredRegistrationResult {
  /** Each gathered System config's registered state struct type. */
  systemStateTypes: Map<ts.ObjectLiteralExpression, TypeId>;
  /** Each gathered `StructType` declaration that registered. */
  structTypes: ArtifactStructTypeInfo[];
}

/**
 * Register every gathered name-keyed declaration into the live registry with
 * the sequence a tile compile uses: `StructType` declarations
 * (gather-then-register in dependency order), enums, then reserve-all /
 * finalize-all classes, interfaces, and type aliases, then System state
 * structs. Registration is register-if-absent throughout, so a declaration a
 * tile compile already registered resolves to its existing id. A derivation
 * problem carries a position only when it lies in `entryFile`, the file the
 * declarations were gathered from.
 */
export function registerGatheredNamedDeclarations(
  gathered: GatheredNamedDeclarations,
  entryFile: ts.SourceFile,
  checker: ts.TypeChecker,
  services: BrainServices,
  projectNamespace: string,
  diagnostics: CompileDiagnostic[]
): GatheredRegistrationResult {
  return withDerivationDiagnostics(diagnostics, entryFile, () =>
    registerGatheredNamedDeclarationsBody(gathered, checker, services, projectNamespace, diagnostics)
  );
}

function registerGatheredNamedDeclarationsBody(
  gathered: GatheredNamedDeclarations,
  checker: ts.TypeChecker,
  services: BrainServices,
  projectNamespace: string,
  diagnostics: CompileDiagnostic[]
): GatheredRegistrationResult {
  const pending: PendingStructTypeDecl[] = [];
  const seenIdentities = new Set<string>();
  for (const decl of gathered.structTypes) {
    const config = structTypeConfigObject(decl.initializer);
    if (!config) {
      diagnostics.push(
        makeDiag(
          LoweringDiagCode.StructTypeConfigNotObjectLiteral,
          `\`StructType\` for '${decl.nameNode.text}' requires a single inline object-literal config.`,
          decl.initializer
        )
      );
      continue;
    }
    const identity = qualifiedDeclarationName(projectNamespace, config.getSourceFile().fileName, decl.nameNode.text);
    if (seenIdentities.has(identity)) continue;
    seenIdentities.add(identity);
    pending.push({ identity, declName: decl.nameNode.text, config });
  }
  const structTypes = registerCollectedStructTypes(pending, checker, services, projectNamespace, diagnostics);

  registerUserEnumTypes([], gathered.enums, checker, diagnostics, services, projectNamespace);

  const reservedClasses: { info: ImportedClass; typeId: string }[] = [];
  for (const ci of gathered.classes) {
    const typeId = reserveClassStructType(ci, services, projectNamespace);
    if (typeId) reservedClasses.push({ info: ci, typeId });
  }
  const reservedInterfaces: { info: InterfaceInfo; typeId: string }[] = [];
  for (const ii of gathered.interfaces) {
    const typeId = reserveInterfaceStructType(ii, checker, diagnostics, services, projectNamespace);
    if (typeId) reservedInterfaces.push({ info: ii, typeId });
  }
  const reservedTypeAliases: { info: TypeAliasInfo; typeId: string }[] = [];
  for (const tai of gathered.typeAliases) {
    const typeId = reserveTypeAliasStructType(tai, checker, diagnostics, services, projectNamespace);
    if (typeId) reservedTypeAliases.push({ info: tai, typeId });
  }
  for (const { info, typeId } of reservedClasses) {
    finalizeClassStructType(info, typeId, checker, diagnostics, services, projectNamespace);
  }
  for (const { info, typeId } of reservedInterfaces) {
    finalizeInterfaceStructType(info, typeId, checker, diagnostics, services, projectNamespace);
  }
  for (const { info, typeId } of reservedTypeAliases) {
    finalizeTypeAliasStructType(info, typeId, checker, diagnostics, services, projectNamespace);
  }

  const systemStateTypes = new Map<ts.ObjectLiteralExpression, TypeId>();
  for (const config of gathered.systemConfigs) {
    const parts = extractSystemConfig(config, diagnostics);
    if (!parts) continue;
    const stateDef = autoRegisterAnonymousStruct(
      checker.getTypeAtLocation(parts.stateNode),
      checker,
      services,
      projectNamespace
    );
    if (stateDef) {
      systemStateTypes.set(config, stateDef.typeId);
    }
  }
  return { systemStateTypes, structTypes };
}

/** True when `node` carries an `export` modifier. */
function hasExportModifierNode(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const mods = ts.getModifiers(node);
  return mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;
}

/** True when `id` sits inside a type node (a type-position reference). */
function isInTypeContext(id: ts.Identifier): boolean {
  let n: ts.Node | undefined = id.parent;
  while (n) {
    if (ts.isTypeNode(n)) return true;
    if (ts.isSourceFile(n) || ts.isBlock(n) || ts.isStatement(n)) return false;
    n = n.parent;
  }
  return false;
}

/** True when `id` is a value-reference position (not a declaration name, member name, or property key). */
function isValueReferenceIdentifier(id: ts.Identifier): boolean {
  const parent = id.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === id) return false;
  if (ts.isQualifiedName(parent) && parent.right === id) return false;
  if (ts.isPropertyAssignment(parent) && parent.name === id) return false;
  if (
    (ts.isMethodDeclaration(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isGetAccessorDeclaration(parent) ||
      ts.isSetAccessorDeclaration(parent)) &&
    parent.name === id
  ) {
    return false;
  }
  if (ts.isParameter(parent) && parent.name === id) return false;
  if (ts.isBindingElement(parent) && (parent.name === id || parent.propertyName === id)) return false;
  if (ts.isVariableDeclaration(parent) && parent.name === id) return false;
  if (ts.isFunctionDeclaration(parent) && parent.name === id) return false;
  if (isInTypeContext(id)) return false;
  return true;
}

/**
 * True when `expr` has the same value wherever and whenever it is evaluated: a
 * number, text or boolean literal, an enum member, a top-level `const` whose
 * initializer is such an expression, and an operator, a `?:`, a template or a
 * cast over such expressions. `seen` holds the `const` declarations being
 * followed; a reference back to one of them is not fixed.
 */
function isFixedValueExpression(expr: ts.Expression, checker: ts.TypeChecker, seen: Set<ts.Node>): boolean {
  const e = skipParenthesesAndNonNull(expr);
  if (ts.isNumericLiteral(e) || ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return true;
  if (e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword) return true;
  if (ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) return isFixedValueExpression(e.expression, checker, seen);
  if (ts.isPrefixUnaryExpression(e)) {
    return (
      e.operator !== ts.SyntaxKind.PlusPlusToken &&
      e.operator !== ts.SyntaxKind.MinusMinusToken &&
      isFixedValueExpression(e.operand, checker, seen)
    );
  }
  if (ts.isBinaryExpression(e)) {
    const op = e.operatorToken.kind;
    if (op >= ts.SyntaxKind.FirstAssignment && op <= ts.SyntaxKind.LastAssignment) return false;
    if (op === ts.SyntaxKind.CommaToken) return false;
    return isFixedValueExpression(e.left, checker, seen) && isFixedValueExpression(e.right, checker, seen);
  }
  if (ts.isConditionalExpression(e)) {
    return (
      isFixedValueExpression(e.condition, checker, seen) &&
      isFixedValueExpression(e.whenTrue, checker, seen) &&
      isFixedValueExpression(e.whenFalse, checker, seen)
    );
  }
  if (ts.isTemplateExpression(e)) {
    return e.templateSpans.every((span) => isFixedValueExpression(span.expression, checker, seen));
  }
  if (ts.isPropertyAccessExpression(e)) {
    const member = checker.getSymbolAtLocation(e);
    return member !== undefined && (member.flags & ts.SymbolFlags.EnumMember) !== 0;
  }
  if (ts.isIdentifier(e)) {
    const decl = resolveAliasedSymbol(checker.getSymbolAtLocation(e), checker)?.valueDeclaration;
    if (!decl || !ts.isVariableDeclaration(decl) || !decl.initializer || seen.has(decl)) return false;
    const list = decl.parent;
    if (!ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.Const) === 0) return false;
    if (!ts.isVariableStatement(list.parent) || !ts.isSourceFile(list.parent.parent)) return false;
    seen.add(decl);
    const fixed = isFixedValueExpression(decl.initializer, checker, seen);
    seen.delete(decl);
    return fixed;
  }
  return false;
}

/**
 * True when `decl`'s initializer has a primitive value type (number, string,
 * boolean, or an enum member). A primitive-valued `const` can be re-lowered
 * inline at each reference; a `const` holding a struct, array, or object cannot
 * (each site would build a distinct instance).
 */
function isPrimitiveValuedConst(decl: ts.VariableDeclaration, checker: ts.TypeChecker): boolean {
  if (!decl.initializer) return false;
  const flags = checker.getTypeAtLocation(decl.initializer).flags;
  const primitive =
    ts.TypeFlags.NumberLike | ts.TypeFlags.StringLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.EnumLike;
  return (flags & primitive) !== 0;
}

/**
 * Classifies the value reference `id` in code that a System fiber can run. A
 * top-level `function` of a user module goes to `onFunction`, and a
 * primitive-valued `const` to `onConst`, exported or not. A binding a System
 * fiber cannot use pushes {@link LoweringDiagCode.SystemModuleReferenceNotCarryable}
 * to `diagnostics`: a module-level `let`/`var`, a co-located System, a
 * non-primitive `const`, or a non-exported class or enum declared outside
 * `localFile`, the module being compiled. Any other reference is left alone: a
 * `StructType({...})` binding, a nested local, a member, an ambient name.
 */
function classifySystemModuleReference(
  id: ts.Identifier,
  checker: ts.TypeChecker,
  diagnostics: CompileDiagnostic[],
  localFile: ts.SourceFile | undefined,
  onFunction: (decl: ts.FunctionDeclaration, symbol: ts.Symbol) => void,
  onConst: (decl: ts.VariableDeclaration, symbol: ts.Symbol) => void
): void {
  const symbol = resolveAliasedSymbol(checker.getSymbolAtLocation(id), checker);
  if (!symbol) return;
  const decls = symbol.getDeclarations();
  if (!decls || decls.length === 0) return;
  for (const decl of decls) {
    // Ambient (.d.ts) bindings are host-provided and resolve through their own
    // machinery; only user-module top-level bindings are inlined / carried.
    if (!isUserSourceDecl(decl)) continue;
    const declFile = decl.getSourceFile();

    if (ts.isFunctionDeclaration(decl) && decl.parent === declFile) {
      onFunction(decl, symbol);
      return;
    }

    if (ts.isVariableDeclaration(decl)) {
      const list = decl.parent;
      if (
        ts.isVariableDeclarationList(list) &&
        ts.isVariableStatement(list.parent) &&
        list.parent.parent === declFile
      ) {
        const isConst = (list.flags & ts.NodeFlags.Const) !== 0;
        if (isConst && structTypeCallExpression(decl.initializer)) {
          return;
        }
        if (isConst && !systemConfigObject(decl.initializer)) {
          if (isPrimitiveValuedConst(decl, checker)) {
            onConst(decl, symbol);
          } else {
            diagnostics.push(
              makeDiag(
                LoweringDiagCode.SystemModuleReferenceNotCarryable,
                `A System body references '${id.text}', a module-level \`const\` holding a non-primitive value (a struct, array, or object); reference it through a \`function\` or store it in System state.`,
                id
              )
            );
          }
          return;
        }
        const kind = !isConst ? "a mutable ('let'/'var') binding" : "a co-located System";
        diagnostics.push(
          makeDiag(
            LoweringDiagCode.SystemModuleReferenceNotCarryable,
            `A System body references '${id.text}', ${kind} in its defining module; only module-level \`const\` values and \`function\` declarations can be used from a System body.`,
            id
          )
        );
        return;
      }
      return;
    }

    if (decl.parent === declFile && !hasExportModifierNode(decl) && declFile !== localFile) {
      diagnostics.push(
        makeDiag(
          LoweringDiagCode.SystemModuleReferenceNotCarryable,
          `A System body references '${id.text}', a non-exported binding in its defining module; export it (or use a \`const\` value or \`function\`) so importing modules can resolve it.`,
          id
        )
      );
    }
    return;
  }
}

/**
 * A module-level `const` whose initializer is lowered again at each reference: one
 * a System's code references, or one of a fixed value that an exported function of
 * an imported module references.
 */
export interface InlinedSystemConst {
  /** Declaration symbol of the `const` (resolved against the shared checker); the reference key. */
  symbol: ts.Symbol;
  /** The `const`'s initializer expression, re-lowered inline at each reference. */
  initializer: ts.Expression;
}

/** Passes `enqueue` the code of `fnDecl` that reads names: its parameters' defaults and its body. */
function enqueueFunctionCode(fnDecl: ts.FunctionDeclaration, enqueue: (node: ts.Node) => void): void {
  forEachParameterDefault(fnDecl.parameters, enqueue);
  if (fnDecl.body) enqueue(fnDecl.body);
}

/**
 * Walks the closure of module-level bindings that `seedNodes` (System config
 * literals or function bodies) reference, transitively following function bodies
 * and const initializers. Each referenced top-level `function` invokes
 * `onFunction` and each carryable `const` invokes `onConst`, both given an
 * `enqueue` to push a body / initializer node for further traversal. References
 * resolve whole-program (a binding is classified against its own defining file).
 * A reference to a binding that cannot be used from a System fiber (a `let`, a
 * non-primitive `const`, a co-located System, a non-exported class/enum of
 * another module) is diagnosed.
 */
function walkSystemBindingClosure(
  seedNodes: ts.Node[],
  checker: ts.TypeChecker,
  diagnostics: CompileDiagnostic[],
  localFile: ts.SourceFile | undefined,
  onFunction: (decl: ts.FunctionDeclaration, symbol: ts.Symbol, enqueue: (node: ts.Node) => void) => void,
  onConst: (decl: ts.VariableDeclaration, symbol: ts.Symbol, enqueue: (node: ts.Node) => void) => void
): void {
  const visited = new Set<ts.Node>();
  const worklist: ts.Node[] = [...seedNodes];
  const enqueue = (node: ts.Node): void => {
    worklist.push(node);
  };
  while (worklist.length > 0) {
    const node = worklist.pop();
    if (!node || visited.has(node)) continue;
    visited.add(node);
    const visitNode = (n: ts.Node): void => {
      if (ts.isIdentifier(n)) {
        if (isValueReferenceIdentifier(n)) {
          classifySystemModuleReference(
            n,
            checker,
            diagnostics,
            localFile,
            (fnDecl, symbol) => onFunction(fnDecl, symbol, enqueue),
            (constDecl, symbol) => onConst(constDecl, symbol, enqueue)
          );
        }
        return;
      }
      ts.forEachChild(n, visitNode);
    };
    visitNode(node);
  }
}

/**
 * Collect the module-level `const` bindings that co-located Systems (Systems
 * defined in the same module as their consuming tile, `entryFile`) reference,
 * transitively through the functions they call, for the inline map. Their
 * per-callsite backing store is not bound in a System fiber. Non-carryable
 * references are diagnosed.
 */
function collectCoLocatedSystemConsts(
  systemConfigs: ts.ObjectLiteralExpression[],
  entryFile: ts.SourceFile,
  checker: ts.TypeChecker,
  diagnostics: CompileDiagnostic[]
): InlinedSystemConst[] {
  if (systemConfigs.length === 0) return [];
  const constsToInline = new Set<ts.VariableDeclaration>();
  const inlinedConsts: InlinedSystemConst[] = [];
  walkSystemBindingClosure(
    systemConfigs,
    checker,
    diagnostics,
    entryFile,
    (fnDecl, _symbol, enqueue) => {
      enqueueFunctionCode(fnDecl, enqueue);
    },
    (constDecl, symbol, enqueue) => {
      if (!constsToInline.has(constDecl) && constDecl.initializer) {
        constsToInline.add(constDecl);
        inlinedConsts.push({ symbol, initializer: constDecl.initializer });
        enqueue(constDecl.initializer);
      }
    }
  );
  return inlinedConsts;
}

/**
 * Collect the top-level bindings that code lowered in an importing module reads
 * from `visitedModuleFiles`: those each module's exported System configs reach,
 * and the private consts of a fixed value its exported functions reach, both
 * followed through functions and consts. Returns:
 * - `privateFunctions`: the non-exported functions the Systems reach;
 * - `inlinedConsts`: the consts to lower again at each reference, as a System
 *   fiber has no per-callsite slots.
 * A reference from a System to a top-level binding that is neither a carryable
 * `const` nor a `function` yields a diagnostic.
 */
export function collectSystemModuleBindings(
  visitedModuleFiles: ts.SourceFile[],
  checker: ts.TypeChecker
): {
  privateFunctions: ts.FunctionDeclaration[];
  inlinedConsts: InlinedSystemConst[];
  diagnostics: CompileDiagnostic[];
} {
  const privateFunctions: ts.FunctionDeclaration[] = [];
  const inlinedConsts: InlinedSystemConst[] = [];
  const diagnostics: CompileDiagnostic[] = [];

  for (const moduleFile of visitedModuleFiles) {
    const systemConfigs: ts.ObjectLiteralExpression[] = [];
    const exportedFunctionCode: ts.Node[] = [];
    for (const stmt of moduleFile.statements) {
      if (ts.isVariableStatement(stmt) && hasExportModifierNode(stmt)) {
        for (const decl of stmt.declarationList.declarations) {
          const config = systemConfigObject(decl.initializer);
          if (config) systemConfigs.push(config);
        }
      } else if (ts.isFunctionDeclaration(stmt) && hasExportModifierNode(stmt) && stmt.body) {
        enqueueFunctionCode(stmt, (node) => exportedFunctionCode.push(node));
      }
    }
    if (systemConfigs.length === 0 && exportedFunctionCode.length === 0) continue;

    const fnsToCarry = new Set<ts.FunctionDeclaration>();
    const constsToCarry = new Set<ts.VariableDeclaration>();
    const carryFunction = (
      fnDecl: ts.FunctionDeclaration,
      _symbol: ts.Symbol,
      enqueue: (node: ts.Node) => void
    ): void => {
      // An exported function is already collected by the import walker; traverse
      // its defaults and body so consts it reaches are found.
      if (hasExportModifierNode(fnDecl)) {
        enqueueFunctionCode(fnDecl, enqueue);
        return;
      }
      if (!fnsToCarry.has(fnDecl) && fnDecl.body) {
        fnsToCarry.add(fnDecl);
        privateFunctions.push(fnDecl);
        enqueueFunctionCode(fnDecl, enqueue);
      }
    };
    const carryConst = (
      constDecl: ts.VariableDeclaration,
      symbol: ts.Symbol,
      enqueue: (node: ts.Node) => void
    ): void => {
      if (!constsToCarry.has(constDecl) && constDecl.initializer) {
        constsToCarry.add(constDecl);
        inlinedConsts.push({ symbol, initializer: constDecl.initializer });
        enqueue(constDecl.initializer);
      }
    };
    // Consts reached from a System fiber (exported or not) must inline, and
    // non-carryable references are diagnosed.
    walkSystemBindingClosure(systemConfigs, checker, diagnostics, undefined, carryFunction, carryConst);
    // A private const of a fixed value that an exported function reaches inlines too: a class method or
    // a stored function can call the exported function in a System fiber. Any other const the function
    // reaches, an exported one included, is read from its slot. Nothing is diagnosed.
    walkSystemBindingClosure(
      exportedFunctionCode,
      checker,
      [],
      undefined,
      (fnDecl, _symbol, enqueue) => {
        if (!fnsToCarry.has(fnDecl) && fnDecl.body) {
          fnsToCarry.add(fnDecl);
          enqueueFunctionCode(fnDecl, enqueue);
        }
      },
      (constDecl, symbol, enqueue) => {
        const stmt = constDecl.parent.parent;
        if (ts.isVariableStatement(stmt) && hasExportModifierNode(stmt)) return;
        if (!constDecl.initializer || !isFixedValueExpression(constDecl.initializer, checker, new Set())) return;
        carryConst(constDecl, symbol, enqueue);
      }
    );
  }

  return { privateFunctions, inlinedConsts, diagnostics };
}

/**
 * Lower a System function-like member (method, `init`, or `think`) as a
 * function with `this` at local 0 and the source parameters at locals 1..N.
 * The caller marks the entry of a method with `takesReceiver`: a method can be
 * called with any object, or nothing, as `this`. `init` and `think` are called
 * by their wrappers alone, with the System's own state.
 */
function lowerSystemFnEntry(
  fnNode: SystemFnNode,
  name: string,
  checker: ts.TypeChecker,
  callsiteVars: Map<ts.VariableDeclaration, number>,
  functionTable: Map<string, number>,
  diagnostics: CompileDiagnostic[],
  funcIdCounter: { value: number },
  closureFunctions: Map<number, FunctionEntry>,
  services: BrainServices,
  projectNamespace: string,
  classInfos: ClassInfo[],
  systemBindings: Map<ts.Symbol, SystemBinding>,
  thisStructTypeId: TypeId | undefined,
  thisSystemMethodFuncIds: Map<string, number>,
  inlineConsts: Map<ts.Symbol, ts.Expression>
): FunctionEntry {
  const ir: IrNode[] = [];
  const params = fnNode.parameters;
  const userParamCount = params.length;
  const totalParamCount = userParamCount + 1;

  const paramLocals = new Map<string, number>();
  for (let i = 0; i < userParamCount; i++) {
    const p = params[i];
    if (ts.isIdentifier(p.name)) paramLocals.set(p.name.text, i + 1);
  }

  const scopeStack = new ScopeStack(totalParamCount);
  const funcScopeId = scopeStack.initFunctionScope(0, name);
  scopeStack.addParameterMetadata("this", 0, funcScopeId);
  for (let i = 0; i < userParamCount; i++) {
    const p = params[i];
    if (ts.isIdentifier(p.name)) scopeStack.addParameterMetadata(p.name.text, i + 1, funcScopeId);
  }

  const ctx: LowerContext = {
    services,
    projectNamespace,
    checker,
    paramsSymbol: undefined,
    paramLocals,
    scopeStack,
    ir,
    diagnostics,
    loopStack: [],
    breakStack: [],
    nextLabelId: 0,
    callsiteVars,
    functionTable,
    funcIdCounter,
    closureFunctions,
    thisLocalIndex: 0,
    thisStructTypeId,
    thisSystemMethodFuncIds,
    currentFunctionName: name,
    currentReturnTypeId: resolveSignatureReturnTypeId(fnNode, checker, services, projectNamespace),
    classInfos,
    systemBindings,
    inlineConsts,
    inliningConsts: new Set<ts.Symbol>(),
    nonSuspendableContext: "a System's `init`, `think` or method",
  };

  lowerParameterPrologue(params, 1, ctx);

  const body = fnNode.body;
  if (body && ts.isBlock(body)) {
    lowerStatements(body.statements, ctx);
    ir.push({ kind: "PushConst", value: NIL_VALUE });
    ir.push({ kind: "Return" });
  } else if (body) {
    lowerExpressionWithExpectedType(body, ctx.currentReturnTypeId, "return statement", body, ctx);
    ir.push({ kind: "Return" });
  } else {
    ir.push({ kind: "PushConst", value: NIL_VALUE });
    ir.push({ kind: "Return" });
  }

  scopeStack.finalizeFunctionScope(ir.length);
  return {
    ir,
    numParams: totalParamCount,
    numLocals: scopeStack.nextLocal,
    name,
    scopeMetadata: [...scopeStack.scopeMetadata],
    localMetadata: [...scopeStack.localMetadata],
    isGenerated: false,
    sourceFileName: fnNode.getSourceFile()?.fileName,
    functionSpan: spanFromNode(fnNode),
  };
}

/**
 * Generate the ctx-injected init wrapper the runtime calls once at startup. It
 * builds the initial state from the `state` expression and stores it into the
 * System slot, stores each method's function into it under the method's name where
 * it is a struct, then calls the user `init` (if any) with the state as `this` and
 * the arguments {@link pushSystemLifecycleArguments} pushes.
 */
function generateSystemInitWrapper(
  binding: SystemBinding,
  checker: ts.TypeChecker,
  callsiteVars: Map<ts.VariableDeclaration, number>,
  functionTable: Map<string, number>,
  diagnostics: CompileDiagnostic[],
  funcIdCounter: { value: number },
  closureFunctions: Map<number, FunctionEntry>,
  services: BrainServices,
  projectNamespace: string,
  classInfos: ClassInfo[],
  systemBindings: Map<ts.Symbol, SystemBinding>,
  inlineConsts: Map<ts.Symbol, ts.Expression>
): FunctionEntry {
  const ir: IrNode[] = [];
  const scopeStack = new ScopeStack(1);
  scopeStack.initFunctionScope(0, `${binding.name}.<init>`);

  const ctx: LowerContext = {
    services,
    projectNamespace,
    checker,
    paramsSymbol: undefined,
    paramLocals: new Map<string, number>(),
    scopeStack,
    ir,
    diagnostics,
    loopStack: [],
    breakStack: [],
    nextLabelId: 0,
    callsiteVars,
    functionTable,
    funcIdCounter,
    closureFunctions,
    currentFunctionName: `${binding.name}.<init>`,
    classInfos,
    systemBindings,
    inlineConsts,
    inliningConsts: new Set<ts.Symbol>(),
    nonSuspendableContext: "a System's `state`",
  };

  // Build the initial state struct from the `state` literal against the
  // registered state struct def when known, else lower the expression directly.
  const stateDef =
    binding.stateTypeId !== undefined
      ? (services.runtime.types.get(binding.stateTypeId) as StructTypeDef | undefined)
      : undefined;
  if (stateDef && ts.isObjectLiteralExpression(binding.stateNode)) {
    lowerObjectLiteralAsStruct(binding.stateNode, stateDef, ctx);
  } else {
    lowerExpression(binding.stateNode, ctx);
  }
  ir.push({ kind: "StoreSystemVar", index: binding.localSlot });

  if (binding.methodFuncIds.size > 0) {
    const doneLabel = allocLabel(ctx);
    ir.push({ kind: "LoadSystemVar", index: binding.localSlot });
    ir.push({ kind: "Dup" });
    ir.push({ kind: "TypeCheck", nativeType: NativeType.Struct });
    ir.push({ kind: "JumpIfFalse", labelId: doneLabel });
    for (const methodName of binding.methodFuncIds.keys()) {
      ir.push({ kind: "PushFunctionRef", funcName: systemMethodKey(binding.identity, methodName) });
      ir.push({ kind: "SetField", fieldName: methodName });
    }
    ir.push({ kind: "Label", labelId: doneLabel });
    ir.push({ kind: "Pop" });
  }

  if (binding.userInitFuncId !== undefined) {
    ir.push({ kind: "LoadSystemVar", index: binding.localSlot });
    pushSystemLifecycleArguments(ir, binding.initNode?.parameters.length ?? 0);
    ir.push({ kind: "Call", funcIndex: binding.userInitFuncId, argc: 1 + (binding.initNode?.parameters.length ?? 0) });
    ir.push({ kind: "Pop" });
  }

  ir.push({ kind: "PushConst", value: NIL_VALUE });
  ir.push({ kind: "Return" });

  scopeStack.finalizeFunctionScope(ir.length);
  return {
    ir,
    numParams: 1,
    numLocals: scopeStack.nextLocal,
    name: `${binding.name}.<init>`,
    injectCtxTypeId: ContextTypeIds.Context,
    scopeMetadata: [...scopeStack.scopeMetadata],
    localMetadata: [...scopeStack.localMetadata],
    isGenerated: true,
  };
}

/**
 * Pushes the arguments after the state that a wrapper passes a System's user
 * `init` or `think` declaring `paramCount` parameters: ctx for the first, and
 * nothing for each parameter after it.
 */
function pushSystemLifecycleArguments(ir: IrNode[], paramCount: number): void {
  for (let i = 0; i < paramCount; i++) {
    ir.push(i === 0 ? { kind: "LoadLocal", index: 0 } : { kind: "PushConst", value: NIL_VALUE });
  }
}

/**
 * Generate the ctx-injected think wrapper the runtime calls every think: it
 * loads the System's state and calls the user `think`, which declares
 * `paramCount` parameters after the state, with the state and the arguments
 * {@link pushSystemLifecycleArguments} pushes.
 */
function generateSystemThinkWrapper(
  name: string,
  localSlot: number,
  userThinkFuncId: number,
  paramCount: number
): FunctionEntry {
  const ir: IrNode[] = [];
  ir.push({ kind: "LoadSystemVar", index: localSlot });
  pushSystemLifecycleArguments(ir, paramCount);
  ir.push({ kind: "Call", funcIndex: userThinkFuncId, argc: 1 + paramCount });
  ir.push({ kind: "Pop" });
  ir.push({ kind: "PushConst", value: NIL_VALUE });
  ir.push({ kind: "Return" });
  return {
    ir,
    numParams: 1,
    numLocals: 1,
    name: `${name}.<think>`,
    injectCtxTypeId: ContextTypeIds.Context,
    isGenerated: true,
  };
}

function isInsideDescriptor(stmt: ts.VariableStatement): boolean {
  return stmt.parent !== undefined && !ts.isSourceFile(stmt.parent);
}

function hasTopLevelInitializers(sourceFile: ts.SourceFile): boolean {
  for (const stmt of sourceFile.statements) {
    if (ts.isVariableStatement(stmt) && ts.isSourceFile(stmt.parent)) {
      for (const decl of stmt.declarationList.declarations) {
        // System bindings have no callsite-var slot; their state is built by the
        // System init wrapper, not the module-scope initializer.
        if (decl.initializer && ts.isIdentifier(decl.name) && !systemConfigObject(decl.initializer)) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Lower a conversion's `convert` function as the artifact entry. The single
 * declared parameter is the positional argument of the conversion's
 * `ACTION_CALL` site (local 0); no execution context is injected.
 */
function lowerConvertBody(
  descriptor: ExtractedDescriptor,
  sourceFile: ts.SourceFile,
  checker: ts.TypeChecker,
  callsiteVars: Map<ts.VariableDeclaration, number>,
  functionTable: Map<string, number>,
  sharedDiagnostics: CompileDiagnostic[],
  funcIdCounter: { value: number },
  closureFunctions: Map<number, FunctionEntry>,
  services: BrainServices,
  projectNamespace: string,
  classInfos: ClassInfo[],
  systemBindings: Map<ts.Symbol, SystemBinding>
): FunctionEntry {
  const ir: IrNode[] = [];
  const funcNode = descriptor.onExecuteNode;
  const funcName = `${descriptor.name}.convert`;

  const paramLocals = new Map<string, number>();
  const valueParam = funcNode.parameters[0];
  if (valueParam && ts.isIdentifier(valueParam.name)) {
    paramLocals.set(valueParam.name.text, 0);
  } else if (valueParam) {
    sharedDiagnostics.push(
      makeDiag(
        LoweringDiagCode.DestructuringInOnExecuteNotSupported,
        "Destructuring in convert parameters is not supported",
        valueParam
      )
    );
  }

  const scopeStack = new ScopeStack(1);
  const funcScopeId = scopeStack.initFunctionScope(0, funcName);
  if (valueParam && ts.isIdentifier(valueParam.name)) {
    scopeStack.addParameterMetadata(valueParam.name.text, 0, funcScopeId);
  }

  const ctx: LowerContext = {
    services,
    projectNamespace,
    checker,
    paramsSymbol: undefined,
    paramLocals,
    scopeStack,
    ir,
    diagnostics: sharedDiagnostics,
    loopStack: [],
    breakStack: [],
    nextLabelId: 0,
    callsiteVars,
    functionTable,
    funcIdCounter,
    closureFunctions,
    currentFunctionName: funcName,
    currentReturnTypeId: resolveSignatureReturnTypeId(funcNode, checker, services, projectNamespace),
    tileOutputTypeId: tileOutputTypeId(descriptor, sourceFile, checker, services, projectNamespace),
    classInfos,
    systemBindings,
    nonSuspendableContext: "a conversion's `convert`",
  };

  const body = funcNode.body;
  if (!body || !ts.isBlock(body)) {
    sharedDiagnostics.push({
      code: LoweringDiagCode.OnExecuteHasNoBody,
      message: "convert function has no body",
      severity: "error",
    });
  } else {
    if (valueParam && ts.isIdentifier(valueParam.name)) lowerParameterPrologueEntry(valueParam, 0, ctx);
    lowerStatements(body.statements, ctx);
    ir.push({ kind: "PushConst", value: NIL_VALUE });
    ir.push({ kind: "Return" });
  }

  scopeStack.finalizeFunctionScope(ir.length);
  return {
    ir,
    numParams: 1,
    numLocals: scopeStack.nextLocal,
    name: funcName,
    scopeMetadata: [...scopeStack.scopeMetadata],
    localMetadata: [...scopeStack.localMetadata],
    isGenerated: false,
    sourceFileName: funcNode.getSourceFile()?.fileName,
    functionSpan: spanFromNode(funcNode),
  };
}

/** The {@link tileOutputType} of `descriptor`; undefined also for a name that names no type, which `project.ts` reports. */
function tileOutputTypeId(
  descriptor: ExtractedDescriptor,
  sourceFile: ts.SourceFile,
  checker: ts.TypeChecker,
  services: BrainServices,
  projectNamespace: string
): TypeId | undefined {
  const output = tileOutputType(descriptor, sourceFile, checker, services.runtime.types, projectNamespace);
  return output && "name" in output ? output.typeId : undefined;
}

function lowerOnExecuteBody(
  descriptor: ExtractedDescriptor,
  sourceFile: ts.SourceFile,
  checker: ts.TypeChecker,
  callsiteVars: Map<ts.VariableDeclaration, number>,
  functionTable: Map<string, number>,
  sharedDiagnostics: CompileDiagnostic[],
  funcIdCounter: { value: number },
  closureFunctions: Map<number, FunctionEntry>,
  services: BrainServices,
  projectNamespace: string,
  classInfos: ClassInfo[],
  systemBindings: Map<ts.Symbol, SystemBinding>
): FunctionEntry {
  switch (descriptor.kind) {
    case "conversion":
      return lowerConvertBody(
        descriptor,
        sourceFile,
        checker,
        callsiteVars,
        functionTable,
        sharedDiagnostics,
        funcIdCounter,
        closureFunctions,
        services,
        projectNamespace,
        classInfos,
        systemBindings
      );
    case "sensor":
    case "actuator":
    case "shaper":
      break;
    default:
      assertUnreachable(descriptor.kind);
  }

  const ir: IrNode[] = [];
  // Slot `n` of the call definition is local `1 + n`; a shaper's slot 0 is
  // its signal, read by the body's second parameter.
  const firstSlotId = firstDeclaredSlotId(descriptor.kind);
  const argSlots = collectArgSlots(descriptor.args, firstSlotId);
  const hasArgs = argSlots.length > 0;
  const funcNode = descriptor.onExecuteNode;
  const bodyName = descriptor.kind === "shaper" ? "onSignal" : "onExecute";
  const funcName = `${descriptor.name}.${bodyName}`;
  const numParams = 1 + firstSlotId + argSlots.length;

  const paramLocals = new Map<string, number>();

  for (const param of funcNode.parameters) {
    if (!ts.isIdentifier(param.name)) {
      sharedDiagnostics.push(
        makeDiag(
          LoweringDiagCode.DestructuringInOnExecuteNotSupported,
          `Destructuring in ${bodyName} parameters is not supported`,
          param
        )
      );
    }
  }

  // Local 0 is always the injected context struct; locals 1..N hold the
  // call definition's slots.
  const nextLocal = numParams;

  const ctxParam = funcNode.parameters[0];
  if (ctxParam && ts.isIdentifier(ctxParam.name)) {
    paramLocals.set(ctxParam.name.text, 0);
  }
  const signalParam = descriptor.kind === "shaper" ? funcNode.parameters[1] : undefined;
  if (signalParam && ts.isIdentifier(signalParam.name)) {
    paramLocals.set(signalParam.name.text, 1);
  }

  const argLocals = new Map<string, number>();
  let paramsSymbol: ts.Symbol | undefined;
  const nextLabelId = 0;
  if (hasArgs) {
    const paramsParam = funcNode.parameters[1 + firstSlotId];
    if (paramsParam) {
      paramsSymbol = checker.getSymbolAtLocation(paramsParam.name);
    }

    for (const slot of argSlots) {
      const name = argPropertyName(slot.spec);
      const localIdx = 1 + slot.slotId;
      argLocals.set(name, localIdx);
    }
  }

  let sensorOutputs: Map<string, TypeId> | undefined;
  let sensorOutputNames: Set<string> | undefined;
  if (descriptor.kind === "sensor" && descriptor.outputs && descriptor.outputs.length > 0) {
    sensorOutputs = new Map<string, TypeId>();
    sensorOutputNames = new Set<string>();
    for (const output of descriptor.outputs) {
      sensorOutputNames.add(output.name);
      const typeId = resolveOutputTypeId(output.type, services);
      if (typeId === undefined) {
        sharedDiagnostics.push(
          makeDiag(
            LoweringDiagCode.OutputTypeUnresolvable,
            `Sensor output \`${output.name}\` declares type \`${output.type}\`, which does not resolve to a registered type.`,
            funcNode
          )
        );
        continue;
      }
      sensorOutputs.set(output.name, typeId);
    }
  }

  const scopeStack = new ScopeStack(nextLocal);
  const funcScopeId = scopeStack.initFunctionScope(0, funcName);

  if (ctxParam && ts.isIdentifier(ctxParam.name)) {
    scopeStack.addParameterMetadata(ctxParam.name.text, 0, funcScopeId);
  }
  if (signalParam && ts.isIdentifier(signalParam.name)) {
    scopeStack.addParameterMetadata(signalParam.name.text, 1, funcScopeId);
  }
  if (hasArgs) {
    for (const slot of argSlots) {
      const name = argPropertyName(slot.spec);
      const idx = argLocals.get(name);
      if (idx !== undefined) {
        scopeStack.addParameterMetadata(name, idx, funcScopeId);
      }
    }
  }

  const ctx: LowerContext = {
    services,
    projectNamespace,
    checker,
    paramsSymbol,
    paramLocals,
    argLocals,
    scopeStack,
    ir,
    diagnostics: sharedDiagnostics,
    loopStack: [],
    breakStack: [],
    nextLabelId,
    callsiteVars,
    functionTable,
    funcIdCounter,
    closureFunctions,
    currentFunctionName: funcName,
    currentReturnTypeId: resolveSignatureReturnTypeId(funcNode, checker, services, projectNamespace),
    tileOutputTypeId: tileOutputTypeId(descriptor, sourceFile, checker, services, projectNamespace),
    classInfos,
    systemBindings,
    sensorOutputs,
    sensorOutputNames,
  };

  const body = funcNode.body;
  if (!body) {
    sharedDiagnostics.push({
      code: LoweringDiagCode.OnExecuteHasNoBody,
      message: `${bodyName} function has no body`,
      severity: "error",
    });
    scopeStack.finalizeFunctionScope(ir.length);
    return {
      ir,
      numParams,
      numLocals: scopeStack.nextLocal,
      name: funcName,
      injectCtxTypeId: ContextTypeIds.Context,
      scopeMetadata: [...scopeStack.scopeMetadata],
      localMetadata: [...scopeStack.localMetadata],
      isGenerated: false,
      sourceFileName: funcNode.getSourceFile()?.fileName,
      functionSpan: spanFromNode(funcNode),
    };
  }

  // The context and a shaper's signal sit in one local each; the arguments
  // object is read slot by slot. A parameter after the arguments object's
  // position gets a local of its own holding nothing, its default, or for a
  // rest parameter an empty list.
  for (const [param, local] of [
    [ctxParam, 0],
    [signalParam, 1],
  ] as const) {
    if (param && ts.isIdentifier(param.name)) lowerParameterPrologueEntry(param, local, ctx);
  }
  lowerEntryExtraParameters(funcNode.parameters, 2 + firstSlotId, ctx);

  if (ts.isBlock(body)) {
    lowerStatements(body.statements, ctx);
    ir.push({ kind: "PushConst", value: NIL_VALUE });
  } else {
    lowerExpressionWithExpectedType(body, ctx.currentReturnTypeId, "return statement", body, ctx);
    emitHandOver(ctx.tileOutputTypeId, body, ctx);
  }
  ir.push({ kind: "Return" });

  scopeStack.finalizeFunctionScope(ir.length);
  return {
    ir,
    numParams,
    numLocals: scopeStack.nextLocal,
    name: funcName,
    injectCtxTypeId: ContextTypeIds.Context,
    scopeMetadata: [...scopeStack.scopeMetadata],
    localMetadata: [...scopeStack.localMetadata],
    isGenerated: false,
    sourceFileName: funcNode.getSourceFile()?.fileName,
    functionSpan: spanFromNode(funcNode),
  };
}

/**
 * Lowers the prologue of `params`, held in consecutive locals from
 * `firstLocal`, in declaration order (see {@link lowerParameterPrologueEntry})
 * into `ctx`, the function's own context, before its body is lowered.
 */
function lowerParameterPrologue(
  params: readonly ts.ParameterDeclaration[],
  firstLocal: number,
  ctx: LowerContext
): void {
  for (let i = 0; i < params.length; i++) {
    lowerParameterPrologueEntry(params[i], firstLocal + i, ctx);
  }
}

/**
 * Lowers the prologue of one parameter held in `local`: when it has a default
 * and holds nothing, the default is evaluated, converted to the parameter's
 * type and stored in it; a binding-pattern parameter is then destructured. An
 * explicit `this` parameter is refused with `ThisParameterNotSupported`.
 */
function lowerParameterPrologueEntry(param: ts.ParameterDeclaration, local: number, ctx: LowerContext): void {
  if (ts.isIdentifier(param.name) && param.name.text === "this") {
    pushDiagnosticOnce(
      makeDiag(
        LoweringDiagCode.ThisParameterNotSupported,
        "A `this` parameter is not supported. Remove it; inside a method, `this` is the instance.",
        param
      ),
      ctx
    );
    return;
  }
  if (param.initializer) {
    const keepLabel = allocLabel(ctx);
    ctx.ir.push({ kind: "LoadLocal", index: local });
    ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Nil });
    ctx.ir.push({ kind: "JumpIfFalse", labelId: keepLabel });
    const paramTypeId = tsTypeToTypeId(
      ctx.checker.getTypeAtLocation(param.name),
      ctx.checker,
      ctx.services,
      ctx.projectNamespace
    );
    lowerExpressionWithExpectedType(param.initializer, paramTypeId, "parameter default", param.initializer, ctx);
    ctx.ir.push({ kind: "StoreLocal", index: local });
    ctx.ir.push({ kind: "Label", labelId: keepLabel });
  }
  if (ts.isObjectBindingPattern(param.name)) {
    lowerObjectBindingPattern(param.name, local, ctx);
  } else if (ts.isArrayBindingPattern(param.name)) {
    lowerArrayBindingPattern(param.name, local, ctx);
  }
}

/**
 * Declares a local for each parameter of an entry function from `firstExtra`
 * on, which the runtime does not pass, and lowers its prologue: the local holds
 * nothing, the parameter's default, or for a rest parameter an empty list.
 */
function lowerEntryExtraParameters(
  params: readonly ts.ParameterDeclaration[],
  firstExtra: number,
  ctx: LowerContext
): void {
  for (let i = firstExtra; i < params.length; i++) {
    const param = params[i];
    const local = ts.isIdentifier(param.name)
      ? ctx.scopeStack.declareLocal(param.name.text)
      : ctx.scopeStack.allocLocal();
    if (param.dotDotDotToken) {
      const listTypeId = resolveListTypeId(ctx.checker.getTypeAtLocation(param), ctx);
      if (!listTypeId) {
        ctx.diagnostics.push(
          makeDiag(
            LoweringDiagCode.CannotResolveRestParamListType,
            "Cannot resolve list type for rest parameter",
            param
          )
        );
        continue;
      }
      ctx.ir.push({ kind: "ListNew", typeId: listTypeId });
      ctx.ir.push({ kind: "StoreLocal", index: local });
    }
    lowerParameterPrologueEntry(param, local, ctx);
  }
}

function lowerHelperFunction(
  funcNode: ts.FunctionDeclaration,
  checker: ts.TypeChecker,
  callsiteVars: Map<ts.VariableDeclaration, number>,
  functionTable: Map<string, number>,
  sharedDiagnostics: CompileDiagnostic[],
  funcIdCounter: { value: number },
  closureFunctions: Map<number, FunctionEntry>,
  services: BrainServices,
  projectNamespace: string,
  classInfos: ClassInfo[],
  systemBindings: Map<ts.Symbol, SystemBinding>,
  inlineConsts: Map<ts.Symbol, ts.Expression>
): FunctionEntry {
  const ir: IrNode[] = [];
  const paramLocals = new Map<string, number>();
  const numParams = funcNode.parameters.length;

  for (let i = 0; i < numParams; i++) {
    const p = funcNode.parameters[i];
    if (ts.isIdentifier(p.name)) {
      paramLocals.set(p.name.text, i);
    }
  }

  const funcName = funcNode.name?.text ?? "<anonymous>";
  const scopeStack = new ScopeStack(numParams);
  const funcScopeId = scopeStack.initFunctionScope(0, funcName);

  for (let i = 0; i < numParams; i++) {
    const p = funcNode.parameters[i];
    if (ts.isIdentifier(p.name)) {
      scopeStack.addParameterMetadata(p.name.text, i, funcScopeId);
    }
  }

  const ctx: LowerContext = {
    services,
    projectNamespace,
    checker,
    paramsSymbol: undefined,
    paramLocals,
    scopeStack,
    ir,
    diagnostics: sharedDiagnostics,
    loopStack: [],
    breakStack: [],
    nextLabelId: 0,
    callsiteVars,
    functionTable,
    funcIdCounter,
    closureFunctions,
    currentFunctionName: funcName,
    currentReturnTypeId: resolveSignatureReturnTypeId(funcNode, checker, services, projectNamespace),
    classInfos,
    systemBindings,
    inlineConsts,
    inliningConsts: new Set<ts.Symbol>(),
  };

  lowerParameterPrologue(funcNode.parameters, 0, ctx);

  const body = funcNode.body;
  if (!body) {
    sharedDiagnostics.push(makeDiag(LoweringDiagCode.FunctionHasNoBody, "Function has no body", funcNode));
    scopeStack.finalizeFunctionScope(ir.length);
    return {
      ir,
      numParams,
      numLocals: scopeStack.nextLocal,
      name: funcName,
      scopeMetadata: [...scopeStack.scopeMetadata],
      localMetadata: [...scopeStack.localMetadata],
      isGenerated: false,
      sourceFileName: funcNode.getSourceFile()?.fileName,
      functionSpan: spanFromNode(funcNode),
    };
  }

  lowerStatements(body.statements, ctx);

  ir.push({ kind: "PushConst", value: NIL_VALUE });
  ir.push({ kind: "Return" });

  scopeStack.finalizeFunctionScope(ir.length);
  return {
    ir,
    numParams,
    numLocals: scopeStack.nextLocal,
    name: funcName,
    scopeMetadata: [...scopeStack.scopeMetadata],
    localMetadata: [...scopeStack.localMetadata],
    isGenerated: false,
    sourceFileName: funcNode.getSourceFile()?.fileName,
    functionSpan: spanFromNode(funcNode),
  };
}

/**
 * Builds `<module-init>`, which runs once for each call site of the tile and gives the module
 * state its start values. It takes each file of `importedModules` in that order, and sets the
 * file's variables, exported or not, and the static fields of its classes in source order. Then
 * it takes the top-level statements of the entry file `sourceFile` in source order: a variable
 * statement stores its initializers, a class declaration sets its static fields, and any other
 * code is lowered as in a function body.
 * Limit: a statement of an imported module that is no declaration is skipped, with no diagnostic.
 */
function generateModuleInitWithImports(
  sourceFile: ts.SourceFile,
  checker: ts.TypeChecker,
  callsiteVars: Map<ts.VariableDeclaration, number>,
  functionTable: Map<string, number>,
  sharedDiagnostics: CompileDiagnostic[],
  funcIdCounter: { value: number },
  closureFunctions: Map<number, FunctionEntry>,
  importedModules: ts.SourceFile[],
  classInfos: ClassInfo[],
  services: BrainServices,
  projectNamespace: string,
  systemBindings: Map<ts.Symbol, SystemBinding>
): FunctionEntry {
  const ir: IrNode[] = [];
  const scopeStack = new ScopeStack(0);
  scopeStack.initFunctionScope(0, "<module-init>");

  const ctx: LowerContext = {
    services,
    projectNamespace,
    checker,
    paramsSymbol: undefined,
    paramLocals: new Map(),
    scopeStack,
    ir,
    diagnostics: sharedDiagnostics,
    loopStack: [],
    breakStack: [],
    nextLabelId: 0,
    callsiteVars,
    functionTable,
    funcIdCounter,
    closureFunctions,
    currentFunctionName: "<module-init>",
    classInfos,
    systemBindings,
    nonSuspendableContext: "module-level code",
  };

  const staticsSet = new Set<ClassInfo>();
  for (const file of importedModules) {
    for (const stmt of file.statements) {
      if (ts.isClassDeclaration(stmt)) {
        const ci = classInfos.find((info) => info.node === stmt);
        if (ci) {
          lowerStaticFieldInitializers(ci, ctx);
          staticsSet.add(ci);
        }
        continue;
      }
      if (!ts.isVariableStatement(stmt)) continue;
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
        const varIdx = callsiteVars.get(variableKey(decl, checker));
        if (varIdx === undefined) continue;
        lowerExpressionWithExpectedType(
          decl.initializer,
          resolveVariableDeclarationTargetTypeId(decl, ctx),
          `variable initializer for '${decl.name.text}'`,
          decl.initializer,
          ctx
        );
        ir.push({ kind: "StoreCallsiteVar", index: varIdx });
      }
    }
  }

  for (const ci of classInfos) {
    if (ci.node.getSourceFile() !== sourceFile && !staticsSet.has(ci)) lowerStaticFieldInitializers(ci, ctx);
  }

  for (const stmt of sourceFile.statements) {
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer) {
          const varIdx = callsiteVars.get(variableKey(decl, checker));
          if (varIdx !== undefined) {
            lowerExpressionWithExpectedType(
              decl.initializer,
              resolveVariableDeclarationTargetTypeId(decl, ctx),
              `variable initializer for '${decl.name.text}'`,
              decl.initializer,
              ctx
            );
            ir.push({ kind: "StoreCallsiteVar", index: varIdx });
          }
        }
      }
    } else if (ts.isClassDeclaration(stmt)) {
      const ci = classInfos.find((info) => info.node === stmt);
      if (ci) lowerStaticFieldInitializers(ci, ctx);
    } else if (isModuleLevelCode(stmt)) {
      lowerStatement(stmt, ctx);
    }
  }

  ir.push({ kind: "PushConst", value: NIL_VALUE });
  ir.push({ kind: "Return" });

  scopeStack.finalizeFunctionScope(ir.length);
  return {
    ir,
    numParams: 0,
    numLocals: scopeStack.nextLocal,
    name: "<module-init>",
    scopeMetadata: [...scopeStack.scopeMetadata],
    localMetadata: [...scopeStack.localMetadata],
    isGenerated: true,
    sourceFileName: sourceFile.fileName,
  };
}

/**
 * True for a top-level statement that is code: no declaration, import or export, no empty
 * statement and no statement that is a string literal alone, as a directive is.
 */
function isModuleLevelCode(stmt: ts.Statement): boolean {
  if (ts.isExpressionStatement(stmt) && ts.isStringLiteral(stmt.expression)) return false;
  return !(
    ts.isVariableStatement(stmt) ||
    ts.isFunctionDeclaration(stmt) ||
    ts.isClassDeclaration(stmt) ||
    ts.isInterfaceDeclaration(stmt) ||
    ts.isTypeAliasDeclaration(stmt) ||
    ts.isEnumDeclaration(stmt) ||
    ts.isModuleDeclaration(stmt) ||
    ts.isImportDeclaration(stmt) ||
    ts.isImportEqualsDeclaration(stmt) ||
    ts.isExportDeclaration(stmt) ||
    ts.isExportAssignment(stmt) ||
    ts.isNamespaceExportDeclaration(stmt) ||
    ts.isEmptyStatement(stmt)
  );
}

/**
 * Emits the store of each static field's start value into its call-site slot, in the order the
 * class `ci` declares them: the field's initializer, or nothing. A field whose name is no
 * identifier, or whose type does not resolve where it has no initializer, is reported and not
 * stored.
 */
function lowerStaticFieldInitializers(ci: ClassInfo, ctx: LowerContext): void {
  const { checker, services, projectNamespace, ir } = ctx;
  for (const member of ci.node.members) {
    if (!ts.isPropertyDeclaration(member)) continue;
    if (!hasStaticModifier(member)) continue;
    if (!ts.isIdentifier(member.name)) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.ComputedClassMemberNameNotSupported,
          "Computed property names are not supported in class declarations",
          member.name
        )
      );
      continue;
    }
    const fieldName = member.name.text;
    const slot = ci.staticFieldSlots.get(fieldName);
    if (slot === undefined) continue;

    if (member.initializer) {
      const memberType = checker.getTypeAtLocation(member);
      const fieldTypeId = tsTypeToTypeId(memberType, checker, services, projectNamespace);
      lowerExpressionWithExpectedType(
        member.initializer,
        fieldTypeId,
        `static field initializer for '${ci.name}.${fieldName}'`,
        member.initializer,
        ctx
      );
    } else {
      const memberType = checker.getTypeAtLocation(member);
      const fieldTypeId = tsTypeToTypeId(memberType, checker, services, projectNamespace);
      if (!fieldTypeId) {
        ctx.diagnostics.push(
          makeDiag(
            LoweringDiagCode.UnresolvableClassFieldType,
            `Cannot resolve type of static field '${ci.name}.${fieldName}'`,
            member
          )
        );
        continue;
      }
      ir.push({ kind: "PushConst", value: NIL_VALUE });
    }
    ir.push({ kind: "StoreCallsiteVar", index: slot });
  }
}

function lowerStatements(stmts: ts.NodeArray<ts.Statement>, ctx: LowerContext): void {
  hoistNestedFunctionDeclarations(stmts, ctx);
  for (const stmt of stmts) {
    lowerStatement(stmt, ctx);
  }
}

function nestedFuncNeedsCaptures(
  func: ts.FunctionDeclaration,
  siblingFuncNames: Set<string>,
  ctx: LowerContext
): boolean {
  const ownParamNames = new Set<string>();
  for (const p of func.parameters) {
    if (ts.isIdentifier(p.name)) {
      ownParamNames.add(p.name.text);
    } else if (ts.isObjectBindingPattern(p.name) || ts.isArrayBindingPattern(p.name)) {
      for (const name of collectBindingNames(p.name)) {
        ownParamNames.add(name);
      }
    }
  }

  let result = false;

  function visit(node: ts.Node): void {
    if (result) return;
    if (ts.isIdentifier(node) && isIdentifierReference(node)) {
      const name = node.text;
      if (name === "undefined" || ownParamNames.has(name) || siblingFuncNames.has(name)) return;

      const sym = ctx.checker.getSymbolAtLocation(node);
      if (!sym) return;
      const decls = sym.getDeclarations();
      if (!decls || decls.length === 0) return;
      const decl0 = decls[0];
      if (isDescendantOf(decl0, func)) return;
      const parentBody = func.parent;
      if (parentBody && isDescendantOf(decl0, parentBody)) {
        result = true;
      }
    }
    if (!result) ts.forEachChild(node, visit);
  }

  forEachParameterDefault(func.parameters, visit);
  if (func.body) ts.forEachChild(func.body, visit);
  return result;
}

/**
 * Calls `visit` on each default in `params`, in source order: a parameter's own
 * default and the defaults of the elements of a binding-pattern parameter.
 */
function forEachParameterDefault(
  params: readonly ts.ParameterDeclaration[],
  visit: (node: ts.Expression) => void
): void {
  const visitPattern = (name: ts.BindingName): void => {
    if (ts.isIdentifier(name)) return;
    for (const element of name.elements) {
      if (ts.isOmittedExpression(element)) continue;
      visitPattern(element.name);
      if (element.initializer) visit(element.initializer);
    }
  };
  for (const param of params) {
    visitPattern(param.name);
    if (param.initializer) visit(param.initializer);
  }
}

/** The function-table key of a function declared at the top level of a module, one per declaration. */
function moduleFunctionKey(decl: ts.FunctionDeclaration): string {
  return `<fn:${decl.name?.text ?? ""}@${decl.getSourceFile().fileName}:${decl.getStart()}>`;
}

/** The symbol of the value `id` names, through an import alias and a shorthand property. */
function valueSymbolAt(id: ts.Identifier, checker: ts.TypeChecker): ts.Symbol | undefined {
  const symbol =
    ts.isShorthandPropertyAssignment(id.parent) && id.parent.name === id
      ? checker.getShorthandAssignmentValueSymbol(id.parent)
      : checker.getSymbolAtLocation(id);
  return resolveAliasedSymbol(symbol, checker);
}

/** The declaration a module-level variable's slot is kept under: the first one of its symbol. */
function variableKey(decl: ts.VariableDeclaration, checker: ts.TypeChecker): ts.VariableDeclaration {
  const first = checker.getSymbolAtLocation(decl.name)?.valueDeclaration;
  return first && ts.isVariableDeclaration(first) ? first : decl;
}

/**
 * The call-site slot of the module-level variable `id` names, found by its declaration. Undefined
 * where `id` names anything else, or imports the `export default <expression>` of a variable that
 * can be stored to.
 */
function moduleVariableSlot(id: ts.Identifier, ctx: LowerContext): number | undefined {
  const decl = valueSymbolAt(id, ctx.checker)?.valueDeclaration;
  if (!decl || !ts.isVariableDeclaration(decl)) return undefined;
  const isConst = ts.isVariableDeclarationList(decl.parent) && (decl.parent.flags & ts.NodeFlags.Const) !== 0;
  if (!isConst && namesDefaultExportExpression(id, ctx.checker)) return undefined;
  return ctx.callsiteVars.get(decl);
}

/** True where `id` imports a module's `export default <expression>`, which holds the value the expression had. */
function namesDefaultExportExpression(id: ts.Identifier, checker: ts.TypeChecker): boolean {
  let symbol = checker.getSymbolAtLocation(id);
  while (symbol && symbol.flags & ts.SymbolFlags.Alias) {
    if (symbol.declarations?.some(ts.isExportAssignment)) return true;
    symbol = checker.getImmediateAliasedSymbol(symbol);
  }
  return false;
}

/** The variables declared by name at the top level of `file`, in source order. */
function topLevelVariables(file: ts.SourceFile): (ts.VariableDeclaration & { name: ts.Identifier })[] {
  const decls: (ts.VariableDeclaration & { name: ts.Identifier })[] = [];
  for (const stmt of file.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const decl of stmt.declarationList.declarations) {
      if (ts.isIdentifier(decl.name)) decls.push(decl as ts.VariableDeclaration & { name: ts.Identifier });
    }
  }
  return decls;
}

/** The function-table key of a function declaration nested in a function body, one per declaration. */
function nestedFunctionKey(decl: ts.FunctionDeclaration): string {
  return `<nested-fn:${decl.name?.text ?? ""}@${decl.getSourceFile().fileName}:${decl.getStart()}>`;
}

/**
 * The function-table key of the function declaration `id` names, when that
 * declaration has an entry: a function at the top level of a module, or a hoisted
 * nested function. Undefined when `id` names anything else (a parameter, a local,
 * a loop variable, a destructured name), whatever function shares its name, and
 * for a top-level function with an overload signature that has no entry.
 */
function functionDeclarationKey(id: ts.Identifier, ctx: LowerContext): string | undefined {
  const symbol = valueSymbolAt(id, ctx.checker);
  const decl = symbol
    ?.getDeclarations()
    ?.find((d): d is ts.FunctionDeclaration => ts.isFunctionDeclaration(d) && d.body !== undefined);
  if (!decl) return undefined;
  if (!ts.isSourceFile(decl.parent)) {
    const nestedKey = nestedFunctionKey(decl);
    return ctx.functionTable.has(nestedKey) ? nestedKey : undefined;
  }
  const hasUnregisteredSignature = symbol
    ?.getDeclarations()
    ?.some((d) => ts.isFunctionDeclaration(d) && !d.body && !ctx.functionTable.has(moduleFunctionKey(d)));
  if (hasUnregisteredSignature) return undefined;
  const key = moduleFunctionKey(decl);
  return ctx.functionTable.has(key) ? key : undefined;
}

function hoistNestedFunctionDeclarations(stmts: ts.NodeArray<ts.Statement>, ctx: LowerContext): void {
  const nestedFuncs: ts.FunctionDeclaration[] = [];
  for (const stmt of stmts) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      nestedFuncs.push(stmt);
    }
  }
  if (nestedFuncs.length === 0) return;

  const siblingNames = new Set<string>();
  for (const func of nestedFuncs) {
    siblingNames.add(func.name!.text);
  }

  const hoistable: ts.FunctionDeclaration[] = [];
  const capturing: ts.FunctionDeclaration[] = [];
  for (const func of nestedFuncs) {
    if (nestedFuncNeedsCaptures(func, siblingNames, ctx)) {
      capturing.push(func);
    } else {
      hoistable.push(func);
    }
  }

  for (const func of hoistable) {
    ctx.functionTable.set(nestedFunctionKey(func), ctx.funcIdCounter.value++);
  }

  for (const func of hoistable) {
    const name = func.name!.text;
    const key = nestedFunctionKey(func);
    const funcId = ctx.functionTable.get(key)!;
    const localIdx = ctx.scopeStack.declareLocal(name);
    const entry = lowerHelperFunction(
      func,
      ctx.checker,
      ctx.callsiteVars,
      ctx.functionTable,
      ctx.diagnostics,
      ctx.funcIdCounter,
      ctx.closureFunctions,
      ctx.services,
      ctx.projectNamespace,
      ctx.classInfos,
      ctx.systemBindings ?? new Map<ts.Symbol, SystemBinding>(),
      ctx.inlineConsts ?? new Map<ts.Symbol, ts.Expression>()
    );
    ctx.closureFunctions.set(funcId, entry);
    ctx.ir.push({ kind: "PushFunctionRef", funcName: key });
    ctx.ir.push({ kind: "StoreLocal", index: localIdx });
    ctx.scopeStack.setLocalIrStart(localIdx, ctx.ir.length);
    if (!ctx.hoistedFunctionNodes) ctx.hoistedFunctionNodes = new Set();
    ctx.hoistedFunctionNodes.add(func);
  }

  for (const func of capturing) {
    const localIdx = ctx.scopeStack.declareLocal(func.name!.text);
    if (!ctx.pendingFunctionLocals) ctx.pendingFunctionLocals = new Set();
    ctx.pendingFunctionLocals.add(localIdx);
  }
}

/**
 * Refuses `reference`, a read of local `localIdx`, with
 * `CapturingFunctionUsedBeforeDeclaration` when the local holds a capturing
 * nested function whose closure is not stored yet (see
 * {@link LowerContext.pendingFunctionLocals}). The read happens either directly
 * or as a capture of a closure created at that point.
 */
function refuseIfFunctionPending(reference: ts.Identifier, localIdx: number, ctx: LowerContext): void {
  if (!ctx.pendingFunctionLocals?.has(localIdx)) return;
  ctx.diagnostics.push(
    makeDiag(
      LoweringDiagCode.CapturingFunctionUsedBeforeDeclaration,
      `Function '${reference.text}' uses variables of the function around it, so it can be used only below its declaration. Declare '${reference.text}' above this use and above any function or arrow that contains it.`,
      reference
    )
  );
}

/** Pushes what the function gives when it ends without a value of its own; see {@link LowerContext.endValueLocal}. */
function emitEndValue(ctx: LowerContext): void {
  ctx.ir.push(
    ctx.endValueLocal === undefined
      ? { kind: "PushConst", value: NIL_VALUE }
      : { kind: "LoadLocal", index: ctx.endValueLocal }
  );
}

function lowerStatement(stmt: ts.Statement, ctx: LowerContext): void {
  const irStart = ctx.ir.length;

  if (ts.isReturnStatement(stmt)) {
    if (stmt.expression) {
      lowerExpressionWithExpectedType(
        stmt.expression,
        ctx.currentReturnTypeId,
        "return statement",
        stmt.expression,
        ctx
      );
      emitHandOver(ctx.tileOutputTypeId, stmt.expression, ctx);
      if (ctx.endValueLocal !== undefined) {
        // A constructor gives the value it returns where that is an object, and the instance
        // where it is nothing, a boolean, a number, a string or a member of an enum.
        const instanceLabel = allocLabel(ctx);
        const objectLabel = allocLabel(ctx);
        for (const nativeType of [
          NativeType.Nil,
          NativeType.Boolean,
          NativeType.Number,
          NativeType.String,
          NativeType.Enum,
        ]) {
          ctx.ir.push({ kind: "Dup" });
          ctx.ir.push({ kind: "TypeCheck", nativeType });
          ctx.ir.push({ kind: "JumpIfTrue", labelId: instanceLabel });
        }
        ctx.ir.push({ kind: "Jump", labelId: objectLabel });
        ctx.ir.push({ kind: "Label", labelId: instanceLabel });
        ctx.ir.push({ kind: "Pop" });
        emitEndValue(ctx);
        ctx.ir.push({ kind: "Label", labelId: objectLabel });
      }
    } else {
      emitEndValue(ctx);
    }
    ctx.ir.push({ kind: "Return" });
  } else if (ts.isExpressionStatement(stmt)) {
    lowerExpression(stmt.expression, ctx);
    ctx.ir.push({ kind: "Pop" });
  } else if (ts.isVariableStatement(stmt)) {
    lowerVariableDeclarationList(stmt.declarationList, ctx);
  } else if (ts.isIfStatement(stmt)) {
    lowerIfStatement(stmt, ctx);
  } else if (ts.isWhileStatement(stmt)) {
    lowerWhileStatement(stmt, ctx);
  } else if (ts.isDoStatement(stmt)) {
    lowerDoWhileStatement(stmt, ctx);
  } else if (ts.isForStatement(stmt)) {
    lowerForStatement(stmt, ctx);
  } else if (ts.isForInStatement(stmt)) {
    lowerForInStatement(stmt, ctx);
  } else if (ts.isForOfStatement(stmt)) {
    lowerForOfStatement(stmt, ctx);
  } else if (ts.isSwitchStatement(stmt)) {
    lowerSwitchStatement(stmt, ctx);
  } else if (ts.isBlock(stmt)) {
    ctx.scopeStack.pushScope(ctx.ir.length);
    lowerStatements(stmt.statements, ctx);
    ctx.scopeStack.popScope(ctx.ir.length);
  } else if (ts.isBreakStatement(stmt)) {
    lowerBreakStatement(stmt, ctx);
  } else if (ts.isContinueStatement(stmt)) {
    lowerContinueStatement(stmt, ctx);
  } else if (stmt.kind === ts.SyntaxKind.EmptyStatement) {
    // no-op
  } else if (ts.isClassDeclaration(stmt)) {
    // no-op: class declarations are pre-processed in lowerProgram
  } else if (ts.isInterfaceDeclaration(stmt)) {
    // no-op: interface declarations are pre-processed in lowerProgram
  } else if (ts.isTypeAliasDeclaration(stmt)) {
    // no-op: type alias declarations are pre-processed in lowerProgram
  } else if (ts.isFunctionDeclaration(stmt)) {
    if (stmt.name && stmt.body && !ctx.hoistedFunctionNodes?.has(stmt)) {
      let localIdx = ctx.scopeStack.resolveLocal(stmt.name.text);
      if (localIdx === undefined) {
        localIdx = ctx.scopeStack.declareLocal(stmt.name.text);
      }
      lowerClosureExpression(stmt, ctx);
      ctx.ir.push({ kind: "StoreLocal", index: localIdx });
      ctx.scopeStack.setLocalIrStart(localIdx, ctx.ir.length);
      ctx.pendingFunctionLocals?.delete(localIdx);
    }
  } else {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.UnsupportedStatement, `Unsupported statement: ${ts.SyntaxKind[stmt.kind]}`, stmt)
    );
  }

  if (
    !ts.isBlock(stmt) &&
    stmt.kind !== ts.SyntaxKind.EmptyStatement &&
    !ts.isClassDeclaration(stmt) &&
    !ts.isInterfaceDeclaration(stmt) &&
    !ts.isTypeAliasDeclaration(stmt) &&
    !ts.isFunctionDeclaration(stmt)
  ) {
    annotateFirstNode(ctx.ir, irStart, stmt, true);
  }
}

function lowerVariableDeclarationList(declList: ts.VariableDeclarationList, ctx: LowerContext): void {
  for (const decl of declList.declarations) {
    if (ts.isIdentifier(decl.name)) {
      const localIdx = ctx.scopeStack.declareLocal(decl.name.text);
      if (decl.initializer) {
        lowerExpressionWithExpectedType(
          decl.initializer,
          resolveVariableDeclarationTargetTypeId(decl, ctx),
          `variable initializer for '${decl.name.text}'`,
          decl.initializer,
          ctx
        );
        checkStructAssignmentCompat(decl.name, decl.initializer, decl, ctx);
        ctx.ir.push({ kind: "StoreLocal", index: localIdx });
        ctx.scopeStack.setLocalIrStart(localIdx, ctx.ir.length);
      } else {
        ctx.scopeStack.setLocalIrStart(localIdx, ctx.ir.length);
      }
    } else if (ts.isObjectBindingPattern(decl.name)) {
      lowerObjectDestructuring(decl.name, decl, ctx);
    } else if (ts.isArrayBindingPattern(decl.name)) {
      lowerArrayDestructuring(decl.name, decl, ctx);
    } else {
      ctx.diagnostics.push(makeDiag(LoweringDiagCode.UnsupportedBindingPattern, "Unsupported binding pattern", decl));
    }
  }
}

function collectBindingNames(pattern: ts.BindingPattern): string[] {
  const names: string[] = [];
  for (const element of pattern.elements) {
    if (ts.isOmittedExpression(element)) continue;
    if (ts.isIdentifier(element.name)) {
      names.push(element.name.text);
    } else if (ts.isObjectBindingPattern(element.name) || ts.isArrayBindingPattern(element.name)) {
      names.push(...collectBindingNames(element.name));
    }
  }
  return names;
}

function lowerDestructuringDefault(element: ts.BindingElement, localIdx: number, ctx: LowerContext): void {
  if (!element.initializer) return;
  const keepLabel = allocLabel(ctx);
  const endLabel = allocLabel(ctx);
  ctx.ir.push({ kind: "LoadLocal", index: localIdx });
  // TypeCheck(Nil) matches only nil/undefined -- not false or 0 -- matching JS
  // semantics where defaults only apply when the value is absent, not just falsy.
  ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Nil });
  // If value is NOT nil, jump past the default. Both labels land at the same
  // instruction: keepLabel skips the default-assignment, endLabel jumps past it
  // after assigning. They coincide because there is no extra code after the store.
  ctx.ir.push({ kind: "JumpIfFalse", labelId: keepLabel });
  lowerStoredValue(element.initializer, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: localIdx });
  ctx.ir.push({ kind: "Jump", labelId: endLabel });
  ctx.ir.push({ kind: "Label", labelId: keepLabel });
  ctx.ir.push({ kind: "Label", labelId: endLabel });
}

function lowerObjectDestructuring(
  pattern: ts.ObjectBindingPattern,
  decl: ts.VariableDeclaration,
  ctx: LowerContext
): void {
  if (!decl.initializer) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.DestructuringMissingInitializer,
        "Destructuring declaration must have an initializer",
        decl
      )
    );
    return;
  }
  const srcLocal = ctx.scopeStack.allocLocal();
  lowerExpression(decl.initializer, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: srcLocal });
  lowerObjectBindingPattern(pattern, srcLocal, ctx, decl.initializer);
}

/**
 * Lowers the destructuring by `pattern` of the value in `srcLocal`, declaring a
 * local for each name it binds. A property whose name is known at compile time,
 * written or given by a computed key (see {@link keyName}), is the member read
 * `source.name`, lowered or refused as that read is, and one under any other key
 * is read by {@link lowerKeyedBinding}. `source` is the expression that gave the
 * value, when there is one.
 */
function lowerObjectBindingPattern(
  pattern: ts.ObjectBindingPattern,
  srcLocal: number,
  ctx: LowerContext,
  source?: ts.Expression
): void {
  const sourceType = ctx.checker.getTypeAtLocation(pattern);
  if (isNeverStruct(sourceType, ctx.checker)) {
    const sourceTypeText = builtinTypeText(sourceType, ctx);
    ctx.diagnostics.push(
      sourceTypeText !== undefined
        ? makeDiag(
            LoweringDiagCode.BuiltinMemberReadNotSupported,
            `Destructuring a value of type '${sourceTypeText}' is not supported. Read each member where it is used, as 'value.member'.`,
            pattern
          )
        : makeDiag(
            LoweringDiagCode.PropertyOfNonStructNotSupported,
            `Destructuring a value of type '${ctx.checker.typeToString(sourceType)}' is not supported: only an object has properties that can be read.`,
            pattern
          )
    );
    for (const name of collectBindingNames(pattern)) {
      ctx.scopeStack.declareLocal(name);
    }
    return;
  }
  const keys = new Map<ts.BindingElement, MemberKey>();
  for (const element of pattern.elements) {
    if (element.dotDotDotToken) {
      if (element !== pattern.elements[pattern.elements.length - 1]) {
        ctx.diagnostics.push(
          makeDiag(LoweringDiagCode.RestElementMustBeLast, "Rest element must be last in object destructuring", element)
        );
        continue;
      }
      lowerObjectRestElement(element, pattern, srcLocal, keys, ctx);
      continue;
    }

    const computed = computedBindingKey(element);
    const name = computed ? keyName(computed, sourceType, source, "binding", ctx) : writtenBindingName(element);
    const key = lowerBindingKey(element, name, ctx);
    if (!key) {
      ctx.diagnostics.push(
        makeDiag(LoweringDiagCode.UnsupportedBindingPattern, "Unsupported binding pattern", element)
      );
      continue;
    }
    keys.set(element, key);

    const local = ts.isIdentifier(element.name)
      ? ctx.scopeStack.declareLocal(element.name.text)
      : ctx.scopeStack.allocLocal();
    if (name !== undefined) {
      lowerDestructuredMember(name, element, sourceType, srcLocal, source, ctx);
    } else {
      lowerKeyedBinding(element, key, sourceType, srcLocal, ctx);
    }
    ctx.ir.push({ kind: "StoreLocal", index: local });
    lowerDestructuringDefault(element, local, ctx);
    if (ts.isObjectBindingPattern(element.name)) {
      lowerObjectBindingPattern(element.name, local, ctx);
    } else if (ts.isArrayBindingPattern(element.name)) {
      lowerArrayBindingPattern(element.name, local, ctx);
    }
  }
}

/** The expression `key` of a property bound as `{ [key]: z }`. */
function computedBindingKey(element: ts.BindingElement): ts.Expression | undefined {
  const property = element.propertyName;
  return property && ts.isComputedPropertyName(property) ? property.expression : undefined;
}

/**
 * Evaluates the computed key of `element`, if it has one that is no literal, and
 * returns the key of the property it binds: `name` when that is known at compile
 * time; the computed key, as {@link lowerKeyAsName} gives it where its type is one
 * string literal and as its value otherwise; or the number of `{ 0: z }`.
 * Undefined, with nothing emitted, for a property written in any other way.
 */
function lowerBindingKey(
  element: ts.BindingElement,
  name: string | undefined,
  ctx: LowerContext
): MemberKey | undefined {
  const computed = computedBindingKey(element);
  if (name !== undefined) {
    if (computed && literalKeyText(computed) === undefined) {
      lowerExpression(computed, ctx);
      ctx.ir.push({ kind: "Pop" });
    }
    const push = () => ctx.ir.push({ kind: "PushConst", value: mkStringValue(name) });
    return { node: element, push, pushName: push };
  }
  if (computed) {
    const keyLocal = ctx.scopeStack.allocLocal();
    const isNamed = typeNameOfKey(computed, ctx) !== undefined;
    if (isNamed) lowerKeyAsName(computed, ctx);
    else lowerExpression(computed, ctx);
    ctx.ir.push({ kind: "StoreLocal", index: keyLocal });
    const push = () => ctx.ir.push({ kind: "LoadLocal", index: keyLocal });
    return {
      node: computed,
      push,
      // A key whose type has no conversion to a string is taken as the name it holds.
      pushName: () => {
        push();
        if (!isNamed) emitKeyToName(computed, ctx, true);
      },
    };
  }
  const property = element.propertyName;
  if (!property || !ts.isNumericLiteral(property)) return undefined;
  return {
    node: property,
    push: () => ctx.ir.push({ kind: "PushConst", value: mkNumberValue(Number(property.text)) }),
    pushName: () => ctx.ir.push({ kind: "PushConst", value: mkStringValue(property.text) }),
  };
}

/**
 * The name of the property `element` binds when the pattern writes it: `g` of
 * `{ g }`, `{ g: z }` or `{ "g": z }`. Undefined for a computed or numeric key.
 */
function writtenBindingName(element: ts.BindingElement): string | undefined {
  const property = element.propertyName ?? element.name;
  return ts.isIdentifier(property) || ts.isStringLiteralLike(property) ? property.text : undefined;
}

/**
 * Decides what a property bound under `name` reads of a value of `sourceType`. A
 * name {@link classifyMember} finds unknown, as every name of an `any`, is looked
 * for on the value.
 */
function classifyBoundName(
  sourceType: ts.Type,
  source: ts.Expression | undefined,
  name: string,
  ctx: LowerContext
): MemberAccess {
  const member = classifyMember(sourceType, source, name, ctx);
  return member.kind === "unknownMember" ? memberOnValue(source, name, undefined, ctx) : member;
}

/**
 * Decides what a property bound under a key whose name is not known at compile
 * time reads of a value of `sourceType`: the element read `source[key]` where
 * that is a read. On any other object the key gives the name of an accessor, a
 * field or a method of a class, found on the value; one that is no struct, or has
 * none of them, gives nothing.
 * `names` is every name the key can give, when they are known.
 */
function classifyBoundKey(sourceType: ts.Type, names: readonly string[] | undefined, ctx: LowerContext): MemberAccess {
  const element = classifyElementAccess(sourceType, names, ctx);
  if (element.kind !== "notAnElement" && element.kind !== "maybeMethod") return element;
  return { kind: "computedField", storable: !mayNameMethod(presentType(sourceType, ctx.checker), names) };
}

/**
 * Lowers the read of member `name`, which `element` binds, of the value in
 * `srcLocal`, of type `sourceType` (see {@link classifyBoundName}).
 */
function lowerDestructuredMember(
  name: string,
  element: ts.BindingElement,
  sourceType: ts.Type,
  srcLocal: number,
  source: ts.Expression | undefined,
  ctx: LowerContext
): void {
  const member = classifyBoundName(sourceType, source, name, ctx);
  const lowerObject = () => ctx.ir.push({ kind: "LoadLocal", index: srcLocal });
  lowerMemberRead(member, { name, node: element, objectType: sourceType, lowerObject }, ctx);
}

/**
 * Lowers the read of the property `element` binds under `key`, whose name is not
 * known at compile time, of the value in `srcLocal`, of type `sourceType` (see
 * {@link classifyBoundKey}).
 */
function lowerKeyedBinding(
  element: ts.BindingElement,
  key: MemberKey,
  sourceType: ts.Type,
  srcLocal: number,
  ctx: LowerContext
): void {
  const member = classifyBoundKey(sourceType, undefined, ctx);
  const lowerObject = () => ctx.ir.push({ kind: "LoadLocal", index: srcLocal });
  lowerMemberRead(member, { name: key.node.getText(), node: element, objectType: sourceType, lowerObject, key }, ctx);
}

/**
 * Lowers the object rest `element` of `pattern`: a new value of every property
 * of the one in `srcLocal` but those the other elements bind, whose keys are
 * `keys`. The rest of a record is a record (see {@link lowerRecordRest}), any
 * other rest a struct.
 */
function lowerObjectRestElement(
  element: ts.BindingElement,
  pattern: ts.ObjectBindingPattern,
  srcLocal: number,
  keys: ReadonlyMap<ts.BindingElement, MemberKey>,
  ctx: LowerContext
): void {
  const sourceType = ctx.checker.getTypeAtLocation(pattern);
  const recordTypeId = recordTypeIdOf(sourceType, ctx);
  if (recordTypeId !== undefined) {
    lowerRecordRest(element, recordTypeId, srcLocal, [...keys.values()], ctx);
  } else {
    lowerStructRest(element, pattern, sourceType, srcLocal, keys, ctx);
  }

  if (ts.isIdentifier(element.name)) {
    const localIdx = ctx.scopeStack.declareLocal(element.name.text);
    ctx.ir.push({ kind: "StoreLocal", index: localIdx });
  } else if (ts.isObjectBindingPattern(element.name)) {
    const tempLocal = ctx.scopeStack.allocLocal();
    ctx.ir.push({ kind: "StoreLocal", index: tempLocal });
    lowerObjectBindingPattern(element.name, tempLocal, ctx);
  } else if (ts.isArrayBindingPattern(element.name)) {
    const tempLocal = ctx.scopeStack.allocLocal();
    ctx.ir.push({ kind: "StoreLocal", index: tempLocal });
    lowerArrayBindingPattern(element.name, tempLocal, ctx);
  }
}

/** Pushes a struct of the fields of the struct in `srcLocal`, of type `sourceType`, but those named by `keys`. */
function lowerStructRest(
  element: ts.BindingElement,
  pattern: ts.ObjectBindingPattern,
  sourceType: ts.Type,
  srcLocal: number,
  keys: ReadonlyMap<ts.BindingElement, MemberKey>,
  ctx: LowerContext
): void {
  const structOf = (type: ts.Type): StructTypeDef | undefined => {
    const typeId = tsTypeToTypeId(type, ctx.checker, ctx.services, ctx.projectNamespace);
    const def = typeId === undefined ? undefined : ctx.services.runtime.types.get(typeId);
    return def?.coreType === NativeType.Struct ? (def as StructTypeDef) : undefined;
  };
  const restStruct = structOf(ctx.checker.getTypeAtLocation(element.name));
  const sourceStruct = structOf(sourceType);
  const namesAreWritten = pattern.elements.every((e) => e === element || writtenBindingName(e) !== undefined);
  if (namesAreWritten && (restStruct !== undefined || sourceStruct !== undefined)) {
    lowerStaticRestCopy(restStruct, sourceStruct, element, pattern, srcLocal, ctx);
    return;
  }
  // The names left out, or the fields of the value, are known when the program
  // runs. With no struct type of its own the copy is of the value's type, or, where
  // that is a class, of the class's plain struct.
  const emitCopy = (typeId: TypeId | undefined): void => {
    ctx.ir.push({ kind: "LoadLocal", index: srcLocal });
    for (const key of keys.values()) {
      key.pushName();
    }
    ctx.ir.push({ kind: "StructCopyExcept", numExclude: keys.size, typeId });
  };
  if (restStruct !== undefined || ctx.classInfos.length === 0) {
    emitCopy(restStruct?.typeId);
    return;
  }
  emitByClass(
    srcLocal,
    { classes: ctx.classInfos, certain: false },
    (ci) => emitCopy(plainStructOf(ci, undefined, ctx).typeId),
    () => emitCopy(undefined),
    ctx
  );
}

/**
 * The map type of the value of `type`, nothing aside, when every value of it is
 * a record, whose properties are its entries; undefined for any other type. A
 * union of records has the map type that holds the values of them all.
 */
function recordTypeIdOf(type: ts.Type, ctx: LowerContext): string | undefined {
  const present = presentType(type, ctx.checker);
  if (!present.isUnion()) {
    return isAmbientInterfaceType(present, "Map") ? undefined : resolveMapTypeId(present, ctx);
  }
  if (present.types.some((member) => recordTypeIdOf(member, ctx) === undefined)) return undefined;
  const valueType = present.getStringIndexType();
  const valueTypeId = valueType && tsTypeToTypeId(valueType, ctx.checker, ctx.services, ctx.projectNamespace);
  return valueTypeId && ctx.services.runtime.types.instantiate("Map", List.from([CoreTypeIds.String, valueTypeId]));
}

/** Pushes a record of type `typeId` holding every entry of the record in `srcLocal` but those under `keys`. */
function lowerRecordRest(
  element: ts.BindingElement,
  typeId: string,
  srcLocal: number,
  keys: readonly MemberKey[],
  ctx: LowerContext
): void {
  const resultLocal = ctx.scopeStack.allocLocal();
  const entryKeysLocal = ctx.scopeStack.allocLocal();
  const entryKeyLocal = ctx.scopeStack.allocLocal();
  ctx.ir.push({ kind: "MapNew", typeId });
  ctx.ir.push({ kind: "StoreLocal", index: resultLocal });
  ctx.ir.push({ kind: "LoadLocal", index: srcLocal });
  ctx.ir.push({ kind: "HostCall", fnName: "$$map_keys", argc: 1 });
  ctx.ir.push({ kind: "StoreLocal", index: entryKeysLocal });
  emitListLoop(
    element,
    entryKeysLocal,
    0,
    (pushEntryKey) => {
      pushEntryKey();
      ctx.ir.push({ kind: "StoreLocal", index: entryKeyLocal });
      ctx.ir.push({ kind: "LoadLocal", index: resultLocal });
      ctx.ir.push({ kind: "LoadLocal", index: entryKeyLocal });
      ctx.ir.push({ kind: "LoadLocal", index: srcLocal });
      ctx.ir.push({ kind: "LoadLocal", index: entryKeyLocal });
      ctx.ir.push({ kind: "MapGet" });
      ctx.ir.push({ kind: "MapSet" });
      ctx.ir.push({ kind: "Pop" });
    },
    ctx
  );
  ctx.ir.push({ kind: "LoadLocal", index: resultLocal });
  for (const key of keys) {
    key.push();
    emitRecordKeyToText(key.node, ctx);
    ctx.ir.push({ kind: "MapDelete" });
  }
}

/**
 * Build a statically-keyed rest struct: construct the result type, then copy
 * each kept field from the source, read by name and stored by id. The result
 * type is the resolved rest type when the checker produced one, else the source
 * type, or its {@link plainStructOf} when that is a class (matching the dynamic
 * fallback's typing, with excluded fields left unset). Leaves the rest struct on
 * the stack.
 */
function lowerStaticRestCopy(
  restStruct: StructTypeDef | undefined,
  sourceStruct: StructTypeDef | undefined,
  element: ts.BindingElement,
  pattern: ts.ObjectBindingPattern,
  srcLocal: number,
  ctx: LowerContext
): void {
  const excluded = new Set<string>();
  for (const other of pattern.elements) {
    if (other === element) continue;
    const name = writtenBindingName(other);
    if (name !== undefined) excluded.add(name);
  }

  const sourceClass = restStruct === undefined && sourceStruct ? classOfTypeId(sourceStruct.typeId, ctx) : undefined;
  const resultStruct = restStruct ?? (sourceClass ? plainStructOf(sourceClass, undefined, ctx) : sourceStruct!);
  const copied = (restStruct ?? sourceStruct ?? resultStruct).fields;

  ctx.ir.push({ kind: "StructNew", typeId: resultStruct.typeId });
  copied.forEach((field) => {
    if (restStruct === undefined && excluded.has(field.name)) return;
    const dstFieldIndex = resultStruct.fieldIndexByName.get(field.name);
    if (dstFieldIndex === undefined) return;
    ctx.ir.push({ kind: "LoadLocal", index: srcLocal });
    ctx.ir.push({ kind: "GetField", fieldName: field.name });
    ctx.ir.push({ kind: "StructSet", fieldIndex: dstFieldIndex });
  });
}

function lowerArrayDestructuring(
  pattern: ts.ArrayBindingPattern,
  decl: ts.VariableDeclaration,
  ctx: LowerContext
): void {
  if (!decl.initializer) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.DestructuringMissingInitializer,
        "Destructuring declaration must have an initializer",
        decl
      )
    );
    return;
  }
  const srcLocal = ctx.scopeStack.allocLocal();
  lowerExpression(decl.initializer, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: srcLocal });
  lowerArrayBindingPattern(pattern, srcLocal, ctx);
}

function lowerArrayBindingPattern(pattern: ts.ArrayBindingPattern, srcLocal: number, ctx: LowerContext): void {
  for (let i = 0; i < pattern.elements.length; i++) {
    const element = pattern.elements[i];
    if (ts.isOmittedExpression(element)) continue;
    if (element.dotDotDotToken) {
      if (i !== pattern.elements.length - 1) {
        ctx.diagnostics.push(
          makeDiag(LoweringDiagCode.RestElementMustBeLast, "Rest element must be last in array destructuring", element)
        );
        continue;
      }
      lowerArrayRestElement(element, i, srcLocal, ctx);
      continue;
    }

    if (ts.isIdentifier(element.name)) {
      const localIdx = ctx.scopeStack.declareLocal(element.name.text);
      ctx.ir.push({ kind: "LoadLocal", index: srcLocal });
      ctx.ir.push({ kind: "PushConst", value: mkNumberValue(i) });
      ctx.ir.push({ kind: "ListGet" });
      ctx.ir.push({ kind: "StoreLocal", index: localIdx });
      lowerDestructuringDefault(element, localIdx, ctx);
    } else if (ts.isObjectBindingPattern(element.name) || ts.isArrayBindingPattern(element.name)) {
      const tempLocal = ctx.scopeStack.allocLocal();
      ctx.ir.push({ kind: "LoadLocal", index: srcLocal });
      ctx.ir.push({ kind: "PushConst", value: mkNumberValue(i) });
      ctx.ir.push({ kind: "ListGet" });
      ctx.ir.push({ kind: "StoreLocal", index: tempLocal });
      lowerDestructuringDefault(element, tempLocal, ctx);
      if (ts.isObjectBindingPattern(element.name)) {
        lowerObjectBindingPattern(element.name, tempLocal, ctx);
      } else {
        lowerArrayBindingPattern(element.name, tempLocal, ctx);
      }
    }
  }
}

/**
 * Stores in `resultLocal` a list of the elements from index `restIndex` on of
 * the list in `srcLocal`, typed as the rest element `element`. Reports
 * `CannotDetermineListType` when that list type does not resolve.
 */
function emitArrayRestList(
  element: ts.BindingElement,
  restIndex: number,
  srcLocal: number,
  resultLocal: number,
  ctx: LowerContext
): void {
  const restType = ctx.checker.getTypeAtLocation(element.name);
  let listTypeId = tsTypeToTypeId(restType, ctx.checker, ctx.services, ctx.projectNamespace);
  if (!listTypeId) {
    const srcType = ctx.checker.getTypeAtLocation(element.parent);
    listTypeId = tsTypeToTypeId(srcType, ctx.checker, ctx.services, ctx.projectNamespace);
  }
  if (!listTypeId) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.CannotDetermineListType,
        `Cannot determine the list type of the rest element: its type '${ctx.checker.typeToString(restType)}' does not resolve to a list of a known type.`,
        element
      )
    );
    return;
  }

  ctx.ir.push({ kind: "ListNew", typeId: listTypeId });
  ctx.ir.push({ kind: "StoreLocal", index: resultLocal });
  emitListLoop(
    element,
    srcLocal,
    restIndex,
    (pushElement) => {
      ctx.ir.push({ kind: "LoadLocal", index: resultLocal });
      pushElement();
      ctx.ir.push({ kind: "ListPush" });
      ctx.ir.push({ kind: "StoreLocal", index: resultLocal });
    },
    ctx
  );
}

/**
 * Emits a loop over the elements from index `from` on of the list in
 * `listLocal`, for the rest element `element`. `emitBody` emits what is done
 * with each; the function it is given pushes the element.
 */
function emitListLoop(
  element: ts.BindingElement,
  listLocal: number,
  from: number,
  emitBody: (pushElement: () => void) => void,
  ctx: LowerContext
): void {
  const ltFn = resolveOperator(CoreOpId.LessThan, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!ltFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.ForOfCannotResolveOperator, "Cannot resolve < operator for rest pattern", element)
    );
    return;
  }
  const addFn = resolveOperator(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!addFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.ForOfCannotResolveOperator, "Cannot resolve + operator for rest pattern", element)
    );
    return;
  }

  const idxLocal = ctx.scopeStack.allocLocal();
  const endLocal = ctx.scopeStack.allocLocal();
  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);

  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(from) });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });

  ctx.ir.push({ kind: "LoadLocal", index: listLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "StoreLocal", index: endLocal });

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "LoadLocal", index: endLocal });
  ctx.ir.push({ kind: "HostCall", fnName: ltFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  emitBody(() => {
    ctx.ir.push({ kind: "LoadLocal", index: listLocal });
    ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
    ctx.ir.push({ kind: "ListGet" });
  });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  ctx.ir.push({ kind: "HostCall", fnName: addFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: loopStart });

  ctx.ir.push({ kind: "Label", labelId: loopEnd });
}

function lowerArrayRestElement(
  element: ts.BindingElement,
  restIndex: number,
  srcLocal: number,
  ctx: LowerContext
): void {
  const resultLocal = ctx.scopeStack.allocLocal();
  emitArrayRestList(element, restIndex, srcLocal, resultLocal, ctx);

  if (ts.isIdentifier(element.name)) {
    const localIdx = ctx.scopeStack.declareLocal(element.name.text);
    ctx.ir.push({ kind: "LoadLocal", index: resultLocal });
    ctx.ir.push({ kind: "StoreLocal", index: localIdx });
  } else if (ts.isObjectBindingPattern(element.name) || ts.isArrayBindingPattern(element.name)) {
    if (ts.isObjectBindingPattern(element.name)) {
      lowerObjectBindingPattern(element.name, resultLocal, ctx);
    } else {
      lowerArrayBindingPattern(element.name, resultLocal, ctx);
    }
  }
}

function lowerIfStatement(stmt: ts.IfStatement, ctx: LowerContext): void {
  if (stmt.elseStatement) {
    const elseLabel = allocLabel(ctx);
    const endLabel = allocLabel(ctx);

    lowerConditionJump(stmt.expression, false, elseLabel, ctx);
    lowerStatement(stmt.thenStatement, ctx);
    ctx.ir.push({ kind: "Jump", labelId: endLabel });
    ctx.ir.push({ kind: "Label", labelId: elseLabel });
    lowerStatement(stmt.elseStatement, ctx);
    ctx.ir.push({ kind: "Label", labelId: endLabel });
  } else {
    const endLabel = allocLabel(ctx);

    lowerConditionJump(stmt.expression, false, endLabel, ctx);
    lowerStatement(stmt.thenStatement, ctx);
    ctx.ir.push({ kind: "Label", labelId: endLabel });
  }
}

function lowerWhileStatement(stmt: ts.WhileStatement, ctx: LowerContext): void {
  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);

  pushLoopContext(loopStart, loopEnd, ctx);

  ctx.ir.push({ kind: "Label", labelId: loopStart });
  const condStart = ctx.ir.length;
  lowerConditionJump(stmt.expression, false, loopEnd, ctx);
  annotateFirstNode(ctx.ir, condStart, stmt.expression, true);
  lowerStatement(stmt.statement, ctx);
  ctx.ir.push({ kind: "Jump", labelId: loopStart });
  ctx.ir.push({ kind: "Label", labelId: loopEnd });

  popLoopContext(ctx);
}

function lowerDoWhileStatement(stmt: ts.DoStatement, ctx: LowerContext): void {
  const loopStart = allocLabel(ctx);
  const continueTarget = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);

  pushLoopContext(continueTarget, loopEnd, ctx);

  ctx.ir.push({ kind: "Label", labelId: loopStart });
  lowerStatement(stmt.statement, ctx);
  ctx.ir.push({ kind: "Label", labelId: continueTarget });
  const condStart = ctx.ir.length;
  lowerConditionJump(stmt.expression, true, loopStart, ctx);
  annotateFirstNode(ctx.ir, condStart, stmt.expression, true);
  ctx.ir.push({ kind: "Label", labelId: loopEnd });

  popLoopContext(ctx);
}

function lowerForStatement(stmt: ts.ForStatement, ctx: LowerContext): void {
  ctx.scopeStack.pushScope(ctx.ir.length);

  if (stmt.initializer) {
    if (ts.isVariableDeclarationList(stmt.initializer)) {
      lowerVariableDeclarationList(stmt.initializer, ctx);
    } else {
      lowerExpression(stmt.initializer, ctx);
      ctx.ir.push({ kind: "Pop" });
    }
  }

  const loopStart = allocLabel(ctx);
  const continueTarget = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);

  pushLoopContext(continueTarget, loopEnd, ctx);

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  if (stmt.condition) {
    const condStart = ctx.ir.length;
    lowerConditionJump(stmt.condition, false, loopEnd, ctx);
    annotateFirstNode(ctx.ir, condStart, stmt.condition, true);
  }

  lowerStatement(stmt.statement, ctx);

  ctx.ir.push({ kind: "Label", labelId: continueTarget });

  if (stmt.incrementor) {
    lowerExpression(stmt.incrementor, ctx);
    ctx.ir.push({ kind: "Pop" });
  }

  ctx.ir.push({ kind: "Jump", labelId: loopStart });
  ctx.ir.push({ kind: "Label", labelId: loopEnd });

  popLoopContext(ctx);
  ctx.scopeStack.popScope(ctx.ir.length);
}

function lowerForInStatement(stmt: ts.ForInStatement, ctx: LowerContext): void {
  ctx.scopeStack.pushScope(ctx.ir.length);

  if (!ts.isVariableDeclarationList(stmt.initializer)) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.ForInRequiresVariableDeclaration,
        "`for...in` requires a variable declaration (e.g. `const key in obj`)",
        stmt
      )
    );
    ctx.scopeStack.popScope(ctx.ir.length);
    return;
  }

  const decls = stmt.initializer.declarations;
  if (decls.length !== 1 || !ts.isIdentifier(decls[0].name)) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.ForInRequiresSingleIdentifier, "`for...in` requires a single identifier binding", stmt)
    );
    ctx.scopeStack.popScope(ctx.ir.length);
    return;
  }

  const bindingName = decls[0].name.text;
  const iteratedType = ctx.checker.getTypeAtLocation(stmt.expression);

  if (resolveListTypeId(iteratedType, ctx)) {
    lowerForInOverList(stmt, bindingName, ctx);
    ctx.scopeStack.popScope(ctx.ir.length);
    return;
  }

  const mapTypeId = resolveMapTypeId(iteratedType, ctx);
  if (mapTypeId) {
    lowerForInOverKeyList(
      stmt,
      bindingName,
      () => {
        lowerExpression(stmt.expression, ctx);
        ctx.ir.push({ kind: "HostCall", fnName: "$$map_keys", argc: 1 });
      },
      ctx
    );
    ctx.scopeStack.popScope(ctx.ir.length);
    return;
  }

  const structDef = resolveStructType(iteratedType, ctx.services, ctx.projectNamespace, ctx.checker);
  if (structDef) {
    lowerForInOverKeyList(
      stmt,
      bindingName,
      () => {
        const keyListTypeId = ctx.services.runtime.types.instantiate("List", List.from([CoreTypeIds.String]));
        ctx.ir.push({ kind: "ListNew", typeId: keyListTypeId });
        for (const field of structDef.fields.toArray()) {
          ctx.ir.push({ kind: "PushConst", value: mkStringValue(field.name) });
          ctx.ir.push({ kind: "ListPush" });
        }
      },
      ctx
    );
    ctx.scopeStack.popScope(ctx.ir.length);
    return;
  }

  ctx.diagnostics.push(
    makeDiag(
      LoweringDiagCode.ForInOnUnsupportedType,
      "`for...in` is only supported on list, map, and registered struct values",
      stmt.expression
    )
  );
  ctx.scopeStack.popScope(ctx.ir.length);
}

function lowerForInOverList(stmt: ts.ForInStatement, bindingName: string, ctx: LowerContext): void {
  const listLocal = ctx.scopeStack.allocLocal();
  const indexLocal = ctx.scopeStack.allocLocal();
  const bindingLocal = ctx.scopeStack.declareLocal(bindingName);

  lowerExpression(stmt.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: listLocal });

  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "StoreLocal", index: indexLocal });

  const loopStart = allocLabel(ctx);
  const continueTarget = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);

  pushLoopContext(continueTarget, loopEnd, ctx);

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: indexLocal });
  ctx.ir.push({ kind: "LoadLocal", index: listLocal });
  ctx.ir.push({ kind: "ListLen" });
  const ltFn = resolveOperator(CoreOpId.LessThan, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!ltFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.ForInCannotResolveOperator, "Cannot resolve < operator for `for...in`", stmt)
    );
    popLoopContext(ctx);
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: ltFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: indexLocal });
  ctx.ir.push({
    kind: "HostCall",
    fnName: conversionFnName(CoreTypeIds.Number, CoreTypeIds.String),
    argc: 1,
  });
  ctx.ir.push({ kind: "StoreLocal", index: bindingLocal });
  ctx.scopeStack.setLocalIrStart(bindingLocal, ctx.ir.length);

  lowerStatement(stmt.statement, ctx);

  ctx.ir.push({ kind: "Label", labelId: continueTarget });

  ctx.ir.push({ kind: "LoadLocal", index: indexLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  const addFn = resolveOperator(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!addFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.ForInCannotResolveOperator, "Cannot resolve + operator for `for...in`", stmt)
    );
    popLoopContext(ctx);
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: addFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: indexLocal });

  ctx.ir.push({ kind: "Jump", labelId: loopStart });
  ctx.ir.push({ kind: "Label", labelId: loopEnd });

  popLoopContext(ctx);
}

function lowerForInOverKeyList(
  stmt: ts.ForInStatement,
  bindingName: string,
  emitKeyList: () => void,
  ctx: LowerContext
): void {
  const keyListLocal = ctx.scopeStack.allocLocal();
  const indexLocal = ctx.scopeStack.allocLocal();
  const bindingLocal = ctx.scopeStack.declareLocal(bindingName);

  emitKeyList();
  ctx.ir.push({ kind: "StoreLocal", index: keyListLocal });

  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "StoreLocal", index: indexLocal });

  const loopStart = allocLabel(ctx);
  const continueTarget = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);

  pushLoopContext(continueTarget, loopEnd, ctx);

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: indexLocal });
  ctx.ir.push({ kind: "LoadLocal", index: keyListLocal });
  ctx.ir.push({ kind: "ListLen" });
  const ltFn = resolveOperator(CoreOpId.LessThan, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!ltFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.ForInCannotResolveOperator, "Cannot resolve < operator for `for...in`", stmt)
    );
    popLoopContext(ctx);
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: ltFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: keyListLocal });
  ctx.ir.push({ kind: "LoadLocal", index: indexLocal });
  ctx.ir.push({ kind: "ListGet" });
  ctx.ir.push({ kind: "StoreLocal", index: bindingLocal });
  ctx.scopeStack.setLocalIrStart(bindingLocal, ctx.ir.length);

  lowerStatement(stmt.statement, ctx);

  ctx.ir.push({ kind: "Label", labelId: continueTarget });

  ctx.ir.push({ kind: "LoadLocal", index: indexLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  const addFn = resolveOperator(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!addFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.ForInCannotResolveOperator, "Cannot resolve + operator for `for...in`", stmt)
    );
    popLoopContext(ctx);
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: addFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: indexLocal });

  ctx.ir.push({ kind: "Jump", labelId: loopStart });
  ctx.ir.push({ kind: "Label", labelId: loopEnd });

  popLoopContext(ctx);
}

function lowerForOfStatement(stmt: ts.ForOfStatement, ctx: LowerContext): void {
  ctx.scopeStack.pushScope(ctx.ir.length);

  const iterableType = ctx.checker.getTypeAtLocation(stmt.expression);
  const listTypeId = resolveListTypeId(iterableType, ctx);
  if (!listTypeId) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.ForOfOnNonListType,
        "`for...of` is only supported on list-typed values",
        stmt.expression
      )
    );
    ctx.scopeStack.popScope(ctx.ir.length);
    return;
  }

  if (!ts.isVariableDeclarationList(stmt.initializer)) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.ForOfRequiresVariableDeclaration,
        "`for...of` requires a variable declaration (e.g. `const x of list`)",
        stmt
      )
    );
    ctx.scopeStack.popScope(ctx.ir.length);
    return;
  }

  const decls = stmt.initializer.declarations;
  if (decls.length !== 1 || !ts.isIdentifier(decls[0].name)) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.ForOfRequiresSingleIdentifier, "`for...of` requires a single identifier binding", stmt)
    );
    ctx.scopeStack.popScope(ctx.ir.length);
    return;
  }

  const listLocal = ctx.scopeStack.allocLocal();
  const indexLocal = ctx.scopeStack.allocLocal();

  lowerExpression(stmt.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: listLocal });

  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "StoreLocal", index: indexLocal });

  const loopStart = allocLabel(ctx);
  const continueTarget = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);

  pushLoopContext(continueTarget, loopEnd, ctx);

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: indexLocal });
  ctx.ir.push({ kind: "LoadLocal", index: listLocal });
  ctx.ir.push({ kind: "ListLen" });
  const ltFn = resolveOperator(CoreOpId.LessThan, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!ltFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.ForOfCannotResolveOperator, "Cannot resolve < operator for `for...of`", stmt)
    );
    popLoopContext(ctx);
    ctx.scopeStack.popScope(ctx.ir.length);
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: ltFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: listLocal });
  ctx.ir.push({ kind: "LoadLocal", index: indexLocal });
  ctx.ir.push({ kind: "ListGet" });
  const itemLocal = ctx.scopeStack.declareLocal(decls[0].name.text);
  ctx.ir.push({ kind: "StoreLocal", index: itemLocal });
  ctx.scopeStack.setLocalIrStart(itemLocal, ctx.ir.length);

  lowerStatement(stmt.statement, ctx);

  ctx.ir.push({ kind: "Label", labelId: continueTarget });

  ctx.ir.push({ kind: "LoadLocal", index: indexLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  const addFn = resolveOperator(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!addFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.ForOfCannotResolveOperator, "Cannot resolve + operator for `for...of`", stmt)
    );
    popLoopContext(ctx);
    ctx.scopeStack.popScope(ctx.ir.length);
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: addFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: indexLocal });

  ctx.ir.push({ kind: "Jump", labelId: loopStart });
  ctx.ir.push({ kind: "Label", labelId: loopEnd });

  popLoopContext(ctx);
  ctx.scopeStack.popScope(ctx.ir.length);
}

function lowerSwitchStatement(stmt: ts.SwitchStatement, ctx: LowerContext): void {
  ctx.scopeStack.pushScope(ctx.ir.length);

  const discriminantLocal = ctx.scopeStack.allocLocal();
  const endLabel = allocLabel(ctx);
  const clauseLabels = stmt.caseBlock.clauses.map(() => allocLabel(ctx));
  let defaultClauseIndex = -1;

  const discriminantStart = ctx.ir.length;
  lowerExpression(stmt.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: discriminantLocal });
  annotateFirstNode(ctx.ir, discriminantStart, stmt.expression, true);

  ctx.breakStack.push(endLabel);

  for (let i = 0; i < stmt.caseBlock.clauses.length; i++) {
    const clause = stmt.caseBlock.clauses[i];
    if (ts.isDefaultClause(clause)) {
      defaultClauseIndex = i;
      continue;
    }

    ctx.ir.push({ kind: "LoadLocal", index: discriminantLocal });
    lowerExpression(clause.expression, ctx);

    if (!emitBinaryOperatorForNodes(CoreOpId.EqualTo, stmt.expression, clause.expression, clause.expression, ctx)) {
      ctx.breakStack.pop();
      ctx.scopeStack.popScope(ctx.ir.length);
      return;
    }

    ctx.ir.push({ kind: "JumpIfTrue", labelId: clauseLabels[i] });
  }

  if (defaultClauseIndex >= 0) {
    ctx.ir.push({ kind: "Jump", labelId: clauseLabels[defaultClauseIndex] });
  } else {
    ctx.ir.push({ kind: "Jump", labelId: endLabel });
  }

  for (let i = 0; i < stmt.caseBlock.clauses.length; i++) {
    const clause = stmt.caseBlock.clauses[i];
    ctx.ir.push({ kind: "Label", labelId: clauseLabels[i] });
    lowerStatements(clause.statements, ctx);
  }

  ctx.ir.push({ kind: "Label", labelId: endLabel });

  ctx.breakStack.pop();
  ctx.scopeStack.popScope(ctx.ir.length);
}

function lowerBreakStatement(stmt: ts.BreakStatement, ctx: LowerContext): void {
  if (ctx.breakStack.length === 0) {
    ctx.diagnostics.push(makeDiag(LoweringDiagCode.BreakOutsideLoop, "`break` outside of loop or switch", stmt));
    return;
  }
  const breakLabel = ctx.breakStack[ctx.breakStack.length - 1];
  ctx.ir.push({ kind: "Jump", labelId: breakLabel });
}

function lowerContinueStatement(stmt: ts.ContinueStatement, ctx: LowerContext): void {
  if (ctx.loopStack.length === 0) {
    ctx.diagnostics.push(makeDiag(LoweringDiagCode.ContinueOutsideLoop, "`continue` outside of loop", stmt));
    return;
  }
  const loop = ctx.loopStack[ctx.loopStack.length - 1];
  ctx.ir.push({ kind: "Jump", labelId: loop.continueLabel });
}

/**
 * When `expr` is an argument of a call whose callee declares that parameter's
 * type as a type parameter, the type parameter's constraint: the type the
 * callee calls the argument through. Undefined otherwise.
 */
function declaredTypeParameterConstraintOfArgument(expr: ts.Expression, ctx: LowerContext): ts.Type | undefined {
  let argument: ts.Node = expr;
  while (ts.isParenthesizedExpression(argument.parent)) argument = argument.parent;
  const call = argument.parent;
  if (!(ts.isCallExpression(call) || ts.isNewExpression(call)) || !call.arguments) return undefined;
  const index = call.arguments.indexOf(argument as ts.Expression);
  if (index < 0) return undefined;
  const params = ctx.checker
    .getResolvedSignature(call)
    ?.getDeclaration()
    ?.parameters.filter((p) => !(ts.isIdentifier(p.name) && p.name.text === "this"));
  const param = params?.[index];
  if (!param || param.dotDotDotToken) return undefined;
  const declared = ctx.checker.getTypeAtLocation(param.name);
  return declared.isTypeParameter() ? ctx.checker.getBaseConstraintOfType(declared) : undefined;
}

/** The index of `signature`'s rest parameter, or -1 when it has none. */
function restParameterIndex(signature: ts.Signature): number {
  const parameters = signature.getParameters();
  const last = parameters[parameters.length - 1];
  const declaration = last?.valueDeclaration ?? last?.declarations?.[0];
  return declaration && ts.isParameter(declaration) && declaration.dotDotDotToken ? parameters.length - 1 : -1;
}

/**
 * Refuses, with `RestParameterMisaligned`, a function value `expr` whose one
 * call signature takes a rest parameter at another position than a function
 * type it is used as does, or takes a single value at or after that type's
 * rest position without a rest parameter of its own. The types are its
 * contextual type and, for a call argument, the constraint of a type parameter
 * its parameter is declared with, each with `undefined` and `null` removed.
 * Reports one diagnostic per source location. Returns true when it refused.
 */
function refuseMisalignedRestParameter(expr: ts.Expression, ctx: LowerContext): boolean {
  if (
    !ts.isIdentifier(expr) &&
    !ts.isArrowFunction(expr) &&
    !ts.isFunctionExpression(expr) &&
    !ts.isPropertyAccessExpression(expr) &&
    !ts.isElementAccessExpression(expr) &&
    !ts.isCallExpression(expr) &&
    !ts.isAsExpression(expr) &&
    !ts.isTypeAssertionExpression(expr) &&
    !ts.isSatisfiesExpression(expr)
  ) {
    return false;
  }
  const sourceSignatures = ctx.checker.getTypeAtLocation(expr).getCallSignatures();
  if (sourceSignatures.length !== 1) return false;
  const source = sourceSignatures[0];
  const sourceRest = restParameterIndex(source);
  const isMisaligned = (target: ts.Signature): boolean => {
    const targetRest = restParameterIndex(target);
    return sourceRest >= 0 ? sourceRest !== targetRest : targetRest >= 0 && source.getParameters().length > targetRest;
  };
  const target = [ctx.checker.getContextualType(expr), declaredTypeParameterConstraintOfArgument(expr, ctx)]
    .map((type) => (type ? ctx.checker.getNonNullableType(type).getCallSignatures() : []))
    .find((signatures) => signatures.length === 1 && isMisaligned(signatures[0]))?.[0];
  if (!target) return false;
  const targetRest = restParameterIndex(target);
  const sourceName = (index: number): string => source.getParameters()[index].getName();
  const targetRestName = targetRest >= 0 ? target.getParameters()[targetRest].getName() : "";
  let message: string;
  if (targetRest < 0) {
    message = `This function gathers its arguments from position ${sourceRest + 1} on into its rest parameter '...${sourceName(sourceRest)}', but the function type it is used as has no rest parameter and passes each argument on its own. Wrap it in an arrow that takes the parameters that type declares and calls the function with them.`;
  } else if (sourceRest >= 0) {
    message = `This function's rest parameter '...${sourceName(sourceRest)}' is at position ${sourceRest + 1}, but the function type it is used as has its rest parameter '...${targetRestName}' at position ${targetRest + 1}. Wrap it in an arrow that takes the parameters that type declares, its rest parameter included, and calls the function with them.`;
  } else {
    message = `This function takes '${sourceName(targetRest)}' on its own at position ${targetRest + 1}, but the function type it is used as gathers the arguments from that position on into its rest parameter '...${targetRestName}', one list. Wrap it in an arrow that takes '...${targetRestName}' and passes its elements to the function one by one.`;
  }
  pushDiagnosticOnce(makeDiag(LoweringDiagCode.RestParameterMisaligned, message, expr), ctx);
  return true;
}

/** Pushes `diag` unless a diagnostic of its code at its position is already pushed. */
function pushDiagnosticOnce(diag: CompileDiagnostic, ctx: LowerContext): void {
  if (!ctx.diagnostics.some((d) => d.code === diag.code && d.line === diag.line && d.column === diag.column)) {
    ctx.diagnostics.push(diag);
  }
}

function lowerExpression(expr: ts.Expression, ctx: LowerContext): void {
  const irStart = ctx.ir.length;

  if (ctx.optionalChainSubstitution?.targetExpr === expr) {
    ctx.ir.push({ kind: "LoadLocal", index: ctx.optionalChainSubstitution.localIndex });
    annotateFirstNode(ctx.ir, irStart, expr, false);
    return;
  }

  if (refuseMisalignedRestParameter(expr, ctx)) {
    ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
    annotateFirstNode(ctx.ir, irStart, expr, false);
    return;
  }

  if (ts.isNumericLiteral(expr)) {
    ctx.ir.push({ kind: "PushConst", value: mkNumberValue(Number(expr.text)) });
  } else if (expr.kind === ts.SyntaxKind.TrueKeyword) {
    ctx.ir.push({ kind: "PushConst", value: TRUE_VALUE });
  } else if (expr.kind === ts.SyntaxKind.FalseKeyword) {
    ctx.ir.push({ kind: "PushConst", value: FALSE_VALUE });
  } else if (expr.kind === ts.SyntaxKind.NullKeyword) {
    ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
  } else if (ts.isStringLiteral(expr)) {
    const enumValue = tryResolveEnumValue(expr, ctx);
    ctx.ir.push({ kind: "PushConst", value: enumValue ?? mkStringValue(expr.text) });
  } else if (ts.isNoSubstitutionTemplateLiteral(expr)) {
    ctx.ir.push({ kind: "PushConst", value: mkStringValue(expr.text) });
  } else if (ts.isTemplateExpression(expr)) {
    lowerTemplateLiteral(expr, ctx);
  } else if (ts.isBinaryExpression(expr)) {
    if (isAssignmentOperator(expr.operatorToken.kind)) {
      lowerAssignment(expr, ctx);
    } else {
      lowerBinaryExpression(expr, ctx);
    }
  } else if (ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr)) {
    lowerMemberAccess(expr, ctx);
  } else if (ts.isParenthesizedExpression(expr)) {
    lowerExpression(expr.expression, ctx);
  } else if (ts.isPrefixUnaryExpression(expr)) {
    lowerPrefixUnary(expr, ctx);
  } else if (ts.isPostfixUnaryExpression(expr)) {
    lowerPostfixIncDec(expr, ctx);
  } else if (ts.isCallExpression(expr)) {
    lowerCallExpression(expr, ctx);
  } else if (ts.isIdentifier(expr)) {
    lowerIdentifier(expr, ctx);
  } else if (ts.isObjectLiteralExpression(expr)) {
    lowerObjectLiteral(expr, ctx);
  } else if (ts.isArrayLiteralExpression(expr)) {
    lowerArrayLiteral(expr, ctx);
  } else if (ts.isArrowFunction(expr)) {
    lowerClosureExpression(expr, ctx);
  } else if (ts.isFunctionExpression(expr)) {
    lowerClosureExpression(expr, ctx);
  } else if (ts.isConditionalExpression(expr)) {
    lowerConditionalExpression(expr, ctx);
  } else if (ts.isNonNullExpression(expr)) {
    lowerExpression(expr.expression, ctx);
  } else if (ts.isAsExpression(expr)) {
    lowerExpression(expr.expression, ctx);
    const view = castMemberView(expr, ctx);
    if (view) emitMemberForView(view, ctx);
  } else if (ts.isAwaitExpression(expr)) {
    lowerAwaitExpression(expr, ctx);
  } else if (expr.kind === ts.SyntaxKind.ThisKeyword) {
    if (ctx.staticClassInfo) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.ClassObjectUsageNotSupported,
          "Bare 'this' in a static method is not supported; use 'this.field' or 'this.method()' to access static members",
          expr
        )
      );
      return;
    }
    if (ctx.thisLocalIndex === undefined) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.ThisOutsideClassContext,
          "'this' can only be used inside a class constructor or method",
          expr
        )
      );
      return;
    }
    ctx.ir.push({ kind: "LoadLocal", index: ctx.thisLocalIndex });
  } else if (ts.isNewExpression(expr)) {
    lowerNewExpression(expr, ctx);
  } else {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.UnsupportedExpression, `Unsupported expression: ${ts.SyntaxKind[expr.kind]}`, expr)
    );
  }

  annotateFirstNode(ctx.ir, irStart, expr, false);
}

/**
 * Lowers a read of the name `expr`. A module-level `const` or variable is found by its declaration,
 * before a parameter, a local or a capture is found by name, so an initializer lowered at a read
 * finds the names of its module, whatever locals the reading function has.
 */
function lowerIdentifier(expr: ts.Identifier, ctx: LowerContext): void {
  if (expr.text === "undefined") {
    ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
    return;
  }

  if (expr.text === "Infinity") {
    ctx.ir.push({ kind: "PushConst", value: mkNumberValue(Number.POSITIVE_INFINITY) });
    return;
  }

  if (ctx.inlineConsts && lowerInlinedConstReference(expr, ctx)) {
    return;
  }

  const csvIdx = moduleVariableSlot(expr, ctx);
  if (csvIdx !== undefined) {
    ctx.ir.push({ kind: "LoadCallsiteVar", index: csvIdx });
    return;
  }

  const paramLocal = ctx.paramLocals.get(expr.text);
  if (paramLocal !== undefined) {
    ctx.ir.push({ kind: "LoadLocal", index: paramLocal });
    return;
  }

  if (ctx.paramsSymbol && ctx.checker.getSymbolAtLocation(expr) === ctx.paramsSymbol) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.UnsupportedPropertyAccess, "Action args must be accessed by field", expr)
    );
    ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
    return;
  }

  const localIdx = ctx.scopeStack.resolveLocal(expr.text);
  if (localIdx !== undefined) {
    refuseIfFunctionPending(expr, localIdx, ctx);
    ctx.ir.push({ kind: "LoadLocal", index: localIdx });
    return;
  }

  if (ctx.capturedVars) {
    const captureIdx = ctx.capturedVars.get(expr.text);
    if (captureIdx !== undefined) {
      ctx.ir.push({ kind: "LoadCapture", index: captureIdx });
      return;
    }
  }

  const systemBinding = resolveSystemBinding(expr, ctx);
  if (systemBinding) {
    ctx.ir.push({ kind: "LoadSystemVar", index: systemBinding.localSlot });
    return;
  }

  const functionKey = functionDeclarationKey(expr, ctx);
  if (functionKey !== undefined) {
    ctx.ir.push({ kind: "PushFunctionRef", funcName: functionKey });
    return;
  }

  const enumSymbol = resolveAliasedSymbol(ctx.checker.getSymbolAtLocation(expr), ctx.checker);
  if (enumSymbol && resolveEnumDeclaration(enumSymbol, ctx.checker)) {
    const typeId = resolveRegisteredEnumTypeIdFromSymbol(enumSymbol, ctx.services, ctx.projectNamespace, ctx.checker);
    if (typeId) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.EnumObjectUsageNotSupported,
          "Enum objects are not supported at runtime; use direct member access like Direction.Up",
          expr
        )
      );
      return;
    }
  }

  const classSymbol = resolveAliasedSymbol(ctx.checker.getSymbolAtLocation(expr), ctx.checker);
  if (classSymbol) {
    const classDecl = resolveClassDeclaration(classSymbol, ctx.checker);
    if (classDecl && ctx.classInfos.some((c) => c.node === classDecl)) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.ClassObjectUsageNotSupported,
          "Class objects are not supported as runtime values; use property access like Counter.count or new Counter()",
          expr
        )
      );
      return;
    }
  }

  // An ambient TypeRef token has no runtime binding; as a value it evaluates
  // to its canonical type name, so module consts carrying tokens lower inertly.
  const tokenName = ambientTypeTokenName(expr, ctx.checker);
  if (tokenName !== undefined) {
    ctx.ir.push({ kind: "PushConst", value: mkStringValue(tokenName) });
    return;
  }

  ctx.diagnostics.push(makeDiag(LoweringDiagCode.UndefinedVariable, `Undefined variable: ${expr.text}`, expr));
}

/**
 * Warns at `node` that the value of `call`, an async host call of `fnName`, is dropped,
 * where an `await` in front of `call` would compile.
 */
function warnUnawaited(fnName: string, call: ts.CallExpression, node: ts.Expression, ctx: LowerContext): void {
  const isInAsyncFunction = (call.flags & ts.NodeFlags.AwaitContext) !== 0;
  if (!isInAsyncFunction || ctx.nonSuspendableContext !== undefined) return;
  ctx.diagnostics.push(
    makeDiag(
      LoweringDiagCode.UnawaitedAsyncCall,
      `The result of async action \`${fnName}\` is discarded. Add \`await\` to wait for it to complete.`,
      node,
      "warning"
    )
  );
}

/**
 * Lowers `expr`, whose suspension {@link emitAsyncHostCall} emits with the call. Refuses it
 * with `AwaitOnNonAsyncHostCall` where its operand is no async host call.
 */
function lowerAwaitExpression(expr: ts.AwaitExpression, ctx: LowerContext): void {
  lowerExpression(expr.expression, ctx);
  if (ctx.servedAwait === expr) return;
  ctx.diagnostics.push(
    makeDiag(LoweringDiagCode.AwaitOnNonAsyncHostCall, "`await` is only supported on async host function calls", expr)
  );
}

function lowerNewMapExpression(expr: ts.NewExpression, ctx: LowerContext): void {
  const exprType = ctx.checker.getTypeAtLocation(expr);
  const mapTypeId = resolveMapTypeId(exprType, ctx);
  if (!mapTypeId) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.MapConstructorUnresolvableType,
        "Cannot determine map type for `new Map()` expression",
        expr
      )
    );
    return;
  }

  const args = expr.arguments ?? [];

  if (args.length === 0) {
    ctx.ir.push({ kind: "MapNew", typeId: mapTypeId });
    return;
  }

  if (args.length > 1) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.MapConstructorTooManyArgs, "`new Map()` accepts at most 1 argument", expr)
    );
    return;
  }

  const arg = args[0];
  if (!ts.isArrayLiteralExpression(arg)) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.MapConstructorBadArgument,
        "`new Map()` argument must be an array literal of [key, value] tuples",
        arg
      )
    );
    return;
  }

  ctx.ir.push({ kind: "MapNew", typeId: mapTypeId });

  for (const element of arg.elements) {
    if (!ts.isArrayLiteralExpression(element) || element.elements.length !== 2) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.MapConstructorBadArgument,
          "Each entry in `new Map(...)` must be a [key, value] tuple",
          element
        )
      );
      return;
    }
    lowerExpression(element.elements[0], ctx);
    lowerStoredValue(element.elements[1], ctx);
    ctx.ir.push({ kind: "MapSet" });
  }
}

function lowerNewExpression(expr: ts.NewExpression, ctx: LowerContext): void {
  if (!ts.isIdentifier(expr.expression)) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.NewExpressionNotIdentifier,
        "new expression target must be an identifier",
        expr.expression
      )
    );
    return;
  }

  const className = expr.expression.text;
  const classSymbol = resolveAliasedSymbol(ctx.checker.getSymbolAtLocation(expr.expression), ctx.checker);

  if (className === "Map" && !(classSymbol?.getDeclarations() ?? []).every(isUserSourceDecl)) {
    lowerNewMapExpression(expr, ctx);
    return;
  }

  const classDecl = classSymbol && resolveClassDeclaration(classSymbol, ctx.checker);
  const ci = classDecl && ctx.classInfos.find((c) => c.node === classDecl);
  if (!ci) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.NewExpressionUnknownClass, `Unknown class '${className}'`, expr.expression)
    );
    return;
  }

  const argc = lowerCallArgumentsWithTargetTypes(expr, ctx);
  ctx.ir.push({ kind: "Call", funcIndex: ci.constructorFuncId, argc });
}

function lowerCallExpression(expr: ts.CallExpression, ctx: LowerContext): void {
  if (ts.isOptionalChain(expr)) {
    lowerOptionalChainCall(expr, ctx);
    return;
  }
  lowerCallExpressionCore(expr, ctx);
}

function lowerOptionalChainCall(expr: ts.CallExpression, ctx: LowerContext): void {
  if (expr.questionDotToken) {
    const callee = skipParenthesesAndNonNull(expr.expression);
    if (
      ts.isPropertyAccessExpression(callee) &&
      refuseBuiltinMethodCall(expr, callee.expression, callee.name.text, ctx, "optionalCall")
    ) {
      return;
    }
    if (
      ts.isElementAccessExpression(callee) &&
      ts.isStringLiteralLike(callee.argumentExpression) &&
      refuseBuiltinMethodCall(expr, callee.expression, callee.argumentExpression.text, ctx, "optionalElementAccess")
    ) {
      return;
    }
    const isEvaluated = ctx.optionalChainSubstitution?.targetExpr === expr.expression;
    if (!isEvaluated && lowerMethodCallOnValue(expr, ctx)) return;
    const hasObject = lowerCallee(expr.expression, ctx);
    const { endLabel } = emitNilGuard(ctx, hasObject ? 1 : 0);
    emitFunctionValueCall(expr, hasObject, ctx);
    ctx.ir.push({ kind: "Label", labelId: endLabel });
    return;
  }

  const root = findOptionalChainRoot(expr.expression);
  if (!root) {
    lowerCallExpressionCore(expr, ctx);
    return;
  }

  const guardExpr = root.expression;
  const tempLocal = ctx.scopeStack.allocLocal();
  const keepLabel = allocLabel(ctx);
  const endLabel = allocLabel(ctx);

  // The guard of `o.f?.(...)` is a callee, whose object the call takes.
  let objectLocal: number | undefined;
  if (ts.isCallExpression(root)) {
    const hasObject = lowerCallee(guardExpr, ctx);
    ctx.ir.push({ kind: "StoreLocal", index: tempLocal });
    if (hasObject) {
      objectLocal = ctx.scopeStack.allocLocal();
      ctx.ir.push({ kind: "StoreLocal", index: objectLocal });
    }
  } else {
    lowerExpression(guardExpr, ctx);
    ctx.ir.push({ kind: "StoreLocal", index: tempLocal });
  }
  ctx.ir.push({ kind: "LoadLocal", index: tempLocal });
  ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Nil });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: keepLabel });
  ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
  ctx.ir.push({ kind: "Jump", labelId: endLabel });
  ctx.ir.push({ kind: "Label", labelId: keepLabel });

  const savedSub = ctx.optionalChainSubstitution;
  ctx.optionalChainSubstitution = { targetExpr: guardExpr, localIndex: tempLocal, objectIndex: objectLocal };
  lowerCallExpressionCore(expr, ctx);
  ctx.optionalChainSubstitution = savedSub;

  ctx.ir.push({ kind: "Label", labelId: endLabel });
}

/** Resolve a declared output type name to a registry {@link TypeId}, matching the registration-side resolution. */
function resolveOutputTypeId(typeName: string, services: BrainServices): TypeId | undefined {
  const types = services.runtime.types;
  if (types.get(typeName)) return typeName;
  return types.resolveByName(typeName);
}

/**
 * Lower a `setOutput(ctx, name, value)` intrinsic call. Resolves `name` against
 * the enclosing sensor's declared outputs to form the backing rule-variable key
 * (see {@link mkOutputVarKey}), then emits a RuleContextSetVariable host call:
 * arg slot 0 is the ignored receiver, slot 1 the constant key, slot 2 the value.
 * Leaves the call's nil result on the stack (the expression statement pops it).
 */
function lowerSetOutputCall(expr: ts.CallExpression, ctx: LowerContext): void {
  if (expr.arguments.length !== 3) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.SetOutputWrongArgCount,
        "`setOutput` requires exactly three arguments: (ctx, name, value).",
        expr
      )
    );
    ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
    return;
  }

  const nameArg = expr.arguments[1];
  if (!ts.isStringLiteral(nameArg)) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.SetOutputNameNotStringLiteral, "`setOutput` name must be a string literal.", nameArg)
    );
    ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
    return;
  }

  const outputName = nameArg.text;
  if (ctx.sensorOutputs === undefined) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.SetOutputOutsideSensor,
        "`setOutput` is only valid inside a sensor `onExecute` that declares `outputs`.",
        expr
      )
    );
    ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
    return;
  }

  const typeId = ctx.sensorOutputs.get(outputName);
  if (typeId === undefined) {
    // A declared output whose type did not resolve is already reported at its
    // declaration; only a genuinely undeclared name is flagged here.
    if (!ctx.sensorOutputNames?.has(outputName)) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.SetOutputUnknownOutput,
          `\`setOutput\` names output \`${outputName}\`, which is not declared in this sensor's \`outputs\`.`,
          nameArg
        )
      );
    }
    ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
    return;
  }

  ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
  ctx.ir.push({
    kind: "PushConst",
    value: mkStringValue(mkOutputVarKey(typeId, scopedOutputName(ctx.projectNamespace, outputName))),
  });
  const valueExpr = expr.arguments[2];
  lowerExpression(valueExpr, ctx);
  coerceSetOutputValue(valueExpr, typeId, outputName, ctx);
  emitHandOver(typeId, valueExpr, ctx);
  ctx.ir.push({ kind: "HostCall", fnName: "RuleContext.setVariable", argc: 3 });
}

/**
 * Coerce the just-lowered `setOutput` value (on top of the operand stack) to the
 * output's declared type. A value already of the declared type, or `nil` (clearing
 * an output), passes through unchanged; a single-step-convertible value is
 * converted; any other type is diagnosed and the value left as lowered.
 */
function coerceSetOutputValue(
  valueExpr: ts.Expression,
  declaredTypeId: TypeId,
  outputName: string,
  ctx: LowerContext
): void {
  const valueTypeId = resolveExpressionTypeId(valueExpr, ctx);
  if (valueTypeId === undefined || valueTypeId === declaredTypeId || valueTypeId === CoreTypeIds.Nil) {
    return;
  }
  const conversion = resolveSingleStepConversion(valueTypeId, declaredTypeId, ctx.services);
  if (conversion) {
    emitSingleStepConversion(conversion, ctx);
    return;
  }
  ctx.diagnostics.push(
    makeDiag(
      LoweringDiagCode.SetOutputValueTypeMismatch,
      `\`setOutput\` value of type \`${valueTypeId}\` does not match output \`${outputName}\`'s declared type \`${declaredTypeId}\`.`,
      valueExpr
    )
  );
}

function lowerCallExpressionCore(expr: ts.CallExpression, ctx: LowerContext): void {
  if (ts.isIdentifier(expr.expression) && expr.expression.text === "setOutput") {
    lowerSetOutputCall(expr, ctx);
    return;
  }

  if (ts.isIdentifier(expr.expression)) {
    const structDef = resolveStructTypeFactory(expr.expression, ctx);
    if (structDef) {
      lowerStructFactoryCall(expr, structDef, ctx);
      return;
    }
  }

  if (ts.isIdentifier(expr.expression)) {
    const key = functionDeclarationKey(expr.expression, ctx);
    const funcId = key === undefined ? undefined : ctx.functionTable.get(key);
    if (funcId !== undefined) {
      const argc = lowerCallArgumentsWithTargetTypes(expr, ctx);
      ctx.ir.push({ kind: "Call", funcIndex: funcId, argc });
      return;
    }
  }

  // `(x.m)()` and `x.m!()` call the method as `x.m()` does; a built-in receiver
  // is lowered through the same lowerers.
  const unwrappedCallee = skipParenthesesAndNonNull(expr.expression);
  const propCallee = ts.isPropertyAccessExpression(expr.expression)
    ? expr.expression
    : ts.isPropertyAccessExpression(unwrappedCallee) && builtinReceiverTypeText(unwrappedCallee.expression, ctx)
      ? unwrappedCallee
      : undefined;
  if (propCallee) {
    if (lowerPromiseMethodCall(expr, propCallee, ctx)) {
      return;
    }
    if (lowerArrayFromCall(expr, propCallee, ctx)) {
      return;
    }
    if (lowerArrayIsArrayCall(expr, propCallee, ctx)) {
      return;
    }
    if (lowerBufferIsBufferCall(expr, propCallee, ctx)) {
      return;
    }
    if (lowerBufferConstructorCall(expr, propCallee, ctx)) {
      return;
    }
    if (lowerMathCall(expr, propCallee, ctx)) {
      return;
    }
    if (lowerValueMethodCall(expr, propCallee, ctx)) {
      return;
    }
    if (lowerStringMethodCall(expr, propCallee, ctx)) {
      return;
    }
    if (lowerBufferMethodCall(expr, propCallee, ctx)) {
      return;
    }
    if (lowerThisStaticMethodCall(expr, propCallee, ctx)) {
      return;
    }
    if (lowerStaticMethodCall(expr, propCallee, ctx)) {
      return;
    }
    const calleeMember = classifyMemberAccess(propCallee, ctx);
    if (calleeMember.kind === "structField" && calleeMember.system !== undefined) {
      const hasObject = lowerCallee(expr.expression, ctx);
      emitFunctionValueCall(expr, hasObject, ctx);
      return;
    }
    if (lowerMethodCallOnValue(expr, ctx)) {
      return;
    }
    if (lowerHostMethodCall(expr, propCallee, ctx)) {
      return;
    }
    if (lowerListMethodCall(expr, propCallee, ctx)) {
      return;
    }
    if (lowerMapMethodCall(expr, propCallee, ctx)) {
      return;
    }
    if (refuseBuiltinMethodCall(expr, propCallee.expression, propCallee.name.text, ctx)) {
      return;
    }
  }

  if (
    ts.isElementAccessExpression(unwrappedCallee) &&
    ts.isStringLiteralLike(unwrappedCallee.argumentExpression) &&
    refuseBuiltinMethodCall(
      expr,
      unwrappedCallee.expression,
      unwrappedCallee.argumentExpression.text,
      ctx,
      "elementAccess"
    )
  ) {
    return;
  }

  if (!propCallee && lowerMethodCallOnValue(expr, ctx)) {
    return;
  }

  const calleeSym = ctx.checker.getSymbolAtLocation(expr.expression);
  // In a `?.` chain the callee's type also holds the `undefined` the chain can end in.
  const calleeType = ctx.checker.getNonNullableType(ctx.checker.getTypeAtLocation(expr.expression));
  if (calleeType.getCallSignatures().length > 0 || (calleeSym && calleeSym.flags & ts.SymbolFlags.Function)) {
    const irLenBefore = ctx.ir.length;
    const hasObject = lowerCallee(expr.expression, ctx);
    if (ctx.ir.length === irLenBefore) {
      return;
    }
    emitFunctionValueCall(expr, hasObject, ctx);
    return;
  }

  ctx.diagnostics.push(makeDiag(LoweringDiagCode.UnsupportedFunctionCall, "Unsupported function call", expr));
}

/**
 * Pushes the function value `callee` gives. Where `callee`, also behind `( )`, `!`
 * or `as`, is a member read from an object value, the object is pushed beneath it
 * and the result is true: the call passes it to a function that takes a receiver.
 */
function lowerCallee(callee: ts.Expression, ctx: LowerContext): boolean {
  const evaluated = ctx.optionalChainSubstitution;
  if (evaluated?.targetExpr === callee) {
    if (evaluated.objectIndex !== undefined) ctx.ir.push({ kind: "LoadLocal", index: evaluated.objectIndex });
    ctx.ir.push({ kind: "LoadLocal", index: evaluated.localIndex });
    return evaluated.objectIndex !== undefined;
  }
  const access = unwrapTransparentExpression(callee);
  if (!ts.isPropertyAccessExpression(access) && !ts.isElementAccessExpression(access)) {
    lowerExpression(callee, ctx);
    return false;
  }
  if (refuseMisalignedRestParameter(callee, ctx) || refuseMisalignedRestParameter(access, ctx)) {
    ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
    return false;
  }
  const irStart = ctx.ir.length;
  let hasObject = false;
  lowerMemberAccess(access, ctx, () => {
    ctx.ir.push({ kind: "Dup" });
    hasObject = true;
  });
  annotateFirstNode(ctx.ir, irStart, access, false);
  return hasObject;
}

/**
 * Lowers the arguments of `call` and the call of the function value on top of the
 * stack, with the object beneath it, when `hasObject`, as the receiver. The
 * function value's own parameter count is not known here: the call drops surplus
 * arguments and passes nothing for missing ones.
 */
function emitFunctionValueCall(call: ts.CallExpression, hasObject: boolean, ctx: LowerContext): void {
  if (hasObject) ctx.ir.push({ kind: "Swap" });
  const argc = lowerCallArgumentsWithTargetTypes(call, ctx);
  ctx.ir.push({ kind: hasObject ? "CallMemberArgs" : "CallIndirectArgs", argc });
}

function lowerThisStaticMethodCall(
  expr: ts.CallExpression,
  propAccess: ts.PropertyAccessExpression,
  ctx: LowerContext
): boolean {
  const thisStatic = resolveThisStaticAccess(propAccess.expression, propAccess.name.text, ctx);
  if (!thisStatic) return false;

  if (thisStatic.kind === "method") {
    const argc = lowerCallArgumentsWithTargetTypes(expr, ctx);
    ctx.ir.push({ kind: "Call", funcIndex: thisStatic.funcId, argc });
    return true;
  }

  if (thisStatic.kind === "field") {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.UnsupportedFunctionCall,
        `'this.${propAccess.name.text}' is a static field, not a method`,
        expr
      )
    );
    return true;
  }

  if (thisStatic.kind === "no-such-member") {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.NoSuchStaticMember,
        `No static member '${propAccess.name.text}' exists on class '${ctx.staticClassInfo!.name}'`,
        expr
      )
    );
    return true;
  }

  return false;
}

function lowerStaticMethodCall(
  expr: ts.CallExpression,
  propAccess: ts.PropertyAccessExpression,
  ctx: LowerContext
): boolean {
  const staticAccess = resolveStaticMemberAccess(propAccess.expression, propAccess.name.text, ctx);
  if (!staticAccess) return false;

  if (staticAccess.kind === "method") {
    const argc = lowerCallArgumentsWithTargetTypes(expr, ctx);
    ctx.ir.push({ kind: "Call", funcIndex: staticAccess.funcId, argc });
    return true;
  }

  if (staticAccess.kind === "field") {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.UnsupportedFunctionCall,
        `'${(propAccess.expression as ts.Identifier).text}.${propAccess.name.text}' is a static field, not a method`,
        expr
      )
    );
    return true;
  }

  if (staticAccess.kind === "no-such-member") {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.NoSuchStaticMember,
        `No static member '${propAccess.name.text}' exists on class '${(propAccess.expression as ts.Identifier).text}'`,
        expr
      )
    );
    return true;
  }

  return false;
}

/**
 * Rejects a method call whose receiver is an async result (a `Promise` or
 * `PromiseLike`), reporting `UnsupportedAsyncResultMethod` at `expr`. Returns
 * true and pushes a nil placeholder when it handles the call; false when the
 * receiver is not an async result.
 */
function lowerPromiseMethodCall(
  expr: ts.CallExpression,
  propAccess: ts.PropertyAccessExpression,
  ctx: LowerContext
): boolean {
  const receiverType = ctx.checker.getTypeAtLocation(propAccess.expression);
  const sym = receiverType.aliasSymbol ?? receiverType.getSymbol();
  const typeName = sym?.getName();
  if (typeName !== "Promise" && typeName !== "PromiseLike") return false;

  ctx.diagnostics.push(
    makeDiag(
      LoweringDiagCode.UnsupportedAsyncResultMethod,
      `\`.${propAccess.name.text}()\` is not supported on an async result. Use \`await\` to obtain the resolved value.`,
      expr
    )
  );
  ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
  return true;
}

/**
 * Resolve an identifier to the registered struct type of its `StructType({...})`
 * declaration (following import aliases), or undefined when the identifier is
 * not a StructType binding or its type is not registered.
 */
function resolveStructTypeFactory(idNode: ts.Identifier, ctx: LowerContext): StructTypeDef | undefined {
  let sym = ctx.checker.getSymbolAtLocation(idNode);
  if (!sym) return undefined;
  if (sym.flags & ts.SymbolFlags.Alias) {
    sym = ctx.checker.getAliasedSymbol(sym);
  }
  const decls = sym.getDeclarations();
  const decl = decls && decls.length > 0 ? decls[0] : undefined;
  if (!decl || !ts.isVariableDeclaration(decl) || !ts.isIdentifier(decl.name)) return undefined;
  if (!structTypeConfigObject(decl.initializer)) return undefined;

  const identity = qualifiedDeclarationName(ctx.projectNamespace, decl.getSourceFile().fileName, decl.name.text);
  const typeId = ctx.services.runtime.types.resolveByName(identity);
  if (typeId === undefined) return undefined;
  const typeDef = ctx.services.runtime.types.get(typeId);
  if (!typeDef || typeDef.coreType !== NativeType.Struct) return undefined;
  return typeDef as StructTypeDef;
}

/**
 * Lower a struct factory call `Position({...})`: an object-literal argument
 * constructs the instance directly; any other struct-typed argument passes
 * through.
 */
function lowerStructFactoryCall(expr: ts.CallExpression, structDef: StructTypeDef, ctx: LowerContext): void {
  const arg = expr.arguments.length === 1 ? expr.arguments[0] : undefined;
  if (!arg) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.UnsupportedFunctionCall,
        `\`${structDef.name}\` construction takes exactly one argument (the field values).`,
        expr
      )
    );
    ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
    return;
  }
  if (ts.isObjectLiteralExpression(arg)) {
    lowerObjectLiteralAsStruct(arg, structDef, ctx);
    return;
  }
  lowerExpression(arg, ctx);
}

/** Resolve an identifier to its System binding (following import aliases), or undefined. */
function resolveSystemBinding(idNode: ts.Identifier, ctx: LowerContext): SystemBinding | undefined {
  if (!ctx.systemBindings) return undefined;
  let sym = ctx.checker.getSymbolAtLocation(idNode);
  if (!sym) return undefined;
  if (sym.flags & ts.SymbolFlags.Alias) {
    sym = ctx.checker.getAliasedSymbol(sym);
  }
  return ctx.systemBindings.get(sym);
}

/**
 * When `id` names a `const` of {@link LowerContext.inlineConsts}, lowers the
 * const's initializer at the reference, converted to the const's declared type,
 * and returns true. A cyclic `const` reference reached this way pushes
 * {@link LoweringDiagCode.SystemModuleReferenceNotCarryable} and emits a nil.
 * Returns false when `id` names anything else.
 */
function lowerInlinedConstReference(id: ts.Identifier, ctx: LowerContext): boolean {
  const inlineConsts = ctx.inlineConsts;
  if (!inlineConsts || inlineConsts.size === 0) return false;
  let sym = ctx.checker.getSymbolAtLocation(id);
  if (!sym) return false;
  if (sym.flags & ts.SymbolFlags.Alias) {
    sym = ctx.checker.getAliasedSymbol(sym);
  }
  const initializer = inlineConsts.get(sym);
  if (!initializer) return false;

  const inlining = ctx.inliningConsts ?? new Set<ts.Symbol>();
  if (inlining.has(sym)) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.SystemModuleReferenceNotCarryable,
        `A System body references '${id.text}', a module-level \`const\` whose initializer refers back to itself; a cyclic \`const\` cannot be inlined into a System body.`,
        id
      )
    );
    ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
    return true;
  }
  inlining.add(sym);
  const prevInlining = ctx.inliningConsts;
  ctx.inliningConsts = inlining;
  const decl = initializer.parent;
  const typeId = ts.isVariableDeclaration(decl) ? resolveVariableDeclarationTargetTypeId(decl, ctx) : undefined;
  lowerExpressionWithExpectedType(initializer, typeId, `variable initializer for '${id.text}'`, initializer, ctx);
  ctx.inliningConsts = prevInlining;
  inlining.delete(sym);
  return true;
}

/** The declaration of instance method `name` of `ci` that has the body, the last of its overloads. */
function methodDeclaration(ci: ClassInfo, name: string): ts.MethodDeclaration {
  const declarations = ci.node.members.filter(
    (m): m is ts.MethodDeclaration =>
      ts.isMethodDeclaration(m) && !hasStaticModifier(m) && ts.isIdentifier(m.name) && m.name.text === name
  );
  return declarations[declarations.length - 1];
}

/** The list type of the rest parameter `param`, a list of any value where its own does not resolve. */
function restListTypeId(param: ts.ParameterDeclaration, ctx: LowerContext): TypeId {
  return (
    resolveListTypeId(ctx.checker.getTypeAtLocation(param), ctx) ??
    ctx.services.runtime.types.instantiate("List", List.from([CoreTypeIds.Any]))
  );
}

/**
 * Turns the `pushed` arguments on top of the stack, lowered for the signature
 * `call` resolves to, into the ones `method` takes: nothing for a parameter given
 * no argument, a surplus argument dropped, and the rest list gathered or taken
 * apart where the two have their rest parameter at different positions.
 * `splitSpread` is the local of a spread list whose first elements fill parameters
 * before the call's rest one: how many it fills is known only when the program runs.
 */
function emitAdaptArguments(
  call: ts.CallExpression,
  pushed: number,
  splitSpread: number | undefined,
  method: ts.MethodDeclaration,
  ctx: LowerContext
): void {
  const { parameters } = method;
  const rest = parameters[parameters.length - 1]?.dotDotDotToken ? parameters.length - 1 : -1;
  const signature = ctx.checker.getResolvedSignature(call);
  const callRest = signature ? restParameterIndex(signature) : -1;
  const hasList = callRest >= 0 && pushed > callRest;
  if (hasList && rest === callRest) return;

  const spill = (): number => {
    const index = ctx.scopeStack.allocLocal();
    ctx.ir.push({ kind: "StoreLocal", index });
    return index;
  };
  const list = hasList ? spill() : undefined;
  const single = hasList ? callRest : pushed;
  const wanted = rest >= 0 ? rest : parameters.length;
  // A value pushed for a parameter the call leaves out is no argument to gather,
  // and those a split spread filled are gathered from its list.
  const written = call.arguments.length - (splitSpread === undefined ? 0 : 1);
  const given = Math.min(single, written);
  const gathered: number[] = [];
  for (let count = single; count > wanted; count--) {
    if (rest >= 0 && count <= given) gathered.unshift(spill());
    else ctx.ir.push({ kind: "Pop" });
  }
  let taken = 0;
  for (let count = single; count < wanted; count++) {
    if (list === undefined) {
      ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
      continue;
    }
    // An index past the end of the list reads nothing.
    ctx.ir.push({ kind: "LoadLocal", index: list });
    ctx.ir.push({ kind: "PushConst", value: mkNumberValue(taken++) });
    ctx.ir.push({ kind: "ListGet" });
  }
  if (rest < 0) return;

  ctx.ir.push({ kind: "ListNew", typeId: restListTypeId(parameters[rest], ctx) });
  for (const index of gathered) {
    ctx.ir.push({ kind: "LoadLocal", index });
    ctx.ir.push({ kind: "ListPush" });
  }
  const isSplit = splitSpread !== undefined && wanted < single;
  const source = isSplit ? splitSpread : list;
  if (source === undefined) return;
  const restLocal = spill();
  emitPushListElementsFrom(source, isSplit ? Math.max(0, wanted - written) : taken, restLocal, ctx, call);
  ctx.ir.push({ kind: "LoadLocal", index: restLocal });
}

/**
 * Lowers a call of a method of a class of the program or, beside a class with an
 * accessor of its name, of a host struct: calls the function the receiver's
 * accessor or field gives, else the method of its own class, else the host method
 * of its static type. With none of these it faults, and `callee?.()` gives nothing.
 * A receiver that is nothing gives nothing before any key or argument runs, but is
 * passed to a host method. Returns false, with nothing emitted, for any other
 * member, an accessor that cannot be read, and a host method that is unregistered or
 * not written `o.k(...)`.
 */
function lowerMethodCallOnValue(expr: ts.CallExpression, ctx: LowerContext): boolean {
  const callee = unwrapTransparentExpression(expr.expression);
  if (!ts.isPropertyAccessExpression(callee) && !ts.isElementAccessExpression(callee)) return false;
  const name = memberName(callee, ctx);
  const member = classifyMemberAccess(callee, ctx);
  const { accessors, methods } = declaringClassesOf(member);
  const found = methods ?? (member.kind === "noSuchField" ? accessors : undefined);
  if (name === undefined || found === undefined) return false;
  if (member.kind === "accessor" && !isReadable(member, name)) return false;

  let hostFnName: string | undefined;
  let isAsyncHost = false;
  if (member.kind === "noSuchField" && !classOfTypeId(member.structDef.typeId, ctx)) {
    hostFnName = hostMethodFnName(member.structDef, name);
    const hostFn = hostFnName === undefined ? undefined : ctx.services.runtime.functions.get(hostFnName);
    if (!hostFn || expr.expression !== callee || !ts.isPropertyAccessExpression(callee) || expr.questionDotToken) {
      return false;
    }
    isAsyncHost = hostFn.isAsync;
  }

  const endLabel = allocLabel(ctx);
  const object = ctx.scopeStack.allocLocal();
  const func = ctx.scopeStack.allocLocal();
  const load = (index: number) => ctx.ir.push({ kind: "LoadLocal", index });
  const emitNilTest = (index: number) => {
    load(index);
    ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Nil });
  };
  const emitGiveNothing = () => {
    ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
    ctx.ir.push({ kind: "Jump", labelId: endLabel });
  };

  lowerExpression(callee.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: object });
  if (!found.certain && hostFnName === undefined) {
    const presentLabel = allocLabel(ctx);
    emitNilTest(object);
    ctx.ir.push({ kind: "JumpIfFalse", labelId: presentLabel });
    emitGiveNothing();
    ctx.ir.push({ kind: "Label", labelId: presentLabel });
  }

  // A key that is not certain can hold the name of another method than its type's.
  const key = nonLiteralKey(callee);
  let heldName: number | undefined;
  let names: readonly string[] = [name];
  if (key && !isCertainKey(key, name, ctx)) {
    heldName = ctx.scopeStack.allocLocal();
    lowerExpression(key, ctx);
    emitKeyToName(key, ctx);
    ctx.ir.push({ kind: "StoreLocal", index: heldName });
    names = declaredNamesOfKey(key, name, ctx) ?? [
      ...new Set(ctx.classInfos.flatMap((ci) => [...ci.methodFuncIds.keys()])),
    ];
  } else {
    lowerUnusedKey(callee, ctx);
  }
  const candidates = found.certain ? found.classes : [...new Set([...(methods?.classes ?? []), ...ctx.classInfos])];
  // Emits `onMethod`, which ends in a jump, for each method the call may reach,
  // behind the tests of the name and the class that select it.
  const emitForMethod = (onMethod: (ci: ClassInfo, method: string) => void) => {
    for (const method of names) {
      for (const ci of candidates.filter((c) => c.methodFuncIds.has(method))) {
        const skipLabels: number[] = [];
        if (heldName !== undefined) skipLabels.push(emitSkipUnlessName(heldName, method, ctx));
        if (!found.certain) skipLabels.push(emitSkipUnlessInstance(object, ci, ctx));
        onMethod(ci, method);
        for (const labelId of skipLabels) ctx.ir.push({ kind: "Label", labelId });
      }
    }
  };

  load(object);
  emitGetNamed(heldName !== undefined ? { kind: "local", index: heldName } : { kind: "name", name, accessors }, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: func });
  if (expr.questionDotToken) {
    const callLabel = allocLabel(ctx);
    emitNilTest(func);
    ctx.ir.push({ kind: "JumpIfFalse", labelId: callLabel });
    emitForMethod(() => ctx.ir.push({ kind: "Jump", labelId: callLabel }));
    emitGiveNothing();
    ctx.ir.push({ kind: "Label", labelId: callLabel });
  }

  load(object);
  let splitSpread: number | undefined;
  const omitted = hostFnName === undefined ? "pad" : "leave";
  const pushed = lowerCallArgumentsWithTargetTypes(expr, ctx, omitted, (list) => {
    splitSpread = list;
  });
  const functionLabel = allocLabel(ctx);
  emitNilTest(func);
  ctx.ir.push({ kind: "JumpIfFalse", labelId: functionLabel });
  emitForMethod((ci, method) => {
    const declaration = methodDeclaration(ci, method);
    emitAdaptArguments(expr, pushed, splitSpread, declaration, ctx);
    const argc = declaration.parameters.length + 1;
    ctx.ir.push({ kind: "Call", funcIndex: ci.methodFuncIds.get(method)!, argc });
    ctx.ir.push({ kind: "Jump", labelId: endLabel });
  });
  if (hostFnName !== undefined) {
    // An accessor of the receiver's own class is the member, though it gives nothing.
    if (accessors) {
      emitByClass(
        object,
        accessors,
        () => ctx.ir.push({ kind: "Jump", labelId: functionLabel }),
        () => {},
        ctx
      );
    }
    if (member.kind === "noSuchField")
      emitHandOverToMethod(member.structDef, name, callee.expression, expr, pushed, ctx);
    if (isAsyncHost) {
      emitAsyncHostCall(ctx, expr, hostFnName, pushed + 1);
    } else {
      ctx.ir.push({ kind: "HostCall", fnName: hostFnName, argc: pushed + 1 });
    }
    ctx.ir.push({ kind: "Jump", labelId: endLabel });
  }
  // `func` goes beneath the receiver and the arguments; the arguments wait in spill
  // locals meanwhile. The call faults where `func` holds nothing.
  ctx.ir.push({ kind: "Label", labelId: functionLabel });
  for (let i = pushed - 1; i >= 0; i--) ctx.ir.push({ kind: "StoreLocal", index: spillLocal(i, ctx) });
  load(func);
  ctx.ir.push({ kind: "Swap" });
  for (let i = 0; i < pushed; i++) load(spillLocal(i, ctx));
  ctx.ir.push({ kind: "CallMemberArgs", argc: pushed });
  ctx.ir.push({ kind: "Label", labelId: endLabel });
  return true;
}

/** The spill locals of each function being lowered, by position, under its scope stack; see {@link spillLocal}. */
const spillLocalsOf = new WeakMap<LowerContext["scopeStack"], number[]>();

/**
 * The local of the function being lowered that holds the value at `position` while a
 * sequence takes values off the stack to put another beneath them. A function has one
 * such local for each position, whatever the number of sequences that use it: no user
 * code runs between a store to one and the load that follows.
 */
function spillLocal(position: number, ctx: LowerContext): number {
  let locals = spillLocalsOf.get(ctx.scopeStack);
  if (!locals) {
    locals = [];
    spillLocalsOf.set(ctx.scopeStack, locals);
  }
  locals[position] ??= ctx.scopeStack.allocLocal();
  return locals[position];
}

/** Name of the host function of method `name` that struct type `structDef` declares; undefined when it declares none. */
function hostMethodFnName(structDef: StructTypeDef, name: string): string | undefined {
  return structDef.methods?.find((method) => method.name === name) ? `${structDef.name}.${name}` : undefined;
}

/** Lowers a call of a host method the static type of the receiver declares. Returns false for any other call. */
function lowerHostMethodCall(
  expr: ts.CallExpression,
  propAccess: ts.PropertyAccessExpression,
  ctx: LowerContext
): boolean {
  const receiverType = ctx.checker.getTypeAtLocation(propAccess.expression);
  const structDef = resolveStructType(receiverType, ctx.services, ctx.projectNamespace, ctx.checker);
  const fnName = structDef && hostMethodFnName(structDef, propAccess.name.text);
  if (fnName === undefined) return false;

  const fnEntry = ctx.services.runtime.functions.get(fnName);
  if (!fnEntry) {
    const method = `${ctx.checker.typeToString(receiverType)}.${propAccess.name.text}`;
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.UnknownStructMethod, `Unknown struct method: '${method}'`, propAccess)
    );
    return true;
  }

  lowerExpression(propAccess.expression, ctx);
  const argc = lowerCallArgumentsWithTargetTypes(expr, ctx, "leave") + 1;
  emitHandOverToMethod(structDef!, propAccess.name.text, propAccess.expression, expr, argc - 1, ctx);
  if (fnEntry.isAsync) {
    emitAsyncHostCall(ctx, expr, fnName, argc);
  } else {
    ctx.ir.push({ kind: "HostCall", fnName, argc });
  }
  return true;
}

/** `expr` with every `( )`, `!` and `as` around it. The parent of the result takes the value of `expr`. */
function withTransparentWrappers(expr: ts.Expression): ts.Expression {
  let outer = expr;
  for (;;) {
    const { parent } = outer;
    if (!ts.isParenthesizedExpression(parent) && !ts.isAsExpression(parent) && !ts.isNonNullExpression(parent)) {
      return outer;
    }
    outer = parent;
  }
}

/**
 * True when the program drops the value of `expr`, by the place `expr` stands in, past
 * any `( )`, `!` or `as`: a whole statement; the initializer or the incrementor of a
 * `for`; the body of an arrow without braces whose contextual type returns `void`, but for
 * an arrow assigned by an assignment whose own value is used; and the right operand of
 * `&&`, `||` or `??`, or a branch of `?:`, whose own value is dropped.
 */
function isValueDropped(expr: ts.Expression, ctx: LowerContext): boolean {
  const outer = withTransparentWrappers(expr);
  const place = outer.parent;
  if (ts.isExpressionStatement(place)) return true;
  if (ts.isForStatement(place)) return place.initializer === outer || place.incrementor === outer;
  if (ts.isConditionalExpression(place)) return place.condition !== outer && isValueDropped(place, ctx);
  if (ts.isBinaryExpression(place)) {
    const operator = place.operatorToken.kind;
    const isShortCircuit =
      operator === ts.SyntaxKind.AmpersandAmpersandToken ||
      operator === ts.SyntaxKind.BarBarToken ||
      operator === ts.SyntaxKind.QuestionQuestionToken;
    return isShortCircuit && place.right === outer && isValueDropped(place, ctx);
  }
  if (ts.isArrowFunction(place)) {
    const holder = withTransparentWrappers(place).parent;
    if (ts.isBinaryExpression(holder) && isAssignmentOperator(holder.operatorToken.kind)) {
      // The value of the assignment is the arrow under its own type, which returns the promise.
      if (!isValueDropped(holder, ctx)) return false;
    }
    const expected = ctx.checker.getContextualType(place);
    const signatures = expected ? ctx.checker.getNonNullableType(expected).getCallSignatures() : [];
    return signatures.length > 0 && signatures.every((s) => (s.getReturnType().flags & ts.TypeFlags.Void) !== 0);
  }
  return false;
}

/**
 * Emits `call`, a call of the async host function `fnName` whose arguments are on the
 * stack, by the place that takes its value. It leaves one value. Where the value is
 * dropped ({@link isValueDropped}) it starts the function and gives nothing. The operand
 * of an `await` emits the call and the suspension of that `await`, and gives the result;
 * in a body that never waits it is refused with `AwaitInBodyThatCannotWait`. Any other
 * place is refused with `AsyncResultUsedWithoutAwait`.
 */
function emitAsyncHostCall(ctx: LowerContext, call: ts.CallExpression, fnName: string, argc: number): void {
  const outer = withTransparentWrappers(call);
  if (isValueDropped(call, ctx)) {
    warnUnawaited(fnName, call, outer, ctx);
    ctx.ir.push({ kind: "HostCallDetached", fnName, argc });
    ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
    return;
  }
  ctx.ir.push({ kind: "HostCallAsync", fnName, argc });
  const body = ctx.nonSuspendableContext;
  const place = outer.parent;
  if (ts.isAwaitExpression(place)) {
    if (body !== undefined) {
      const message = `\`await\` cannot be used in ${body}, which cannot wait. To start \`${fnName}\` without waiting, write the call as a statement of its own, without \`await\`.`;
      ctx.diagnostics.push(makeDiag(LoweringDiagCode.AwaitInBodyThatCannotWait, message, place));
    }
    ctx.ir.push({ kind: "Await", span: spanFromNode(place), isStatementBoundary: true });
    ctx.servedAwait = place;
    return;
  }
  const message =
    body === undefined
      ? `\`${fnName}\` takes time to finish, so its result cannot be used right away. To wait for the result, write \`await\` in front of the call, in an \`async\` function. To start it and go on without waiting, write the call as a statement of its own.`
      : `\`${fnName}\` takes time to finish, and ${body} cannot wait for its result. To start it and go on without waiting, write the call as a statement of its own.`;
  ctx.diagnostics.push(makeDiag(LoweringDiagCode.AsyncResultUsedWithoutAwait, message, call));
}

interface CaptureInfo {
  name: string;
  source: "paramLocal" | "local" | "capture";
  index: number;
}

function isIdentifierReference(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (!parent) return false;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false;
  if (ts.isPropertyAssignment(parent) && parent.name === node) return false;
  if (ts.isParameter(parent) && parent.name === node) return false;
  if (ts.isVariableDeclaration(parent) && parent.name === node) return false;
  if (ts.isFunctionDeclaration(parent) && parent.name === node) return false;
  if (ts.isFunctionExpression(parent) && parent.name === node) return false;
  return true;
}

function isDescendantOf(node: ts.Node, ancestor: ts.Node): boolean {
  let current: ts.Node | undefined = node;
  while (current) {
    if (current === ancestor) return true;
    current = current.parent;
  }
  return false;
}

function findCapturedVariables(
  closureNode: ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | ts.MethodDeclaration,
  closureParamNames: Set<string>,
  ctx: LowerContext
): CaptureInfo[] {
  const captures: CaptureInfo[] = [];
  const seen = new Set<string>();

  function visit(node: ts.Node): void {
    if (ts.isIdentifier(node) && isIdentifierReference(node)) {
      const name = node.text;
      if (seen.has(name) || closureParamNames.has(name) || name === "undefined") return;

      const sym = ctx.checker.getSymbolAtLocation(node);
      if (sym) {
        const decls = sym.getDeclarations();
        if (decls && decls.length > 0) {
          if (isDescendantOf(decls[0], closureNode)) return;
        }
      }

      const paramIdx = ctx.paramLocals.get(name);
      if (paramIdx !== undefined) {
        seen.add(name);
        captures.push({ name, source: "paramLocal", index: paramIdx });
        return;
      }

      const localIdx = ctx.scopeStack.resolveLocal(name);
      if (localIdx !== undefined) {
        seen.add(name);
        refuseIfFunctionPending(node, localIdx, ctx);
        captures.push({ name, source: "local", index: localIdx });
        return;
      }

      if (ctx.capturedVars) {
        const captureIdx = ctx.capturedVars.get(name);
        if (captureIdx !== undefined) {
          seen.add(name);
          captures.push({ name, source: "capture", index: captureIdx });
          return;
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  forEachParameterDefault(closureNode.parameters, visit);
  if (closureNode.body) {
    visit(closureNode.body);
  }
  return captures;
}

function lowerClosureExpression(
  expr: ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | ts.MethodDeclaration,
  ctx: LowerContext
): void {
  const numParams = expr.parameters.length;
  const closureParamNames = new Set<string>();
  const closureParamLocals = new Map<string, number>();

  for (let i = 0; i < numParams; i++) {
    const p = expr.parameters[i];
    if (ts.isIdentifier(p.name)) {
      closureParamNames.add(p.name.text);
      closureParamLocals.set(p.name.text, i);
    } else if (ts.isObjectBindingPattern(p.name) || ts.isArrayBindingPattern(p.name)) {
      for (const name of collectBindingNames(p.name)) {
        closureParamNames.add(name);
      }
    }
  }

  const captureInfos = findCapturedVariables(expr, closureParamNames, ctx);

  const capturedVars = new Map<string, number>();
  for (let i = 0; i < captureInfos.length; i++) {
    capturedVars.set(captureInfos[i].name, i);
  }

  for (const info of captureInfos) {
    switch (info.source) {
      case "paramLocal":
      case "local":
        ctx.ir.push({ kind: "LoadLocal", index: info.index });
        break;
      case "capture":
        ctx.ir.push({ kind: "LoadCapture", index: info.index });
        break;
    }
  }

  const closureFuncId = ctx.funcIdCounter.value++;
  const declaredName = ts.isFunctionDeclaration(expr) && expr.name ? expr.name.text : undefined;
  const closureName = declaredName ? `<local-fn:${declaredName}#${closureFuncId}>` : `<closure#${closureFuncId}>`;
  ctx.functionTable.set(closureName, closureFuncId);

  if (captureInfos.length > 0) {
    ctx.ir.push({ kind: "MakeClosure", funcName: closureName, captureCount: captureInfos.length });
  } else {
    ctx.ir.push({ kind: "PushFunctionRef", funcName: closureName });
  }

  const closureIr: IrNode[] = [];
  const closureScopeStack = new ScopeStack(numParams);
  const closureFuncScopeId = closureScopeStack.initFunctionScope(0, closureName);

  for (let i = 0; i < numParams; i++) {
    const p = expr.parameters[i];
    if (ts.isIdentifier(p.name)) {
      closureScopeStack.addParameterMetadata(p.name.text, i, closureFuncScopeId);
    }
  }
  for (const info of captureInfos) {
    closureScopeStack.addCaptureMetadata(info.name, capturedVars.get(info.name)!, closureFuncScopeId);
  }

  const closureCtx: LowerContext = {
    services: ctx.services,
    projectNamespace: ctx.projectNamespace,
    checker: ctx.checker,
    paramsSymbol: undefined,
    paramLocals: closureParamLocals,
    scopeStack: closureScopeStack,
    ir: closureIr,
    diagnostics: ctx.diagnostics,
    loopStack: [],
    breakStack: [],
    nextLabelId: 0,
    callsiteVars: ctx.callsiteVars,
    functionTable: ctx.functionTable,
    capturedVars: capturedVars.size > 0 ? capturedVars : undefined,
    funcIdCounter: ctx.funcIdCounter,
    closureFunctions: ctx.closureFunctions,
    currentFunctionName: closureName,
    currentReturnTypeId: resolveSignatureReturnTypeId(expr, ctx.checker, ctx.services, ctx.projectNamespace),
    classInfos: ctx.classInfos,
    systemBindings: ctx.systemBindings,
  };

  lowerParameterPrologue(expr.parameters, 0, closureCtx);

  const body = expr.body;
  if (!body) {
    closureIr.push({ kind: "PushConst", value: NIL_VALUE });
    closureIr.push({ kind: "Return" });
  } else if (ts.isBlock(body)) {
    lowerStatements(body.statements, closureCtx);
    closureIr.push({ kind: "PushConst", value: NIL_VALUE });
    closureIr.push({ kind: "Return" });
  } else {
    lowerExpressionWithExpectedType(body, closureCtx.currentReturnTypeId, "return statement", body, closureCtx);
    closureIr.push({ kind: "Return" });
  }

  closureScopeStack.finalizeFunctionScope(closureIr.length);
  ctx.closureFunctions.set(closureFuncId, {
    ir: closureIr,
    numParams,
    numLocals: closureScopeStack.nextLocal,
    name: closureName,
    scopeMetadata: [...closureScopeStack.scopeMetadata],
    localMetadata: [...closureScopeStack.localMetadata],
    isGenerated: false,
    parentName: ctx.currentFunctionName,
    sourceFileName: expr.getSourceFile()?.fileName,
    functionSpan: spanFromNode(expr),
  });
}

function isAssignmentOperator(kind: ts.SyntaxKind): boolean {
  switch (kind) {
    case ts.SyntaxKind.EqualsToken:
    case ts.SyntaxKind.PlusEqualsToken:
    case ts.SyntaxKind.MinusEqualsToken:
    case ts.SyntaxKind.AsteriskEqualsToken:
    case ts.SyntaxKind.SlashEqualsToken:
    case ts.SyntaxKind.AsteriskAsteriskEqualsToken:
    case ts.SyntaxKind.AmpersandEqualsToken:
    case ts.SyntaxKind.BarEqualsToken:
    case ts.SyntaxKind.CaretEqualsToken:
    case ts.SyntaxKind.LessThanLessThanEqualsToken:
    case ts.SyntaxKind.GreaterThanGreaterThanEqualsToken:
    case ts.SyntaxKind.PercentEqualsToken:
    case ts.SyntaxKind.QuestionQuestionEqualsToken:
    case ts.SyntaxKind.BarBarEqualsToken:
    case ts.SyntaxKind.AmpersandAmpersandEqualsToken:
      return true;
    default:
      return false;
  }
}

/**
 * The storage an assignment to `id` stores into: the slot of a module-level variable, found by its
 * declaration, or else a parameter or a local, found by name. Undefined when `id` names neither.
 */
function resolveVarTarget(
  id: ts.Identifier,
  ctx: LowerContext
): { kind: "local"; index: number } | { kind: "callsiteVar"; index: number } | undefined {
  const csvIdx = moduleVariableSlot(id, ctx);
  if (csvIdx !== undefined) return { kind: "callsiteVar", index: csvIdx };

  const name = id.text;
  const paramLocal = ctx.paramLocals.get(name);
  if (paramLocal !== undefined) return { kind: "local", index: paramLocal };

  const localIdx = ctx.scopeStack.resolveLocal(name);
  if (localIdx !== undefined) return { kind: "local", index: localIdx };

  return undefined;
}

function emitLoad(
  target: { kind: "local"; index: number } | { kind: "callsiteVar"; index: number },
  ctx: LowerContext
): void {
  if (target.kind === "local") {
    ctx.ir.push({ kind: "LoadLocal", index: target.index });
  } else {
    ctx.ir.push({ kind: "LoadCallsiteVar", index: target.index });
  }
}

function emitStore(
  target: { kind: "local"; index: number } | { kind: "callsiteVar"; index: number },
  ctx: LowerContext
): void {
  if (target.kind === "local") {
    ctx.ir.push({ kind: "StoreLocal", index: target.index });
  } else {
    ctx.ir.push({ kind: "StoreCallsiteVar", index: target.index });
  }
}

function checkStructAssignmentCompat(lhsNode: ts.Node, rhsNode: ts.Node, diagNode: ts.Node, ctx: LowerContext): void {
  const registry = ctx.services.runtime.types;
  const lhsType = ctx.checker.getTypeAtLocation(lhsNode);
  const rhsType = ctx.checker.getTypeAtLocation(rhsNode);
  const lhsTypeId = tsTypeToTypeId(lhsType, ctx.checker, ctx.services, ctx.projectNamespace);
  const rhsTypeId = tsTypeToTypeId(rhsType, ctx.checker, ctx.services, ctx.projectNamespace);
  if (!lhsTypeId || !rhsTypeId || lhsTypeId === rhsTypeId) return;

  const lhsDef = registry.get(lhsTypeId);
  const rhsDef = registry.get(rhsTypeId);
  if (!lhsDef || !rhsDef) return;
  if (lhsDef.coreType !== NativeType.Struct || rhsDef.coreType !== NativeType.Struct) return;

  if (!isStructCompatible(rhsTypeId, lhsTypeId, ctx)) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.StructurallyIncompatibleTypes,
        `Type '${rhsDef.name}' is not structurally compatible with '${lhsDef.name}'`,
        diagNode
      )
    );
  }
}

function lowerLogicalAssignment(
  expr: ts.BinaryExpression,
  target: { kind: "local"; index: number } | { kind: "callsiteVar"; index: number },
  ctx: LowerContext
): void {
  const endLabel = allocLabel(ctx);

  if (expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionEqualsToken) {
    emitLoad(target, ctx);
    ctx.ir.push({ kind: "Dup" });
    ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Nil });
    ctx.ir.push({ kind: "JumpIfFalse", labelId: endLabel });
    ctx.ir.push({ kind: "Pop" });
    lowerExpression(expr.right, ctx);
    emitEnumResultConversion(enumResultConversion(expr.right, expr.left, ctx), ctx);
    ctx.ir.push({ kind: "Dup" });
    emitStore(target, ctx);
    ctx.ir.push({ kind: "Label", labelId: endLabel });
  } else if (expr.operatorToken.kind === ts.SyntaxKind.BarBarEqualsToken) {
    emitLoad(target, ctx);
    ctx.ir.push({ kind: "Dup" });
    emitJumpOnTruthiness(truthinessKindsOf(resolveExpressionTypeId(expr.left, ctx), ctx), true, endLabel, ctx);
    ctx.ir.push({ kind: "Pop" });
    lowerExpression(expr.right, ctx);
    emitEnumResultConversion(enumResultConversion(expr.right, expr.left, ctx), ctx);
    ctx.ir.push({ kind: "Dup" });
    emitStore(target, ctx);
    ctx.ir.push({ kind: "Label", labelId: endLabel });
  } else {
    emitLoad(target, ctx);
    ctx.ir.push({ kind: "Dup" });
    emitJumpOnTruthiness(truthinessKindsOf(resolveExpressionTypeId(expr.left, ctx), ctx), false, endLabel, ctx);
    ctx.ir.push({ kind: "Pop" });
    lowerExpression(expr.right, ctx);
    emitEnumResultConversion(enumResultConversion(expr.right, expr.left, ctx), ctx);
    ctx.ir.push({ kind: "Dup" });
    emitStore(target, ctx);
    ctx.ir.push({ kind: "Label", labelId: endLabel });
  }
}

/** A link of a member chain that reads a member of a struct value, as {@link memberOfLink} resolves it. */
interface MemberLink {
  /** Name of the member the link reads, when it is known at compile time (see {@link memberName}). */
  readonly name: string | undefined;
  /** The key of a link written `o[key]` that is no string literal; it gives the member's name. */
  readonly key: ts.Expression | undefined;
  /** True when the link is part of a `?.` chain, which stops at an object that is nothing. */
  readonly optional: boolean;
  /**
   * The hooked struct types the static type of the link's object shows (see
   * {@link hookedStructTypes}). A store through a field one of them declares
   * read-only is refused.
   */
  readonly hookedTypes: readonly StructTypeDef[];
  /** The classes with an accessor of the link's name, when the link reads by that name and there are any. */
  readonly accessors: ValueClasses | undefined;
}

/**
 * The name of a member of a struct value: known at compile time (`name`), with the
 * classes that have an accessor of it and, for a read that also finds a method, those
 * that have a method of it, or held at run time by the string in local `index` (`local`).
 */
type MemberName =
  | ({ readonly kind: "name"; readonly name: string } & DeclaringClasses)
  | { readonly kind: "local"; readonly index: number };

/**
 * Emits `onClass` for the class of `found` the value in local `object` is an
 * instance of, and `otherwise` for a value that is an instance of none of them.
 * Each leaves the stack at the same height.
 */
function emitByClass(
  object: number,
  found: ValueClasses,
  onClass: (ci: ClassInfo) => void,
  otherwise: () => void,
  ctx: LowerContext
): void {
  if (found.certain) {
    onClass(found.classes[0]);
    return;
  }
  const endLabel = allocLabel(ctx);
  for (const ci of found.classes) {
    const nextLabel = emitSkipUnlessInstance(object, ci, ctx);
    onClass(ci);
    ctx.ir.push({ kind: "Jump", labelId: endLabel });
    ctx.ir.push({ kind: "Label", labelId: nextLabel });
  }
  otherwise();
  ctx.ir.push({ kind: "Label", labelId: endLabel });
}

/** Emits a jump to the label it returns, taken when the value in local `object` is no instance of `ci`. */
function emitSkipUnlessInstance(object: number, ci: ClassInfo, ctx: LowerContext): number {
  const skipLabel = allocLabel(ctx);
  ctx.ir.push({ kind: "LoadLocal", index: object });
  ctx.ir.push({ kind: "InstanceOf", typeId: ci.typeId });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: skipLabel });
  return skipLabel;
}

/**
 * Reads member `member` of the value on top of the stack: through the getter of
 * the value's own class, nothing where that class has a setter alone, or else the
 * field; where that holds nothing, the method of the value's own class as a
 * function value, when `member` has `methods`.
 */
function emitGetNamed(member: MemberName, ctx: LowerContext): void {
  if (member.kind === "local") {
    ctx.ir.push({ kind: "LoadLocal", index: member.index });
    emitGetMemberDynamic(ctx);
    return;
  }
  const { name, accessors, methods } = member;
  if (!accessors && !methods) {
    ctx.ir.push({ kind: "GetField", fieldName: name });
    return;
  }
  const object = ctx.scopeStack.allocLocal();
  ctx.ir.push({ kind: "StoreLocal", index: object });
  const emitFieldOrMethod = () => {
    ctx.ir.push({ kind: "LoadLocal", index: object });
    ctx.ir.push({ kind: "GetField", fieldName: name });
    if (!methods) return;
    const endLabel = allocLabel(ctx);
    ctx.ir.push({ kind: "Dup" });
    ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Nil });
    ctx.ir.push({ kind: "JumpIfFalse", labelId: endLabel });
    ctx.ir.push({ kind: "Pop" });
    emitByClass(
      object,
      methods,
      (ci) =>
        ctx.ir.push(
          isMethodValue(ci, name)
            ? { kind: "PushFunctionRef", funcName: methodKey(ci, name) }
            : { kind: "PushConst", value: NIL_VALUE }
        ),
      () => ctx.ir.push({ kind: "PushConst", value: NIL_VALUE }),
      ctx
    );
    ctx.ir.push({ kind: "Label", labelId: endLabel });
  };
  if (!accessors) {
    emitFieldOrMethod();
    return;
  }
  emitByClass(
    object,
    accessors,
    (ci) => {
      const funcIndex = ci.getterFuncIds.get(name);
      if (funcIndex === undefined) {
        ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
        return;
      }
      ctx.ir.push({ kind: "LoadLocal", index: object });
      ctx.ir.push({ kind: "Call", funcIndex, argc: 1 });
    },
    emitFieldOrMethod,
    ctx
  );
}

/**
 * Stores the value on top of the stack into member `member` of the value beneath
 * it, which stays on the stack: through the setter of that value's own class, or
 * else into the field. Where the class has a getter alone the program faults, as
 * TypeScript's code throws. `beforeFieldStore` emits what is done to the value, on
 * top of the stack, where it goes into the field and to no setter of a class.
 */
function emitSetNamed(member: MemberName, ctx: LowerContext, beforeFieldStore: () => void = () => {}): void {
  if (member.kind === "local") {
    ctx.ir.push({ kind: "LoadLocal", index: member.index });
    ctx.ir.push({ kind: "Swap" });
    if (classesWithAccessors(ctx)) {
      ctx.ir.push({ kind: "Call", funcIndex: dynamicMemberFunction("set", ctx), argc: 3 });
    } else {
      ctx.ir.push({ kind: "SetFieldDynamic" });
    }
    return;
  }
  const { name, accessors } = member;
  if (!accessors) {
    beforeFieldStore();
    ctx.ir.push({ kind: "SetField", fieldName: name });
    return;
  }
  emitSetOnValue(
    member,
    accessors,
    (ci, loadObject, loadValue) => {
      const funcIndex = ci.setterFuncIds.get(name);
      if (funcIndex === undefined) {
        // A store into a field of nothing is the fault.
        ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
        loadValue();
        ctx.ir.push({ kind: "SetField", fieldName: name });
      } else {
        loadObject();
        loadValue();
        ctx.ir.push({ kind: "Call", funcIndex, argc: 2 });
      }
      ctx.ir.push({ kind: "Pop" });
    },
    ctx,
    beforeFieldStore
  );
}

/**
 * Stores the value of a link, on top of the stack, back into member `member` of its
 * parent, the value beneath it, which stays on the stack. The parent is tested when the
 * program runs: an instance of a struct type of the registry that has a field setter and
 * declares the name takes the value ({@link emitStoreIntoHostField}), and any other value
 * takes nothing. No test is emitted where no such type declares the name; a name held at
 * run time goes through {@link storeBackFunction}. `valueLocal` gives the local that holds
 * the link's value for the tests.
 */
function emitWriteBack(member: MemberName, valueLocal: () => number, ctx: LowerContext): void {
  if (member.kind === "local") {
    if (hookedStructTypesOfRegistry("fieldSetter", ctx).length === 0) {
      ctx.ir.push({ kind: "Pop" });
      return;
    }
    ctx.ir.push({ kind: "LoadLocal", index: member.index });
    ctx.ir.push({ kind: "Swap" });
    ctx.ir.push({ kind: "Call", funcIndex: storeBackFunction(ctx), argc: 3 });
    return;
  }
  const { name } = member;
  const setting = hookedStructTypesOfRegistry("fieldSetter", ctx).filter((def) => findStructField(def, name));
  if (setting.length === 0) {
    ctx.ir.push({ kind: "Pop" });
    return;
  }
  const value = valueLocal();
  ctx.ir.push({ kind: "StoreLocal", index: value });
  const doneLabel = allocLabel(ctx);
  const blocks = setting.map((def) => ({ def, label: allocLabel(ctx) }));
  for (const { def, label } of blocks) {
    ctx.ir.push({ kind: "Dup" });
    ctx.ir.push({ kind: "InstanceOf", typeId: def.typeId });
    ctx.ir.push({ kind: "JumpIfTrue", labelId: label });
  }
  ctx.ir.push({ kind: "Jump", labelId: doneLabel });
  for (const { def, label } of blocks) {
    ctx.ir.push({ kind: "Label", labelId: label });
    emitStoreIntoHostField(def, name, value, doneLabel, ctx);
    ctx.ir.push({ kind: "Jump", labelId: doneLabel });
  }
  ctx.ir.push({ kind: "Label", labelId: doneLabel });
}

/** The struct types of the registry that have the hook `hook` and declare their fields, in the order of the registry. */
function hookedStructTypesOfRegistry(hook: "fieldGetter" | "fieldSetter", ctx: LowerContext): StructTypeDef[] {
  const found: StructTypeDef[] = [];
  for (const [, def] of ctx.services.runtime.types.entries()) {
    if (def.coreType !== NativeType.Struct || def.nullable) continue;
    const structDef = def as StructTypeDef;
    if (structDef[hook] !== undefined && structDef.fields !== undefined) found.push(structDef);
  }
  return found;
}

/**
 * Stores the value in local `value` into field `name` of the value on top of the stack, an
 * instance of `def`, which stays on the stack. The host's setter runs, and its rejection is
 * a fault. A read-only field is left as it is, by a jump to `skipLabel`, where the value is
 * an instance of a type {@link heldHostObjectTypes} gives: a host object the field holds by
 * reference.
 */
function emitStoreIntoHostField(
  def: StructTypeDef,
  name: string,
  value: number,
  skipLabel: number,
  ctx: LowerContext
): void {
  const field = findStructField(def, name)!;
  if (field.readOnly) {
    for (const hostType of heldHostObjectTypes(field, ctx)) {
      ctx.ir.push({ kind: "LoadLocal", index: value });
      ctx.ir.push({ kind: "InstanceOf", typeId: hostType.typeId });
      ctx.ir.push({ kind: "JumpIfTrue", labelId: skipLabel });
    }
  }
  ctx.ir.push({ kind: "LoadLocal", index: value });
  ctx.ir.push({ kind: "SetField", fieldName: name });
}

/**
 * The struct types a value of the read-only field `field` can be an instance of when the
 * field holds a host object by reference. They go by the field's declared type, nothing
 * aside: that type where it is a struct type with a field hook, none where it is another
 * struct type, and every struct type of the registry with a field hook where it is no
 * struct type.
 */
function heldHostObjectTypes(field: StructFieldDef, ctx: LowerContext): StructTypeDef[] {
  const registry = ctx.services.runtime.types;
  const declared = registry.get(field.typeId);
  const base = declared?.nullable ? registry.get((declared as NullableTypeDef).baseTypeId) : declared;
  if (base?.coreType !== NativeType.Struct) {
    return [
      ...new Set([
        ...hookedStructTypesOfRegistry("fieldGetter", ctx),
        ...hookedStructTypesOfRegistry("fieldSetter", ctx),
      ]),
    ];
  }
  const struct = base as StructTypeDef;
  return struct.fieldGetter !== undefined || struct.fieldSetter !== undefined ? [struct] : [];
}

/**
 * The func id of the program's one function that stores a link back under a name held at
 * run time: `(parent, name, value) -> parent`. It stores, as {@link emitStoreIntoHostField}
 * does, where the parent is an instance of a struct type of the registry that has a field
 * setter and declares the name. It is generated at its first use.
 */
function storeBackFunction(ctx: LowerContext): number {
  const [parent, name, value] = [0, 1, 2];
  return generatedFunction("<store-back>", 3, ctx, (fnCtx) => {
    const { ir } = fnCtx;
    const returnLabel = allocLabel(fnCtx);
    for (const def of hookedStructTypesOfRegistry("fieldSetter", fnCtx)) {
      const nextType = allocLabel(fnCtx);
      ir.push({ kind: "LoadLocal", index: parent });
      ir.push({ kind: "InstanceOf", typeId: def.typeId });
      ir.push({ kind: "JumpIfFalse", labelId: nextType });
      def.fields.forEach((field) => {
        const nextField = emitSkipUnlessName(name, field.name, fnCtx);
        ir.push({ kind: "LoadLocal", index: parent });
        emitStoreIntoHostField(def, field.name, value, returnLabel, fnCtx);
        ir.push({ kind: "Jump", labelId: returnLabel });
        ir.push({ kind: "Label", labelId: nextField });
      });
      ir.push({ kind: "LoadLocal", index: parent });
      ir.push({ kind: "Jump", labelId: returnLabel });
      ir.push({ kind: "Label", labelId: nextType });
    }
    ir.push({ kind: "LoadLocal", index: parent });
    ir.push({ kind: "Label", labelId: returnLabel });
    ir.push({ kind: "Return" });
  });
}

/**
 * The func id of the program's one function that says whether a parent hands out a copy of
 * the field whose name is held at run time: `(parent, name) -> boolean`. It is true where
 * the parent is an instance of a type of {@link copyingStructTypes} that declares the
 * name. It is generated at its first use.
 */
function handsOutCopyFunction(ctx: LowerContext): number {
  const [parent, name] = [0, 1];
  return generatedFunction("<hands-out-copy>", 2, ctx, (fnCtx) => {
    const { ir } = fnCtx;
    for (const def of copyingStructTypes(fnCtx)) {
      const nextType = allocLabel(fnCtx);
      ir.push({ kind: "LoadLocal", index: parent });
      ir.push({ kind: "InstanceOf", typeId: def.typeId });
      ir.push({ kind: "JumpIfFalse", labelId: nextType });
      def.fields.forEach((field) => {
        const nextField = emitSkipUnlessName(name, field.name, fnCtx);
        ir.push({ kind: "PushConst", value: TRUE_VALUE });
        ir.push({ kind: "Return" });
        ir.push({ kind: "Label", labelId: nextField });
      });
      ir.push({ kind: "PushConst", value: FALSE_VALUE });
      ir.push({ kind: "Return" });
      ir.push({ kind: "Label", labelId: nextType });
    }
    ir.push({ kind: "PushConst", value: FALSE_VALUE });
    ir.push({ kind: "Return" });
  });
}

/**
 * Takes the value on top of the stack and the object beneath it, emits `onClass`
 * where the object is an instance of a class of `accessors` and the store into
 * its field where it is not, and pushes the object.
 */
function emitSetOnValue(
  member: MemberName,
  accessors: ValueClasses,
  onClass: (ci: ClassInfo, loadObject: () => void, loadValue: () => void) => void,
  ctx: LowerContext,
  beforeFieldStore: () => void = () => {}
): void {
  const object = ctx.scopeStack.allocLocal();
  const value = ctx.scopeStack.allocLocal();
  const loadObject = () => ctx.ir.push({ kind: "LoadLocal", index: object });
  const loadValue = () => ctx.ir.push({ kind: "LoadLocal", index: value });
  ctx.ir.push({ kind: "StoreLocal", index: value });
  ctx.ir.push({ kind: "StoreLocal", index: object });
  emitByClass(
    object,
    accessors,
    (ci) => onClass(ci, loadObject, loadValue),
    () => {
      loadObject();
      if (member.kind === "name") {
        loadValue();
        beforeFieldStore();
        ctx.ir.push({ kind: "SetField", fieldName: member.name });
      } else {
        ctx.ir.push({ kind: "LoadLocal", index: member.index });
        loadValue();
        ctx.ir.push({ kind: "SetFieldDynamic" });
      }
      ctx.ir.push({ kind: "Pop" });
    },
    ctx
  );
  loadObject();
}

/** Every class of the program that has an instance accessor; undefined when none has. */
function classesWithAccessors(ctx: LowerContext): ValueClasses | undefined {
  const classes = ctx.classInfos.filter((ci) => ci.getterFuncIds.size + ci.setterFuncIds.size > 0);
  return classes.length > 0 ? { classes, certain: false } : undefined;
}

/** Pops a name and the value beneath it and pushes the member of that name: an accessor of the value's own class, or a field. */
function emitGetMemberDynamic(ctx: LowerContext): void {
  if (classesWithAccessors(ctx)) {
    ctx.ir.push({ kind: "Call", funcIndex: dynamicMemberFunction("get", ctx), argc: 2 });
  } else {
    ctx.ir.push({ kind: "GetFieldDynamic" });
  }
}

/** As {@link emitGetMemberDynamic}, and where that gives nothing the method of the value's own class, as a function value. */
function emitGetMemberOrMethodDynamic(ctx: LowerContext): void {
  if (ctx.classInfos.some((ci) => ci.methodFuncIds.size > 0)) {
    ctx.ir.push({ kind: "Call", funcIndex: dynamicMemberFunction("get-or-method", ctx), argc: 2 });
  } else {
    emitGetMemberDynamic(ctx);
  }
}

/**
 * The func id of the program's one function that reads (`get(object, name)`, and
 * `get-or-method`, which also finds a method) or stores (`set(object, name, value)`,
 * which returns the object) the member of a name that is known when the program
 * runs. It is generated at its first use.
 */
function dynamicMemberFunction(access: "get" | "get-or-method" | "set", ctx: LowerContext): number {
  const [object, name, value] = [0, 1, 2];
  return generatedFunction(`<${access}-member>`, access === "set" ? 3 : 2, ctx, (fnCtx) => {
    const { ir } = fnCtx;
    const load = (index: number) => ir.push({ kind: "LoadLocal", index });
    const methodsOf = (ci: ClassInfo) =>
      access === "get-or-method" ? [...ci.methodFuncIds.keys()].filter((method) => isMethodValue(ci, method)) : [];
    // The field; for `get-or-method`, where it holds nothing, the method of that name of `ci`, the value's own class.
    const emitByName = (ci?: ClassInfo) => {
      load(object);
      load(name);
      if (access === "set") load(value);
      ir.push({ kind: access === "set" ? "SetFieldDynamic" : "GetFieldDynamic" });
      const methods = ci ? methodsOf(ci) : [];
      if (ci && methods.length > 0) {
        const returnLabel = allocLabel(fnCtx);
        ir.push({ kind: "Dup" });
        ir.push({ kind: "TypeCheck", nativeType: NativeType.Nil });
        ir.push({ kind: "JumpIfFalse", labelId: returnLabel });
        for (const method of methods) {
          const nextLabel = emitSkipUnlessName(name, method, fnCtx);
          ir.push({ kind: "Pop" });
          ir.push({ kind: "PushFunctionRef", funcName: methodKey(ci, method) });
          ir.push({ kind: "Return" });
          ir.push({ kind: "Label", labelId: nextLabel });
        }
        ir.push({ kind: "Label", labelId: returnLabel });
      }
      ir.push({ kind: "Return" });
    };
    emitByClass(
      object,
      {
        classes: ctx.classInfos.filter(
          (ci) => ci.getterFuncIds.size + ci.setterFuncIds.size > 0 || methodsOf(ci).length > 0
        ),
        certain: false,
      },
      (ci) => {
        for (const accessor of new Set([...ci.getterFuncIds.keys(), ...ci.setterFuncIds.keys()])) {
          const nextLabel = emitSkipUnlessName(name, accessor, fnCtx);
          const member: MemberName = { kind: "name", name: accessor, accessors: { classes: [ci], certain: true } };
          load(object);
          if (access === "set") load(value);
          (access === "set" ? emitSetNamed : emitGetNamed)(member, fnCtx);
          ir.push({ kind: "Return" });
          ir.push({ kind: "Label", labelId: nextLabel });
        }
        emitByName(ci);
      },
      () => emitByName(),
      fnCtx
    );
    ir.push({ kind: "PushConst", value: NIL_VALUE });
    ir.push({ kind: "Return" });
  });
}

/**
 * The func id of the program's one generated function `key`, whose body `emitBody`
 * emits at its first use. Its parameters are the first `numParams` locals.
 */
function generatedFunction(
  key: string,
  numParams: number,
  ctx: LowerContext,
  emitBody: (fnCtx: LowerContext) => void
): number {
  const generated = ctx.functionTable.get(key);
  if (generated !== undefined) return generated;
  const funcId = ctx.funcIdCounter.value++;
  ctx.functionTable.set(key, funcId);
  const scopeStack = new ScopeStack(numParams);
  scopeStack.initFunctionScope(0, key);
  const ir: IrNode[] = [];
  emitBody({ ...ctx, ir, scopeStack, nextLabelId: 0, currentFunctionName: key });
  scopeStack.finalizeFunctionScope(ir.length);
  ctx.closureFunctions.set(funcId, {
    ir,
    numParams,
    numLocals: scopeStack.nextLocal,
    name: key,
    scopeMetadata: [...scopeStack.scopeMetadata],
    localMetadata: [...scopeStack.localMetadata],
    isGenerated: true,
  });
  return funcId;
}

/** True when a host registers `def`: it is no type derived from others and none user source declares, whose names hold `::`. */
function isHostStruct(def: StructTypeDef): boolean {
  return !def.autoInstantiated && !def.name.includes("::");
}

/** What a value handed over under a struct type becomes. */
interface HandOver {
  /** The struct type the value is handed over under. */
  readonly typeId: TypeId;
  /** The struct type of the new value: `typeId`, or the {@link plainStructOf} of a class. */
  readonly built: StructTypeDef;
  /** The classes whose instances become a new value; undefined when every struct of another type does. */
  readonly classes: readonly ClassInfo[] | undefined;
}

/**
 * How a value is handed over under the declared type `typeId`, `undefined` aside:
 * under a type the host registers, every struct of another type becomes a new value;
 * under any other struct type, an instance of a class with a getter one of the type's
 * fields names does. Undefined where every value is handed over as it is: no struct
 * type, a host type user code cannot build a value of, and a program with no such class.
 */
function handOverUnder(typeId: TypeId | undefined, ctx: LowerContext): HandOver | undefined {
  const types = ctx.services.runtime.types;
  let def = typeId === undefined ? undefined : types.get(typeId);
  if (def?.nullable) def = types.get((def as NullableTypeDef).baseTypeId);
  if (!def || def.coreType !== NativeType.Struct) return undefined;
  const struct = def as StructTypeDef;
  if (isHostStruct(struct)) {
    return isNativeBackedStruct(struct) ? undefined : { typeId: struct.typeId, built: struct, classes: undefined };
  }
  const classes = ctx.classInfos.filter(
    (ci) => ci.typeId !== struct.typeId && [...ci.getterFuncIds.keys()].some((name) => findStructField(struct, name))
  );
  if (classes.length === 0) return undefined;
  const ci = classOfTypeId(struct.typeId, ctx);
  return { typeId: struct.typeId, built: ci ? plainStructOf(ci, undefined, ctx) : struct, classes };
}

/**
 * Hands the value on top of the stack over under the declared type `typeId`, to a
 * rule, another tile or the host: replaces it, where {@link handOverUnder} says so, by
 * a new value of which each declared field holds what a read of it gives. `written`,
 * the expression that gives the value, saves the test where it has just built a value
 * of the type.
 */
function emitHandOver(typeId: TypeId | undefined, written: ts.Expression | undefined, ctx: LowerContext): void {
  const handOver = handOverUnder(typeId, ctx);
  if (!handOver || (written && buildsStructOf(written, handOver, ctx))) return;
  const doneLabel = allocLabel(ctx);
  ctx.ir.push({ kind: "Dup" });
  ctx.ir.push({ kind: "InstanceOf", typeId: handOver.typeId });
  ctx.ir.push({ kind: "JumpIfTrue", labelId: doneLabel });
  ctx.ir.push({ kind: "Call", funcIndex: handOverFunction(handOver, ctx), argc: 1 });
  ctx.ir.push({ kind: "Label", labelId: doneLabel });
}

/**
 * Hands over the values on top of the stack, the last of `typeIds` being the topmost
 * one's, as {@link emitHandOver} does each. A value without a type id stays as it is.
 */
function emitHandOverAll(
  typeIds: readonly (TypeId | undefined)[],
  written: readonly (ts.Expression | undefined)[],
  ctx: LowerContext
): void {
  const needsTest = (typeId: TypeId | undefined, i: number): boolean => {
    const handOver = handOverUnder(typeId, ctx);
    const expr = written[i];
    return handOver !== undefined && !(expr && buildsStructOf(expr, handOver, ctx));
  };
  const first = typeIds.findIndex(needsTest);
  if (first < 0) return;
  const spilled: number[] = [];
  for (let i = typeIds.length - 1; i > first; i--) {
    const index = ctx.scopeStack.allocLocal();
    ctx.ir.push({ kind: "StoreLocal", index });
    spilled.push(index);
  }
  emitHandOver(typeIds[first], written[first], ctx);
  for (let i = first + 1; i < typeIds.length; i++) {
    ctx.ir.push({ kind: "LoadLocal", index: spilled.pop()! });
    emitHandOver(typeIds[i], written[i], ctx);
  }
}

/** Hands over the receiver and the `pushed` arguments of `call`, on top of the stack, to host method `name` of `structDef`. */
function emitHandOverToMethod(
  structDef: StructTypeDef,
  name: string,
  receiver: ts.Expression,
  call: ts.CallExpression,
  pushed: number,
  ctx: LowerContext
): void {
  const params = structDef.methods?.find((method) => method.name === name)?.params;
  const typeIds: (TypeId | undefined)[] = [structDef.typeId];
  for (let i = 0; i < pushed; i++) {
    typeIds.push(params && i < params.size() ? params.get(i).typeId : undefined);
  }
  emitHandOverAll(typeIds, [receiver, ...call.arguments], ctx);
}

/**
 * The type of field `name` of `object` when the static type of `object` is one struct
 * type the host registers with a field setter; undefined for any other object. A store
 * to such a field hands the value to the host.
 */
function hostFieldTypeId(object: ts.Expression, name: string, ctx: LowerContext): TypeId | undefined {
  const objectType = presentType(ctx.checker.getTypeAtLocation(object), ctx.checker);
  const def = resolveStructType(objectType, ctx.services, ctx.projectNamespace, ctx.checker);
  return def && isHostStruct(def) && def.fieldSetter !== undefined ? findStructField(def, name)?.typeId : undefined;
}

/**
 * True when `expr`, also behind `( )`, `!` or `as`, is an object literal, or the factory
 * of a `StructType` given one, that builds a value of the type of `handOver`.
 */
function buildsStructOf(expr: ts.Expression, { typeId, built }: HandOver, ctx: LowerContext): boolean {
  let value = unwrapTransparentExpression(expr);
  if (ts.isCallExpression(value) && ts.isIdentifier(value.expression) && value.arguments.length === 1) {
    if (resolveStructTypeFactory(value.expression, ctx)?.typeId !== typeId) return false;
    value = value.arguments[0];
    return ts.isObjectLiteralExpression(value);
  }
  if (!ts.isObjectLiteralExpression(value) || built.typeId !== typeId) return false;
  const type = ctx.checker.getContextualType(value) ?? ctx.checker.getTypeAtLocation(value);
  return resolveStructType(type, ctx.services, ctx.projectNamespace, ctx.checker)?.typeId === typeId;
}

/** The func id of the program's one function that takes a value handed over as `handOver` says and returns what it becomes. */
function handOverFunction({ typeId, built, classes }: HandOver, ctx: LowerContext): number {
  return generatedFunction(`<hand-over:${typeId}>`, 1, ctx, (fnCtx) => {
    const { ir } = fnCtx;
    const value = 0;
    let read: number | undefined;
    // The classes a read of a field may find a member in: `ci`, the value's own class, or any class when it is not known.
    const classesOf = (name: string, ci: ClassInfo | undefined): DeclaringClasses => {
      if (!ci) return classesDeclaring(undefined, name, undefined, fnCtx);
      const own: ValueClasses = { classes: [ci], certain: true };
      return {
        accessors: declaresAccessor(ci, name) ? own : undefined,
        methods: ci.methodFuncIds.has(name) ? own : undefined,
      };
    };
    const emitBuild = (ci?: ClassInfo) => {
      const declared: { name: string; fieldIndex: number }[] = [];
      built.fields.forEach(({ name, fieldIndex }) => {
        declared.push({ name, fieldIndex });
      });
      // Each declared field is read first, in the order of the type, into a value of the type: an accessor can
      // change the original's other fields, which the new value takes as they are after the reads.
      ir.push({ kind: "StructNew", typeId: built.typeId });
      for (const { name, fieldIndex } of declared) {
        ir.push({ kind: "LoadLocal", index: value });
        emitGetNamed({ kind: "name", name, ...classesOf(name, ci) }, fnCtx);
        ir.push({ kind: "StructSet", fieldIndex });
      }
      if (declared.length > 0) {
        // The copy gives the new value the original's other fields, by name, as added fields. The names of the
        // declared ones are left out: a value whose fields are behind a field getter has no slots to copy. A type
        // without fields gets no copy: the copy instruction gives it a copy of the source's own type.
        read ??= fnCtx.scopeStack.allocLocal();
        ir.push({ kind: "StoreLocal", index: read });
        ir.push({ kind: "LoadLocal", index: value });
        for (const { name } of declared) {
          ir.push({ kind: "PushConst", value: mkStringValue(name) });
        }
        ir.push({ kind: "StructCopyExcept", numExclude: declared.length, typeId: built.typeId });
        for (const { name, fieldIndex } of declared) {
          ir.push({ kind: "LoadLocal", index: read });
          ir.push({ kind: "GetField", fieldName: name });
          ir.push({ kind: "StructSet", fieldIndex });
        }
      }
      ir.push({ kind: "Return" });
    };
    if (classes) {
      for (const ci of classes) {
        const nextLabel = emitSkipUnlessInstance(value, ci, fnCtx);
        emitBuild(ci);
        ir.push({ kind: "Label", labelId: nextLabel });
      }
    } else {
      const asItIsLabel = allocLabel(fnCtx);
      ir.push({ kind: "LoadLocal", index: value });
      ir.push({ kind: "TypeCheck", nativeType: NativeType.Struct });
      ir.push({ kind: "JumpIfFalse", labelId: asItIsLabel });
      emitBuild();
      ir.push({ kind: "Label", labelId: asItIsLabel });
    }
    ir.push({ kind: "LoadLocal", index: value });
    ir.push({ kind: "Return" });
  });
}

/** Emits a jump to the label it returns, taken when the string in local `held` is not `name`. */
function emitSkipUnlessName(held: number, name: string, ctx: LowerContext): number {
  const equals = resolveOperator(CoreOpId.EqualTo, [CoreTypeIds.String, CoreTypeIds.String], ctx.services);
  if (!equals) throw new Error("the operator overloads hold no equality of two strings");
  const skipLabel = allocLabel(ctx);
  ctx.ir.push({ kind: "LoadLocal", index: held });
  ctx.ir.push({ kind: "PushConst", value: mkStringValue(name) });
  ctx.ir.push({ kind: "HostCall", fnName: equals, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: skipLabel });
  return skipLabel;
}

/** The name `access` writes: `k` of `o.k`, or a string literal key of `o["k"]`, also behind `( )`, `!` or `as`. */
function writtenName(access: ts.AccessExpression): string | undefined {
  if (ts.isPropertyAccessExpression(access)) return access.name.text;
  return literalKeyText(access.argumentExpression);
}

/** The text of `key` when it is a string literal, also behind `( )`, `!` or `as`. */
function literalKeyText(key: ts.Expression): string | undefined {
  const literal = unwrapTransparentExpression(key);
  return ts.isStringLiteralLike(literal) ? literal.text : undefined;
}

/** The key of `access`, written `o[key]`, when it is no string literal. */
function nonLiteralKey(access: ts.AccessExpression): ts.Expression | undefined {
  return writtenName(access) === undefined ? (access as ts.ElementAccessExpression).argumentExpression : undefined;
}

/** The name the static type of `key` gives when it is one string literal type and no enum member; undefined otherwise. */
function typeNameOfKey(key: ts.Expression, ctx: LowerContext): string | undefined {
  const keyType = presentType(ctx.checker.getTypeAtLocation(key), ctx.checker);
  return keyType.isStringLiteral() && (keyType.flags & ts.TypeFlags.EnumLiteral) === 0 ? keyType.value : undefined;
}

/**
 * What declares the variable or the property that `key`, a name or an `o.k`,
 * also behind `( )` or `!`, reads. Undefined for a key written in any other way,
 * one with an `as` included.
 */
function symbolOfKey(key: ts.Expression, ctx: LowerContext): ts.Symbol | undefined {
  let read = key;
  while (ts.isParenthesizedExpression(read) || ts.isNonNullExpression(read)) read = read.expression;
  const name = ts.isPropertyAccessExpression(read) ? read.name : read;
  return ts.isIdentifier(name) ? resolveAliasedSymbol(ctx.checker.getSymbolAtLocation(name), ctx.checker) : undefined;
}

/**
 * True when the value of `key` is known at compile time: a string literal, whose
 * value is its own text, or a `const`, local, module-level or imported, whose
 * initializer is the string literal `name`, the one literal type of the key, also
 * behind `( )`, `!` or `as`.
 */
function isCertainKey(key: ts.Expression, name: string, ctx: LowerContext): boolean {
  if (literalKeyText(key) !== undefined) return true;
  const declaration = symbolOfKey(key, ctx)?.valueDeclaration;
  if (!declaration || !ts.isVariableDeclaration(declaration) || !declaration.initializer) return false;
  const isConst = (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0;
  return isConst && literalKeyText(declaration.initializer) === name;
}

/**
 * The names the declaration of `key` allows it to hold, when `key` is a variable
 * or a property narrowed to `name` from a union of literals. Undefined when they
 * are not known, as for a cast, a call, or a declaration of the type `name`.
 */
function declaredNamesOfKey(key: ts.Expression, name: string, ctx: LowerContext): readonly string[] | undefined {
  const symbol = symbolOfKey(key, ctx);
  const names = symbol && namesOfType(ctx.checker.getTypeOfSymbol(symbol), ctx);
  return names?.some((declared) => declared !== name) ? names : undefined;
}

/**
 * Converts the value on top of the stack to the text of its value where it is an
 * enum member, whatever its static type is. Any other value stays as it is. Faults
 * on an enum value that is no member of its enum. Emits nothing where the value is a
 * constant text.
 */
function emitEnumMemberToText(ctx: LowerContext): void {
  if (isConstantTextOnTop(ctx)) return;
  const doneLabel = allocLabel(ctx);
  ctx.ir.push({ kind: "Dup" });
  ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Enum });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: doneLabel });
  ctx.ir.push({ kind: "HostCall", fnName: ENUM_TO_STRING_FN, argc: 1 });
  ctx.ir.push({ kind: "Label", labelId: doneLabel });
}

/**
 * Converts the key of a record's entry on top of the stack to a text where it is an
 * enum member (see {@link emitEnumMemberToText}) or a number. Any other value stays
 * as it is. Emits nothing where the key is a constant text. A missing conversion of a
 * number to a string is reported at `keyNode`, the key or the access it is written in.
 */
function emitRecordKeyToText(keyNode: ts.Node, ctx: LowerContext): void {
  if (isConstantTextOnTop(ctx)) return;
  emitEnumMemberToText(ctx);
  const doneLabel = allocLabel(ctx);
  ctx.ir.push({ kind: "Dup" });
  ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Number });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: doneLabel });
  emitConversionToString(CoreTypeIds.Number, keyNode, ctx);
  ctx.ir.push({ kind: "Label", labelId: doneLabel });
}

/** True when the node emitted last pushes a constant text, which is then the value on top of the stack. */
function isConstantTextOnTop(ctx: LowerContext): boolean {
  const last = ctx.ir[ctx.ir.length - 1];
  return last?.kind === "PushConst" && last.value.t === NativeType.String;
}

/**
 * Turns the value of `key` on top of the stack into the name of a member. A string
 * is the name, and an enum member gives the text of its value whatever the static
 * type of `key` is. Under an enum type with a member of a number, a number gives its
 * text, and any other value under an enum type stays as it is. Under any other type a
 * value is converted as the type says. A type with no conversion to a string is
 * diagnosed at `key`, unless `isLenient`, which leaves the value.
 */
function emitKeyToName(key: ts.Expression, ctx: LowerContext, isLenient = false): void {
  const typeId = resolveExpressionTypeId(key, ctx);
  const isEnumType = typeId !== undefined && ctx.services.runtime.types.get(typeId)?.coreType === NativeType.Enum;
  // The static type of a key can hide an enum member.
  if (!isEnumType) emitEnumMemberToText(ctx);
  if (typeId === CoreTypeIds.String) return;
  const conversion = typeId && resolveSingleStepConversion(typeId, CoreTypeIds.String, ctx.services);
  if (!conversion) {
    if (!isLenient) emitConversionToString(typeId, key, ctx);
    return;
  }
  // The conversion of an enum faults on a value that is no member, number or text.
  const typeDef = ctx.services.runtime.types.get(typeId);
  const isEnum = typeDef?.coreType === NativeType.Enum;
  const doneLabel = allocLabel(ctx);
  // A number can stand under an enum that has a member of a number, and is the key its text names.
  if (isEnum && enumHasNumberMember(typeDef as EnumTypeDef)) {
    const convertLabel = allocLabel(ctx);
    ctx.ir.push({ kind: "Dup" });
    ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Enum });
    ctx.ir.push({ kind: "JumpIfTrue", labelId: convertLabel });
    ctx.ir.push({ kind: "Dup" });
    ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Number });
    ctx.ir.push({ kind: "JumpIfFalse", labelId: doneLabel });
    ctx.ir.push({ kind: "Label", labelId: convertLabel });
    emitSingleStepConversion(conversion, ctx);
    ctx.ir.push({ kind: "Label", labelId: doneLabel });
    return;
  }
  ctx.ir.push({ kind: "Dup" });
  ctx.ir.push({ kind: "TypeCheck", nativeType: isEnum ? NativeType.Enum : NativeType.String });
  ctx.ir.push({ kind: isEnum ? "JumpIfFalse" : "JumpIfTrue", labelId: doneLabel });
  emitSingleStepConversion(conversion, ctx);
  ctx.ir.push({ kind: "Label", labelId: doneLabel });
}

/** True when a member of `enumDef` has a number for its value. */
function enumHasNumberMember(enumDef: EnumTypeDef): boolean {
  let found = false;
  enumDef.symbols.forEach((symbol) => {
    if (typeof symbol.value === "number") found = true;
  });
  return found;
}

/**
 * Evaluates `key`, the key of a store's target or of a pattern, once and pushes
 * the name it gives (see {@link emitKeyToName}). Where its static type is one
 * string literal, the name of that type stands for a value that gives none, such
 * as a number behind a cast.
 */
function lowerKeyAsName(key: ts.Expression, ctx: LowerContext): void {
  lowerExpression(key, ctx);
  emitKeyToName(key, ctx);
  const name = typeNameOfKey(key, ctx);
  if (name === undefined || isCertainKey(key, name, ctx)) return;
  const isStringLabel = allocLabel(ctx);
  ctx.ir.push({ kind: "Dup" });
  ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.String });
  ctx.ir.push({ kind: "JumpIfTrue", labelId: isStringLabel });
  ctx.ir.push({ kind: "Pop" });
  ctx.ir.push({ kind: "PushConst", value: mkStringValue(name) });
  ctx.ir.push({ kind: "Label", labelId: isStringLabel });
}

/**
 * Where a computed key is written: in an access `o[key]`, which can be the
 * target of a store, or in a pattern `{ [key]: z }`, which only reads.
 */
type KeySite = "access" | "binding";

/**
 * True when finding a member of an object of `objectType` by the name a key
 * holds is the access `name`, its type's one name, gives: each an accessor or
 * a field of a struct, or both an entry of a record. `names` is every name the
 * key's declaration allows, when it says. False where the two differ, where one
 * of the names may be a method, and where a read of `name`, or, for a key in an
 * access, a store to it, is refused.
 */
function isSameAccessUnderKey(
  name: string,
  names: readonly string[] | undefined,
  objectType: ts.Type,
  object: ts.Expression | undefined,
  site: KeySite,
  ctx: LowerContext
): boolean {
  const [named, keyed] =
    site === "binding"
      ? [classifyBoundName(objectType, object, name, ctx), classifyBoundKey(objectType, names ?? [name], ctx)]
      : [classifyMember(objectType, object, name, ctx), classifyElementAccess(objectType, names ?? [name], ctx)];
  if (named.kind === "mapEntry") return keyed.kind === "mapEntry";
  if (keyed.kind !== "computedField" || !keyed.storable) return false;
  if (named.kind === "accessor") {
    if (!isReadable(named, name) || (site === "access" && !isWritable(named, name))) return false;
  } else if (named.kind !== "structField") {
    return false;
  }
  return site === "binding" || !isReadOnlyHookedField(hookedStructTypes(objectType, ctx), name);
}

/**
 * The name of the member the computed key `key` gives on an object of
 * `objectType`, when the compiler takes one; `object` is the expression that
 * gives the object, when there is one. It is the text of a string literal, or
 * the one string literal type of a key that is certain (see
 * {@link isCertainKey}) or whose value may give another access than that name
 * (see {@link isSameAccessUnderKey}). Undefined for every other key, whose name
 * is the one it holds when the program runs.
 */
function keyName(
  key: ts.Expression,
  objectType: ts.Type,
  object: ts.Expression | undefined,
  site: KeySite,
  ctx: LowerContext
): string | undefined {
  const literal = literalKeyText(key);
  if (literal !== undefined) return literal;
  const name = typeNameOfKey(key, ctx);
  if (name === undefined || isCertainKey(key, name, ctx)) return name;
  const names = declaredNamesOfKey(key, name, ctx);
  return isSameAccessUnderKey(name, names, objectType, object, site, ctx) ? undefined : name;
}

/** The name `access` reads or stores when it is known at compile time: `k` of `o.k`, or its key's {@link keyName}. */
function memberName(access: ts.AccessExpression, ctx: LowerContext): string | undefined {
  if (ts.isPropertyAccessExpression(access)) return access.name.text;
  const objectType = ctx.checker.getTypeAtLocation(access.expression);
  return keyName(access.argumentExpression, objectType, access.expression, "access", ctx);
}

/** Evaluates and drops the key of `access` when a member is reached without it and it is no string literal. */
function lowerUnusedKey(access: ts.AccessExpression | undefined, ctx: LowerContext): void {
  const key = access && nonLiteralKey(access);
  if (!key) return;
  lowerExpression(key, ctx);
  ctx.ir.push({ kind: "Pop" });
}

/**
 * The struct types with field hooks (`fieldGetter` or `fieldSetter`) of which
 * every value of `type`, nothing aside, is one: `type` itself; those of each
 * member of a union, when every member has one; those of any member of an
 * intersection. A generic type is read by its constraint. Empty when `type`
 * admits a value that is of no such struct type.
 */
function hookedStructTypes(type: ts.Type, ctx: LowerContext): StructTypeDef[] {
  const present = presentType(type, ctx.checker);
  if (present.isUnionOrIntersection()) {
    const perMember = present.types.map((member) => hookedStructTypes(member, ctx));
    return present.isUnion() && perMember.some((defs) => defs.length === 0) ? [] : perMember.flat();
  }
  const def = resolveStructType(present, ctx.services, ctx.projectNamespace);
  return def && (def.fieldGetter !== undefined || def.fieldSetter !== undefined) ? [def] : [];
}

/** True when one of `hookedTypes` (see {@link hookedStructTypes}) declares its field `fieldName` read-only. */
function isReadOnlyHookedField(hookedTypes: readonly StructTypeDef[], fieldName: string): boolean {
  return hookedTypes.some((def) => findStructField(def, fieldName)?.readOnly === true);
}

/**
 * The member of a struct value `link` reads, a field or an accessor; undefined
 * when what it reads is neither, or cannot be read. A method of a System the
 * link names (see {@link systemMethodOf}) is neither, though a field holds it.
 */
function memberOfLink(link: ts.AccessExpression, ctx: LowerContext): MemberLink | undefined {
  const member = classifyMemberAccess(link, ctx);
  const name = memberName(link, ctx);
  if (member.kind === "structField" && member.system !== undefined) return undefined;
  const isMember =
    member.kind === "accessor"
      ? isReadable(member, name!)
      : member.kind === "structField" || member.kind === "computedField";
  if (!isMember) return undefined;
  const key = nonLiteralKey(link);
  const isNamed = !key || (name !== undefined && !takesHeldName(member, key, name, ctx));
  return {
    name,
    key,
    optional: ts.isOptionalChain(link),
    hookedTypes: hookedStructTypes(ctx.checker.getTypeAtLocation(link.expression), ctx),
    accessors: member.kind === "accessor" && isNamed ? member.accessors : undefined,
  };
}

/**
 * Lowers `object`, the object a store writes into, as a chain of member reads that keeps
 * every intermediate on the stack: `[] -> [result, root, i1, ..., iN]`, with a nil result
 * slot, the root (the first expression down `object` that {@link memberOfLink} does not
 * resolve) and each link's value. A computed key runs once, before its link reads, and not
 * after a `?.` chain has stopped. Returns the name each link is stored back under, innermost
 * first, and adds to `rereads`, from the root, how each is read again, for
 * {@link emitFieldStore}. Returns undefined, with the reason reported, when a link is a
 * read-only hooked field by its static type, or nothing can be stored through the root.
 */
function lowerFieldStoreObject(
  object: ts.Expression,
  ctx: LowerContext,
  rereads?: LinkReread[]
): MemberName[] | undefined {
  const links: MemberLink[] = [];
  let root = unwrapTransparentExpression(object);
  while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root)) {
    const link = memberOfLink(root, ctx);
    if (!link) break;
    const { name, hookedTypes } = link;
    if (name !== undefined && isReadOnlyHookedField(hookedTypes, name)) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.ReadOnlyFieldAssignment,
          `Cannot assign through read-only field '${name}': its value is a copy that cannot be written back`,
          root
        )
      );
      return undefined;
    }
    links.push(link);
    root = unwrapTransparentExpression(root.expression);
  }
  if (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root)) {
    const member = classifyMemberAccess(root, ctx);
    const name = memberName(root, ctx) ?? root.getText();
    if (member.kind === "maybeMethod") {
      refuseMethodUnderKey(name, root, ctx);
      return undefined;
    }
    const isMethod =
      isMethodOfOwnClass(member, name, ctx) || (member.kind === "structField" && member.system !== undefined);
    const nonStruct = nonStructMemberText(member) ?? (isMethod ? "a method" : undefined);
    if (nonStruct !== undefined) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.PropertyOfNonStructNotSupported,
          `Storing a property on '${root.getText()}' is not supported: it is ${nonStruct}, and only an object has properties that can be stored.`,
          root
        )
      );
      return undefined;
    }
  }
  ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
  lowerExpression(root, ctx);
  const writeBacks: MemberName[] = [];
  for (const { name, key, optional, accessors } of links.reverse()) {
    const isNamed = key === undefined || accessors !== undefined;
    const isCertain = !isNamed && name !== undefined && isCertainKey(key!, name, ctx);
    // Where a type that hands out copies declares the link's name, the parent is kept for the test after the right side.
    const hasName = name !== undefined && (isNamed || isCertain);
    const copying = rereads && hasName ? copyingStructTypes(ctx).filter((def) => findStructField(def, name!)) : [];
    // A name held at run time is compared with the names of each such type, so the parent is kept where there is one.
    const byHeldName = rereads !== undefined && !hasName && copyingStructTypes(ctx).length > 0;
    let parentLocal: number | undefined;
    if (copying.length > 0 || byHeldName) {
      parentLocal = acquireParentLocal(ctx);
      ctx.ir.push({ kind: "Dup" });
      ctx.ir.push({ kind: "StoreLocal", index: parentLocal });
    }
    ctx.ir.push({ kind: "Dup" });
    if (key === undefined) {
      const member: MemberName = { kind: "name", name: name!, accessors };
      emitGetNamed(member, ctx);
      writeBacks.unshift(member);
      rereads?.push({ parentLocal, copying, read: () => emitGetNamed(member, ctx) });
      continue;
    }
    const guard = optional ? emitNilGuard(ctx) : undefined;
    lowerExpression(key, ctx);
    if (accessors) {
      const member: MemberName = { kind: "name", name: name!, accessors };
      ctx.ir.push({ kind: "Pop" });
      emitGetNamed(member, ctx);
      writeBacks.unshift(member);
      if (guard) ctx.ir.push({ kind: "Label", labelId: guard.endLabel });
      rereads?.push({
        parentLocal,
        copying,
        read: () => emitGetNamed(member, ctx),
      });
      continue;
    }
    emitKeyToName(key, ctx);
    const index = ctx.scopeStack.allocLocal();
    ctx.ir.push({ kind: "Dup" });
    ctx.ir.push({ kind: "StoreLocal", index });
    writeBacks.unshift(isCertain ? { kind: "name", name: name!, accessors: undefined } : { kind: "local", index });
    if (isCertain) ctx.ir.push({ kind: "GetFieldDynamic" });
    else emitGetMemberDynamic(ctx);
    if (guard) ctx.ir.push({ kind: "Label", labelId: guard.endLabel });
    rereads?.push({
      parentLocal,
      copying,
      nameLocal: byHeldName ? index : undefined,
      read: () => {
        ctx.ir.push({ kind: "LoadLocal", index });
        if (isCertain) ctx.ir.push({ kind: "GetFieldDynamic" });
        else emitGetMemberDynamic(ctx);
      },
    });
  }
  return writeBacks;
}

/**
 * Stores the value on top of the stack into member `target` of the innermost
 * intermediate {@link lowerFieldStoreObject} left on the stack, after the links of
 * `rereads` are brought up to date ({@link emitRereadLinks}). Then stores each link's
 * value back into its parent under its name in `writeBacks`, innermost first
 * ({@link emitWriteBack}), and leaves the stored value as the assignment's result. A
 * field of a host struct type with a field setter is given the value as
 * {@link emitHandOver} hands it over; a link's value is stored back as it is.
 *
 * Stack effect: `[result, root, i1, ..., iN, value] -> [value]`.
 */
function emitFieldStore(
  writeBacks: readonly MemberName[],
  target: MemberName,
  store: ts.BinaryExpression,
  ctx: LowerContext,
  rereads: readonly LinkReread[] = []
): void {
  emitRereadLinks(rereads, ctx);
  releaseParentLocals(rereads, ctx);
  ctx.ir.push({ kind: "Dup" });
  ctx.ir.push({ kind: "StackSetRel", d: writeBacks.length + 2 });
  if (store.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    emitEnumResultConversion(storedEnumConversion(store.right, ctx), ctx);
  }
  emitSetNamed(target, ctx, () => {
    // A field whose name is not known when the program is compiled has no type to hand the value over under.
    if (target.kind !== "name") return;
    const object = (store.left as ts.AccessExpression).expression;
    const isPlain = store.operatorToken.kind === ts.SyntaxKind.EqualsToken;
    emitHandOver(hostFieldTypeId(object, target.name, ctx), isPlain ? store.right : undefined, ctx);
  });
  const linkValueLocal = (): number => spillLocal(0, ctx);
  for (const writeBack of writeBacks) {
    emitWriteBack(writeBack, linkValueLocal, ctx);
  }
  ctx.ir.push({ kind: "Pop" });
}

/** How a link of a store's chain is read again once the right side has run (see {@link emitRereadLinks}). */
interface LinkReread {
  /** The local that holds the link's parent for the test; undefined when no type of {@link copyingStructTypes} can declare the link. */
  readonly parentLocal: number | undefined;
  /** The types of {@link copyingStructTypes} that declare the link's name, when it is known at compile time; empty when there are none. */
  readonly copying: readonly StructTypeDef[];
  /** The local that holds the link's name, where it is known only when the program runs and the parent is tested. */
  readonly nameLocal?: number;
  /** Emits the read of the link from its parent on top of the stack: `[parent] -> [value]`. */
  readonly read: () => void;
}

/**
 * Brings the links {@link lowerFieldStoreObject} left on the stack up to date after the
 * right side ran. The first link, from the root, whose kept parent is an instance of a type
 * of {@link copyingStructTypes} that declares the link's name is read again, and every link
 * beneath it; the links above it are held by reference and stay. A link that is no
 * struct, as the innermost was read first or as it is read again, was replaced and not
 * stored through, and the links read first stay. Emits nothing where no parent was kept.
 *
 * Stack effect: `[root, i1, ..., iN, value] -> [root, j1, ..., jN, value]`.
 */
function emitRereadLinks(rereads: readonly LinkReread[], ctx: LowerContext): void {
  if (!rereads.some((link) => link.parentLocal !== undefined)) return;
  const doneLabel = allocLabel(ctx);
  const blocks: { label: number; from: number }[] = [];
  rereads.forEach((link, from) => {
    if (link.parentLocal === undefined) return;
    const label = allocLabel(ctx);
    for (const def of link.copying) {
      ctx.ir.push({ kind: "LoadLocal", index: link.parentLocal });
      ctx.ir.push({ kind: "InstanceOf", typeId: def.typeId });
      ctx.ir.push({ kind: "JumpIfTrue", labelId: label });
    }
    if (link.nameLocal !== undefined) {
      ctx.ir.push({ kind: "LoadLocal", index: link.parentLocal });
      ctx.ir.push({ kind: "LoadLocal", index: link.nameLocal });
      ctx.ir.push({ kind: "Call", funcIndex: handsOutCopyFunction(ctx), argc: 2 });
      ctx.ir.push({ kind: "JumpIfTrue", labelId: label });
    }
    blocks.push({ label, from });
  });
  ctx.ir.push({ kind: "Jump", labelId: doneLabel });
  for (const { label, from } of blocks) {
    const count = rereads.length - from;
    const keepLabel = allocLabel(ctx);
    const dropLabel = allocLabel(ctx);
    const value = spillLocal(0, ctx);
    ctx.ir.push({ kind: "Label", labelId: label });
    ctx.ir.push({ kind: "StoreLocal", index: value });
    // The links read first are beneath the ones read again, which take their places, or are dropped where the innermost is no struct.
    ctx.ir.push({ kind: "Dup" });
    ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Struct });
    ctx.ir.push({ kind: "JumpIfFalse", labelId: keepLabel });
    ctx.ir.push({ kind: "LoadLocal", index: rereads[from].parentLocal! });
    rereads[from].read();
    for (let i = from + 1; i < rereads.length; i++) {
      ctx.ir.push({ kind: "Dup" });
      rereads[i].read();
    }
    ctx.ir.push({ kind: "Dup" });
    ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Struct });
    ctx.ir.push({ kind: "JumpIfFalse", labelId: dropLabel });
    for (let i = 0; i < count; i++) ctx.ir.push({ kind: "StackSetRel", d: count - 1 });
    ctx.ir.push({ kind: "Jump", labelId: keepLabel });
    ctx.ir.push({ kind: "Label", labelId: dropLabel });
    for (let i = 0; i < count; i++) ctx.ir.push({ kind: "Pop" });
    ctx.ir.push({ kind: "Label", labelId: keepLabel });
    ctx.ir.push({ kind: "LoadLocal", index: value });
    ctx.ir.push({ kind: "Jump", labelId: doneLabel });
  }
  ctx.ir.push({ kind: "Label", labelId: doneLabel });
}

/**
 * The struct types of the registry whose values hand out a copy of a field that a store
 * back puts into the host's object: those with a `fieldGetter` and a `fieldSetter`.
 */
function copyingStructTypes(ctx: LowerContext): StructTypeDef[] {
  return hookedStructTypesOfRegistry("fieldGetter", ctx).filter((def) => def.fieldSetter !== undefined);
}

/** The locals for parents of links that no store holds, for each function being lowered, under its scope stack; see {@link acquireParentLocal}. */
const freeParentLocalsOf = new WeakMap<LowerContext["scopeStack"], number[]>();

/**
 * A local of the function being lowered that keeps the parent of a link until the links
 * are read again: one that {@link releaseParentLocals} gave back, or else another local.
 */
function acquireParentLocal(ctx: LowerContext): number {
  return freeParentLocalsOf.get(ctx.scopeStack)?.pop() ?? ctx.scopeStack.allocLocal();
}

/** Gives back the parent locals of `rereads`, whose links have been read again, to the stores lowered after this one. */
function releaseParentLocals(rereads: readonly LinkReread[], ctx: LowerContext): void {
  let free = freeParentLocalsOf.get(ctx.scopeStack);
  if (!free) {
    free = [];
    freeParentLocalsOf.set(ctx.scopeStack, free);
  }
  for (const link of rereads) {
    if (link.parentLocal !== undefined) free.push(link.parentLocal);
  }
}

/** True when a key of the member chain `target` can run code of the program or the host. */
function keysRunCode(target: ts.Expression): boolean {
  let e = unwrapTransparentExpression(target);
  while (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) {
    if (ts.isElementAccessExpression(e) && !isInertExpression(e.argumentExpression)) return true;
    e = unwrapTransparentExpression(e.expression);
  }
  return false;
}

/**
 * True for an expression whose evaluation is known to run no code of the program or the
 * host: a literal, a variable, `this`, or `-` or `!` of one. False for every other one.
 */
function isInertExpression(expr: ts.Expression): boolean {
  const e = unwrapTransparentExpression(expr);
  if (ts.isNumericLiteral(e) || ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return true;
  if (
    e.kind === ts.SyntaxKind.TrueKeyword ||
    e.kind === ts.SyntaxKind.FalseKeyword ||
    e.kind === ts.SyntaxKind.NullKeyword ||
    e.kind === ts.SyntaxKind.ThisKeyword
  )
    return true;
  if (ts.isIdentifier(e)) return true;
  if (ts.isPrefixUnaryExpression(e)) {
    return (
      (e.operator === ts.SyntaxKind.MinusToken || e.operator === ts.SyntaxKind.ExclamationToken) &&
      isInertExpression(e.operand)
    );
  }
  return false;
}

/**
 * An empty list for {@link lowerFieldStoreObject} to fill with how each link of `store` is
 * read again; undefined where neither its right side nor a key of its target can run code.
 */
function rereadPlan(store: ts.BinaryExpression): LinkReread[] | undefined {
  return !isInertExpression(store.right) || keysRunCode(store.left) ? [] : undefined;
}

/** Reports that the `length` of a list, stored into at `target`, cannot be assigned. */
function refuseListLengthStore(target: ts.Expression, ctx: LowerContext): void {
  ctx.diagnostics.push(
    makeDiag(
      LoweringDiagCode.ListLengthAssignment,
      "Assigning to a list's 'length' is not supported. To shorten a list, use '.splice(n)'; to add elements, use '.push()'.",
      target
    )
  );
}

/**
 * Refuses a store into `target`, whose `member` is of a kind that cannot be
 * stored into or is an accessor with no setter, saying what the member is.
 */
function refuseMemberStore(
  target: ts.AccessExpression,
  name: string,
  member: Exclude<MemberAccess, { kind: "staticMember" | "structField" | "mapEntry" | "listElement" }>,
  ctx: LowerContext
): void {
  switch (member.kind) {
    case "actionParameter":
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.UnsupportedPropertyAccess,
          `'${name}' is an argument of the action and cannot be assigned. Assign to a variable instead.`,
          target
        )
      );
      return;
    case "mathConstant":
    case "mathMember":
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.AssignmentTargetNotVariable,
          `'Math.${name}' is a member of the built-in 'Math' and cannot be assigned`,
          target
        )
      );
      return;
    case "enumMember":
    case "enumObject":
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.AssignmentTargetNotVariable,
          `'${target.getText()}' is a member of an enum and cannot be assigned`,
          target
        )
      );
      return;
    case "listLength":
      refuseListLengthStore(target, ctx);
      return;
    case "accessor":
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.PropertyNotOnStruct,
          `'${name}' has a getter and no setter, so it cannot be assigned`,
          target
        )
      );
      return;
    case "noSuchField":
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.PropertyNotOnStruct,
          `Property '${name}' is not an assignable field on '${member.structDef.name}'`,
          target
        )
      );
      return;
    case "stringLength":
    case "mapSize":
    case "builtinMember":
    case "nonStructMember": {
      const receiverType = ctx.checker.typeToString(ctx.checker.getTypeAtLocation(target.expression));
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.PropertyOfNonStructNotSupported,
          `Storing '.${name}' on a value of type '${receiverType}' is not supported: only an object has properties that can be stored.`,
          target
        )
      );
      return;
    }
    case "unknownMember":
      ctx.diagnostics.push(
        makeDiag(LoweringDiagCode.AssignmentTargetNotVariable, "Assignment target must be a variable", target)
      );
      return;
    case "computedField":
    case "maybeMethod":
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.ElementAccessAssignOnNonListType,
          `'${name}' may name a method, so it cannot be assigned. Assign to each field by its own name instead.`,
          target
        )
      );
      return;
    case "stringElement":
    case "notAnElement":
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.ElementAccessAssignOnNonListType,
          "Element access assignment is only supported on list, map, and struct types",
          target
        )
      );
      return;
    default:
      member satisfies never;
  }
}

/**
 * Evaluates the key of `target`, which a store names, and returns the name of the
 * member stored into, `member` saying what it is: the string the key gives for a
 * computed one, `name` otherwise. A key typed as an index, such as `"0"`, gives
 * its value as it is.
 */
function lowerStoredName(
  target: ts.AccessExpression,
  name: string,
  member: MemberAccess,
  ctx: LowerContext
): MemberName {
  if (member.kind !== "computedField") {
    lowerUnusedKey(target, ctx);
    return { kind: "name", name, accessors: declaringClassesOf(member).accessors };
  }
  const key = (target as ts.ElementAccessExpression).argumentExpression;
  const index = ctx.scopeStack.allocLocal();
  const typeName = typeNameOfKey(key, ctx);
  if (typeName !== undefined && isIndexName(typeName)) {
    lowerExpression(key, ctx);
    emitKeyToName(key, ctx);
  } else {
    lowerKeyAsName(key, ctx);
  }
  ctx.ir.push({ kind: "StoreLocal", index });
  return { kind: "local", index };
}

function lowerAssignment(expr: ts.BinaryExpression, ctx: LowerContext): void {
  if (ts.isPropertyAccessExpression(expr.left) || ts.isElementAccessExpression(expr.left)) {
    const member = classifyMemberAccess(expr.left, ctx);
    if (member.kind === "mapEntry" || member.kind === "listElement") {
      lowerElementStore(expr, expr.left, member.kind, ctx);
      return;
    }
    const fName = memberName(expr.left, ctx) ?? expr.left.getText();
    if (member.kind === "staticMember") {
      lowerUnusedKey(expr.left, ctx);
      lowerStaticFieldAssignment(expr, expr.left, fName, member.access, ctx);
      return;
    }
    if (expr.left.expression.kind === ts.SyntaxKind.ThisKeyword && ctx.thisLocalIndex === undefined) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.ThisOutsideClassContext,
          "'this' can only be used inside a class constructor or method",
          expr.left.expression
        )
      );
      return;
    }
    if (member.kind === "accessor") {
      if (!isWritable(member, fName)) {
        refuseMemberStore(expr.left, fName, member, ctx);
        return;
      }
      if (expr.operatorToken.kind !== ts.SyntaxKind.EqualsToken && !isReadable(member, fName)) {
        ctx.diagnostics.push(
          makeDiag(
            LoweringDiagCode.CompoundAssignRequiresGetterAndSetter,
            `Compound assignment on '${fName}' requires both a getter and a setter`,
            expr.operatorToken
          )
        );
        return;
      }
    } else if (
      member.kind !== "structField" &&
      !(member.kind === "computedField" && member.storable) &&
      !isMethodOfOwnClass(member, fName, ctx)
    ) {
      refuseMemberStore(expr.left, fName, member, ctx);
      return;
    }
    if (member.kind === "structField" && expr.left.expression.kind === ts.SyntaxKind.ThisKeyword) {
      lowerUnusedKey(expr.left, ctx);
      lowerThisFieldAssignment(expr, fName, ctx);
      return;
    }
    const hookedTypes = hookedStructTypes(ctx.checker.getTypeAtLocation(expr.left.expression), ctx);
    if (isReadOnlyHookedField(hookedTypes, fName)) {
      ctx.diagnostics.push(
        makeDiag(LoweringDiagCode.ReadOnlyFieldAssignment, `Cannot assign to read-only field '${fName}'`, expr.left)
      );
      return;
    }

    if (expr.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const rereads = rereadPlan(expr);
      const writeBacks = lowerFieldStoreObject(expr.left.expression, ctx, rereads);
      if (writeBacks === undefined) {
        return;
      }
      const target = lowerStoredName(expr.left, fName, member, ctx);
      lowerExpression(expr.right, ctx);
      emitFieldStore(writeBacks, target, expr, ctx, rereads);
      return;
    }

    const opId = compoundAssignmentToOpId(expr.operatorToken.kind);
    if (!opId) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.UnsupportedCompoundAssignOperator,
          "Unsupported compound assignment operator",
          expr.operatorToken
        )
      );
      return;
    }

    const lhsType = ctx.checker.getTypeAtLocation(expr.left);
    const rhsType = ctx.checker.getTypeAtLocation(expr.right);
    const lhsTypeId = tsTypeToTypeId(lhsType, ctx.checker, ctx.services, ctx.projectNamespace);
    const rhsTypeId = tsTypeToTypeId(rhsType, ctx.checker, ctx.services, ctx.projectNamespace);
    if (!lhsTypeId || !rhsTypeId) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.CannotDetermineTypesForCompoundAssign,
          "Cannot determine types for compound assignment",
          expr
        )
      );
      return;
    }

    const opFnName = resolveOperatorWithExpansion(opId, [lhsTypeId, rhsTypeId], ctx.services);
    if (!opFnName) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.NoOperatorOverload,
          `No operator overload for ${opId}(${lhsTypeId}, ${rhsTypeId})`,
          expr
        )
      );
      return;
    }

    const rereads = rereadPlan(expr);
    const writeBacks = lowerFieldStoreObject(expr.left.expression, ctx, rereads);
    if (writeBacks === undefined) {
      return;
    }
    const target = lowerStoredName(expr.left, fName, member, ctx);
    const tempObj = ctx.scopeStack.allocLocal();
    ctx.ir.push({ kind: "StoreLocal", index: tempObj });
    ctx.ir.push({ kind: "LoadLocal", index: tempObj });
    ctx.ir.push({ kind: "LoadLocal", index: tempObj });
    emitGetNamed(target, ctx);
    lowerExpression(expr.right, ctx);
    emitHandOverAll([lhsTypeId, rhsTypeId], [undefined, expr.right], ctx);
    ctx.ir.push({ kind: "HostCall", fnName: opFnName, argc: 2 });
    emitFieldStore(writeBacks, target, expr, ctx, rereads);
    return;
  }

  if (!ts.isIdentifier(expr.left)) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.AssignmentTargetNotVariable, "Assignment target must be a variable", expr.left)
    );
    return;
  }

  const target = resolveVarTarget(expr.left, ctx);
  if (!target) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.UndefinedVariable, `Undefined variable: ${expr.left.text}`, expr.left)
    );
    return;
  }

  if (
    expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionEqualsToken ||
    expr.operatorToken.kind === ts.SyntaxKind.BarBarEqualsToken ||
    expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken
  ) {
    lowerLogicalAssignment(expr, target, ctx);
    return;
  }

  if (expr.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    lowerExpressionWithExpectedType(
      expr.right,
      resolveExpressionTypeId(expr.left, ctx),
      `assignment to '${expr.left.text}'`,
      expr.right,
      ctx
    );
    checkStructAssignmentCompat(expr.left, expr.right, expr, ctx);
  } else {
    emitLoad(target, ctx);
    lowerExpression(expr.right, ctx);

    const opId = compoundAssignmentToOpId(expr.operatorToken.kind);
    if (!opId) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.UnsupportedCompoundAssignOperator,
          "Unsupported compound assignment operator",
          expr.operatorToken
        )
      );
      return;
    }

    const lhsType = ctx.checker.getTypeAtLocation(expr.left);
    const rhsType = ctx.checker.getTypeAtLocation(expr.right);
    const lhsTypeId = tsTypeToTypeId(lhsType, ctx.checker, ctx.services, ctx.projectNamespace);
    const rhsTypeId = tsTypeToTypeId(rhsType, ctx.checker, ctx.services, ctx.projectNamespace);

    if (!lhsTypeId || !rhsTypeId) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.CannotDetermineTypesForCompoundAssign,
          "Cannot determine types for compound assignment",
          expr
        )
      );
      return;
    }

    const fnName = resolveOperatorWithExpansion(opId, [lhsTypeId, rhsTypeId], ctx.services);
    if (!fnName) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.NoOperatorOverload,
          `No operator overload for ${opId}(${lhsTypeId}, ${rhsTypeId})`,
          expr
        )
      );
      return;
    }
    emitHandOverAll([lhsTypeId, rhsTypeId], [undefined, expr.right], ctx);
    ctx.ir.push({ kind: "HostCall", fnName, argc: 2 });
  }

  ctx.ir.push({ kind: "Dup" });
  emitStore(target, ctx);
}

/** Lowers a store into field `fieldName` of `this`, inside a class or a System, where `ctx.thisLocalIndex` holds `this`. */
function lowerThisFieldAssignment(expr: ts.BinaryExpression, fieldName: string, ctx: LowerContext): void {
  const thisLocal = ctx.thisLocalIndex!;

  if (expr.operatorToken.kind !== ts.SyntaxKind.EqualsToken) {
    const opId = compoundAssignmentToOpId(expr.operatorToken.kind);
    if (!opId) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.UnsupportedCompoundAssignOperator,
          "Unsupported compound assignment operator",
          expr.operatorToken
        )
      );
      return;
    }

    const lhsType = ctx.checker.getTypeAtLocation(expr.left);
    const rhsType = ctx.checker.getTypeAtLocation(expr.right);
    const lhsTypeId = tsTypeToTypeId(lhsType, ctx.checker, ctx.services, ctx.projectNamespace);
    const rhsTypeId = tsTypeToTypeId(rhsType, ctx.checker, ctx.services, ctx.projectNamespace);

    if (!lhsTypeId || !rhsTypeId) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.CannotDetermineTypesForCompoundAssign,
          "Cannot determine types for compound assignment",
          expr
        )
      );
      return;
    }

    const fnName = resolveOperatorWithExpansion(opId, [lhsTypeId, rhsTypeId], ctx.services);
    if (!fnName) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.NoOperatorOverload,
          `No operator overload for ${opId}(${lhsTypeId}, ${rhsTypeId})`,
          expr
        )
      );
      return;
    }

    ctx.ir.push({ kind: "LoadLocal", index: thisLocal });
    ctx.ir.push({ kind: "GetField", fieldName });
    lowerExpression(expr.right, ctx);
    emitHandOverAll([lhsTypeId, rhsTypeId], [undefined, expr.right], ctx);
    ctx.ir.push({ kind: "HostCall", fnName, argc: 2 });
    ctx.ir.push({ kind: "Dup" });
    ctx.ir.push({ kind: "LoadLocal", index: thisLocal });
    ctx.ir.push({ kind: "Swap" });
    ctx.ir.push({ kind: "SetField", fieldName });
    ctx.ir.push({ kind: "StoreLocal", index: thisLocal });
    return;
  }

  lowerExpression(expr.right, ctx);
  ctx.ir.push({ kind: "Dup" });
  emitEnumResultConversion(storedEnumConversion(expr.right, ctx), ctx);
  ctx.ir.push({ kind: "LoadLocal", index: thisLocal });
  ctx.ir.push({ kind: "Swap" });
  ctx.ir.push({ kind: "SetField", fieldName });
  ctx.ir.push({ kind: "StoreLocal", index: thisLocal });
}

/**
 * Calls the static setter `setterFuncId` with a copy of the value on top of the stack. The
 * value itself stays there, as the value of the assignment. `stored` is the expression that
 * gave the value of a plain store: a member of an enum in the copy is converted by it
 * ({@link storedEnumConversion}). It is undefined for a compound store, whose value is
 * passed as it is.
 */
function emitStaticSetterCall(setterFuncId: number, stored: ts.Expression | undefined, ctx: LowerContext): void {
  ctx.ir.push({ kind: "Dup" });
  if (stored) emitEnumResultConversion(storedEnumConversion(stored, ctx), ctx);
  ctx.ir.push({ kind: "Call", funcIndex: setterFuncId, argc: 1 });
  ctx.ir.push({ kind: "Pop" });
}

function lowerStaticFieldAssignment(
  expr: ts.BinaryExpression,
  target: ts.AccessExpression,
  memberName: string,
  staticAccess: StaticMemberAccess,
  ctx: LowerContext
): void {
  if (staticAccess.kind === "method") {
    const lhsText = ts.isIdentifier(target.expression) ? target.expression.text : "this";
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.AssignmentTargetNotVariable,
        `'${lhsText}.${memberName}' is a static method, not an assignable field`,
        target
      )
    );
    return;
  }
  if (staticAccess.kind === "getter") {
    const { getterFuncId, setterFuncId } = staticAccess;
    if (setterFuncId !== undefined) {
      if (expr.operatorToken.kind !== ts.SyntaxKind.EqualsToken) {
        const opId = compoundAssignmentToOpId(expr.operatorToken.kind);
        if (!opId) {
          ctx.diagnostics.push(
            makeDiag(
              LoweringDiagCode.UnsupportedCompoundAssignOperator,
              "Unsupported compound assignment operator",
              expr.operatorToken
            )
          );
          return;
        }
        const lhsType = ctx.checker.getTypeAtLocation(expr.left);
        const rhsType = ctx.checker.getTypeAtLocation(expr.right);
        const lhsTypeId = tsTypeToTypeId(lhsType, ctx.checker, ctx.services, ctx.projectNamespace);
        const rhsTypeId = tsTypeToTypeId(rhsType, ctx.checker, ctx.services, ctx.projectNamespace);
        if (!lhsTypeId || !rhsTypeId) {
          ctx.diagnostics.push(
            makeDiag(
              LoweringDiagCode.CannotDetermineTypesForCompoundAssign,
              "Cannot determine types for compound assignment",
              expr
            )
          );
          return;
        }
        const opFnName = resolveOperatorWithExpansion(opId, [lhsTypeId, rhsTypeId], ctx.services);
        if (!opFnName) {
          ctx.diagnostics.push(
            makeDiag(
              LoweringDiagCode.NoOperatorOverload,
              `No operator overload for ${opId}(${lhsTypeId}, ${rhsTypeId})`,
              expr
            )
          );
          return;
        }
        ctx.ir.push({ kind: "Call", funcIndex: getterFuncId, argc: 0 });
        lowerExpression(expr.right, ctx);
        emitHandOverAll([lhsTypeId, rhsTypeId], [undefined, expr.right], ctx);
        ctx.ir.push({ kind: "HostCall", fnName: opFnName, argc: 2 });
        emitStaticSetterCall(setterFuncId, undefined, ctx);
      } else {
        lowerExpression(expr.right, ctx);
        emitStaticSetterCall(setterFuncId, expr.right, ctx);
      }
      return;
    }
    const lhsText = ts.isIdentifier(target.expression) ? target.expression.text : "this";
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.AssignmentTargetNotVariable,
        `'${lhsText}.${memberName}' is a getter, not an assignable field`,
        target
      )
    );
    return;
  }
  if (staticAccess.kind === "setter") {
    if (expr.operatorToken.kind !== ts.SyntaxKind.EqualsToken) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.CompoundAssignRequiresGetterAndSetter,
          `Compound assignment on '${memberName}' requires both a getter and a setter`,
          expr.operatorToken
        )
      );
      return;
    }
    lowerExpression(expr.right, ctx);
    emitStaticSetterCall(staticAccess.setterFuncId, expr.right, ctx);
    return;
  }
  if (staticAccess.kind === "no-such-member") {
    const lhsText = ts.isIdentifier(target.expression) ? target.expression.text : "this";
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.NoSuchStaticMember,
        `No static member '${memberName}' exists on class '${lhsText}'`,
        target
      )
    );
    return;
  }

  const slot = staticAccess.callsiteVarIndex;

  if (expr.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    const lhsText = ts.isIdentifier(target.expression) ? target.expression.text : "this";
    lowerExpressionWithExpectedType(
      expr.right,
      resolveExpressionTypeId(target, ctx),
      `assignment to '${lhsText}.${memberName}'`,
      expr.right,
      ctx
    );
  } else {
    const opId = compoundAssignmentToOpId(expr.operatorToken.kind);
    if (!opId) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.UnsupportedCompoundAssignOperator,
          "Unsupported compound assignment operator",
          expr.operatorToken
        )
      );
      return;
    }

    const lhsType = ctx.checker.getTypeAtLocation(expr.left);
    const rhsType = ctx.checker.getTypeAtLocation(expr.right);
    const lhsTypeId = tsTypeToTypeId(lhsType, ctx.checker, ctx.services, ctx.projectNamespace);
    const rhsTypeId = tsTypeToTypeId(rhsType, ctx.checker, ctx.services, ctx.projectNamespace);

    if (!lhsTypeId || !rhsTypeId) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.CannotDetermineTypesForCompoundAssign,
          "Cannot determine types for compound assignment",
          expr
        )
      );
      return;
    }

    const fnName = resolveOperatorWithExpansion(opId, [lhsTypeId, rhsTypeId], ctx.services);
    if (!fnName) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.NoOperatorOverload,
          `No operator overload for ${opId}(${lhsTypeId}, ${rhsTypeId})`,
          expr
        )
      );
      return;
    }

    ctx.ir.push({ kind: "LoadCallsiteVar", index: slot });
    lowerExpression(expr.right, ctx);
    emitHandOverAll([lhsTypeId, rhsTypeId], [undefined, expr.right], ctx);
    ctx.ir.push({ kind: "HostCall", fnName, argc: 2 });
  }

  ctx.ir.push({ kind: "Dup" });
  ctx.ir.push({ kind: "StoreCallsiteVar", index: slot });
}

function compoundAssignmentToOpId(kind: ts.SyntaxKind): string | undefined {
  switch (kind) {
    case ts.SyntaxKind.PlusEqualsToken:
      return CoreOpId.Add;
    case ts.SyntaxKind.MinusEqualsToken:
      return CoreOpId.Subtract;
    case ts.SyntaxKind.AsteriskEqualsToken:
      return CoreOpId.Multiply;
    case ts.SyntaxKind.SlashEqualsToken:
      return CoreOpId.Divide;
    case ts.SyntaxKind.PercentEqualsToken:
      return CoreOpId.Modulo;
    case ts.SyntaxKind.AsteriskAsteriskEqualsToken:
      return CoreOpId.Power;
    case ts.SyntaxKind.AmpersandEqualsToken:
      return CoreOpId.BitwiseAnd;
    case ts.SyntaxKind.BarEqualsToken:
      return CoreOpId.BitwiseOr;
    case ts.SyntaxKind.CaretEqualsToken:
      return CoreOpId.BitwiseXor;
    case ts.SyntaxKind.LessThanLessThanEqualsToken:
      return CoreOpId.LeftShift;
    case ts.SyntaxKind.GreaterThanGreaterThanEqualsToken:
      return CoreOpId.RightShift;
    default:
      return undefined;
  }
}

function lowerPrefixUnary(expr: ts.PrefixUnaryExpression, ctx: LowerContext): void {
  if (expr.operator === ts.SyntaxKind.MinusToken) {
    if (ts.isNumericLiteral(expr.operand)) {
      ctx.ir.push({ kind: "PushConst", value: mkNumberValue(-Number(expr.operand.text)) });
    } else {
      lowerExpression(expr.operand, ctx);
      if (admitsEnumType(resolveExpressionTypeId(expr.operand, ctx), ctx)) emitMemberToOwnValue(ctx);
      const fnName = resolveOperator(CoreOpId.Negate, [CoreTypeIds.Number], ctx.services);
      if (!fnName) {
        ctx.diagnostics.push(makeDiag(LoweringDiagCode.NoOperatorOverload, "No operator overload for negation", expr));
        return;
      }
      ctx.ir.push({ kind: "HostCall", fnName, argc: 1 });
    }
  } else if (expr.operator === ts.SyntaxKind.ExclamationToken) {
    lowerExpression(expr.operand, ctx);
    const overload = hostNotOverload(expr.operand, ctx);
    if (overload) {
      emitHandOver(overload.typeId, expr.operand, ctx);
      ctx.ir.push({ kind: "HostCall", fnName: overload.fnName, argc: 1 });
      return;
    }
    if (isPromiseLikeOperand(expr.operand, ctx)) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.NotOnPromise,
          "`!` on a value that is or can be a promise is not supported. Await the promise and test its result.",
          expr
        )
      );
      return;
    }
    const kinds = truthinessKindsOf(resolveExpressionTypeId(expr.operand, ctx), ctx);
    if (isPresenceTruthiness(kinds)) {
      ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Nil });
      return;
    }
    const falsy = allocLabel(ctx);
    const end = allocLabel(ctx);
    emitJumpOnTruthiness(kinds, false, falsy, ctx);
    ctx.ir.push({ kind: "PushConst", value: FALSE_VALUE });
    ctx.ir.push({ kind: "Jump", labelId: end });
    ctx.ir.push({ kind: "Label", labelId: falsy });
    ctx.ir.push({ kind: "PushConst", value: TRUE_VALUE });
    ctx.ir.push({ kind: "Label", labelId: end });
  } else if (expr.operator === ts.SyntaxKind.PlusPlusToken || expr.operator === ts.SyntaxKind.MinusMinusToken) {
    lowerPrefixIncDec(expr, ctx);
  } else if (expr.operator === ts.SyntaxKind.TildeToken) {
    lowerExpression(expr.operand, ctx);
    if (admitsEnumType(resolveExpressionTypeId(expr.operand, ctx), ctx)) emitMemberToOwnValue(ctx);
    const fnName = resolveOperator(CoreOpId.BitwiseNot, [CoreTypeIds.Number], ctx.services);
    if (!fnName) {
      ctx.diagnostics.push(makeDiag(LoweringDiagCode.NoOperatorOverload, "No operator overload for bitwise NOT", expr));
      return;
    }
    ctx.ir.push({ kind: "HostCall", fnName, argc: 1 });
  } else {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.UnsupportedPrefixOperator,
        `Unsupported prefix operator: ${ts.SyntaxKind[expr.operator]}`,
        expr
      )
    );
  }
}

function lowerPrefixIncDecStaticGetterSetter(
  expr: ts.PrefixUnaryExpression,
  operand: ts.PropertyAccessExpression,
  { getterFuncId, setterFuncId }: Extract<StaticMemberAccess, { kind: "getter" }>,
  ctx: LowerContext
): void {
  if (setterFuncId === undefined) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.CompoundAssignRequiresGetterAndSetter,
        `Increment/decrement on '${operand.name.text}' requires both a getter and a setter`,
        operand
      )
    );
    return;
  }
  const opId = expr.operator === ts.SyntaxKind.PlusPlusToken ? CoreOpId.Add : CoreOpId.Subtract;
  const typeId = CoreTypeIds.Number;
  const fnName = resolveOperator(opId, [typeId, typeId], ctx.services);
  if (!fnName) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.NoOperatorOverload, `No operator overload for ${opId}(${typeId}, ${typeId})`, expr)
    );
    return;
  }
  ctx.ir.push({ kind: "Call", funcIndex: getterFuncId, argc: 0 });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  ctx.ir.push({ kind: "HostCall", fnName, argc: 2 });
  ctx.ir.push({ kind: "Dup" });
  ctx.ir.push({ kind: "Call", funcIndex: setterFuncId, argc: 1 });
  ctx.ir.push({ kind: "Pop" });
}

function lowerPostfixIncDecStaticGetterSetter(
  expr: ts.PostfixUnaryExpression,
  operand: ts.PropertyAccessExpression,
  { getterFuncId, setterFuncId }: Extract<StaticMemberAccess, { kind: "getter" }>,
  ctx: LowerContext
): void {
  if (setterFuncId === undefined) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.CompoundAssignRequiresGetterAndSetter,
        `Increment/decrement on '${operand.name.text}' requires both a getter and a setter`,
        operand
      )
    );
    return;
  }
  const opId = expr.operator === ts.SyntaxKind.PlusPlusToken ? CoreOpId.Add : CoreOpId.Subtract;
  const typeId = CoreTypeIds.Number;
  const fnName = resolveOperator(opId, [typeId, typeId], ctx.services);
  if (!fnName) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.NoOperatorOverload, `No operator overload for ${opId}(${typeId}, ${typeId})`, expr)
    );
    return;
  }
  ctx.ir.push({ kind: "Call", funcIndex: getterFuncId, argc: 0 });
  ctx.ir.push({ kind: "Dup" });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  ctx.ir.push({ kind: "HostCall", fnName, argc: 2 });
  ctx.ir.push({ kind: "Call", funcIndex: setterFuncId, argc: 1 });
  ctx.ir.push({ kind: "Pop" });
}

/**
 * The name of the System state field a `this.field` operand names when lowering
 * inside a System body. Returns `undefined` outside a System body or when the
 * field is not on the state struct.
 */
function resolveSystemThisField(operand: ts.PropertyAccessExpression, ctx: LowerContext): string | undefined {
  if (operand.expression.kind !== ts.SyntaxKind.ThisKeyword) return undefined;
  if (ctx.thisStructTypeId === undefined || ctx.thisLocalIndex === undefined) return undefined;
  const structDef = resolveThisReceiverStructDef(operand.expression, ctx);
  if (!structDef) return undefined;
  return findStructField(structDef, operand.name.text) ? operand.name.text : undefined;
}

/**
 * What `++` or `--` on `operand` reads and stores, when some class of the program
 * has an accessor of its name and either the class the object is typed as has both
 * its getter and its setter, or it is a field of a System's `this`. Undefined for
 * any other operand.
 */
function incDecAccessor(operand: ts.PropertyAccessExpression, ctx: LowerContext): MemberName | undefined {
  const name = operand.name.text;
  const member = classifyMember(ctx.checker.getTypeAtLocation(operand.expression), operand.expression, name, ctx);
  if (member.kind !== "accessor") return undefined;
  const isPair = member.own !== undefined && isReadable(member, name) && isWritable(member, name);
  if (!isPair && resolveSystemThisField(operand, ctx) === undefined) return undefined;
  return { kind: "name", name, accessors: member.accessors };
}

/** Lowers `++` or `--` on `member` of the object of `operand`, giving the member's value before a postfix one and after a prefix one. */
function lowerIncDecAccessor(
  expr: ts.PrefixUnaryExpression | ts.PostfixUnaryExpression,
  operand: ts.PropertyAccessExpression,
  member: MemberName,
  ctx: LowerContext
): void {
  const opId = expr.operator === ts.SyntaxKind.PlusPlusToken ? CoreOpId.Add : CoreOpId.Subtract;
  const typeId = CoreTypeIds.Number;
  const fnName = resolveOperator(opId, [typeId, typeId], ctx.services);
  if (!fnName) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.NoOperatorOverload, `No operator overload for ${opId}(${typeId}, ${typeId})`, expr)
    );
    return;
  }
  const result = ctx.scopeStack.allocLocal();
  const keepResult = () => {
    ctx.ir.push({ kind: "Dup" });
    ctx.ir.push({ kind: "StoreLocal", index: result });
  };
  lowerExpression(operand.expression, ctx);
  ctx.ir.push({ kind: "Dup" });
  emitGetNamed(member, ctx);
  if (ts.isPostfixUnaryExpression(expr)) keepResult();
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  ctx.ir.push({ kind: "HostCall", fnName, argc: 2 });
  if (ts.isPrefixUnaryExpression(expr)) keepResult();
  emitSetNamed(member, ctx);
  ctx.ir.push({ kind: "Pop" });
  ctx.ir.push({ kind: "LoadLocal", index: result });
}

function lowerPrefixIncDec(expr: ts.PrefixUnaryExpression, ctx: LowerContext): void {
  let loadEmit: () => void;
  let storeEmit: () => void;

  if (ts.isPropertyAccessExpression(expr.operand)) {
    const { expression: receiver, name: member } = expr.operand;
    const staticAccess =
      resolveStaticMemberAccess(receiver, member.text, ctx) ?? resolveThisStaticAccess(receiver, member.text, ctx);
    if (staticAccess) {
      if (staticAccess.kind === "getter") {
        lowerPrefixIncDecStaticGetterSetter(expr, expr.operand, staticAccess, ctx);
        return;
      }
      if (staticAccess.kind === "method" || staticAccess.kind === "setter") {
        ctx.diagnostics.push(
          makeDiag(
            LoweringDiagCode.IncrDecrTargetNotVariable,
            "Increment/decrement target must be a variable",
            expr.operand
          )
        );
        return;
      }
      if (staticAccess.kind === "no-such-member") {
        ctx.diagnostics.push(
          makeDiag(
            LoweringDiagCode.NoSuchStaticMember,
            `No static member '${expr.operand.name.text}' on class '${expr.operand.expression.getText()}'`,
            expr.operand
          )
        );
        return;
      }
      const index = staticAccess.callsiteVarIndex;
      loadEmit = () => ctx.ir.push({ kind: "LoadCallsiteVar", index });
      storeEmit = () => ctx.ir.push({ kind: "StoreCallsiteVar", index });
    } else {
      const accessor = incDecAccessor(expr.operand, ctx);
      if (accessor) {
        lowerIncDecAccessor(expr, expr.operand, accessor, ctx);
        return;
      }
      const fieldName = resolveSystemThisField(expr.operand, ctx);
      if (fieldName !== undefined) {
        const thisLocal = ctx.thisLocalIndex!;
        loadEmit = () => {
          ctx.ir.push({ kind: "LoadLocal", index: thisLocal });
          ctx.ir.push({ kind: "GetField", fieldName });
        };
        storeEmit = () => {
          ctx.ir.push({ kind: "LoadLocal", index: thisLocal });
          ctx.ir.push({ kind: "Swap" });
          ctx.ir.push({ kind: "SetField", fieldName });
          ctx.ir.push({ kind: "Pop" });
        };
      } else {
        ctx.diagnostics.push(
          makeDiag(
            LoweringDiagCode.IncrDecrTargetNotVariable,
            "Increment/decrement target must be a variable",
            expr.operand
          )
        );
        return;
      }
    }
  } else if (ts.isIdentifier(expr.operand)) {
    const target = resolveVarTarget(expr.operand, ctx);
    if (!target) {
      ctx.diagnostics.push(
        makeDiag(LoweringDiagCode.UndefinedVariable, `Undefined variable: ${expr.operand.text}`, expr.operand)
      );
      return;
    }
    loadEmit = () => emitLoad(target, ctx);
    storeEmit = () => emitStore(target, ctx);
  } else {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.IncrDecrTargetNotVariable,
        "Increment/decrement target must be a variable",
        expr.operand
      )
    );
    return;
  }

  const opId = expr.operator === ts.SyntaxKind.PlusPlusToken ? CoreOpId.Add : CoreOpId.Subtract;
  const typeId = CoreTypeIds.Number;
  const fnName = resolveOperator(opId, [typeId, typeId], ctx.services);
  if (!fnName) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.NoOperatorOverload, `No operator overload for ${opId}(${typeId}, ${typeId})`, expr)
    );
    return;
  }

  loadEmit();
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  ctx.ir.push({ kind: "HostCall", fnName, argc: 2 });
  // Dup after arithmetic: leaves the new value on the stack as the expression result.
  ctx.ir.push({ kind: "Dup" });
  storeEmit();
}

function lowerPostfixIncDec(expr: ts.PostfixUnaryExpression, ctx: LowerContext): void {
  let loadEmit: () => void;
  let storeEmit: () => void;

  if (ts.isPropertyAccessExpression(expr.operand)) {
    const { expression: receiver, name: member } = expr.operand;
    const staticAccess =
      resolveStaticMemberAccess(receiver, member.text, ctx) ?? resolveThisStaticAccess(receiver, member.text, ctx);
    if (staticAccess) {
      if (staticAccess.kind === "getter") {
        lowerPostfixIncDecStaticGetterSetter(expr, expr.operand, staticAccess, ctx);
        return;
      }
      if (staticAccess.kind === "method" || staticAccess.kind === "setter") {
        ctx.diagnostics.push(
          makeDiag(
            LoweringDiagCode.IncrDecrTargetNotVariable,
            "Increment/decrement target must be a variable",
            expr.operand
          )
        );
        return;
      }
      if (staticAccess.kind === "no-such-member") {
        ctx.diagnostics.push(
          makeDiag(
            LoweringDiagCode.NoSuchStaticMember,
            `No static member '${expr.operand.name.text}' on class '${expr.operand.expression.getText()}'`,
            expr.operand
          )
        );
        return;
      }
      const index = staticAccess.callsiteVarIndex;
      loadEmit = () => ctx.ir.push({ kind: "LoadCallsiteVar", index });
      storeEmit = () => ctx.ir.push({ kind: "StoreCallsiteVar", index });
    } else {
      const accessor = incDecAccessor(expr.operand, ctx);
      if (accessor) {
        lowerIncDecAccessor(expr, expr.operand, accessor, ctx);
        return;
      }
      const fieldName = resolveSystemThisField(expr.operand, ctx);
      if (fieldName !== undefined) {
        const thisLocal = ctx.thisLocalIndex!;
        loadEmit = () => {
          ctx.ir.push({ kind: "LoadLocal", index: thisLocal });
          ctx.ir.push({ kind: "GetField", fieldName });
        };
        storeEmit = () => {
          ctx.ir.push({ kind: "LoadLocal", index: thisLocal });
          ctx.ir.push({ kind: "Swap" });
          ctx.ir.push({ kind: "SetField", fieldName });
          ctx.ir.push({ kind: "Pop" });
        };
      } else {
        ctx.diagnostics.push(
          makeDiag(
            LoweringDiagCode.IncrDecrTargetNotVariable,
            "Increment/decrement target must be a variable",
            expr.operand
          )
        );
        return;
      }
    }
  } else if (ts.isIdentifier(expr.operand)) {
    const target = resolveVarTarget(expr.operand, ctx);
    if (!target) {
      ctx.diagnostics.push(
        makeDiag(LoweringDiagCode.UndefinedVariable, `Undefined variable: ${expr.operand.text}`, expr.operand)
      );
      return;
    }
    loadEmit = () => emitLoad(target, ctx);
    storeEmit = () => emitStore(target, ctx);
  } else {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.IncrDecrTargetNotVariable,
        "Increment/decrement target must be a variable",
        expr.operand
      )
    );
    return;
  }

  const opId = expr.operator === ts.SyntaxKind.PlusPlusToken ? CoreOpId.Add : CoreOpId.Subtract;
  const typeId = CoreTypeIds.Number;
  const fnName = resolveOperator(opId, [typeId, typeId], ctx.services);
  if (!fnName) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.NoOperatorOverload, `No operator overload for ${opId}(${typeId}, ${typeId})`, expr)
    );
    return;
  }

  loadEmit();
  // Dup before arithmetic: the old value copy stays on the stack as the expression
  // result while the new value is computed and stored over it.
  ctx.ir.push({ kind: "Dup" });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  ctx.ir.push({ kind: "HostCall", fnName, argc: 2 });
  storeEmit();
}

/** What a truthiness test has to tell apart beyond the VM's own test, by the static type of the value. */
interface TruthinessKinds {
  /** The list, map and buffer kinds the type admits: an empty one is truthy in TypeScript and falsy to the VM. */
  readonly collections: NativeType[];
  /** The enum members the type admits whose value is 0, not-a-number or the empty text: falsy in TypeScript, truthy to the VM. */
  readonly falsyMembers: Value[];
  /** True when the type admits a value that is no list, map or buffer. */
  other: boolean;
  /** True when the registry does not say the kind of the value: the type has no id, or is `Any`. */
  unknown: boolean;
}

/** The kinds of object the VM counts as falsy when they are empty. */
const COLLECTION_NATIVE_TYPES: readonly NativeType[] = [NativeType.List, NativeType.Map, NativeType.Buffer];

/** Adds the kinds of value the type `typeId` admits to `kinds`, a nullable type and a union taken apart. */
function collectTruthinessKinds(typeId: TypeId | undefined, services: BrainServices, kinds: TruthinessKinds): void {
  const def = typeId === undefined ? undefined : services.runtime.types.get(typeId);
  if (!def) {
    kinds.unknown = true;
    return;
  }
  if (def.nullable) {
    collectTruthinessKinds((def as NullableTypeDef).baseTypeId, services, kinds);
    return;
  }
  switch (def.coreType) {
    case NativeType.Union:
      (def as UnionTypeDef).memberTypeIds.forEach((member) => {
        collectTruthinessKinds(member, services, kinds);
      });
      return;
    case NativeType.Nil:
    case NativeType.Void:
      return;
    case NativeType.Boolean:
    case NativeType.Number:
    case NativeType.String:
    case NativeType.Struct:
    case NativeType.Function:
      kinds.other = true;
      return;
    case NativeType.Enum:
      kinds.other = true;
      (def as EnumTypeDef).symbols.forEach((symbol) => {
        if (symbol.value === 0 || symbol.value === "" || Number.isNaN(symbol.value)) {
          kinds.falsyMembers.push({ t: NativeType.Enum, typeId: def.typeId, v: symbol.key });
        }
      });
      return;
    case NativeType.List:
    case NativeType.Map:
    case NativeType.Buffer:
      if (!kinds.collections.includes(def.coreType)) kinds.collections.push(def.coreType);
      return;
    default:
      kinds.unknown = true;
  }
}

/**
 * The kinds of value a type admits, as a truthiness test tells them apart. A type
 * without a registered id, as `unknown` is, and the type `Any` admit every kind.
 */
function truthinessKindsOf(typeId: TypeId | undefined, ctx: LowerContext): TruthinessKinds {
  const kinds: TruthinessKinds = { collections: [], falsyMembers: [], other: false, unknown: false };
  collectTruthinessKinds(typeId, ctx.services, kinds);
  if (kinds.unknown) {
    return { collections: [...COLLECTION_NATIVE_TYPES], falsyMembers: [], other: true, unknown: true };
  }
  return kinds;
}

/** True when the VM's own truthiness test of a value of these kinds is TypeScript's. */
function isVmTruthiness(kinds: TruthinessKinds): boolean {
  return !kinds.unknown && kinds.collections.length === 0 && kinds.falsyMembers.length === 0;
}

/** True when a value of these kinds is truthy exactly when it is present: a list, a map or a buffer. */
function isPresenceTruthiness(kinds: TruthinessKinds): boolean {
  return !kinds.unknown && !kinds.other && kinds.collections.length > 0;
}

/**
 * Takes the value on top of the stack and jumps to `target` when its truthiness in
 * TypeScript is `whenTruthy`. A present list, map or buffer is truthy, a member of
 * `kinds.falsyMembers` is falsy, and the VM's own test decides for every other
 * value. Where `kinds.unknown` is set, a member of any enum is tested by its value.
 */
function emitJumpOnTruthiness(kinds: TruthinessKinds, whenTruthy: boolean, target: number, ctx: LowerContext): void {
  if (isVmTruthiness(kinds)) {
    ctx.ir.push({ kind: whenTruthy ? "JumpIfTrue" : "JumpIfFalse", labelId: target });
    return;
  }
  if (isPresenceTruthiness(kinds)) {
    ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Nil });
    ctx.ir.push({ kind: whenTruthy ? "JumpIfFalse" : "JumpIfTrue", labelId: target });
    return;
  }
  const truthyWithValue = allocLabel(ctx);
  const falsyWithValue = allocLabel(ctx);
  const done = allocLabel(ctx);
  for (const nativeType of kinds.collections) {
    ctx.ir.push({ kind: "Dup" });
    ctx.ir.push({ kind: "TypeCheck", nativeType });
    ctx.ir.push({ kind: "JumpIfTrue", labelId: truthyWithValue });
  }
  let testsMembers = false;
  for (const member of kinds.falsyMembers) {
    if (member.t !== NativeType.Enum) continue;
    const equals = resolveOperator(CoreOpId.EqualTo, [member.typeId, member.typeId], ctx.services);
    if (!equals) continue;
    testsMembers = true;
    ctx.ir.push({ kind: "Dup" });
    ctx.ir.push({ kind: "PushConst", value: member });
    ctx.ir.push({ kind: "HostCall", fnName: equals, argc: 2 });
    ctx.ir.push({ kind: "JumpIfTrue", labelId: falsyWithValue });
  }
  if (kinds.unknown) {
    // A member of an enum the static type does not name is tested by its value.
    const notEnum = allocLabel(ctx);
    ctx.ir.push({ kind: "Dup" });
    ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Enum });
    ctx.ir.push({ kind: "JumpIfFalse", labelId: notEnum });
    ctx.ir.push({ kind: "HostCall", fnName: ENUM_TO_VALUE_FN, argc: 1 });
    ctx.ir.push({ kind: "Label", labelId: notEnum });
  }
  ctx.ir.push({ kind: whenTruthy ? "JumpIfTrue" : "JumpIfFalse", labelId: target });
  ctx.ir.push({ kind: "Jump", labelId: done });
  if (kinds.collections.length > 0) {
    ctx.ir.push({ kind: "Label", labelId: truthyWithValue });
    ctx.ir.push({ kind: "Pop" });
    ctx.ir.push({ kind: "Jump", labelId: whenTruthy ? target : done });
  }
  if (testsMembers) {
    ctx.ir.push({ kind: "Label", labelId: falsyWithValue });
    ctx.ir.push({ kind: "Pop" });
    ctx.ir.push({ kind: "Jump", labelId: whenTruthy ? done : target });
  }
  ctx.ir.push({ kind: "Label", labelId: done });
}

/**
 * The `not` overload registered for the type of `operand`: its function, and the
 * type. Undefined for a boolean, for a type `T | undefined`, and where no overload
 * takes the type; `!` is then the negation of the operand's truthiness.
 */
function hostNotOverload(operand: ts.Expression, ctx: LowerContext): { fnName: string; typeId: TypeId } | undefined {
  const typeId = resolveExpressionTypeId(operand, ctx);
  const def = typeId === undefined ? undefined : ctx.services.runtime.types.get(typeId);
  if (typeId === undefined || !def || def.nullable || def.coreType === NativeType.Boolean) return undefined;
  const fnName = resolveOperatorWithExpansion(CoreOpId.Not, [typeId], ctx.services);
  return fnName ? { fnName, typeId } : undefined;
}

/** True when the type of `operand` is a promise, or a union with one: `!` on it is refused. */
function isPromiseLikeOperand(operand: ts.Expression, ctx: LowerContext): boolean {
  return holdsPromise(ctx.checker.getTypeAtLocation(operand));
}

/**
 * Lowers `expr` as a condition: jumps to `target` when its truthiness in TypeScript
 * is `whenTruthy`, and goes on otherwise. The static type of the expression says
 * which values the VM's own test counts otherwise (see {@link truthinessKindsOf}).
 * A `!` in front of the condition turns the jump around, unless a host overloads it
 * or it is refused.
 */
function lowerConditionJump(expr: ts.Expression, whenTruthy: boolean, target: number, ctx: LowerContext): void {
  let tested = expr;
  let sense = whenTruthy;
  for (;;) {
    if (ts.isParenthesizedExpression(tested)) {
      tested = tested.expression;
    } else if (
      ts.isPrefixUnaryExpression(tested) &&
      tested.operator === ts.SyntaxKind.ExclamationToken &&
      !hostNotOverload(tested.operand, ctx) &&
      !isPromiseLikeOperand(tested.operand, ctx)
    ) {
      tested = tested.operand;
      sense = !sense;
    } else {
      break;
    }
  }
  lowerExpression(tested, ctx);
  emitJumpOnTruthiness(truthinessKindsOf(resolveExpressionTypeId(tested, ctx), ctx), sense, target, ctx);
}

/**
 * Takes what a call of `callback` gave, which is on top of the stack, and jumps to
 * `target` when its truthiness in TypeScript is `whenTruthy`. The return type of the
 * callback says which values the VM's own test counts otherwise.
 */
function emitCallbackResultJump(callback: ts.Expression, whenTruthy: boolean, target: number, ctx: LowerContext): void {
  const signature = ctx.checker.getTypeAtLocation(callback).getCallSignatures()[0];
  const typeId = signature
    ? tsTypeToTypeId(signature.getReturnType(), ctx.checker, ctx.services, ctx.projectNamespace)
    : undefined;
  emitJumpOnTruthiness(truthinessKindsOf(typeId, ctx), whenTruthy, target, ctx);
}

/** The types a registered type admits, a nullable type and a union taken apart; none for an id the registry does not hold. */
function admittedTypeDefs(typeId: TypeId | undefined, services: BrainServices, into: TypeDef[] = []): TypeDef[] {
  const def = typeId === undefined ? undefined : services.runtime.types.get(typeId);
  if (!def) return into;
  if (def.nullable) return admittedTypeDefs((def as NullableTypeDef).baseTypeId, services, into);
  if (def.coreType === NativeType.Union) {
    (def as UnionTypeDef).memberTypeIds.forEach((member) => {
      admittedTypeDefs(member, services, into);
    });
    return into;
  }
  into.push(def);
  return into;
}

/**
 * The function that converts a member of an enum to its number or its text, where
 * `operand`, whose type admits an enum, is given under the type of `whole`: the whole
 * expression, or the target of a logical assignment. Members of several enums are
 * converted by the one function they share, or else by the conversion of any member to
 * its value. Undefined where the type of `whole`, or the type its place expects, names
 * an enum, and where `whole` names neither a number nor a text; the member then stays a
 * member.
 */
function enumResultConversion(operand: ts.Expression, whole: ts.Expression, ctx: LowerContext): string | undefined {
  const enums = admittedTypeDefs(resolveExpressionTypeId(operand, ctx), ctx.services).filter(
    (def) => def.coreType === NativeType.Enum
  );
  if (enums.length === 0) return undefined;
  const expected = ctx.checker.getContextualType(whole);
  if (expected && admitsEnum(expected)) return undefined;
  const wholeTypeId = tsTypeToTypeId(
    ctx.checker.getTypeAtLocation(whole),
    ctx.checker,
    ctx.services,
    ctx.projectNamespace
  );
  const wholeDefs = admittedTypeDefs(wholeTypeId, ctx.services);
  if (wholeDefs.some((def) => def.coreType === NativeType.Enum)) return undefined;
  const targets = [CoreTypeIds.Number, CoreTypeIds.String].filter((target) =>
    wholeDefs.some((def) => def.typeId === target)
  );
  return conversionOfEnums(enums, targets, ctx);
}

/**
 * The function that converts the members of `enums` to a number or a text, whichever
 * of `targets` each has a conversion to: the one function they share, or else the
 * conversion of any member to its value. Undefined where one of them has none.
 */
function conversionOfEnums(
  enums: readonly TypeDef[],
  targets: readonly TypeId[],
  ctx: LowerContext
): string | undefined {
  const functions = new Set<string>();
  for (const enumDef of enums) {
    const conversion = targets
      .map((target) => resolveSingleStepConversion(enumDef.typeId, target, ctx.services))
      .find((found) => found !== undefined);
    if (!conversion) return undefined;
    functions.add(conversion.fnName);
  }
  const [first] = functions;
  return functions.size === 1 ? first : ENUM_TO_VALUE_FN;
}

/** True when `type`, or a member of it where it is a union, has one of `flags` and is no enum or member of one. */
function namesTypeOf(type: ts.Type, flags: ts.TypeFlags): boolean {
  if ((type.flags & ts.TypeFlags.EnumLike) !== 0) return false;
  return type.isUnion() ? type.types.some((member) => namesTypeOf(member, flags)) : (type.flags & flags) !== 0;
}

/**
 * The registered enums `type` names, as an enum, a member of one, or a union with
 * either. Undefined where it names one the registry does not hold.
 */
function enumTypeIdsOf(type: ts.Type, ctx: LowerContext, into = new Set<TypeId>()): Set<TypeId> | undefined {
  if ((type.flags & ts.TypeFlags.EnumLike) !== 0) {
    const enumType = ctx.checker.getBaseTypeOfLiteralType(type);
    const typeId = tsTypeToTypeId(enumType, ctx.checker, ctx.services, ctx.projectNamespace);
    const def = typeId === undefined ? undefined : ctx.services.runtime.types.get(typeId);
    if (def?.coreType !== NativeType.Enum) return undefined;
    into.add(def.typeId);
    return into;
  }
  if (type.isUnion()) {
    for (const member of type.types) {
      if (!enumTypeIdsOf(member, ctx, into)) return undefined;
    }
  }
  return into;
}

/**
 * The function that converts a member of an enum to its number or its text, where
 * `value`, whose type admits an enum, is stored into a place that names a number or a
 * text and none of the enums `value` admits. The place is the type TypeScript expects of
 * `value` (its contextual type) or, where it expects none, the registered type
 * `placeTypeId`. Undefined where the member stays a member.
 */
function storedEnumConversion(value: ts.Expression, ctx: LowerContext, placeTypeId?: TypeId): string | undefined {
  const enums = admittedTypeDefs(resolveExpressionTypeId(value, ctx), ctx.services).filter(
    (def) => def.coreType === NativeType.Enum
  );
  if (enums.length === 0) return undefined;
  const place = ctx.checker.getContextualType(value);
  if (place) {
    const placeEnums = enumTypeIdsOf(place, ctx);
    if (!placeEnums || enums.some((def) => placeEnums.has(def.typeId))) return undefined;
    const targets: TypeId[] = [];
    if (namesTypeOf(place, ts.TypeFlags.NumberLike)) targets.push(CoreTypeIds.Number);
    if (namesTypeOf(place, ts.TypeFlags.StringLike)) targets.push(CoreTypeIds.String);
    return conversionOfEnums(enums, targets, ctx);
  }
  const placeDefs = admittedTypeDefs(placeTypeId, ctx.services);
  if (enums.some((enumDef) => placeDefs.some((def) => def.typeId === enumDef.typeId))) return undefined;
  const targets = [CoreTypeIds.Number, CoreTypeIds.String].filter((target) =>
    placeDefs.some((def) => def.typeId === target)
  );
  return conversionOfEnums(enums, targets, ctx);
}

/**
 * Lowers `value` as it is stored into an element of a list, an entry of a map, a field
 * or, as a default, the variable of a pattern, converted by {@link storedEnumConversion}.
 * `placeTypeId` is the registered type of the place, for a value TypeScript expects no
 * type of.
 */
function lowerStoredValue(value: ts.Expression, ctx: LowerContext, placeTypeId?: TypeId): void {
  lowerExpression(value, ctx);
  emitEnumResultConversion(storedEnumConversion(value, ctx, placeTypeId), ctx);
}

/** True when `type` is an enum, a member of one, or a union with one. */
function admitsEnum(type: ts.Type): boolean {
  if ((type.flags & ts.TypeFlags.EnumLike) !== 0) return true;
  return type.isUnion() && type.types.some(admitsEnum);
}

/** Converts the value on top of the stack by the host function `fnName` where it is a member of an enum; nothing stays nothing. */
function emitEnumResultConversion(fnName: string | undefined, ctx: LowerContext): void {
  if (!fnName) return;
  const done = allocLabel(ctx);
  ctx.ir.push({ kind: "Dup" });
  ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Enum });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: done });
  ctx.ir.push({ kind: "HostCall", fnName, argc: 1 });
  ctx.ir.push({ kind: "Label", labelId: done });
}

function lowerShortCircuit(expr: ts.BinaryExpression, ctx: LowerContext): void {
  const endLabel = allocLabel(ctx);
  const isAnd = expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken;
  lowerExpression(expr.left, ctx);
  // Dup before the branch test because the test consumes the value it examines.
  // The duplicate is what remains on the stack as the result when the
  // short-circuit branch is taken (the left-hand value is the overall result).
  ctx.ir.push({ kind: "Dup" });
  const leftConversion = enumResultConversion(expr.left, expr, ctx);
  const keepLabel = leftConversion ? allocLabel(ctx) : endLabel;
  emitJumpOnTruthiness(truthinessKindsOf(resolveExpressionTypeId(expr.left, ctx), ctx), !isAnd, keepLabel, ctx);
  ctx.ir.push({ kind: "Pop" });
  lowerExpression(expr.right, ctx);
  emitEnumResultConversion(enumResultConversion(expr.right, expr, ctx), ctx);
  if (leftConversion) {
    ctx.ir.push({ kind: "Jump", labelId: endLabel });
    ctx.ir.push({ kind: "Label", labelId: keepLabel });
    emitEnumResultConversion(leftConversion, ctx);
  }
  ctx.ir.push({ kind: "Label", labelId: endLabel });
}

function lowerConditionalExpression(expr: ts.ConditionalExpression, ctx: LowerContext): void {
  const elseLabel = allocLabel(ctx);
  const endLabel = allocLabel(ctx);
  lowerConditionJump(expr.condition, false, elseLabel, ctx);
  lowerExpression(expr.whenTrue, ctx);
  emitEnumResultConversion(enumResultConversion(expr.whenTrue, expr, ctx), ctx);
  ctx.ir.push({ kind: "Jump", labelId: endLabel });
  ctx.ir.push({ kind: "Label", labelId: elseLabel });
  lowerExpression(expr.whenFalse, ctx);
  emitEnumResultConversion(enumResultConversion(expr.whenFalse, expr, ctx), ctx);
  ctx.ir.push({ kind: "Label", labelId: endLabel });
}

function lowerNullishCoalescing(expr: ts.BinaryExpression, ctx: LowerContext): void {
  const keepLabel = allocLabel(ctx);
  const endLabel = allocLabel(ctx);

  lowerExpression(expr.left, ctx);
  // Dup the left value before testing so the original stays on the stack if it
  // is non-nil (TypeCheck consumes its operand).
  ctx.ir.push({ kind: "Dup" });
  // TypeCheck(Nil) is nil-only -- not a general falsy check -- matching ?? semantics
  // where false, 0, and "" are NOT replaced by the right operand.
  ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Nil });
  // keepLabel is where a value that is not nil goes on: it is the result. endLabel
  // is where the path that takes the right-hand value joins it.
  ctx.ir.push({ kind: "JumpIfFalse", labelId: keepLabel });
  ctx.ir.push({ kind: "Pop" });
  lowerExpression(expr.right, ctx);
  emitEnumResultConversion(enumResultConversion(expr.right, expr, ctx), ctx);
  ctx.ir.push({ kind: "Jump", labelId: endLabel });
  ctx.ir.push({ kind: "Label", labelId: keepLabel });
  emitEnumResultConversion(enumResultConversion(expr.left, expr, ctx), ctx);
  ctx.ir.push({ kind: "Label", labelId: endLabel });
}

/**
 * Converts the value of `exprNode`, on top of the stack, to a string as a part of a
 * template literal. Where the type is no enum alone and has a view as a number or a text
 * ({@link enumOperandView}), a member is converted for that view, and the result to a
 * string as a value of the viewed type is.
 */
function emitToStringIfNeeded(exprNode: ts.Expression, ctx: LowerContext): void {
  const typeId = resolveExpressionTypeId(exprNode, ctx);
  const isEnumAlone = typeId !== undefined && ctx.services.runtime.types.get(typeId)?.coreType === NativeType.Enum;
  const view = isEnumAlone ? undefined : enumOperandView(typeId, ctx);
  if (view) emitMemberForView(view, ctx);
  emitConversionToString(view ?? typeId, exprNode, ctx);
}

/**
 * Converts the value on top of the stack, of type `typeId`, to a string as a
 * template-literal part of that type is converted. A string stays as it is; a
 * type with no conversion to a string, or an unknown `typeId`, is diagnosed at
 * `exprNode`.
 */
function emitConversionToString(typeId: string | undefined, exprNode: ts.Node, ctx: LowerContext): void {
  if (!typeId) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.CannotConvertToString,
        "Cannot convert expression to string: unable to determine type",
        exprNode
      )
    );
    return;
  }
  if (typeId !== CoreTypeIds.String) {
    const conversion = resolveSingleStepConversion(typeId, CoreTypeIds.String, ctx.services);
    if (!conversion) {
      ctx.diagnostics.push(
        makeDiag(LoweringDiagCode.NoConversionToString, `No conversion from ${typeId} to string`, exprNode)
      );
      return;
    }
    emitSingleStepConversion(conversion, ctx);
  }
}

function lowerTemplateLiteral(expr: ts.TemplateExpression, ctx: LowerContext): void {
  const addFnName = resolveOperator(CoreOpId.Add, [CoreTypeIds.String, CoreTypeIds.String], ctx.services);
  if (!addFnName) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.NoOverloadForStringConcat, "No operator overload for string concatenation", expr)
    );
    return;
  }

  let hasAccumulator = false;
  const headText = expr.head.text;

  if (headText !== "") {
    ctx.ir.push({ kind: "PushConst", value: mkStringValue(headText) });
    hasAccumulator = true;
  }

  for (const span of expr.templateSpans) {
    lowerExpression(span.expression, ctx);
    emitToStringIfNeeded(span.expression, ctx);

    if (hasAccumulator) {
      ctx.ir.push({ kind: "HostCall", fnName: addFnName, argc: 2 });
    }
    hasAccumulator = true;

    const literalText = span.literal.text;
    if (literalText !== "") {
      ctx.ir.push({ kind: "PushConst", value: mkStringValue(literalText) });
      ctx.ir.push({ kind: "HostCall", fnName: addFnName, argc: 2 });
    }
  }

  if (!hasAccumulator) {
    ctx.ir.push({ kind: "PushConst", value: mkStringValue("") });
  }
}

function typeofStringToNativeType(s: string): number | undefined {
  switch (s) {
    case "number":
      return NativeType.Number;
    case "string":
      return NativeType.String;
    case "boolean":
      return NativeType.Boolean;
    case "undefined":
      return NativeType.Nil;
    case "function":
      return NativeType.Function;
    default:
      return undefined;
  }
}

/**
 * Lowers `typeof x === "T"`, with any of `===`, `!==`, `==` and `!=` and the literal on
 * either side, to a test of the kind of `x`. For `"number"` and `"string"`, where the
 * static type of `x` admits an enum, a member of any enum is tested as its number or its
 * text. Returns false, with nothing emitted, where `expr` is no such comparison. A kind
 * that has no test is diagnosed.
 */
function lowerTypeofComparison(expr: ts.BinaryExpression, ctx: LowerContext): boolean {
  const op = expr.operatorToken.kind;
  if (
    op !== ts.SyntaxKind.EqualsEqualsEqualsToken &&
    op !== ts.SyntaxKind.ExclamationEqualsEqualsToken &&
    op !== ts.SyntaxKind.EqualsEqualsToken &&
    op !== ts.SyntaxKind.ExclamationEqualsToken
  ) {
    return false;
  }

  let typeofExpr: ts.TypeOfExpression | undefined;
  let literalValue: string | undefined;

  if (ts.isTypeOfExpression(expr.left) && ts.isStringLiteral(expr.right)) {
    typeofExpr = expr.left;
    literalValue = expr.right.text;
  } else if (ts.isStringLiteral(expr.left) && ts.isTypeOfExpression(expr.right)) {
    typeofExpr = expr.right;
    literalValue = expr.left.text;
  }

  if (!typeofExpr || literalValue === undefined) {
    return false;
  }

  const nativeType = typeofStringToNativeType(literalValue);
  if (nativeType === undefined) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.UnsupportedTypeofComparison,
        `Unsupported typeof comparison: "${literalValue}" (supported: "number", "string", "boolean", "undefined")`,
        expr
      )
    );
    return true;
  }

  lowerExpression(typeofExpr.expression, ctx);
  if (nativeType === NativeType.Number || nativeType === NativeType.String) {
    if (admitsEnumType(resolveExpressionTypeId(typeofExpr.expression, ctx), ctx)) emitMemberToOwnValue(ctx);
  }
  // The VM has no general typeof instruction. `typeof x === "T"` is recognized as a
  // pattern at lowering time and compiled directly to a TypeCheck opcode.
  ctx.ir.push({ kind: "TypeCheck", nativeType });

  if (op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken) {
    const operandTypeId = CoreTypeIds.Boolean;
    const fnName = resolveOperator(CoreOpId.Not, [operandTypeId], ctx.services);
    if (!fnName) {
      ctx.diagnostics.push(makeDiag(LoweringDiagCode.NoOperatorOverload, "No operator overload for !(boolean)", expr));
      return true;
    }
    ctx.ir.push({ kind: "HostCall", fnName, argc: 1 });
  }

  return true;
}

function lowerInstanceOf(expr: ts.BinaryExpression, ctx: LowerContext): void {
  const rhsSym = ctx.checker.getSymbolAtLocation(expr.right);
  if (!rhsSym) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.InstanceofRhsNotClass,
        "instanceof requires a class name on the right-hand side",
        expr.right
      )
    );
    return;
  }

  const resolvedSym = rhsSym.flags & ts.SymbolFlags.Alias ? ctx.checker.getAliasedSymbol(rhsSym) : rhsSym;
  const classDecl = resolvedSym.getDeclarations()?.find(ts.isClassDeclaration);
  if (!classDecl) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.InstanceofRhsNotClass,
        "instanceof requires a class name on the right-hand side",
        expr.right
      )
    );
    return;
  }

  const instanceType = ctx.checker.getDeclaredTypeOfSymbol(resolvedSym);
  const typeId = tsTypeToTypeId(instanceType, ctx.checker, ctx.services, ctx.projectNamespace);
  if (!typeId) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.InstanceofRhsNotClass, "Cannot resolve type for instanceof check", expr.right)
    );
    return;
  }

  lowerExpression(expr.left, ctx);
  ctx.ir.push({ kind: "InstanceOf", typeId });
}

/**
 * Pushes the key of an entry or element access: the member's name as a string
 * for `o.k`, the value of the key for `o[key]`.
 */
function lowerElementKey(access: ts.AccessExpression, ctx: LowerContext): void {
  if (ts.isPropertyAccessExpression(access)) {
    ctx.ir.push({ kind: "PushConst", value: mkStringValue(access.name.text) });
  } else {
    lowerExpression(access.argumentExpression, ctx);
  }
}

/** Lowers a store into the map entry or list element `target` names, `kind` saying which it is. */
function lowerElementStore(
  expr: ts.BinaryExpression,
  target: ts.AccessExpression,
  kind: "mapEntry" | "listElement",
  ctx: LowerContext
): void {
  const setKind = kind === "mapEntry" ? "MapSet" : "ListSet";
  if (expr.operatorToken.kind !== ts.SyntaxKind.EqualsToken) {
    lowerCompoundElementAccessAssignment(expr, target, kind === "mapEntry" ? "MapGet" : "ListGet", setKind, ctx);
    return;
  }
  ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
  lowerExpression(target.expression, ctx);
  lowerElementKey(target, ctx);
  if (kind === "mapEntry") emitRecordKeyToText(target, ctx);
  lowerExpression(expr.right, ctx);
  emitElementStore(setKind, ctx, storedEnumConversion(expr.right, ctx));
}

/**
 * Stores the value on top of the stack into the list element or map entry
 * beneath it with `setKind`, leaving that value as the assignment's result in the
 * nil slot pushed before the container. The function `storedConversion`, where
 * given, converts the stored copy where it is a member of an enum.
 *
 * Stack effect: `[result, container, key, value] -> [value]`.
 */
function emitElementStore(setKind: "ListSet" | "MapSet", ctx: LowerContext, storedConversion?: string): void {
  ctx.ir.push({ kind: "Dup" });
  ctx.ir.push({ kind: "StackSetRel", d: 3 });
  emitEnumResultConversion(storedConversion, ctx);
  ctx.ir.push({ kind: setKind });
  ctx.ir.push({ kind: "Pop" });
}

function lowerCompoundElementAccessAssignment(
  expr: ts.BinaryExpression,
  elemAccess: ts.AccessExpression,
  getKind: "ListGet" | "MapGet",
  setKind: "ListSet" | "MapSet",
  ctx: LowerContext
): void {
  const opId = compoundAssignmentToOpId(expr.operatorToken.kind);
  if (!opId) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.UnsupportedCompoundAssignOperator,
        "Unsupported compound assignment operator",
        expr.operatorToken
      )
    );
    return;
  }

  const lhsType = ctx.checker.getTypeAtLocation(elemAccess);
  const rhsType = ctx.checker.getTypeAtLocation(expr.right);
  const lhsTypeId = tsTypeToTypeId(lhsType, ctx.checker, ctx.services, ctx.projectNamespace);
  const rhsTypeId = tsTypeToTypeId(rhsType, ctx.checker, ctx.services, ctx.projectNamespace);
  if (!lhsTypeId || !rhsTypeId) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.CannotDetermineTypesForCompoundAssign,
        "Cannot determine types for compound assignment",
        expr
      )
    );
    return;
  }

  const fnName = resolveOperatorWithExpansion(opId, [lhsTypeId, rhsTypeId], ctx.services);
  if (!fnName) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.NoOperatorOverload,
        `No operator overload for ${opId}(${lhsTypeId}, ${rhsTypeId})`,
        expr
      )
    );
    return;
  }

  const containerLocal = ctx.scopeStack.allocLocal();
  const keyLocal = ctx.scopeStack.allocLocal();

  ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
  lowerExpression(elemAccess.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: containerLocal });

  lowerElementKey(elemAccess, ctx);
  if (getKind === "MapGet") emitRecordKeyToText(elemAccess, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: keyLocal });

  ctx.ir.push({ kind: "LoadLocal", index: containerLocal });
  ctx.ir.push({ kind: "LoadLocal", index: keyLocal });
  ctx.ir.push({ kind: getKind });

  lowerExpression(expr.right, ctx);
  emitHandOverAll([lhsTypeId, rhsTypeId], [undefined, expr.right], ctx);
  ctx.ir.push({ kind: "HostCall", fnName, argc: 2 });

  ctx.ir.push({ kind: "LoadLocal", index: containerLocal });
  ctx.ir.push({ kind: "Swap" });
  ctx.ir.push({ kind: "LoadLocal", index: keyLocal });
  ctx.ir.push({ kind: "Swap" });
  emitElementStore(setKind, ctx);
}

/**
 * Lowers `toString()` and `valueOf()` with no argument on a receiver whose
 * resolved type is the number type, the boolean type or an enum type, as a
 * template-literal part of that type resolves. `toString()` converts the
 * receiver as such a part is converted; `valueOf()` gives a number or a
 * boolean as it is and an enum member's value. An enum whose values have no
 * conversion to a number is refused with `BuiltinMethodCallNotSupported`.
 * Returns false for any other call, which goes on to the next lowerer.
 */
function lowerValueMethodCall(
  expr: ts.CallExpression,
  propAccess: ts.PropertyAccessExpression,
  ctx: LowerContext
): boolean {
  const methodName = propAccess.name.text;
  if ((methodName !== "toString" && methodName !== "valueOf") || expr.arguments.length !== 0) return false;
  const registry = ctx.services.runtime.types;
  let typeId = resolveExpressionTypeId(propAccess.expression, ctx);
  const resolvedDef = typeId ? registry.get(typeId) : undefined;
  // Inside an optional chain the receiver's type includes nothing, but the
  // chain has already stopped on a receiver that is nothing.
  if (resolvedDef?.nullable && ts.isOptionalChain(expr)) {
    typeId = (resolvedDef as NullableTypeDef).baseTypeId;
  }
  if (!typeId) return false;
  const typeDef = registry.get(typeId);
  const isEnum = typeDef?.coreType === NativeType.Enum;
  if (!isEnum && typeId !== CoreTypeIds.Number && typeId !== CoreTypeIds.Boolean) return false;

  lowerExpression(propAccess.expression, ctx);
  if (!isEnum) {
    if (methodName === "toString") emitConversionToString(typeId, propAccess.expression, ctx);
    return true;
  }
  const symbols = (typeDef as EnumTypeDef).symbols;
  const isNumberEnum = symbols.size() > 0 && typeof symbols.get(0).value === "number";
  if (methodName === "toString" || !isNumberEnum) {
    emitConversionToString(typeId, propAccess.expression, ctx);
    return true;
  }
  const conversion = resolveSingleStepConversion(typeId, CoreTypeIds.Number, ctx.services);
  if (!conversion) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.BuiltinMethodCallNotSupported,
        `'.valueOf()' on a value of enum type '${(typeDef as EnumTypeDef).name}' is not supported: its values have no conversion to a number.`,
        expr
      )
    );
    return true;
  }
  emitSingleStepConversion(conversion, ctx);
  return true;
}

const BUILTIN_PRIMITIVE_FLAGS =
  ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.StringLike | ts.TypeFlags.EnumLike;

/**
 * The base constraint of a generic type, such as a type parameter `T`, an
 * indexed access `T["k"]` or a union holding one, or `type` itself for a type
 * that is not generic or has no constraint.
 */
function constraintOrSelf(type: ts.Type, checker: ts.TypeChecker): ts.Type {
  return checker.getBaseConstraintOfType(type) ?? type;
}

/** The type a value of `type` is read by: its constraint (see {@link constraintOrSelf}), nothing aside. */
function presentType(type: ts.Type, checker: ts.TypeChecker): ts.Type {
  return checker.getNonNullableType(constraintOrSelf(type, checker));
}

/** True when a value of `type` is a list: an array, a readonly array or a tuple, behind a type parameter too. */
function isListLikeType(type: ts.Type, checker: ts.TypeChecker): boolean {
  const resolved = presentType(type, checker);
  return checker.isArrayType(resolved) || checker.isTupleType(resolved);
}

/**
 * True when every value of `type`, nothing aside, is a list: a list type (see
 * {@link isListLikeType}) or a union of list types.
 */
function isAlwaysList(type: ts.Type, checker: ts.TypeChecker): boolean {
  const present = presentType(type, checker);
  return present.isUnion() ? present.types.every((t) => isAlwaysList(t, checker)) : isListLikeType(present, checker);
}

/**
 * Refuses `spread` with `SpreadOperandNotList` when the static type of its
 * operand is not always a list (see {@link isAlwaysList}). Returns true when
 * it refused.
 */
function refuseSpreadOfNonList(spread: ts.SpreadElement, ctx: LowerContext): boolean {
  const type = ctx.checker.getTypeAtLocation(spread.expression);
  if (isAlwaysList(type, ctx.checker)) return false;
  ctx.diagnostics.push(
    makeDiag(
      LoweringDiagCode.SpreadOperandNotList,
      `'...' can only spread a list here, and this value is of type '${ctx.checker.typeToString(type)}'.`,
      spread
    )
  );
  return true;
}

/** Ambient interfaces that type a built-in and whose own members no lowerer takes. */
const TYPING_ONLY_INTERFACES = ["ConcatArray", "Iterator", "IterableIterator"];

/** True when `type` is one of the {@link TYPING_ONLY_INTERFACES}. */
function isTypingOnlyInterfaceType(type: ts.Type): boolean {
  return TYPING_ONLY_INTERFACES.some((name) => isAmbientInterfaceType(type, name));
}

/**
 * True when a value of `type` is a number, a boolean, a string, an enum member,
 * a list, a map, a buffer or one of the {@link TYPING_ONLY_INTERFACES}: also a
 * type parameter constrained to one, a union of such types, and a branded
 * primitive (an intersection of one primitive with object types that are not
 * built-in).
 */
function isBuiltinValueType(type: ts.Type, checker: ts.TypeChecker): boolean {
  const resolved = constraintOrSelf(type, checker);
  if (resolved !== type) return isBuiltinValueType(resolved, checker);
  if ((type.flags & BUILTIN_PRIMITIVE_FLAGS) !== 0) return true;
  if (isListLikeType(type, checker)) return true;
  if (isAmbientInterfaceType(type, "Map") || isBufferType(type) || isTypingOnlyInterfaceType(type)) return true;
  if (type.isUnion()) return type.types.every((t) => isBuiltinValueType(t, checker));
  if (type.isIntersection()) {
    const builtins = type.types.filter((t) => isBuiltinValueType(t, checker));
    return builtins.length === 1 && (builtins[0].flags & BUILTIN_PRIMITIVE_FLAGS) !== 0;
  }
  return false;
}

/**
 * The text of `type` for a diagnostic when its value is of a built-in type
 * (see {@link isBuiltinValueType}), nothing aside and literal types widened;
 * undefined for any other type.
 */
function builtinTypeText(type: ts.Type, ctx: LowerContext): string | undefined {
  if (!isBuiltinValueType(presentType(type, ctx.checker), ctx.checker)) return undefined;
  return ctx.checker.typeToString(ctx.checker.getBaseTypeOfLiteralType(ctx.checker.getNonNullableType(type)));
}

/**
 * True when no value of `type`, nothing aside, is a struct: a type with a call
 * signature, a built-in type (see {@link isBuiltinValueType}), a type parameter
 * constrained to one, or a union of such types. False for a union that also
 * holds any other type.
 */
function isNeverStruct(type: ts.Type, checker: ts.TypeChecker): boolean {
  const present = presentType(type, checker);
  if (present.isUnion()) return present.types.every((t) => isNeverStruct(t, checker));
  return present.getCallSignatures().length > 0 || isBuiltinValueType(present, checker);
}

/** {@link builtinTypeText} of the type of `receiver`. */
function builtinReceiverTypeText(receiver: ts.Expression, ctx: LowerContext): string | undefined {
  return builtinTypeText(ctx.checker.getTypeAtLocation(receiver), ctx);
}

/**
 * Refuses with `BuiltinMethodCallNotSupported` a call of method `name` on
 * `receiver` when the receiver is of a built-in type (see
 * {@link isBuiltinValueType}). It is called once every lowerer has declined the
 * call (`form` "declined"), and for a call written `x.m?.()`, `x["m"]()` or
 * `x["m"]?.()`, which is refused whatever the method. Returns true when it refused; false
 * leaves the call to the generic path.
 */
function refuseBuiltinMethodCall(
  expr: ts.CallExpression,
  receiver: ts.Expression,
  name: string,
  ctx: LowerContext,
  form: "declined" | "optionalCall" | "elementAccess" | "optionalElementAccess" = "declined"
): boolean {
  const typeText = builtinReceiverTypeText(receiver, ctx);
  if (typeText === undefined) return false;
  const unresolved = unresolvedContainerReason(ctx.checker.getTypeAtLocation(receiver), ctx);
  let message = `'.${name}()' on a value of type '${typeText}' is not supported.`;
  if (form === "optionalCall") {
    message = `Calling '.${name}' with '?.()' on a value of type '${typeText}' is not supported.`;
  } else if (form === "elementAccess") {
    message = `Calling '${name}' through '[...]' on a value of type '${typeText}' is not supported.`;
  } else if (form === "optionalElementAccess") {
    message = `Calling '${name}' through '[...]' with '?.()' on a value of type '${typeText}' is not supported.`;
  } else if (unresolved) {
    message = `'.${name}()' cannot be called on a value of type '${typeText}': ${unresolved}.`;
  }
  ctx.diagnostics.push(makeDiag(LoweringDiagCode.BuiltinMethodCallNotSupported, message, expr));
  return true;
}

/**
 * The reason a member of a list or map receiver of `type` cannot be lowered
 * when the list's element type, or the map's key or value type, does not
 * resolve; undefined for any other receiver. A generic type is read by its
 * constraint.
 */
function unresolvedContainerReason(receiverType: ts.Type, ctx: LowerContext): string | undefined {
  const type = presentType(receiverType, ctx.checker);
  if (isListLikeType(type, ctx.checker) && !resolveListTypeId(type, ctx)) {
    return "its element type does not resolve to a known type";
  }
  if (isAmbientInterfaceType(type, "Map") && !resolveMapTypeId(type, ctx)) {
    return "its key or value type does not resolve to a known type";
  }
  return undefined;
}

/** `expr` with any parentheses and non-null assertions around it removed. */
function skipParenthesesAndNonNull(expr: ts.Expression): ts.Expression {
  let current = expr;
  while (ts.isParenthesizedExpression(current) || ts.isNonNullExpression(current)) {
    current = current.expression;
  }
  return current;
}

function isStringType(type: ts.Type): boolean {
  if ((type.flags & ts.TypeFlags.StringLike) !== 0) return true;
  if (type.isUnion()) {
    const nonNullish = type.types.filter((t) => !(t.flags & ts.TypeFlags.Null) && !(t.flags & ts.TypeFlags.Undefined));
    return nonNullish.length === 1 && (nonNullish[0].flags & ts.TypeFlags.StringLike) !== 0;
  }
  return false;
}

function lowerStringMethodCall(
  expr: ts.CallExpression,
  propAccess: ts.PropertyAccessExpression,
  ctx: LowerContext
): boolean {
  const objType = ctx.checker.getTypeAtLocation(propAccess.expression);
  if (!isStringType(objType)) return false;

  const methodName = propAccess.name.text;

  switch (methodName) {
    case "charAt": {
      if (expr.arguments.length !== 1) {
        ctx.diagnostics.push(
          makeDiag(LoweringDiagCode.StringMethodWrongArgCount, ".charAt() requires exactly 1 argument", expr)
        );
        return true;
      }
      lowerExpression(propAccess.expression, ctx);
      lowerExpression(expr.arguments[0], ctx);
      ctx.ir.push({ kind: "HostCall", fnName: "$$str_charAt", argc: 2 });
      return true;
    }
    case "charCodeAt": {
      if (expr.arguments.length !== 1) {
        ctx.diagnostics.push(
          makeDiag(LoweringDiagCode.StringMethodWrongArgCount, ".charCodeAt() requires exactly 1 argument", expr)
        );
        return true;
      }
      lowerExpression(propAccess.expression, ctx);
      lowerExpression(expr.arguments[0], ctx);
      ctx.ir.push({ kind: "HostCall", fnName: "$$str_charCodeAt", argc: 2 });
      return true;
    }
    case "indexOf": {
      if (expr.arguments.length < 1 || expr.arguments.length > 2) {
        ctx.diagnostics.push(
          makeDiag(LoweringDiagCode.StringMethodWrongArgCount, ".indexOf() requires 1 or 2 arguments", expr)
        );
        return true;
      }
      lowerExpression(propAccess.expression, ctx);
      lowerExpression(expr.arguments[0], ctx);
      if (expr.arguments.length === 2) {
        lowerExpression(expr.arguments[1], ctx);
      } else {
        ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
      }
      ctx.ir.push({ kind: "HostCall", fnName: "$$str_indexOf", argc: 3 });
      return true;
    }
    case "lastIndexOf": {
      if (expr.arguments.length < 1 || expr.arguments.length > 2) {
        ctx.diagnostics.push(
          makeDiag(LoweringDiagCode.StringMethodWrongArgCount, ".lastIndexOf() requires 1 or 2 arguments", expr)
        );
        return true;
      }
      lowerExpression(propAccess.expression, ctx);
      lowerExpression(expr.arguments[0], ctx);
      if (expr.arguments.length === 2) {
        lowerExpression(expr.arguments[1], ctx);
      } else {
        ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
      }
      ctx.ir.push({ kind: "HostCall", fnName: "$$str_lastIndexOf", argc: 3 });
      return true;
    }
    case "slice": {
      if (expr.arguments.length > 2) {
        ctx.diagnostics.push(
          makeDiag(LoweringDiagCode.StringMethodWrongArgCount, ".slice() takes at most 2 arguments", expr)
        );
        return true;
      }
      lowerExpression(propAccess.expression, ctx);
      if (expr.arguments.length >= 1) {
        lowerExpression(expr.arguments[0], ctx);
      } else {
        ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
      }
      if (expr.arguments.length >= 2) {
        lowerExpression(expr.arguments[1], ctx);
      } else {
        ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
      }
      ctx.ir.push({ kind: "HostCall", fnName: "$$str_slice", argc: 3 });
      return true;
    }
    case "substring": {
      if (expr.arguments.length < 1 || expr.arguments.length > 2) {
        ctx.diagnostics.push(
          makeDiag(LoweringDiagCode.StringMethodWrongArgCount, ".substring() requires 1 or 2 arguments", expr)
        );
        return true;
      }
      lowerExpression(propAccess.expression, ctx);
      lowerExpression(expr.arguments[0], ctx);
      if (expr.arguments.length === 2) {
        lowerExpression(expr.arguments[1], ctx);
      } else {
        ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
      }
      ctx.ir.push({ kind: "HostCall", fnName: "$$str_substring", argc: 3 });
      return true;
    }
    case "toLowerCase": {
      if (expr.arguments.length !== 0) {
        ctx.diagnostics.push(
          makeDiag(LoweringDiagCode.StringMethodWrongArgCount, ".toLowerCase() takes no arguments", expr)
        );
        return true;
      }
      lowerExpression(propAccess.expression, ctx);
      ctx.ir.push({ kind: "HostCall", fnName: "$$str_toLowerCase", argc: 1 });
      return true;
    }
    case "toUpperCase": {
      if (expr.arguments.length !== 0) {
        ctx.diagnostics.push(
          makeDiag(LoweringDiagCode.StringMethodWrongArgCount, ".toUpperCase() takes no arguments", expr)
        );
        return true;
      }
      lowerExpression(propAccess.expression, ctx);
      ctx.ir.push({ kind: "HostCall", fnName: "$$str_toUpperCase", argc: 1 });
      return true;
    }
    case "trim": {
      if (expr.arguments.length !== 0) {
        ctx.diagnostics.push(makeDiag(LoweringDiagCode.StringMethodWrongArgCount, ".trim() takes no arguments", expr));
        return true;
      }
      lowerExpression(propAccess.expression, ctx);
      ctx.ir.push({ kind: "HostCall", fnName: "$$str_trim", argc: 1 });
      return true;
    }
    case "split": {
      if (expr.arguments.length < 1 || expr.arguments.length > 2) {
        ctx.diagnostics.push(
          makeDiag(LoweringDiagCode.StringMethodWrongArgCount, ".split() requires 1 or 2 arguments", expr)
        );
        return true;
      }
      lowerExpression(propAccess.expression, ctx);
      lowerExpression(expr.arguments[0], ctx);
      if (expr.arguments.length === 2) {
        lowerExpression(expr.arguments[1], ctx);
      } else {
        ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
      }
      ctx.ir.push({ kind: "HostCall", fnName: "$$str_split", argc: 3 });
      return true;
    }
    case "concat": {
      if (expr.arguments.length === 0) {
        lowerExpression(propAccess.expression, ctx);
        return true;
      }
      lowerExpression(propAccess.expression, ctx);
      for (const arg of expr.arguments) {
        lowerExpression(arg, ctx);
      }
      ctx.ir.push({ kind: "HostCall", fnName: "$$str_concat", argc: expr.arguments.length + 1 });
      return true;
    }
    case "toString":
    case "valueOf": {
      if (expr.arguments.length !== 0) {
        ctx.diagnostics.push(
          makeDiag(LoweringDiagCode.StringMethodWrongArgCount, `.${methodName}() takes no arguments`, expr)
        );
        return true;
      }
      lowerExpression(propAccess.expression, ctx);
      return true;
    }
    default:
      ctx.diagnostics.push(
        makeDiag(LoweringDiagCode.UnsupportedStringMethod, `Unsupported string method: .${methodName}()`, expr)
      );
      return true;
  }
}

function lowerMapMethodCall(
  expr: ts.CallExpression,
  propAccess: ts.PropertyAccessExpression,
  ctx: LowerContext
): boolean {
  const objType = ctx.checker.getTypeAtLocation(propAccess.expression);
  if (!resolveMapTypeId(objType, ctx)) return false;

  const methodName = propAccess.name.text;

  switch (methodName) {
    case "get": {
      if (expr.arguments.length !== 1) {
        ctx.diagnostics.push(
          makeDiag(LoweringDiagCode.MapMethodWrongArgCount, ".get() requires exactly 1 argument", expr)
        );
        return true;
      }
      lowerExpression(propAccess.expression, ctx);
      lowerExpression(expr.arguments[0], ctx);
      ctx.ir.push({ kind: "MapGet" });
      return true;
    }
    case "has": {
      if (expr.arguments.length !== 1) {
        ctx.diagnostics.push(
          makeDiag(LoweringDiagCode.MapMethodWrongArgCount, ".has() requires exactly 1 argument", expr)
        );
        return true;
      }
      lowerExpression(propAccess.expression, ctx);
      lowerExpression(expr.arguments[0], ctx);
      ctx.ir.push({ kind: "MapHas" });
      return true;
    }
    case "delete": {
      if (expr.arguments.length !== 1) {
        ctx.diagnostics.push(
          makeDiag(LoweringDiagCode.MapMethodWrongArgCount, ".delete() requires exactly 1 argument", expr)
        );
        return true;
      }
      // The value is whether the map held the key before the delete.
      const mapLocal = ctx.scopeStack.allocLocal();
      const keyLocal = ctx.scopeStack.allocLocal();
      const heldLocal = ctx.scopeStack.allocLocal();
      lowerExpression(propAccess.expression, ctx);
      ctx.ir.push({ kind: "StoreLocal", index: mapLocal });
      lowerExpression(expr.arguments[0], ctx);
      ctx.ir.push({ kind: "StoreLocal", index: keyLocal });
      ctx.ir.push({ kind: "LoadLocal", index: mapLocal });
      ctx.ir.push({ kind: "LoadLocal", index: keyLocal });
      ctx.ir.push({ kind: "MapHas" });
      ctx.ir.push({ kind: "StoreLocal", index: heldLocal });
      ctx.ir.push({ kind: "LoadLocal", index: mapLocal });
      ctx.ir.push({ kind: "LoadLocal", index: keyLocal });
      ctx.ir.push({ kind: "MapDelete" });
      ctx.ir.push({ kind: "Pop" });
      ctx.ir.push({ kind: "LoadLocal", index: heldLocal });
      return true;
    }
    case "set": {
      if (expr.arguments.length !== 2) {
        ctx.diagnostics.push(
          makeDiag(LoweringDiagCode.MapMethodWrongArgCount, ".set() requires exactly 2 arguments", expr)
        );
        return true;
      }
      lowerExpression(propAccess.expression, ctx);
      lowerExpression(expr.arguments[0], ctx);
      lowerStoredValue(expr.arguments[1], ctx);
      ctx.ir.push({ kind: "MapSet" });
      return true;
    }
    case "keys": {
      if (expr.arguments.length !== 0) {
        ctx.diagnostics.push(makeDiag(LoweringDiagCode.MapMethodWrongArgCount, ".keys() takes no arguments", expr));
        return true;
      }
      lowerExpression(propAccess.expression, ctx);
      ctx.ir.push({ kind: "HostCall", fnName: "$$map_keys", argc: 1 });
      return true;
    }
    case "values": {
      if (expr.arguments.length !== 0) {
        ctx.diagnostics.push(makeDiag(LoweringDiagCode.MapMethodWrongArgCount, ".values() takes no arguments", expr));
        return true;
      }
      lowerExpression(propAccess.expression, ctx);
      ctx.ir.push({ kind: "HostCall", fnName: "$$map_values", argc: 1 });
      return true;
    }
    case "clear": {
      if (expr.arguments.length !== 0) {
        ctx.diagnostics.push(makeDiag(LoweringDiagCode.MapMethodWrongArgCount, ".clear() takes no arguments", expr));
        return true;
      }
      lowerExpression(propAccess.expression, ctx);
      ctx.ir.push({ kind: "HostCall", fnName: "$$map_clear", argc: 1 });
      return true;
    }
    case "forEach": {
      if (expr.arguments.length !== 1) {
        ctx.diagnostics.push(
          makeDiag(LoweringDiagCode.MapMethodWrongArgCount, ".forEach() requires exactly 1 argument", expr)
        );
        return true;
      }
      lowerMapForEach(expr, propAccess, ctx);
      return true;
    }
    default:
      ctx.diagnostics.push(
        makeDiag(LoweringDiagCode.UnsupportedMapMethod, `Unsupported map method: .${methodName}()`, expr)
      );
      return true;
  }
}

function lowerMapForEach(expr: ts.CallExpression, propAccess: ts.PropertyAccessExpression, ctx: LowerContext): void {
  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);

  const keysLocal = ctx.scopeStack.allocLocal();
  const idxLocal = ctx.scopeStack.allocLocal();
  const lenLocal = ctx.scopeStack.allocLocal();
  const callbackLocal = ctx.scopeStack.allocLocal();
  const mapLocal = ctx.scopeStack.allocLocal();

  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: mapLocal });

  ctx.ir.push({ kind: "LoadLocal", index: mapLocal });
  ctx.ir.push({ kind: "HostCall", fnName: "$$map_keys", argc: 1 });
  ctx.ir.push({ kind: "StoreLocal", index: keysLocal });

  lowerExpression(expr.arguments[0], ctx);
  ctx.ir.push({ kind: "StoreLocal", index: callbackLocal });

  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });

  ctx.ir.push({ kind: "LoadLocal", index: keysLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "StoreLocal", index: lenLocal });

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "LoadLocal", index: lenLocal });
  const ltFn = resolveOperator(CoreOpId.LessThan, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!ltFn) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.CannotResolveOperatorForArrayMethod,
        "Cannot resolve < operator for map .forEach()",
        expr
      )
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: ltFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: callbackLocal });

  ctx.ir.push({ kind: "LoadLocal", index: mapLocal });
  ctx.ir.push({ kind: "LoadLocal", index: keysLocal });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "ListGet" });
  ctx.ir.push({ kind: "MapGet" });

  ctx.ir.push({ kind: "LoadLocal", index: keysLocal });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "ListGet" });

  ctx.ir.push({ kind: "CallIndirectArgs", argc: 2 });
  ctx.ir.push({ kind: "Pop" });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  const addFn = resolveOperator(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!addFn) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.CannotResolveOperatorForArrayMethod,
        "Cannot resolve + operator for map .forEach()",
        expr
      )
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: addFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: loopStart });

  ctx.ir.push({ kind: "Label", labelId: loopEnd });
  ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
}

/**
 * The callback-taking list methods other than `sort`, each mapped to what it
 * passes its callback, in order. A parameter after these receives nothing.
 */
const LIST_CALLBACK_ARGUMENTS: ReadonlyMap<string, readonly string[]> = new Map([
  ["map", ["the element", "its index"]],
  ["filter", ["the element", "its index"]],
  ["forEach", ["the element", "its index"]],
  ["some", ["the element", "its index"]],
  ["every", ["the element", "its index"]],
  ["find", ["the element", "its index"]],
  ["findIndex", ["the element", "its index"]],
  ["reduce", ["the accumulated value", "the element", "its index"]],
]);

/**
 * The declaration of the function `expr` evaluates to, when it is visible: an
 * arrow or function expression written in place, or an identifier naming a
 * function declaration or a `const` initialized with one. Undefined for any
 * other expression, such as a parameter of function type.
 */
function visibleFunctionDeclaration(expr: ts.Expression, ctx: LowerContext): ts.SignatureDeclaration | undefined {
  const callee = skipParenthesesAndNonNull(expr);
  if (ts.isArrowFunction(callee) || ts.isFunctionExpression(callee)) return callee;
  if (!ts.isIdentifier(callee)) return undefined;
  const symbol = resolveAliasedSymbol(ctx.checker.getSymbolAtLocation(callee), ctx.checker);
  for (const decl of symbol?.getDeclarations() ?? []) {
    if (ts.isFunctionDeclaration(decl) && decl.body) return decl;
    if (
      ts.isVariableDeclaration(decl) &&
      decl.initializer &&
      ts.isVariableDeclarationList(decl.parent) &&
      (decl.parent.flags & ts.NodeFlags.Const) !== 0
    ) {
      const init = skipParenthesesAndNonNull(decl.initializer);
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) return init;
    }
  }
  return undefined;
}

/** True when the body or another parameter of `decl` reads `param`; a destructured parameter always reads. */
function isParameterRead(param: ts.ParameterDeclaration, decl: ts.SignatureDeclaration, ctx: LowerContext): boolean {
  if (!ts.isIdentifier(param.name)) return true;
  const paramSymbol = ctx.checker.getSymbolAtLocation(param.name);
  if (!paramSymbol) return false;
  let read = false;
  const visit = (node: ts.Node): void => {
    if (read) return;
    if (ts.isIdentifier(node) && node !== param.name) {
      const symbol =
        ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
          ? ctx.checker.getShorthandAssignmentValueSymbol(node.parent)
          : ctx.checker.getSymbolAtLocation(node);
      if (symbol === paramSymbol) {
        read = true;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(decl, visit);
  return read;
}

/**
 * Refuses, with `CallbackParameterNotPassed`, a callback argument of a list
 * method in {@link LIST_CALLBACK_ARGUMENTS} whose visible declaration (see
 * {@link visibleFunctionDeclaration}) reads a parameter after those the method
 * passes, or declares a rest parameter. A callback with no visible declaration
 * is not checked. Returns true when it refused.
 */
function refuseCallbackParameterNotPassed(expr: ts.CallExpression, methodName: string, ctx: LowerContext): boolean {
  const passed = LIST_CALLBACK_ARGUMENTS.get(methodName);
  const callback = expr.arguments[0];
  if (passed === undefined || callback === undefined) return false;
  const decl = visibleFunctionDeclaration(callback, ctx);
  if (!decl) return false;
  const offending = decl.parameters.find(
    (p, i) => p.dotDotDotToken !== undefined || (i >= passed.length && isParameterRead(p, decl, ctx))
  );
  if (!offending) return false;
  const inPlace = decl === skipParenthesesAndNonNull(callback);
  ctx.diagnostics.push(
    makeDiag(
      LoweringDiagCode.CallbackParameterNotPassed,
      `'.${methodName}()' passes its callback ${passed.slice(0, -1).join(", ")} and ${passed[passed.length - 1]}, and nothing more, so a parameter after them, or a rest parameter, gets no value. Remove it; to use the list in the callback, keep the list in a variable the callback can see.`,
      inPlace ? offending : callback
    )
  );
  return true;
}

/**
 * Refuses, with `SortComparatorParameterCount`, a comparator passed to `sort`
 * that does not declare exactly two parameters: its visible declaration's
 * parameters (see {@link visibleFunctionDeclaration}), else those its type
 * declares. A rest parameter counts as other than two. Returns true when it
 * refused.
 */
function refuseSortComparatorParameterCount(expr: ts.CallExpression, ctx: LowerContext): boolean {
  const comparator = expr.arguments[0];
  if (comparator === undefined) return false;
  const twoParameters = (params: readonly ts.ParameterDeclaration[]): boolean =>
    params.length === 2 && params.every((p) => p.dotDotDotToken === undefined);
  const decl = visibleFunctionDeclaration(comparator, ctx);
  const fits = decl
    ? twoParameters(decl.parameters)
    : ctx.checker
        .getTypeAtLocation(comparator)
        .getCallSignatures()
        .every((sig) => {
          const params = sig.getDeclaration()?.parameters;
          return params ? twoParameters(params) : sig.getParameters().length === 2;
        });
  if (fits) return false;
  ctx.diagnostics.push(
    makeDiag(
      LoweringDiagCode.SortComparatorParameterCount,
      "'.sort()' calls its comparator with exactly two elements to compare, so the comparator must declare exactly two parameters.",
      comparator
    )
  );
  return true;
}

function lowerListMethodCall(
  expr: ts.CallExpression,
  propAccess: ts.PropertyAccessExpression,
  ctx: LowerContext
): boolean {
  const objType = ctx.checker.getTypeAtLocation(propAccess.expression);
  const listTypeId = resolveListTypeId(objType, ctx);
  if (!listTypeId) return false;

  const methodName = propAccess.name.text;
  if (refuseCallbackParameterNotPassed(expr, methodName, ctx)) {
    return true;
  }
  if (methodName === "sort" && refuseSortComparatorParameterCount(expr, ctx)) {
    return true;
  }

  switch (methodName) {
    case "push":
      lowerListPush(expr, propAccess, ctx);
      return true;
    case "indexOf":
      lowerListIndexOf(expr, propAccess, ctx);
      return true;
    case "includes":
      lowerListIncludes(expr, propAccess, ctx);
      return true;
    case "filter":
      lowerListFilter(expr, propAccess, listTypeId, ctx);
      return true;
    case "map":
      lowerListMap(expr, propAccess, ctx);
      return true;
    case "forEach":
      lowerListForEach(expr, propAccess, ctx);
      return true;
    case "some":
      lowerListSome(expr, propAccess, ctx);
      return true;
    case "every":
      lowerListEvery(expr, propAccess, ctx);
      return true;
    case "find":
      lowerListFind(expr, propAccess, ctx);
      return true;
    case "concat":
      lowerListConcat(expr, propAccess, listTypeId, ctx);
      return true;
    case "join":
      lowerListJoin(expr, propAccess, ctx);
      return true;
    case "reverse":
      lowerListReverse(expr, propAccess, ctx);
      return true;
    case "slice":
      lowerListSlice(expr, propAccess, listTypeId, ctx);
      return true;
    case "pop":
      lowerListPop(expr, propAccess, ctx);
      return true;
    case "shift":
      lowerListShift(expr, propAccess, ctx);
      return true;
    case "unshift":
      lowerListUnshift(expr, propAccess, ctx);
      return true;
    case "splice":
      lowerListSplice(expr, propAccess, listTypeId, ctx);
      return true;
    case "sort":
      lowerListSort(expr, propAccess, ctx);
      return true;
    case "lastIndexOf":
      lowerListLastIndexOf(expr, propAccess, ctx);
      return true;
    case "findIndex":
      lowerListFindIndex(expr, propAccess, ctx);
      return true;
    case "reduce":
      lowerListReduce(expr, propAccess, ctx);
      return true;
    case "toString":
      lowerListToString(expr, propAccess, ctx);
      return true;
    case "fill":
    case "copyWithin":
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.ArrayMethodNotSupported,
          `Array.${methodName}() is not supported (requires VM-level list mutation ops)`,
          expr
        )
      );
      return true;
    default:
      ctx.diagnostics.push(
        makeDiag(LoweringDiagCode.UnsupportedArrayMethod, `Unsupported array method: .${methodName}()`, expr)
      );
      return true;
  }
}

/** The number operators the list member lowerers compute indexes with, by host function name. */
interface ListIndexOperators {
  lt: string;
  gt: string;
  ge: string;
  add: string;
  sub: string;
}

/**
 * Resolves the {@link ListIndexOperators}. When one does not resolve, pushes
 * `CannotResolveOperatorForArrayMethod` at `diagNode` for `.member()` and
 * returns undefined.
 */
function resolveListIndexOperators(
  member: string,
  diagNode: ts.Node,
  ctx: LowerContext
): ListIndexOperators | undefined {
  const wanted: [keyof ListIndexOperators, string, string][] = [
    ["lt", CoreOpId.LessThan, "<"],
    ["gt", CoreOpId.GreaterThan, ">"],
    ["ge", CoreOpId.GreaterThanOrEqualTo, ">="],
    ["add", CoreOpId.Add, "+"],
    ["sub", CoreOpId.Subtract, "-"],
  ];
  const ops: Partial<ListIndexOperators> = {};
  for (const [key, opId, symbol] of wanted) {
    const fnName = resolveOperator(opId, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
    if (!fnName) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.CannotResolveOperatorForArrayMethod,
          `Cannot resolve ${symbol} operator for .${member}()`,
          diagNode
        )
      );
      return undefined;
    }
    ops[key] = fnName;
  }
  return ops as ListIndexOperators;
}

/**
 * Resolves the index in `local` as `slice` and `splice` take an index, and
 * stores it back: nothing becomes `omitted` (0, or the length in `lenLocal`);
 * the index is truncated toward zero, not-a-number becoming 0; a negative
 * truncated index counts from the end; the result is clamped to between 0
 * and the length.
 */
function emitResolveListIndex(
  local: number,
  lenLocal: number,
  omitted: "zero" | "length",
  ops: ListIndexOperators,
  ctx: LowerContext
): void {
  const presentLabel = allocLabel(ctx);
  const notNonNegativeLabel = allocLabel(ctx);
  const notANumberLabel = allocLabel(ctx);
  const truncatedLabel = allocLabel(ctx);
  const nonNegativeLabel = allocLabel(ctx);
  const doneLabel = allocLabel(ctx);
  const store = (): void => {
    ctx.ir.push({ kind: "StoreLocal", index: local });
  };
  const load = (index: number): void => {
    ctx.ir.push({ kind: "LoadLocal", index });
  };
  const zero = (): void => {
    ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  };
  const jump = (labelId: number): void => {
    ctx.ir.push({ kind: "Jump", labelId });
  };

  load(local);
  ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Nil });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: presentLabel });
  if (omitted === "zero") zero();
  else load(lenLocal);
  store();
  jump(doneLabel);

  // Truncate toward zero: floor a non-negative index, ceil a negative one.
  ctx.ir.push({ kind: "Label", labelId: presentLabel });
  load(local);
  zero();
  ctx.ir.push({ kind: "HostCall", fnName: ops.ge, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: notNonNegativeLabel });
  load(local);
  ctx.ir.push({ kind: "HostCall", fnName: "$$math_floor", argc: 1 });
  store();
  jump(truncatedLabel);
  ctx.ir.push({ kind: "Label", labelId: notNonNegativeLabel });
  load(local);
  zero();
  ctx.ir.push({ kind: "HostCall", fnName: ops.lt, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: notANumberLabel });
  load(local);
  ctx.ir.push({ kind: "HostCall", fnName: "$$math_ceil", argc: 1 });
  store();
  jump(truncatedLabel);
  ctx.ir.push({ kind: "Label", labelId: notANumberLabel });
  zero();
  store();
  jump(doneLabel);

  // A negative index counts from the end, at least 0; any other is at most the length.
  ctx.ir.push({ kind: "Label", labelId: truncatedLabel });
  load(local);
  zero();
  ctx.ir.push({ kind: "HostCall", fnName: ops.lt, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: nonNegativeLabel });
  load(local);
  load(lenLocal);
  ctx.ir.push({ kind: "HostCall", fnName: ops.add, argc: 2 });
  store();
  load(local);
  zero();
  ctx.ir.push({ kind: "HostCall", fnName: ops.lt, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: doneLabel });
  zero();
  store();
  jump(doneLabel);
  ctx.ir.push({ kind: "Label", labelId: nonNegativeLabel });
  load(local);
  load(lenLocal);
  ctx.ir.push({ kind: "HostCall", fnName: ops.gt, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: doneLabel });
  load(lenLocal);
  store();
  ctx.ir.push({ kind: "Label", labelId: doneLabel });
}

function lowerListPush(expr: ts.CallExpression, propAccess: ts.PropertyAccessExpression, ctx: LowerContext): void {
  if (expr.arguments.length !== 1) {
    ctx.diagnostics.push(makeDiag(LoweringDiagCode.PushRequiresOneArg, ".push() requires exactly 1 argument", expr));
    return;
  }
  lowerExpression(propAccess.expression, ctx);
  lowerStoredValue(expr.arguments[0], ctx);
  ctx.ir.push({ kind: "ListPush" });
  ctx.ir.push({ kind: "ListLen" });
}

function lowerListPop(expr: ts.CallExpression, propAccess: ts.PropertyAccessExpression, ctx: LowerContext): void {
  if (expr.arguments.length !== 0) {
    ctx.diagnostics.push(makeDiag(LoweringDiagCode.PopTakesNoArgs, ".pop() takes no arguments", expr));
    return;
  }
  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "ListPop" });
}

function lowerListShift(expr: ts.CallExpression, propAccess: ts.PropertyAccessExpression, ctx: LowerContext): void {
  if (expr.arguments.length !== 0) {
    ctx.diagnostics.push(makeDiag(LoweringDiagCode.ShiftTakesNoArgs, ".shift() takes no arguments", expr));
    return;
  }
  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "ListShift" });
}

function lowerListUnshift(expr: ts.CallExpression, propAccess: ts.PropertyAccessExpression, ctx: LowerContext): void {
  if (expr.arguments.length !== 1) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.UnshiftRequiresOneArg, ".unshift() requires exactly 1 argument", expr)
    );
    return;
  }
  const listLocal = ctx.scopeStack.allocLocal();
  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: listLocal });
  ctx.ir.push({ kind: "LoadLocal", index: listLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  lowerStoredValue(expr.arguments[0], ctx);
  ctx.ir.push({ kind: "ListInsert" });
  ctx.ir.push({ kind: "LoadLocal", index: listLocal });
  ctx.ir.push({ kind: "ListLen" });
}

function lowerListSplice(
  expr: ts.CallExpression,
  propAccess: ts.PropertyAccessExpression,
  listTypeId: string,
  ctx: LowerContext
): void {
  /**
   * Equivalent TS, with `resolve` as {@link emitResolveListIndex} and `clamp`
   * as {@link emitClampSpliceCount}:
   * @example
   *   if (start === undefined) return undefined;
   *   const s = resolve(start);
   *   const count = deleteCount === undefined ? arr.length - s : clamp(deleteCount, arr.length - s);
   *   const removed: T[] = [];
   *   for (let i = 0; i < count; i++) removed.push(arr.splice(s, 1)[0]);
   *   items.forEach((item, k) => arr.splice(s + k, 0, item));
   *   return removed;
   */
  if (expr.arguments.length < 1) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.SpliceRequiresAtLeastOneArg, ".splice() requires at least 1 argument (start)", expr)
    );
    return;
  }
  const ops = resolveListIndexOperators("splice", expr, ctx);
  if (!ops) return;

  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);

  const listLocal = ctx.scopeStack.allocLocal();
  const startLocal = ctx.scopeStack.allocLocal();
  const countLocal = ctx.scopeStack.allocLocal();
  const lenLocal = ctx.scopeStack.allocLocal();
  const resultLocal = ctx.scopeStack.allocLocal();
  const iLocal = ctx.scopeStack.allocLocal();

  // The receiver and every argument are evaluated once, in order, before the list changes.
  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: listLocal });
  const [startArg, countArg, ...itemArgs] = expr.arguments;
  lowerExpression(startArg, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: startLocal });
  if (countArg) {
    lowerExpression(countArg, ctx);
    ctx.ir.push({ kind: "StoreLocal", index: countLocal });
  }
  const itemLocals = itemArgs.map((item) => {
    const local = ctx.scopeStack.allocLocal();
    lowerStoredValue(item, ctx);
    ctx.ir.push({ kind: "StoreLocal", index: local });
    return local;
  });

  // A start that is nothing changes nothing, and the value is nothing.
  const startPresentLabel = allocLabel(ctx);
  const doneLabel = allocLabel(ctx);
  ctx.ir.push({ kind: "LoadLocal", index: startLocal });
  ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Nil });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: startPresentLabel });
  ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
  ctx.ir.push({ kind: "Jump", labelId: doneLabel });
  ctx.ir.push({ kind: "Label", labelId: startPresentLabel });

  ctx.ir.push({ kind: "LoadLocal", index: listLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "StoreLocal", index: lenLocal });
  emitResolveListIndex(startLocal, lenLocal, "zero", ops, ctx);

  // At most the elements after the start; an omitted count or one that is nothing takes them all.
  const countMaxLocal = ctx.scopeStack.allocLocal();
  ctx.ir.push({ kind: "LoadLocal", index: lenLocal });
  ctx.ir.push({ kind: "LoadLocal", index: startLocal });
  ctx.ir.push({ kind: "HostCall", fnName: ops.sub, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: countMaxLocal });
  if (countArg) {
    emitClampSpliceCount(countLocal, countMaxLocal, ops, ctx);
  } else {
    ctx.ir.push({ kind: "LoadLocal", index: countMaxLocal });
    ctx.ir.push({ kind: "StoreLocal", index: countLocal });
  }

  ctx.ir.push({ kind: "ListNew", typeId: listTypeId });
  ctx.ir.push({ kind: "StoreLocal", index: resultLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "StoreLocal", index: iLocal });

  ctx.ir.push({ kind: "Label", labelId: loopStart });
  ctx.ir.push({ kind: "LoadLocal", index: iLocal });
  ctx.ir.push({ kind: "LoadLocal", index: countLocal });
  ctx.ir.push({ kind: "HostCall", fnName: ops.lt, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: resultLocal });
  ctx.ir.push({ kind: "LoadLocal", index: listLocal });
  ctx.ir.push({ kind: "LoadLocal", index: startLocal });
  ctx.ir.push({ kind: "ListRemove" });
  ctx.ir.push({ kind: "ListPush" });
  ctx.ir.push({ kind: "StoreLocal", index: resultLocal });

  ctx.ir.push({ kind: "LoadLocal", index: iLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  ctx.ir.push({ kind: "HostCall", fnName: ops.add, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: iLocal });
  ctx.ir.push({ kind: "Jump", labelId: loopStart });
  ctx.ir.push({ kind: "Label", labelId: loopEnd });

  for (const itemLocal of itemLocals) {
    ctx.ir.push({ kind: "LoadLocal", index: listLocal });
    ctx.ir.push({ kind: "LoadLocal", index: startLocal });
    ctx.ir.push({ kind: "LoadLocal", index: itemLocal });
    ctx.ir.push({ kind: "ListInsert" });

    ctx.ir.push({ kind: "LoadLocal", index: startLocal });
    ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
    ctx.ir.push({ kind: "HostCall", fnName: ops.add, argc: 2 });
    ctx.ir.push({ kind: "StoreLocal", index: startLocal });
  }

  ctx.ir.push({ kind: "LoadLocal", index: resultLocal });
  ctx.ir.push({ kind: "Label", labelId: doneLabel });
}

/**
 * Resolves the delete count of `splice` in `countLocal` and stores it back:
 * nothing becomes the count in `maxLocal`, as an omitted count does; any
 * other count is floored and clamped to between 0 and that count, a
 * negative count and not-a-number becoming 0.
 */
function emitClampSpliceCount(countLocal: number, maxLocal: number, ops: ListIndexOperators, ctx: LowerContext): void {
  const presentLabel = allocLabel(ctx);
  const zeroLabel = allocLabel(ctx);
  const doneLabel = allocLabel(ctx);
  ctx.ir.push({ kind: "LoadLocal", index: countLocal });
  ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Nil });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: presentLabel });
  ctx.ir.push({ kind: "LoadLocal", index: maxLocal });
  ctx.ir.push({ kind: "StoreLocal", index: countLocal });
  ctx.ir.push({ kind: "Jump", labelId: doneLabel });
  ctx.ir.push({ kind: "Label", labelId: presentLabel });
  ctx.ir.push({ kind: "LoadLocal", index: countLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "HostCall", fnName: ops.gt, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: zeroLabel });
  ctx.ir.push({ kind: "LoadLocal", index: countLocal });
  ctx.ir.push({ kind: "HostCall", fnName: "$$math_floor", argc: 1 });
  ctx.ir.push({ kind: "StoreLocal", index: countLocal });
  ctx.ir.push({ kind: "LoadLocal", index: countLocal });
  ctx.ir.push({ kind: "LoadLocal", index: maxLocal });
  ctx.ir.push({ kind: "HostCall", fnName: ops.gt, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: doneLabel });
  ctx.ir.push({ kind: "LoadLocal", index: maxLocal });
  ctx.ir.push({ kind: "StoreLocal", index: countLocal });
  ctx.ir.push({ kind: "Jump", labelId: doneLabel });
  ctx.ir.push({ kind: "Label", labelId: zeroLabel });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "StoreLocal", index: countLocal });
  ctx.ir.push({ kind: "Label", labelId: doneLabel });
}

function lowerListSort(expr: ts.CallExpression, propAccess: ts.PropertyAccessExpression, ctx: LowerContext): void {
  /**
   * Equivalent TS:
   * @example
   *   for (let i = 1; i < arr.length; i++) {
   *     let j = i;
   *     while (j > 0 && compareFn(arr[j - 1], arr[j]) > 0) {
   *       [arr[j - 1], arr[j]] = [arr[j], arr[j - 1]];
   *       j--;
   *     }
   *   }
   *   return arr;
   */

  if (expr.arguments.length !== 1) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.SortRequiresComparatorFn, ".sort() requires a comparator function", expr)
    );
    return;
  }

  const loopOuter = allocLabel(ctx);
  const loopOuterEnd = allocLabel(ctx);
  const loopInner = allocLabel(ctx);
  const loopInnerEnd = allocLabel(ctx);

  const srcListLocal = ctx.scopeStack.allocLocal();
  const callbackLocal = ctx.scopeStack.allocLocal();
  const lenLocal = ctx.scopeStack.allocLocal();
  const iLocal = ctx.scopeStack.allocLocal();
  const jLocal = ctx.scopeStack.allocLocal();

  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: srcListLocal });

  lowerExpression(expr.arguments[0], ctx);
  ctx.ir.push({ kind: "StoreLocal", index: callbackLocal });

  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "StoreLocal", index: lenLocal });

  const ltFn = resolveOperator(CoreOpId.LessThan, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!ltFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve < operator for .sort()", expr)
    );
    return;
  }
  const addFn = resolveOperator(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!addFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve + operator for .sort()", expr)
    );
    return;
  }
  const subFn = resolveOperator(CoreOpId.Subtract, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!subFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve - operator for .sort()", expr)
    );
    return;
  }
  const leFn = resolveOperator(CoreOpId.LessThanOrEqualTo, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!leFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve <= operator for .sort()", expr)
    );
    return;
  }

  // i = 1
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  ctx.ir.push({ kind: "StoreLocal", index: iLocal });

  // LOOP_OUTER:
  ctx.ir.push({ kind: "Label", labelId: loopOuter });

  // if (!(i < len)) goto END
  ctx.ir.push({ kind: "LoadLocal", index: iLocal });
  ctx.ir.push({ kind: "LoadLocal", index: lenLocal });
  ctx.ir.push({ kind: "HostCall", fnName: ltFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopOuterEnd });

  // j = i
  ctx.ir.push({ kind: "LoadLocal", index: iLocal });
  ctx.ir.push({ kind: "StoreLocal", index: jLocal });

  // LOOP_INNER:
  ctx.ir.push({ kind: "Label", labelId: loopInner });

  // if (j <= 0) goto INNER_END
  ctx.ir.push({ kind: "LoadLocal", index: jLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "HostCall", fnName: leFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfTrue", labelId: loopInnerEnd });

  // cmp = callback(arr[j-1], arr[j])
  // CallIndirectArgs expects stack bottom-to-top: [callback, arg0, arg1]
  ctx.ir.push({ kind: "LoadLocal", index: callbackLocal });

  // arg0: arr[j - 1]
  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "LoadLocal", index: jLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  ctx.ir.push({ kind: "HostCall", fnName: subFn, argc: 2 });
  ctx.ir.push({ kind: "ListGet" });

  // arg1: arr[j]
  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "LoadLocal", index: jLocal });
  ctx.ir.push({ kind: "ListGet" });

  ctx.ir.push({ kind: "CallIndirectArgs", argc: 2 });

  // if (cmp <= 0) goto INNER_END
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "HostCall", fnName: leFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfTrue", labelId: loopInnerEnd });

  // LIST_SWAP(arr, j - 1, j)
  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "LoadLocal", index: jLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  ctx.ir.push({ kind: "HostCall", fnName: subFn, argc: 2 });
  ctx.ir.push({ kind: "LoadLocal", index: jLocal });
  ctx.ir.push({ kind: "ListSwap" });

  // j = j - 1
  ctx.ir.push({ kind: "LoadLocal", index: jLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  ctx.ir.push({ kind: "HostCall", fnName: subFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: jLocal });

  ctx.ir.push({ kind: "Jump", labelId: loopInner });

  // INNER_END:
  ctx.ir.push({ kind: "Label", labelId: loopInnerEnd });

  // i = i + 1
  ctx.ir.push({ kind: "LoadLocal", index: iLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  ctx.ir.push({ kind: "HostCall", fnName: addFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: iLocal });

  ctx.ir.push({ kind: "Jump", labelId: loopOuter });

  // END:
  ctx.ir.push({ kind: "Label", labelId: loopOuterEnd });

  // sort returns the same array
  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
}

function lowerListIndexOf(expr: ts.CallExpression, propAccess: ts.PropertyAccessExpression, ctx: LowerContext): void {
  /**
   * Equivalent TS:
   * @example
   *   let idx = 0;
   *   while (idx < arr.length) {
   *     if (arr[idx] === search) return idx; idx++;
   *   }
   *   return -1;
   */
  if (expr.arguments.length !== 1) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.IndexOfRequiresOneArg, ".indexOf() requires exactly 1 argument", expr)
    );
    return;
  }

  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);
  const foundLabel = allocLabel(ctx);

  const listLocal = ctx.scopeStack.allocLocal();
  const searchLocal = ctx.scopeStack.allocLocal();
  const idxLocal = ctx.scopeStack.allocLocal();
  const lenLocal = ctx.scopeStack.allocLocal();

  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: listLocal });
  lowerExpression(expr.arguments[0], ctx);
  ctx.ir.push({ kind: "StoreLocal", index: searchLocal });

  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });

  ctx.ir.push({ kind: "LoadLocal", index: listLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "StoreLocal", index: lenLocal });

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "LoadLocal", index: lenLocal });
  const ltFn = resolveOperator(CoreOpId.LessThan, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!ltFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve < operator for .indexOf()", expr)
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: ltFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: listLocal });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "ListGet" });
  ctx.ir.push({ kind: "LoadLocal", index: searchLocal });

  const searchType = ctx.checker.getTypeAtLocation(expr.arguments[0]);
  const searchTypeId = tsTypeToTypeId(searchType, ctx.checker, ctx.services, ctx.projectNamespace);
  const eqFn = searchTypeId ? resolveOperator(CoreOpId.EqualTo, [searchTypeId, searchTypeId], ctx.services) : undefined;
  if (!eqFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve === operator for .indexOf()", expr)
    );
    return;
  }
  emitHandOverAll([searchTypeId, searchTypeId], [], ctx);
  ctx.ir.push({ kind: "HostCall", fnName: eqFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfTrue", labelId: foundLabel });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  const addFn = resolveOperator(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!addFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve + operator for .indexOf()", expr)
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: addFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: loopStart });

  ctx.ir.push({ kind: "Label", labelId: foundLabel });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: allocLabel(ctx) });
  const doneLabel = ctx.nextLabelId - 1;

  ctx.ir.push({ kind: "Label", labelId: loopEnd });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(-1) });

  ctx.ir.push({ kind: "Label", labelId: doneLabel });
}

function lowerListFilter(
  expr: ts.CallExpression,
  propAccess: ts.PropertyAccessExpression,
  listTypeId: string,
  ctx: LowerContext
): void {
  /**
   * Equivalent TS:
   * @example
   *   const result: T[] = [];
   *   for (let i = 0; i < arr.length; i++) {
   *     const elem = arr[i]; if (callback(elem)) result.push(elem);
   *   }
   *   return result;
   */
  if (expr.arguments.length !== 1) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.FilterRequiresOneArg, ".filter() requires exactly 1 argument", expr)
    );
    return;
  }

  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);
  const skipLabel = allocLabel(ctx);

  const srcListLocal = ctx.scopeStack.allocLocal();
  const resultListLocal = ctx.scopeStack.allocLocal();
  const idxLocal = ctx.scopeStack.allocLocal();
  const lenLocal = ctx.scopeStack.allocLocal();
  const callbackLocal = ctx.scopeStack.allocLocal();

  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: srcListLocal });

  ctx.ir.push({ kind: "ListNew", typeId: listTypeId });
  ctx.ir.push({ kind: "StoreLocal", index: resultListLocal });

  lowerExpression(expr.arguments[0], ctx);
  ctx.ir.push({ kind: "StoreLocal", index: callbackLocal });

  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });

  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "StoreLocal", index: lenLocal });

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "LoadLocal", index: lenLocal });
  const ltFn = resolveOperator(CoreOpId.LessThan, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!ltFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve < operator for .filter()", expr)
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: ltFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "ListGet" });

  ctx.ir.push({ kind: "Dup" });

  ctx.ir.push({ kind: "LoadLocal", index: callbackLocal });
  ctx.ir.push({ kind: "Swap" });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "CallIndirectArgs", argc: 2 });

  emitCallbackResultJump(expr.arguments[0], false, skipLabel, ctx);

  ctx.ir.push({ kind: "LoadLocal", index: resultListLocal });
  ctx.ir.push({ kind: "Swap" });
  ctx.ir.push({ kind: "ListPush" });
  ctx.ir.push({ kind: "StoreLocal", index: resultListLocal });
  const afterPushLabel = allocLabel(ctx);
  ctx.ir.push({ kind: "Jump", labelId: afterPushLabel });

  ctx.ir.push({ kind: "Label", labelId: skipLabel });
  ctx.ir.push({ kind: "Pop" });

  ctx.ir.push({ kind: "Label", labelId: afterPushLabel });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  const addFn = resolveOperator(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!addFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve + operator for .filter()", expr)
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: addFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: loopStart });

  ctx.ir.push({ kind: "Label", labelId: loopEnd });
  ctx.ir.push({ kind: "LoadLocal", index: resultListLocal });
}

function lowerListMap(expr: ts.CallExpression, propAccess: ts.PropertyAccessExpression, ctx: LowerContext): void {
  /**
   * Equivalent TS:
   * @example
   *   const result: U[] = [];
   *   for (let i = 0; i < arr.length; i++) result.push(callback(arr[i]));
   *   return result;
   */
  if (expr.arguments.length !== 1) {
    ctx.diagnostics.push(makeDiag(LoweringDiagCode.MapRequiresOneArg, ".map() requires exactly 1 argument", expr));
    return;
  }

  const returnType = ctx.checker.getTypeAtLocation(expr);
  const resultListTypeId = resolveListTypeId(returnType, ctx);
  if (!resultListTypeId) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.CannotDetermineMapResultListType,
        "Cannot determine result list type for .map() (add a type annotation)",
        expr
      )
    );
    return;
  }

  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);

  const srcListLocal = ctx.scopeStack.allocLocal();
  const resultListLocal = ctx.scopeStack.allocLocal();
  const idxLocal = ctx.scopeStack.allocLocal();
  const lenLocal = ctx.scopeStack.allocLocal();
  const callbackLocal = ctx.scopeStack.allocLocal();

  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: srcListLocal });

  ctx.ir.push({ kind: "ListNew", typeId: resultListTypeId });
  ctx.ir.push({ kind: "StoreLocal", index: resultListLocal });

  lowerExpression(expr.arguments[0], ctx);
  ctx.ir.push({ kind: "StoreLocal", index: callbackLocal });

  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });

  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "StoreLocal", index: lenLocal });

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "LoadLocal", index: lenLocal });
  const ltFn = resolveOperator(CoreOpId.LessThan, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!ltFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve < operator for .map()", expr)
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: ltFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: callbackLocal });
  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "ListGet" });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "CallIndirectArgs", argc: 2 });

  ctx.ir.push({ kind: "LoadLocal", index: resultListLocal });
  ctx.ir.push({ kind: "Swap" });
  ctx.ir.push({ kind: "ListPush" });
  ctx.ir.push({ kind: "StoreLocal", index: resultListLocal });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  const addFn = resolveOperator(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!addFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve + operator for .map()", expr)
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: addFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: loopStart });

  ctx.ir.push({ kind: "Label", labelId: loopEnd });
  ctx.ir.push({ kind: "LoadLocal", index: resultListLocal });
}

function lowerListForEach(expr: ts.CallExpression, propAccess: ts.PropertyAccessExpression, ctx: LowerContext): void {
  /**
   * Equivalent TS:
   * @example
   *   for (let i = 0; i < arr.length; i++) callback(arr[i]);
   */
  if (expr.arguments.length !== 1) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.ForEachRequiresOneArg, ".forEach() requires exactly 1 argument", expr)
    );
    return;
  }

  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);

  const srcListLocal = ctx.scopeStack.allocLocal();
  const idxLocal = ctx.scopeStack.allocLocal();
  const lenLocal = ctx.scopeStack.allocLocal();
  const callbackLocal = ctx.scopeStack.allocLocal();

  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: srcListLocal });

  lowerExpression(expr.arguments[0], ctx);
  ctx.ir.push({ kind: "StoreLocal", index: callbackLocal });

  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });

  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "StoreLocal", index: lenLocal });

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "LoadLocal", index: lenLocal });
  const ltFn = resolveOperator(CoreOpId.LessThan, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!ltFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve < operator for .forEach()", expr)
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: ltFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: callbackLocal });
  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "ListGet" });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "CallIndirectArgs", argc: 2 });
  ctx.ir.push({ kind: "Pop" });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  const addFn = resolveOperator(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!addFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve + operator for .forEach()", expr)
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: addFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: loopStart });

  ctx.ir.push({ kind: "Label", labelId: loopEnd });
  ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });
}

function lowerListIncludes(expr: ts.CallExpression, propAccess: ts.PropertyAccessExpression, ctx: LowerContext): void {
  /**
   * Equivalent TS:
   * @example
   *   for (let i = 0; i < arr.length; i++) { if (arr[i] === search) return true; }
   *   return false;
   */
  if (expr.arguments.length !== 1) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.IncludesRequiresOneArg, ".includes() requires exactly 1 argument", expr)
    );
    return;
  }

  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);
  const foundLabel = allocLabel(ctx);
  const doneLabel = allocLabel(ctx);

  const listLocal = ctx.scopeStack.allocLocal();
  const searchLocal = ctx.scopeStack.allocLocal();
  const idxLocal = ctx.scopeStack.allocLocal();
  const lenLocal = ctx.scopeStack.allocLocal();

  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: listLocal });
  lowerExpression(expr.arguments[0], ctx);
  ctx.ir.push({ kind: "StoreLocal", index: searchLocal });

  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });

  ctx.ir.push({ kind: "LoadLocal", index: listLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "StoreLocal", index: lenLocal });

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "LoadLocal", index: lenLocal });
  const ltFn = resolveOperator(CoreOpId.LessThan, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!ltFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve < operator for .includes()", expr)
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: ltFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: listLocal });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "ListGet" });
  ctx.ir.push({ kind: "LoadLocal", index: searchLocal });

  const searchType = ctx.checker.getTypeAtLocation(expr.arguments[0]);
  const searchTypeId = tsTypeToTypeId(searchType, ctx.checker, ctx.services, ctx.projectNamespace);
  const eqFn = searchTypeId ? resolveOperator(CoreOpId.EqualTo, [searchTypeId, searchTypeId], ctx.services) : undefined;
  if (!eqFn) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.CannotResolveOperatorForArrayMethod,
        "Cannot resolve === operator for .includes()",
        expr
      )
    );
    return;
  }
  emitHandOverAll([searchTypeId, searchTypeId], [], ctx);
  ctx.ir.push({ kind: "HostCall", fnName: eqFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfTrue", labelId: foundLabel });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  const addFn = resolveOperator(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!addFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve + operator for .includes()", expr)
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: addFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: loopStart });

  ctx.ir.push({ kind: "Label", labelId: foundLabel });
  ctx.ir.push({ kind: "PushConst", value: TRUE_VALUE });
  ctx.ir.push({ kind: "Jump", labelId: doneLabel });

  ctx.ir.push({ kind: "Label", labelId: loopEnd });
  ctx.ir.push({ kind: "PushConst", value: FALSE_VALUE });

  ctx.ir.push({ kind: "Label", labelId: doneLabel });
}

function lowerListSome(expr: ts.CallExpression, propAccess: ts.PropertyAccessExpression, ctx: LowerContext): void {
  /**
   * Equivalent TS:
   * @example
   *   for (let i = 0; i < arr.length; i++) { if (callback(arr[i])) return true; }
   *   return false;
   */
  if (expr.arguments.length !== 1) {
    ctx.diagnostics.push(makeDiag(LoweringDiagCode.SomeRequiresOneArg, ".some() requires exactly 1 argument", expr));
    return;
  }

  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);
  const foundLabel = allocLabel(ctx);
  const doneLabel = allocLabel(ctx);

  const srcListLocal = ctx.scopeStack.allocLocal();
  const idxLocal = ctx.scopeStack.allocLocal();
  const lenLocal = ctx.scopeStack.allocLocal();
  const callbackLocal = ctx.scopeStack.allocLocal();

  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: srcListLocal });

  lowerExpression(expr.arguments[0], ctx);
  ctx.ir.push({ kind: "StoreLocal", index: callbackLocal });

  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });

  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "StoreLocal", index: lenLocal });

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "LoadLocal", index: lenLocal });
  const ltFn = resolveOperator(CoreOpId.LessThan, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!ltFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve < operator for .some()", expr)
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: ltFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: callbackLocal });
  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "ListGet" });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "CallIndirectArgs", argc: 2 });
  emitCallbackResultJump(expr.arguments[0], true, foundLabel, ctx);

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  const addFn = resolveOperator(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!addFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve + operator for .some()", expr)
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: addFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: loopStart });

  ctx.ir.push({ kind: "Label", labelId: foundLabel });
  ctx.ir.push({ kind: "PushConst", value: TRUE_VALUE });
  ctx.ir.push({ kind: "Jump", labelId: doneLabel });

  ctx.ir.push({ kind: "Label", labelId: loopEnd });
  ctx.ir.push({ kind: "PushConst", value: FALSE_VALUE });

  ctx.ir.push({ kind: "Label", labelId: doneLabel });
}

function lowerListEvery(expr: ts.CallExpression, propAccess: ts.PropertyAccessExpression, ctx: LowerContext): void {
  /**
   * Equivalent TS:
   * @example
   *   for (let i = 0; i < arr.length; i++) { if (!callback(arr[i])) return false; }
   *   return true;
   */
  if (expr.arguments.length !== 1) {
    ctx.diagnostics.push(makeDiag(LoweringDiagCode.EveryRequiresOneArg, ".every() requires exactly 1 argument", expr));
    return;
  }

  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);
  const failLabel = allocLabel(ctx);
  const doneLabel = allocLabel(ctx);

  const srcListLocal = ctx.scopeStack.allocLocal();
  const idxLocal = ctx.scopeStack.allocLocal();
  const lenLocal = ctx.scopeStack.allocLocal();
  const callbackLocal = ctx.scopeStack.allocLocal();

  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: srcListLocal });

  lowerExpression(expr.arguments[0], ctx);
  ctx.ir.push({ kind: "StoreLocal", index: callbackLocal });

  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });

  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "StoreLocal", index: lenLocal });

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "LoadLocal", index: lenLocal });
  const ltFn = resolveOperator(CoreOpId.LessThan, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!ltFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve < operator for .every()", expr)
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: ltFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: callbackLocal });
  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "ListGet" });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "CallIndirectArgs", argc: 2 });
  emitCallbackResultJump(expr.arguments[0], false, failLabel, ctx);

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  const addFn = resolveOperator(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!addFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve + operator for .every()", expr)
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: addFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: loopStart });

  ctx.ir.push({ kind: "Label", labelId: loopEnd });
  ctx.ir.push({ kind: "PushConst", value: TRUE_VALUE });
  ctx.ir.push({ kind: "Jump", labelId: doneLabel });

  ctx.ir.push({ kind: "Label", labelId: failLabel });
  ctx.ir.push({ kind: "PushConst", value: FALSE_VALUE });

  ctx.ir.push({ kind: "Label", labelId: doneLabel });
}

function lowerListFind(expr: ts.CallExpression, propAccess: ts.PropertyAccessExpression, ctx: LowerContext): void {
  /**
   * Equivalent TS:
   * @example
   *   for (let i = 0; i < arr.length; i++) {
   *     const elem = arr[i]; if (callback(elem)) return elem;
   *   }
   *   return undefined;
   */
  if (expr.arguments.length !== 1) {
    ctx.diagnostics.push(makeDiag(LoweringDiagCode.FindRequiresOneArg, ".find() requires exactly 1 argument", expr));
    return;
  }

  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);
  const foundLabel = allocLabel(ctx);
  const doneLabel = allocLabel(ctx);

  const srcListLocal = ctx.scopeStack.allocLocal();
  const idxLocal = ctx.scopeStack.allocLocal();
  const lenLocal = ctx.scopeStack.allocLocal();
  const callbackLocal = ctx.scopeStack.allocLocal();
  const elemLocal = ctx.scopeStack.allocLocal();

  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: srcListLocal });

  lowerExpression(expr.arguments[0], ctx);
  ctx.ir.push({ kind: "StoreLocal", index: callbackLocal });

  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });

  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "StoreLocal", index: lenLocal });

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "LoadLocal", index: lenLocal });
  const ltFn = resolveOperator(CoreOpId.LessThan, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!ltFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve < operator for .find()", expr)
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: ltFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "ListGet" });
  ctx.ir.push({ kind: "StoreLocal", index: elemLocal });

  ctx.ir.push({ kind: "LoadLocal", index: callbackLocal });
  ctx.ir.push({ kind: "LoadLocal", index: elemLocal });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "CallIndirectArgs", argc: 2 });
  emitCallbackResultJump(expr.arguments[0], true, foundLabel, ctx);

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  const addFn = resolveOperator(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!addFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve + operator for .find()", expr)
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: addFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: loopStart });

  ctx.ir.push({ kind: "Label", labelId: foundLabel });
  ctx.ir.push({ kind: "LoadLocal", index: elemLocal });
  ctx.ir.push({ kind: "Jump", labelId: doneLabel });

  ctx.ir.push({ kind: "Label", labelId: loopEnd });
  ctx.ir.push({ kind: "PushConst", value: NIL_VALUE });

  ctx.ir.push({ kind: "Label", labelId: doneLabel });
}

function lowerListConcat(
  expr: ts.CallExpression,
  propAccess: ts.PropertyAccessExpression,
  listTypeId: string,
  ctx: LowerContext
): void {
  /**
   * Equivalent TS:
   * @example
   *   const result: T[] = [...arr];
   *   for (const item of [args[0], args[1], ...]) {
   *     if (Array.isArray(item)) result.push(...item); else result.push(item);
   *   }
   *   return result;
   */
  const refusedSpreads = expr.arguments.filter((arg) => ts.isSpreadElement(arg) && refuseSpreadOfNonList(arg, ctx));
  if (refusedSpreads.length > 0) return;
  const ops = resolveListIndexOperators("concat", expr, ctx);
  if (!ops) return;

  const receiverLocal = ctx.scopeStack.allocLocal();
  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: receiverLocal });
  const argLocals = expr.arguments.map((arg) => {
    const local = ctx.scopeStack.allocLocal();
    const item = ts.isSpreadElement(arg) ? arg.expression : arg;
    const unwrapped = skipParenthesesAndNonNull(item);
    // An array literal is a list of the receiver's list type.
    if (ts.isArrayLiteralExpression(unwrapped)) lowerArrayLiteral(unwrapped, ctx, listTypeId);
    else lowerStoredValue(item, ctx);
    ctx.ir.push({ kind: "StoreLocal", index: local });
    return local;
  });

  const resultLocal = ctx.scopeStack.allocLocal();
  ctx.ir.push({ kind: "ListNew", typeId: listTypeId });
  ctx.ir.push({ kind: "StoreLocal", index: resultLocal });
  emitPushListElementsFrom(receiverLocal, 0, resultLocal, ctx, expr);

  expr.arguments.forEach((arg, i) => {
    if (!ts.isSpreadElement(arg)) {
      emitConcatItem(argLocals[i], resultLocal, ctx, expr);
      return;
    }
    // `...items`: each element of the spread list is an item.
    const loopStart = allocLabel(ctx);
    const loopEnd = allocLabel(ctx);
    const idxLocal = ctx.scopeStack.allocLocal();
    const itemLocal = ctx.scopeStack.allocLocal();
    ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
    ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
    ctx.ir.push({ kind: "Label", labelId: loopStart });
    ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
    ctx.ir.push({ kind: "LoadLocal", index: argLocals[i] });
    ctx.ir.push({ kind: "ListLen" });
    ctx.ir.push({ kind: "HostCall", fnName: ops.lt, argc: 2 });
    ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });
    ctx.ir.push({ kind: "LoadLocal", index: argLocals[i] });
    ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
    ctx.ir.push({ kind: "ListGet" });
    ctx.ir.push({ kind: "StoreLocal", index: itemLocal });
    emitConcatItem(itemLocal, resultLocal, ctx, expr);
    ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
    ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
    ctx.ir.push({ kind: "HostCall", fnName: ops.add, argc: 2 });
    ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
    ctx.ir.push({ kind: "Jump", labelId: loopStart });
    ctx.ir.push({ kind: "Label", labelId: loopEnd });
  });

  ctx.ir.push({ kind: "LoadLocal", index: resultLocal });
}

/**
 * Adds the `concat` item in `itemLocal` to the list in `resultLocal`: the
 * elements of an item that is a list when the call runs, any other item as
 * one element.
 */
function emitConcatItem(itemLocal: number, resultLocal: number, ctx: LowerContext, diagNode: ts.Node): void {
  const singleLabel = allocLabel(ctx);
  const doneLabel = allocLabel(ctx);
  ctx.ir.push({ kind: "LoadLocal", index: itemLocal });
  ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.List });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: singleLabel });
  emitPushListElementsFrom(itemLocal, 0, resultLocal, ctx, diagNode);
  ctx.ir.push({ kind: "Jump", labelId: doneLabel });
  ctx.ir.push({ kind: "Label", labelId: singleLabel });
  ctx.ir.push({ kind: "LoadLocal", index: resultLocal });
  ctx.ir.push({ kind: "LoadLocal", index: itemLocal });
  ctx.ir.push({ kind: "ListPush" });
  ctx.ir.push({ kind: "StoreLocal", index: resultLocal });
  ctx.ir.push({ kind: "Label", labelId: doneLabel });
}

function emitPushAllFromList(srcExpr: ts.Expression, resultLocal: number, ctx: LowerContext, diagNode: ts.Node): void {
  const srcLocal = ctx.scopeStack.allocLocal();
  lowerExpression(srcExpr, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: srcLocal });
  emitPushListElementsFrom(srcLocal, 0, resultLocal, ctx, diagNode);
}

/**
 * Pushes onto the list in `resultLocal` each element of the list in `srcLocal`
 * from index `start` on, in order. A diagnostic at `diagNode` reports an
 * operator that does not resolve.
 */
function emitPushListElementsFrom(
  srcLocal: number,
  start: number,
  resultLocal: number,
  ctx: LowerContext,
  diagNode: ts.Node
): void {
  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);

  const idxLocal = ctx.scopeStack.allocLocal();
  const lenLocal = ctx.scopeStack.allocLocal();

  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(start) });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });

  ctx.ir.push({ kind: "LoadLocal", index: srcLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "StoreLocal", index: lenLocal });

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "LoadLocal", index: lenLocal });
  const ltFn = resolveOperator(CoreOpId.LessThan, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!ltFn) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.CannotResolveOperatorForArrayMethod,
        "Cannot resolve < operator for .concat()",
        diagNode
      )
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: ltFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: resultLocal });
  ctx.ir.push({ kind: "LoadLocal", index: srcLocal });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "ListGet" });
  ctx.ir.push({ kind: "ListPush" });
  ctx.ir.push({ kind: "StoreLocal", index: resultLocal });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  const addFn = resolveOperator(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!addFn) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.CannotResolveOperatorForArrayMethod,
        "Cannot resolve + operator for .concat()",
        diagNode
      )
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: addFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: loopStart });

  ctx.ir.push({ kind: "Label", labelId: loopEnd });
}

function lowerListJoin(expr: ts.CallExpression, propAccess: ts.PropertyAccessExpression, ctx: LowerContext): void {
  if (expr.arguments.length > 1) {
    ctx.diagnostics.push(makeDiag(LoweringDiagCode.JoinTakesAtMostOneArg, ".join() takes at most 1 argument", expr));
    return;
  }

  const sepExpr = expr.arguments.length === 1 ? expr.arguments[0] : undefined;
  lowerListJoinWithSeparator(propAccess.expression, sepExpr, ctx, expr);
}

function lowerListJoinWithSeparator(
  listExpr: ts.Expression,
  sepExpr: ts.Expression | undefined,
  ctx: LowerContext,
  diagNode: ts.Node
): void {
  const addFnName = resolveOperator(CoreOpId.Add, [CoreTypeIds.String, CoreTypeIds.String], ctx.services);
  if (!addFnName) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.NoOverloadForStringConcat, "Cannot resolve string concatenation for .join()", diagNode)
    );
    return;
  }

  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);
  const skipSepLabel = allocLabel(ctx);

  const srcListLocal = ctx.scopeStack.allocLocal();
  const sepLocal = ctx.scopeStack.allocLocal();
  const resultLocal = ctx.scopeStack.allocLocal();
  const idxLocal = ctx.scopeStack.allocLocal();
  const lenLocal = ctx.scopeStack.allocLocal();

  lowerExpression(listExpr, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: srcListLocal });

  if (sepExpr) {
    lowerExpression(sepExpr, ctx);
    emitEnumMemberToText(ctx);
  } else {
    ctx.ir.push({ kind: "PushConst", value: mkStringValue(",") });
  }
  ctx.ir.push({ kind: "StoreLocal", index: sepLocal });

  ctx.ir.push({ kind: "PushConst", value: mkStringValue("") });
  ctx.ir.push({ kind: "StoreLocal", index: resultLocal });

  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });

  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "StoreLocal", index: lenLocal });

  const ltFn = resolveOperator(CoreOpId.LessThan, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!ltFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve < operator for .join()", diagNode)
    );
    return;
  }

  const eqFn = resolveOperator(CoreOpId.EqualTo, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!eqFn) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.CannotResolveOperatorForArrayMethod,
        "Cannot resolve === operator for .join()",
        diagNode
      )
    );
    return;
  }

  const addNumFn = resolveOperator(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!addNumFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve + operator for .join()", diagNode)
    );
    return;
  }

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "LoadLocal", index: lenLocal });
  ctx.ir.push({ kind: "HostCall", fnName: ltFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "HostCall", fnName: eqFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfTrue", labelId: skipSepLabel });

  ctx.ir.push({ kind: "LoadLocal", index: resultLocal });
  ctx.ir.push({ kind: "LoadLocal", index: sepLocal });
  ctx.ir.push({ kind: "HostCall", fnName: addFnName, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: resultLocal });

  ctx.ir.push({ kind: "Label", labelId: skipSepLabel });

  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "ListGet" });

  emitToStringForJoinElement(ctx, diagNode);

  ctx.ir.push({ kind: "LoadLocal", index: resultLocal });
  ctx.ir.push({ kind: "Swap" });
  ctx.ir.push({ kind: "HostCall", fnName: addFnName, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: resultLocal });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  ctx.ir.push({ kind: "HostCall", fnName: addNumFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: loopStart });

  ctx.ir.push({ kind: "Label", labelId: loopEnd });
  ctx.ir.push({ kind: "LoadLocal", index: resultLocal });
}

/** Core's shared conversion of a member of any enum to the text of its value, registered in `packages/core/src/runtime/conversions.ts`. */
const ENUM_TO_STRING_FN = "$$conv_enum_to_string";
/** Core's shared conversion of a member of any enum to its value, a number or a text, registered in `packages/core/src/runtime/conversions.ts`. */
const ENUM_TO_VALUE_FN = "$$conv_enum_to_value";

/**
 * Converts the element of a joined list on top of the stack to its text: an
 * enum member to the text of its value, any other element as a number is.
 */
function emitToStringForJoinElement(ctx: LowerContext, diagNode: ts.Node): void {
  const conversion = resolveSingleStepConversion(CoreTypeIds.Number, CoreTypeIds.String, ctx.services);
  if (!conversion) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.CannotConvertListElementToString,
        "Cannot convert list element to string for .join()",
        diagNode
      )
    );
    return;
  }
  const notEnumLabel = allocLabel(ctx);
  const doneLabel = allocLabel(ctx);
  ctx.ir.push({ kind: "Dup" });
  ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Enum });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: notEnumLabel });
  ctx.ir.push({ kind: "HostCall", fnName: ENUM_TO_STRING_FN, argc: 1 });
  ctx.ir.push({ kind: "Jump", labelId: doneLabel });
  ctx.ir.push({ kind: "Label", labelId: notEnumLabel });
  emitSingleStepConversion(conversion, ctx);
  ctx.ir.push({ kind: "Label", labelId: doneLabel });
}

function lowerListReverse(expr: ts.CallExpression, propAccess: ts.PropertyAccessExpression, ctx: LowerContext): void {
  /**
   * Equivalent TS:
   * @example
   *   for (let i = 0, j = arr.length - 1; i < j; i++, j--) [arr[i], arr[j]] = [arr[j], arr[i]];
   *   return arr;
   */
  if (expr.arguments.length !== 0) {
    ctx.diagnostics.push(makeDiag(LoweringDiagCode.ReverseTakesNoArgs, ".reverse() takes no arguments", expr));
    return;
  }
  const ops = resolveListIndexOperators("reverse", expr, ctx);
  if (!ops) return;

  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);

  const listLocal = ctx.scopeStack.allocLocal();
  const iLocal = ctx.scopeStack.allocLocal();
  const jLocal = ctx.scopeStack.allocLocal();

  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: listLocal });

  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "StoreLocal", index: iLocal });
  ctx.ir.push({ kind: "LoadLocal", index: listLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  ctx.ir.push({ kind: "HostCall", fnName: ops.sub, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: jLocal });

  ctx.ir.push({ kind: "Label", labelId: loopStart });
  ctx.ir.push({ kind: "LoadLocal", index: iLocal });
  ctx.ir.push({ kind: "LoadLocal", index: jLocal });
  ctx.ir.push({ kind: "HostCall", fnName: ops.lt, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: listLocal });
  ctx.ir.push({ kind: "LoadLocal", index: iLocal });
  ctx.ir.push({ kind: "LoadLocal", index: jLocal });
  ctx.ir.push({ kind: "ListSwap" });

  ctx.ir.push({ kind: "LoadLocal", index: iLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  ctx.ir.push({ kind: "HostCall", fnName: ops.add, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: iLocal });
  ctx.ir.push({ kind: "LoadLocal", index: jLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  ctx.ir.push({ kind: "HostCall", fnName: ops.sub, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: jLocal });
  ctx.ir.push({ kind: "Jump", labelId: loopStart });

  ctx.ir.push({ kind: "Label", labelId: loopEnd });
  ctx.ir.push({ kind: "LoadLocal", index: listLocal });
}

function lowerListSlice(
  expr: ts.CallExpression,
  propAccess: ts.PropertyAccessExpression,
  listTypeId: string,
  ctx: LowerContext
): void {
  /**
   * Equivalent TS, with `resolve` as {@link emitResolveListIndex}:
   * @example
   *   const s = resolve(start ?? 0), e = resolve(end ?? arr.length);
   *   const result: T[] = [];
   *   for (let i = s; i < e; i++) result.push(arr[i]);
   *   return result;
   */
  if (expr.arguments.length > 2) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.SliceTakesAtMostTwoArgs, ".slice() takes at most 2 arguments", expr)
    );
    return;
  }
  const ops = resolveListIndexOperators("slice", expr, ctx);
  if (!ops) return;

  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);

  const srcListLocal = ctx.scopeStack.allocLocal();
  const resultLocal = ctx.scopeStack.allocLocal();
  const idxLocal = ctx.scopeStack.allocLocal();
  const endLocal = ctx.scopeStack.allocLocal();
  const lenLocal = ctx.scopeStack.allocLocal();

  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: srcListLocal });
  const [startArg, endArg] = expr.arguments;
  if (startArg) {
    lowerExpression(startArg, ctx);
    ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  }
  if (endArg) {
    lowerExpression(endArg, ctx);
    ctx.ir.push({ kind: "StoreLocal", index: endLocal });
  }

  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "StoreLocal", index: lenLocal });
  if (startArg) {
    emitResolveListIndex(idxLocal, lenLocal, "zero", ops, ctx);
  } else {
    ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
    ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  }
  if (endArg) {
    emitResolveListIndex(endLocal, lenLocal, "length", ops, ctx);
  } else {
    ctx.ir.push({ kind: "LoadLocal", index: lenLocal });
    ctx.ir.push({ kind: "StoreLocal", index: endLocal });
  }

  ctx.ir.push({ kind: "ListNew", typeId: listTypeId });
  ctx.ir.push({ kind: "StoreLocal", index: resultLocal });

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "LoadLocal", index: endLocal });
  ctx.ir.push({ kind: "HostCall", fnName: ops.lt, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: resultLocal });
  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "ListGet" });
  ctx.ir.push({ kind: "ListPush" });
  ctx.ir.push({ kind: "StoreLocal", index: resultLocal });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  ctx.ir.push({ kind: "HostCall", fnName: ops.add, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: loopStart });

  ctx.ir.push({ kind: "Label", labelId: loopEnd });
  ctx.ir.push({ kind: "LoadLocal", index: resultLocal });
}

function lowerListLastIndexOf(
  expr: ts.CallExpression,
  propAccess: ts.PropertyAccessExpression,
  ctx: LowerContext
): void {
  if (expr.arguments.length !== 1) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.LastIndexOfRequiresOneArg, ".lastIndexOf() requires exactly 1 argument", expr)
    );
    return;
  }

  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);
  const foundLabel = allocLabel(ctx);
  const doneLabel = allocLabel(ctx);

  const listLocal = ctx.scopeStack.allocLocal();
  const searchLocal = ctx.scopeStack.allocLocal();
  const idxLocal = ctx.scopeStack.allocLocal();

  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: listLocal });
  lowerExpression(expr.arguments[0], ctx);
  ctx.ir.push({ kind: "StoreLocal", index: searchLocal });

  ctx.ir.push({ kind: "LoadLocal", index: listLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  const subFn = resolveOperator(CoreOpId.Subtract, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!subFn) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.CannotResolveOperatorForArrayMethod,
        "Cannot resolve - operator for .lastIndexOf()",
        expr
      )
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: subFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });

  const geFn = resolveOperator(CoreOpId.GreaterThanOrEqualTo, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!geFn) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.CannotResolveOperatorForArrayMethod,
        "Cannot resolve >= operator for .lastIndexOf()",
        expr
      )
    );
    return;
  }

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "HostCall", fnName: geFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: listLocal });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "ListGet" });
  ctx.ir.push({ kind: "LoadLocal", index: searchLocal });

  const searchType = ctx.checker.getTypeAtLocation(expr.arguments[0]);
  const searchTypeId = tsTypeToTypeId(searchType, ctx.checker, ctx.services, ctx.projectNamespace);
  const eqFn = searchTypeId ? resolveOperator(CoreOpId.EqualTo, [searchTypeId, searchTypeId], ctx.services) : undefined;
  if (!eqFn) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.CannotResolveOperatorForArrayMethod,
        "Cannot resolve === operator for .lastIndexOf()",
        expr
      )
    );
    return;
  }
  emitHandOverAll([searchTypeId, searchTypeId], [], ctx);
  ctx.ir.push({ kind: "HostCall", fnName: eqFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfTrue", labelId: foundLabel });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  ctx.ir.push({ kind: "HostCall", fnName: subFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: loopStart });

  ctx.ir.push({ kind: "Label", labelId: foundLabel });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: doneLabel });

  ctx.ir.push({ kind: "Label", labelId: loopEnd });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(-1) });

  ctx.ir.push({ kind: "Label", labelId: doneLabel });
}

function lowerListFindIndex(expr: ts.CallExpression, propAccess: ts.PropertyAccessExpression, ctx: LowerContext): void {
  if (expr.arguments.length !== 1) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.FindIndexRequiresOneArg, ".findIndex() requires exactly 1 argument", expr)
    );
    return;
  }

  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);
  const foundLabel = allocLabel(ctx);
  const doneLabel = allocLabel(ctx);

  const srcListLocal = ctx.scopeStack.allocLocal();
  const idxLocal = ctx.scopeStack.allocLocal();
  const lenLocal = ctx.scopeStack.allocLocal();
  const callbackLocal = ctx.scopeStack.allocLocal();

  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: srcListLocal });

  lowerExpression(expr.arguments[0], ctx);
  ctx.ir.push({ kind: "StoreLocal", index: callbackLocal });

  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });

  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "StoreLocal", index: lenLocal });

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "LoadLocal", index: lenLocal });
  const ltFn = resolveOperator(CoreOpId.LessThan, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!ltFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve < operator for .findIndex()", expr)
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: ltFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: callbackLocal });
  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "ListGet" });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "CallIndirectArgs", argc: 2 });
  emitCallbackResultJump(expr.arguments[0], true, foundLabel, ctx);

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  const addFn = resolveOperator(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!addFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve + operator for .findIndex()", expr)
    );
    return;
  }
  ctx.ir.push({ kind: "HostCall", fnName: addFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: loopStart });

  ctx.ir.push({ kind: "Label", labelId: foundLabel });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: doneLabel });

  ctx.ir.push({ kind: "Label", labelId: loopEnd });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(-1) });

  ctx.ir.push({ kind: "Label", labelId: doneLabel });
}

function lowerListReduce(expr: ts.CallExpression, propAccess: ts.PropertyAccessExpression, ctx: LowerContext): void {
  if (expr.arguments.length < 1 || expr.arguments.length > 2) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.ReduceRequiresOneOrTwoArgs, ".reduce() requires 1 or 2 arguments", expr)
    );
    return;
  }

  const hasInitialValue = expr.arguments.length === 2;

  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);

  const srcListLocal = ctx.scopeStack.allocLocal();
  const idxLocal = ctx.scopeStack.allocLocal();
  const lenLocal = ctx.scopeStack.allocLocal();
  const callbackLocal = ctx.scopeStack.allocLocal();
  const accLocal = ctx.scopeStack.allocLocal();

  lowerExpression(propAccess.expression, ctx);
  ctx.ir.push({ kind: "StoreLocal", index: srcListLocal });

  lowerExpression(expr.arguments[0], ctx);
  ctx.ir.push({ kind: "StoreLocal", index: callbackLocal });

  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "StoreLocal", index: lenLocal });

  if (hasInitialValue) {
    lowerExpression(expr.arguments[1], ctx);
    ctx.ir.push({ kind: "StoreLocal", index: accLocal });
    ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
    ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  } else {
    ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
    ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
    ctx.ir.push({ kind: "ListGet" });
    ctx.ir.push({ kind: "StoreLocal", index: accLocal });
    ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
    ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  }

  const ltFn = resolveOperator(CoreOpId.LessThan, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!ltFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve < operator for .reduce()", expr)
    );
    return;
  }

  const addFn = resolveOperator(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!addFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve + operator for .reduce()", expr)
    );
    return;
  }

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "LoadLocal", index: lenLocal });
  ctx.ir.push({ kind: "HostCall", fnName: ltFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  ctx.ir.push({ kind: "LoadLocal", index: callbackLocal });
  ctx.ir.push({ kind: "LoadLocal", index: accLocal });
  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "ListGet" });
  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "CallIndirectArgs", argc: 3 });
  ctx.ir.push({ kind: "StoreLocal", index: accLocal });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  ctx.ir.push({ kind: "HostCall", fnName: addFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: loopStart });

  ctx.ir.push({ kind: "Label", labelId: loopEnd });
  ctx.ir.push({ kind: "LoadLocal", index: accLocal });
}

function lowerListToString(expr: ts.CallExpression, propAccess: ts.PropertyAccessExpression, ctx: LowerContext): void {
  if (expr.arguments.length !== 0) {
    ctx.diagnostics.push(makeDiag(LoweringDiagCode.ArrayToStringTakesNoArgs, ".toString() takes no arguments", expr));
    return;
  }

  lowerListJoinWithSeparator(propAccess.expression, undefined, ctx, expr);
}

function isNullOrUndefinedLiteral(node: ts.Expression): boolean {
  if (node.kind === ts.SyntaxKind.NullKeyword) return true;
  return ts.isIdentifier(node) && node.text === "undefined";
}

function lowerNullableNilComparison(expr: ts.BinaryExpression, opId: string, ctx: LowerContext): boolean {
  const leftIsNil = isNullOrUndefinedLiteral(expr.left);
  const rightIsNil = isNullOrUndefinedLiteral(expr.right);
  if (!leftIsNil && !rightIsNil) return false;
  if (leftIsNil && rightIsNil) return false;

  const valueNode = leftIsNil ? expr.right : expr.left;
  const valueTypeId = resolveExpressionTypeId(valueNode, ctx);
  if (!valueTypeId) return false;

  const valueDef = ctx.services.runtime.types.get(valueTypeId);
  if (!valueDef) return false;

  if (!valueDef.nullable) {
    const baseType = valueDef.coreType;
    if (baseType !== NativeType.Struct && baseType !== NativeType.List && baseType !== NativeType.Map) {
      return false;
    }
  }

  lowerExpression(valueNode, ctx);
  ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Nil });
  if (opId === CoreOpId.NotEqualTo) {
    const notFn = resolveOperator(CoreOpId.Not, [CoreTypeIds.Boolean], ctx.services);
    if (notFn) {
      ctx.ir.push({ kind: "HostCall", fnName: notFn, argc: 1 });
    } else {
      ctx.diagnostics.push(
        makeDiag(LoweringDiagCode.UnsupportedOperator, "Missing not() operator for !== nil comparison", expr)
      );
    }
  }
  return true;
}

function lowerBinaryExpression(expr: ts.BinaryExpression, ctx: LowerContext): void {
  if (
    expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
    expr.operatorToken.kind === ts.SyntaxKind.BarBarToken
  ) {
    lowerShortCircuit(expr, ctx);
    return;
  }

  if (expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
    lowerNullishCoalescing(expr, ctx);
    return;
  }

  if (lowerTypeofComparison(expr, ctx)) {
    return;
  }

  if (expr.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword) {
    lowerInstanceOf(expr, ctx);
    return;
  }

  const opId = tsOperatorToOpId(expr.operatorToken.kind);
  if (!opId) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.UnsupportedOperator,
        `Unsupported operator: ${ts.SyntaxKind[expr.operatorToken.kind]}`,
        expr.operatorToken
      )
    );
    return;
  }

  if (opId === CoreOpId.EqualTo || opId === CoreOpId.NotEqualTo) {
    const nilSide = lowerNullableNilComparison(expr, opId, ctx);
    if (nilSide) return;
  }

  lowerExpression(expr.left, ctx);
  lowerExpression(expr.right, ctx);

  emitBinaryOperatorForNodes(opId, expr.left, expr.right, expr, ctx);
}

const MATH_CONSTANTS = new Map<string, number>([
  // biome-ignore lint/suspicious/noApproximativeNumericConstant: compile-time constant
  ["E", 2.718281828459045],
  // biome-ignore lint/suspicious/noApproximativeNumericConstant: compile-time constant
  ["LN10", 2.302585092994046],
  // biome-ignore lint/suspicious/noApproximativeNumericConstant: compile-time constant
  ["LN2", 0.6931471805599453],
  // biome-ignore lint/suspicious/noApproximativeNumericConstant: compile-time constant
  ["LOG2E", 1.4426950408889634],
  // biome-ignore lint/suspicious/noApproximativeNumericConstant: compile-time constant
  ["LOG10E", 0.4342944819032518],
  // biome-ignore lint/suspicious/noApproximativeNumericConstant: compile-time constant
  ["PI", 3.141592653589793],
  // biome-ignore lint/suspicious/noApproximativeNumericConstant: compile-time constant
  ["SQRT1_2", 0.7071067811865476],
  // biome-ignore lint/suspicious/noApproximativeNumericConstant: compile-time constant
  ["SQRT2", 1.4142135623730951],
]);

const MATH_UNARY_METHODS = new Map<string, string>([
  ["abs", "$$math_abs"],
  ["acos", "$$math_acos"],
  ["asin", "$$math_asin"],
  ["atan", "$$math_atan"],
  ["ceil", "$$math_ceil"],
  ["cos", "$$math_cos"],
  ["exp", "$$math_exp"],
  ["floor", "$$math_floor"],
  ["log", "$$math_log"],
  ["round", "$$math_round"],
  ["sin", "$$math_sin"],
  ["sqrt", "$$math_sqrt"],
  ["tan", "$$math_tan"],
]);

const MATH_BINARY_METHODS = new Map<string, string>([
  ["atan2", "$$math_atan2"],
  ["max", "$$math_max"],
  ["min", "$$math_min"],
  ["pow", "$$math_pow"],
]);

function isMathGlobal(expr: ts.Expression, ctx: LowerContext): boolean {
  if (!ts.isIdentifier(expr) || expr.text !== "Math") return false;
  const sym = ctx.checker.getSymbolAtLocation(expr);
  if (!sym) return false;
  const decls = sym.getDeclarations();
  if (!decls || decls.length === 0) return false;
  for (const d of decls) {
    if (ts.isVariableDeclaration(d) || ts.isInterfaceDeclaration(d)) {
      const sf = d.getSourceFile();
      if (sf.isDeclarationFile || sf.fileName.includes("lib.")) return true;
    }
  }
  return false;
}

function isArrayGlobal(expr: ts.Expression, ctx: LowerContext): boolean {
  if (!ts.isIdentifier(expr) || expr.text !== "Array") return false;
  const sym = ctx.checker.getSymbolAtLocation(expr);
  if (!sym) return false;
  const decls = sym.getDeclarations();
  if (!decls || decls.length === 0) return false;
  for (const d of decls) {
    if (ts.isVariableDeclaration(d) || ts.isInterfaceDeclaration(d)) {
      const sf = d.getSourceFile();
      if (sf.isDeclarationFile || sf.fileName.includes("lib.")) return true;
    }
  }
  return false;
}

function lowerArrayFromCall(
  expr: ts.CallExpression,
  propAccess: ts.PropertyAccessExpression,
  ctx: LowerContext
): boolean {
  if (!isArrayGlobal(propAccess.expression, ctx)) return false;
  if (propAccess.name.text !== "from") return false;

  if (expr.arguments.length < 1 || expr.arguments.length > 2) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.ArrayFromRequiresOneOrTwoArgs, "Array.from() requires 1 or 2 arguments", expr)
    );
    return true;
  }

  const sourceType = ctx.checker.getTypeAtLocation(expr.arguments[0]);
  const sourceListTypeId = resolveListTypeId(sourceType, ctx);
  if (!sourceListTypeId) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.ArrayFromNonListSource,
        "Array.from() source must be an array/list type",
        expr.arguments[0]
      )
    );
    return true;
  }

  const returnType = ctx.checker.getTypeAtLocation(expr);
  const resultListTypeId = resolveListTypeId(returnType, ctx);
  if (!resultListTypeId) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.CannotDetermineArrayFromResultListType,
        "Cannot determine result list type for Array.from() (add a type annotation)",
        expr
      )
    );
    return true;
  }

  const hasMapFn = expr.arguments.length === 2;

  const loopStart = allocLabel(ctx);
  const loopEnd = allocLabel(ctx);

  const srcListLocal = ctx.scopeStack.allocLocal();
  const resultListLocal = ctx.scopeStack.allocLocal();
  const idxLocal = ctx.scopeStack.allocLocal();
  const lenLocal = ctx.scopeStack.allocLocal();

  lowerExpression(expr.arguments[0], ctx);
  ctx.ir.push({ kind: "StoreLocal", index: srcListLocal });

  ctx.ir.push({ kind: "ListNew", typeId: resultListTypeId });
  ctx.ir.push({ kind: "StoreLocal", index: resultListLocal });

  let callbackLocal: number | undefined;
  if (hasMapFn) {
    callbackLocal = ctx.scopeStack.allocLocal();
    lowerExpression(expr.arguments[1], ctx);
    ctx.ir.push({ kind: "StoreLocal", index: callbackLocal });
  }

  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(0) });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });

  ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
  ctx.ir.push({ kind: "ListLen" });
  ctx.ir.push({ kind: "StoreLocal", index: lenLocal });

  ctx.ir.push({ kind: "Label", labelId: loopStart });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "LoadLocal", index: lenLocal });
  const ltFn = resolveOperator(CoreOpId.LessThan, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!ltFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve < operator for Array.from()", expr)
    );
    return true;
  }
  ctx.ir.push({ kind: "HostCall", fnName: ltFn, argc: 2 });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: loopEnd });

  if (hasMapFn) {
    ctx.ir.push({ kind: "LoadLocal", index: callbackLocal! });
    ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
    ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
    ctx.ir.push({ kind: "ListGet" });
    ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
    ctx.ir.push({ kind: "CallIndirectArgs", argc: 2 });
  } else {
    ctx.ir.push({ kind: "LoadLocal", index: srcListLocal });
    ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
    ctx.ir.push({ kind: "ListGet" });
  }

  ctx.ir.push({ kind: "LoadLocal", index: resultListLocal });
  ctx.ir.push({ kind: "Swap" });
  ctx.ir.push({ kind: "ListPush" });
  ctx.ir.push({ kind: "StoreLocal", index: resultListLocal });

  ctx.ir.push({ kind: "LoadLocal", index: idxLocal });
  ctx.ir.push({ kind: "PushConst", value: mkNumberValue(1) });
  const addFn = resolveOperator(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number], ctx.services);
  if (!addFn) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.CannotResolveOperatorForArrayMethod, "Cannot resolve + operator for Array.from()", expr)
    );
    return true;
  }
  ctx.ir.push({ kind: "HostCall", fnName: addFn, argc: 2 });
  ctx.ir.push({ kind: "StoreLocal", index: idxLocal });
  ctx.ir.push({ kind: "Jump", labelId: loopStart });

  ctx.ir.push({ kind: "Label", labelId: loopEnd });
  ctx.ir.push({ kind: "LoadLocal", index: resultListLocal });
  return true;
}

function lowerArrayIsArrayCall(
  expr: ts.CallExpression,
  propAccess: ts.PropertyAccessExpression,
  ctx: LowerContext
): boolean {
  if (!isArrayGlobal(propAccess.expression, ctx)) return false;
  if (propAccess.name.text !== "isArray") return false;

  lowerExpression(expr.arguments[0], ctx);
  ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.List });
  return true;
}

function lowerBufferIsBufferCall(
  expr: ts.CallExpression,
  propAccess: ts.PropertyAccessExpression,
  ctx: LowerContext
): boolean {
  if (!isBufferGlobal(propAccess.expression, ctx)) return false;
  if (propAccess.name.text !== "isBuffer") return false;

  lowerExpression(expr.arguments[0], ctx);
  ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Buffer });
  return true;
}

function lowerMathCall(expr: ts.CallExpression, propAccess: ts.PropertyAccessExpression, ctx: LowerContext): boolean {
  if (!isMathGlobal(propAccess.expression, ctx)) return false;

  const methodName = propAccess.name.text;

  if (methodName === "random") {
    if (expr.arguments.length !== 0) {
      ctx.diagnostics.push(
        makeDiag(LoweringDiagCode.MathMethodWrongArgCount, "Math.random() takes no arguments", expr)
      );
      return true;
    }
    ctx.ir.push({ kind: "HostCall", fnName: "$$math_random", argc: 0 });
    return true;
  }

  const unaryFn = MATH_UNARY_METHODS.get(methodName);
  if (unaryFn) {
    if (expr.arguments.length !== 1) {
      ctx.diagnostics.push(
        makeDiag(LoweringDiagCode.MathMethodWrongArgCount, `Math.${methodName}() requires exactly 1 argument`, expr)
      );
      return true;
    }
    lowerExpression(expr.arguments[0], ctx);
    ctx.ir.push({ kind: "HostCall", fnName: unaryFn, argc: 1 });
    return true;
  }

  const binaryFn = MATH_BINARY_METHODS.get(methodName);
  if (binaryFn) {
    if (expr.arguments.length !== 2) {
      ctx.diagnostics.push(
        makeDiag(LoweringDiagCode.MathMinMaxRequiresTwoArgs, `Math.${methodName}() requires exactly 2 arguments`, expr)
      );
      return true;
    }
    lowerExpression(expr.arguments[0], ctx);
    lowerExpression(expr.arguments[1], ctx);
    ctx.ir.push({ kind: "HostCall", fnName: binaryFn, argc: 2 });
    return true;
  }

  ctx.diagnostics.push(makeDiag(LoweringDiagCode.UnsupportedMathMethod, `Math.${methodName}() is not supported`, expr));
  return true;
}

function isBufferGlobal(expr: ts.Expression, ctx: LowerContext): boolean {
  if (!ts.isIdentifier(expr) || expr.text !== "Buffer") return false;
  const sym = ctx.checker.getSymbolAtLocation(expr);
  if (!sym) return false;
  const decls = sym.getDeclarations();
  if (!decls || decls.length === 0) return false;
  for (const d of decls) {
    if (ts.isVariableDeclaration(d) || ts.isInterfaceDeclaration(d)) {
      const sf = d.getSourceFile();
      if (sf.isDeclarationFile || sf.fileName.includes("lib.")) return true;
    }
  }
  return false;
}

function isBufferType(type: ts.Type): boolean {
  return isAmbientInterfaceType(type, "Buffer");
}

/** True when `type` is the interface named `name` that a declaration file declares, such as the ambient `Map`. */
function isAmbientInterfaceType(type: ts.Type, name: string): boolean {
  const sym = type.getSymbol();
  if (!sym || sym.name !== name) return false;
  const decls = sym.getDeclarations();
  if (!decls || decls.length === 0) return false;
  for (const d of decls) {
    if (ts.isInterfaceDeclaration(d) && d.getSourceFile().isDeclarationFile) return true;
  }
  return false;
}

function lowerBufferConstructorCall(
  expr: ts.CallExpression,
  propAccess: ts.PropertyAccessExpression,
  ctx: LowerContext
): boolean {
  if (!isBufferGlobal(propAccess.expression, ctx)) return false;

  const methodName = propAccess.name.text;
  const constructors = new Map<string, string>([
    ["from", "$$buf_from"],
    ["fromHex", "$$buf_fromHex"],
    ["fromString", "$$buf_fromString"],
  ]);
  const fnName = constructors.get(methodName);
  if (!fnName) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.UnsupportedBufferMethod, `Buffer.${methodName}() is not supported`, expr)
    );
    return true;
  }

  if (expr.arguments.length !== 1) {
    ctx.diagnostics.push(
      makeDiag(LoweringDiagCode.BufferMethodWrongArgCount, `Buffer.${methodName}() requires exactly 1 argument`, expr)
    );
    return true;
  }

  lowerExpression(expr.arguments[0], ctx);
  ctx.ir.push({ kind: "HostCall", fnName, argc: 1 });
  return true;
}

function lowerBufferMethodCall(
  expr: ts.CallExpression,
  propAccess: ts.PropertyAccessExpression,
  ctx: LowerContext
): boolean {
  const objType = ctx.checker.getTypeAtLocation(propAccess.expression);
  if (!isBufferType(objType)) return false;

  const methodName = propAccess.name.text;

  if (methodName === "length") {
    if (expr.arguments.length !== 0) {
      ctx.diagnostics.push(makeDiag(LoweringDiagCode.BufferMethodWrongArgCount, ".length() takes no arguments", expr));
      return true;
    }
    lowerExpression(propAccess.expression, ctx);
    ctx.ir.push({ kind: "HostCall", fnName: "$$buf_length", argc: 1 });
    return true;
  }

  if (methodName === "get") {
    if (expr.arguments.length !== 1) {
      ctx.diagnostics.push(
        makeDiag(LoweringDiagCode.BufferMethodWrongArgCount, ".get() requires exactly 1 argument", expr)
      );
      return true;
    }
    lowerExpression(propAccess.expression, ctx);
    lowerExpression(expr.arguments[0], ctx);
    ctx.ir.push({ kind: "HostCall", fnName: "$$buf_get", argc: 2 });
    return true;
  }

  ctx.diagnostics.push(
    makeDiag(LoweringDiagCode.UnsupportedBufferMethod, `Buffer.${methodName}() is not supported`, expr)
  );
  return true;
}

/**
 * What a member access, `o.k` or `o[key]`, reads, as
 * {@link classifyMemberAccess} decides it. The read, a destructured name, a
 * store and a link of a store's chain each act on the kind.
 */
type MemberAccess =
  /** An argument of the action, held in local `index`. */
  | { readonly kind: "actionParameter"; readonly index: number }
  | { readonly kind: "mathConstant"; readonly value: number }
  /** Any other member of `Math`. */
  | { readonly kind: "mathMember" }
  | { readonly kind: "enumMember"; readonly value: Value }
  /** A member of an enum object that is no member of the enum. */
  | { readonly kind: "enumObject" }
  /** A static member of a class, written `K.k` or, in a static method, `this.k`. */
  | { readonly kind: "staticMember"; readonly access: StaticMemberAccess }
  | { readonly kind: "stringLength" }
  /** `resolved` is false when the list's element type does not resolve. */
  | { readonly kind: "listLength"; readonly resolved: boolean }
  | { readonly kind: "mapSize" }
  /** A field found by its name in the struct value of the object; `system` is set for a method {@link systemMethodOf} finds. */
  | ({ readonly kind: "structField"; readonly system?: SystemMethodMember } & Pick<DeclaringClasses, "methods">)
  | AccessorMember
  /** The object's struct type has no such field or accessor; a method of a class or of a host struct is one. */
  | ({ readonly kind: "noSuchField"; readonly structDef: StructTypeDef } & DeclaringClasses)
  /** Any other member of a value of a built-in type. */
  | { readonly kind: "builtinMember" }
  /** A member of another value that is never a struct, such as a function. */
  | { readonly kind: "nonStructMember" }
  /** The object's type declares no such property. */
  | { readonly kind: "unknownMember" }
  /** An entry of a map or a record, under the member's name or a key. */
  | { readonly kind: "mapEntry" }
  /**
   * An accessor, a field or a method of a struct, found by the name its key holds
   * when the program runs; `storable` when the key can name no method.
   */
  | { readonly kind: "computedField"; readonly storable: boolean }
  | { readonly kind: "stringElement" }
  | { readonly kind: "listElement" }
  /** `o[key]` on an object that has no elements. */
  | { readonly kind: "notAnElement" }
  /**
   * `o[key]` on an object of more than one struct type, or of one that registers
   * none, whose key may name a method; `unreadable` when it may name one that is no
   * function value of the program ({@link isMethodValueDeclaration}): one of a host
   * struct or of an interface, for example, which a read does not find in every value.
   */
  | ({ readonly kind: "maybeMethod"; readonly unreadable: boolean } & DeclaringClasses);

/** A method of a System, where the object of the access is written as the System's name or as `this` inside it. */
interface SystemMethodMember {
  /** The function-table key of the System's own method. */
  readonly method: string;
  /** The classes of the program that declare the name, whose member is read where the object's field holds nothing. */
  readonly declaring: DeclaringClasses;
}

/** The classes of the program that declare a member's name, each absent when there is none. */
interface DeclaringClasses {
  /** Those that declare it as an instance accessor. */
  readonly accessors?: ValueClasses;
  /** Those that declare it as an instance method, which a call and a read of the member look for. */
  readonly methods?: ValueClasses;
}

/** The classes of the program a value may be an instance of, as far as one use of it asks, the likeliest first. */
interface ValueClasses {
  readonly classes: readonly ClassInfo[];
  /** True when the value is certain to be an instance of the one class in `classes`. */
  readonly certain: boolean;
}

/**
 * A member some class of the program declares as a getter, a setter or both: the
 * accessor of the value's own class when that is one of `accessors`, a field of
 * the value otherwise.
 */
interface AccessorMember extends DeclaringClasses {
  readonly kind: "accessor";
  readonly accessors: ValueClasses;
  /** The class the object is typed as, when it declares the accessor. */
  readonly own: ClassInfo | undefined;
}

/** False when the class the object is typed as has a setter `name` and no getter. */
function isReadable({ own }: AccessorMember, name: string): boolean {
  return own === undefined || own.getterFuncIds.has(name);
}

/** False when the class the object is typed as has a getter `name` and no setter. */
function isWritable({ own }: AccessorMember, name: string): boolean {
  return own === undefined || own.setterFuncIds.has(name);
}

/** True when `ci` declares an instance getter or setter `name`. */
function declaresAccessor(ci: ClassInfo, name: string): boolean {
  return ci.getterFuncIds.has(name) || ci.setterFuncIds.has(name);
}

/** The class of the program whose instances are of struct type `typeId`. */
function classOfTypeId(typeId: TypeId, ctx: LowerContext): ClassInfo | undefined {
  return ctx.classInfos.find((ci) => ci.typeId === typeId);
}

/**
 * The class `receiver`, also behind `( )`, `!` or `as`, is certain to give an
 * instance of: that of `new K()` where no constructor of `K` returns a value, or
 * the one whose constructor, accessor or field initializer `this` is written in.
 */
function certainClassOf(receiver: ts.Expression, ctx: LowerContext): ClassInfo | undefined {
  const value = unwrapTransparentExpression(receiver);
  let declaration: ts.Node | undefined;
  if (ts.isNewExpression(value)) {
    const symbol = ctx.checker.getSymbolAtLocation(value.expression);
    const constructed = symbol && resolveClassDeclaration(symbol, ctx.checker);
    // `new` gives the value a constructor returns, where it is an object, in place of the instance.
    if (constructed && !constructorReturnsValue(constructed)) declaration = constructed;
  } else if (value.kind === ts.SyntaxKind.ThisKeyword) {
    const isThisContainer = (node: ts.Node): boolean =>
      (ts.isFunctionLike(node) && !ts.isArrowFunction(node)) || ts.isPropertyDeclaration(node);
    const container = ts.findAncestor(value, isThisContainer);
    // A method can be called as a function value: `this` is then nothing, or any object.
    if (container && !ts.isMethodDeclaration(container)) declaration = container.parent;
  }
  return declaration && ctx.classInfos.find((ci) => ci.node === declaration);
}

/** True when a constructor of `declaration` has a `return` with a value, which `new` gives where it is an object. */
function constructorReturnsValue(declaration: ts.ClassDeclaration): boolean {
  const returnsValue = (node: ts.Node): boolean =>
    (ts.isReturnStatement(node) && node.expression !== undefined) ||
    (!ts.isFunctionLike(node) && !ts.isClassLike(node) && ts.forEachChild(node, returnsValue) === true);
  return declaration.members.some(
    (member) => ts.isConstructorDeclaration(member) && member.body !== undefined && returnsValue(member.body)
  );
}

/**
 * The classes that declare member `name`, of which the value of `receiver` may be
 * an instance. A cast can put an instance of any class under any type, so the
 * type of `receiver` rules none out; `typedAs`, the class it names, comes first.
 */
function classesDeclaring(
  receiver: ts.Expression | undefined,
  name: string,
  typedAs: ClassInfo | undefined,
  ctx: LowerContext
): DeclaringClasses {
  const certain = receiver && certainClassOf(receiver, ctx);
  const candidates = certain ? [certain] : typedAs ? [...new Set([typedAs, ...ctx.classInfos])] : ctx.classInfos;
  const declaring = (declares: (ci: ClassInfo) => boolean): ValueClasses | undefined => {
    const classes = candidates.filter(declares);
    return classes.length > 0 ? { classes, certain: certain !== undefined } : undefined;
  };
  return {
    accessors: declaring((ci) => declaresAccessor(ci, name)),
    methods: declaring((ci) => ci.methodFuncIds.has(name)),
  };
}

/** Member `name` of a struct value: an accessor where one of its {@link classesDeclaring} has one, a field otherwise. */
function memberOnValue(
  receiver: ts.Expression | undefined,
  name: string,
  typedAs: ClassInfo | undefined,
  ctx: LowerContext
): MemberAccess {
  const { accessors, methods } = classesDeclaring(receiver, name, typedAs, ctx);
  if (!accessors) return { kind: "structField", methods };
  const own = typedAs && declaresAccessor(typedAs, name) ? typedAs : undefined;
  return { kind: "accessor", accessors, own, methods };
}

/** The classes that declare the name of `member`, where it is a member of a struct value. */
function declaringClassesOf(member: MemberAccess): DeclaringClasses {
  switch (member.kind) {
    case "accessor":
    case "noSuchField":
    case "maybeMethod":
      return { accessors: member.accessors, methods: member.methods };
    case "structField":
      return { methods: member.methods };
    default:
      return {};
  }
}

/** True when `member`, no field of its object's struct type, is a method `name` of the class the object is typed as. */
function isMethodOfOwnClass(member: MemberAccess, name: string, ctx: LowerContext): boolean {
  if (member.kind !== "noSuchField") return false;
  const ci = classOfTypeId(member.structDef.typeId, ctx);
  return ci !== undefined && isMethodValue(ci, name);
}

/**
 * True when `name` is an instance method of `ci` with one declaration, which has a
 * body: a read of it gives the method's function. An overloaded method is none: a
 * caller of the value would lay its arguments out for a signature that is not the
 * one the body has.
 */
function isMethodValue(ci: ClassInfo, name: string): boolean {
  const declarations = ci.node.members.filter(
    (member) =>
      ts.isMethodDeclaration(member) &&
      !hasStaticModifier(member) &&
      ts.isIdentifier(member.name) &&
      member.name.text === name
  );
  return declarations.length === 1 && (declarations[0] as ts.MethodDeclaration).body !== undefined;
}

/**
 * True when a read or a link of `member`, an accessor, a field or a method, takes
 * the member whose name its computed `key` holds, though the key's type names `name`:
 * the key is not certain, and `name` is no accessor of the class the object is typed as.
 */
function takesHeldName(member: MemberAccess, key: ts.Expression, name: string, ctx: LowerContext): boolean {
  return !isCertainKey(key, name, ctx) && !(member.kind === "accessor" && member.own);
}

/**
 * The function-table key of method `name` of the System `receiver` is written as: the
 * System's name, or `this` inside it, also behind `( )`, `!` or `as`. Undefined for
 * any other expression, one that gives a System's value included, and any other name.
 */
function systemMethodOf(receiver: ts.Expression, name: string, ctx: LowerContext): string | undefined {
  const written = unwrapTransparentExpression(receiver);
  let binding: SystemBinding | undefined;
  if (written.kind === ts.SyntaxKind.ThisKeyword) {
    const methods = ctx.thisSystemMethodFuncIds;
    if (methods !== undefined) {
      for (const candidate of ctx.systemBindings?.values() ?? []) {
        if (candidate.methodFuncIds === methods) binding = candidate;
      }
    }
  } else if (ts.isIdentifier(written)) {
    binding = resolveSystemBinding(written, ctx);
  }
  return binding?.methodFuncIds.has(name) ? systemMethodKey(binding.identity, name) : undefined;
}

/** True when `name` is the text of an index, such as `"0"`: an access under it is an element access. */
function isIndexName(name: string): boolean {
  return /^\d+$/.test(name);
}

/** True when `type` declares property `name` itself, not through an index signature. */
function declaresProperty(type: ts.Type, name: string): boolean {
  return type.getProperties().some((p) => p.getName() === name);
}

/**
 * Decides what `access` reads. Emits nothing. A key that names a member the
 * object's type declares (see {@link memberName}) is that member, as `o.k` is; a
 * field or an accessor so named is refused where {@link classifyElementAccess}
 * refuses the object. Any other key, an index such as `"0"` included, is an entry,
 * an element, or a member of a struct chosen when the program runs.
 */
function classifyMemberAccess(access: ts.AccessExpression, ctx: LowerContext): MemberAccess {
  const receiverType = ctx.checker.getTypeAtLocation(access.expression);
  const name = memberName(access, ctx);
  const isIndex = name !== undefined && isIndexName(name);
  if (
    name !== undefined &&
    (ts.isPropertyAccessExpression(access) ||
      (!isIndex && declaresProperty(presentType(receiverType, ctx.checker), name)))
  ) {
    const member = classifyMember(receiverType, access.expression, name, ctx);
    if (ts.isPropertyAccessExpression(access)) return member;
    if (member.kind !== "structField" && member.kind !== "accessor") return member;
    if (member.kind === "structField" && member.system !== undefined) {
      const key = nonLiteralKey(access);
      if (key === undefined || isCertainKey(key, name, ctx)) return member;
    }
    const element = classifyElementAccess(receiverType, [name], ctx);
    if (element.kind === "maybeMethod") return { ...element, ...declaringClassesOf(member) };
    return element.kind === "notAnElement" ? element : member;
  }
  const { argumentExpression: key } = access as ts.ElementAccessExpression;
  return classifyElementAccess(receiverType, namesOfType(ctx.checker.getTypeAtLocation(key), ctx), ctx);
}

/** Every name a key of `type` can give, when that is a string or number literal type or a union of them. */
function namesOfType(type: ts.Type, ctx: LowerContext): readonly string[] | undefined {
  const present = presentType(type, ctx.checker);
  const names: string[] = [];
  for (const member of present.isUnion() ? present.types : [present]) {
    if (!member.isStringLiteral() && !member.isNumberLiteral()) return undefined;
    names.push(String(member.value));
  }
  return names;
}

/**
 * Decides what `o[key]` reads on an object of `receiverType` when the member is
 * found by the value the key holds. `names` is every name the key can give, when
 * they are known.
 */
function classifyElementAccess(
  receiverType: ts.Type,
  names: readonly string[] | undefined,
  ctx: LowerContext
): MemberAccess {
  const objType = presentType(receiverType, ctx.checker);
  if (isStringType(objType)) return { kind: "stringElement" };
  if (resolveMapTypeId(objType, ctx)) return { kind: "mapEntry" };
  if (isAlwaysStruct(objType, ctx)) {
    const isOneStructType = resolveStructType(objType, ctx.services, ctx.projectNamespace, ctx.checker) !== undefined;
    const storable = !mayNameMethod(objType, names);
    if (storable || isOneStructType) return { kind: "computedField", storable };
    const unreadable = methodsNamed(objType, names).some((d) => !isMethodValueDeclaration(d, ctx));
    return { kind: "maybeMethod", unreadable };
  }
  return { kind: resolveListTypeId(objType, ctx) ? "listElement" : "notAnElement" };
}

/**
 * True when `declaration` declares a method a read gives as a function value: one
 * of a System, or one of a class of the program for which {@link isMethodValue} holds.
 */
function isMethodValueDeclaration(declaration: ts.Declaration, ctx: LowerContext): boolean {
  if (!ts.isMethodDeclaration(declaration)) return false;
  for (const binding of ctx.systemBindings?.values() ?? []) {
    for (const node of binding.methodNodes.values()) {
      if (node === declaration) return true;
    }
  }
  if (!ts.isIdentifier(declaration.name)) return false;
  const ci = ctx.classInfos.find((c) => c.node === declaration.parent);
  return ci !== undefined && isMethodValue(ci, declaration.name.text);
}

/**
 * The declarations of the methods of a value of `type` a key may name: those of
 * `names`, every name the key can give, or of any property when they are not known.
 */
function methodsNamed(type: ts.Type, names: readonly string[] | undefined): readonly ts.Declaration[] {
  return (type.isUnion() ? type.types : [type]).flatMap((member) =>
    (names ?? member.getProperties().map((property) => property.getName())).flatMap((name) => {
      const declarations = member.getProperty(name)?.getDeclarations() ?? [];
      return declarations.filter((d) => ts.isMethodDeclaration(d) || ts.isMethodSignature(d));
    })
  );
}

/** True when a key may name a method of a value of `type` (see {@link methodsNamed}). */
function mayNameMethod(type: ts.Type, names: readonly string[] | undefined): boolean {
  return methodsNamed(type, names).length > 0;
}

/**
 * True when every value of `type`, nothing aside, is a struct, whose fields are
 * found by name in the value: a struct type, an object type that registers none,
 * a union of such types, or an intersection holding one. False for a type that
 * also admits a value of another kind, and for `any`, an enum object, a class
 * object and a namespace.
 */
function isAlwaysStruct(type: ts.Type, ctx: LowerContext): boolean {
  const present = presentType(type, ctx.checker);
  if (present.isUnion()) return present.types.every((member) => isAlwaysStruct(member, ctx));
  if (resolveMapTypeId(present, ctx)) return false;
  if (resolveStructType(present, ctx.services, ctx.projectNamespace, ctx.checker)) return true;
  if (isNeverStruct(present, ctx.checker) || isAmbientNonStruct(present, ctx)) return false;
  if (present.isIntersection()) {
    return (
      present.types.some((member) => isAlwaysStruct(member, ctx)) &&
      !present.types.some((member) => isNeverStruct(member, ctx.checker))
    );
  }
  return (
    (present.flags & ts.TypeFlags.Object) !== 0 &&
    present.getProperties().length > 0 &&
    present.getConstructSignatures().length === 0 &&
    ((present.getSymbol()?.flags ?? 0) & (ts.SymbolFlags.Enum | ts.SymbolFlags.Module)) === 0
  );
}

/** Decides what member `name` of a value of `receiverType` is, `receiver` being the expression that gives the value. */
function classifyMember(
  receiverType: ts.Type,
  receiver: ts.Expression | undefined,
  name: string,
  ctx: LowerContext
): MemberAccess {
  if (receiver) {
    if (
      ctx.paramsSymbol !== undefined &&
      ts.isIdentifier(receiver) &&
      ctx.checker.getSymbolAtLocation(receiver) === ctx.paramsSymbol
    ) {
      const index = ctx.argLocals?.get(name);
      if (index !== undefined) return { kind: "actionParameter", index };
    }

    const systemMethod = systemMethodOf(receiver, name, ctx);
    if (systemMethod !== undefined) {
      const declaring = classesDeclaring(receiver, name, undefined, ctx);
      return { kind: "structField", system: { method: systemMethod, declaring } };
    }

    if (isMathGlobal(receiver, ctx)) {
      const value = MATH_CONSTANTS.get(name);
      return value === undefined ? { kind: "mathMember" } : { kind: "mathConstant", value };
    }

    const enumAccess = resolveEnumPropertyAccess(receiver, name, ctx);
    if (enumAccess) {
      return enumAccess.kind === "member" ? { kind: "enumMember", value: enumAccess.value } : { kind: "enumObject" };
    }

    const staticAccess = resolveStaticMemberAccess(receiver, name, ctx) ?? resolveThisStaticAccess(receiver, name, ctx);
    if (staticAccess) return { kind: "staticMember", access: staticAccess };
  }

  const objType = presentType(receiverType, ctx.checker);
  if (name === "length") {
    if (isStringType(objType)) return { kind: "stringLength" };
    const resolved = resolveListTypeId(objType, ctx) !== undefined;
    if (resolved || isListLikeType(objType, ctx.checker)) return { kind: "listLength", resolved };
  }

  const structDef =
    receiver?.kind === ts.SyntaxKind.ThisKeyword && ctx.thisStructTypeId !== undefined
      ? resolveThisReceiverStructDef(receiver, ctx)
      : resolveStructType(objType, ctx.services, ctx.projectNamespace, ctx.checker);
  if (structDef) {
    const typedAs = classOfTypeId(structDef.typeId, ctx);
    if (findStructField(structDef, name) || (typedAs && declaresAccessor(typedAs, name))) {
      return memberOnValue(receiver, name, typedAs, ctx);
    }
    return { kind: "noSuchField", structDef, ...classesDeclaring(receiver, name, typedAs, ctx) };
  }

  // The ambient `Map` and a type with a string index signature, such as a
  // `Record`, share a registered type; only the first has members of its own.
  if (resolveMapTypeId(objType, ctx)) {
    if (!isAmbientInterfaceType(objType, "Map")) return { kind: "mapEntry" };
    if (name === "size") return { kind: "mapSize" };
  }

  if (isBuiltinValueType(objType, ctx.checker) || isAmbientNonStruct(objType, ctx)) return { kind: "builtinMember" };
  if (isNeverStruct(objType, ctx.checker)) return { kind: "nonStructMember" };
  return declaresProperty(objType, name) ? memberOnValue(receiver, name, undefined, ctx) : { kind: "unknownMember" };
}

/**
 * True when `type` is an interface of the ambient declaration that no struct
 * value stands for, such as `Promise`: it registers no struct type and has no
 * struct shape (see {@link hasNoStructShape}). Also a union of such types.
 */
function isAmbientNonStruct(type: ts.Type, ctx: LowerContext): boolean {
  if (type.isUnion()) return type.types.every((t) => isAmbientNonStruct(t, ctx));
  const declarations = type.getSymbol()?.getDeclarations() ?? [];
  return (
    declarations.some(ts.isInterfaceDeclaration) &&
    declarations.every((d) => d.getSourceFile().isDeclarationFile) &&
    hasNoStructShape(type, ctx.checker) &&
    resolveStructType(type, ctx.services, ctx.projectNamespace, ctx.checker) === undefined
  );
}

/** Reports that `node`, an access under a key that may name a method (`name`), cannot be read, or stored through. */
function refuseMethodUnderKey(name: string, node: ts.Node, ctx: LowerContext): void {
  ctx.diagnostics.push(
    makeDiag(
      LoweringDiagCode.ElementAccessOnNonListType,
      `'${name}' may name a method, so it cannot be read. Read each member by its own name instead.`,
      node
    )
  );
}

/**
 * What the value of `member` is, for a diagnostic, when a member of its kind
 * has a value and that value is never a struct; undefined for any other member.
 */
function nonStructMemberText(member: MemberAccess): string | undefined {
  switch (member.kind) {
    case "mathConstant":
    case "stringLength":
    case "listLength":
    case "mapSize":
      return "a number";
    case "enumMember":
      return "a member of an enum";
    case "staticMember":
      return member.access.kind === "method" ? "a static method" : undefined;
    case "stringElement":
      return "a string";
    default:
      return undefined;
  }
}

/**
 * Reads method `name` of a System from the value on top of the stack, which the
 * source writes as the System. Nothing, the value of a System that has not started,
 * gives the System's own method. Any other value gives what its field `name` holds
 * or, where that holds nothing, the member `name` of the value's own class.
 */
function emitSystemMethodRead(name: string, system: SystemMethodMember, ctx: LowerContext): void {
  const fieldLabel = allocLabel(ctx);
  const endLabel = allocLabel(ctx);
  ctx.ir.push({ kind: "Dup" });
  ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Nil });
  ctx.ir.push({ kind: "JumpIfFalse", labelId: fieldLabel });
  ctx.ir.push({ kind: "Pop" });
  ctx.ir.push({ kind: "PushFunctionRef", funcName: system.method });
  ctx.ir.push({ kind: "Jump", labelId: endLabel });
  ctx.ir.push({ kind: "Label", labelId: fieldLabel });
  const { accessors, methods } = system.declaring;
  if (!accessors && !methods) {
    ctx.ir.push({ kind: "GetField", fieldName: name });
  } else {
    const heldLabel = allocLabel(ctx);
    ctx.ir.push({ kind: "Dup" });
    ctx.ir.push({ kind: "GetField", fieldName: name });
    ctx.ir.push({ kind: "Dup" });
    ctx.ir.push({ kind: "TypeCheck", nativeType: NativeType.Nil });
    ctx.ir.push({ kind: "JumpIfFalse", labelId: heldLabel });
    ctx.ir.push({ kind: "Pop" });
    emitGetNamed({ kind: "name", name, accessors, methods }, ctx);
    ctx.ir.push({ kind: "Jump", labelId: endLabel });
    ctx.ir.push({ kind: "Label", labelId: heldLabel });
    ctx.ir.push({ kind: "Swap" });
    ctx.ir.push({ kind: "Pop" });
  }
  ctx.ir.push({ kind: "Label", labelId: endLabel });
}

/** The key an entry, an element, or a member of a struct chosen when the program runs is read under. */
interface MemberKey {
  /** Where the key is written. */
  readonly node: ts.Node;
  /** Pushes the key as it is. */
  readonly push: () => void;
  /** Pushes the key as the name of a member, a string. */
  readonly pushName: () => void;
}

/** The object and the name a member is read by, as {@link lowerMemberRead} takes them. */
interface MemberSource {
  readonly name: string;
  /** Where a problem is reported; its type is the member's. */
  readonly node: ts.Node;
  readonly objectType: ts.Type;
  /** Pushes the object. */
  readonly lowerObject: () => void;
  /** The access the member is read by; absent for a destructured one. */
  readonly access?: ts.AccessExpression;
  /** The key of `o[key]`, or of a destructured property whose name is not known at compile time. */
  readonly key?: MemberKey;
}

/**
 * Lowers the member access `expr`, or refuses it by what the member is. `onObject`
 * is called when the object is on top of the stack, and not for a member that is
 * read from no object, such as a static one.
 */
function lowerMemberAccess(expr: ts.AccessExpression, ctx: LowerContext, onObject: () => void = () => {}): void {
  const keyNode = ts.isElementAccessExpression(expr) ? expr.argumentExpression : undefined;
  const source: MemberSource = {
    name: memberName(expr, ctx) ?? expr.getText(),
    node: expr,
    objectType: ctx.checker.getTypeAtLocation(expr.expression),
    lowerObject: () => {
      lowerExpression(expr.expression, ctx);
      onObject();
    },
    access: expr,
    key: keyNode && {
      node: keyNode,
      push: () => lowerExpression(keyNode, ctx),
      pushName: () => {
        lowerExpression(keyNode, ctx);
        emitKeyToName(keyNode, ctx);
      },
    },
  };
  lowerMemberRead(classifyMemberAccess(expr, ctx), source, ctx);
}

/** Lowers the read of `member` from `source`, or refuses it by what the member is. */
function lowerMemberRead(member: MemberAccess, source: MemberSource, ctx: LowerContext): void {
  const { name, node, access } = source;
  switch (member.kind) {
    case "actionParameter":
      lowerUnusedKey(access, ctx);
      ctx.ir.push({ kind: "LoadLocal", index: member.index });
      return;
    case "mathConstant":
      lowerUnusedKey(access, ctx);
      ctx.ir.push({ kind: "PushConst", value: mkNumberValue(member.value) });
      return;
    case "mathMember":
      ctx.diagnostics.push(
        makeDiag(LoweringDiagCode.UnsupportedPropertyAccess, `Math.${name} is not a known constant`, node)
      );
      return;
    case "enumMember":
      lowerUnusedKey(access, ctx);
      ctx.ir.push({ kind: "PushConst", value: member.value });
      return;
    case "enumObject":
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.EnumObjectUsageNotSupported,
          "Enum objects are not supported at runtime; only direct member access like Direction.Up is supported",
          node
        )
      );
      return;
    case "staticMember":
      lowerUnusedKey(access, ctx);
      lowerStaticMemberRead(member.access, source, ctx);
      return;
    case "stringLength":
      lowerNamedRead(source, { kind: "HostCall", fnName: "$$str_length", argc: 1 }, ctx);
      return;
    case "listLength":
      if (!member.resolved) {
        refuseBuiltinMemberRead(source, ctx);
        return;
      }
      lowerNamedRead(source, { kind: "ListLen" }, ctx);
      return;
    case "mapSize":
      lowerNamedRead(source, { kind: "HostCall", fnName: "$$map_size", argc: 1 }, ctx);
      return;
    case "structField":
    case "accessor":
    case "noSuchField":
    case "maybeMethod": {
      if (member.kind === "noSuchField" && !isMethodOfOwnClass(member, name, ctx)) {
        ctx.diagnostics.push(
          makeDiag(
            LoweringDiagCode.PropertyNotOnStruct,
            `Property '${name}' does not exist on struct '${member.structDef.name}'`,
            node
          )
        );
        return;
      }
      if (member.kind === "accessor" && !isReadable(member, name)) {
        ctx.diagnostics.push(
          makeDiag(
            LoweringDiagCode.PropertyNotOnStruct,
            `'${name}' has a setter and no getter, so it cannot be read`,
            node
          )
        );
        return;
      }
      const key = access && nonLiteralKey(access);
      const isHeldName =
        key !== undefined && (memberName(access!, ctx) === undefined || takesHeldName(member, key, name, ctx));
      if (member.kind === "maybeMethod" && member.unreadable) {
        refuseMethodUnderKey(name, node, ctx);
        return;
      }
      const { accessors, methods } = declaringClassesOf(member);
      if (member.kind === "structField" && member.system !== undefined && !isHeldName) {
        const system = member.system;
        lowerNamedRead(source, () => emitSystemMethodRead(name, system, ctx), ctx);
        return;
      }
      if (isHeldName) {
        lowerKeyedRead(source, source.key!.pushName, () => emitGetMemberOrMethodDynamic(ctx), ctx);
      } else if (key && member.kind === "structField" && !methods) {
        lowerKeyedRead(source, source.key!.push, { kind: "GetFieldDynamic" }, ctx);
      } else {
        lowerNamedRead(source, () => emitGetNamed({ kind: "name", name, accessors, methods }, ctx), ctx);
      }
      return;
    }
    case "builtinMember":
      refuseBuiltinMemberRead(source, ctx);
      return;
    case "nonStructMember":
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.PropertyOfNonStructNotSupported,
          `Reading '.${name}' of a value of type '${ctx.checker.typeToString(source.objectType)}' is not supported: only an object has properties that can be read.`,
          node
        )
      );
      return;
    case "unknownMember":
      ctx.diagnostics.push(makeDiag(LoweringDiagCode.UnsupportedPropertyAccess, "Unsupported property access", node));
      return;
    case "mapEntry":
      lowerKeyedRead(
        source,
        () => {
          lowerEntryKey(source, ctx);
          if (source.key) emitRecordKeyToText(source.key.node, ctx);
        },
        { kind: "MapGet" },
        ctx
      );
      return;
    case "computedField":
      lowerKeyedRead(source, source.key!.pushName, () => emitGetMemberOrMethodDynamic(ctx), ctx);
      return;
    case "stringElement":
    case "listElement": {
      const fnName = member.kind === "stringElement" ? "$$str_get_js" : "$$list_get_js";
      lowerKeyedRead(source, () => lowerEntryKey(source, ctx), { kind: "HostCall", fnName, argc: 2 }, ctx);
      return;
    }
    case "notAnElement":
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.ElementAccessOnNonListType,
          "Element access is only supported on list, map, struct, and string types",
          node
        )
      );
      return;
    default:
      member satisfies never;
  }
}

/** Pushes the key an entry or element of `source` is read under: its name when it has no key. */
function lowerEntryKey({ name, key }: MemberSource, ctx: LowerContext): void {
  if (key) {
    key.push();
  } else {
    ctx.ir.push({ kind: "PushConst", value: mkStringValue(name) });
  }
}

/**
 * Lowers the object of `source`, its key, and `read`, a node or what emits it,
 * which takes both; a `?.` chain stops before the key on nothing.
 */
function lowerKeyedRead(
  source: MemberSource,
  lowerKey: () => void,
  read: IrNode | (() => void),
  ctx: LowerContext
): void {
  source.lowerObject();
  const guard = source.access && ts.isOptionalChain(source.access) ? emitNilGuard(ctx) : undefined;
  lowerKey();
  if (typeof read === "function") read();
  else ctx.ir.push(read);
  if (guard) ctx.ir.push({ kind: "Label", labelId: guard.endLabel });
}

/** {@link lowerKeyedRead} for a `read` that takes the object alone: a key that is no literal is evaluated and dropped. */
function lowerNamedRead(source: MemberSource, read: IrNode | (() => void), ctx: LowerContext): void {
  lowerKeyedRead(source, () => lowerUnusedKey(source.access, ctx), read, ctx);
}

/** Lowers the read of the static member `member` that `source` names, or refuses it with `NoSuchStaticMember`. */
function lowerStaticMemberRead(member: StaticMemberAccess, source: MemberSource, ctx: LowerContext): void {
  if (member.kind === "field") {
    ctx.ir.push({ kind: "LoadCallsiteVar", index: member.callsiteVarIndex });
    return;
  }
  if (member.kind === "method") {
    ctx.ir.push({ kind: "PushFunctionRef", funcName: member.funcKey });
    return;
  }
  if (member.kind === "getter") {
    ctx.ir.push({ kind: "Call", funcIndex: member.getterFuncId, argc: 0 });
    return;
  }
  const receiver = source.access?.expression;
  const className =
    receiver?.kind === ts.SyntaxKind.ThisKeyword
      ? ctx.staticClassInfo!.name
      : (source.objectType.getSymbol()?.getName() ?? "");
  ctx.diagnostics.push(
    makeDiag(
      LoweringDiagCode.NoSuchStaticMember,
      `No static member '${source.name}' exists on class '${className}'`,
      source.node
    )
  );
}

/** Refuses with `BuiltinMemberReadNotSupported` the read of a member of a value of a built-in or ambient type. */
function refuseBuiltinMemberRead({ name, node, objectType }: MemberSource, ctx: LowerContext): void {
  const typeText = builtinTypeText(objectType, ctx) ?? ctx.checker.typeToString(objectType);
  const memberType = ctx.checker.getNonNullableType(ctx.checker.getTypeAtLocation(node));
  const unresolved = unresolvedContainerReason(objectType, ctx);
  const message = unresolved
    ? `'.${name}' cannot be read on a value of type '${typeText}': ${unresolved}.`
    : memberType.getCallSignatures().length > 0
      ? `Method '.${name}' of a value of type '${typeText}' is read as a value. A built-in method can only be called.`
      : `Reading '.${name}' of a value of type '${typeText}' is not supported.`;
  ctx.diagnostics.push(makeDiag(LoweringDiagCode.BuiltinMemberReadNotSupported, message, node));
}

/**
 * Registry name of the type a symbol declares: the name qualified by its
 * declaring module for a declaration in user source, the bare symbol name for
 * a declaration outside it (the ambient `wendoo` module, the library).
 */
function resolveRegistryName(sym: ts.Symbol, projectNamespace: string, checker?: ts.TypeChecker): string {
  const resolvedSym = resolveAliasedSymbol(sym, checker) ?? sym;
  const name = resolvedSym.getName();
  const decls = resolvedSym.getDeclarations();
  if (decls && decls.length > 0 && isUserSourceDecl(decls[0])) {
    return qualifiedDeclarationName(projectNamespace, decls[0].getSourceFile().fileName, name);
  }
  return name;
}

/**
 * Registry name of the struct derived from an instance of the declaration
 * `sym` names: the declaration's registry name, followed by the keys of the
 * instance's type arguments when it has any. Undefined when an argument is an
 * anonymous object type; that argument is reported as
 * `DerivedTypeArgumentNotNamed`.
 */
function derivedStructName(
  sym: ts.Symbol,
  typeArgs: readonly ts.Type[] | undefined,
  checker: ts.TypeChecker,
  services: BrainServices,
  projectNamespace: string
): string | undefined {
  const baseName = resolveRegistryName(sym, projectNamespace);
  if (!typeArgs || typeArgs.length === 0) return baseName;
  const argKeys: string[] = [];
  for (const arg of typeArgs) {
    const key = typeArgumentKey(arg, checker, services, projectNamespace);
    if (key === undefined) {
      const at = arg.getSymbol()?.getDeclarations()?.[0] ?? sym.getDeclarations()?.[0];
      if (at) {
        reportDerivationDiag(
          LoweringDiagCode.DerivedTypeArgumentNotNamed,
          `Type argument '${checker.typeToString(arg)}' of '${sym.getName()}' must be a named type`,
          ts.getNameOfDeclaration(at) ?? at
        );
      }
      return undefined;
    }
    argKeys.push(key);
  }
  return `${baseName}<${argKeys.join(",")}>`;
}

/**
 * Key of a type argument in a derived struct name. A literal type is keyed by
 * its literal text (an enum member by its enum's type id and member name), a
 * union holding literal types by its members' keys in sorted order, `any` and
 * `unknown` by the any type's id, and any other type by its type id, or else
 * by the checker's text of it. Undefined for an anonymous object type.
 */
function typeArgumentKey(
  arg: ts.Type,
  checker: ts.TypeChecker,
  services: BrainServices,
  projectNamespace: string
): string | undefined {
  if (arg.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return CoreTypeIds.Any;
  if (checker.getBaseTypeOfLiteralType(arg) === arg) {
    return nonLiteralTypeKey(arg, checker, services, projectNamespace);
  }
  const keys: string[] = [];
  for (const member of arg.isUnion() ? arg.types : [arg]) {
    const key = literalTypeKey(member, checker, services, projectNamespace);
    if (key === undefined) return undefined;
    keys.push(key);
  }
  return keys.sort().join("|");
}

/** Literal text of `type` when it is a literal type, otherwise its {@link nonLiteralTypeKey}. */
function literalTypeKey(
  type: ts.Type,
  checker: ts.TypeChecker,
  services: BrainServices,
  projectNamespace: string
): string | undefined {
  if (type.flags & ts.TypeFlags.EnumLiteral) {
    const enumTypeId = tsTypeToTypeId(type, checker, services, projectNamespace);
    return enumTypeId === undefined ? checker.typeToString(type) : `${enumTypeId}.${type.getSymbol()?.getName() ?? ""}`;
  }
  if (type.isStringLiteral()) return JSON.stringify(type.value);
  if (type.isNumberLiteral()) return `${type.value}`;
  if (type.flags & ts.TypeFlags.BooleanLiteral) return checker.typeToString(type);
  return nonLiteralTypeKey(type, checker, services, projectNamespace);
}

/** Type id of `type`, or else the checker's text of it; undefined for an anonymous object type. */
function nonLiteralTypeKey(
  type: ts.Type,
  checker: ts.TypeChecker,
  services: BrainServices,
  projectNamespace: string
): string | undefined {
  const typeId = tsTypeToTypeId(type, checker, services, projectNamespace);
  if (typeId !== undefined) return typeId;
  const objectFlags = type.flags & ts.TypeFlags.Object ? (type as ts.ObjectType).objectFlags : 0;
  if (objectFlags & (ts.ObjectFlags.Anonymous | ts.ObjectFlags.ObjectLiteral)) return undefined;
  return checker.typeToString(type);
}

function resolveStructType(
  type: ts.Type,
  services: BrainServices,
  projectNamespace: string,
  checker?: ts.TypeChecker
): StructTypeDef | undefined {
  const registry = services.runtime.types;
  if (type.isUnion()) {
    const nonNullish = type.types.filter((t) => !(t.flags & ts.TypeFlags.Null) && !(t.flags & ts.TypeFlags.Undefined));
    if (nonNullish.length === 1) {
      return resolveStructType(nonNullish[0], services, projectNamespace, checker);
    }
    return undefined;
  }
  if (type.isIntersection() && checker) {
    const typeId = tsTypeToTypeId(type, checker, services, projectNamespace);
    if (!typeId) return undefined;
    const def = registry.get(typeId);
    if (!def || def.coreType !== NativeType.Struct) return undefined;
    return def as StructTypeDef;
  }
  const sym = type.aliasSymbol ?? type.getSymbol();
  if (!sym) return undefined;
  const resolvedName = resolveRegistryName(sym, projectNamespace);
  let typeId = registry.resolveByName(resolvedName);
  if (!typeId && checker) {
    typeId = tsTypeToTypeId(type, checker, services, projectNamespace) ?? undefined;
  }
  if (!typeId) return undefined;
  const def = registry.get(typeId);
  if (!def || def.coreType !== NativeType.Struct) return undefined;
  return def as StructTypeDef;
}

/**
 * Resolve the struct def of a `this.field` receiver. When `this` is a System
 * state struct, uses the state struct id carried on the context
 * (`ctx.thisStructTypeId`); otherwise resolves from the receiver's TS type.
 */
function resolveThisReceiverStructDef(receiver: ts.Expression, ctx: LowerContext): StructTypeDef | undefined {
  if (receiver.kind === ts.SyntaxKind.ThisKeyword && ctx.thisStructTypeId !== undefined) {
    const def = ctx.services.runtime.types.get(ctx.thisStructTypeId);
    if (def && def.coreType === NativeType.Struct) return def as StructTypeDef;
  }
  return resolveStructType(ctx.checker.getTypeAtLocation(receiver), ctx.services, ctx.projectNamespace, ctx.checker);
}

function resolveEnumDeclaration(sym: ts.Symbol, checker?: ts.TypeChecker): ts.EnumDeclaration | undefined {
  const resolvedSym = resolveAliasedSymbol(sym, checker);
  const declarations = resolvedSym?.getDeclarations();
  if (!declarations) {
    return undefined;
  }
  return declarations.find(ts.isEnumDeclaration);
}

function resolveClassDeclaration(sym: ts.Symbol, checker?: ts.TypeChecker): ts.ClassDeclaration | undefined {
  const resolvedSym = resolveAliasedSymbol(sym, checker);
  const declarations = resolvedSym?.getDeclarations();
  if (!declarations) {
    return undefined;
  }
  return declarations.find(ts.isClassDeclaration);
}

function getEnumMemberKey(member: ts.EnumMember): string | undefined {
  if (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name) || ts.isNumericLiteral(member.name)) {
    return member.name.text;
  }
  return undefined;
}

function registerUserEnumTypes(
  localEnumNodes: ts.EnumDeclaration[],
  importedEnums: ImportedEnum[],
  checker: ts.TypeChecker,
  diagnostics: CompileDiagnostic[],
  services: BrainServices,
  projectNamespace: string
): void {
  const seenNames = new Set<string>();

  for (const enumNode of localEnumNodes) {
    const qualifiedName = qualifiedDeclarationName(
      projectNamespace,
      enumNode.getSourceFile().fileName,
      enumNode.name.text
    );
    if (seenNames.has(qualifiedName)) {
      continue;
    }
    seenNames.add(qualifiedName);
    registerUserEnumType(enumNode, checker, diagnostics, services, projectNamespace);
  }

  for (const importedEnum of importedEnums) {
    const qualifiedName = qualifiedDeclarationName(
      projectNamespace,
      importedEnum.sourceFile.fileName,
      importedEnum.name
    );
    if (seenNames.has(qualifiedName)) {
      continue;
    }
    seenNames.add(qualifiedName);
    registerUserEnumType(importedEnum.node, checker, diagnostics, services, projectNamespace);
  }
}

function registerUserEnumType(
  enumNode: ts.EnumDeclaration,
  checker: ts.TypeChecker,
  diagnostics: CompileDiagnostic[],
  services: BrainServices,
  projectNamespace: string
): void {
  const registry = services.runtime.types;
  const qualifiedName = qualifiedDeclarationName(
    projectNamespace,
    enumNode.getSourceFile().fileName,
    enumNode.name.text
  );
  if (registry.resolveByName(qualifiedName)) {
    return;
  }

  const symbols = new List<{ key: string; label: string; value: string | number }>();
  let valueKind: "string" | "number" | undefined;

  for (const member of enumNode.members) {
    const key = getEnumMemberKey(member);
    if (!key) {
      diagnostics.push(
        makeCompileDiag(
          CompileDiagCode.InvalidEnumDeclaration,
          `Enum member '${enumNode.name.text}' must use an identifier or literal name`,
          member
        )
      );
      return;
    }

    const constantValue = checker.getConstantValue(member);
    if (constantValue === undefined || (typeof constantValue !== "string" && typeof constantValue !== "number")) {
      diagnostics.push(
        makeCompileDiag(
          CompileDiagCode.InvalidEnumDeclaration,
          `Enum member '${enumNode.name.text}.${key}' must have a compile-time string or number value`,
          member
        )
      );
      return;
    }

    const currentKind: "string" | "number" = typeof constantValue === "string" ? "string" : "number";
    if (valueKind && valueKind !== currentKind) {
      diagnostics.push(
        makeCompileDiag(
          CompileDiagCode.InvalidEnumDeclaration,
          `Heterogeneous enum '${enumNode.name.text}' is not supported`,
          enumNode
        )
      );
      return;
    }

    valueKind = currentKind;
    symbols.push({ key, label: key, value: constantValue });
  }

  try {
    if (symbols.isEmpty()) {
      registry.withOwner("dynamic", () => {
        registry.addEnumType(qualifiedName, { symbols });
      });
      return;
    }

    registry.withOwner("dynamic", () => {
      registry.addEnumType(qualifiedName, {
        symbols,
        defaultKey: symbols.get(0).key,
      });
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : `Invalid enum declaration '${enumNode.name.text}'`;
    diagnostics.push(makeCompileDiag(CompileDiagCode.InvalidEnumDeclaration, message, enumNode));
  }
}

type EnumPropertyAccessResolution = { kind: "member"; value: Value } | { kind: "unsupported" };

function resolveEnumPropertyAccess(
  receiver: ts.Expression,
  name: string,
  ctx: LowerContext
): EnumPropertyAccessResolution | undefined {
  const enumSymbol = resolveAliasedSymbol(ctx.checker.getSymbolAtLocation(receiver), ctx.checker);
  if (!enumSymbol) {
    return undefined;
  }

  const enumDecl = resolveEnumDeclaration(enumSymbol, ctx.checker);
  if (!enumDecl) {
    return undefined;
  }

  const typeId = resolveRegisteredEnumTypeIdFromSymbol(enumSymbol, ctx.services, ctx.projectNamespace, ctx.checker);
  if (!typeId) {
    return undefined;
  }

  const isMember = enumDecl.members.some((member) => getEnumMemberKey(member) === name);
  const symbol = isMember ? ctx.services.runtime.types.getEnumSymbol(typeId, name) : undefined;
  if (!symbol) {
    return { kind: "unsupported" };
  }

  // Runtime enum equality is symbol identity, so an alias member (a later key
  // sharing an earlier key's value) lowers to the first key with that value,
  // preserving TypeScript's value-equality for aliases.
  const canonicalKey = canonicalEnumKeyForValue(typeId, symbol.value, ctx.services) ?? name;

  return {
    kind: "member",
    value: { t: NativeType.Enum, typeId, v: canonicalKey },
  };
}

function canonicalEnumKeyForValue(typeId: string, value: string | number, services: BrainServices): string | undefined {
  const def = services.runtime.types.get(typeId);
  if (!def || def.coreType !== NativeType.Enum) {
    return undefined;
  }
  const first = (def as EnumTypeDef).symbols.find((symbol) => symbol.value === value);
  return first?.key;
}

type StaticMemberAccess =
  | { kind: "field"; callsiteVarIndex: number }
  /** `funcKey` is the method's key in the function table. */
  | { kind: "method"; funcId: number; funcKey: string }
  /** An accessor with a getter; `setterFuncId` is undefined when it has no setter. */
  | { kind: "getter"; getterFuncId: number; setterFuncId: number | undefined }
  /** An accessor with a setter alone. */
  | { kind: "setter"; setterFuncId: number }
  | { kind: "no-such-member" };

type StaticMemberAccessResolution = StaticMemberAccess | undefined;

function resolveStaticMemberAccess(
  receiver: ts.Expression,
  memberName: string,
  ctx: LowerContext
): StaticMemberAccessResolution {
  if (!ts.isIdentifier(receiver)) return undefined;

  const lhsSymbol = resolveAliasedSymbol(ctx.checker.getSymbolAtLocation(receiver), ctx.checker);
  if (!lhsSymbol) return undefined;

  const classDecl = resolveClassDeclaration(lhsSymbol, ctx.checker);
  if (!classDecl) return undefined;

  const ci = ctx.classInfos.find((c) => c.node === classDecl);
  return ci && staticMemberOf(ci, memberName);
}

function resolveThisStaticAccess(
  receiver: ts.Expression,
  memberName: string,
  ctx: LowerContext
): StaticMemberAccessResolution {
  if (receiver.kind !== ts.SyntaxKind.ThisKeyword) return undefined;
  return ctx.staticClassInfo && staticMemberOf(ctx.staticClassInfo, memberName);
}

/** What `name` is as a static member of `ci`. */
function staticMemberOf(ci: ClassInfo, name: string): StaticMemberAccess {
  const fieldSlot = ci.staticFieldSlots.get(name);
  if (fieldSlot !== undefined) return { kind: "field", callsiteVarIndex: fieldSlot };
  const funcId = ci.staticMethodFuncIds.get(name);
  if (funcId !== undefined) return { kind: "method", funcId, funcKey: staticMethodKey(ci, name) };
  const getterFuncId = ci.staticGetterFuncIds.get(name);
  const setterFuncId = ci.staticSetterFuncIds.get(name);
  if (getterFuncId !== undefined) return { kind: "getter", getterFuncId, setterFuncId };
  if (setterFuncId !== undefined) return { kind: "setter", setterFuncId };
  return { kind: "no-such-member" };
}

function isNativeBackedStruct(def: StructTypeDef): boolean {
  return def.fieldGetter !== undefined || def.fieldSetter !== undefined || def.snapshotNative !== undefined;
}

/** The field of `def` named `fieldName`; undefined when it has none. */
function findStructField(def: StructTypeDef, fieldName: string): StructFieldDef | undefined {
  return def.fields.find((field) => field.name === fieldName);
}

function lowerObjectLiteral(expr: ts.ObjectLiteralExpression, ctx: LowerContext): void {
  const contextualType = ctx.checker.getContextualType(expr);
  const resolvedType = contextualType ?? ctx.checker.getTypeAtLocation(expr);
  if (!resolvedType) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.CannotDetermineTypeForObjectLiteral,
        "Cannot determine type for object literal (add a type annotation)",
        expr
      )
    );
    return;
  }

  const structDef = resolveStructType(resolvedType, ctx.services, ctx.projectNamespace, ctx.checker);
  if (structDef) {
    if (isNativeBackedStruct(structDef)) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.CannotInstantiateNativeBackedStruct,
          `Cannot create instances of native-backed struct type '${structDef.name}'`,
          expr
        )
      );
      return;
    }
    lowerObjectLiteralAsStruct(expr, structDef, ctx);
    return;
  }

  const mapTypeId = resolveMapTypeId(resolvedType, ctx);
  if (mapTypeId) {
    lowerObjectLiteralAsMap(expr, mapTypeId, ctx);
    return;
  }

  if (resolvedType.isUnion()) {
    const nonNullish = resolvedType.types.filter(
      (t) => !(t.flags & ts.TypeFlags.Null) && !(t.flags & ts.TypeFlags.Undefined)
    );
    if (nonNullish.length > 1) {
      let matchedStruct: StructTypeDef | undefined;
      let matchedMapId: string | undefined;
      let matchCount = 0;
      for (const member of nonNullish) {
        const sd = resolveStructType(member, ctx.services, ctx.projectNamespace, ctx.checker);
        if (sd && !isNativeBackedStruct(sd)) {
          matchedStruct = sd;
          matchCount++;
        } else {
          const mid = resolveMapTypeId(member, ctx);
          if (mid) {
            matchedMapId = mid;
            matchCount++;
          }
        }
      }
      if (matchCount === 1 && matchedStruct) {
        lowerObjectLiteralAsStruct(expr, matchedStruct, ctx);
        return;
      }
      if (matchCount === 1 && matchedMapId) {
        lowerObjectLiteralAsMap(expr, matchedMapId, ctx);
        return;
      }
    }
  }

  if (!contextualType) {
    const anonDef = autoRegisterAnonymousStruct(resolvedType, ctx.checker, ctx.services, ctx.projectNamespace);
    if (anonDef) {
      lowerObjectLiteralAsStruct(expr, anonDef, ctx);
      return;
    }
  }

  ctx.diagnostics.push(
    makeDiag(
      LoweringDiagCode.ObjectLiteralTypeUnresolvable,
      "Object literal type does not resolve to a known struct or map type",
      expr
    )
  );
}

/**
 * The struct type of a plain object written under class `ci`, which is no instance
 * of it: the class's fields under their own ids, then a field for each accessor
 * and method of the class and for each other property of `literal`.
 */
function plainStructOf(ci: ClassInfo, literal: ts.Type | undefined, ctx: LowerContext): StructTypeDef {
  const registry = ctx.services.runtime.types;
  const fields: DerivedStructFields = new List();
  (registry.get(ci.typeId) as StructTypeDef).fields.forEach(({ name, typeId, fieldIndex, optional }) => {
    fields.push({ name, typeId, fieldIndex, optional });
  });
  const names = [
    ...ci.getterFuncIds.keys(),
    ...ci.setterFuncIds.keys(),
    ...ci.methodFuncIds.keys(),
    ...(literal?.getProperties() ?? []).map((property) => property.getName()),
  ];
  for (const name of names) {
    if (fields.find((field) => field.name === name)) continue;
    fields.push({ name, typeId: CoreTypeIds.Any, fieldIndex: fields.size() });
  }
  const nameParts: string[] = [];
  fields.forEach((field) => {
    nameParts.push(`${field.name}:${field.typeId}`);
  });
  const typeId = registry.getOrCreateStructType(`{${nameParts.join(",")}}`, () => ({ fields }));
  return registry.get(typeId!) as StructTypeDef;
}

/** Pushes a struct of the properties of `expr`: of type `givenDef`, or, where that is a class, of its {@link plainStructOf}. */
function lowerObjectLiteralAsStruct(
  expr: ts.ObjectLiteralExpression,
  givenDef: StructTypeDef,
  ctx: LowerContext
): void {
  const ci = classOfTypeId(givenDef.typeId, ctx);
  const structDef = ci ? plainStructOf(ci, ctx.checker.getTypeAtLocation(expr), ctx) : givenDef;
  ctx.ir.push({ kind: "StructNew", typeId: structDef.typeId });

  for (const prop of expr.properties) {
    if (ts.isMethodDeclaration(prop)) {
      let fieldName: string;
      if (ts.isIdentifier(prop.name)) {
        fieldName = prop.name.text;
      } else if (ts.isStringLiteral(prop.name)) {
        fieldName = prop.name.text;
      } else {
        ctx.diagnostics.push(
          makeDiag(
            LoweringDiagCode.UnsupportedPropertyNameInObjectLiteral,
            "Unsupported property name in object literal",
            prop
          )
        );
        return;
      }
      const field = findStructField(structDef, fieldName);
      if (!field) {
        ctx.diagnostics.push(
          makeDiag(
            LoweringDiagCode.PropertyNotOnStruct,
            `Field '${fieldName}' is not a member of struct '${structDef.name}'`,
            prop
          )
        );
        continue;
      }
      lowerClosureExpression(prop, ctx);
      ctx.ir.push({ kind: "StructSet", fieldIndex: field.fieldIndex });
      continue;
    }
    if (ts.isShorthandPropertyAssignment(prop)) {
      const fieldName = prop.name.text;
      const field = findStructField(structDef, fieldName);
      if (!field) {
        ctx.diagnostics.push(
          makeDiag(
            LoweringDiagCode.PropertyNotOnStruct,
            `Field '${fieldName}' is not a member of struct '${structDef.name}'`,
            prop
          )
        );
        continue;
      }
      lowerStoredValue(prop.name, ctx);
      ctx.ir.push({ kind: "StructSet", fieldIndex: field.fieldIndex });
      continue;
    }
    if (ts.isSpreadAssignment(prop)) {
      const spreadType = ctx.checker.getTypeAtLocation(prop.expression);
      const properties = spreadType.getProperties();
      if (properties.length === 0) {
        ctx.diagnostics.push(
          makeDiag(LoweringDiagCode.SpreadSourceUnresolvable, "Spread source type has no known properties", prop)
        );
        return;
      }
      lowerExpression(prop.expression, ctx);
      const tempLocal = ctx.scopeStack.allocLocal();
      ctx.ir.push({ kind: "StoreLocal", index: tempLocal });
      for (const sym of properties) {
        const targetField = findStructField(structDef, sym.name);
        // A spread source property that is not a field of the target struct has no
        // storage slot; there is nothing to write.
        if (!targetField) {
          continue;
        }
        ctx.ir.push({ kind: "LoadLocal", index: tempLocal });
        ctx.ir.push({ kind: "GetField", fieldName: sym.name });
        ctx.ir.push({ kind: "StructSet", fieldIndex: targetField.fieldIndex });
      }
      continue;
    }
    if (!ts.isPropertyAssignment(prop)) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.UnsupportedPropertyInObjectLiteral,
          "Only simple property assignments are supported in object literals",
          prop
        )
      );
      return;
    }
    let fieldName: string;
    if (ts.isIdentifier(prop.name)) {
      fieldName = prop.name.text;
    } else if (ts.isStringLiteral(prop.name)) {
      fieldName = prop.name.text;
    } else {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.UnsupportedPropertyNameInObjectLiteral,
          "Unsupported property name in object literal",
          prop
        )
      );
      return;
    }
    const field = findStructField(structDef, fieldName);
    if (!field) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.PropertyNotOnStruct,
          `Field '${fieldName}' is not a member of struct '${structDef.name}'`,
          prop
        )
      );
      continue;
    }
    lowerStoredValue(prop.initializer, ctx);
    ctx.ir.push({ kind: "StructSet", fieldIndex: field.fieldIndex });
  }
}

function lowerObjectLiteralAsMap(expr: ts.ObjectLiteralExpression, mapTypeId: string, ctx: LowerContext): void {
  ctx.ir.push({ kind: "MapNew", typeId: mapTypeId });

  for (const prop of expr.properties) {
    if (ts.isShorthandPropertyAssignment(prop)) {
      const keyName = prop.name.text;
      ctx.ir.push({ kind: "PushConst", value: mkStringValue(keyName) });
      lowerStoredValue(prop.name, ctx);
      ctx.ir.push({ kind: "MapSet" });
      continue;
    }
    if (ts.isSpreadAssignment(prop)) {
      const spreadType = ctx.checker.getTypeAtLocation(prop.expression);
      const properties = spreadType.getProperties();
      if (properties.length === 0) {
        ctx.diagnostics.push(
          makeDiag(LoweringDiagCode.SpreadSourceUnresolvable, "Spread source type has no known properties", prop)
        );
        return;
      }
      lowerExpression(prop.expression, ctx);
      const tempLocal = ctx.scopeStack.allocLocal();
      ctx.ir.push({ kind: "StoreLocal", index: tempLocal });
      const sourceIsStruct = !!resolveStructType(spreadType, ctx.services, ctx.projectNamespace, ctx.checker);
      for (const sym of properties) {
        ctx.ir.push({ kind: "PushConst", value: mkStringValue(sym.name) });
        ctx.ir.push({ kind: "LoadLocal", index: tempLocal });
        if (sourceIsStruct) {
          ctx.ir.push({ kind: "GetField", fieldName: sym.name });
        } else {
          ctx.ir.push({ kind: "PushConst", value: mkStringValue(sym.name) });
          ctx.ir.push({ kind: "MapGet" });
        }
        ctx.ir.push({ kind: "MapSet" });
      }
      continue;
    }
    if (!ts.isPropertyAssignment(prop)) {
      ctx.diagnostics.push(
        makeDiag(
          LoweringDiagCode.UnsupportedPropertyInMapLiteral,
          "Only simple property assignments are supported in map literals",
          prop
        )
      );
      return;
    }
    let keyName: string;
    if (ts.isIdentifier(prop.name)) {
      keyName = prop.name.text;
    } else if (ts.isStringLiteral(prop.name)) {
      keyName = prop.name.text;
    } else {
      ctx.diagnostics.push(
        makeDiag(LoweringDiagCode.UnsupportedPropertyNameInMapLiteral, "Unsupported property name in map literal", prop)
      );
      return;
    }
    ctx.ir.push({ kind: "PushConst", value: mkStringValue(keyName) });
    lowerStoredValue(prop.initializer, ctx);
    ctx.ir.push({ kind: "MapSet" });
  }
}

function resolveMapTypeId(type: ts.Type, ctx: LowerContext): string | undefined {
  const registry = ctx.services.runtime.types;

  if (type.isUnion()) {
    const nonNullish = type.types.filter((t) => !(t.flags & ts.TypeFlags.Null) && !(t.flags & ts.TypeFlags.Undefined));
    if (nonNullish.length === 1) {
      return resolveMapTypeId(nonNullish[0], ctx);
    }
    return undefined;
  }

  const registered = registeredContainerTypeId(type, NativeType.Map, ctx);
  if (registered) return registered;
  if (isAmbientInterfaceType(type, "Map")) {
    return builtinContainerTypeId(type, ctx.checker, ctx.services, ctx.projectNamespace);
  }

  const indexType = type.getStringIndexType();
  if (indexType) {
    const valueTypeId = tsTypeToTypeId(indexType, ctx.checker, ctx.services, ctx.projectNamespace);
    if (valueTypeId) {
      return registry.instantiate("Map", List.from([CoreTypeIds.String, valueTypeId]));
    }
  }

  return undefined;
}

/**
 * The registered list or map type (by `coreType`) that an ambient declaration
 * of `type`, or of the alias naming it, names, such as a host list type;
 * undefined for any other type.
 */
function registeredContainerTypeId(type: ts.Type, coreType: NativeType, ctx: LowerContext): string | undefined {
  const registry = ctx.services.runtime.types;
  for (const sym of [type.aliasSymbol, type.getSymbol()]) {
    if (!sym || (sym.getDeclarations() ?? []).every(isUserSourceDecl)) continue;
    const typeId = registry.resolveByName(sym.getName());
    const def = typeId ? registry.get(typeId) : undefined;
    if (def && def.coreType === coreType) return def.typeId;
  }
  return undefined;
}

function resolveListTypeId(arrayType: ts.Type, ctx: LowerContext): string | undefined {
  const registry = ctx.services.runtime.types;

  if (arrayType.isUnion()) {
    const nonNullish = arrayType.types.filter(
      (t) => !(t.flags & ts.TypeFlags.Null) && !(t.flags & ts.TypeFlags.Undefined)
    );
    if (nonNullish.length === 1) return resolveListTypeId(nonNullish[0], ctx);
    return undefined;
  }

  const checker = ctx.checker;
  const registered = registeredContainerTypeId(arrayType, NativeType.List, ctx);
  if (registered) return registered;

  if (!checker.isArrayType(arrayType) && !checker.isTupleType(arrayType)) return undefined;
  const elementType = checker.getTypeArguments(arrayType as ts.TypeReference)[0];
  if (!elementType) return undefined;
  const elementTypeId = tsTypeToTypeId(elementType, ctx.checker, ctx.services, ctx.projectNamespace);
  if (!elementTypeId) return undefined;

  return registry.instantiate("List", List.from([elementTypeId]));
}

/**
 * Lowers an array literal as a list of `givenListTypeId`, or, when none is
 * given, of its contextual type or, without one, its own type. Reports
 * `CannotDetermineListType` when that is not a list type.
 */
function lowerArrayLiteral(expr: ts.ArrayLiteralExpression, ctx: LowerContext, givenListTypeId?: string): void {
  const contextualType = ctx.checker.getContextualType(expr);
  const resolvedType = contextualType ?? ctx.checker.getTypeAtLocation(expr);

  const listTypeId = givenListTypeId ?? resolveListTypeId(resolvedType, ctx);
  if (!listTypeId) {
    ctx.diagnostics.push(
      makeDiag(
        LoweringDiagCode.CannotDetermineListType,
        "Cannot determine list type for array literal (add a type annotation or ensure the list type is registered)",
        expr
      )
    );
    return;
  }

  const hasSpread = expr.elements.some(ts.isSpreadElement);
  const elementTypeId = (ctx.services.runtime.types.get(listTypeId) as ListTypeDef | undefined)?.elementTypeId;

  if (!hasSpread) {
    ctx.ir.push({ kind: "ListNew", typeId: listTypeId });
    for (const element of expr.elements) {
      lowerStoredValue(element, ctx, elementTypeId);
      ctx.ir.push({ kind: "ListPush" });
    }
    return;
  }

  const resultLocal = ctx.scopeStack.allocLocal();
  ctx.ir.push({ kind: "ListNew", typeId: listTypeId });
  ctx.ir.push({ kind: "StoreLocal", index: resultLocal });

  for (const element of expr.elements) {
    if (ts.isSpreadElement(element)) {
      if (refuseSpreadOfNonList(element, ctx)) continue;
      emitPushAllFromList(element.expression, resultLocal, ctx, expr);
    } else {
      ctx.ir.push({ kind: "LoadLocal", index: resultLocal });
      lowerStoredValue(element, ctx, elementTypeId);
      ctx.ir.push({ kind: "ListPush" });
      ctx.ir.push({ kind: "StoreLocal", index: resultLocal });
    }
  }

  ctx.ir.push({ kind: "LoadLocal", index: resultLocal });
}

function tsOperatorToOpId(kind: ts.SyntaxKind): string | undefined {
  switch (kind) {
    case ts.SyntaxKind.LessThanToken:
      return CoreOpId.LessThan;
    case ts.SyntaxKind.GreaterThanToken:
      return CoreOpId.GreaterThan;
    case ts.SyntaxKind.LessThanEqualsToken:
      return CoreOpId.LessThanOrEqualTo;
    case ts.SyntaxKind.GreaterThanEqualsToken:
      return CoreOpId.GreaterThanOrEqualTo;
    case ts.SyntaxKind.EqualsEqualsEqualsToken:
    case ts.SyntaxKind.EqualsEqualsToken:
      return CoreOpId.EqualTo;
    case ts.SyntaxKind.ExclamationEqualsEqualsToken:
    case ts.SyntaxKind.ExclamationEqualsToken:
      return CoreOpId.NotEqualTo;
    case ts.SyntaxKind.PlusToken:
      return CoreOpId.Add;
    case ts.SyntaxKind.MinusToken:
      return CoreOpId.Subtract;
    case ts.SyntaxKind.AsteriskToken:
      return CoreOpId.Multiply;
    case ts.SyntaxKind.SlashToken:
      return CoreOpId.Divide;
    case ts.SyntaxKind.PercentToken:
      return CoreOpId.Modulo;
    case ts.SyntaxKind.AsteriskAsteriskToken:
      return CoreOpId.Power;
    case ts.SyntaxKind.AmpersandToken:
      return CoreOpId.BitwiseAnd;
    case ts.SyntaxKind.BarToken:
      return CoreOpId.BitwiseOr;
    case ts.SyntaxKind.CaretToken:
      return CoreOpId.BitwiseXor;
    case ts.SyntaxKind.LessThanLessThanToken:
      return CoreOpId.LeftShift;
    case ts.SyntaxKind.GreaterThanGreaterThanToken:
      return CoreOpId.RightShift;
    default:
      return undefined;
  }
}

function expandTypeIdMembers(typeId: string, services: BrainServices): string[] {
  const registry = services.runtime.types;
  const def = registry.get(typeId);
  if (!def) return [typeId];
  if (def.coreType === NativeType.Union) {
    const members: string[] = [];
    (def as UnionTypeDef).memberTypeIds.forEach((mid: string) => {
      members.push(mid);
    });
    return members;
  }
  if (def.nullable) {
    return [(def as NullableTypeDef).baseTypeId];
  }
  return [typeId];
}

/**
 * The member a string literal stands for where its contextual type is a
 * registered enum, as in the cast `"x" as E` and to the right of `??` after a
 * value of the enum: the first member whose value is the literal's text. Undefined,
 * and the literal is a string, where no member has that value, and where the
 * contextual type is no such enum, one member's type and an enum of a single member
 * included.
 */
function tryResolveEnumValue(expr: ts.StringLiteral, ctx: LowerContext): Value | undefined {
  const contextualType = ctx.checker.getContextualType(expr);
  if (!contextualType) return undefined;
  const typeId = resolveRegisteredEnumTypeId(contextualType, ctx.services, ctx.projectNamespace, ctx.checker);
  if (!typeId) return undefined;
  const key = canonicalEnumKeyForValue(typeId, expr.text, ctx.services);
  return key === undefined ? undefined : { t: NativeType.Enum, typeId, v: key };
}

/**
 * Resolve a TS type that is the instance type of a user `StructType({...})`
 * declaration to the declared struct's registered type id. An instance type
 * surfaces as a `StructValueOf<F>` instantiation of the ambient `wendoo`
 * alias; `F`'s declaration site sits inside the declaring
 * `const X = StructType({...})`, which names the registered identity.
 * Returns undefined when the type is not such an instance type or the
 * declaration is not registered.
 */
function resolveDeclaredStructInstanceTypeId(
  type: ts.Type,
  services: BrainServices,
  projectNamespace: string
): TypeId | undefined {
  const alias = type.aliasSymbol;
  if (!alias) return undefined;
  if (alias.getName() !== "StructValueOf") return undefined;
  const aliasDecl = alias.getDeclarations()?.[0];
  if (!aliasDecl || !isWendooModuleDeclaration(aliasDecl)) return undefined;
  const argType =
    type.aliasTypeArguments && type.aliasTypeArguments.length > 0 ? type.aliasTypeArguments[0] : undefined;
  const argDecl = argType?.getSymbol()?.getDeclarations()?.[0];
  if (!argDecl) return undefined;

  let node: ts.Node | undefined = argDecl;
  while (node && !ts.isSourceFile(node)) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && structTypeConfigObject(node.initializer)) {
      const identity = qualifiedDeclarationName(projectNamespace, node.getSourceFile().fileName, node.name.text);
      const typeId = services.runtime.types.resolveByName(identity);
      if (typeId !== undefined) {
        const def = services.runtime.types.get(typeId);
        if (def && def.coreType === NativeType.Struct) return typeId;
      }
      return undefined;
    }
    node = node.parent;
  }
  return undefined;
}

/**
 * One outermost call of {@link tsTypeToTypeId} and every type it resolves on the way.
 * An id is built from the ids of the type's parts, so a type met again inside itself
 * has no finite id; one that comes round through a reserved struct resolves to the
 * struct's name.
 */
interface TypeResolution {
  /**
   * The types being resolved inside one another, outermost first: a set for each
   * struct reserved on the way, after the set of the types outside every struct.
   * Only a type of the last set may not be met again. {@link MAX_NESTED_TYPES} bounds the
   * size of that set, {@link MAX_NESTED_TYPES_IN_ALL} the sizes of all of them together, and
   * {@link MAX_NESTED_DERIVATIONS} the number of sets after the first.
   */
  readonly inProgress: Set<ts.Type>[];
  /** Whether a type of the resolution was refused. Nothing more is derived or reported then, and no type of it has an id. */
  isRefused: boolean;
  /**
   * The types {@link deriveNamedStruct} derived in this resolution without getting a struct,
   * because a field has no type id. It answers undefined for them without deriving them again.
   * Two types can have one derived name, and only one of them a struct.
   */
  readonly notDerived: Set<ts.Type>;
}

/** The open resolution, or undefined while no type is being resolved. */
let typeResolution: TypeResolution | undefined;

/**
 * Most types that may be resolved inside one another since the innermost struct was
 * reserved: the size of the last set of {@link TypeResolution.inProgress}. An alias whose
 * instances name ever new instances (`type E<T> = T | E<T[]>[]`) reaches it, and so does
 * a type that is only nested deeper.
 */
const MAX_NESTED_TYPES = 50;

/**
 * Most types that may be resolved inside one another in one resolution, however many structs
 * are reserved between them: the sum of the sizes of the sets of {@link TypeResolution.inProgress}.
 */
const MAX_NESTED_TYPES_IN_ALL = 700;

/**
 * The id of the registered type `type` stands for, registering a derived type on
 * demand; undefined when it has none. A type that contains itself with no struct
 * reserved between is refused with `TypeContainsItself`. One nested past
 * {@link MAX_NESTED_TYPES} with no struct reserved between, past
 * {@link MAX_NESTED_TYPES_IN_ALL} in all, or past a bound of {@link deriveNamedStruct}
 * is refused with `DerivedTypeExpandsWithoutEnd`.
 */
function tsTypeToTypeId(
  type: ts.Type,
  checker: ts.TypeChecker | undefined,
  services: BrainServices,
  projectNamespace: string
): string | undefined {
  const outermost = typeResolution === undefined;
  typeResolution ??= { inProgress: [new Set()], isRefused: false, notDerived: new Set() };
  const resolution = typeResolution;
  if (resolution.isRefused) return undefined;
  const nested = resolution.inProgress[resolution.inProgress.length - 1];
  if (nested.has(type)) {
    const types = [...nested];
    const endless = endlessTypeOf(types.slice(types.indexOf(type)));
    reportDerivationDiag(
      LoweringDiagCode.TypeContainsItself,
      `Type '${checker?.typeToString(endless)}' contains itself through a union, a function, a list, a map, a record or a type argument, which is not supported. An interface or a class can contain itself in a property.`,
      declarationNameOf(endless)
    );
    resolution.isRefused = true;
    return undefined;
  }
  if (nested.size >= MAX_NESTED_TYPES) {
    const name = nameOfDeepType(resolution.inProgress.flatMap((types) => [...types]));
    reportDerivationDiag(
      LoweringDiagCode.DerivedTypeExpandsWithoutEnd,
      `A type${name ? ` named with '${name.text}'` : ""} is nested more than ${MAX_NESTED_TYPES} types deep, which is not supported. A type whose instances name ever new instances, such as \`type E<T> = T | E<T[]>[]\`, is nested without end.`,
      name
    );
    resolution.isRefused = true;
    return undefined;
  }
  const nestedInAll = resolution.inProgress.reduce((count, types) => count + types.size, 0);
  if (nestedInAll >= MAX_NESTED_TYPES_IN_ALL) {
    const name = nameOfDeepType(resolution.inProgress.flatMap((types) => [...types]));
    reportDerivationDiag(
      LoweringDiagCode.DerivedTypeExpandsWithoutEnd,
      `More than ${MAX_NESTED_TYPES_IN_ALL} types are nested inside one another, which is not supported.${name ? ` One of them is named with '${name.text}'.` : ""}`,
      name
    );
    resolution.isRefused = true;
    return undefined;
  }
  nested.add(type);
  try {
    const typeId = resolveTypeId(type, checker, services, projectNamespace);
    return resolution.isRefused ? undefined : typeId;
  } finally {
    nested.delete(type);
    if (outermost) typeResolution = undefined;
  }
}

/**
 * The types that are left of `types` when each of `criteria` in turn leaves those that
 * meet it. A criterion that no type left meets is passed over.
 */
function narrowedBy(types: readonly ts.Type[], ...criteria: ((type: ts.Type) => boolean)[]): readonly ts.Type[] {
  let left = types;
  for (const meets of criteria) {
    const met = left.filter(meets);
    if (met.length > 0) left = met;
  }
  return left;
}

/** Whether `type`, or the alias naming it, is declared in the file the open compile step compiles. */
function isDeclaredInCompiledFile(type: ts.Type): boolean {
  return derivationSink !== undefined && declarationNameOf(type)?.getSourceFile() === derivationSink.file;
}

/** Whether a type argument is one of `types`: of the alias naming `type`, or of `type` when no alias names it. */
function isInstanceOverOneOf(type: ts.Type, types: readonly ts.Type[]): boolean {
  const args = type.aliasSymbol ? type.aliasTypeArguments : (type as ts.TypeReference).typeArguments;
  return args?.some((arg) => types.includes(arg)) ?? false;
}

/**
 * The type of `cycle` a problem is reported for: each of them contains itself. One
 * declared in the compiled file comes before one of another module, and that before one
 * declared outside user source; then one that is no instance over another type of the
 * cycle, then an alias.
 */
function endlessTypeOf(cycle: readonly ts.Type[]): ts.Type {
  return narrowedBy(
    cycle,
    isDeclaredInCompiledFile,
    (type) => declarationNameOf(type)?.getSourceFile().isDeclarationFile === false,
    (type) => !isInstanceOverOneOf(type, cycle),
    (type) => type.aliasSymbol !== undefined
  )[0];
}

/** The name in the declaration of the alias of `type`, or else of `type`; the declaration when it has no name. */
function declarationNameOf(type: ts.Type): ts.Node | undefined {
  const declaration = (type.aliasSymbol ?? type.getSymbol())?.getDeclarations()?.[0];
  return declaration && (ts.getNameOfDeclaration(declaration) ?? declaration);
}

/**
 * The name a type nested too deep is reported at: that of an alias, an interface or a
 * class of user source among `types`, which are given outermost first. One of the
 * compiled file comes first, then an alias, then one that is no instance over another of
 * the types. Undefined when there is none.
 */
function nameOfDeepType(types: readonly ts.Type[]): ts.Identifier | undefined {
  const nameOf = (type: ts.Type): ts.Identifier | undefined => {
    const declaration = (type.aliasSymbol ?? type.getSymbol())?.getDeclarations()?.[0];
    if (!declaration || !isUserSourceDecl(declaration)) return undefined;
    return ts.isTypeAliasDeclaration(declaration) ||
      ts.isInterfaceDeclaration(declaration) ||
      ts.isClassDeclaration(declaration)
      ? declaration.name
      : undefined;
  };
  return narrowedBy(
    types.filter((type) => nameOf(type) !== undefined),
    isDeclaredInCompiledFile,
    (type) => type.aliasSymbol !== undefined,
    (type) => !isInstanceOverOneOf(type, types)
  )
    .map(nameOf)
    .at(0);
}

/** Resolves the id of `type` from its parts; call {@link tsTypeToTypeId}. */
function resolveTypeId(
  type: ts.Type,
  checker: ts.TypeChecker | undefined,
  services: BrainServices,
  projectNamespace: string
): string | undefined {
  // Enum member literals carry the NumberLike/StringLike flags of their
  // underlying values, so enum-literal resolution must precede the primitive
  // checks or an enum-typed expression collapses to number/string.
  const enumLiteralTypeId = resolveEnumLiteralTypeId(type, services, projectNamespace, checker);
  if (enumLiteralTypeId) {
    return enumLiteralTypeId;
  }
  if (type.flags & ts.TypeFlags.NumberLike) {
    return CoreTypeIds.Number;
  }
  if (type.flags & ts.TypeFlags.BooleanLike) {
    return CoreTypeIds.Boolean;
  }
  if (type.flags & ts.TypeFlags.StringLike) {
    return CoreTypeIds.String;
  }
  if (type.flags & ts.TypeFlags.Null || type.flags & ts.TypeFlags.Undefined) {
    return CoreTypeIds.Nil;
  }
  if (type.flags & ts.TypeFlags.Void) {
    return CoreTypeIds.Void;
  }
  if (type.flags & ts.TypeFlags.TypeParameter) {
    if (checker) {
      const constraint = checker.getBaseConstraintOfType(type);
      if (constraint) {
        return tsTypeToTypeId(constraint, checker, services, projectNamespace);
      }
    }
    return CoreTypeIds.Any;
  }
  const enumTypeId = resolveRegisteredEnumTypeId(type, services, projectNamespace, checker);
  if (enumTypeId) {
    return enumTypeId;
  }
  if (isBufferType(type)) {
    return CoreTypeIds.Buffer;
  }
  const callSigs = type.getCallSignatures();
  if (callSigs.length > 0 && checker) {
    const sig = callSigs[0];
    const paramTypeIds = new List<string>();
    let allResolved = true;
    for (const param of sig.parameters) {
      const paramType = checker.getTypeOfSymbol(param);
      const paramTid = tsTypeToTypeId(paramType, checker, services, projectNamespace);
      if (!paramTid) {
        allResolved = false;
        break;
      }
      paramTypeIds.push(paramTid);
    }
    if (allResolved) {
      const retType = sig.getReturnType();
      const retTid = tsTypeToTypeId(retType, checker, services, projectNamespace);
      if (retTid) {
        return services.runtime.types.getOrCreateFunctionType({
          paramTypeIds,
          returnTypeId: retTid,
        });
      }
    }
    return CoreTypeIds.Function;
  }
  if (callSigs.length > 0) {
    return CoreTypeIds.Function;
  }
  if (type.isUnion()) {
    const nonNullish = type.types.filter((t) => !(t.flags & ts.TypeFlags.Null) && !(t.flags & ts.TypeFlags.Undefined));
    const hasNullish = nonNullish.length < type.types.length;
    if (nonNullish.length === 1) {
      const baseTypeId = tsTypeToTypeId(nonNullish[0], checker, services, projectNamespace);
      if (!baseTypeId) return undefined;
      if (hasNullish) {
        return services.runtime.types.addNullableType(baseTypeId);
      }
      return baseTypeId;
    }
    if (nonNullish.length >= 2) {
      const memberIds = new List<string>();
      for (const t of nonNullish) {
        const id = tsTypeToTypeId(t, checker, services, projectNamespace);
        if (!id) return CoreTypeIds.Any;
        memberIds.push(id);
      }
      if (hasNullish) {
        memberIds.push(CoreTypeIds.Nil);
      }
      const deduped = new Set<string>();
      memberIds.forEach((id) => {
        deduped.add(id);
      });
      if (deduped.size >= 2) {
        return services.runtime.types.getOrCreateUnionType(List.from([...deduped]));
      }
      if (deduped.size === 1) {
        return [...deduped][0];
      }
    }
  }
  if (type.isIntersection() && checker) {
    const hasPrimitive = type.types.some(
      (t) =>
        !!(
          t.flags &
          (ts.TypeFlags.NumberLike |
            ts.TypeFlags.StringLike |
            ts.TypeFlags.BooleanLike |
            ts.TypeFlags.Void |
            ts.TypeFlags.Null |
            ts.TypeFlags.Undefined)
        )
    );
    if (!hasPrimitive) {
      return autoRegisterIntersectionType(type, checker, services, projectNamespace);
    }
  }
  const declaredStructId = resolveDeclaredStructInstanceTypeId(type, services, projectNamespace);
  if (declaredStructId) {
    return declaredStructId;
  }
  const sym = type.aliasSymbol ?? type.getSymbol();
  if (sym) {
    const registry = services.runtime.types;
    // A type alias naming a registered type keeps that type; any other alias of
    // a list or map type is that list or map type.
    if (checker && !type.aliasSymbol) {
      const containerTypeId = builtinContainerTypeId(type, checker, services, projectNamespace);
      if (containerTypeId) return containerTypeId;
    }

    const typeId = registry.resolveByName(resolveRegistryName(sym, projectNamespace));
    if (typeId) return typeId;

    if (checker && type.aliasSymbol) {
      const containerTypeId = builtinContainerTypeId(type, checker, services, projectNamespace);
      if (containerTypeId) return containerTypeId;
    }

    if (checker) {
      const autoId = autoRegisterObjectType(type, sym, checker, services, projectNamespace);
      if (autoId) return autoId;
    }
  }

  if (checker) {
    const indexType = type.getStringIndexType();
    if (indexType) {
      const valueTypeId = tsTypeToTypeId(indexType, checker, services, projectNamespace);
      if (valueTypeId) {
        return services.runtime.types.instantiate("Map", List.from([CoreTypeIds.String, valueTypeId]));
      }
    }
  }

  return undefined;
}

/**
 * The list type of `type` when the checker takes it for an array or a readonly
 * array, the map type when it is the ambient `Map`; undefined for any other
 * type, or when an element or value type, or a key type that is an object
 * type, does not resolve. Any other key type that does not resolve, such as
 * `unknown` or a branded string, is keyed as a string.
 */
function builtinContainerTypeId(
  type: ts.Type,
  checker: ts.TypeChecker,
  services: BrainServices,
  projectNamespace: string
): string | undefined {
  const registry = services.runtime.types;
  if (checker.isArrayType(type)) {
    const elementType = checker.getTypeArguments(type as ts.TypeReference)[0];
    const elementTypeId = elementType && tsTypeToTypeId(elementType, checker, services, projectNamespace);
    return elementTypeId ? registry.instantiate("List", List.from([elementTypeId])) : undefined;
  }
  if (isAmbientInterfaceType(type, "Map")) {
    const typeArgs = checker.getTypeArguments(type as ts.TypeReference);
    if (typeArgs.length < 2) return undefined;
    let keyTypeId = tsTypeToTypeId(typeArgs[0], checker, services, projectNamespace);
    if (!keyTypeId) {
      if ((typeArgs[0].flags & ts.TypeFlags.Object) !== 0) return undefined;
      keyTypeId = CoreTypeIds.String;
    }
    const valueTypeId = tsTypeToTypeId(typeArgs[1], checker, services, projectNamespace);
    return valueTypeId ? registry.instantiate("Map", List.from([keyTypeId, valueTypeId])) : undefined;
  }
  return undefined;
}

/** Fields of a derived struct, in the shape the registry takes. */
type DerivedStructFields = List<{ name: string; typeId: TypeId; fieldIndex: number; optional?: boolean }>;

/**
 * An instance of a generic declaration is refused where this many instances of the
 * declaration are being derived around it, unless its own type arguments are all plain
 * ({@link isPlainTypeArgument}). `interface X<T> { n: X<T[]> | null }`, whose instances name
 * ever new instances, reaches it, and so does a type that ends but nests more instances.
 */
const MAX_NESTED_INSTANCE_DERIVATIONS = 10;

/**
 * An instance of a generic declaration whose type arguments are all plain is refused where
 * this many such instances of the declaration are being derived around it.
 */
const MAX_NESTED_PLAIN_DERIVATIONS = 50;

/** Most structs, of any declarations, that may be derived inside one another in one type resolution. */
const MAX_NESTED_DERIVATIONS = 250;

/** The length of the longest string literal type that is a plain type argument. */
const MAX_PLAIN_TEXT_LENGTH = 64;

/**
 * The instances of a declaration whose derivations are in progress, per declaration symbol:
 * how many there are, and how many of them have only plain type arguments.
 */
const instanceDerivationsInProgress = new Map<ts.Symbol, { all: number; plain: number }>();

/**
 * Whether the type argument `type` is plain, told from the type itself with nothing inside it
 * read. Plain are `string`, `number`, `boolean`, `undefined`, `null`, `void`, `any`, `unknown`
 * and `never`; an enum or a member of one; a number or boolean literal; a
 * string literal of at most {@link MAX_PLAIN_TEXT_LENGTH} characters; a type parameter; and a
 * type without call signatures that the checker names by a class, an interface or an alias of
 * an object type, with no type arguments of its own.
 */
function isPlainTypeArgument(type: ts.Type): boolean {
  if (type.flags & ts.TypeFlags.EnumLike) return true;
  if (type.isStringLiteral()) return type.value.length <= MAX_PLAIN_TEXT_LENGTH;
  const withoutParts =
    ts.TypeFlags.String |
    ts.TypeFlags.NumberLike |
    ts.TypeFlags.BooleanLike |
    ts.TypeFlags.Undefined |
    ts.TypeFlags.Null |
    ts.TypeFlags.Void |
    ts.TypeFlags.Any |
    ts.TypeFlags.Unknown |
    ts.TypeFlags.Never |
    ts.TypeFlags.TypeParameter;
  if (type.flags & withoutParts) return true;
  if (!(type.flags & ts.TypeFlags.Object)) return false;
  if (type.aliasTypeArguments?.length) return false;
  if ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) {
    const { target, typeArguments } = type as ts.TypeReference;
    if (target !== type || typeArguments?.length) return false;
  }
  const declared = ts.SymbolFlags.Class | ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias;
  const symbol = type.aliasSymbol ?? type.getSymbol();
  return symbol !== undefined && (symbol.flags & declared) !== 0 && type.getCallSignatures().length === 0;
}

/** Where a derivation reports a problem: the innermost open compile step's diagnostics and the file it compiles. */
let derivationSink: { diagnostics: CompileDiagnostic[]; file: ts.SourceFile } | undefined;

/**
 * Run `body` with `diagnostics` receiving the problems a type derivation
 * reports while compiling `file`. Every exported compile step that resolves
 * types runs inside it.
 */
function withDerivationDiagnostics<T>(diagnostics: CompileDiagnostic[], file: ts.SourceFile, body: () => T): T {
  const outer = derivationSink;
  derivationSink = { diagnostics, file };
  try {
    return body();
  } finally {
    derivationSink = outer;
  }
}

/**
 * Report a derivation problem at `node` to the open compile step, once per
 * code, position and message. The diagnostic carries a position only when
 * `node` is given and lies in the file the step compiles. Nothing is reported for a
 * type resolution that is refused. Throws when no step is open.
 */
function reportDerivationDiag(code: LoweringDiagCode, message: string, node: ts.Node | undefined): void {
  if (typeResolution?.isRefused) return;
  const sink = derivationSink;
  if (!sink) {
    throw new Error(`A type derivation reported ${code} outside a compile step: ${message}`);
  }
  const diag: CompileDiagnostic =
    node?.getSourceFile() === sink.file ? makeDiag(code, message, node) : { code, message, severity: "error" };
  const seen = sink.diagnostics.some(
    (d) => d.code === diag.code && d.line === diag.line && d.column === diag.column && d.message === diag.message
  );
  if (!seen) sink.diagnostics.push(diag);
}

/**
 * Field list of a derived struct from the properties of `type`, or undefined
 * when a property type does not resolve. `widenLiterals` resolves a literal
 * property type as its declared type. Check {@link hasNoStructShape} first.
 */
function deriveStructFields(
  type: ts.Type,
  checker: ts.TypeChecker,
  services: BrainServices,
  projectNamespace: string,
  widenLiterals: boolean
): DerivedStructFields | undefined {
  const fields: DerivedStructFields = new List();
  for (const prop of type.getProperties()) {
    const declaredType = checker.getTypeOfSymbol(prop);
    const propType = widenLiterals ? checker.getBaseTypeOfLiteralType(declaredType) : declaredType;
    let fieldTypeId = tsTypeToTypeId(propType, checker, services, projectNamespace);
    if (!fieldTypeId) return undefined;
    const isOptional = (prop.flags & ts.SymbolFlags.Optional) !== 0;
    if (isOptional && fieldTypeId !== CoreTypeIds.Nil) {
      fieldTypeId = services.runtime.types.addNullableType(fieldTypeId);
    }
    fields.push({
      name: prop.name,
      typeId: fieldTypeId,
      fieldIndex: fields.size(),
      optional: isOptional ? true : undefined,
    });
  }
  return fields;
}

/**
 * Derive the struct `structName` from the properties of `type`, reserved
 * under that name while its fields resolve so a field naming it resolves to
 * it. `declSym` is the symbol of the declaration or alias `type` is an instance of, with the
 * type arguments `typeArgs`; it is undefined for an intersection no alias names. The type
 * resolution is refused with `DerivedTypeExpandsWithoutEnd` when the struct is inside
 * {@link MAX_NESTED_DERIVATIONS} others, or inside too many instances of `declSym`
 * ({@link MAX_NESTED_INSTANCE_DERIVATIONS}, {@link MAX_NESTED_PLAIN_DERIVATIONS}). Undefined
 * when a field has no type id or the type resolution is refused.
 */
function deriveNamedStruct(
  structName: string,
  type: ts.Type,
  declSym: ts.Symbol | undefined,
  typeArgs: readonly ts.Type[] | undefined,
  checker: ts.TypeChecker,
  services: BrainServices,
  projectNamespace: string
): TypeId | undefined {
  const resolution = typeResolution;
  if (resolution?.isRefused) return undefined;
  const registry = services.runtime.types;
  const existing = registry.resolveByName(structName);
  if (existing) return existing;
  if (resolution?.notDerived.has(type)) return undefined;

  const refuse = (message: string, name: ts.Node | undefined): undefined => {
    reportDerivationDiag(LoweringDiagCode.DerivedTypeExpandsWithoutEnd, message, name);
    if (resolution) resolution.isRefused = true;
    return undefined;
  };
  // The first set of `inProgress` is not a struct's, so `length - 1` structs are being derived.
  if (resolution && resolution.inProgress.length > MAX_NESTED_DERIVATIONS) {
    const name = nameOfDeepType(resolution.inProgress.flatMap((types) => [...types]));
    return refuse(
      `More than ${MAX_NESTED_DERIVATIONS} object types are nested inside one another, which is not supported.${name ? ` One of the nested types is named with '${name.text}'.` : ""}`,
      name
    );
  }
  const isPlain = typeArgs?.every(isPlainTypeArgument) ?? false;
  const around = (declSym && instanceDerivationsInProgress.get(declSym)) ?? { all: 0, plain: 0 };
  const most = isPlain ? MAX_NESTED_PLAIN_DERIVATIONS : MAX_NESTED_INSTANCE_DERIVATIONS;
  if (declSym && (isPlain ? around.plain : around.all) >= most) {
    const decl = declSym.getDeclarations()?.[0];
    return refuse(
      `More than ${most} instances of '${declSym.getName()}' are nested inside one another, which is not supported.`,
      decl && (ts.getNameOfDeclaration(decl) ?? decl)
    );
  }

  if (declSym) {
    instanceDerivationsInProgress.set(declSym, { all: around.all + 1, plain: around.plain + (isPlain ? 1 : 0) });
  }
  resolution?.inProgress.push(new Set());
  try {
    const derived = registry.getOrCreateStructType(structName, () => {
      const fields = deriveStructFields(type, checker, services, projectNamespace, false);
      return fields ? { fields } : undefined;
    });
    if (derived === undefined && resolution && !resolution.isRefused) resolution.notDerived.add(type);
    return derived;
  } finally {
    resolution?.inProgress.pop();
    if (declSym) {
      if (around.all === 0) instanceDerivationsInProgress.delete(declSym);
      else instanceDerivationsInProgress.set(declSym, around);
    }
  }
}

/**
 * Whether `type` cannot be a derived struct: it has no properties, a call or
 * construct signature, or a property whose type is callable.
 */
function hasNoStructShape(type: ts.Type, checker: ts.TypeChecker): boolean {
  if (type.getCallSignatures().length > 0 || type.getConstructSignatures().length > 0) return true;
  const props = type.getProperties();
  return props.length === 0 || props.some((prop) => checker.getTypeOfSymbol(prop).getCallSignatures().length > 0);
}

function autoRegisterIntersectionType(
  type: ts.IntersectionType,
  checker: ts.TypeChecker,
  services: BrainServices,
  projectNamespace: string
): string | undefined {
  if (hasNoStructShape(type, checker)) return undefined;
  const aliasSym = type.aliasSymbol;
  let structName: string | undefined;
  if (aliasSym) {
    structName = derivedStructName(aliasSym, type.aliasTypeArguments, checker, services, projectNamespace);
    if (structName === undefined) return undefined;
  } else {
    const constituentNames: string[] = [];
    for (const t of type.types) {
      const id = tsTypeToTypeId(t, checker, services, projectNamespace);
      if (!id) return undefined;
      constituentNames.push(id);
    }
    structName = constituentNames.join("&");
  }
  return deriveNamedStruct(structName, type, aliasSym, type.aliasTypeArguments, checker, services, projectNamespace);
}

function autoRegisterAnonymousStruct(
  type: ts.Type,
  checker: ts.TypeChecker,
  services: BrainServices,
  projectNamespace: string
): StructTypeDef | undefined {
  if (hasNoStructShape(type, checker)) return undefined;
  // Literal field types widen to their declared types (an enum member
  // becomes its enum), matching the object type TypeScript itself infers.
  const fields = deriveStructFields(type, checker, services, projectNamespace, true);
  if (!fields) return undefined;
  const nameParts: string[] = [];
  fields.forEach((field) => {
    nameParts.push(`${field.name}:${field.typeId}`);
  });

  const registry = services.runtime.types;
  const typeId = registry.getOrCreateStructType(`{${nameParts.join(",")}}`, () => ({ fields }));
  const def = typeId === undefined ? undefined : registry.get(typeId);
  if (def && def.coreType === NativeType.Struct) return def as StructTypeDef;
  return undefined;
}

function autoRegisterObjectType(
  type: ts.Type,
  sym: ts.Symbol,
  checker: ts.TypeChecker,
  services: BrainServices,
  projectNamespace: string
): string | undefined {
  const resolvedSym = resolveAliasedSymbol(sym, checker) ?? sym;
  const decls = resolvedSym.getDeclarations();
  if (!decls || decls.length === 0) return undefined;
  const hasNamedDecl = decls.some(
    (d) => ts.isInterfaceDeclaration(d) || ts.isTypeAliasDeclaration(d) || ts.isClassDeclaration(d)
  );
  if (!hasNamedDecl) return undefined;

  if (type.isIntersection()) {
    const hasPrimitive = type.types.some(
      (t) =>
        !!(
          t.flags &
          (ts.TypeFlags.NumberLike |
            ts.TypeFlags.StringLike |
            ts.TypeFlags.BooleanLike |
            ts.TypeFlags.Void |
            ts.TypeFlags.Null |
            ts.TypeFlags.Undefined)
        )
    );
    if (hasPrimitive) return undefined;
  }

  if (hasNoStructShape(type, checker)) return undefined;

  const typeArgs =
    type.aliasTypeArguments ??
    (type as ts.TypeReference).typeArguments ??
    checker.getTypeArguments(type as ts.TypeReference);
  const structName = derivedStructName(sym, typeArgs, checker, services, projectNamespace);
  if (structName === undefined) return undefined;
  return deriveNamedStruct(structName, type, resolvedSym, typeArgs, checker, services, projectNamespace);
}

function hasStaticModifier(node: ts.ClassElement): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const mods = ts.getModifiers(node);
  return mods?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword) ?? false;
}

/**
 * The declarations of the instance fields of a class, in the order the fields are
 * registered: the parameter properties of the constructor
 * (`constructor(public v: number)`), then the property declarations. The constructor
 * stores the parameter properties and the declarations with an initializer in this
 * order.
 */
function instanceFieldDeclarations(
  classNode: ts.ClassDeclaration
): (ts.ParameterDeclaration | ts.PropertyDeclaration)[] {
  const ctor = classNode.members.find(ts.isConstructorDeclaration);
  return [
    ...(ctor?.parameters.filter((param) => ts.isParameterPropertyDeclaration(param, param.parent)) ?? []),
    ...classNode.members.filter(ts.isPropertyDeclaration).filter((member) => !hasStaticModifier(member)),
  ];
}

function extractClassFields(
  classNode: ts.ClassDeclaration,
  checker: ts.TypeChecker,
  diagnostics: CompileDiagnostic[],
  services: BrainServices,
  projectNamespace: string
): List<{ name: string; typeId: TypeId; fieldIndex: number; optional?: boolean }> | undefined {
  const fields = new List<{ name: string; typeId: TypeId; fieldIndex: number; optional?: boolean }>();
  const seen = new Set<string>();

  for (const member of instanceFieldDeclarations(classNode)) {
    if (!ts.isIdentifier(member.name)) {
      diagnostics.push(
        makeDiag(
          LoweringDiagCode.ComputedClassMemberNameNotSupported,
          "Computed property names are not supported in class declarations",
          member.name
        )
      );
      continue;
    }
    const fieldName = member.name.text;
    if (seen.has(fieldName)) continue;
    seen.add(fieldName);

    const memberType = checker.getTypeAtLocation(member);
    const fieldTypeId = tsTypeToTypeId(memberType, checker, services, projectNamespace);
    if (!fieldTypeId) {
      diagnostics.push(
        makeDiag(
          LoweringDiagCode.UnresolvableClassFieldType,
          `Cannot resolve type of class field '${fieldName}'`,
          member
        )
      );
      return undefined;
    }
    const isOptional = member.questionToken !== undefined;
    fields.push({
      name: fieldName,
      typeId: fieldTypeId,
      fieldIndex: fields.size(),
      optional: isOptional ? true : undefined,
    });
  }

  const ctor = classNode.members.find(ts.isConstructorDeclaration);
  if (ctor?.body) {
    for (const stmt of ctor.body.statements) {
      if (!ts.isExpressionStatement(stmt)) continue;
      const expr = stmt.expression;
      if (!ts.isBinaryExpression(expr)) continue;
      if (expr.operatorToken.kind !== ts.SyntaxKind.EqualsToken) continue;
      if (!ts.isPropertyAccessExpression(expr.left)) continue;
      if (expr.left.expression.kind !== ts.SyntaxKind.ThisKeyword) continue;

      const fieldName = expr.left.name.text;
      if (seen.has(fieldName)) continue;
      seen.add(fieldName);

      const assignType = checker.getTypeAtLocation(expr.left);
      const fieldTypeId = tsTypeToTypeId(assignType, checker, services, projectNamespace);
      if (!fieldTypeId) {
        diagnostics.push(
          makeDiag(
            LoweringDiagCode.UnresolvableClassFieldType,
            `Cannot resolve type of class field '${fieldName}'`,
            expr.left
          )
        );
        return undefined;
      }
      fields.push({ name: fieldName, typeId: fieldTypeId, fieldIndex: fields.size() });
    }
  }

  return fields;
}

function extractClassMethodDecls(
  classNode: ts.ClassDeclaration,
  checker: ts.TypeChecker,
  diagnostics: CompileDiagnostic[],
  services: BrainServices,
  projectNamespace: string
): List<{ name: string; params: List<{ name: string; typeId: TypeId }>; returnTypeId: TypeId }> {
  const methods = new List<{
    name: string;
    params: List<{ name: string; typeId: TypeId }>;
    returnTypeId: TypeId;
  }>();

  for (const member of classNode.members) {
    if (!ts.isMethodDeclaration(member)) continue;
    if (hasStaticModifier(member)) continue;
    if (!ts.isIdentifier(member.name)) {
      diagnostics.push(
        makeDiag(
          LoweringDiagCode.ComputedClassMemberNameNotSupported,
          "Computed property names are not supported in class declarations",
          member.name
        )
      );
      continue;
    }

    const sig = checker.getSignatureFromDeclaration(member);
    if (!sig) continue;

    const params = new List<{ name: string; typeId: TypeId }>();
    for (const param of sig.parameters) {
      const paramType = checker.getTypeOfSymbol(param);
      const paramTypeId = tsTypeToTypeId(paramType, checker, services, projectNamespace) ?? CoreTypeIds.Any;
      params.push({ name: param.getName(), typeId: paramTypeId });
    }

    const retType = sig.getReturnType();
    const returnTypeId = tsTypeToTypeId(retType, checker, services, projectNamespace) ?? CoreTypeIds.Void;

    methods.push({ name: member.name.text, params, returnTypeId });
  }

  return methods;
}

function reserveClassStructType(
  ci: ImportedClass,
  services: BrainServices,
  projectNamespace: string
): string | undefined {
  const registry = services.runtime.types;
  const qualName = qualifiedDeclarationName(projectNamespace, ci.sourceFile.fileName, ci.name);
  const existing = registry.resolveByName(qualName);
  if (existing) return undefined;

  return registry.withOwner("dynamic", () => registry.reserveStructType(qualName));
}

function finalizeClassStructType(
  ci: ImportedClass,
  typeId: string,
  checker: ts.TypeChecker,
  diagnostics: CompileDiagnostic[],
  services: BrainServices,
  projectNamespace: string
): void {
  const fields = extractClassFields(ci.node, checker, diagnostics, services, projectNamespace);
  if (!fields) return;

  const methods = extractClassMethodDecls(ci.node, checker, diagnostics, services, projectNamespace);
  services.runtime.types.finalizeStructType(typeId, { fields, methods });
}

/**
 * Whether the bare identifier `name` names a type the host registered. An
 * auto-instantiated type a compile derived under a bare name is no host type.
 */
function isHostRegisteredTypeName(registry: ITypeRegistry, name: string): boolean {
  const typeId = registry.resolveByName(name);
  return typeId !== undefined && registry.get(typeId)?.autoInstantiated !== true;
}

function reserveInterfaceStructType(
  ii: InterfaceInfo,
  checker: ts.TypeChecker,
  diagnostics: CompileDiagnostic[],
  services: BrainServices,
  projectNamespace: string
): string | undefined {
  const registry = services.runtime.types;
  const qualName = qualifiedDeclarationName(projectNamespace, ii.sourceFile.fileName, ii.name);

  if (isHostRegisteredTypeName(registry, ii.name)) {
    diagnostics.push(
      makeDiag(
        LoweringDiagCode.InterfaceCollidesWithAmbientType,
        `Interface '${ii.name}' collides with an ambient (runtime-registered) type`,
        ii.node
      )
    );
    return undefined;
  }

  // TS merges multiple interface declarations with the same name. The checker
  // already returns the merged type, so the first declaration we process
  // registers the full field set. Subsequent declarations are safe to skip.
  const existing = registry.resolveByName(qualName);
  if (existing) return undefined;

  if (ii.node.typeParameters && ii.node.typeParameters.length > 0) {
    return undefined;
  }

  return registry.reserveStructType(qualName);
}

function finalizeInterfaceStructType(
  ii: InterfaceInfo,
  typeId: string,
  checker: ts.TypeChecker,
  diagnostics: CompileDiagnostic[],
  services: BrainServices,
  projectNamespace: string
): void {
  const type = checker.getTypeAtLocation(ii.node);
  const fields = extractInterfaceFields(type, ii.node, checker, diagnostics, services, projectNamespace);
  if (!fields) return;

  services.runtime.types.finalizeStructType(typeId, { fields });
}

function reserveTypeAliasStructType(
  tai: TypeAliasInfo,
  checker: ts.TypeChecker,
  diagnostics: CompileDiagnostic[],
  services: BrainServices,
  projectNamespace: string
): string | undefined {
  const registry = services.runtime.types;
  const qualName = qualifiedDeclarationName(projectNamespace, tai.sourceFile.fileName, tai.name);

  if (isHostRegisteredTypeName(registry, tai.name)) {
    diagnostics.push(
      makeDiag(
        LoweringDiagCode.TypeAliasCollidesWithAmbientType,
        `Type alias '${tai.name}' collides with an ambient (runtime-registered) type`,
        tai.node
      )
    );
    return undefined;
  }

  const existing = registry.resolveByName(qualName);
  if (existing) return undefined;

  if (tai.node.typeParameters && tai.node.typeParameters.length > 0) {
    return undefined;
  }

  if (!ts.isTypeLiteralNode(tai.node.type)) return undefined;

  return registry.reserveStructType(qualName);
}

function finalizeTypeAliasStructType(
  tai: TypeAliasInfo,
  typeId: string,
  checker: ts.TypeChecker,
  diagnostics: CompileDiagnostic[],
  services: BrainServices,
  projectNamespace: string
): void {
  const type = checker.getTypeAtLocation(tai.node);
  const fields = extractInterfaceFields(type, tai.node, checker, diagnostics, services, projectNamespace);
  if (!fields) return;

  services.runtime.types.finalizeStructType(typeId, { fields });
}

function extractInterfaceFields(
  type: ts.Type,
  node: ts.Node,
  checker: ts.TypeChecker,
  diagnostics: CompileDiagnostic[],
  services: BrainServices,
  projectNamespace: string
): List<{ name: string; typeId: TypeId; fieldIndex: number; optional?: boolean }> | undefined {
  const fields = new List<{ name: string; typeId: TypeId; fieldIndex: number; optional?: boolean }>();

  const indexInfo = checker.getIndexInfosOfType(type);
  if (indexInfo.length > 0) {
    diagnostics.push(
      makeDiag(LoweringDiagCode.UnsupportedInterfaceMember, "Index signatures are not supported in interfaces", node)
    );
    return undefined;
  }

  const callSigs = type.getCallSignatures();
  if (callSigs.length > 0) {
    diagnostics.push(
      makeDiag(LoweringDiagCode.UnsupportedInterfaceMember, "Call signatures are not supported in interfaces", node)
    );
    return undefined;
  }

  const constructSigs = type.getConstructSignatures();
  if (constructSigs.length > 0) {
    diagnostics.push(
      makeDiag(
        LoweringDiagCode.UnsupportedInterfaceMember,
        "Construct signatures are not supported in interfaces",
        node
      )
    );
    return undefined;
  }

  const properties = type.getProperties();
  for (const prop of properties) {
    const propType = checker.getTypeOfSymbol(prop);
    const isOptional = (prop.flags & ts.SymbolFlags.Optional) !== 0;

    let fieldTypeId = tsTypeToTypeId(propType, checker, services, projectNamespace);
    if (!fieldTypeId) {
      diagnostics.push(
        makeDiag(
          LoweringDiagCode.UnresolvableInterfaceFieldType,
          `Cannot resolve type of interface field '${prop.name}'`,
          prop.valueDeclaration ?? node
        )
      );
      return undefined;
    }

    if (isOptional && fieldTypeId !== CoreTypeIds.Nil) {
      fieldTypeId = services.runtime.types.addNullableType(fieldTypeId);
    }

    fields.push({
      name: prop.name,
      typeId: fieldTypeId,
      fieldIndex: fields.size(),
      optional: isOptional ? true : undefined,
    });
  }

  return fields;
}

function lowerClassDeclaration(
  ci: ClassInfo,
  checker: ts.TypeChecker,
  callsiteVars: Map<ts.VariableDeclaration, number>,
  functionTable: Map<string, number>,
  diagnostics: CompileDiagnostic[],
  funcIdCounter: { value: number },
  closureFunctions: Map<number, FunctionEntry>,
  services: BrainServices,
  projectNamespace: string,
  classInfos: ClassInfo[]
): FunctionEntry[] {
  const entries: FunctionEntry[] = [];

  const { typeId } = ci;

  const ctor = ci.node.members.find(ts.isConstructorDeclaration);
  const ctorParamCount = ctor ? ctor.parameters.length : 0;

  const ctorIr: IrNode[] = [];
  const ctorParamLocals = new Map<string, number>();

  for (let i = 0; i < ctorParamCount; i++) {
    const p = ctor!.parameters[i];
    if (ts.isIdentifier(p.name)) {
      ctorParamLocals.set(p.name.text, i);
    }
  }

  const ctorScope = new ScopeStack(ctorParamCount);
  const ctorFuncScopeId = ctorScope.initFunctionScope(0, `${ci.name}$new`);
  const thisLocal = ctorScope.allocLocal();

  for (let i = 0; i < ctorParamCount; i++) {
    const p = ctor!.parameters[i];
    if (ts.isIdentifier(p.name)) {
      ctorScope.addParameterMetadata(p.name.text, i, ctorFuncScopeId);
    }
  }

  const ctorCtx: LowerContext = {
    services,
    projectNamespace,
    checker,
    paramsSymbol: undefined,
    paramLocals: ctorParamLocals,
    scopeStack: ctorScope,
    ir: ctorIr,
    diagnostics,
    loopStack: [],
    breakStack: [],
    nextLabelId: 0,
    callsiteVars,
    functionTable,
    funcIdCounter,
    closureFunctions,
    thisLocalIndex: thisLocal,
    endValueLocal: thisLocal,
    currentFunctionName: `${ci.name}$new`,
    currentReturnTypeId: ctor ? resolveSignatureReturnTypeId(ctor, checker, services, projectNamespace) : undefined,
    classInfos,
  };

  ctorIr.push({ kind: "StructNew", typeId });
  ctorIr.push({ kind: "StoreLocal", index: thisLocal });

  if (ctor) {
    lowerParameterPrologue(ctor.parameters, 0, ctorCtx);
  }

  for (const member of instanceFieldDeclarations(ci.node)) {
    if (!ts.isIdentifier(member.name)) continue;
    if (ts.isPropertyDeclaration(member) && !member.initializer) continue;

    const fieldName = member.name.text;
    const structDef = services.runtime.types.get(typeId) as StructTypeDef | undefined;
    const field = structDef ? findStructField(structDef, fieldName) : undefined;
    if (!field) {
      ctorCtx.diagnostics.push(
        makeDiag(LoweringDiagCode.PropertyNotOnStruct, `Cannot resolve field id for '${fieldName}'`, member)
      );
      continue;
    }
    ctorIr.push({ kind: "LoadLocal", index: thisLocal });
    if (ts.isParameter(member)) {
      ctorIr.push({ kind: "LoadLocal", index: member.parent.parameters.indexOf(member) });
    } else {
      lowerStoredValue(member.initializer!, ctorCtx);
    }
    ctorIr.push({ kind: "StructSet", fieldIndex: field.fieldIndex });
    ctorIr.push({ kind: "StoreLocal", index: thisLocal });
  }

  if (ctor?.body) {
    lowerStatements(ctor.body.statements, ctorCtx);
  }

  emitEndValue(ctorCtx);
  ctorIr.push({ kind: "Return" });

  ctorScope.finalizeFunctionScope(ctorIr.length);
  entries.push({
    ir: ctorIr,
    numParams: ctorParamCount,
    numLocals: ctorScope.nextLocal,
    name: `${ci.name}$new`,
    scopeMetadata: [...ctorScope.scopeMetadata],
    localMetadata: [...ctorScope.localMetadata],
    isGenerated: false,
    sourceFileName: ci.sourceFile.fileName,
    functionSpan: ctor ? spanFromNode(ctor) : spanFromNode(ci.node),
  });

  for (const member of ci.node.members) {
    if (!ts.isMethodDeclaration(member)) continue;
    if (hasStaticModifier(member)) continue;
    if (!ts.isIdentifier(member.name)) continue;

    const methodName = member.name.text;
    const userParamCount = member.parameters.length;
    const totalParamCount = userParamCount + 1;

    const methodIr: IrNode[] = [];
    const methodParamLocals = new Map<string, number>();

    for (let i = 0; i < userParamCount; i++) {
      const p = member.parameters[i];
      if (ts.isIdentifier(p.name)) {
        methodParamLocals.set(p.name.text, i + 1);
      }
    }

    const methodScope = new ScopeStack(totalParamCount);
    const methodFuncScopeId = methodScope.initFunctionScope(0, `${ci.name}.${methodName}`);

    methodScope.addParameterMetadata("this", 0, methodFuncScopeId);
    for (let i = 0; i < userParamCount; i++) {
      const p = member.parameters[i];
      if (ts.isIdentifier(p.name)) {
        methodScope.addParameterMetadata(p.name.text, i + 1, methodFuncScopeId);
      }
    }

    const methodCtx: LowerContext = {
      services,
      projectNamespace,
      checker,
      paramsSymbol: undefined,
      paramLocals: methodParamLocals,
      scopeStack: methodScope,
      ir: methodIr,
      diagnostics,
      loopStack: [],
      breakStack: [],
      nextLabelId: 0,
      callsiteVars,
      functionTable,
      funcIdCounter,
      closureFunctions,
      thisLocalIndex: 0,
      currentFunctionName: `${ci.name}.${methodName}`,
      currentReturnTypeId: resolveSignatureReturnTypeId(member, checker, services, projectNamespace),
      classInfos,
    };

    lowerParameterPrologue(member.parameters, 1, methodCtx);

    if (member.body) {
      lowerStatements(member.body.statements, methodCtx);
    }

    methodIr.push({ kind: "PushConst", value: NIL_VALUE });
    methodIr.push({ kind: "Return" });

    methodScope.finalizeFunctionScope(methodIr.length);
    entries.push({
      ir: methodIr,
      numParams: totalParamCount,
      takesReceiver: true,
      numLocals: methodScope.nextLocal,
      name: `${ci.name}.${methodName}`,
      scopeMetadata: [...methodScope.scopeMetadata],
      localMetadata: [...methodScope.localMetadata],
      isGenerated: false,
      sourceFileName: ci.sourceFile.fileName,
      functionSpan: spanFromNode(member),
    });
  }

  for (const member of ci.node.members) {
    if (!ts.isMethodDeclaration(member)) continue;
    if (!hasStaticModifier(member)) continue;
    if (!ts.isIdentifier(member.name)) {
      diagnostics.push(
        makeDiag(
          LoweringDiagCode.ComputedClassMemberNameNotSupported,
          "Computed property names are not supported in class declarations",
          member.name
        )
      );
      continue;
    }

    const methodName = member.name.text;
    const userParamCount = member.parameters.length;

    const methodIr: IrNode[] = [];
    const methodParamLocals = new Map<string, number>();

    for (let i = 0; i < userParamCount; i++) {
      const p = member.parameters[i];
      if (ts.isIdentifier(p.name)) {
        methodParamLocals.set(p.name.text, i);
      }
    }

    const methodScope = new ScopeStack(userParamCount);
    const methodFuncScopeId = methodScope.initFunctionScope(0, `${ci.name}$${methodName}`);

    for (let i = 0; i < userParamCount; i++) {
      const p = member.parameters[i];
      if (ts.isIdentifier(p.name)) {
        methodScope.addParameterMetadata(p.name.text, i, methodFuncScopeId);
      }
    }

    const methodCtx: LowerContext = {
      services,
      projectNamespace,
      checker,
      paramsSymbol: undefined,
      paramLocals: methodParamLocals,
      scopeStack: methodScope,
      ir: methodIr,
      diagnostics,
      loopStack: [],
      breakStack: [],
      nextLabelId: 0,
      callsiteVars,
      functionTable,
      funcIdCounter,
      closureFunctions,
      thisLocalIndex: undefined,
      staticClassInfo: ci,
      currentFunctionName: `${ci.name}$${methodName}`,
      currentReturnTypeId: resolveSignatureReturnTypeId(member, checker, services, projectNamespace),
      classInfos,
    };

    lowerParameterPrologue(member.parameters, 0, methodCtx);

    if (member.body) {
      lowerStatements(member.body.statements, methodCtx);
    }

    methodIr.push({ kind: "PushConst", value: NIL_VALUE });
    methodIr.push({ kind: "Return" });

    methodScope.finalizeFunctionScope(methodIr.length);
    entries.push({
      ir: methodIr,
      numParams: userParamCount,
      numLocals: methodScope.nextLocal,
      name: `${ci.name}$${methodName}`,
      scopeMetadata: [...methodScope.scopeMetadata],
      localMetadata: [...methodScope.localMetadata],
      isGenerated: false,
      sourceFileName: ci.sourceFile.fileName,
      functionSpan: spanFromNode(member),
    });
  }

  const lowerGetterEntry = (member: ts.GetAccessorDeclaration, propName: string): void => {
    const isStatic = hasStaticModifier(member);

    if (isStatic) {
      const funcName = `${ci.name}$get_${propName}`;
      const getterIr: IrNode[] = [];
      const getterScope = new ScopeStack(0);
      getterScope.initFunctionScope(0, funcName);

      const getterCtx: LowerContext = {
        services,
        projectNamespace,
        checker,
        paramsSymbol: undefined,
        paramLocals: new Map(),
        scopeStack: getterScope,
        ir: getterIr,
        diagnostics,
        loopStack: [],
        breakStack: [],
        nextLabelId: 0,
        callsiteVars,
        functionTable,
        funcIdCounter,
        closureFunctions,
        thisLocalIndex: undefined,
        staticClassInfo: ci,
        currentFunctionName: funcName,
        currentReturnTypeId: resolveSignatureReturnTypeId(member, checker, services, projectNamespace),
        classInfos,
      };

      if (member.body) {
        lowerStatements(member.body.statements, getterCtx);
      }

      getterIr.push({ kind: "PushConst", value: NIL_VALUE });
      getterIr.push({ kind: "Return" });

      getterScope.finalizeFunctionScope(getterIr.length);
      entries.push({
        ir: getterIr,
        numParams: 0,
        numLocals: getterScope.nextLocal,
        name: funcName,
        scopeMetadata: [...getterScope.scopeMetadata],
        localMetadata: [...getterScope.localMetadata],
        isGenerated: false,
        sourceFileName: ci.sourceFile.fileName,
        functionSpan: spanFromNode(member),
      });
    } else {
      const funcName = `${ci.name}$get_${propName}`;
      const getterIr: IrNode[] = [];
      const getterScope = new ScopeStack(1);
      const getterFuncScopeId = getterScope.initFunctionScope(0, funcName);
      getterScope.addParameterMetadata("this", 0, getterFuncScopeId);

      const getterCtx: LowerContext = {
        services,
        projectNamespace,
        checker,
        paramsSymbol: undefined,
        paramLocals: new Map(),
        scopeStack: getterScope,
        ir: getterIr,
        diagnostics,
        loopStack: [],
        breakStack: [],
        nextLabelId: 0,
        callsiteVars,
        functionTable,
        funcIdCounter,
        closureFunctions,
        thisLocalIndex: 0,
        currentFunctionName: funcName,
        currentReturnTypeId: resolveSignatureReturnTypeId(member, checker, services, projectNamespace),
        classInfos,
      };

      if (member.body) {
        lowerStatements(member.body.statements, getterCtx);
      }

      getterIr.push({ kind: "PushConst", value: NIL_VALUE });
      getterIr.push({ kind: "Return" });

      getterScope.finalizeFunctionScope(getterIr.length);
      entries.push({
        ir: getterIr,
        numParams: 1,
        numLocals: getterScope.nextLocal,
        name: funcName,
        scopeMetadata: [...getterScope.scopeMetadata],
        localMetadata: [...getterScope.localMetadata],
        isGenerated: false,
        sourceFileName: ci.sourceFile.fileName,
        functionSpan: spanFromNode(member),
      });
    }
  };

  const lowerSetterEntry = (member: ts.SetAccessorDeclaration, propName: string): void => {
    const isStatic = hasStaticModifier(member);

    if (isStatic) {
      const funcName = `${ci.name}$set_${propName}`;
      const userParamCount = member.parameters.length;
      const setterIr: IrNode[] = [];
      const setterParamLocals = new Map<string, number>();

      for (let i = 0; i < userParamCount; i++) {
        const p = member.parameters[i];
        if (ts.isIdentifier(p.name)) {
          setterParamLocals.set(p.name.text, i);
        }
      }

      const setterScope = new ScopeStack(userParamCount);
      const setterFuncScopeId = setterScope.initFunctionScope(0, funcName);

      for (let i = 0; i < userParamCount; i++) {
        const p = member.parameters[i];
        if (ts.isIdentifier(p.name)) {
          setterScope.addParameterMetadata(p.name.text, i, setterFuncScopeId);
        }
      }

      const setterCtx: LowerContext = {
        services,
        projectNamespace,
        checker,
        paramsSymbol: undefined,
        paramLocals: setterParamLocals,
        scopeStack: setterScope,
        ir: setterIr,
        diagnostics,
        loopStack: [],
        breakStack: [],
        nextLabelId: 0,
        callsiteVars,
        functionTable,
        funcIdCounter,
        closureFunctions,
        thisLocalIndex: undefined,
        staticClassInfo: ci,
        currentFunctionName: funcName,
        currentReturnTypeId: undefined,
        classInfos,
      };

      lowerParameterPrologue(member.parameters, 0, setterCtx);
      if (member.body) {
        lowerStatements(member.body.statements, setterCtx);
      }

      setterIr.push({ kind: "PushConst", value: NIL_VALUE });
      setterIr.push({ kind: "Return" });

      setterScope.finalizeFunctionScope(setterIr.length);
      entries.push({
        ir: setterIr,
        numParams: userParamCount,
        numLocals: setterScope.nextLocal,
        name: funcName,
        scopeMetadata: [...setterScope.scopeMetadata],
        localMetadata: [...setterScope.localMetadata],
        isGenerated: false,
        sourceFileName: ci.sourceFile.fileName,
        functionSpan: spanFromNode(member),
      });
    } else {
      const funcName = `${ci.name}$set_${propName}`;
      const userParamCount = member.parameters.length;
      const totalParamCount = userParamCount + 1;
      const setterIr: IrNode[] = [];
      const setterParamLocals = new Map<string, number>();

      for (let i = 0; i < userParamCount; i++) {
        const p = member.parameters[i];
        if (ts.isIdentifier(p.name)) {
          setterParamLocals.set(p.name.text, i + 1);
        }
      }

      const setterScope = new ScopeStack(totalParamCount);
      const setterFuncScopeId = setterScope.initFunctionScope(0, funcName);
      setterScope.addParameterMetadata("this", 0, setterFuncScopeId);

      for (let i = 0; i < userParamCount; i++) {
        const p = member.parameters[i];
        if (ts.isIdentifier(p.name)) {
          setterScope.addParameterMetadata(p.name.text, i + 1, setterFuncScopeId);
        }
      }

      const setterCtx: LowerContext = {
        services,
        projectNamespace,
        checker,
        paramsSymbol: undefined,
        paramLocals: setterParamLocals,
        scopeStack: setterScope,
        ir: setterIr,
        diagnostics,
        loopStack: [],
        breakStack: [],
        nextLabelId: 0,
        callsiteVars,
        functionTable,
        funcIdCounter,
        closureFunctions,
        thisLocalIndex: 0,
        currentFunctionName: funcName,
        currentReturnTypeId: undefined,
        classInfos,
      };

      lowerParameterPrologue(member.parameters, 1, setterCtx);
      if (member.body) {
        lowerStatements(member.body.statements, setterCtx);
      }

      setterIr.push({ kind: "PushConst", value: NIL_VALUE });
      setterIr.push({ kind: "Return" });

      setterScope.finalizeFunctionScope(setterIr.length);
      entries.push({
        ir: setterIr,
        numParams: totalParamCount,
        numLocals: setterScope.nextLocal,
        name: funcName,
        scopeMetadata: [...setterScope.scopeMetadata],
        localMetadata: [...setterScope.localMetadata],
        isGenerated: false,
        sourceFileName: ci.sourceFile.fileName,
        functionSpan: spanFromNode(member),
      });
    }
  };

  // Accessors lower in member order, matching their func-id reservation order.
  for (const member of ci.node.members) {
    if (!ts.isGetAccessorDeclaration(member) && !ts.isSetAccessorDeclaration(member)) continue;
    if (!ts.isIdentifier(member.name)) {
      diagnostics.push(
        makeDiag(
          LoweringDiagCode.ComputedClassMemberNameNotSupported,
          "Computed property names are not supported in class declarations",
          member.name
        )
      );
      continue;
    }
    const propName = member.name.text;
    if (ts.isGetAccessorDeclaration(member)) {
      lowerGetterEntry(member, propName);
    } else {
      lowerSetterEntry(member, propName);
    }
  }

  return entries;
}

function makeDiag(
  code: LoweringDiagCode,
  message: string,
  node: ts.Node,
  severity: CompileDiagnostic["severity"] = "error"
): CompileDiagnostic {
  const sourceFile = node.getSourceFile();
  const diag: CompileDiagnostic = { code, message, severity };
  if (sourceFile) {
    const start = sourceFile.getLineAndCharacterOfPosition(node.getStart());
    const end = sourceFile.getLineAndCharacterOfPosition(node.getEnd());
    diag.line = start.line + 1;
    diag.column = start.character + 1;
    diag.endLine = end.line + 1;
    diag.endColumn = end.character + 1;
  }
  return diag;
}

function makeCompileDiag(code: CompileDiagCode, message: string, node: ts.Node): CompileDiagnostic {
  const sourceFile = node.getSourceFile();
  const diag: CompileDiagnostic = { code, message, severity: "error" };
  if (sourceFile) {
    const start = sourceFile.getLineAndCharacterOfPosition(node.getStart());
    const end = sourceFile.getLineAndCharacterOfPosition(node.getEnd());
    diag.line = start.line + 1;
    diag.column = start.character + 1;
    diag.endLine = end.line + 1;
    diag.endColumn = end.character + 1;
  }
  return diag;
}

function spanFromNode(node: ts.Node): IrSourceSpan | undefined {
  const sf = node.getSourceFile();
  if (!sf) return undefined;
  const start = sf.getLineAndCharacterOfPosition(node.getStart());
  const end = sf.getLineAndCharacterOfPosition(node.getEnd());
  return {
    startLine: start.line + 1,
    startColumn: start.character + 1,
    endLine: end.line + 1,
    endColumn: end.character + 1,
  };
}

function annotateFirstNode(ir: IrNode[], irStart: number, node: ts.Node, isStatementBoundary: boolean): void {
  if (ir.length <= irStart) return;
  const first = ir[irStart];
  if (first.kind === "Label" && ir.length > irStart + 1) {
    const next = ir[irStart + 1];
    if (!next.span) {
      next.span = spanFromNode(node);
      if (isStatementBoundary) next.isStatementBoundary = true;
    } else if (isStatementBoundary) {
      next.isStatementBoundary = true;
    }
    return;
  }
  if (!first.span) {
    first.span = spanFromNode(node);
    if (isStatementBoundary) first.isStatementBoundary = true;
  } else if (isStatementBoundary) {
    first.isStatementBoundary = true;
  }
}

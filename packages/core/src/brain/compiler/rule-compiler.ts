import { Dict } from "../../platform/dict";
import { Error } from "../../platform/error";
import { List, type ReadonlyList } from "../../platform/list";
import { logger } from "../../platform/logger";
import { kMaxLongStringLength } from "../../platform/stream";
import { StringUtils as SU } from "../../platform/string";
import { TypeUtils } from "../../platform/types";
import type { UniqueSet } from "../../platform/uniqueset";
import type {
  ActionDescriptor,
  ActionRef,
  BrainActionResolver,
  ITypeRegistry,
  NullableTypeDef,
  StructFieldDef,
  StructTypeDef,
  TypeId,
  UnionTypeDef,
} from "../../runtime";
import {
  type BrainActionArgSlot,
  type BrainActionDeclaredArgSlot,
  CoreFuncId,
  CoreOpId,
  CoreTypeIds,
  findPresenceSlotId,
  isBytecodeConversion,
  isDeclaredArgSlot,
  NativeType,
  NO_VARIABLE_INIT,
} from "../../runtime";
import { FALSE_VALUE, NIL_VALUE, TRUE_VALUE, type Value } from "../../runtime/value";
import type { IBrainTileDef, ITileCatalog } from "../interfaces";
import { CoreCapabilityBits, RuleSide } from "../interfaces";
import type { IBytecodeEmitter } from "../interfaces/emitter";
import type { BrainTileParameterDef } from "../tiles";
import type { ConstantPool } from "./constant-pool";
import {
  CompilationDiagCode,
  type DiagCode,
  type DiagnosticSeverity,
  type DiagParams,
  diagnosticSeverity,
  LinkDiagCode,
} from "./diagnostics";
import { type ArgumentEvaluation, argumentEvaluationOrder } from "./evaluation-order";
import type {
  ActuatorExpr,
  AssignmentExpr,
  BinaryOpExpr,
  EmptyExpr,
  ErrorExpr,
  Expr,
  ExprVisitor,
  FieldAccessExpr,
  LiteralExpr,
  ModifierExpr,
  OutputExpr,
  ParameterExpr,
  SensorExpr,
  ShaperExpr,
  SlotExpr,
  TypeEnv,
  TypeInfo,
  UnaryOpExpr,
  VariableExpr,
} from "./types";
import { acceptExprVisitor, isChainShaper } from "./types";
import { chainSignalOf } from "./when-result";

/**
 * Whether the bit of `expr` is its presence rather than its truthiness: a
 * sensor whose def carries {@link CoreCapabilityBits.PresenceGated}, alone or
 * read by shapers that read a value and produce one other than a Boolean, a
 * nullable Boolean counting as a Boolean. As a WHEN side's root it gates the
 * rule on presence; as the operand of a bit-reading shaper, of the trailing
 * chain or inside an expression, its bit is its presence. Any other
 * expression, an operator over a presence-gated sensor included, reports false.
 */
export function bitIsPresence(expr: Expr, types: ITypeRegistry): boolean {
  if (expr.kind === "shaper") {
    const signature = expr.tileDef.signature;
    return (
      signature.reads === "value" && !isBooleanType(signature.outputType, types) && bitIsPresence(expr.signal, types)
    );
  }
  return expr.kind === "sensor" && expr.tileDef.capabilities().get(CoreCapabilityBits.PresenceGated) === 1;
}

/** Whether `typeId` is the Boolean type or its nullable form. */
function isBooleanType(typeId: TypeId, types: ITypeRegistry): boolean {
  const def = types.get(typeId);
  const baseId = def?.nullable ? (def as NullableTypeDef).baseTypeId : typeId;
  return baseId === CoreTypeIds.Boolean;
}

/**
 * Compilation context for the bytecode emitter. Manages variable scope,
 * constant pool, and other state needed during compilation.
 */
interface CompilationContext {
  /** Maps variable names to their index in the variableNames list */
  variableIndices: Dict<string, number>;
  /** List of variable names, in order of first occurrence */
  variableNames: List<string>;
  /** Data type each variable slot was minted at, keyed by variable name */
  variableTypes: Dict<string, TypeId>;
  /**
   * Per-slot starting-value index into the value constant pool, or
   * {@link NO_VARIABLE_INIT}. Parallel to {@link variableNames}.
   */
  variableInitValues: List<number>;
  /**
   * Names already reported by a {@link CompilationDiagCode.VariableTypeConflict},
   * keyed `<varName>|<conflicting typeId>`, so each conflicting pair reports once.
   */
  reportedVariableConflicts: Dict<string, boolean>;
  /** Maps action keys to their program-local action slot */
  actionIndices: Dict<string, number>;
  /** Program-local action refs (bytecode actions only), populated on first use */
  actionRefs: List<ActionRef>;
  /** Resolves an action descriptor to its binding (host vs bytecode) at compile time */
  actionResolver: BrainActionResolver;
  /** Type information for each node */
  typeEnv: TypeEnv;
  /** Constant pool for managing literal values */
  constantPool: ConstantPool;
  /**
   * Type-table indices interned for struct values host actions construct at
   * runtime; the tree shaker takes them as explicit type-reachability roots.
   */
  pinnedTypeIndices: UniqueSet<number>;
  /** Type registry, used to instantiate the `List<T>` type of a repeated arg slot. */
  typeRegistry: ITypeRegistry;
  /** Tile catalogs, used to resolve a repeated slot's parameter element type. */
  catalogs: ReadonlyList<ITileCatalog>;
  /** Counter for assigning unique call-site IDs to host and action call instructions */
  nextCallSiteId: { value: number };
  /** Rule path of the rule being compiled, in `page/rule[/child]` form. */
  rulePath: string;
  /** Rule side being compiled. */
  ruleSide: RuleSide;
  /** Node id of the side's root expression, the one expression of the side code generation emits. */
  sideRootNodeId: number;
  /**
   * Whether the rule waits for an asynchronous host action at the root of the
   * side. When false the action's handle stands as the call's result and nothing
   * awaits it.
   */
  awaitsRootAction: boolean;
  /** Tiles of the rule side being compiled, indexed by expression span position. */
  sideTiles: ReadonlyList<IBrainTileDef>;
  /** Diagnostics collected during compilation */
  diags: List<CompilationDiag>;
}

/**
 * The native types whose falsy values are present values, in the order the
 * nothing test checks them: `false`, `0` and not-a-number, the empty string,
 * and an empty list, map, or buffer.
 */
const kPresentFalsyTypes = List.from([
  NativeType.Boolean,
  NativeType.Number,
  NativeType.String,
  NativeType.List,
  NativeType.Map,
  NativeType.Buffer,
]);

/**
 * The labels one action call's placed values jump to when a tested value
 * evaluates to nothing. Each is minted by the first value that needs it and
 * marked at the call's gate tail.
 */
interface NothingGate {
  /** Entry taken with the arg buffer and the tested value on the stack. */
  argLabel?: number;
  /** Entry taken with the arg buffer, a repeated slot's list, and the tested element on the stack. */
  elementLabel?: number;
  /** Entry taken with a shaper's tested operand alone on the stack, before its arg buffer. */
  signalLabel?: number;
}

/**
 * The value node of the placed argument `expr`: a parameter's value, or `expr`
 * itself for a bare value. A lone parameter word, which carries no value,
 * yields the word itself.
 */
function placedValueNode(expr: Expr): Expr {
  return expr.kind === "parameter" && expr.value !== undefined ? expr.value : expr;
}

/**
 * Compilation diagnostic with node reference. An "error" blocks producing a
 * program; a "warning" reports degraded output that still compiles.
 */
export interface CompilationDiag {
  code: DiagCode;
  severity: DiagnosticSeverity;
  message: string;
  nodeId: number;
  /** Machine-readable values `message` interpolates; absent when it interpolates none. */
  params?: DiagParams;
}

/**
 * Bytecode emitter that walks an expression AST and generates VM instructions.
 *
 * Lowering a value-producing node leaves exactly one value on the operand
 * stack, recovery paths included: a node the emitter cannot lower stands a NIL
 * in its place. Modifier and empty nodes produce no value; their enclosing call
 * lowers them without visiting.
 */
export class ExprCompiler implements ExprVisitor<void> {
  constructor(
    private readonly emitter: IBytecodeEmitter,
    private readonly context: CompilationContext
  ) {}

  /**
   * Get the next unique call-site ID for a host-backed call.
   * This ID is used by host functions to persist per-call-site state.
   */
  private nextCallSiteId(): number {
    return this.context.nextCallSiteId.value++;
  }

  private getOrCreateActionSlot(actionKey: string): number {
    const existingSlot = this.context.actionIndices.get(actionKey);
    if (existingSlot !== undefined) {
      return existingSlot;
    }

    const actionSlot = this.context.actionRefs.size();
    this.context.actionIndices.set(actionKey, actionSlot);
    this.context.actionRefs.push({ slot: actionSlot, key: actionKey });
    return actionSlot;
  }

  // ==========================================
  // Binary Operators
  // ==========================================

  visitBinaryOp(expr: BinaryOpExpr): void {
    const typeInfo = this.context.typeEnv.get(expr.nodeId);
    if (!typeInfo) {
      this.context.diags.push({
        code: CompilationDiagCode.MissingTypeInfo,
        severity: diagnosticSeverity(CompilationDiagCode.MissingTypeInfo),
        message: `Missing type information for binary operator`,
        nodeId: expr.nodeId,
      });
      // Emit nil placeholder to maintain stack consistency
      this.pushNilPlaceholder();
      return;
    }

    // An `and` or `or` with an overload short-circuits; one with none lowers
    // as every other operator with none does, to NIL.
    const opId = expr.operator.op.id;
    if (typeInfo.overload !== undefined && (opId === CoreOpId.And || opId === CoreOpId.Or)) {
      this.emitShortCircuit(expr, opId === CoreOpId.And);
      return;
    }

    // Open the binary host-call buffer (slot 0 = lhs, slot 1 = rhs):
    // push two NIL fillers, lower each operand into its slot via
    // STACK_SET_REL, then HOST_CALL.
    this.pushNil();
    this.pushNil();
    acceptExprVisitor(expr.left, this);
    this.emitGuardedConversion(expr.left);
    this.emitter.stackSetRel(1);
    acceptExprVisitor(expr.right, this);
    this.emitGuardedConversion(expr.right);
    this.emitter.stackSetRel(0);
    this.emitBinaryOp(typeInfo);
  }

  /**
   * Emits the conversion inference annotated on `value`, just evaluated onto
   * the stack, behind {@link emitNothingTest}: a value that is nothing skips
   * the conversion and NIL replaces it. A fixed literal (see
   * {@link fixedLiteralType}) other than nil converts untested; the nil
   * literal converts nothing and stands as NIL. Emits nothing when `value`
   * carries no conversion.
   *
   * Stack effect: `[value] -> [converted value or NIL]`.
   */
  private emitGuardedConversion(value: Expr): void {
    if (this.context.typeEnv.get(value.nodeId)?.conversion === undefined) {
      return;
    }
    const literalType = this.fixedLiteralType(value);
    if (literalType !== undefined) {
      if (literalType !== NativeType.Nil) {
        this.emitConversionIfNeeded(value.nodeId);
      }
      return;
    }
    const nothingLabel = this.emitter.label();
    const endLabel = this.emitter.label();
    this.emitNothingTest(value, nothingLabel);
    this.emitConversionIfNeeded(value.nodeId);
    this.emitter.jmp(endLabel);
    this.emitter.mark(nothingLabel);
    this.emitter.pop();
    this.pushNil();
    this.emitter.mark(endLabel);
  }

  /**
   * The native type of `value`'s value type when `value` is a fixed literal:
   * the nil literal, or a literal tile of a non-nullable number, boolean,
   * string, or enum type. Undefined for every other expression, a literal tile
   * of any other type included.
   */
  private fixedLiteralType(value: Expr): NativeType | undefined {
    if (value.kind !== "literal") {
      return undefined;
    }
    const def = this.context.typeRegistry.get(value.tileDef.valueType);
    if (def === undefined || def.nullable) {
      return undefined;
    }
    const coreType = def.coreType;
    switch (coreType) {
      case NativeType.Nil:
      case NativeType.Number:
      case NativeType.Boolean:
      case NativeType.String:
      case NativeType.Enum:
        return coreType;
      default:
        return undefined;
    }
  }

  /**
   * Emit a type-conversion call if the node's TypeInfo has a conversion.
   * The value to convert must already be on top of the stack: that single
   * value is the conversion's slot-0 buffer. A host-function conversion
   * emits `HOST_CALL convFnId, 1, csId`; a bytecode conversion emits
   * `ACTION_CALL actionSlot, 1, csId` against the program-local action slot
   * keyed by the conversion's action key, bound to the compiled convert
   * function at link. Stack effect: `[value] -> [converted_value]`.
   */
  private emitConversionIfNeeded(nodeId: number): void {
    const typeInfo = this.context.typeEnv.get(nodeId);
    if (!typeInfo || !typeInfo.conversion) {
      return;
    }

    const conversion = typeInfo.conversion;
    if (isBytecodeConversion(conversion)) {
      const actionSlot = this.getOrCreateActionSlot(conversion.descriptor.key);
      this.emitter.actionCall(actionSlot, 1, this.nextCallSiteId());
      return;
    }
    this.emitter.hostCall(conversion.id, 1, this.nextCallSiteId());
  }

  /** Push a `NIL_VALUE` constant -- used as filler in host-call arg buffers. */
  private pushNil(): void {
    const idx = this.context.constantPool.addOther(NIL_VALUE);
    this.emitter.pushConst(idx);
  }

  /**
   * Lowers an `and` (`isAnd`) or an `or` that has an overload as a branch over
   * its operands, each converted by {@link emitGuardedConversion} as inference
   * annotated it: the converted left operand decides when it is falsy (`and`)
   * or truthy (`or`), and the right operand is then not evaluated; otherwise
   * the converted right operand is the result. Calls no host function for the
   * operator itself.
   *
   * Stack effect: `[] -> [converted deciding operand]`.
   */
  private emitShortCircuit(expr: BinaryOpExpr, isAnd: boolean): void {
    acceptExprVisitor(expr.left, this);
    this.emitGuardedConversion(expr.left);
    // The copy is the result when the left operand decides.
    this.emitter.dup();
    const endLabel = this.emitter.label();
    if (isAnd) {
      this.emitter.jmpIfFalse(endLabel);
    } else {
      this.emitter.jmpIfTrue(endLabel);
    }
    this.emitter.pop();
    acceptExprVisitor(expr.right, this);
    this.emitGuardedConversion(expr.right);
    this.emitter.mark(endLabel);
  }

  private emitBinaryOp(typeInfo: TypeInfo): void {
    // The 2-slot arg buffer is already in place on the stack. Emit
    // HOST_CALL (or HOST_CALL_ASYNC + AWAIT) to consume it. Assignment never
    // reaches here: it lowers through visitAssignment.
    const fnEntry = typeInfo.overload?.fnEntry;
    if (fnEntry) {
      if (fnEntry.isAsync) {
        this.emitter.hostCallAsync(fnEntry.id, 2, this.nextCallSiteId());
        // Automatically await async operators so their result can be used by
        // subsequent operations This makes async operators work correctly in
        // multi-step operator chains
        this.emitter.await();
        return;
      }
      this.emitter.hostCall(fnEntry.id, 2, this.nextCallSiteId());
    } else {
      // This should have been caught during type inference, but handle
      // gracefully The diagnostic is tracked against the operator's nodeId,
      // which we don't have here. The caller already pushed two NIL
      // fillers as the buffer; pop them and push a NIL placeholder to
      // restore stack balance.
      this.emitter.pop();
      this.emitter.pop();
      this.pushNilPlaceholder();
    }
  }

  // ==========================================
  // Unary Operators
  // ==========================================

  visitUnaryOp(expr: UnaryOpExpr): void {
    const typeInfo = this.context.typeEnv.get(expr.nodeId);
    if (!typeInfo) {
      this.context.diags.push({
        code: CompilationDiagCode.MissingTypeInfo,
        severity: diagnosticSeverity(CompilationDiagCode.MissingTypeInfo),
        message: `Missing type information for unary operator`,
        nodeId: expr.nodeId,
      });
      // Emit nil placeholder to maintain stack consistency
      this.pushNilPlaceholder();
      return;
    }

    // Open the unary host-call buffer (slot 0 = operand): push one NIL
    // filler, lower the operand, STACK_SET_REL 0 to overwrite the filler.
    this.pushNil();
    acceptExprVisitor(expr.operand, this);
    this.emitGuardedConversion(expr.operand);
    this.emitter.stackSetRel(0);
    this.emitUnaryOp(typeInfo);
  }

  private emitUnaryOp(typeInfo: TypeInfo): void {
    const fnEntry = typeInfo.overload?.fnEntry;
    if (fnEntry) {
      if (fnEntry.isAsync) {
        this.emitter.hostCallAsync(fnEntry.id, 1, this.nextCallSiteId());
        // Automatically await async operators so their result can be used by
        // subsequent operations This makes async operators work correctly in
        // multi-step operator chains
        this.emitter.await();
        return;
      }
      this.emitter.hostCall(fnEntry.id, 1, this.nextCallSiteId());
    } else {
      // This should have been caught during type inference, but handle
      // gracefully The diagnostic is tracked against the operator's nodeId,
      // which we don't have here. Pop the 1-slot buffer and push a NIL
      // placeholder to maintain stack balance.
      this.emitter.pop();
      this.pushNilPlaceholder();
    }
  }

  // ==========================================
  // Literals
  // ==========================================

  visitLiteral(expr: LiteralExpr): void {
    const value = expr.tileDef.value;
    if (TypeUtils.isString(value) && SU.utf8ByteLength(value) > kMaxLongStringLength) {
      this.reportStringTooLarge(expr.nodeId, "Text");
      this.pushNilPlaceholder();
      return;
    }
    // Convert literal value to a VM Value object and route to the appropriate
    // typed sub-pool of the constant pool.
    this.pushLiteralValue(value);
  }

  /**
   * Record a {@link CompilationDiagCode.StringTooLarge} error for the string
   * `what` names ("Text" or "A variable name") at node `nodeId`.
   */
  private reportStringTooLarge(nodeId: number, what: string): void {
    const sideName = this.context.ruleSide === RuleSide.When ? "WHEN" : "DO";
    this.context.diags.push({
      code: CompilationDiagCode.StringTooLarge,
      severity: diagnosticSeverity(CompilationDiagCode.StringTooLarge),
      message: `${what} in rule '${this.context.rulePath}' ${sideName} is too long to compile.`,
      nodeId,
      params: { rulePath: this.context.rulePath, side: this.context.ruleSide },
    });
  }

  /**
   * Add `value` to the appropriate typed sub-pool and emit the matching
   * `PUSH_CONST*` opcode. Plain numbers go to the number pool, plain strings
   * to the string pool, everything else to the residual pool.
   */
  private pushLiteralValue(value: unknown): void {
    const valueObj: Value = this.valueFromLiteral(value);
    this.pushValueConstant(valueObj);
  }

  /** Add a pre-built `Value` to the appropriate typed sub-pool and emit the matching push opcode. */
  private pushValueConstant(value: Value): void {
    const ref = this.context.constantPool.addValue(value);
    if (ref.kind === "number") {
      this.emitter.pushConstNum(ref.idx);
    } else if (ref.kind === "string") {
      this.emitter.pushConstStr(ref.idx);
    } else {
      this.emitter.pushConst(ref.idx);
    }
  }

  /** Push a `NIL` placeholder used for stack-balance recovery on compilation errors. */
  private pushNilPlaceholder(): void {
    const idx = this.context.constantPool.addOther(NIL_VALUE);
    this.emitter.pushConst(idx);
  }

  /** Add a string to the string sub-pool and emit `PUSH_CONST_STR`. */
  private pushStringConstant(value: string): void {
    const idx = this.context.constantPool.addString(value);
    this.emitter.pushConstStr(idx);
  }

  /** Add a number to the number sub-pool and emit `PUSH_CONST_NUM`. */
  private pushNumberConstant(value: number): void {
    const idx = this.context.constantPool.addNumber(value);
    this.emitter.pushConstNum(idx);
  }

  private valueFromLiteral(value: unknown): Value {
    // Helper to convert a literal value to a VM Value
    if (value === undefined) {
      return { t: NativeType.Nil };
    }
    if (TypeUtils.isBoolean(value)) {
      return { t: NativeType.Boolean, v: value };
    }
    if (TypeUtils.isNumber(value)) {
      return { t: NativeType.Number, v: value };
    }
    if (TypeUtils.isString(value)) {
      return { t: NativeType.String, v: value };
    }
    // If the value is already a Value object (e.g. a StructValue from a native-struct literal),
    // pass it through directly. Value objects always have a `.t` discriminant.
    if (TypeUtils.isObject(value) && (value as Value).t !== undefined) {
      return value as Value;
    }
    // Unknown type
    return { t: NativeType.Unknown };
  }

  // ==========================================
  // Variables
  // ==========================================

  visitVariable(expr: VariableExpr): void {
    // Variables are always r-values in this context (loads)
    // For l-values, see visitAssignment which handles stores
    const varNameIdx = this.getOrCreateVariableIndex(expr.tileDef.varName, expr.tileDef.varType, expr.nodeId);
    this.emitter.loadVarSlot(varNameIdx);
  }

  visitOutput(expr: OutputExpr): void {
    this.pinStructType(expr.tileDef.outputType);
    // Read the sensor output's backing rule variable. RuleContextGetVariable
    // takes the name in arg slot 1 and ignores slot 0 (the method receiver), so
    // slot 0 is a nil filler and slot 1 is the constant output key.
    this.pushNil();
    this.pushStringConstant(expr.tileDef.outputKey);
    this.emitter.hostCall(CoreFuncId.RuleContextGetVariable, 2, this.nextCallSiteId());
  }

  /**
   * Slot id for `varName`, minting one on first occurrence. A minted slot
   * records `varType` and resolves that type's starting value into the value
   * constant pool. A later occurrence of the same name at a different type
   * shares the slot and reports a
   * {@link CompilationDiagCode.VariableTypeConflict}. Minting a slot for a
   * name too long to compile reports a
   * {@link CompilationDiagCode.StringTooLarge}.
   *
   * @param varName - Variable name carried by the variable tile.
   * @param varType - Data type the tile declares the variable at.
   * @param nodeId - Node id the diagnostics point at.
   */
  private getOrCreateVariableIndex(varName: string, varType: TypeId, nodeId: number): number {
    const existingIdx = this.context.variableIndices.get(varName);
    if (existingIdx !== undefined) {
      this.reportVariableTypeConflictIfAny(varName, varType, nodeId);
      return existingIdx;
    }

    if (SU.utf8ByteLength(varName) > kMaxLongStringLength) {
      this.reportStringTooLarge(nodeId, "A variable name");
    }

    // Variable not yet seen - add to variable names list
    const newIdx = this.context.variableNames.size();
    this.context.variableIndices.set(varName, newIdx);
    this.context.variableNames.push(varName);
    this.context.variableTypes.set(varName, varType);
    this.context.variableInitValues.push(this.resolveVariableInit(varType));
    return newIdx;
  }

  /**
   * Value-pool index of `varType`'s starting value, or
   * {@link NO_VARIABLE_INIT} when the type declares none.
   */
  private resolveVariableInit(varType: TypeId): number {
    const zero = this.context.typeRegistry.get(varType)?.zero;
    if (zero === undefined) {
      return NO_VARIABLE_INIT;
    }
    return this.context.constantPool.addOther(zero);
  }

  /** Report a slot whose name is reused at a second data type, once per name/type pair. */
  private reportVariableTypeConflictIfAny(varName: string, varType: TypeId, nodeId: number): void {
    const boundType = this.context.variableTypes.get(varName);
    if (boundType === undefined || boundType === varType) {
      return;
    }
    const reportKey = `${varName}|${varType}`;
    if (this.context.reportedVariableConflicts.get(reportKey) !== undefined) {
      return;
    }
    this.context.reportedVariableConflicts.set(reportKey, true);
    const message =
      `Variable '${varName}' is used as both '${boundType}' and '${varType}'; ` +
      `both share one slot, which holds '${boundType}' values.`;
    logger.warn(message);
    this.context.diags.push({
      code: CompilationDiagCode.VariableTypeConflict,
      severity: diagnosticSeverity(CompilationDiagCode.VariableTypeConflict),
      message,
      nodeId,
      params: {
        varName,
        expectedTypeIds: List.from([boundType]),
        actualTypeIds: List.from([varType]),
      },
    });
  }

  // ==========================================
  // Assignment
  // ==========================================

  visitAssignment(expr: AssignmentExpr): void {
    // Assignment: target = value
    // Strategy depends on whether target is a variable or field access.

    if (expr.target.kind === "errorExpr") {
      // A target that is an error node drops the assignment: the node reports
      // the drop and leaves its placeholder as the assignment's value.
      acceptExprVisitor(expr.target, this);
    } else if (expr.target.kind === "fieldAccess") {
      this.emitGuardedFieldStore(expr.target, expr.value, this.valueIsDiscarded(expr));
    } else {
      // Variable assignment: var = value
      // 1. Emit the value expression (pushes result to stack)
      // 2. Duplicate it (so assignment can also return a value)
      // 3. Store to the target variable
      // Result: value remains on stack (assignment is an expression)
      const varNameIdx = this.getOrCreateVariableIndex(
        expr.target.tileDef.varName,
        expr.target.tileDef.varType,
        expr.target.nodeId
      );

      // Emit value expression (pushes result onto stack), converting it into
      // the variable's type if inference annotated a conversion
      acceptExprVisitor(expr.value, this);
      this.emitGuardedConversion(expr.value);

      // Duplicate the value so assignment returns it
      this.emitter.dup();

      // Store the top value to the variable in execution context
      this.emitter.storeVarSlot(varNameIdx);

      // Stack now contains the assigned value (assignment as expression)
    }
  }

  /**
   * Whether the value `expr` evaluates to is discarded: `expr` is the root
   * expression of a DO side, with or without groups around it, and nothing
   * reads the value a DO side leaves. Every other value is read: an operand,
   * an assigned value, an argument value, the value of a WHEN side.
   */
  private valueIsDiscarded(expr: Expr): boolean {
    return this.context.ruleSide === RuleSide.Do && expr.nodeId === this.context.sideRootNodeId;
  }

  /**
   * Lowers an assignment of `value` to the field `target` names. The chain of
   * declared field reads leading to the field's object is read first, then the
   * value evaluates and is stored, then each link of the chain goes back,
   * innermost first, through the field setter of the object it was read from,
   * where that object's type has one. A falsy object stores nothing; the value
   * evaluates all the same. The assignment evaluates to the stored value, or to
   * NIL when nothing is stored; when `discarded`, it leaves the chain's root.
   *
   * Stack effect: `[] -> [stored value or NIL]`, or `[] -> [root]` when discarded.
   */
  private emitGuardedFieldStore(target: FieldAccessExpr, value: Expr, discarded: boolean): void {
    const skipLabel = this.emitter.label();
    const endLabel = this.emitter.label();

    // The field names of the links between the root and the terminal object,
    // innermost first. The root is the first object down the target that is not
    // itself a read of a declared field; an undeclared target field has no links.
    const links = List.empty<string>();
    let root: Expr = target.object;
    if (this.isDeclaredField(target)) {
      while (root.kind === "fieldAccess" && this.isDeclaredField(root)) {
        links.push(root.accessor.fieldName);
        root = root.object;
      }
    }

    // A read assignment's result slot, below the root, NIL until the store fills it.
    if (!discarded) {
      this.pushNil();
    }

    // Down: the root evaluates, then each link reads its field from the
    // intermediate below it, every intermediate staying on the stack:
    // `[root, i1, ..., iN]`. A falsy intermediate (nil, void, unknown, or a
    // struct whose type's existence hook reports it gone) reads no further
    // link: NIL stands for every intermediate still unread.
    acceptExprVisitor(root, this);
    if (links.size() > 0) {
      // Each link tests the intermediate it reads from; a falsy one jumps to the
      // fill entry that pads every unread intermediate with NIL.
      const fillLabels = List.empty<number>();
      for (let i = links.size() - 1; i >= 0; i--) {
        const fillLabel = this.emitter.label();
        fillLabels.push(fillLabel);
        this.emitter.dup();
        this.emitter.jmpIfFalse(fillLabel);
        this.emitter.dup();
        this.emitFieldRead(links.get(i));
      }
      const chainEndLabel = this.emitter.label();
      this.emitter.jmp(chainEndLabel);
      for (let i = 0; i < fillLabels.size(); i++) {
        this.emitter.mark(fillLabels.get(i));
        this.pushNil();
      }
      this.emitter.mark(chainEndLabel);
    }

    // Store: two spare copies of the terminal object, one testing the guard and
    // one staying as the store target; the value converts into the field's type
    // as inference annotated. A truthy terminal object means every intermediate is.
    this.emitter.dup();
    this.emitter.dup();
    acceptExprVisitor(value, this);
    this.emitGuardedConversion(value);
    // [..., object, object, object, value] -> [..., object, value, object]
    this.emitter.stackSetRel(1);
    this.emitter.jmpIfFalse(skipLabel);
    if (!discarded) {
      // [result, root, i1, ..., iN, value]: the value becomes the result.
      this.emitter.dup();
      this.emitter.stackSetRel(links.size() + 2);
    }
    // The deep copy keeps the brain's struct value-semantics.
    this.emitter.structDeepCopy();
    this.emitFieldStore(target.accessor.fieldName);
    // Write-back: each intermediate goes back into the field of its parent it
    // was read from, innermost first, with no copy. A parent whose own type has
    // a field setter and declares the field gets the updated intermediate
    // through it, since its getter can hand out a copy; a read-only field
    // holding a host object is left as it is. A plain struct holds the field by
    // reference, and keeps what evaluating the value put there.
    for (let i = 0; i < links.size(); i++) {
      this.emitFieldStoreBack(links.get(i));
    }
    if (!discarded) {
      this.emitter.pop();
    }
    this.emitter.jmp(endLabel);
    this.emitter.mark(skipLabel);
    // Drops the value and every intermediate above the root, and the root above a read assignment's NIL result.
    const drops = discarded ? links.size() + 1 : links.size() + 2;
    for (let i = 0; i < drops; i++) {
      this.emitter.pop();
    }
    this.emitter.mark(endLabel);
  }

  // ==========================================
  // Parameters
  // ==========================================

  /**
   * Lowers a parameter's value onto the stack. A lone word has no value and
   * emits nothing.
   *
   * Stack effect: `[] -> [value]`, or `[] -> []` for a lone word.
   */
  visitParameter(expr: ParameterExpr): void {
    if (expr.value !== undefined) acceptExprVisitor(expr.value, this);
  }

  // ==========================================
  // Modifiers
  // ==========================================

  visitModifier(expr: ModifierExpr): void {
    // Do nothing - modifiers are emitted as boolean flags in visitActuator and visitSensor
  }

  // ==========================================
  // Actuators
  // ==========================================

  /** Lowers an actuator call; its result, or a handle nothing awaits, is left on the stack, where the DO side ignores it. */
  visitActuator(expr: ActuatorExpr): void {
    this.emitActionCall(expr);
  }

  // ==========================================
  // Sensors (Queries/Readings)
  // ==========================================

  /** Lowers a sensor call, leaving its reading on the stack. */
  visitSensor(expr: SensorExpr): void {
    this.emitActionCall(expr);
  }

  /**
   * Lowers an action call: its positional arg buffer, then its dispatch. Each
   * placed value -- a bare value or a parameter's value -- other than a fixed
   * literal (see {@link fixedLiteralType}) gates the call: when
   * {@link emitNothingTest} finds it nothing, no later argument evaluates, the
   * action is not dispatched, and NIL stands as the call's result. A fixed
   * literal, the nil literal included, a lone parameter word, and an argument
   * slot the author left empty gate nothing; a lone word's slot and an empty
   * slot arrive as NIL.
   *
   * Stack effect: `[] -> [result]`.
   */
  private emitActionCall(expr: ActuatorExpr | SensorExpr): void {
    const action = expr.tileDef.action;
    const argSlots = action.callDef.argSlots;
    const argc = argSlots.size();
    const gate: NothingGate = {};

    this.emitActionArguments(argSlots, argumentEvaluationOrder(expr), expr.parameters, expr.modifiers, gate, 0);
    const callSiteId = this.nextCallSiteId();
    const awaits = this.context.awaitsRootAction || !this.valueIsDiscarded(expr);
    this.emitActionDispatch(action, argc, callSiteId, expr.nodeId, awaits);
    this.emitNothingGateTail(gate, argc, NIL_VALUE);
  }

  // ==========================================
  // Shapers
  // ==========================================

  /**
   * Lowers a shaper's call through the one action dispatch, slot 0 holding
   * what it reads of its operand and the other slots filled as an action
   * call's are. A value reader reads the operand's value, converted as
   * inference annotated it, and an operand that is nothing skips the call as
   * an argument that is nothing does; a bit reader reads its bit
   * ({@link emitSignalBit}), a chain link's above the chain signal's value. A
   * skipped call leaves NIL, `false` for a bit producer. A shaper of the failed
   * type lowers its operand, a chain link its chain's signal, and leaves NIL.
   * Stack effect: `[] -> [result]`; a chain link `[] -> [value or nil, bit]`,
   * or `[] -> [nil]` when it has the failed type.
   */
  visitShaper(expr: ShaperExpr): void {
    const signal = expr.signal;
    if (this.context.typeEnv.get(expr.nodeId)?.failed) {
      acceptExprVisitor(isChainShaper(expr) ? chainSignalOf(expr) : signal, this);
      this.emitter.pop();
      this.pushNilPlaceholder();
      return;
    }
    const signature = expr.tileDef.signature;
    const gate: NothingGate = {};
    if (signature.reads === "value") {
      acceptExprVisitor(signal, this);
      const literalType = this.fixedLiteralType(signal);
      if (literalType === undefined || literalType === NativeType.Nil) {
        gate.signalLabel = this.emitter.label();
        this.emitNothingTest(signal, gate.signalLabel);
      }
      this.emitConversionIfNeeded(signal.nodeId);
    } else if (isChainShaper(signal)) {
      acceptExprVisitor(signal, this);
    } else {
      this.emitSignalBit(signal, isChainShaper(expr));
    }
    const action = expr.tileDef.action;
    const argSlots = action.callDef.argSlots;
    const argc = argSlots.size();
    this.emitActionArguments(argSlots, argumentEvaluationOrder(expr), expr.parameters, expr.modifiers, gate, 1);
    this.emitActionDispatch(action, argc, this.nextCallSiteId(), expr.nodeId);
    this.emitNothingGateTail(gate, argc, signature.produces === "bit" ? FALSE_VALUE : NIL_VALUE);
  }

  /**
   * Lowers `signal`, the operand a bit-reading shaper reads, and pushes its
   * bit: presence where {@link bitIsPresence} holds, truthiness elsewhere.
   * With `keepValue`, for a trailing chain, the bit stands above the value,
   * NIL taking its place when the bit is false; otherwise the bit alone does.
   *
   * Stack effect: `[] -> [value or nil, true or false]`, or `[] -> [true or false]`.
   */
  private emitSignalBit(signal: Expr, keepValue: boolean): void {
    const offLabel = this.emitter.label();
    const onLabel = this.emitter.label();
    acceptExprVisitor(signal, this);
    if (keepValue) this.emitter.dup();
    if (bitIsPresence(signal, this.context.typeRegistry)) {
      this.emitter.typeCheck(NativeType.Nil);
      this.emitter.jmpIfTrue(offLabel);
    } else {
      this.emitter.jmpIfFalse(offLabel);
    }
    this.pushValueConstant(TRUE_VALUE);
    this.emitter.jmp(onLabel);
    this.emitter.mark(offLabel);
    if (keepValue) {
      this.emitter.pop();
      this.pushNil();
    }
    this.pushValueConstant(FALSE_VALUE);
    this.emitter.mark(onLabel);
  }

  /**
   * The label of `gate` an argument jumps to when it evaluated to nothing,
   * minted on first use.
   *
   * @param gate - The call's gate labels.
   * @param element - Whether the argument is an element of a repeated slot, with its list below it.
   */
  private nothingGateLabel(gate: NothingGate, element: boolean): number {
    if (element) {
      gate.elementLabel = gate.elementLabel ?? this.emitter.label();
      return gate.elementLabel;
    }
    gate.argLabel = gate.argLabel ?? this.emitter.label();
    return gate.argLabel;
  }

  /**
   * Emits the nothing test of `value`, just evaluated onto the stack: jumps to
   * `nothingLabel`, the value still on the stack, when it is nothing, and
   * falls through with it otherwise. A value of static type number, boolean,
   * or string is nothing exactly when `TYPE_CHECK` finds it nil. A value of
   * any other static type is nothing when it is falsy and `TYPE_CHECK` finds
   * it none of the boolean, number, string, list, map, and buffer types its
   * static type admits; for a type admitting none of them, or no known type,
   * truthiness alone decides.
   *
   * Stack effect: `[value] -> [value]`.
   */
  private emitNothingTest(value: Expr, nothingLabel: number): void {
    this.emitter.dup();
    if (this.isNothingOnlyWhenNil(value.nodeId)) {
      this.emitter.typeCheck(NativeType.Nil);
      this.emitter.jmpIfTrue(nothingLabel);
      return;
    }
    const falsyTypes = this.presentFalsyTypes(this.context.typeEnv.get(value.nodeId)?.inferred);
    if (falsyTypes.size() === 0) {
      this.emitter.jmpIfFalse(nothingLabel);
      return;
    }
    const passLabel = this.emitter.label();
    this.emitter.jmpIfTrue(passLabel);
    const last = falsyTypes.size() - 1;
    for (let i = 0; i <= last; i++) {
      this.emitter.dup();
      this.emitter.typeCheck(falsyTypes.get(i));
      if (i < last) {
        this.emitter.jmpIfTrue(passLabel);
      } else {
        this.emitter.jmpIfFalse(nothingLabel);
      }
    }
    this.emitter.mark(passLabel);
  }

  /**
   * The native types among boolean, number, string, list, map, and buffer, in
   * that order, that a value of static type `typeId` may hold: every one for
   * `Any`, those of its members for a union, and the type's own native type
   * otherwise. A nullable type holds those of its base. Empty for an absent or
   * unregistered type.
   */
  private presentFalsyTypes(typeId: TypeId | undefined): List<NativeType> {
    const admitted = List.empty<NativeType>();
    for (let i = 0; i < kPresentFalsyTypes.size(); i++) {
      const nativeType = kPresentFalsyTypes.get(i);
      if (this.admitsNativeType(typeId, nativeType)) {
        admitted.push(nativeType);
      }
    }
    return admitted;
  }

  /** Whether a value of static type `typeId` may be a value of native type `nativeType`. */
  private admitsNativeType(typeId: TypeId | undefined, nativeType: NativeType): boolean {
    let def = typeId === undefined ? undefined : this.context.typeRegistry.get(typeId);
    if (def?.nullable) {
      def = this.context.typeRegistry.get((def as NullableTypeDef).baseTypeId);
    }
    if (def === undefined) {
      return false;
    }
    if (def.coreType === NativeType.Any) {
      return true;
    }
    if (def.coreType === NativeType.Union) {
      const members = (def as UnionTypeDef).memberTypeIds;
      for (let i = 0; i < members.size(); i++) {
        if (this.admitsNativeType(members.get(i), nativeType)) {
          return true;
        }
      }
      return false;
    }
    return def.coreType === nativeType;
  }

  /**
   * Whether the value lowered from node `nodeId` is nothing exactly when nil:
   * its static type is number, boolean, or string.
   */
  private isNothingOnlyWhenNil(nodeId: number): boolean {
    const typeId = this.context.typeEnv.get(nodeId)?.inferred;
    const coreType = typeId === undefined ? undefined : this.context.typeRegistry.get(typeId)?.coreType;
    return coreType === NativeType.Number || coreType === NativeType.Boolean || coreType === NativeType.String;
  }

  /**
   * Emits the tail an action call's tested values jump to, after its dispatch,
   * which jumps past it: the tail drops the arg buffer and the value that was
   * nothing, then pushes `skipped` as the call's result. A repeated slot's
   * element enters one drop earlier, with its list; a shaper's operand, tested
   * before the buffer stands, at the last drop. Emits nothing when no value is
   * tested.
   *
   * @param gate - The labels the call's operand and arguments jumped to.
   * @param argc - Width of the call's arg buffer.
   * @param skipped - The result of a call not dispatched: NIL, or `false` for a bit-producing shaper.
   */
  private emitNothingGateTail(gate: NothingGate, argc: number, skipped: Value): void {
    if (gate.argLabel === undefined && gate.elementLabel === undefined && gate.signalLabel === undefined) {
      return;
    }
    const endLabel = this.emitter.label();
    this.emitter.jmp(endLabel);
    if (gate.elementLabel !== undefined) {
      this.emitter.mark(gate.elementLabel);
      this.emitter.pop();
    }
    if (gate.argLabel !== undefined) {
      this.emitter.mark(gate.argLabel);
    }
    for (let i = 0; i < argc; i++) {
      this.emitter.pop();
    }
    if (gate.signalLabel !== undefined) {
      this.emitter.mark(gate.signalLabel);
    }
    this.emitter.pop();
    this.pushValueConstant(skipped);
    this.emitter.mark(endLabel);
  }

  /**
   * Resolve an action's binding and emit the matching call. A host action
   * dispatches by its stable registry id (`HOST_ACTION_CALL` /
   * `HOST_ACTION_CALL_ASYNC`); a bytecode action dispatches by a program-local
   * slot (`ACTION_CALL` / `ACTION_CALL_ASYNC`). An unresolvable action records a
   * {@link LinkDiagCode.MissingActionBinding} diagnostic and falls back to the
   * slot path so the operand stack stays balanced for error recovery.
   *
   * An asynchronous action is awaited. With `awaitsHostAction` false a host
   * action is not, and its handle stands in place of its value.
   */
  private emitActionDispatch(
    action: ActionDescriptor,
    argc: number,
    callSiteId: number,
    nodeId: number,
    awaitsHostAction: boolean = true
  ): void {
    this.pinStructType(action.outputType);
    if (action.outputs !== undefined) {
      for (const output of action.outputs) {
        this.pinStructType(output.type);
      }
    }
    const resolved = this.context.actionResolver.resolveAction(action);

    if (resolved && resolved.binding === "host") {
      const actionId = resolved.id ?? 0;
      if (action.isAsync) {
        this.emitter.hostActionCallAsync(actionId, argc, callSiteId);
        if (awaitsHostAction) {
          this.emitter.await();
        }
      } else {
        this.emitter.hostActionCall(actionId, argc, callSiteId);
      }
      return;
    }

    if (!resolved) {
      this.context.diags.push({
        code: LinkDiagCode.MissingActionBinding,
        severity: diagnosticSeverity(LinkDiagCode.MissingActionBinding),
        message: `Action '${action.key}' could not be resolved in this environment.`,
        nodeId,
        params: { actionKey: action.key },
      });
    }

    const actionSlot = this.getOrCreateActionSlot(action.key);
    if (action.isAsync) {
      this.emitter.actionCallAsync(actionSlot, argc, callSiteId);
      this.emitter.await();
    } else {
      this.emitter.actionCall(actionSlot, argc, callSiteId);
    }
  }

  /**
   * Intern a struct type a host action produces at runtime into the program
   * type table, and record the table index in the pin set so the tree shaker
   * keeps the entry. A nullable `typeId` interns its base type. A `typeId`
   * that is absent, unregistered, or not struct-typed interns nothing.
   */
  private pinStructType(typeId: TypeId | undefined): void {
    if (typeId === undefined) {
      return;
    }
    let def = this.context.typeRegistry.get(typeId);
    if (def?.nullable) {
      def = this.context.typeRegistry.get((def as NullableTypeDef).baseTypeId);
    }
    if (def === undefined || def.coreType !== NativeType.Struct) {
      return;
    }
    this.context.pinnedTypeIndices.add(this.context.constantPool.addType(def.typeId));
  }

  /**
   * Emit action arguments as a fixed-width positional arg buffer. The bare
   * values and the parameter values are emitted in one pass, by the steps of
   * `evaluations` (see `argumentEvaluationOrder`); each value other than a
   * fixed literal gates the call. A parameter with a value fills its value slot
   * with it, and a lone word leaves that slot nil; either sets the
   * parameter's presence slot, when it has one, to `true`. The presence
   * slots, then the modifier counts, are emitted after the values. Every slot
   * nothing fills holds nil. The first `filled` slots are on the stack
   * already: a shaper's signal slot.
   *
   * Stack effect: [slot0 .. slot(filled-1)] -> [slot0, slot1, ..., slotN]
   */
  private emitActionArguments(
    argSlots: ReadonlyList<BrainActionArgSlot>,
    evaluations: ReadonlyList<ArgumentEvaluation>,
    parameters: ReadonlyList<SlotExpr>,
    modifiers: ReadonlyList<SlotExpr>,
    gate: NothingGate,
    filled: number
  ): number {
    const argc = argSlots.size();
    for (let i = filled; i < argc; i++) {
      this.pushNil();
    }

    const emitSlotEntry = (slotId: number, emitValue: () => void) => {
      emitValue();
      this.emitter.stackSetRel(argc - 1 - slotId);
    };

    this.emitSlotExprs(evaluations, argSlots, emitSlotEntry, gate);
    for (let i = 0; i < parameters.size(); i++) {
      const presenceSlotId = findPresenceSlotId(argSlots, parameters.get(i).slotId);
      if (presenceSlotId !== undefined) {
        emitSlotEntry(presenceSlotId, () => {
          this.pushValueConstant(TRUE_VALUE);
        });
      }
    }

    // Emit modifiers -- count occurrences per slotId so repeated modifiers
    // produce a numeric count value instead of a boolean flag.
    // Single-occurrence modifiers emit 1, which is truthy for positional
    // presence checks against NIL.
    const modCounts = new Dict<number, number>();
    for (let i = 0; i < modifiers.size(); i++) {
      const sid = modifiers.get(i).slotId;
      modCounts.set(sid, (modCounts.get(sid) ?? 0) + 1);
    }
    modCounts.forEach((count, slotId) => {
      emitSlotEntry(slotId, () => {
        this.pushNumberConstant(count);
      });
    });

    return argc;
  }

  /**
   * Emit a call's placed argument values into their positional slots, step by
   * step in the order given (see `argumentEvaluationOrder`). A step of a
   * non-repeated slot emits its single value; a step of a repeated slot emits
   * one `List<T>` built with `LIST_NEW` and a `LIST_PUSH` per value, in
   * order, each element converted as a single value is. Every placed value
   * other than a fixed literal (see {@link fixedLiteralType}), each element
   * of a repeated slot included, is tested before its conversion, jumping to
   * `gate`'s tail when it evaluated to nothing.
   */
  private emitSlotExprs(
    evaluations: ReadonlyList<ArgumentEvaluation>,
    argSlots: ReadonlyList<BrainActionArgSlot>,
    emitSlotEntry: (slotId: number, emitValue: () => void) => void,
    gate: NothingGate
  ): void {
    for (let i = 0; i < evaluations.size(); i++) {
      const step = evaluations.get(i);
      const argSlot = argSlots.at(step.slotId);
      if (step.repeated && argSlot !== undefined && isDeclaredArgSlot(argSlot)) {
        emitSlotEntry(step.slotId, () => {
          this.emitter.listNew(this.repeatedSlotListTypeIdx(argSlot, step.values));
          for (let j = 0; j < step.values.size(); j++) {
            this.emitPlacedValue(step.values.get(j).expr, gate, true);
            this.emitter.listPush();
          }
        });
      } else {
        emitSlotEntry(step.slotId, () => {
          this.emitPlacedValue(step.values.get(0).expr, gate, false);
        });
      }
    }
  }

  /**
   * Lowers the placed argument `expr`, a bare value or a parameter carrying a
   * value, onto the stack; tests its value node (see {@link placedValueNode})
   * with {@link emitNothingTest} unless that node is a fixed literal (see
   * {@link fixedLiteralType}), jumping to `gate`'s tail when it is nothing;
   * then emits the conversion annotated on `expr`: on the ParameterExpr for a
   * parameter, on the value node for a bare value.
   *
   * Stack effect: `[] -> [converted value]`.
   *
   * @param element - Whether the value is an element of a repeated slot, with its list below it.
   */
  private emitPlacedValue(expr: Expr, gate: NothingGate, element: boolean): void {
    acceptExprVisitor(expr, this);
    const value = placedValueNode(expr);
    if (this.fixedLiteralType(value) === undefined) {
      this.emitNothingTest(value, this.nothingGateLabel(gate, element));
    }
    this.emitConversionIfNeeded(expr.nodeId);
  }

  /**
   * Resolve the constant-pool type-table index for a repeated slot's gathered
   * `List<T>`. The element type `T` is the slot parameter tile's `dataType`;
   * when the tile cannot be resolved it falls back to the inferred type of the
   * first of `values`, the slot's gathered values, then to `Any`.
   */
  private repeatedSlotListTypeIdx(argSlot: BrainActionDeclaredArgSlot, values: ReadonlyList<SlotExpr>): number {
    let elementTypeId: TypeId | undefined = this.resolveParameterDataType(argSlot.argSpec.tileId);
    if (elementTypeId === undefined && values.size() > 0) {
      elementTypeId = this.context.typeEnv.get(values.get(0).expr.nodeId)?.inferred;
    }
    const listTypeId = this.context.typeRegistry.instantiate("List", List.from([elementTypeId ?? CoreTypeIds.Any]));
    return this.context.constantPool.addType(listTypeId);
  }

  /** The `dataType` of the parameter tile with `tileId`, or undefined when not a parameter tile. */
  private resolveParameterDataType(tileId: string): TypeId | undefined {
    for (let i = 0; i < this.context.catalogs.size(); i++) {
      const tileDef = this.context.catalogs.get(i).get(tileId);
      if (tileDef?.kind === "parameter") {
        return (tileDef as BrainTileParameterDef).dataType;
      }
    }
    return undefined;
  }

  // ==========================================
  // Field Access
  // ==========================================

  /**
   * Lowers a field read, the field found by its name in the object's own type.
   * A field the object's static type declares reads through a nil-tolerant
   * chain: when the object, or any object further down an unbroken chain of
   * such reads, is falsy (nil, void, unknown, or a struct whose type's
   * existence hook reports it gone), the whole chain yields NIL and no read
   * after that link runs. Any other field reads with no guard.
   *
   * Stack effect: `[] -> [value]`.
   */
  visitFieldAccess(expr: FieldAccessExpr): void {
    if (!this.isDeclaredField(expr)) {
      acceptExprVisitor(expr.object, this);
      this.emitFieldRead(expr.accessor.fieldName);
      return;
    }

    const nilLabel = this.emitter.label();
    const endLabel = this.emitter.label();
    this.emitGuardedFieldRead(expr, nilLabel);
    this.emitter.jmp(endLabel);
    this.emitter.mark(nilLabel);
    // The falsy object the guard kept on the stack is replaced by the chain's NIL result.
    this.emitter.pop();
    this.pushNil();
    this.emitter.mark(endLabel);
  }

  /** Whether inference found the field `expr` reads in its object's static struct type. */
  private isDeclaredField(expr: FieldAccessExpr): boolean {
    return this.context.typeEnv.get(expr.nodeId)?.fieldId !== undefined;
  }

  /**
   * Emits the read of `expr`'s field by name, jumping to `nilLabel` with the
   * falsy object on the stack when its object is falsy. An object that is
   * itself a read of a declared field is lowered by this same method against
   * the same `nilLabel`, so a falsy link anywhere in the chain skips every read
   * after it.
   *
   * Stack effect: `[] -> [value]` on fall-through, `[] -> [falsy object]` at
   * `nilLabel`.
   */
  private emitGuardedFieldRead(expr: FieldAccessExpr, nilLabel: number): void {
    const object = expr.object;
    if (object.kind === "fieldAccess" && this.isDeclaredField(object)) {
      this.emitGuardedFieldRead(object, nilLabel);
    } else {
      acceptExprVisitor(object, this);
    }
    this.emitter.dup();
    this.emitter.jmpIfFalse(nilLabel);
    this.emitFieldRead(expr.accessor.fieldName);
  }

  /** Emits the read of the field `fieldName`: `[object] -> [value]`, NIL for an object that is no struct. */
  private emitFieldRead(fieldName: string): void {
    this.pushStringConstant(fieldName);
    this.emitter.getField();
  }

  /** Emits the store into the field `fieldName`: `[object, value] -> [object]`. Faults on an object that is no struct. */
  private emitFieldStore(fieldName: string): void {
    this.pushStringConstant(fieldName);
    this.emitter.swap();
    this.emitter.setField();
  }

  /**
   * Emits the store of a value read from the field `fieldName` back into it:
   * `[object, value] -> [object]`. The object is tested at run time against
   * each type {@link typesStoringField} gives: an instance of one takes the
   * value through its field setter, whose rejection faults, and any other
   * object drops it. A read-only field is left as it is where the value is an
   * instance of a type {@link heldHostObjectTypes} gives.
   */
  private emitFieldStoreBack(fieldName: string): void {
    const storingTypes = this.typesStoringField(fieldName);
    if (storingTypes.size() === 0) {
      this.emitter.pop();
      return;
    }
    const dropLabel = this.emitter.label();
    const endLabel = this.emitter.label();
    // The object is on top for the type tests: [value, object].
    this.emitter.swap();
    storingTypes.forEach((def) => {
      const nextLabel = this.emitter.label();
      this.emitter.dup();
      this.emitInstanceTest(def);
      this.emitter.jmpIfFalse(nextLabel);
      this.emitter.swap();
      const field = def.fields.find((f) => f.name === fieldName)!;
      if (field.readOnly) {
        this.heldHostObjectTypes(field).forEach((held) => {
          this.emitter.dup();
          this.emitInstanceTest(held);
          this.emitter.jmpIfTrue(dropLabel);
        });
      }
      this.emitFieldStore(fieldName);
      this.emitter.jmp(endLabel);
      this.emitter.mark(nextLabel);
    });
    this.emitter.swap();
    this.emitter.mark(dropLabel);
    this.emitter.pop();
    this.emitter.mark(endLabel);
  }

  /** Emits the test of whether a value is a struct of the type `def`: `[value] -> [bool]`. */
  private emitInstanceTest(def: StructTypeDef): void {
    this.emitter.instanceOf(this.context.constantPool.addType(def.typeId));
  }

  /** The struct types of the registry that have a field setter and declare a field `fieldName`. */
  private typesStoringField(fieldName: string): List<StructTypeDef> {
    return this.structTypesWhere(
      (def) => def.fieldSetter !== undefined && def.fields.some((field) => field.name === fieldName)
    );
  }

  /**
   * The struct types whose instances the read-only field `field` holds by
   * reference, as objects of the host. They go by the field's declared type, a
   * nullable wrapper aside: that type where it is a struct type with a field
   * hook, none where it is another struct type, and every struct type of the
   * registry with a field hook where it is no struct type.
   */
  private heldHostObjectTypes(field: StructFieldDef): List<StructTypeDef> {
    const isHooked = (def: StructTypeDef) => def.fieldGetter !== undefined || def.fieldSetter !== undefined;
    let declared = this.context.typeRegistry.get(field.typeId);
    if (declared?.nullable) {
      declared = this.context.typeRegistry.get((declared as NullableTypeDef).baseTypeId);
    }
    if (declared?.coreType !== NativeType.Struct) {
      return this.structTypesWhere(isHooked);
    }
    const struct = declared as StructTypeDef;
    return isHooked(struct) ? List.from([struct]) : List.empty<StructTypeDef>();
  }

  /** The struct types of the registry `accepts` takes, nullable wrappers left out, in the order of their type ids. */
  private structTypesWhere(accepts: (def: StructTypeDef) => boolean): List<StructTypeDef> {
    const found = List.empty<StructTypeDef>();
    for (const [, def] of this.context.typeRegistry.entries()) {
      if (def.coreType === NativeType.Struct && !def.nullable && accepts(def as StructTypeDef)) {
        found.push(def as StructTypeDef);
      }
    }
    return found.sort((a, b) => (a.typeId < b.typeId ? -1 : 1));
  }

  // ==========================================
  // Empty Expression
  // ==========================================

  visitEmpty(expr: EmptyExpr): void {
    // Do nothing - empty expressions produce no value and have no effect
  }

  // ==========================================
  // Error Expression
  // ==========================================

  /** Lowers an unparseable expression: reports it as a dropped expression and leaves NIL on the operand stack. */
  visitError(expr: ErrorExpr): void {
    this.reportDroppedExpr(expr.nodeId, expr.span.from, expr.message);
    this.pushNilPlaceholder();
  }

  /**
   * Record that code generation emitted nothing for an expression, so the build
   * result carries the drop. Call for every expression the compiler discards.
   *
   * @param nodeId - Node id of the discarded expression.
   * @param tileIndex - Index of the expression's first tile in the rule side, when known.
   * @param reason - Parser text describing why the expression is uncompilable.
   */
  reportDroppedExpr(nodeId: number, tileIndex: number | undefined, reason: string): void {
    const tileId = this.tileIdAt(tileIndex);
    const sideName = this.context.ruleSide === RuleSide.When ? "WHEN" : "DO";
    const where = `rule '${this.context.rulePath}' ${sideName}`;
    const at = tileId === undefined ? where : `${where} at tile '${tileId}'`;
    const message = `Dropped uncompilable expression in ${at}: ${reason}`;
    logger.warn(message);
    this.context.diags.push({
      code: CompilationDiagCode.UncompilableExpressionDropped,
      severity: diagnosticSeverity(CompilationDiagCode.UncompilableExpressionDropped),
      message,
      nodeId,
      params: { rulePath: this.context.rulePath, side: this.context.ruleSide, tileId },
    });
  }

  /** Tile id of the rule side's tile at `index`, or undefined when out of range. */
  private tileIdAt(index: number | undefined): string | undefined {
    if (index === undefined || index < 0 || index >= this.context.sideTiles.size()) {
      return undefined;
    }
    return this.context.sideTiles.get(index).tileId;
  }
}

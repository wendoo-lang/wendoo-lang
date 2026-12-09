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
import { NIL_VALUE, TRUE_VALUE, type Value } from "../../runtime/value";
import type { IBrainTileDef, ITileCatalog } from "../interfaces";
import { RuleSide } from "../interfaces";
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
  SlotExpr,
  TypeEnv,
  TypeInfo,
  UnaryOpExpr,
  VariableExpr,
} from "./types";
import { acceptExprVisitor } from "./types";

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
}

/**
 * The placed argument values of an action call, in placement order (ascending
 * `at`): the bare values `anons` merged with the parameters `parameters` that
 * carry a value. A lone parameter word places no value and is left out. Each
 * input list must be in placement order, as the parser records it.
 */
function placedArgValues(anons: ReadonlyList<SlotExpr>, parameters: ReadonlyList<SlotExpr>): List<SlotExpr> {
  const values = List.empty<SlotExpr>();
  let a = 0;
  let p = 0;
  while (a < anons.size() || p < parameters.size()) {
    if (p < parameters.size() && (a >= anons.size() || parameters.get(p).at < anons.get(a).at)) {
      const entry = parameters.get(p);
      p++;
      if (entry.expr.kind !== "parameter" || entry.expr.value !== undefined) {
        values.push(entry);
      }
    } else {
      values.push(anons.get(a));
      a++;
    }
  }
  return values;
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

    const opId = expr.operator.op.id;
    if (opId === CoreOpId.And) {
      // Special case: logical AND uses short-circuit evaluation with conditional jumps
      this.emitShortCircuitAnd(expr);
      return;
    }

    if (opId === CoreOpId.Or) {
      // Special case: logical OR uses short-circuit evaluation with conditional jumps
      this.emitShortCircuitOr(expr);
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

  private emitShortCircuitAnd(expr: BinaryOpExpr): void {
    // Short-circuit AND: if left is false, skip right and return left's value
    // Semantics: left && right returns left if falsy, otherwise right Note: No
    // type conversions applied - boolean operators work on any truthy/falsy
    // value
    acceptExprVisitor(expr.left, this);
    this.emitter.dup(); // Keep a copy for the result

    const endLabel = this.emitter.label();
    this.emitter.jmpIfFalse(endLabel); // If left is false, skip right

    // Left was true, evaluate right
    this.emitter.pop(); // Pop the duplicate
    acceptExprVisitor(expr.right, this);

    this.emitter.mark(endLabel);
    // Stack now contains the result (either false from left, or right's value)
  }

  private emitShortCircuitOr(expr: BinaryOpExpr): void {
    // Short-circuit OR: if left is true, skip right and return left's value
    // Semantics: left || right returns left if truthy, otherwise right Note: No
    // type conversions applied - boolean operators work on any truthy/falsy
    // value
    acceptExprVisitor(expr.left, this);
    this.emitter.dup(); // Keep a copy for the result

    const endLabel = this.emitter.label();
    this.emitter.jmpIfTrue(endLabel); // If left is true, skip right

    // Left was false, evaluate right
    this.emitter.pop(); // Pop the duplicate
    acceptExprVisitor(expr.right, this);

    this.emitter.mark(endLabel);
    // Stack now contains the result (either true from left, or right's value)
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
      // Field assignment: object.field = value
      const fieldId = this.context.typeEnv.get(expr.target.nodeId)?.fieldId;
      if (fieldId !== undefined) {
        this.emitGuardedFieldStore(expr.target, expr.value, fieldId);
      } else {
        // Fallback: name-keyed store. SET_FIELD deep-copies the value internally, so
        // no explicit STRUCT_DEEP_COPY here.
        acceptExprVisitor(expr.target.object, this);
        this.pushStringConstant(expr.target.accessor.fieldName);
        acceptExprVisitor(expr.value, this);
        this.emitGuardedConversion(expr.value);
        this.emitter.setField();
      }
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
   * Lowers an assignment of `value` to the field `fieldId` of `target`'s object,
   * whose static type is a concrete struct, as a write-back cascade over the
   * chain of id-keyed field reads the object is.
   *
   * The chain's root is the first object down `target` that is not itself an
   * id-keyed field read; a target with no such link above its own field is a
   * chain of length one. Lowering runs in three phases:
   *
   * 1. Down: the root evaluates, then each link reads its field from the
   *    intermediate below it, every intermediate staying on the stack. A falsy
   *    intermediate (nil, void, unknown, or a struct whose type's existence
   *    hook reports it gone) reads no further link: NIL stands for every
   *    intermediate still unread.
   * 2. Store: the value evaluates unconditionally and converts into the
   *    field's type by {@link emitGuardedConversion} if inference annotated a
   *    conversion. When the last intermediate -- the terminal object -- is
   *    truthy, every intermediate is, and the value is deep-copied (preserving
   *    the brain's struct value-semantics) and stored into it by numeric id.
   * 3. Write-back: each intermediate is stored back into the field of its
   *    parent it was read from, innermost first, by `STRUCT_SET_FIELD` with no
   *    copy. Every write-back runs whatever its link is: a routed link's field
   *    setter takes the updated intermediate to the host state behind the
   *    parent, and a plain link re-stores the reference it read, which changes
   *    nothing.
   *
   * A falsy terminal object skips the store and every write-back, and the
   * value and the intermediates are discarded. Either way the root is left as
   * the assignment's result.
   *
   * Each intermediate is treated as a copy whose one route back to its parent
   * is its write-back, as a field getter returning a fresh snapshot makes it.
   * A link whose getter returns a live reference into host state would make
   * its own write-back and every write-back outside it a redundant identity
   * store; lowering such a link differently takes a per-link signal this
   * emission does not read.
   *
   * Stack effect: `[] -> [root]`. Down the chain the stack holds
   * `[root, i1, ..., iN]`, one entry per intermediate.
   */
  private emitGuardedFieldStore(target: FieldAccessExpr, value: Expr, fieldId: number): void {
    const skipLabel = this.emitter.label();
    const endLabel = this.emitter.label();

    // The id-keyed links between the root and the terminal object, innermost first.
    const links = List.empty<number>();
    let root: Expr = target.object;
    while (root.kind === "fieldAccess") {
      const linkFieldId = this.context.typeEnv.get(root.nodeId)?.fieldId;
      if (linkFieldId === undefined) {
        break;
      }
      links.push(linkFieldId);
      root = root.object;
    }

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
        this.emitter.structGetField(links.get(i));
      }
      const chainEndLabel = this.emitter.label();
      this.emitter.jmp(chainEndLabel);
      for (let i = 0; i < fillLabels.size(); i++) {
        this.emitter.mark(fillLabels.get(i));
        this.pushNil();
      }
      this.emitter.mark(chainEndLabel);
    }

    // Two spare copies of the terminal object: one tests the guard, one stays as the store target.
    this.emitter.dup();
    this.emitter.dup();
    acceptExprVisitor(value, this);
    this.emitGuardedConversion(value);
    // [..., object, object, object, value] -> [..., object, value, object]
    this.emitter.stackSetRel(1);
    this.emitter.jmpIfFalse(skipLabel);
    this.emitter.structDeepCopy();
    this.emitter.structSetField(fieldId);
    for (let i = 0; i < links.size(); i++) {
      this.emitter.structSetField(links.get(i));
    }
    this.emitter.jmp(endLabel);
    this.emitter.mark(skipLabel);
    // Drops the value and every intermediate above the root.
    for (let i = 0; i <= links.size(); i++) {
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

  /** Lowers an actuator call; its result is left on the stack, where the DO side ignores it. */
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

    this.emitActionArguments(argSlots, expr.anons, expr.parameters, expr.modifiers, gate);
    const callSiteId = this.nextCallSiteId();
    this.emitActionDispatch(action, argc, callSiteId, expr.nodeId);
    this.emitNothingGateTail(gate, argc);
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
   * or string is nothing exactly when nil, tested with its type's `!= nil`
   * operator. A value of any other static type is nothing when it is falsy
   * and `TYPE_CHECK` finds it none of the boolean, number, string, list, map,
   * and buffer types its static type admits; for a type admitting none of
   * them, or no known type, truthiness alone decides.
   *
   * Stack effect: `[value] -> [value]`.
   */
  private emitNothingTest(value: Expr, nothingLabel: number): void {
    this.emitter.dup();
    const notNilFnId = this.notNilFnId(value.nodeId);
    if (notNilFnId !== undefined) {
      this.pushNil();
      this.emitter.hostCall(notNilFnId, 2, this.nextCallSiteId());
      this.emitter.jmpIfFalse(nothingLabel);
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
   * The id of the `!= nil` host function for the static type of the value
   * lowered from node `nodeId`, when that type is number, boolean, or string;
   * otherwise undefined.
   */
  private notNilFnId(nodeId: number): number | undefined {
    const typeId = this.context.typeEnv.get(nodeId)?.inferred;
    const coreType = typeId === undefined ? undefined : this.context.typeRegistry.get(typeId)?.coreType;
    switch (coreType) {
      case NativeType.Number:
        return CoreFuncId.OpNotEqualToNumberNil;
      case NativeType.Boolean:
        return CoreFuncId.OpNotEqualToBooleanNil;
      case NativeType.String:
        return CoreFuncId.OpNotEqualToStringNil;
      default:
        return undefined;
    }
  }

  /**
   * Emits the tail an action call's tested values jump to, after its
   * dispatch: the dispatched call jumps past the tail, and the tail drops the
   * arg buffer and the value that evaluated to nothing, then pushes NIL as the
   * call's result. A repeated slot's element enters one instruction earlier,
   * dropping its list too. Emits nothing when no value is tested.
   *
   * @param gate - The labels the call's arguments jumped to.
   * @param argc - Width of the call's arg buffer.
   */
  private emitNothingGateTail(gate: NothingGate, argc: number): void {
    if (gate.argLabel === undefined && gate.elementLabel === undefined) {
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
    for (let i = 0; i <= argc; i++) {
      this.emitter.pop();
    }
    this.pushNil();
    this.emitter.mark(endLabel);
  }

  /**
   * Resolve an action's binding and emit the matching call. A host action
   * dispatches by its stable registry id (`HOST_ACTION_CALL` /
   * `HOST_ACTION_CALL_ASYNC`); a bytecode action dispatches by a program-local
   * slot (`ACTION_CALL` / `ACTION_CALL_ASYNC`). An unresolvable action records a
   * {@link LinkDiagCode.MissingActionBinding} diagnostic and falls back to the
   * slot path so the operand stack stays balanced for error recovery.
   */
  private emitActionDispatch(action: ActionDescriptor, argc: number, callSiteId: number, nodeId: number): void {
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
        this.emitter.await();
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
   * values and the parameter values are emitted in one pass, in placement
   * order (see {@link placedArgValues}); each value other than a fixed
   * literal gates the call. A parameter with a value fills its value slot
   * with it, and a lone word leaves that slot nil; either sets the
   * parameter's presence slot, when it has one, to `true`. The presence
   * slots, then the modifier counts, are emitted after the values. Every slot
   * nothing fills holds nil.
   *
   * Stack effect: [] -> [slot0, slot1, ..., slotN]
   */
  private emitActionArguments(
    argSlots: ReadonlyList<BrainActionArgSlot>,
    anons: ReadonlyList<SlotExpr>,
    parameters: ReadonlyList<SlotExpr>,
    modifiers: ReadonlyList<SlotExpr>,
    gate: NothingGate
  ): number {
    const argc = argSlots.size();
    for (let i = 0; i < argc; i++) {
      this.pushNil();
    }

    const emitSlotEntry = (slotId: number, emitValue: () => void) => {
      emitValue();
      this.emitter.stackSetRel(argc - 1 - slotId);
    };

    this.emitSlotExprs(placedArgValues(anons, parameters), argSlots, emitSlotEntry, gate);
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
   * Emit a call's placed argument values, in the order given, into their
   * positional slots. A non-repeated slot takes the single value of its
   * entry, emitted at that entry. A repeated slot (one from a `repeat`
   * call-spec) gathers every entry that shares its slotId, in the order
   * given, into one `List<T>` value built with `LIST_NEW` + a `LIST_PUSH` per
   * element; the list is emitted once, at the first entry of that slot, and
   * the slot's remaining entries are folded into it. Per-element type
   * conversions are applied to each element before its `LIST_PUSH`, exactly as
   * a non-repeated slot converts its single value.
   *
   * Every placed value other than a fixed literal (see
   * {@link fixedLiteralType}) -- a bare value or a parameter's value, each
   * element of a repeated slot included -- is tested before its conversion,
   * jumping to `gate`'s tail when it evaluated to nothing.
   */
  private emitSlotExprs(
    values: ReadonlyList<SlotExpr>,
    argSlots: ReadonlyList<BrainActionArgSlot>,
    emitSlotEntry: (slotId: number, emitValue: () => void) => void,
    gate: NothingGate
  ): void {
    const gathered = new Dict<number, boolean>();
    for (let i = 0; i < values.size(); i++) {
      const slot = values.get(i);
      const argSlot = argSlots.at(slot.slotId);
      if (argSlot !== undefined && isDeclaredArgSlot(argSlot) && argSlot.repeated) {
        if (gathered.get(slot.slotId)) {
          continue;
        }
        gathered.set(slot.slotId, true);
        emitSlotEntry(slot.slotId, () => {
          this.emitter.listNew(this.repeatedSlotListTypeIdx(argSlot, values));
          for (let j = 0; j < values.size(); j++) {
            const entry = values.get(j);
            if (entry.slotId !== slot.slotId) {
              continue;
            }
            this.emitPlacedValue(entry.expr, gate, true);
            this.emitter.listPush();
          }
        });
      } else {
        emitSlotEntry(slot.slotId, () => {
          this.emitPlacedValue(slot.expr, gate, false);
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
   * when the tile cannot be resolved it falls back to the first gathered
   * entry's inferred type, then to `Any`.
   */
  private repeatedSlotListTypeIdx(argSlot: BrainActionDeclaredArgSlot, values: ReadonlyList<SlotExpr>): number {
    let elementTypeId: TypeId | undefined = this.resolveParameterDataType(argSlot.argSpec.tileId);
    if (elementTypeId === undefined) {
      for (let i = 0; i < values.size(); i++) {
        const entry = values.get(i);
        if (entry.slotId === argSlot.slotId) {
          elementTypeId = this.context.typeEnv.get(entry.expr.nodeId)?.inferred;
          break;
        }
      }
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
   * Lowers a field read. A field whose object has a concrete struct type reads
   * by numeric id through a nil-tolerant chain: when the object, or any object
   * further down an unbroken chain of id-keyed reads, is falsy (nil, void,
   * unknown, or a struct whose type's existence hook reports it gone), the
   * whole chain yields NIL and no read after that link runs. Any other field
   * resolves its name at runtime through `GET_FIELD`, which yields NIL for a
   * non-struct object itself.
   *
   * Stack effect: `[] -> [value]`.
   */
  visitFieldAccess(expr: FieldAccessExpr): void {
    const fieldId = this.context.typeEnv.get(expr.nodeId)?.fieldId;
    if (fieldId === undefined) {
      acceptExprVisitor(expr.object, this);
      this.pushStringConstant(expr.accessor.fieldName);
      this.emitter.getField();
      return;
    }

    const nilLabel = this.emitter.label();
    const endLabel = this.emitter.label();
    this.emitGuardedFieldRead(expr, fieldId, nilLabel);
    this.emitter.jmp(endLabel);
    this.emitter.mark(nilLabel);
    // The falsy object the guard kept on the stack is replaced by the chain's NIL result.
    this.emitter.pop();
    this.pushNil();
    this.emitter.mark(endLabel);
  }

  /**
   * Emits the id-keyed read of `fieldId` from `expr`'s object, jumping to
   * `nilLabel` with the falsy object on the stack when that object is falsy. An
   * object that is itself an id-keyed field read is lowered by this same method
   * against the same `nilLabel`, so a falsy link anywhere in the chain skips
   * every read after it.
   *
   * Stack effect: `[] -> [value]` on fall-through, `[] -> [falsy object]` at
   * `nilLabel`.
   */
  private emitGuardedFieldRead(expr: FieldAccessExpr, fieldId: number, nilLabel: number): void {
    const object = expr.object;
    const objectFieldId = object.kind === "fieldAccess" ? this.context.typeEnv.get(object.nodeId)?.fieldId : undefined;
    if (object.kind === "fieldAccess" && objectFieldId !== undefined) {
      this.emitGuardedFieldRead(object, objectFieldId, nilLabel);
    } else {
      acceptExprVisitor(object, this);
    }
    this.emitter.dup();
    this.emitter.jmpIfFalse(nilLabel);
    this.emitter.structGetField(fieldId);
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

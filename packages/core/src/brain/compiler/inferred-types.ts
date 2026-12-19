import type { Localizer } from "../../localization/localizer";
import { List, type ReadonlyList } from "../../platform/list";
import {
  anonymousArgsWithin,
  type BrainActionCallDef,
  type BrainActionCallSpec,
  CoreTypeNames,
  type IConversionRegistry,
  type ITypeRegistry,
  isDeclaredArgSlot,
  nativeTypeToString,
  outermostChoiceHolding,
  type ShaperSignature,
  type TypeId,
} from "../../runtime";
import type { IBrainTileDef, ITileCatalog } from "../interfaces";
import type { BrainTileParameterDef } from "../tiles";
import { tileLabel } from "../tiles/tile-label";
import { type DiagParams, TypeDiagCode } from "./diagnostics";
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
  UnaryOpExpr,
  VariableExpr,
} from "./types";
import { acceptExprVisitor, type TypeEnv, type TypeInfo, type TypeInfoDiag } from "./types";
import {
  fitValueToTarget,
  isNilLiteral,
  isUnknownType,
  kFailedType,
  resolveFieldAccess,
  typeAssignment,
  typeBinaryOperator,
  typeShaperOperand,
  typeUnaryOperator,
  type ValueConversion,
} from "./value-type";

/** What a shaper of `signature` reads, for a problem's message: its input type, its input kinds, or `bit`. */
function shaperReadsText(signature: ShaperSignature): string {
  if (signature.reads === "bit") return "bit";
  if (signature.inputKinds === undefined) return signature.inputType;
  return signature.inputKinds
    .toArray()
    .map((kind) => nativeTypeToString(kind))
    .join(" or ");
}

class InferredTypeVisitor implements ExprVisitor<void> {
  diags = List.empty<TypeInfoDiag>();

  constructor(
    private readonly catalogs: ReadonlyList<ITileCatalog>,
    private readonly env: TypeEnv,
    private readonly conversions: IConversionRegistry,
    private readonly typeRegistry: ITypeRegistry,
    private readonly localizer: Localizer
  ) {}

  private ensureTypeInfo(nodeId: number): TypeInfo {
    let typeInfo = this.env.get(nodeId);
    if (!typeInfo) {
      typeInfo = { inferred: CoreTypeNames.Unknown, expected: CoreTypeNames.Unknown };
      this.env.set(nodeId, typeInfo);
    }
    return typeInfo;
  }

  /**
   * The type an operator reads for an operand or value of TypeInfo `info`:
   * `kFailedType` when the node has the failed type, else its inferred type,
   * or its expected type when the inferred one is unknown.
   */
  private operandType(info: TypeInfo): TypeId {
    if (info.failed) return kFailedType;
    return isUnknownType(info.inferred) ? info.expected : info.inferred;
  }

  /**
   * Give the operator or assignment node of `typeInfo` the failed type and
   * report `diag`, the failure of its own check, in one step. The node binds
   * no overload.
   */
  private failCheck(typeInfo: TypeInfo, diag: TypeInfoDiag): void {
    typeInfo.failed = true;
    typeInfo.overload = undefined;
    this.diags.push(diag);
  }

  /** Give the node of `typeInfo` the failed type absorbed from an operand or value, reporting nothing. */
  private absorbFailure(typeInfo: TypeInfo): void {
    typeInfo.failed = true;
    typeInfo.overload = undefined;
  }

  /**
   * Store the conversion of `converted`, the conversion an operator or a
   * shaper applies to its operand `operand`, on the operand's node
   * (`operandTypeInfo`), and report it as a `DataTypeConverted` diagnostic on
   * that node naming the reader: `reader` in the message (`operator <id>` or
   * `shaper <id>`), `readerParams` in the params. Does nothing when
   * `converted` is undefined: the reader takes the operand as it is.
   */
  private recordOperandConversion(
    reader: string,
    readerParams: Pick<DiagParams, "operatorId" | "tileId">,
    operand: Expr,
    operandTypeInfo: TypeInfo,
    converted: ValueConversion | undefined
  ): void {
    if (converted === undefined) return;
    operandTypeInfo.conversion = converted.conversion;
    this.diags.push({
      code: TypeDiagCode.DataTypeConverted,
      nodeId: operand.nodeId,
      message: `Applied conversion from ${converted.from} to ${converted.to} for ${reader} (cost: ${converted.conversion.cost})`,
      params: {
        ...readerParams,
        actualTypeIds: List.from([converted.from]),
        expectedTypeIds: List.from([converted.to]),
        conversionCost: converted.conversion.cost,
      },
    });
  }

  private findTileDefById(tileId: string): IBrainTileDef | undefined {
    for (let i = 0; i < this.catalogs.size(); i++) {
      const catalog = this.catalogs.get(i);
      const tileDef = catalog.get(tileId);
      if (tileDef) {
        return tileDef;
      }
    }
    return undefined;
  }

  /**
   * Checks the value of the placed argument `slotEntry` -- a bare value, or a
   * parameter's value -- in the slot the parser gave it, and never moves it.
   * Reports `TileNotFound` or `TileTypeMismatch` when the slot's tile is not
   * a registered parameter. The nil literal, a value of the failed type (see
   * `kFailedType`) and a value the slot takes as it is (`fitValueToTarget`)
   * pass; a value a registered conversion reaches records it on its TypeInfo
   * and reports `DataTypeConverted`; any other value, one of the `any` type or
   * the unknown type included, reports `DataTypeMismatch` (see
   * `choiceArgTypes`). A lone parameter word, a value
   * with no TypeInfo and an undeclared slot are skipped. The rule is "Typed
   * Bare Values" of `docs/devs/call-spec-matching.md`.
   */
  private validateActionCallSlot(
    slotEntry: { slotId: number; expr: Expr },
    callDef: BrainActionCallDef,
    context: string,
    slotType: "anonymous" | "parameter"
  ): void {
    // A lone parameter word has no value to validate.
    if (slotEntry.expr.kind === "parameter" && slotEntry.expr.value === undefined) return;
    const typeInfo = this.env.get(slotEntry.expr.nodeId);
    if (!typeInfo) return;

    const slotDef = callDef.argSlots.get(slotEntry.slotId);
    if (!isDeclaredArgSlot(slotDef)) return;
    const tileId = slotDef.argSpec.tileId;
    const tileDef = this.findTileDefById(tileId);

    if (!tileDef) {
      this.diags.push({
        code: TypeDiagCode.TileNotFound,
        nodeId: slotEntry.expr.nodeId,
        message: `${context} ${slotType} slot references unknown tileId ${tileId}`,
        params: { tileId },
      });
      return;
    }

    if (tileDef.kind !== "parameter") {
      this.diags.push({
        code: TypeDiagCode.TileTypeMismatch,
        nodeId: slotEntry.expr.nodeId,
        message: `${context} ${slotType} slot references non-parameter tileId ${tileId}`,
        params: { tileId, tileKind: tileDef.kind },
      });
      return;
    }

    // A value of the failed type has its problem reported already.
    if (typeInfo.failed) return;

    const parmTileDef = tileDef as BrainTileParameterDef;
    const slotTileType = parmTileDef.dataType;

    // The nil literal, bare or as a parameter's value, fills any slot as placed.
    const value = slotEntry.expr.kind === "parameter" && slotEntry.expr.value ? slotEntry.expr.value : slotEntry.expr;
    if (isNilLiteral(value, this.typeRegistry)) return;

    const fit = fitValueToTarget(typeInfo.inferred, slotTileType, this.conversions);
    if (fit?.kind === "asIs") return;
    if (fit !== undefined) {
      const conversion = fit.path.get(0);
      typeInfo.conversion = conversion;
      this.diags.push({
        code: TypeDiagCode.DataTypeConverted,
        nodeId: slotEntry.expr.nodeId,
        message: `Applied conversion from ${typeInfo.inferred} to ${slotTileType} for ${context} ${slotType} slot (cost: ${conversion.cost})`,
        params: {
          actualTypeIds: List.from([typeInfo.inferred]),
          expectedTypeIds: List.from([slotTileType]),
          conversionCost: conversion.cost,
        },
      });
      return;
    }

    const choice = slotDef.argSpec.anonymous ? outermostChoiceHolding(callDef.callSpec, slotDef.argSpec) : undefined;
    const expectedTypes = choice ? this.choiceArgTypes(choice) : [slotTileType];
    this.diags.push({
      code: TypeDiagCode.DataTypeMismatch,
      nodeId: slotEntry.expr.nodeId,
      message: `${context} ${slotType} slot type mismatch: expected ${expectedTypes.join(" or ")}, got ${typeInfo.inferred}`,
      params: {
        expectedTypeIds: List.from(expectedTypes),
        actualTypeIds: List.from([typeInfo.inferred]),
      },
    });
  }

  /**
   * The types of the anonymous arguments inside `choice`, at any depth, in
   * declaration order, each type once: the data type of each argument's
   * parameter tile, or `invalid choice option` for a tile that is not a
   * registered parameter.
   */
  private choiceArgTypes(choice: BrainActionCallSpec): string[] {
    const types: string[] = [];
    for (const arg of anonymousArgsWithin(choice)) {
      const td = this.findTileDefById(arg.tileId);
      const dataType = td && td.kind === "parameter" ? (td as BrainTileParameterDef).dataType : "invalid choice option";
      if (!types.includes(dataType)) types.push(dataType);
    }
    return types;
  }

  visitBinaryOp(expr: BinaryOpExpr): void {
    const typeInfo = this.ensureTypeInfo(expr.nodeId);
    acceptExprVisitor(expr.left, this);
    acceptExprVisitor(expr.right, this);
    const leftTypeInfo = this.env.get(expr.left.nodeId);
    const rightTypeInfo = this.env.get(expr.right.nodeId);

    if (expr.operator.op && leftTypeInfo && rightTypeInfo) {
      const leftType = this.operandType(leftTypeInfo);
      const rightType = this.operandType(rightTypeInfo);

      const typing = typeBinaryOperator(expr.operator.op, leftType, rightType, this.conversions);
      if (typing === "absorbed") {
        this.absorbFailure(typeInfo);
        return;
      }
      if (typing !== "failed") {
        typeInfo.overload = typing.overload;
        typeInfo.inferred = typing.overload.resultType;
        const operatorId = expr.operator.op.id;
        const reader = `operator ${operatorId}`;
        this.recordOperandConversion(reader, { operatorId }, expr.left, leftTypeInfo, typing.leftConverted);
        this.recordOperandConversion(reader, { operatorId }, expr.right, rightTypeInfo, typing.rightConverted);
        return;
      }

      // No viable conversion found
      this.failCheck(typeInfo, {
        code: TypeDiagCode.NoOverloadForBinaryOp,
        nodeId: expr.nodeId,
        message: `No overload found for operator ${expr.operator.op.id} with argument types [${leftType}, ${rightType}]`,
        params: { operatorId: expr.operator.op.id, actualTypeIds: List.from([leftType, rightType]) },
      });
    }
  }

  visitUnaryOp(expr: UnaryOpExpr): void {
    const typeInfo = this.ensureTypeInfo(expr.nodeId);
    acceptExprVisitor(expr.operand, this);
    const operandTypeInfo = this.env.get(expr.operand.nodeId);

    if (expr.operator.op && operandTypeInfo) {
      const operandType = this.operandType(operandTypeInfo);

      const typing = typeUnaryOperator(expr.operator.op, operandType, this.conversions);
      if (typing === "absorbed") {
        this.absorbFailure(typeInfo);
        return;
      }
      if (typing !== "failed") {
        typeInfo.overload = typing.overload;
        typeInfo.inferred = typing.overload.resultType;
        const operatorId = expr.operator.op.id;
        this.recordOperandConversion(
          `operator ${operatorId}`,
          { operatorId },
          expr.operand,
          operandTypeInfo,
          typing.converted
        );
        return;
      }

      // No viable conversion found
      this.failCheck(typeInfo, {
        code: TypeDiagCode.NoOverloadForUnaryOp,
        nodeId: expr.nodeId,
        message: `No overload found for operator ${expr.operator.op.id} with argument type [${operandType}]`,
        params: { operatorId: expr.operator.op.id, actualTypeIds: List.from([operandType]) },
      });
    }
  }

  visitLiteral(expr: LiteralExpr): void {
    const typeInfo = this.ensureTypeInfo(expr.nodeId);
    typeInfo.inferred = expr.tileDef.valueType;
  }

  visitVariable(expr: VariableExpr): void {
    const typeInfo = this.ensureTypeInfo(expr.nodeId);
    typeInfo.inferred = expr.tileDef.varType;
  }

  visitOutput(expr: OutputExpr): void {
    const typeInfo = this.ensureTypeInfo(expr.nodeId);
    typeInfo.inferred = expr.tileDef.outputType;
  }

  /**
   * Infers an assignment's type, the type of the value it stores, and gives its
   * target that type. The nil literal stores nil with any target's type. A
   * value the target takes as it is (`fitValueToTarget`) is stored with its own
   * type. A value a registered conversion turns into the target's type records
   * it on its TypeInfo, is stored with the target's type and reports
   * `DataTypeConverted`; any other value keeps its type, reports
   * `DataTypeMismatch` and gives the assignment the failed type. A value of the
   * failed type, or any value assigned to an error node, is not judged: it is
   * stored with its inferred type, and the assignment has the failed type
   * (`kFailedType`).
   */
  visitAssignment(expr: AssignmentExpr): void {
    // Visit the target variable (l-value)
    acceptExprVisitor(expr.target, this);
    const targetTypeInfo = this.ensureTypeInfo(expr.target.nodeId);
    targetTypeInfo.isLVal = true;

    // Visit the value expression (r-value)
    acceptExprVisitor(expr.value, this);
    const valueTypeInfo = this.env.get(expr.value.nodeId);

    const assignmentTypeInfo = this.ensureTypeInfo(expr.nodeId);

    // The nil literal fits any target, a variable or a field, with no
    // conversion; every other value, one of the nil type included, is
    // checked against the target's type.
    const typing = typeAssignment(
      targetTypeInfo.failed ? kFailedType : targetTypeInfo.inferred,
      valueTypeInfo?.failed ? kFailedType : valueTypeInfo?.inferred,
      isNilLiteral(expr.value, this.typeRegistry),
      this.conversions
    );
    const valueType = valueTypeInfo?.inferred ?? CoreTypeNames.Unknown;
    if (typing === "failed") {
      this.failCheck(assignmentTypeInfo, {
        code: TypeDiagCode.DataTypeMismatch,
        nodeId: expr.nodeId,
        message: `Cannot assign value of type '${valueType}' to variable of type '${targetTypeInfo.inferred}'`,
        params: {
          actualTypeIds: List.from([valueType]),
          expectedTypeIds: List.from([targetTypeInfo.inferred]),
        },
      });
    } else if (typing === "absorbed") {
      this.absorbFailure(assignmentTypeInfo);
    } else if (valueTypeInfo && typing.conversion) {
      const conversion = typing.conversion.conversion;
      valueTypeInfo.conversion = conversion;
      this.diags.push({
        code: TypeDiagCode.DataTypeConverted,
        nodeId: expr.value.nodeId,
        message: `Applied conversion from ${valueTypeInfo.inferred} to ${targetTypeInfo.inferred} for assignment (cost: ${conversion.cost})`,
        params: {
          actualTypeIds: List.from([valueTypeInfo.inferred]),
          expectedTypeIds: List.from([targetTypeInfo.inferred]),
          conversionCost: conversion.cost,
        },
      });
    }

    // The assignment has the stored value's type, and so does its target
    // unless the target is an error node, which keeps the failed type.
    const storedType = typing === "failed" || typing === "absorbed" ? valueType : typing.storedType;
    assignmentTypeInfo.inferred = storedType;
    if (!targetTypeInfo.failed) targetTypeInfo.inferred = storedType;
  }

  /**
   * Infers a parameter's type as its value's, the failed type included; a lone
   * word, with no value, keeps the unknown type.
   */
  visitParameter(expr: ParameterExpr): void {
    const typeInfo = this.ensureTypeInfo(expr.nodeId);
    if (expr.value === undefined) return;
    acceptExprVisitor(expr.value, this);
    const valueTypeInfo = this.env.get(expr.value.nodeId);
    if (valueTypeInfo) {
      typeInfo.inferred = valueTypeInfo.inferred;
      if (valueTypeInfo.failed) typeInfo.failed = true;
    }
  }

  visitModifier(expr: ModifierExpr): void {
    const typeInfo = this.ensureTypeInfo(expr.nodeId);
    typeInfo.inferred = CoreTypeNames.Void;
  }

  visitActuator(expr: ActuatorExpr): void {
    const typeInfo = this.ensureTypeInfo(expr.nodeId);
    typeInfo.inferred = CoreTypeNames.Void;
    const callDef = expr.tileDef.action.callDef;
    expr.anons.forEach((e) => {
      acceptExprVisitor(e.expr, this);
    });
    expr.modifiers.forEach((e) => {
      acceptExprVisitor(e.expr, this);
    });
    expr.parameters.forEach((e) => {
      acceptExprVisitor(e.expr, this);
    });
    expr.anons.forEach((e) => {
      this.validateActionCallSlot(e, callDef, "Actuator", "anonymous");
    });
    expr.parameters.forEach((e) => {
      this.validateActionCallSlot(e, callDef, "Actuator", "parameter");
    });
  }

  visitSensor(expr: SensorExpr): void {
    const typeInfo = this.ensureTypeInfo(expr.nodeId);
    typeInfo.inferred = expr.tileDef.action.outputType ?? CoreTypeNames.Unknown;
    const callDef = expr.tileDef.action.callDef;
    expr.anons.forEach((e) => {
      acceptExprVisitor(e.expr, this);
    });
    expr.parameters.forEach((e) => {
      acceptExprVisitor(e.expr, this);
    });
    expr.modifiers.forEach((e) => {
      acceptExprVisitor(e.expr, this);
    });
    expr.anons.forEach((e) => {
      this.validateActionCallSlot(e, callDef, "Sensor", "anonymous");
    });
    expr.parameters.forEach((e) => {
      this.validateActionCallSlot(e, callDef, "Sensor", "parameter");
    });
  }

  /**
   * Infers a shaper's type, the type its action returns, judges its operand by
   * `typeShaperOperand` and checks its argument values as a sensor's are. An
   * operand a registered conversion reaches records it and reports
   * `DataTypeConverted`; one the shaper cannot read reports `DataTypeMismatch`
   * on the shaper, naming its input type where it declares one, and gives it
   * the failed type; an operand of the failed type gives it the failed type
   * and reports nothing.
   */
  visitShaper(expr: ShaperExpr): void {
    const typeInfo = this.ensureTypeInfo(expr.nodeId);
    typeInfo.inferred = expr.tileDef.action.outputType ?? CoreTypeNames.Unknown;
    acceptExprVisitor(expr.signal, this);
    const operandTypeInfo = this.ensureTypeInfo(expr.signal.nodeId);
    const operandType = operandTypeInfo.failed ? kFailedType : operandTypeInfo.inferred;
    const signature = expr.tileDef.signature;
    const operandIsNil = isNilLiteral(expr.signal, this.typeRegistry);
    const typing = typeShaperOperand(signature, operandType, operandIsNil, this.conversions, this.typeRegistry);
    if (typing === "absorbed") {
      this.absorbFailure(typeInfo);
    } else if (typing === "failed") {
      const inputType = signature.reads === "value" ? signature.inputType : undefined;
      this.failCheck(typeInfo, {
        code: TypeDiagCode.DataTypeMismatch,
        nodeId: expr.nodeId,
        message: `Shaper ${expr.tileDef.shaperId} reads ${shaperReadsText(signature)}, not ${operandType}`,
        params: {
          tileId: expr.tileDef.tileId,
          ...(inputType === undefined ? {} : { expectedTypeIds: List.from([inputType]) }),
          actualTypeIds: List.from([operandType]),
        },
      });
    } else {
      const reader = `shaper ${expr.tileDef.shaperId}`;
      const readerParams = { tileId: expr.tileDef.tileId };
      this.recordOperandConversion(reader, readerParams, expr.signal, operandTypeInfo, typing.converted);
    }
    const callDef = expr.tileDef.action.callDef;
    for (const slots of [expr.anons, expr.parameters, expr.modifiers]) {
      slots.forEach((e) => {
        acceptExprVisitor(e.expr, this);
      });
    }
    expr.anons.forEach((e) => {
      this.validateActionCallSlot(e, callDef, "Shaper", "anonymous");
    });
    expr.parameters.forEach((e) => {
      this.validateActionCallSlot(e, callDef, "Shaper", "parameter");
    });
  }

  visitFieldAccess(expr: FieldAccessExpr): void {
    const typeInfo = this.ensureTypeInfo(expr.nodeId);
    acceptExprVisitor(expr.object, this);

    // The accessor must be applied to a base of its own struct type. A base
    // whose type cannot be determined, or of the failed type, is not judged
    // here.
    const objectTypeInfo = this.env.get(expr.object.nodeId);
    const objectTypeId = objectTypeInfo?.inferred;
    const typing = resolveFieldAccess(expr.accessor, objectTypeId, this.typeRegistry);
    if (typing.baseMismatch && objectTypeId !== undefined && !objectTypeInfo?.failed) {
      const fieldLabel = tileLabel(expr.accessor, this.localizer);
      const structTypeName = this.typeRegistry.get(expr.accessor.structTypeId)?.name ?? expr.accessor.structTypeId;
      const baseTypeName = this.typeRegistry.get(objectTypeId)?.name ?? objectTypeId;
      this.diags.push({
        code: TypeDiagCode.AccessorBaseTypeMismatch,
        nodeId: expr.nodeId,
        message: `Field "${fieldLabel}" belongs to ${structTypeName} and cannot be read from a value of type ${baseTypeName}`,
        params: {
          fieldName: expr.accessor.fieldName,
          fieldLabel,
          expectedTypeIds: List.from([expr.accessor.structTypeId]),
          actualTypeIds: List.from([objectTypeId]),
        },
      });
    }

    // A field the object's concrete struct type holds by name carries its
    // numeric id; otherwise `fieldId` stays undefined and the emitter falls
    // back to the name-keyed path.
    if (typing.fieldId !== undefined) typeInfo.fieldId = typing.fieldId;
    typeInfo.inferred = typing.typeId;
  }

  visitEmpty(expr: EmptyExpr): void {
    this.ensureTypeInfo(expr.nodeId);
  }

  /**
   * Gives an error node the failed type (see `kFailedType`) and infers the
   * expressions it holds, each with its own diagnostics.
   */
  visitError(expr: ErrorExpr): void {
    this.ensureTypeInfo(expr.nodeId).failed = true;
    if (expr.expr) {
      acceptExprVisitor(expr.expr, this);
    }
    if (expr.trailing) {
      acceptExprVisitor(expr.trailing, this);
    }
  }
}

/**
 * Computes inferred type information for every node of `expr` into `env` and returns the type
 * diagnostics: operators with no overload for their operand types, action call slots that
 * reference no parameter tile, and assigned and argument values that fit their target neither
 * as they are nor through a registered conversion (see `fitValueToTarget`). No operator,
 * assignment or slot judges a value of the failed type (see `kFailedType`). `catalogs` resolve
 * tiles, `conversions` operator, assignment and slot conversions, `typeRegistry` field ids, and
 * `localizer` names tiles in the diagnostics.
 */
export function computeInferredTypes(
  expr: Expr,
  catalogs: ReadonlyList<ITileCatalog>,
  env: TypeEnv,
  conversions: IConversionRegistry,
  typeRegistry: ITypeRegistry,
  localizer: Localizer
): List<TypeInfoDiag> {
  const visitor = new InferredTypeVisitor(catalogs, env, conversions, typeRegistry, localizer);
  acceptExprVisitor(expr, visitor);
  return visitor.diags;
}

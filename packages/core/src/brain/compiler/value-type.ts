/**
 * The typing rule of a value expression: the type of a literal, a variable, an
 * output tile, a sensor call, an operator expression, a field access and an
 * assignment, given the conversion registry and the type registry. The rule is
 * stated in "Typed Bare Values" of `docs/devs/call-spec-matching.md`.
 */

import {
  type Conversion,
  CoreTypeIds,
  CoreTypeNames,
  type IConversionRegistry,
  type IReadOnlyRegisteredOperator,
  type ITypeRegistry,
  MAX_COERCION_PATH_LENGTH,
  NativeType,
  type OpOverload,
  type StructTypeDef,
  type TypeId,
} from "../../runtime";
import type { BrainTileAccessorDef } from "../tiles";
import type { Expr } from "./types";

/** A conversion of one value to another type: the conversion's first step, the value's type and the type reached. */
export type ValueConversion = { conversion: Conversion; from: TypeId; to: TypeId };

/**
 * How an infix operator applies to two operand types: the overload it calls,
 * and the conversion of one operand that lets that overload take it, with the
 * operand it applies to, or undefined when the overload takes both as they are.
 */
export type BinaryOperatorTyping = {
  overload: OpOverload;
  converted: (ValueConversion & { operand: "left" | "right" }) | undefined;
};

/**
 * Resolve infix operator `op` over `leftType` and `rightType`: the overload of
 * both types as they are; else, when a registered conversion turns the right
 * operand into the left's type, the overload of two of the left's type; else,
 * when one turns the left into the right's type, the overload of two of the
 * right's type. Returns undefined when none applies.
 */
export function resolveBinaryOperator(
  op: IReadOnlyRegisteredOperator,
  leftType: TypeId,
  rightType: TypeId,
  conversions: IConversionRegistry
): BinaryOperatorTyping | undefined {
  const direct = op.get([leftType, rightType]);
  if (direct) return { overload: direct, converted: undefined };
  const rightToLeft = conversions.findBestPath(rightType, leftType, MAX_COERCION_PATH_LENGTH);
  if (rightToLeft !== undefined && rightToLeft.size() > 0) {
    const overload = op.get([leftType, leftType]);
    if (overload) {
      return {
        overload,
        converted: { operand: "right", conversion: rightToLeft.get(0), from: rightType, to: leftType },
      };
    }
  }
  const leftToRight = conversions.findBestPath(leftType, rightType, MAX_COERCION_PATH_LENGTH);
  if (leftToRight !== undefined && leftToRight.size() > 0) {
    const overload = op.get([rightType, rightType]);
    if (overload) {
      return {
        overload,
        converted: { operand: "left", conversion: leftToRight.get(0), from: leftType, to: rightType },
      };
    }
  }
  return undefined;
}

/** The types a prefix operator's operand is converted to, in the order they are tried. */
const kPrefixOperandTargets: readonly TypeId[] = [CoreTypeIds.Number, CoreTypeIds.Boolean, CoreTypeIds.String];

/**
 * How a prefix operator applies to its operand's type: the overload it calls,
 * and the conversion of the operand that lets that overload take it, or
 * undefined when the overload takes the operand as it is.
 */
export type UnaryOperatorTyping = { overload: OpOverload; converted: ValueConversion | undefined };

/**
 * Resolve prefix operator `op` over `operandType`: the overload of that type;
 * else the overload of the first of number, boolean and string, other than the
 * operand's type, that a registered conversion turns the operand into and that
 * the operator takes. Returns undefined when none applies.
 */
export function resolveUnaryOperator(
  op: IReadOnlyRegisteredOperator,
  operandType: TypeId,
  conversions: IConversionRegistry
): UnaryOperatorTyping | undefined {
  const direct = op.get([operandType]);
  if (direct) return { overload: direct, converted: undefined };
  for (const targetType of kPrefixOperandTargets) {
    if (targetType === operandType) continue;
    const path = conversions.findBestPath(operandType, targetType, MAX_COERCION_PATH_LENGTH);
    if (path !== undefined && path.size() > 0) {
      const overload = op.get([targetType]);
      if (overload) return { overload, converted: { conversion: path.get(0), from: operandType, to: targetType } };
    }
  }
  return undefined;
}

/**
 * What a field access reads: the type of the field, its numeric id on the
 * object's struct type (undefined when the object is not a struct type
 * holding a field of that name), and whether the object is of a known type
 * other than the accessor's struct type.
 */
export type FieldAccessTyping = { typeId: TypeId; fieldId: number | undefined; baseMismatch: boolean };

/**
 * Resolve `accessor` applied to an object of type `objectTypeId` (unknown or
 * undefined when the object has no type). An object of another known type
 * reads the accessor's own field type; an object of a struct type holding a
 * field of the accessor's name reads that field's type and id; any other
 * object reads the accessor's own field type.
 */
export function resolveFieldAccess(
  accessor: BrainTileAccessorDef,
  objectTypeId: TypeId | undefined,
  typeRegistry: ITypeRegistry
): FieldAccessTyping {
  const baseIsDeterminate =
    objectTypeId !== undefined && objectTypeId !== CoreTypeNames.Unknown && objectTypeId !== CoreTypeIds.Unknown;
  if (baseIsDeterminate && objectTypeId !== accessor.structTypeId) {
    return { typeId: accessor.fieldTypeId, fieldId: undefined, baseMismatch: true };
  }
  const objectDef = objectTypeId !== undefined ? typeRegistry.get(objectTypeId) : undefined;
  if (objectDef !== undefined && objectDef.coreType === NativeType.Struct) {
    const fields = (objectDef as StructTypeDef).fields;
    for (let i = 0; i < fields.size(); i++) {
      const field = fields.get(i);
      if (field.name === accessor.fieldName) {
        return { typeId: field.typeId, fieldId: field.fieldIndex, baseMismatch: false };
      }
    }
  }
  return { typeId: accessor.fieldTypeId, fieldId: undefined, baseMismatch: false };
}

/**
 * What an assignment stores: the type of the stored value, the conversion that
 * turns the value into the target's type (undefined when none is applied), and
 * whether the value's type neither is the target's nor converts to it.
 */
export type AssignmentTyping = { storedType: TypeId; conversion: ValueConversion | undefined; mismatch: boolean };

/**
 * Resolve an assignment of a value of type `valueType` to a target of type
 * `targetType` (either one unknown when it has no type). The nil literal
 * (`valueIsNil`) stores the target's type. A value of a known type other than
 * a known target's stores the target's type when a registered conversion
 * reaches it, and is a mismatch storing its own type otherwise. Any other
 * value stores its own type, or the unknown type when it has none.
 */
export function resolveAssignment(
  targetType: TypeId,
  valueType: TypeId | undefined,
  valueIsNil: boolean,
  conversions: IConversionRegistry
): AssignmentTyping {
  if (valueIsNil) return { storedType: targetType, conversion: undefined, mismatch: false };
  const storedType = valueType || CoreTypeNames.Unknown;
  if (
    valueType !== undefined &&
    targetType !== CoreTypeNames.Unknown &&
    valueType !== CoreTypeNames.Unknown &&
    targetType !== valueType
  ) {
    const path = conversions.findBestPath(valueType, targetType, MAX_COERCION_PATH_LENGTH);
    if (path !== undefined && path.size() > 0) {
      return {
        storedType: targetType,
        conversion: { conversion: path.get(0), from: valueType, to: targetType },
        mismatch: false,
      };
    }
    return { storedType, conversion: undefined, mismatch: true };
  }
  return { storedType, conversion: undefined, mismatch: false };
}

/** Whether `expr` is the nil literal: a literal whose value type is the non-nullable nil type. */
export function isNilLiteral(expr: Expr, typeRegistry: ITypeRegistry): boolean {
  if (expr.kind !== "literal") return false;
  const def = typeRegistry.get(expr.tileDef.valueType);
  return def !== undefined && !def.nullable && def.coreType === NativeType.Nil;
}

/**
 * The type type inference gives `expr`, or undefined when it gives the unknown
 * type: a literal's, variable's or output tile's own type, a sensor call's
 * output type, an operator expression's overload result (`resolveBinaryOperator`,
 * `resolveUnaryOperator`), a field access's field type (`resolveFieldAccess`),
 * an assignment's stored type (`resolveAssignment`). A parenthesized group is
 * its expression. A parameter word has its value's type, and a modifier or an
 * actuator call the void type name. An empty or error node has no type.
 */
export function valueTypeOf(
  expr: Expr,
  conversions: IConversionRegistry,
  typeRegistry: ITypeRegistry
): TypeId | undefined {
  const typeId = inferredTypeOf(expr, conversions, typeRegistry);
  return typeId === CoreTypeNames.Unknown ? undefined : typeId;
}

/** The type type inference records for `expr`, the unknown type included. */
function inferredTypeOf(expr: Expr, conversions: IConversionRegistry, typeRegistry: ITypeRegistry): TypeId {
  switch (expr.kind) {
    case "literal":
      return expr.tileDef.valueType;
    case "variable":
      return expr.tileDef.varType;
    case "output":
      return expr.tileDef.outputType;
    case "sensor":
      return expr.tileDef.action.outputType ?? CoreTypeNames.Unknown;
    case "binaryOp": {
      const leftType = inferredTypeOf(expr.left, conversions, typeRegistry);
      const rightType = inferredTypeOf(expr.right, conversions, typeRegistry);
      const typing = resolveBinaryOperator(expr.operator.op, leftType, rightType, conversions);
      return typing?.overload.resultType ?? CoreTypeNames.Unknown;
    }
    case "unaryOp": {
      const operandType = inferredTypeOf(expr.operand, conversions, typeRegistry);
      const typing = resolveUnaryOperator(expr.operator.op, operandType, conversions);
      return typing?.overload.resultType ?? CoreTypeNames.Unknown;
    }
    case "fieldAccess":
      return resolveFieldAccess(expr.accessor, inferredTypeOf(expr.object, conversions, typeRegistry), typeRegistry)
        .typeId;
    case "assignment": {
      const targetType = inferredTypeOf(expr.target, conversions, typeRegistry);
      const valueType = inferredTypeOf(expr.value, conversions, typeRegistry);
      const valueIsNil = isNilLiteral(expr.value, typeRegistry);
      return resolveAssignment(targetType, valueType, valueIsNil, conversions).storedType;
    }
    case "parameter":
      return expr.value === undefined ? CoreTypeNames.Unknown : inferredTypeOf(expr.value, conversions, typeRegistry);
    case "modifier":
    case "actuator":
      return CoreTypeNames.Void;
    case "empty":
    case "errorExpr":
      return CoreTypeNames.Unknown;
    default: {
      const _exhaustive: never = expr;
      return _exhaustive;
    }
  }
}

/**
 * The typing rule of a value expression: the type of a literal, a variable, an
 * output tile, a sensor call, an operator expression, a field access and an
 * assignment, given the conversion registry and the type registry. Where its
 * value is read, an expression evaluates to a value of that type or to
 * nothing. The rule is stated in "Typed Bare Values" of
 * `docs/devs/call-spec-matching.md`.
 */

import type { List, ReadonlyList } from "../../platform/list";
import {
  type Conversion,
  CoreOpId,
  CoreTypeIds,
  CoreTypeNames,
  type IConversionRegistry,
  type IReadOnlyRegisteredOperator,
  type ITypeRegistry,
  MAX_COERCION_PATH_LENGTH,
  NativeType,
  type OpOverload,
  type ShaperSignature,
  type StructTypeDef,
  type TypeId,
} from "../../runtime";
import type { BrainTileAccessorDef } from "../tiles";
import type { Expr } from "./types";

/**
 * The failed type. An error node has it, and so do an operator whose operand
 * types no overload takes, a shaper that cannot read its operand and an
 * assignment whose value does not fit its target, each from the check that
 * reports so. An operator or a shaper with an operand of the failed type has
 * it and reports nothing; so do a parameter word and an assignment whose value
 * has it, and a slot does not judge a value of it. A field access reads its
 * accessor's field type from an object of it. The unknown type is not the
 * failed type and is judged by operators, shapers and slots. Type inference
 * marks a node of it with `TypeInfo.failed`; this id only passes it to the
 * rules here.
 */
export const kFailedType: TypeId = "<failed>";

/** A conversion of one value to another type: the conversion's first step, the value's type and the type reached. */
export type ValueConversion = { conversion: Conversion; from: TypeId; to: TypeId };

/**
 * Whether `typeId` is the unknown type, in either spelling: the type name
 * `CoreTypeNames.Unknown`, which type inference stores, or the type id
 * `CoreTypeIds.Unknown`, which a variable with no produced type carries.
 */
export function isUnknownType(typeId: TypeId): boolean {
  return typeId === CoreTypeNames.Unknown || typeId === CoreTypeIds.Unknown;
}

/**
 * Whether `typeId` is the void type, in either spelling: the type name
 * `CoreTypeNames.Void`, which type inference gives a modifier and an actuator
 * call, or the type id `CoreTypeIds.Void`, which an action may declare as its
 * output type.
 */
export function isVoidType(typeId: TypeId): boolean {
  return typeId === CoreTypeNames.Void || typeId === CoreTypeIds.Void;
}

/** Whether a target of type `targetType` takes every value as it is: it is the `any` type or the unknown type. */
export function takesEveryValue(targetType: TypeId): boolean {
  return targetType === CoreTypeIds.Any || isUnknownType(targetType);
}

/**
 * How a value fits a target (see `fitValueToTarget`): `asIs` when it is taken
 * with no conversion; `converted` with `path`, the registered conversions that
 * turn it into the target's type, in order, never empty.
 */
export type ValueFit = { kind: "asIs" } | { kind: "converted"; path: List<Conversion> };

/**
 * The registered conversions that turn a value of type `valueType` into
 * `targetType` within `MAX_COERCION_PATH_LENGTH` steps, in order, or
 * undefined when none does or the two types are one.
 */
export function registeredConversionPath(
  valueType: TypeId,
  targetType: TypeId,
  conversions: IConversionRegistry
): List<Conversion> | undefined {
  const path = conversions.findBestPath(valueType, targetType, MAX_COERCION_PATH_LENGTH);
  return path !== undefined && path.size() > 0 ? path : undefined;
}

/**
 * How a value of type `valueType` (undefined when it has none) fits a target
 * of type `targetType`, an argument's declared type or an assignment's target
 * type. As it is when it has no type, when its type is the target's, or when
 * the target takes every value (see `takesEveryValue`); else by the
 * registered conversion that reaches the target's type (see
 * `registeredConversionPath`); else undefined, a value of the `any` type or
 * of the unknown type included. The nil literal is not judged here: it fills
 * any target as placed.
 */
export function fitValueToTarget(
  valueType: TypeId | undefined,
  targetType: TypeId,
  conversions: IConversionRegistry
): ValueFit | undefined {
  if (valueType === undefined || valueType === targetType || takesEveryValue(targetType)) return { kind: "asIs" };
  const path = registeredConversionPath(valueType, targetType, conversions);
  return path !== undefined ? { kind: "converted", path } : undefined;
}

/**
 * How an infix operator applies to two operand types: the overload it calls,
 * and the conversion of each operand that lets that overload take it,
 * undefined for an operand the overload takes as it is.
 */
export type BinaryOperatorTyping = {
  overload: OpOverload;
  leftConverted: ValueConversion | undefined;
  rightConverted: ValueConversion | undefined;
};

/**
 * The type each operand of `op` converts to on its own when no overload takes
 * the operands as they are: the boolean type for `and` and `or`, undefined for
 * every other operator (see `resolveBinaryOperator`).
 */
export function shortCircuitOperandType(op: IReadOnlyRegisteredOperator): TypeId | undefined {
  return op.id === CoreOpId.And || op.id === CoreOpId.Or ? CoreTypeIds.Boolean : undefined;
}

/**
 * Resolve infix operator `op` over `leftType` and `rightType`: the overload of
 * both types as they are. Else, for `and` and `or`, each operand not of the
 * boolean type converts to it by a registered conversion and the overload of
 * two booleans applies, or none does when an operand has no such conversion.
 * Else, for every other operator, when a registered conversion turns the
 * right operand into the left's type, the overload of two of the left's type;
 * else, when one turns the left into the right's type, the overload of two of
 * the right's type. Returns undefined when none applies.
 */
export function resolveBinaryOperator(
  op: IReadOnlyRegisteredOperator,
  leftType: TypeId,
  rightType: TypeId,
  conversions: IConversionRegistry
): BinaryOperatorTyping | undefined {
  const direct = op.get([leftType, rightType]);
  if (direct) return { overload: direct, leftConverted: undefined, rightConverted: undefined };
  const operandType = shortCircuitOperandType(op);
  if (operandType !== undefined) {
    const overload = op.get([operandType, operandType]);
    const leftPath = registeredConversionPath(leftType, operandType, conversions);
    const rightPath = registeredConversionPath(rightType, operandType, conversions);
    const leftFits = leftType === operandType || leftPath !== undefined;
    const rightFits = rightType === operandType || rightPath !== undefined;
    if (overload === undefined || !leftFits || !rightFits) return undefined;
    return {
      overload,
      leftConverted: leftPath ? { conversion: leftPath.get(0), from: leftType, to: operandType } : undefined,
      rightConverted: rightPath ? { conversion: rightPath.get(0), from: rightType, to: operandType } : undefined,
    };
  }
  const rightToLeft = registeredConversionPath(rightType, leftType, conversions);
  if (rightToLeft !== undefined) {
    const overload = op.get([leftType, leftType]);
    if (overload) {
      return {
        overload,
        leftConverted: undefined,
        rightConverted: { conversion: rightToLeft.get(0), from: rightType, to: leftType },
      };
    }
  }
  const leftToRight = registeredConversionPath(leftType, rightType, conversions);
  if (leftToRight !== undefined) {
    const overload = op.get([rightType, rightType]);
    if (overload) {
      return {
        overload,
        leftConverted: { conversion: leftToRight.get(0), from: leftType, to: rightType },
        rightConverted: undefined,
      };
    }
  }
  return undefined;
}

/**
 * Whether some right operand type makes infix operator `op` resolve over a
 * left operand of `leftType` by `resolveBinaryOperator`. The types tried are
 * the right operand types of `op`'s overloads. These suffice: when any right
 * operand resolves `op`, the right operand type of the overload it calls
 * resolves it too.
 */
export function resolvesOverLeftOperand(
  op: IReadOnlyRegisteredOperator,
  leftType: TypeId,
  conversions: IConversionRegistry
): boolean {
  const overloads = op.overloads();
  for (let i = 0; i < overloads.size(); i++) {
    const rightType = overloads.get(i).argTypes[1];
    if (rightType !== undefined && resolveBinaryOperator(op, leftType, rightType, conversions) !== undefined) {
      return true;
    }
  }
  return false;
}

/**
 * How an operator expression or an assignment types by the rule of
 * `kFailedType`: `absorbed` when an operand or the assigned value has the
 * failed type, `failed` when its own check fails, else its typing. Both
 * `absorbed` and `failed` give the expression the failed type; only `failed`
 * is reported.
 */
export type TypingOutcome<T> = T | "absorbed" | "failed";

/** Type infix operator `op` over `leftType` and `rightType` by the rule of `kFailedType` (see `resolveBinaryOperator`). */
export function typeBinaryOperator(
  op: IReadOnlyRegisteredOperator,
  leftType: TypeId,
  rightType: TypeId,
  conversions: IConversionRegistry
): TypingOutcome<BinaryOperatorTyping> {
  if (leftType === kFailedType || rightType === kFailedType) return "absorbed";
  return resolveBinaryOperator(op, leftType, rightType, conversions) ?? "failed";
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

/** Type prefix operator `op` over `operandType` by the rule of `kFailedType` (see `resolveUnaryOperator`). */
export function typeUnaryOperator(
  op: IReadOnlyRegisteredOperator,
  operandType: TypeId,
  conversions: IConversionRegistry
): TypingOutcome<UnaryOperatorTyping> {
  if (operandType === kFailedType) return "absorbed";
  return resolveUnaryOperator(op, operandType, conversions) ?? "failed";
}

/**
 * What a field access reads: the type of the field, its numeric id on the
 * object's struct type (undefined when the object is not a struct type
 * holding a field of that name), and whether the object is of a known type
 * other than the accessor's struct type.
 */
export type FieldAccessTyping = { typeId: TypeId; fieldId: number | undefined; baseMismatch: boolean };

/**
 * Resolve `accessor` applied to an object of type `objectTypeId` (unknown,
 * failed or undefined when the object has no type). An object of another
 * known type reads the accessor's own field type; an object of a struct type
 * holding a field of the accessor's name reads that field's type and id; any
 * other object reads the accessor's own field type.
 */
export function resolveFieldAccess(
  accessor: BrainTileAccessorDef,
  objectTypeId: TypeId | undefined,
  typeRegistry: ITypeRegistry
): FieldAccessTyping {
  const baseIsDeterminate = objectTypeId !== undefined && !isUnknownType(objectTypeId) && objectTypeId !== kFailedType;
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
 * Resolve an assignment of a value of type `valueType` (undefined when it has
 * none) to a target of type `targetType`, by how the value fits the target
 * (`fitValueToTarget`). The nil literal (`valueIsNil`) stores the target's
 * type. A value taken as it is stores its own type, or the unknown type when
 * it has none; a value a conversion reaches stores the target's type with that
 * conversion; any other value, one of the `any` type or of the unknown type
 * included, is a mismatch storing its own type.
 */
export function resolveAssignment(
  targetType: TypeId,
  valueType: TypeId | undefined,
  valueIsNil: boolean,
  conversions: IConversionRegistry
): AssignmentTyping {
  if (valueIsNil) return { storedType: targetType, conversion: undefined, mismatch: false };
  const storedType = valueType || CoreTypeNames.Unknown;
  const fit = fitValueToTarget(valueType, targetType, conversions);
  if (fit === undefined) return { storedType, conversion: undefined, mismatch: true };
  if (fit.kind === "asIs") return { storedType, conversion: undefined, mismatch: false };
  return {
    storedType: targetType,
    conversion: { conversion: fit.path.get(0), from: storedType, to: targetType },
    mismatch: false,
  };
}

/**
 * Type an assignment by the rule of `kFailedType`: `absorbed` when the target
 * or the value has the failed type, `failed` when `resolveAssignment` finds a
 * mismatch, else the typing of `resolveAssignment`.
 */
export function typeAssignment(
  targetType: TypeId,
  valueType: TypeId | undefined,
  valueIsNil: boolean,
  conversions: IConversionRegistry
): TypingOutcome<AssignmentTyping> {
  if (targetType === kFailedType || valueType === kFailedType) return "absorbed";
  const typing = resolveAssignment(targetType, valueType, valueIsNil, conversions);
  return typing.mismatch ? "failed" : typing;
}

/** The core type of `kind` when it is one a value of another kind may convert to for a shaper: number, boolean or string. */
function kindConversionTarget(kind: NativeType): TypeId | undefined {
  if (kind === NativeType.Number) return CoreTypeIds.Number;
  if (kind === NativeType.Boolean) return CoreTypeIds.Boolean;
  if (kind === NativeType.String) return CoreTypeIds.String;
  return undefined;
}

/** The total cost of the conversions of `path`. */
function pathCost(path: List<Conversion>): number {
  let total = 0;
  for (let i = 0; i < path.size(); i++) total += path.get(i).cost;
  return total;
}

/**
 * The conversion that lets a shaper reading the native kinds `kinds` read a
 * value of type `operandType`: to the core type of a listed kind
 * (`kindConversionTarget`) that a registered conversion reaches at the lowest
 * total cost, the kind listed first on a tie. Undefined when none reaches one.
 */
function kindConversion(
  operandType: TypeId,
  kinds: ReadonlyList<NativeType>,
  conversions: IConversionRegistry
): ValueConversion | undefined {
  let best: ValueConversion | undefined;
  let bestCost = 0;
  for (let i = 0; i < kinds.size(); i++) {
    const target = kindConversionTarget(kinds.get(i));
    if (target === undefined) continue;
    const path = registeredConversionPath(operandType, target, conversions);
    if (path === undefined) continue;
    const cost = pathCost(path);
    if (best === undefined || cost < bestCost) {
      best = { conversion: path.get(0), from: operandType, to: target };
      bestCost = cost;
    }
  }
  return best;
}

/**
 * Type the operand of a shaper of `signature` by the rule of `kFailedType`:
 * `absorbed` when the operand has the failed type; else the conversion that
 * lets the shaper read it, undefined when it reads it as it is. A bit reader
 * reads any operand as it is, and a value reader the nil literal
 * (`operandIsNil`). One of an `inputType` reads an operand as
 * `fitValueToTarget` fits it to that type. One of `inputKinds` reads as it is
 * an operand whose type's native kind (in `types`; a nullable type is of its
 * base type's kind) is listed, else converts it as `kindConversion` says. Any
 * other operand is `failed`.
 */
export function typeShaperOperand(
  signature: ShaperSignature,
  operandType: TypeId,
  operandIsNil: boolean,
  conversions: IConversionRegistry,
  types: ITypeRegistry
): TypingOutcome<{ converted: ValueConversion | undefined }> {
  if (operandType === kFailedType) return "absorbed";
  if (signature.reads === "bit" || operandIsNil) return { converted: undefined };
  if (signature.inputKinds !== undefined) {
    const kind = types.get(operandType)?.coreType;
    if (kind !== undefined && signature.inputKinds.contains(kind)) return { converted: undefined };
    const converted = kindConversion(operandType, signature.inputKinds, conversions);
    return converted !== undefined ? { converted } : "failed";
  }
  const fit = fitValueToTarget(operandType, signature.inputType, conversions);
  if (fit === undefined) return "failed";
  if (fit.kind === "asIs") return { converted: undefined };
  return { converted: { conversion: fit.path.get(0), from: operandType, to: signature.inputType } };
}

/** Whether `expr` is the nil literal: a literal whose value type is the non-nullable nil type. */
export function isNilLiteral(expr: Expr, typeRegistry: ITypeRegistry): boolean {
  if (expr.kind !== "literal") return false;
  const def = typeRegistry.get(expr.tileDef.valueType);
  return def !== undefined && !def.nullable && def.coreType === NativeType.Nil;
}

/**
 * The type type inference gives `expr`, or undefined when it gives the unknown
 * type: a literal's, variable's or output tile's own type, a sensor's or a
 * shaper's call output type, an operator expression's overload result
 * (`resolveBinaryOperator`, `resolveUnaryOperator`), a field access's field
 * type (`resolveFieldAccess`), an assignment's stored type
 * (`resolveAssignment`). A parenthesized group is its expression. A parameter
 * word has its value's type, and a modifier or an actuator call the void type
 * name. An empty node has no type, nor has an expression of the failed type
 * (see `kFailedType`), a shaper over an operand it cannot read
 * (`typeShaperOperand`) included.
 */
export function valueTypeOf(
  expr: Expr,
  conversions: IConversionRegistry,
  typeRegistry: ITypeRegistry
): TypeId | undefined {
  const typeId = inferredTypeOf(expr, conversions, typeRegistry);
  return isUnknownType(typeId) || typeId === kFailedType ? undefined : typeId;
}

/**
 * The type the type checker gives `expr` as an operator's operand or an
 * argument's value: its `valueTypeOf` type, or the unknown type, in the
 * spelling it declares, for a literal, variable, output tile, sensor call or
 * shaper call whose own type is the unknown type. Operators and slots judge
 * that type like any other (see `isUnknownType`). Undefined for every other
 * untyped expression, including one of the failed type (see `kFailedType`)
 * and an empty node.
 */
export function checkedTypeOf(
  expr: Expr,
  conversions: IConversionRegistry,
  typeRegistry: ITypeRegistry
): TypeId | undefined {
  const typeId = inferredTypeOf(expr, conversions, typeRegistry);
  if (typeId === kFailedType) return undefined;
  if (!isUnknownType(typeId)) return typeId;
  const ownType =
    expr.kind === "literal" ||
    expr.kind === "variable" ||
    expr.kind === "output" ||
    expr.kind === "sensor" ||
    expr.kind === "shaper";
  return ownType ? typeId : undefined;
}

/** The type type inference gives `expr`, the unknown type and `kFailedType` included. */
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
    case "shaper": {
      const operandType = inferredTypeOf(expr.signal, conversions, typeRegistry);
      const operandIsNil = isNilLiteral(expr.signal, typeRegistry);
      const typing = typeShaperOperand(expr.tileDef.signature, operandType, operandIsNil, conversions, typeRegistry);
      return typing === "absorbed" || typing === "failed"
        ? kFailedType
        : (expr.tileDef.action.outputType ?? CoreTypeNames.Unknown);
    }
    case "binaryOp": {
      const leftType = inferredTypeOf(expr.left, conversions, typeRegistry);
      const rightType = inferredTypeOf(expr.right, conversions, typeRegistry);
      const typing = typeBinaryOperator(expr.operator.op, leftType, rightType, conversions);
      return typing === "absorbed" || typing === "failed" ? kFailedType : typing.overload.resultType;
    }
    case "unaryOp": {
      const operandType = inferredTypeOf(expr.operand, conversions, typeRegistry);
      const typing = typeUnaryOperator(expr.operator.op, operandType, conversions);
      return typing === "absorbed" || typing === "failed" ? kFailedType : typing.overload.resultType;
    }
    case "fieldAccess":
      return resolveFieldAccess(expr.accessor, inferredTypeOf(expr.object, conversions, typeRegistry), typeRegistry)
        .typeId;
    case "assignment": {
      const targetType = inferredTypeOf(expr.target, conversions, typeRegistry);
      const valueType = inferredTypeOf(expr.value, conversions, typeRegistry);
      const valueIsNil = isNilLiteral(expr.value, typeRegistry);
      const typing = typeAssignment(targetType, valueType, valueIsNil, conversions);
      return typing === "absorbed" || typing === "failed" ? kFailedType : typing.storedType;
    }
    case "parameter":
      return expr.value === undefined ? CoreTypeNames.Unknown : inferredTypeOf(expr.value, conversions, typeRegistry);
    case "modifier":
    case "actuator":
      return CoreTypeNames.Void;
    case "empty":
      return CoreTypeNames.Unknown;
    case "errorExpr":
      return kFailedType;
    default: {
      const _exhaustive: never = expr;
      return _exhaustive;
    }
  }
}

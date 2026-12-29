import { Dict } from "../platform/dict";
import { List } from "../platform/list";
import { UniqueSet } from "../platform/uniqueset";
import { ContextTypeIds } from "./context-types";
import type { Program } from "./program";
import {
  type ITypeRegistry,
  type ListTypeDef,
  type MapTypeDef,
  NativeType,
  type NullableTypeDef,
  type StructTypeDef,
  type TypeId,
  type UnionTypeDef,
} from "./type-defs";
import {
  isListValue,
  isMapValue,
  isStructValue,
  type ListValue,
  type MapValue,
  type StructValue,
  setAddedField,
  type Value,
  ValueDict,
} from "./value";

/**
 * The brain variables of one runtime, taken with `BrainRuntime.snapshotVariables`
 * to carry into the runtime that replaces it. The values are copies that hold
 * nothing of the runtime they were read from or of its program. Pass a snapshot
 * through {@link fitVariableSnapshot} before giving it to a runtime whose program
 * declares its variables at known types.
 */
export interface VariableSnapshot {
  /** Value by variable name. A variable that held nothing has no entry. */
  readonly values: Dict<string, Value>;
  /** The program-declared struct types the runtime makes values of, as they were declared when it was built. */
  readonly structTypes: Dict<TypeId, StructTypeDef>;
}

/** The struct types `program` declares, as `types` holds them now. */
export function declaredStructTypes(program: Program, types: ITypeRegistry): Dict<TypeId, StructTypeDef> {
  const declared = new Dict<TypeId, StructTypeDef>();
  program.types?.forEach((entry) => {
    if (entry.tag !== "struct") return;
    const def = types.get(entry.typeId);
    if (def?.coreType === NativeType.Struct) declared.set(entry.typeId, def as StructTypeDef);
  });
  return declared;
}

/**
 * Whether `value` means the same outside the runtime that holds it. False for a
 * value that is, or holds at any depth, a function (an index into the program's
 * functions), a handle, an error, or a context struct (the runtime's own
 * execution context).
 */
export function isPortableValue(value: Value): boolean {
  return everyNestedValue(value, (item) => {
    if (item.t === NativeType.Function || item.t === "handle" || item.t === "err") return false;
    return !isStructValue(item) || !CONTEXT_TYPE_IDS.has(item.typeId);
  });
}

/**
 * Copy `value` with every struct, list and map in it. The native handle of a
 * struct is the host's and is shared. The copy has the shape of its source: a
 * container reached more than once is copied once. `copies` maps each container
 * copied so far to its copy; pass one map for values that may share containers.
 */
export function copyWithContainers(value: Value, copies: Dict<Value, Value>): Value {
  if (!isStructValue(value) && !isListValue(value) && !isMapValue(value)) return value;
  const existing = copies.get(value);
  if (existing !== undefined) return existing;

  // Each copy is registered before its contents are copied, so a reference back to it finds it.
  if (isListValue(value)) {
    const items = List.empty<Value>();
    const listCopy: ListValue = { t: NativeType.List, typeId: value.typeId, v: items };
    copies.set(value, listCopy);
    value.v.forEach((item) => {
      items.push(copyWithContainers(item, copies));
    });
    return listCopy;
  }
  if (isMapValue(value)) {
    const entries = new ValueDict();
    const mapCopy: MapValue = { t: NativeType.Map, typeId: value.typeId, v: entries };
    copies.set(value, mapCopy);
    value.v.forEach((item, key) => {
      entries.set(key, copyWithContainers(item, copies));
    });
    return mapCopy;
  }
  const slots = List.empty<Value>();
  const structCopy: StructValue = { t: NativeType.Struct, typeId: value.typeId, v: slots, native: value.native };
  copies.set(value, structCopy);
  value.v?.forEach((item) => {
    slots.push(copyWithContainers(item, copies));
  });
  value.added?.forEach((field) => {
    setAddedField(structCopy, field.name, copyWithContainers(field.value, copies));
  });
  return structCopy;
}

/**
 * The part of `snapshot` a program can take over: the values that fit the type
 * the program gives their variable, and whose own types are still declared as
 * they were when the values were made. A nil fits every type.
 *
 * @param variableTypes - The type of each of the program's variables, by name. A variable without one takes any value.
 * @param types - The registry the program was compiled against.
 */
export function fitVariableSnapshot(
  snapshot: VariableSnapshot,
  variableTypes: Dict<string, TypeId>,
  types: ITypeRegistry
): VariableSnapshot {
  const values = new Dict<string, Value>();
  const structTypes = new Dict<TypeId, StructTypeDef>();
  snapshot.values.forEach((value, name) => {
    if (!everyNestedValue(value, (item) => isTypeUnchanged(item, snapshot.structTypes, types))) return;
    const variableType = variableTypes.get(name);
    if (variableType !== undefined && !fitsType(value, variableType, types, new Dict<Value, true>())) return;
    values.set(name, value);
  });
  snapshot.structTypes.forEach((_, typeId) => {
    const def = types.get(typeId);
    if (def?.coreType === NativeType.Struct) structTypes.set(typeId, def as StructTypeDef);
  });
  return { values, structTypes };
}

const CONTEXT_TYPE_IDS = new UniqueSet<TypeId>([
  ContextTypeIds.Context,
  ContextTypeIds.BrainContext,
  ContextTypeIds.EngineContext,
  ContextTypeIds.RuleContext,
]);

/** Whether `test` holds for `value` and every value nested in it. A container met more than once is tested once. */
function everyNestedValue(value: Value, test: (item: Value) => boolean): boolean {
  const entered = new Dict<Value, true>();
  const visit = (item: Value): boolean => {
    const isContainer = isStructValue(item) || isListValue(item) || isMapValue(item);
    if (isContainer) {
      if (entered.has(item)) return true;
      entered.set(item, true);
    }
    if (!test(item)) return false;
    let holds = true;
    const visitNested = (nested: Value): void => {
      if (holds) holds = visit(nested);
    };
    if (isStructValue(item)) {
      item.v?.forEach(visitNested);
      item.added?.forEach((field) => {
        visitNested(field.value);
      });
    } else if (isListValue(item)) {
      item.v.forEach(visitNested);
    } else if (isMapValue(item)) {
      item.v.forEach(visitNested);
    }
    return holds;
  };
  return visit(value);
}

/**
 * Whether the type `item` itself is of still gives its contents the meaning they
 * had. A struct type with an atom id is the host's and never changes; any other
 * one must be in `madeAs` to be compared.
 */
function isTypeUnchanged(item: Value, madeAs: Dict<TypeId, StructTypeDef>, types: ITypeRegistry): boolean {
  if (item.t === NativeType.Enum) return types.getEnumSymbol(item.typeId, item.v) !== undefined;
  if (!isStructValue(item)) return true;
  const now = types.get(item.typeId);
  if (now === undefined || now.coreType !== NativeType.Struct) return false;
  const before = madeAs.get(item.typeId);
  return before === undefined ? now.atomId !== undefined : haveSameFields(before, now as StructTypeDef);
}

function haveSameFields(a: StructTypeDef, b: StructTypeDef): boolean {
  if (a === b) return true;
  if (a.fields.size() !== b.fields.size()) return false;
  for (let i = 0; i < a.fields.size(); i++) {
    const field = a.fields.get(i);
    const other = b.fields.find((candidate) => candidate.name === field.name);
    if (other === undefined || other.fieldIndex !== field.fieldIndex || other.typeId !== field.typeId) return false;
  }
  return true;
}

/** Whether a variable of type `typeId` can hold `value`. `entered` holds the lists and maps being tested. */
function fitsType(value: Value, typeId: TypeId, types: ITypeRegistry, entered: Dict<Value, true>): boolean {
  if (value.t === NativeType.Nil) return true;
  const def = types.get(typeId);
  if (def === undefined) return false;
  if (def.nullable) return fitsType(value, (def as NullableTypeDef).baseTypeId, types, entered);
  switch (def.coreType) {
    case NativeType.Any:
      return true;
    case NativeType.Union: {
      const members = (def as UnionTypeDef).memberTypeIds;
      for (let i = 0; i < members.size(); i++) {
        if (fitsType(value, members.get(i), types, entered)) return true;
      }
      return false;
    }
    case NativeType.Struct:
      return isStructValue(value) && types.isStructurallyCompatible(value.typeId, typeId);
    case NativeType.Enum:
      return value.t === NativeType.Enum && value.typeId === typeId;
    case NativeType.List: {
      if (!isListValue(value)) return false;
      if (value.typeId === typeId || entered.has(value)) return true;
      entered.set(value, true);
      const elementType = (def as ListTypeDef).elementTypeId;
      for (let i = 0; i < value.v.size(); i++) {
        if (!fitsType(value.v.get(i), elementType, types, entered)) return false;
      }
      return true;
    }
    case NativeType.Map: {
      if (!isMapValue(value)) return false;
      if (value.typeId === typeId || entered.has(value)) return true;
      entered.set(value, true);
      const valueType = (def as MapTypeDef).valueTypeId;
      const held = value.v.values();
      for (let i = 0; i < held.size(); i++) {
        if (!fitsType(held.get(i), valueType, types, entered)) return false;
      }
      return true;
    }
    default:
      return value.t === def.coreType;
  }
}

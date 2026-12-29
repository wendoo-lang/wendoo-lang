import { Dict } from "../platform/dict";
import { Error } from "../platform/error";
import { List } from "../platform/list";
import { byteArrayFromStringLatin1, type IByteArray } from "../platform/stream";
import { StringUtils } from "../platform/string";
import { NativeType, type StructTypeDef, type TypeId } from "./type-defs";

///////////////////////////
// Async handle identifiers
///////////////////////////

/** Opaque identifier for a pending async operation. */
export type HandleId = number;

/**
 * The id of no handle: `HandleTable` never allocates it. An {@link AsyncHandle}
 * carrying it, as `HOST_CALL_DETACHED` hands out, settles nothing.
 */
export const NO_HANDLE_ID: HandleId = 0;

///////////////////////////
// Error codes and payloads
///////////////////////////

/**
 * Numeric fault classifier carried by every {@link ErrorValue}. Wire-stable
 * across the TS reference VM and the C++ MCU port. Values are explicit so
 * adding new codes does not renumber existing ones.
 */
export enum ErrorCode {
  Timeout = 1,
  Cancelled = 2,
  HostError = 3,
  ScriptError = 4,
  StackOverflow = 5,
  StackUnderflow = 6,
}

/**
 * Return the canonical string name for a code (e.g. `ErrorCode.ScriptError ->
 * "ScriptError"`). Use at the diagnostics boundary when rendering errors for
 * humans. The runtime itself never compares against the name.
 */
export function errorCodeName(code: ErrorCode): string {
  switch (code) {
    case ErrorCode.Timeout:
      return "Timeout";
    case ErrorCode.Cancelled:
      return "Cancelled";
    case ErrorCode.HostError:
      return "HostError";
    case ErrorCode.ScriptError:
      return "ScriptError";
    case ErrorCode.StackOverflow:
      return "StackOverflow";
    case ErrorCode.StackUnderflow:
      return "StackUnderflow";
    default:
      return `ErrorCode(${code as number})`;
  }
}

/** Tagged error payload produced by the VM (timeouts, host exceptions, stack faults, etc.). */
export type ErrorValue = {
  code: ErrorCode;
  message: string;
  detail?: unknown;
  site?: { funcId: number; pc: number };
  stackTrace?: List<string>;
};

///////////////////////////
// Value Model
///////////////////////////

/** Dictionary of brain {@link Value}s with typed accessors per native type. */
export class ValueDict extends Dict<string | number, Value> {
  getString(key: string | number): StringValue | undefined {
    const val = this.get(key);
    if (val && val.t === NativeType.String) {
      return val as StringValue;
    }
    return undefined;
  }

  getNumber(key: string | number): NumberValue | undefined {
    const val = this.get(key);
    if (val && val.t === NativeType.Number) {
      return val as NumberValue;
    }
    return undefined;
  }

  getBoolean(key: string | number): BooleanValue | undefined {
    const val = this.get(key);
    if (val && val.t === NativeType.Boolean) {
      return val as BooleanValue;
    }
    return undefined;
  }

  getList(key: string | number): ListValue | undefined {
    const val = this.get(key);
    if (val && val.t === NativeType.List) {
      return val as ListValue;
    }
    return undefined;
  }

  getMap(key: string | number): MapValue | undefined {
    const val = this.get(key);
    if (val && val.t === NativeType.Map) {
      return val as MapValue;
    }
    return undefined;
  }

  getStruct(key: string | number): StructValue | undefined {
    const val = this.get(key);
    if (val && val.t === NativeType.Struct) {
      return val as StructValue;
    }
    return undefined;
  }

  getEnum(key: string | number): EnumValue | undefined {
    const val = this.get(key);
    if (val && val.t === NativeType.Enum) {
      return val as EnumValue;
    }
    return undefined;
  }
}

/** Brain runtime value of unknown native type. */
export type UnknownValue = { t: NativeType.Unknown };
/** Brain runtime value representing the absence of a value (statement result). */
export type VoidValue = { t: NativeType.Void };
/** Brain runtime value representing nil. */
export type NilValue = { t: NativeType.Nil };
/** Brain runtime boolean value. */
export type BooleanValue = { t: NativeType.Boolean; v: boolean };
/** Brain runtime number value. */
export type NumberValue = { t: NativeType.Number; v: number };
/** Brain runtime string value. */
export type StringValue = { t: NativeType.String; v: string };
/** Brain runtime enum value: `typeId` plus the symbol `key`. */
export type EnumValue = { t: NativeType.Enum; typeId: TypeId; v: string };
/** Brain runtime list value. */
export type ListValue = { t: NativeType.List; typeId: TypeId; v: List<Value> };
/** Brain runtime map value. */
export type MapValue = { t: NativeType.Map; typeId: TypeId; v: ValueDict };
/** One added field of a {@link StructValue}: the name it was stored under and the value it holds. */
export type AddedField = { name: string; value: Value };
/**
 * Brain runtime struct value. `v` holds closed-struct field values indexed by
 * `fieldIndex`. `added` holds the value's added fields, stored under names the
 * value's type lacks, in the order the names were first stored; the member is
 * absent on a value that has none. A field of the type takes precedence over an
 * added field of its name, so resolve a name in the type before reading or
 * storing with {@link getAddedField} and {@link setAddedField}.
 */
export type StructValue = {
  t: NativeType.Struct;
  typeId: TypeId;
  v?: List<Value>;
  native?: unknown;
  added?: List<AddedField>;
};
/** Brain runtime function value: function id plus optional captured upvalues. */
export type FunctionValue = { t: NativeType.Function; funcId: number; captures?: List<Value> };
/**
 * Brain runtime buffer value: an immutable sequence of raw bytes (each 0-255),
 * backed by an {@link IByteArray}. The bytes are never mutated after
 * construction; equality is content-based (see {@link buffersEqual}).
 */
export type BufferValue = { t: NativeType.Buffer; v: IByteArray };

/**
 * Settle handle an async host function or action body is given for its call:
 * bound to the pending handle of a call a fiber can await, or to
 * {@link NO_HANDLE_ID} under `HOST_CALL_DETACHED`. The body retains it across the
 * async boundary and calls exactly one of {@link resolve}, {@link reject}, or
 * {@link cancel} when the work completes. A settle is a no-op when no handle is
 * pending under the id: it is already settled, cancelled with its awaiting
 * fiber, or collected, or the id is {@link NO_HANDLE_ID}.
 */
export interface AsyncHandle {
  /** The bound handle id: that of the handle value the dispatching opcode pushed, or {@link NO_HANDLE_ID}. */
  readonly id: HandleId;

  /** Settles the handle as resolved, carrying `value` to the awaiting fiber. */
  resolve(value: Value): void;

  /** Settles the handle as rejected; the awaiting fiber throws an error of `code`. */
  reject(code: ErrorCode, message?: string): void;

  /** Settles the handle as cancelled; the awaiting fiber throws `ErrorCode.Cancelled`. */
  cancel(message?: string): void;
}

/** Tagged-union of all brain runtime values, including VM-internal `handle` and `err`. */
export type Value =
  | UnknownValue
  | VoidValue
  | NilValue
  | BooleanValue
  | NumberValue
  | StringValue
  | EnumValue
  | ListValue
  | MapValue
  | StructValue
  | FunctionValue
  | BufferValue
  | { t: "handle"; id: HandleId } // VM-internal type
  | { t: "err"; e: ErrorValue }; // VM-internal type

/** Pooled singleton {@link UnknownValue}. */
export const UNKNOWN_VALUE: UnknownValue = { t: NativeType.Unknown };
/** Pooled singleton {@link VoidValue}. */
export const VOID_VALUE: VoidValue = { t: NativeType.Void };
/** Pooled singleton {@link NilValue}. */
export const NIL_VALUE: NilValue = { t: NativeType.Nil };
/** Pooled singleton {@link BooleanValue} for `true`. */
export const TRUE_VALUE: BooleanValue = { t: NativeType.Boolean, v: true };
/** Pooled singleton {@link BooleanValue} for `false`. */
export const FALSE_VALUE: BooleanValue = { t: NativeType.Boolean, v: false };

/** Return the pooled singleton {@link BooleanValue} for `b`. */
export function mkBooleanValue(b: boolean): BooleanValue {
  return b ? TRUE_VALUE : FALSE_VALUE;
}
/** Build a {@link NumberValue}. */
export function mkNumberValue(n: number): NumberValue {
  return { t: NativeType.Number, v: n };
}
/** Build a {@link StringValue}. */
export function mkStringValue(str: string): StringValue {
  return { t: NativeType.String, v: str };
}
/** Build a closed {@link StructValue} with fields ordered by `StructFieldDef.fieldIndex`. */
export function mkClosedStructValue(typeId: TypeId, fieldsByIndex: List<Value>): StructValue {
  return { t: NativeType.Struct, typeId, v: fieldsByIndex };
}
/** Build a closed {@link StructValue} by resolving field names through a registered struct definition. */
export function mkClosedStructValueByName(typeDef: StructTypeDef, fieldsByName: Dict<string, Value>): StructValue {
  const fieldsByIndex = List.empty<Value>();
  for (let i = 0; i < typeDef.fields.size(); i++) {
    fieldsByIndex.push(NIL_VALUE);
  }
  fieldsByName.forEach((value, fieldName) => {
    const fieldIndex = typeDef.fieldIndexByName.get(fieldName);
    if (fieldIndex === undefined) {
      throw new Error(`Unknown field '${fieldName}' on struct type ${typeDef.typeId}`);
    }
    fieldsByIndex.set(fieldIndex, value);
  });
  return mkClosedStructValue(typeDef.typeId, fieldsByIndex);
}
/** Read a closed {@link StructValue} field by name through a registered struct definition. */
export function getClosedStructFieldByName(
  typeDef: StructTypeDef,
  source: StructValue,
  fieldName: string
): Value | undefined {
  const fieldIndex = typeDef.fieldIndexByName.get(fieldName);
  return fieldIndex === undefined ? undefined : source.v?.at(fieldIndex);
}
/** The entry of `source`'s added field `name`, or undefined when it has none. */
function findAddedField(source: StructValue, name: string): AddedField | undefined {
  return source.added?.find((field) => field.name === name);
}
/** Read the added field `name` of `source`, or undefined when it has none of that name. */
export function getAddedField(source: StructValue, name: string): Value | undefined {
  return findAddedField(source, name)?.value;
}
/**
 * Store `value`, by reference, as the added field `name` of `target`: replaces
 * the value of the added field of that name, or adds one after the others.
 */
export function setAddedField(target: StructValue, name: string, value: Value): void {
  const field = findAddedField(target, name);
  if (field !== undefined) {
    field.value = value;
    return;
  }
  if (target.added === undefined) {
    target.added = List.empty<AddedField>();
  }
  target.added.push({ name, value });
}
/** Build a native-backed {@link StructValue} with no field map. */
export function mkNativeStructValue(typeId: TypeId, native: unknown): StructValue {
  return { t: NativeType.Struct, typeId, v: List.empty<Value>(), native };
}
/** Build a {@link ListValue}. */
export function mkListValue(typeId: TypeId, items: List<Value>): ListValue {
  return { t: NativeType.List, typeId, v: items };
}
/** Build a {@link FunctionValue}, optionally with captured upvalues. */
export function mkFunctionValue(funcId: number, captures?: List<Value>): FunctionValue {
  if (captures !== undefined) {
    return { t: NativeType.Function, funcId, captures };
  }
  return { t: NativeType.Function, funcId };
}

/** Build a {@link BufferValue} wrapping `bytes`; the bytes are treated as immutable. */
export function mkBufferValue(bytes: IByteArray): BufferValue {
  return { t: NativeType.Buffer, v: bytes };
}

/** Number of bytes in `buffer`. */
export function bufferLength(buffer: BufferValue): number {
  return buffer.v.length();
}

/** Byte (0-255) at `index`, or undefined when `index` is outside `[0, length)`. */
export function bufferByteAt(buffer: BufferValue, index: number): number | undefined {
  if (index < 0 || index >= buffer.v.length()) {
    return undefined;
  }
  return StringUtils.charCodeAt(buffer.v.slice(index, index + 1).toStringLatin1(), 0) & 0xff;
}

/** Whether `a` and `b` hold byte-for-byte identical content. */
export function buffersEqual(a: BufferValue, b: BufferValue): boolean {
  return a.v.compare(b.v) === 0;
}

const BUFFER_HEX_DIGITS = "0123456789abcdef";

function hexDigitValue(charCode: number): number {
  if (charCode >= 48 && charCode <= 57) {
    return charCode - 48;
  }
  if (charCode >= 97 && charCode <= 102) {
    return charCode - 87;
  }
  if (charCode >= 65 && charCode <= 70) {
    return charCode - 55;
  }
  throw new Error(`invalid hex digit char code ${charCode}`);
}

/** Lowercase hex of a buffer's bytes (two digits per byte); empty for an empty buffer. */
export function bufferToHex(buffer: BufferValue): string {
  const latin1 = buffer.v.toStringLatin1();
  const count = buffer.v.length();
  let out = "";
  for (let i = 0; i < count; i++) {
    const byte = StringUtils.charCodeAt(latin1, i) & 0xff;
    out += StringUtils.charAt(BUFFER_HEX_DIGITS, (byte >> 4) & 0xf) + StringUtils.charAt(BUFFER_HEX_DIGITS, byte & 0xf);
  }
  return out;
}

/**
 * Build a {@link BufferValue} from a hex string of two digits per byte. Accepts
 * lower- or upper-case digits; throws on a non-hex character. An odd-length
 * input reads one digit past its end and throws.
 */
export function mkBufferValueFromHex(hex: string): BufferValue {
  const length = StringUtils.length(hex);
  let latin1 = "";
  for (let i = 0; i < length; i += 2) {
    const hi = hexDigitValue(StringUtils.charCodeAt(hex, i));
    const lo = hexDigitValue(StringUtils.charCodeAt(hex, i + 1));
    latin1 += StringUtils.fromCharCode(((hi << 4) | lo) & 0xff);
  }
  return mkBufferValue(byteArrayFromStringLatin1(latin1));
}

// Value extractors
/** Return the boolean payload, or undefined if `v` is not a {@link BooleanValue}. */
export function extractBooleanValue(v: Value | undefined): boolean | undefined {
  if (v && v.t === NativeType.Boolean) {
    return v.v;
  }
  return undefined;
}
/** Return the number payload, or undefined if `v` is not a {@link NumberValue}. */
export function extractNumberValue(v: Value | undefined): number | undefined {
  if (v && v.t === NativeType.Number) {
    return v.v;
  }
  return undefined;
}
/** Return the string payload, or undefined if `v` is not a {@link StringValue}. */
export function extractStringValue(v: Value | undefined): string | undefined {
  if (v && v.t === NativeType.String) {
    return v.v;
  }
  return undefined;
}
/** Return the list payload, or undefined if `v` is not a {@link ListValue}. */
export function extractListValue(v: Value | undefined): List<Value> | undefined {
  if (v && v.t === NativeType.List) {
    return v.v;
  }
  return undefined;
}
/** Return the byte storage, or undefined if `v` is not a {@link BufferValue}. */
export function extractBufferValue(v: Value | undefined): IByteArray | undefined {
  if (v && v.t === NativeType.Buffer) {
    return v.v;
  }
  return undefined;
}

// Type guards
/** Type guard for VM-internal handle values. */
export function isHandleValue(v: Value | undefined): v is { t: "handle"; id: HandleId } {
  return v?.t === "handle";
}
/** Type guard for {@link UnknownValue}. */
export function isUnknownValue(v: Value | undefined): v is UnknownValue {
  return v?.t === NativeType.Unknown;
}
/** Type guard for {@link VoidValue}. */
export function isVoidValue(v: Value | undefined): v is VoidValue {
  return v?.t === NativeType.Void;
}
/** Type guard for {@link NilValue}. */
export function isNilValue(v: Value | undefined): v is NilValue {
  return v?.t === NativeType.Nil;
}
/** Type guard for {@link BooleanValue}. */
export function isBooleanValue(v: Value | undefined): v is BooleanValue {
  return v?.t === NativeType.Boolean;
}
/** Type guard for {@link NumberValue}. */
export function isNumberValue(v: Value | undefined): v is NumberValue {
  return v?.t === NativeType.Number;
}
/** Type guard for {@link StringValue}. */
export function isStringValue(v: Value | undefined): v is StringValue {
  return v?.t === NativeType.String;
}
/** Type guard for {@link EnumValue}. */
export function isEnumValue(v: Value | undefined): v is EnumValue {
  return v?.t === NativeType.Enum;
}
/** Type guard for {@link ListValue}. */
export function isListValue(v: Value | undefined): v is ListValue {
  return v?.t === NativeType.List;
}
/** Type guard for {@link MapValue}. */
export function isMapValue(v: Value | undefined): v is MapValue {
  return v?.t === NativeType.Map;
}
/** Type guard for {@link StructValue}. */
export function isStructValue(v: Value | undefined): v is StructValue {
  return v?.t === NativeType.Struct;
}
/** Type guard for {@link FunctionValue}. */
export function isFunctionValue(v: Value | undefined): v is FunctionValue {
  return v?.t === NativeType.Function;
}
/** Type guard for {@link BufferValue}. */
export function isBufferValue(v: Value | undefined): v is BufferValue {
  return v?.t === NativeType.Buffer;
}
/** Type guard for VM-internal error values. */
export function isErrValue(v: Value | undefined): v is { t: "err"; e: ErrorValue } {
  return v?.t === "err";
}

/**
 * Invoke `cb` with the {@link TypeId} of `value` and of every value nested
 * inside it (list elements, map values, struct fields, added fields). A list,
 * map or struct met more than once, inside itself included, is visited once.
 * Values that carry no type identity (numbers, strings, booleans, nil,
 * functions, handles) are skipped.
 */
export function forEachValueTypeId(value: Value, cb: (typeId: TypeId) => void): void {
  const entered = new Dict<Value, true>();
  const visit = (item: Value): void => {
    if (item.t === NativeType.Enum) {
      cb(item.typeId);
      return;
    }
    if (item.t !== NativeType.List && item.t !== NativeType.Map && item.t !== NativeType.Struct) {
      return;
    }
    if (entered.has(item)) {
      return;
    }
    entered.set(item, true);
    cb(item.typeId);
    item.v?.forEach(visit);
    if (item.t === NativeType.Struct) {
      item.added?.forEach((field) => {
        visit(field.value);
      });
    }
  };
  visit(value);
}

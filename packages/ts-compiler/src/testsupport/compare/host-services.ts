import { List, type ReadonlyList } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import {
  type AsyncHandle,
  CoreOpId,
  CoreTypeIds,
  type ExecutionContext,
  type ITypeRegistry,
  isStructValue,
  mkBooleanValue,
  mkCallDef,
  mkClosedStructValue,
  mkNativeStructValue,
  mkNumberValue,
  mkStringValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  type TypeId,
  type Value,
} from "@wendoo/core/runtime";
import {
  ADDITION_STRUCT,
  CHANGED,
  HOST_ENUMS,
  HOST_STRUCTS,
  type HostAddition,
  type HostField,
  type HostMethod,
  HostObject,
  type HostStruct,
  hostEnum,
  hostStart,
  hostState,
  hostStruct,
  paramType,
} from "./host.js";
import { jsValueOf, valueText } from "./value-text.js";

const EQUAL_FUNCTION_ID = 1900;
const NOT_EQUAL_FUNCTION_ID = 1901;
const TEXT_FUNCTION_ID = 1902;

/** The id of the type a description names: `number`, `string`, `void`, or a struct type or an enum of the host. */
function typeIdOf(name: string): TypeId {
  switch (name) {
    case "number":
      return CoreTypeIds.Number;
    case "string":
      return CoreTypeIds.String;
    case "void":
      return CoreTypeIds.Void;
    default:
      return mkTypeId(hostEnum(name) ? NativeType.Enum : NativeType.Struct, name);
  }
}

/**
 * The VM's value for `value`, a plain value or a `HostObject` of type `type`. A
 * plain struct is a fresh copy, and the key of a host enum is the enum value.
 */
function vmValueOf(type: string, value: unknown): Value {
  if (value instanceof HostObject) return mkNativeStructValue(typeIdOf(type), value);
  const struct = hostStruct(type);
  if (struct && typeof value === "object" && value !== null) {
    const fields = value as Record<string, unknown>;
    return mkClosedStructValue(
      typeIdOf(type),
      List.from(struct.fields.map((field) => vmValueOf(field.type, fields[field.name])))
    );
  }
  if (typeof value === "number") return mkNumberValue(value);
  if (typeof value === "string" && hostEnum(type)) return { t: NativeType.Enum, typeId: typeIdOf(type), v: value };
  if (typeof value === "string") return mkStringValue(value);
  return NIL_VALUE;
}

/** The host of one row: what it registered, and what happened to it. */
export class RowHost {
  /** Every call of a field setter and of a host method, in order, with the values it was given. */
  readonly log: string[] = [];
  private readonly waiting: { handle: AsyncHandle; value: Value }[] = [];
  private types!: ITypeRegistry;

  constructor(private readonly additions: readonly HostAddition[]) {}

  /** Register the host of `host.ts` on `services`. */
  register(services: BrainServices): void {
    this.types = services.runtime.types;
    for (const { name, atomId, members } of HOST_ENUMS) {
      const symbols = List.from(members.map(([key, value]) => ({ key, label: key, value })));
      this.types.addEnumType(name, { atomId, symbols, defaultKey: members[0][0] });
    }
    for (const struct of HOST_STRUCTS) {
      this.registerStruct(struct, services);
    }
    if (this.additions.includes("equality")) this.registerEquality(services);
    if (this.additions.includes("text")) this.registerText(services);
  }

  /** The value of `struct` a row starts with. */
  startValue(struct: HostStruct): Value {
    return vmValueOf(struct.name, hostStart(struct));
  }

  /** The text of the state `value`, a value of `struct`, is in. */
  stateText(struct: HostStruct, value: Value): string {
    return valueText(hostState(struct, jsValueOf(value, this.types)));
  }

  /** Settle every asynchronous method call in flight; answers whether there was one. */
  settle(): boolean {
    const settled = this.waiting.splice(0);
    for (const { handle, value } of settled) {
      handle.resolve(value);
    }
    return settled.length > 0;
  }

  private registerStruct(struct: HostStruct, services: BrainServices): void {
    const methods = struct.methods ?? [];
    this.types.addStructType(struct.name, {
      atomId: struct.atomId,
      nominal: struct.nominal,
      fields: List.from(
        struct.fields.map(({ name, type, readOnly }, fieldIndex) => ({
          name,
          typeId: typeIdOf(type),
          readOnly,
          fieldIndex,
        }))
      ),
      methods: List.from(
        methods.map((method) => ({
          name: method.name,
          params: List.from(method.params.map(({ name, type }) => ({ name, typeId: this.paramTypeId(type) }))),
          returnTypeId: typeIdOf(method.returns),
          isAsync: method.async,
        }))
      ),
      ...(struct.hooked && {
        fieldGetter: (source, fieldId) => this.getField(source.native, struct.fields[fieldId]),
        fieldSetter: (source, fieldId, value) => this.setField(source.native, struct.fields[fieldId], value),
      }),
    });
    for (const method of methods) {
      this.registerMethod(struct, method, services);
    }
  }

  private getField(native: unknown, field: HostField): Value | undefined {
    return native instanceof HostObject ? vmValueOf(field.type, native.fields[field.name]) : undefined;
  }

  private setField(native: unknown, field: HostField, value: Value): boolean {
    if (!(native instanceof HostObject)) return false;
    const given = jsValueOf(value, this.types);
    this.log.push(`set ${native.struct.name}.${field.name} = ${valueText(given)}`);
    if (field.readOnly) return false;
    const members = hostEnum(field.type)?.members;
    if (members) {
      // A host object holds the key of the member.
      const key = value.t === NativeType.Enum ? value.v : undefined;
      if (!members.some(([memberKey]) => memberKey === key)) return false;
      native.fields[field.name] = key;
      return true;
    }
    const nested = hostStruct(field.type);
    if (!nested) {
      native.fields[field.name] = given;
      return true;
    }
    if (!isStructValue(value) || (nested.hooked && !(value.native instanceof HostObject))) return false;
    native.fields[field.name] = nested.hooked ? value.native : hostState(nested, given);
    return true;
  }

  private paramTypeId(type: string): TypeId {
    const { names, isList } = paramType(type);
    const ids = names.map(typeIdOf);
    const one = ids.length === 1 ? ids[0] : this.types.getOrCreateUnionType(List.from(ids));
    return isList ? this.types.instantiate("List", List.from([one])) : one;
  }

  /**
   * What a host function that knows the struct types `names` reads of `value`: the
   * slots of the type the value is of, or of the first of them. With `testsType` a
   * value of a type that is none of them is `invalid`, also in a field.
   */
  private readStruct(names: readonly string[], value: Value | undefined, testsType: boolean): unknown {
    if (value === undefined || value.t === NativeType.Nil) return undefined;
    if (!isStructValue(value)) return "invalid";
    const own = names.find((name) => typeIdOf(name) === value.typeId);
    if (own === undefined && testsType) return "invalid";
    const read: Record<string, unknown> = {};
    hostStruct(own ?? names[0])!.fields.forEach(({ name, type }, fieldId) => {
      const held = value.v?.at(fieldId);
      read[name] = hostStruct(type) ? this.readStruct([type], held, testsType) : jsValueOf(held, this.types);
    });
    return read;
  }

  /** What `method` of `struct` gives for `args`, whose first is the receiver. */
  private resultOf(struct: HostStruct, method: HostMethod, args: ReadonlyList<Value>): Value {
    const [receiver, ...given] = args.toArray();
    const { uses } = method;
    switch (uses?.does) {
      case undefined:
        return vmValueOf(method.returns, method.result);
      case "read": {
        const testsType = uses.testsType === true;
        if (uses.receiver) return mkStringValue(valueText(this.readStruct([struct.name], receiver, testsType)));
        const parts = method.params.map(({ type }, i) => {
          const { names, isList } = paramType(type);
          const read = (value: Value | undefined): unknown => this.readStruct(names, value, testsType);
          const arg = given[i];
          return isList && arg?.t === NativeType.List ? arg.v.toArray().map(read) : read(arg);
        });
        return mkStringValue(parts.map(valueText).join(" "));
      }
      case "change": {
        const [arg] = given;
        const fieldId = hostStruct(method.params[0].type)!.fields.findIndex(({ name }) => name === uses.field);
        if (isStructValue(arg)) arg.v?.set(fieldId, mkNumberValue(CHANGED));
        return NIL_VALUE;
      }
      case "same":
        return mkNumberValue(given[0] === given[1] ? 1 : 0);
    }
  }

  private registerMethod(struct: HostStruct, method: HostMethod, services: BrainServices): void {
    const name = `${struct.name}.${method.name}`;
    const callDef = mkCallDef({ type: "bag", items: [] });
    const called = (args: ReadonlyList<Value>): void => {
      // The receiver is argument 0.
      const given = args.toArray().slice(1);
      this.log.push(`call ${name}(${given.map((arg) => valueText(jsValueOf(arg, this.types))).join(", ")})`);
    };
    const fn = method.async
      ? {
          exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>, handle: AsyncHandle): void => {
            called(args);
            this.waiting.push({ handle, value: this.resultOf(struct, method, args) });
          },
        }
      : {
          exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
            called(args);
            return this.resultOf(struct, method, args);
          },
        };
    services.runtime.functions.register(method.functionId, name, method.async === true, fn, callDef);
  }

  private registerEquality(services: BrainServices): void {
    const typeId = typeIdOf(ADDITION_STRUCT);
    const overload = (op: string, functionId: number, whenEqual: boolean): void => {
      const exec = (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
        const [a, b] = args.toArray().map((arg) => valueText(jsValueOf(arg, this.types)));
        return mkBooleanValue((a === b) === whenEqual);
      };
      services.edit.operatorOverloads.binary(op, typeId, typeId, CoreTypeIds.Boolean, functionId, { exec }, false);
    };
    overload(CoreOpId.EqualTo, EQUAL_FUNCTION_ID, true);
    overload(CoreOpId.NotEqualTo, NOT_EQUAL_FUNCTION_ID, false);
  }

  private registerText(services: BrainServices): void {
    const exec = (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value =>
      mkStringValue(valueText(jsValueOf(args.get(0), this.types)));
    services.shared.conversions.register({
      id: TEXT_FUNCTION_ID,
      fromType: typeIdOf(ADDITION_STRUCT),
      toType: CoreTypeIds.String,
      cost: 3,
      fn: { exec },
    });
  }
}

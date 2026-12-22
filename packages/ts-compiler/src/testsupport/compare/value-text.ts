import { types as nodeTypes } from "node:util";
import type { ITypeRegistry, StructTypeDef, Value } from "@wendoo/core/runtime";
import { bufferToHex, type EnumTypeDef, NativeType } from "@wendoo/core/runtime";
import { HostObject, hostState } from "./host.js";

/** A value with no text of its own beyond a word: a function, a promise, a buffer's bytes. */
class Opaque {
  constructor(readonly text: string) {}
}

/** Order of the names a text lists. */
function byName(a: readonly [string, string], b: readonly [string, string]): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

/**
 * The text two values are compared by. `value` is a JavaScript value: the one
 * the oracle gives, or `jsValueOf` a value of the VM.
 *
 * - `undefined`, `null` and not-a-number are all `nothing`.
 * - A number, minus zero included, and a boolean are as JavaScript writes them; a string is quoted.
 * - A list is its elements in order.
 * - A struct, a record and a map are their fields or entries sorted by name,
 *   without the ones that hold nothing. The type or class is not in the text.
 * - A function is `function` and a promise is `promise`, whichever it is.
 * - An object that holds itself is `cycle` where it recurs.
 */
export function valueText(value: unknown): string {
  return textOf(value, []);
}

function textOf(value: unknown, holders: readonly object[]): string {
  if (value === undefined || value === null || Number.isNaN(value)) return "nothing";
  if (value instanceof Opaque) return value.text;
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "function") return "function";
  if (typeof value !== "object") return Object.is(value, -0) ? "-0" : String(value);
  if (nodeTypes.isPromise(value)) return "promise";
  if (holders.includes(value)) return "cycle";
  const within = [...holders, value];
  if (Array.isArray(value)) {
    return `[${Array.from(value, (element) => textOf(element, within)).join(", ")}]`;
  }
  const entries: [unknown, unknown][] = nodeTypes.isMap(value) ? [...value.entries()] : Object.entries(value);
  const held = entries
    .map(([name, field]): [string, string] => [String(name), textOf(field, within)])
    .filter(([, text]) => text !== "nothing");
  return `{${held
    .sort(byName)
    .map(([name, text]) => `${name}: ${text}`)
    .join(", ")}}`;
}

/** The name user code gives an enum has its module before `::`; the name a host gives one has none. */
function isUserEnum(def: EnumTypeDef): boolean {
  return def.name.includes("::");
}

/**
 * The JavaScript value a value of the VM stands for, to be given to
 * `valueText`. `types` is the registry the program compiled against. A struct
 * and a map are plain objects, one object for one struct however often it is
 * held. An enum member is its value for an enum of user code, and its key for
 * an enum of the host, which user code sees as the union of its keys.
 */
export function jsValueOf(value: Value | undefined, types: ITypeRegistry): unknown {
  const seen = new Map<Value, unknown>();
  const convert = (v: Value | undefined): unknown => {
    if (v === undefined) return undefined;
    if (seen.has(v)) return seen.get(v);
    switch (v.t) {
      case NativeType.Unknown:
      case NativeType.Void:
      case NativeType.Nil:
        return undefined;
      case NativeType.Boolean:
      case NativeType.Number:
      case NativeType.String:
        return v.v;
      case NativeType.Enum: {
        const def = types.get(v.typeId) as EnumTypeDef | undefined;
        return def && isUserEnum(def) ? types.getEnumSymbol(v.typeId, v.v)?.value : v.v;
      }
      case NativeType.List: {
        const list: unknown[] = [];
        seen.set(v, list);
        v.v.forEach((element) => {
          list.push(convert(element));
        });
        return list;
      }
      case NativeType.Map: {
        const map = new Map<unknown, unknown>();
        seen.set(v, map);
        v.v.forEach((entry, key) => {
          map.set(key, convert(entry));
        });
        return map;
      }
      case NativeType.Struct: {
        if (v.native !== undefined) {
          return v.native instanceof HostObject ? hostState(v.native.struct, v.native) : new Opaque("host value");
        }
        const struct: Record<string, unknown> = {};
        seen.set(v, struct);
        (types.get(v.typeId) as StructTypeDef | undefined)?.fields.forEach((field) => {
          struct[field.name] = convert(v.v?.at(field.fieldIndex));
        });
        v.added?.forEach((field) => {
          struct[field.name] = convert(field.value);
        });
        return struct;
      }
      case NativeType.Function:
        return new Opaque("function");
      case NativeType.Buffer:
        return new Opaque(`buffer ${bufferToHex(v)}`);
      case "handle":
        return new Opaque("promise");
      case "err":
        return new Opaque("error");
    }
  };
  return convert(value);
}

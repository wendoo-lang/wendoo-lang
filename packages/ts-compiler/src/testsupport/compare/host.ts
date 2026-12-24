/**
 * The host the rows of a comparison run in, described once as data. Two
 * builders read the description: `RowHost` (`host-services.ts`) registers
 * it on the brain services a row compiles and runs against, and
 * `hostStandIn` gives the JavaScript values the oracle runs against.
 *
 * A HOOKED struct type has a field getter and a field setter: a read of a field
 * of a plain struct type gives a copy, and a store goes to the host object. Its
 * JavaScript stand-in is a plain object, whose fields are held by reference.
 *
 * A member of a host enum is written here as its key, and a host object holds
 * it so. A build is handed the enum value, and the oracle the member's value,
 * which is what the enum's declaration says to user code.
 */

/** One field of a host struct type. */
export interface HostField {
  name: string;
  /** `number`, or the name of a struct type or an enum of the host. */
  type: string;
  /** The number, or the key of the member, the field holds when a row starts. A struct field starts as its own type says, unless this gives other values of its fields. */
  start?: number | string | Readonly<Record<string, number>>;
  readOnly?: boolean;
}

/** One method of a host struct type. It gives the same result on every call. */
export interface HostMethod {
  name: string;
  /** Stable id of the host function behind the method. */
  functionId: number;
  params: readonly { name: string; type: "string" | "number" }[];
  /** `string`, `number`, `void`, or the name of an enum of the host. */
  returns: string;
  result?: string | number;
  async?: boolean;
}

/** One struct type of the host. The position of a field is its field id. */
export interface HostStruct {
  name: string;
  atomId: number;
  fields: readonly HostField[];
  methods?: readonly HostMethod[];
  hooked?: boolean;
  nominal?: boolean;
}

/** One enum of the host, its members as pairs of key and value. User code sees it as an enum of those members. */
export interface HostEnum {
  name: string;
  atomId: number;
  members: readonly (readonly [key: string, value: string | number])[];
}

const NUMBER_XY: readonly HostField[] = [
  { name: "x", type: "number", start: 1 },
  { name: "y", type: "number", start: 2 },
];

const FACING: HostField = { name: "facing", type: "HostVec", start: { x: 1, y: 0 }, readOnly: true };

/** The struct types, each after the ones its fields name. */
export const HOST_STRUCTS: readonly HostStruct[] = [
  { name: "HostVec", atomId: 1024, fields: NUMBER_XY },
  { name: "HostPin", atomId: 1025, nominal: true, fields: NUMBER_XY },
  { name: "HostFrame", atomId: 1027, fields: [{ name: "inner", type: "HostVec", start: { x: 3, y: 4 } }] },
  {
    name: "HostRO",
    atomId: 1031,
    fields: [
      { name: "a", type: "number", start: 5 },
      { name: "ro", type: "HostVec", readOnly: true },
      { name: "rn", type: "number", start: 6, readOnly: true },
    ],
  },
  { name: "HostTwin", atomId: 1030, hooked: true, fields: [{ name: "pos", type: "HostVec" }, FACING] },
  {
    name: "HostMover",
    atomId: 1026,
    hooked: true,
    fields: [
      { name: "id", type: "number", start: 7 },
      { name: "pos", type: "HostVec" },
      FACING,
      { name: "frame", type: "HostFrame" },
      { name: "twin", type: "HostTwin" },
      { name: "mode", type: "HX", start: "a" },
    ],
  },
  {
    name: "Widget",
    atomId: 1032,
    fields: [
      { name: "id", type: "number", start: 1 },
      { name: "mode", type: "HX", start: "a" },
      { name: "level", type: "HN", start: "b" },
    ],
    methods: [
      { name: "getValue", functionId: 6002, params: [{ name: "key", type: "string" }], returns: "number", result: 42 },
      { name: "getMode", functionId: 6004, params: [], returns: "HX", result: "b" },
      { name: "reset", functionId: 6003, params: [], returns: "void" },
      {
        name: "fetchData",
        functionId: 6001,
        params: [{ name: "url", type: "string" }],
        returns: "string",
        result: "host",
        async: true,
      },
    ],
  },
];

/** The enums: values that are the keys, values that are other keys, and values that are numbers. */
export const HOST_ENUMS: readonly HostEnum[] = [
  {
    name: "HK",
    atomId: 1050,
    members: [
      ["a", "a"],
      ["b", "b"],
      ["m", "m"],
    ],
  },
  {
    name: "HX",
    atomId: 1051,
    members: [
      ["a", "b"],
      ["b", "a"],
    ],
  },
  {
    name: "HN",
    atomId: 1052,
    members: [
      ["a", 0],
      ["b", 1],
    ],
  },
];

/**
 * What a row can add to the host. Each changes what other rows do, so none is
 * there unless a row names it: `equality` compares two `HostVec` by their
 * fields, and `text` converts a `HostVec` to a text. The JavaScript stand-ins
 * have neither.
 */
export type HostAddition = "equality" | "text";

/** The struct type `HostAddition` is about. */
export const ADDITION_STRUCT = "HostVec";

/** The host struct type `name`, or undefined when the host has none. */
export function hostStruct(name: string): HostStruct | undefined {
  return HOST_STRUCTS.find((struct) => struct.name === name);
}

/** The host enum `name`, or undefined when the host has none. */
export function hostEnum(name: string): HostEnum | undefined {
  return HOST_ENUMS.find((hostEnumType) => hostEnumType.name === name);
}

/** What user code sees of `held`, the key of a member where `type` is an enum of the host: the member's value. */
export function seenByUserCode(type: string, held: unknown): unknown {
  const member = hostEnum(type)?.members.find(([key]) => key === held);
  return member ? member[1] : held;
}

/** The host object behind a value of a hooked struct type. A field of a hooked struct type holds a `HostObject`, any other field a plain JavaScript value. */
export class HostObject {
  constructor(
    readonly struct: HostStruct,
    readonly fields: Record<string, unknown>
  ) {}
}

/** The fields of a struct of type `struct` when a row starts; `make` builds the value of each struct among them. */
function startFields(
  struct: HostStruct,
  make: (struct: HostStruct, fields: Record<string, unknown>) => unknown,
  start: Readonly<Record<string, unknown>> = {}
): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const field of struct.fields) {
    const nested = hostStruct(field.type);
    const value = start[field.name] ?? field.start;
    fields[field.name] = nested
      ? make(nested, startFields(nested, make, value as Readonly<Record<string, unknown>> | undefined))
      : value;
  }
  return fields;
}

/** A value of `struct` as a row starts with it on a build: a `HostObject` for a hooked type, a plain object for another. */
export function hostStart(struct: HostStruct): unknown {
  const make = (type: HostStruct, fields: Record<string, unknown>): unknown =>
    type.hooked ? new HostObject(type, fields) : fields;
  return make(struct, startFields(struct, make));
}

/** Answers a call of a host method of the stand-in with what the method gives. */
export type HostMethodAnswer = (method: HostMethod) => unknown;

/**
 * A value of `struct` as the oracle starts with it: a plain object of the same
 * values as `hostStart`. `answer` gives the result of each method call; a
 * method is no field of the object's state.
 */
export function hostStandIn(struct: HostStruct, answer: HostMethodAnswer): Record<string, unknown> {
  const make = (type: HostStruct, fields: Record<string, unknown>): Record<string, unknown> => {
    for (const field of type.fields) {
      fields[field.name] = seenByUserCode(field.type, fields[field.name]);
    }
    for (const method of type.methods ?? []) {
      Object.defineProperty(fields, method.name, { value: () => answer(method), writable: true, configurable: true });
    }
    return fields;
  };
  return make(struct, startFields(struct, make));
}

/**
 * The state of `value`, a `HostObject` or a plain object of type `struct`, as
 * nested plain objects of the fields the host declares. An enum member is the
 * value user code sees.
 */
export function hostState(struct: HostStruct, value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value;
  const isHostObject = value instanceof HostObject;
  const fields = (isHostObject ? value.fields : value) as Record<string, unknown>;
  const state: Record<string, unknown> = {};
  for (const field of struct.fields) {
    const nested = hostStruct(field.type);
    const held = fields[field.name];
    state[field.name] = nested ? hostState(nested, held) : isHostObject ? seenByUserCode(field.type, held) : held;
  }
  return state;
}

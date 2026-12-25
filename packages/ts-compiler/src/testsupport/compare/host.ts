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

/**
 * What a method does with the structs it is given.
 *
 * - `read`: gives the text of what it reads of each, separated by spaces. A
 *   build reads the slots of a value by the field ids of the type the parameter
 *   names, and gives `invalid` for a value of another type where `testsType` is set.
 *   With `receiver` it reads its receiver, by the type that declares the method.
 * - `change`: stores 99 into the field `field` of its argument.
 * - `same`: gives 1 when its two arguments are one object, and 0 otherwise.
 *
 * The stand-in finds every field by its name.
 */
export type HostUse =
  | { does: "read"; testsType?: true; receiver?: true }
  | { does: "change"; field: string }
  | { does: "same" };

/** One method of a host struct type. Without `uses` it gives the same result on every call. */
export interface HostMethod {
  name: string;
  /** Stable id of the host function behind the method. */
  functionId: number;
  /** The type of each is `string`, `number`, a struct type of the host, a list of one (`HostVec[]`), or a union of some (`HostVec | HostFrame`). */
  params: readonly { name: string; type: string }[];
  /** `string`, `number`, `void`, or the name of an enum of the host. */
  returns: string;
  result?: string | number;
  uses?: HostUse;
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

const VEC = { name: "v", type: "HostVec" };
const TWO_VECS = [VEC, { name: "w", type: "HostVec" }];
const FRAME = { name: "f", type: "HostFrame" };
const READS: HostUse = { does: "read" };
const TESTS: HostUse = { does: "read", testsType: true };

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
    name: "HostCarrier",
    atomId: 1035,
    hooked: true,
    fields: [
      { name: "id", type: "number", start: 7 },
      { name: "body", type: "HostTwin", readOnly: true },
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
  {
    name: "HostSpot",
    atomId: 1033,
    fields: NUMBER_XY,
    methods: [
      { name: "readSelfSlots", functionId: 6010, params: [], returns: "string", uses: { ...READS, receiver: true } },
      { name: "readSelf", functionId: 6011, params: [], returns: "string", uses: { ...TESTS, receiver: true } },
    ],
  },
  {
    name: "HostReader",
    atomId: 1034,
    fields: [{ name: "id", type: "number", start: 1 }],
    methods: [
      { name: "readSlots", functionId: 6020, params: [VEC], returns: "string", uses: READS },
      { name: "read", functionId: 6021, params: [VEC], returns: "string", uses: TESTS },
      { name: "readTwo", functionId: 6022, params: TWO_VECS, returns: "string", uses: TESTS },
      { name: "readAsync", functionId: 6023, params: [VEC], returns: "string", uses: TESTS, async: true },
      { name: "readFrameSlots", functionId: 6024, params: [FRAME], returns: "string", uses: READS },
      { name: "readFrame", functionId: 6025, params: [FRAME], returns: "string", uses: TESTS },
      {
        name: "readList",
        functionId: 6026,
        params: [{ name: "l", type: "HostVec[]" }],
        returns: "string",
        uses: TESTS,
      },
      {
        name: "readEither",
        functionId: 6027,
        params: [{ name: "e", type: "HostVec | HostFrame" }],
        returns: "string",
        uses: TESTS,
      },
      { name: "readWidget", functionId: 6028, params: [{ name: "w", type: "Widget" }], returns: "string", uses: TESTS },
      { name: "change", functionId: 6029, params: [VEC], returns: "void", uses: { does: "change", field: "y" } },
      { name: "same", functionId: 6030, params: TWO_VECS, returns: "number", uses: { does: "same" } },
    ],
  },
];

/** The number the use `change` stores. */
export const CHANGED = 99;

/** The parts of the type of a parameter: the types it names, and whether it is a list of them. */
export function paramType(type: string): { names: readonly string[]; isList: boolean } {
  const isList = type.endsWith("[]");
  return { names: (isList ? type.slice(0, -2) : type).split(" | "), isList };
}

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

/** A call of a host method of the stand-in: the method, the type that declares it, and the values it is given. */
export interface HostCall {
  method: HostMethod;
  struct: HostStruct;
  receiver: unknown;
  args: readonly unknown[];
}

/** Answers a call of a host method of the stand-in with what the method gives. */
export type HostMethodAnswer = (call: HostCall) => unknown;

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
      const value = function (this: unknown, ...args: unknown[]): unknown {
        return answer({ method, struct: type, receiver: this, args });
      };
      Object.defineProperty(fields, method.name, { value, writable: true, configurable: true });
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

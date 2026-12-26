/**
 * What the functions of a host get of a struct value user code hands to them:
 * the receiver and the arguments of a host method, the operands of a host
 * operator and of a host conversion, and a value stored to a field that has a
 * field setter.
 *
 * TypeScript is structurally typed, so a value of any struct type stands where
 * `HostVec` is written. A host function knows one type: it reads the slots of the
 * value by the field ids of its own type, or tests the value's type id and takes
 * any other type for invalid. User code therefore hands over a value of the
 * declared type: a struct of another type becomes a new value of it.
 *
 * The host here records what it reads of each struct it is given, as `x,y`. It is
 * run as each of two readers: `slot` reads the slots alone, and `strict` tests
 * the type id first and records `invalid` for another type. Every value the cases
 * hand over has `x` 5 and `y` 2, so each is meant to be recorded as `5,2`.
 *
 * - `HostVec` is `x:0, y:1`, and `HostFrame` holds a `HostVec` in `inner`.
 * - `HostKit` has the methods that take values; `HostBox` has the fields of
 *   `HostVec` and methods that read their receiver.
 * - `HostMover` is hooked: a store to its `pos`, `aim` or `frame` calls the field
 *   setter, recorded as `set 5,2`.
 * - `HostActor` is hooked, with the fields `x`, `y` and a read-only `id`.
 * - `HostEmpty` has no fields.
 * - `HostVec` has the operators `===`, `<`, `!`, text `+` struct, and a
 *   conversion to a text. A `HostBox` converts to a `HostVec`. `===` compares what the
 *   host reads, and `!==` every field the two values hold, added ones included.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List, type ReadonlyList } from "@wendoo/core";
import {
  type AsyncHandle,
  CoreOpId,
  CoreTypeIds,
  type ExecutionContext,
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
  type StructValue,
  type TypeId,
  type Value,
} from "@wendoo/core/runtime";
import { jsValueOf, valueText } from "../testsupport/compare/value-text.js";
import {
  compileEntry,
  mkUserSourceHost,
  runProgram,
  type UserSourceHost,
  type UserSourceOutcome,
} from "../testsupport/run-user-source.js";

type Reader = "slot" | "strict";
const READERS: readonly Reader[] = ["slot", "strict"];

const structId = (name: string): TypeId => mkTypeId(NativeType.Struct, name);
const kVec = structId("HostVec");
const kFrame = structId("HostFrame");
const kBox = structId("HostBox");
const kKit = structId("HostKit");
const kMover = structId("HostMover");
const kEmpty = structId("HostEmpty");
const kActor = structId("HostActor");

/** A host whose functions read structs as `reader` does, what they recorded, and the arguments of a run. */
interface ReadingHost {
  host: UserSourceHost;
  seen: string[];
  args: Value[];
  settle: () => boolean;
}

function mkReadingHost(reader: Reader): ReadingHost {
  const seen: string[] = [];
  let kept: Value | undefined;
  const waiting: { handle: AsyncHandle; value: Value }[] = [];

  const slot = (value: StructValue, index: number): string => {
    const field = value.v && index < value.v.size() ? value.v.get(index) : undefined;
    return field?.t === NativeType.Number ? String(field.v) : "-";
  };
  /** What a host function of `type` reads of `value`. */
  const read = (value: Value | undefined, type: TypeId = kVec): string => {
    if (value === undefined || value.t === NativeType.Nil) return "nothing";
    if (!isStructValue(value)) return "no struct";
    if (reader === "strict" && value.typeId !== type) return "invalid";
    return `${slot(value, 0)},${slot(value, 1)}`;
  };
  const readFrame = (value: Value | undefined): string => {
    if (value === undefined || !isStructValue(value) || (reader === "strict" && value.typeId !== kFrame)) {
      return "frame invalid";
    }
    return `frame ${read(value.v?.get(0))}`;
  };
  const say = (text: string): Value => {
    seen.push(text);
    return mkStringValue(text);
  };

  const vec = (): Value => mkClosedStructValue(kVec, List.from<Value>([mkNumberValue(5), mkNumberValue(2)]));

  const host = mkUserSourceHost((services) => {
    const { types, functions } = services.runtime;
    let functionId = 7000;
    const callDef = mkCallDef({ type: "bag", items: [] });

    interface Method {
      params: { name: string; typeId: TypeId; optional?: boolean }[];
      answer: (args: readonly Value[]) => Value;
      isAsync?: true;
    }
    const struct = (
      name: string,
      atomId: number,
      fields: readonly [name: string, typeId: TypeId, readOnly?: true][],
      methods: Record<string, Method> = {},
      hooks: Pick<Parameters<typeof types.addStructType>[1], "fieldGetter" | "fieldSetter"> = {}
    ): void => {
      types.addStructType(name, {
        atomId,
        fields: List.from(
          fields.map(([field, typeId, readOnly], fieldIndex) => ({ name: field, typeId, fieldIndex, readOnly }))
        ),
        methods: List.from(
          Object.entries(methods).map(([method, { params, isAsync }]) => ({
            name: method,
            params: List.from(params),
            returnTypeId: CoreTypeIds.String,
            isAsync,
          }))
        ),
        ...hooks,
      });
      for (const [method, { answer, isAsync }] of Object.entries(methods)) {
        const fn = isAsync
          ? {
              exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>, handle: AsyncHandle): void => {
                waiting.push({ handle, value: answer(args.toArray()) });
              },
            }
          : { exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => answer(args.toArray()) };
        functions.register(functionId++, `${name}.${method}`, isAsync === true, fn, callDef);
      }
    };

    const xy: [string, TypeId][] = [
      ["x", CoreTypeIds.Number],
      ["y", CoreTypeIds.Number],
    ];
    const v = { name: "v", typeId: kVec };
    struct("HostVec", 1100, xy);
    struct("HostFrame", 1101, [["inner", kVec]]);
    struct("HostEmpty", 1102, []);
    struct("HostBox", 1103, xy, {
      sum: { params: [], answer: ([self]) => say(read(self, kBox)) },
      plus: { params: [v], answer: ([self, a]) => say(`${read(self, kBox)} ${read(a)}`) },
    });
    struct("HostKit", 1104, [["id", CoreTypeIds.Number]], {
      take: { params: [v], answer: ([, a]) => say(read(a)) },
      takeOpt: { params: [{ ...v, optional: true }], answer: ([, a]) => say(read(a)) },
      takeNullable: {
        params: [{ name: "v", typeId: types.addNullableType(kVec) }],
        answer: ([, a]) => say(read(a)),
      },
      two: { params: [v, { name: "w", typeId: kVec }], answer: ([, a, b]) => say(`${read(a)} ${read(b)}`) },
      same: { params: [v, { name: "w", typeId: kVec }], answer: ([, a, b]) => say(a === b ? "one" : "two") },
      takeAsync: { params: [v], answer: ([, a]) => say(read(a)), isAsync: true },
      touch: {
        params: [v],
        answer: ([, a]) => {
          if (isStructValue(a)) a.v?.set(0, mkNumberValue(99));
          return say("touched");
        },
      },
      takeFrame: { params: [{ name: "f", typeId: kFrame }], answer: ([, f]) => say(readFrame(f)) },
      takeList: {
        params: [{ name: "l", typeId: types.instantiate("List", List.from([kVec])) }],
        answer: ([, l]) =>
          say(
            l.t === NativeType.List
              ? l.v
                  .toArray()
                  .map((element) => read(element))
                  .join(" ")
              : "no list"
          ),
      },
      takeEither: {
        params: [{ name: "e", typeId: types.getOrCreateUnionType(List.from([kVec, kBox])) }],
        answer: ([, a]) => say(read(a)),
      },
      takeAny: { params: [{ name: "a", typeId: CoreTypeIds.Any }], answer: ([, a]) => say(read(a)) },
      takeEmpty: {
        params: [{ name: "e", typeId: kEmpty }],
        answer: ([, a]) => say(isStructValue(a) ? `is HostEmpty: ${a.typeId === kEmpty}` : "no struct"),
      },
      keep: {
        params: [v],
        answer: ([, a]) => {
          kept = a;
          return say("kept");
        },
      },
      readKept: { params: [], answer: () => say(read(kept)) },
      takeMover: {
        params: [{ name: "m", typeId: kMover }],
        answer: ([, a]) => say(isStructValue(a) && a.native !== undefined ? "a host object" : "no host object"),
      },
    });
    struct(
      "HostMover",
      1105,
      [
        ["pos", kVec],
        ["aim", kVec],
        ["frame", kFrame],
        ["id", CoreTypeIds.Number, true],
      ],
      {},
      {
        fieldGetter: (source, index) => (source.native as Value[])[index],
        fieldSetter: (source, index, value) => {
          seen.push(`set ${index === 2 ? readFrame(value) : read(value)}`);
          (source.native as Value[])[index] = value;
          return true;
        },
      }
    );

    struct(
      "HostActor",
      1106,
      [...xy, ["id", CoreTypeIds.Number, true]],
      {},
      {
        fieldGetter: (source, index) => (source.native as Value[])[index],
        fieldSetter: (source, index, value) => {
          (source.native as Value[])[index] = value;
          return true;
        },
      }
    );

    const { operatorOverloads: operators } = services.edit;
    const compare = (sign: string, answer: (a: string, b: string) => boolean) => ({
      exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
        const [a, b] = [read(args.get(0)), read(args.get(1))];
        seen.push(`${a} ${sign} ${b}`);
        return mkBooleanValue(answer(a, b));
      },
    });
    operators.binary(
      CoreOpId.EqualTo,
      kVec,
      kVec,
      CoreTypeIds.Boolean,
      7100,
      compare("=", (a, b) => a === b),
      false
    );
    operators.binary(
      CoreOpId.LessThan,
      kVec,
      kVec,
      CoreTypeIds.Boolean,
      7101,
      compare("<", () => true),
      false
    );
    operators.binary(
      CoreOpId.Add,
      CoreTypeIds.String,
      kVec,
      CoreTypeIds.String,
      7102,
      {
        exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => say(`+ ${read(args.get(1))}`),
      },
      false
    );
    operators.binary(
      CoreOpId.NotEqualTo,
      kVec,
      kVec,
      CoreTypeIds.Boolean,
      7106,
      {
        exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
          const [a, b] = args.toArray().map((arg) => valueText(jsValueOf(arg, types)));
          return mkBooleanValue(a !== b);
        },
      },
      false
    );
    operators.unary(
      CoreOpId.Not,
      kVec,
      CoreTypeIds.Boolean,
      7103,
      {
        exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
          seen.push(`! ${read(args.get(0))}`);
          return mkBooleanValue(true);
        },
      },
      false
    );
    services.shared.conversions.register({
      id: 7105,
      fromType: kBox,
      toType: kVec,
      cost: 1,
      fn: {
        exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
          seen.push(`from box ${read(args.get(0), kBox)}`);
          return vec();
        },
      },
    });
    services.shared.conversions.register({
      id: 7104,
      fromType: kVec,
      toType: CoreTypeIds.String,
      cost: 1,
      fn: { exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => say(`text ${read(args.get(0))}`) },
    });
  });

  const frame = (): Value => mkClosedStructValue(kFrame, List.from([vec()]));
  return {
    host,
    seen,
    args: [
      vec(),
      frame(),
      mkClosedStructValue(kKit, List.from<Value>([mkNumberValue(1)])),
      mkNativeStructValue(kMover, [vec(), vec(), frame(), mkNumberValue(1)]),
      mkNativeStructValue(kActor, [mkNumberValue(5), mkNumberValue(2), mkNumberValue(7)]),
    ],
    settle: () => {
      const settled = waiting.splice(0);
      for (const { handle, value } of settled) handle.resolve(value);
      return settled.length > 0;
    },
  };
}

/** The module-level text of every case: the types of the values, and a function that makes each. */
const VALUES_SOURCE = `import {
  Sensor, StructType, param, type Context, type HostBox, type HostEmpty, type HostFrame, type HostKit, type HostMover,
  type HostActor, type HostVec, type StructOf,
} from "wendoo";
class Flipped { y = 2; x = 5; }
class Computed { y = 2; get x(): number { return 5; } }
interface Wide { z: number; y: number; x: number }
function literal(): HostVec { return { y: 2, x: 5 }; }
function flipped(): HostVec { return new Flipped(); }
function wide(): HostVec { const value: Wide = { z: 9, y: 2, x: 5 }; return value; }
function computed(): HostVec { const values: HostVec[] = [new Computed()]; return values[0]; }
`;

/** The expressions that give a value, by what the value is. */
const LITERAL = { name: "a literal under the type", make: "literal()" };
const OTHER_TYPES = [
  { name: "an instance of a class with the fields in another order", make: "flipped()" },
  { name: "an object with one more field, declared first", make: "wide()" },
  { name: "an instance of a class with a getter `x`", make: "computed()" },
];
const HOSTS_OWN = { name: "a value the host handed out", make: "args.v!" };
const OF_THE_TYPE = [LITERAL, HOSTS_OWN];
const VALUES = [LITERAL, ...OTHER_TYPES, HOSTS_OWN];

interface Case {
  body: string;
  above?: string;
  returns?: string;
  async?: true;
}

/** Compiles the sensor of `source`, runs it once against the host of `reader`, and returns how it ends and what the host recorded. */
function runToEnd(source: Case, reader: Reader): { outcome: UserSourceOutcome; seen: string[]; host: UserSourceHost } {
  const { host, seen, args, settle } = mkReadingHost(reader);
  const returns = source.returns ?? "string";
  const entry = compileEntry(
    {
      "entry.ts": `${VALUES_SOURCE}${source.above ?? ""}
export default Sensor({
  name: "row",
  args: [
    param("v", { type: "HostVec" }), param("f", { type: "HostFrame" }),
    param("k", { type: "HostKit" }), param("m", { type: "HostMover" }),
    param("a", { type: "HostActor" }),
  ],
  ${source.async ? "async " : ""}onExecute(
    ctx: Context, args: { v: HostVec | undefined; f: HostFrame | undefined; k: HostKit | undefined; m: HostMover | undefined; a: HostActor | undefined }
  ): ${source.async ? `Promise<${returns}>` : returns} { ${source.body} },
});
`,
    },
    host
  );
  assert.ok(entry.kind === "program", JSON.stringify(entry));
  assert.deepEqual(entry.diagnostics, []);
  return { outcome: runProgram(entry.program, { host, args, settle }), seen, host };
}

/** What the sensor of `source` gives, and what the host recorded (see `runToEnd`). */
function run(source: Case, reader: Reader): { gives: unknown; seen: string[] } {
  const { outcome, seen, host } = runToEnd(source, reader);
  assert.ok(outcome.kind === "value", JSON.stringify(outcome));
  return { gives: jsValueOf(outcome.value, host.services.runtime.types), seen };
}

/** What the host records of each site, `V` standing for the value in the body. */
const SITES: readonly (Case & { name: string; seen: string[] })[] = [
  { name: "the argument of a method", body: "return args.k!.take(V);", seen: ["5,2"] },
  { name: "an optional argument", body: "return args.k!.takeOpt(V);", seen: ["5,2"] },
  {
    name: "a value of type `T | undefined` as an optional argument",
    body: "const maybe = V as HostVec | undefined; return args.k!.takeOpt(maybe);",
    seen: ["5,2"],
  },
  { name: "the argument of a nullable parameter", body: "return args.k!.takeNullable(V);", seen: ["5,2"] },
  { name: "two arguments", body: "return args.k!.two(V, V);", seen: ["5,2 5,2"] },
  {
    name: "the argument of an asynchronous method",
    body: "return await args.k!.takeAsync(V);",
    async: true,
    seen: ["5,2"],
  },
  { name: "an argument held as `any`", body: "const a: any = V; return args.k!.take(a);", seen: ["5,2"] },
  { name: "a receiver", body: "const box = V as HostBox; return box.sum();", seen: ["5,2"] },
  {
    name: "a receiver and an argument",
    body: "const box = V as HostBox; return box.plus(V);",
    seen: ["5,2 5,2"],
  },
  { name: "both operands of `===`", body: `return \`\${V === V}\`;`, seen: ["5,2 = 5,2"] },
  {
    name: "the subject of a `switch`",
    body: "switch (V) { case literal(): return 'found'; default: return 'none'; }",
    seen: ["5,2 = 5,2"],
  },
  { name: "both operands of `<`", body: `return \`\${V < V}\`;`, seen: ["5,2 < 5,2"] },
  { name: "the operand of `!`", body: `return \`\${!V}\`;`, seen: ["! 5,2"] },
  { name: "the right operand of text `+`", body: "return 's' + V;", seen: ["+ 5,2"] },
  { name: "the right side of `+=` on a variable", body: "let s = 's'; s += V; return s;", seen: ["+ 5,2"] },
  {
    name: "the right side of `+=` on a field",
    above: "interface Holder { s: string }",
    body: "const o: Holder = { s: 's' }; o.s += V; return o.s;",
    seen: ["+ 5,2"],
  },
  {
    name: "the right side of `+=` on a field of `this`",
    above: "class Holder { s = 's'; add(v: HostVec): void { this.s += v; } }",
    body: "const o = new Holder(); o.add(V); return o.s;",
    seen: ["+ 5,2"],
  },
  {
    name: "the right side of `+=` on a static field",
    above: "class Holder { static s = 's'; }",
    body: "Holder.s += V; return Holder.s;",
    seen: ["+ 5,2"],
  },
  {
    name: "the right side of `+=` on a static accessor",
    above:
      "class Holder { static t = 's'; static get s(): string { return Holder.t; } static set s(v: string) { Holder.t = v; } }",
    body: "Holder.s += V; return Holder.s;",
    seen: ["+ 5,2"],
  },
  {
    name: "the right side of `+=` on a list element",
    body: "const l = ['s']; l[0] += V; return l[0];",
    seen: ["+ 5,2"],
  },
  {
    name: "an element and the argument of `indexOf`",
    body: `const l: HostVec[] = [V]; return \`\${l.indexOf(V)}\`;`,
    seen: ["5,2 = 5,2"],
  },
  {
    name: "an element and the argument of `lastIndexOf`",
    body: `const l: HostVec[] = [V]; return \`\${l.lastIndexOf(V)}\`;`,
    seen: ["5,2 = 5,2"],
  },
  {
    name: "an element and the argument of `includes`",
    body: `const l: HostVec[] = [V]; return \`\${l.includes(V)}\`;`,
    seen: ["5,2 = 5,2"],
  },
  { name: "the operand of a conversion in a template", body: `return \`\${V}\`;`, seen: ["text 5,2"] },
  { name: "the operand of a conversion of an operand", body: "return V + 's';", seen: ["text 5,2"] },
  { name: "a store to a hooked field", body: "args.m!.pos = V; return '';", seen: ["set 5,2"] },
  {
    name: "a store to a hooked field under a key with a name",
    body: "const key = 'pos'; args.m![key] = V; return '';",
    seen: ["set 5,2"],
  },
  {
    name: "a store to a hooked field whose name a class of the program has an accessor of",
    above: "class Other { get pos(): number { return 1; } set pos(n: number) {} }",
    body: "args.m!.pos = V; return '';",
    seen: ["set 5,2"],
  },
];

/** A class that declares a method of the name of each host method a case calls; its instances take no part. */
const SAME_NAMES = `class Other {
  take(n: number): number { return n; }
  sum(): number { return 1; }
  plus(n: number): number { return n; }
  takeAsync(): number { return 1; }
}
`;

describe("a host function gets a value of the type it declares", () => {
  for (const site of SITES) {
    for (const { name, make } of VALUES) {
      test(`${site.name}: ${name}`, () => {
        const source = { ...site, body: site.body.replace(/\bV\b/g, make) };
        for (const reader of READERS) {
          assert.deepEqual(run(source, reader).seen, site.seen, reader);
        }
      });
    }
  }
});

describe("a host method whose name a class of the program declares gets a value of the type it declares", () => {
  const names = [
    "the argument of a method",
    "the argument of an asynchronous method",
    "a receiver",
    "a receiver and an argument",
  ];
  for (const site of SITES.filter((candidate) => names.includes(candidate.name))) {
    for (const { name, make } of VALUES) {
      test(`${site.name}: ${name}`, () => {
        const source = { ...site, above: SAME_NAMES, body: site.body.replace(/\bV\b/g, make) };
        for (const reader of READERS) {
          assert.deepEqual(run(source, reader).seen, site.seen, reader);
        }
      });
    }
  }
});

describe("a value that is an instance of the declared type is handed over as itself", () => {
  for (const { name, make } of OF_THE_TYPE) {
    test(`${name}: the caller sees what the host changes in it`, () => {
      const source: Case = { returns: "number", body: `const v = ${make}; args.k!.touch(v); return v.x;` };
      assert.equal(run(source, "slot").gives, 99);
    });

    test(`${name}: given as two arguments, it arrives as one object`, () => {
      const source: Case = { body: `const v = ${make}; return args.k!.same(v, v);` };
      assert.equal(run(source, "slot").gives, "one");
    });
  }
});

describe("a value that is no struct is handed over as it is", () => {
  const cases = [
    {
      name: "nothing, as an argument",
      body: "return args.k!.take((undefined as HostVec | undefined) as HostVec);",
      seen: ["nothing"],
    },
    { name: "an optional argument left out", body: "return args.k!.takeOpt();", seen: ["nothing"] },
    { name: "a number behind `any`", body: "const a: any = 5; return args.k!.take(a);", seen: ["no struct"] },
  ];
  for (const { name, body, seen } of cases) {
    test(name, () => {
      for (const reader of READERS) assert.deepEqual(run({ body }, reader).seen, seen, reader);
    });
  }
});

describe("the new value a host function gets", () => {
  test("a field the original's class has a setter alone for holds nothing, as a read of it gives", () => {
    const source: Case = {
      above: "class SetOnly { y = 2; set x(v: number) { this.y = v; } }",
      body: "const a: HostVec = new SetOnly(); return args.k!.take(a);",
    };
    for (const reader of READERS) assert.deepEqual(run(source, reader).seen, ["-,2"], reader);
  });

  test("a host type without fields: a struct of another type arrives as a value of the type", () => {
    const source: Case = { body: "return args.k!.takeEmpty(flipped() as HostEmpty);" };
    assert.equal(run(source, "slot").gives, "is HostEmpty: true");
  });

  test("a later argument that changes an earlier one is seen in both", () => {
    const source: Case = {
      above: "function change(v: HostVec): HostVec { v.y = 9; return v; }",
      body: "const v = flipped(); return args.k!.two(v, change(v));",
    };
    for (const reader of READERS) assert.deepEqual(run(source, reader).seen, ["5,9 5,9"], reader);
  });
});

/** A getter `x` that fills a field of its object when it is first read. */
const FILLS = `class Fills {
  y = 2;
  held = 0;
  get x(): number { if (this.held === 0) this.held = 5; return this.held; }
}
function fills(): HostVec { const a: HostVec = new Fills(); return a; }
`;

/** A class whose accessors write down their order: `x` the digit 1, `y` the digit 2. */
const ORDERED = `class Ordered {
  order = 0;
  get y(): number { this.order = this.order * 10 + 2; return 2; }
  get x(): number { this.order = this.order * 10 + 1; return 5; }
}
`;

describe("the accessors a hand-over runs", () => {
  test("a getter that fills a field: the object equals itself under an equality of every field", () => {
    const source: Case = { above: FILLS, body: `const v = fills(); return \`\${v !== v} \${v !== v}\`;` };
    assert.equal(run(source, "slot").gives, "false false");
  });

  test("the fields the type declares are read in the order of the type, each once", () => {
    const source: Case = {
      above: ORDERED,
      returns: "number",
      body: "const o = new Ordered(); const a: HostVec = o; args.k!.take(a); return o.order;",
    };
    assert.equal(run(source, "slot").gives, 12);
  });
});

/**
 * The field count of a host type and how deep hand-overs nest are the author's and
 * the host's to choose, and the operand stack of a small VM is not: here it holds
 * 256 values, in at most 64 frames.
 *
 * `HostBig` has `fields` number fields. The last one is a getter in the class `Link`,
 * and hands the next of `depth` linked objects to the host before it gives 77.
 */
describe("a hand-over on a VM with a small operand stack", () => {
  const kBig = structId("HostBig");
  const runBig = (fields: number, depth: number): UserSourceOutcome => {
    const last = fields - 1;
    const names = Array.from({ length: fields }, (_, i) => `f${i}`);
    const host = mkUserSourceHost(({ runtime: { types, functions } }) => {
      types.addStructType("HostBig", {
        atomId: 1100,
        fields: List.from(names.map((name, fieldIndex) => ({ name, typeId: CoreTypeIds.Number, fieldIndex }))),
      });
      types.addStructType("HostKit", {
        atomId: 1101,
        fields: List.from([{ name: "id", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
        methods: List.from([
          {
            name: "readLast",
            params: List.from([{ name: "b", typeId: kBig }]),
            returnTypeId: CoreTypeIds.Number,
          },
        ]),
      });
      const exec = (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
        const big = args.get(1);
        return (isStructValue(big) && big.typeId === kBig && big.v?.get(last)) || NIL_VALUE;
      };
      functions.register(7000, "HostKit.readLast", false, { exec }, mkCallDef({ type: "bag", items: [] }));
    });
    const entry = compileEntry(
      {
        "entry.ts": `import { Sensor, param, type Context, type HostBig, type HostKit } from "wendoo";
class Link {
  kit: HostKit;
  next: Link | undefined;
  ${names
    .slice(0, last)
    .map((name, i) => `${name} = ${i};`)
    .join(" ")}
  constructor(kit: HostKit, next: Link | undefined) { this.kit = kit; this.next = next; }
  get f${last}(): number {
    if (this.next) { const next: HostBig = this.next; this.kit.readLast(next); }
    return 77;
  }
}
export default Sensor({ name: "row", args: [param("k", { type: "HostKit" })], onExecute(ctx: Context, args: { k: HostKit | undefined }): number {
  let link: Link | undefined = undefined;
  for (let i = 0; i < ${depth}; i++) link = new Link(args.k!, link);
  const first: HostBig = link!;
  return args.k!.readLast(first);
} });
`,
      },
      host
    );
    assert.ok(entry.kind === "program", JSON.stringify(entry));
    return runProgram(entry.program, {
      host,
      args: [mkClosedStructValue(kKit, List.from<Value>([mkNumberValue(1)]))],
      limits: { maxStackSize: 256, maxFrameDepth: 64 },
    });
  };

  const cases = [
    { fields: 130, depth: 1 },
    { fields: 200, depth: 1 },
    { fields: 254, depth: 1 },
    { fields: 12, depth: 25 },
    { fields: 40, depth: 8 },
  ];
  for (const { fields, depth } of cases) {
    test(`a type of ${fields} fields, ${depth} deep: the host reads the last field`, () => {
      assert.deepEqual(runBig(fields, depth), { kind: "value", value: mkNumberValue(77) });
    });
  }

  // The copy of the value's other fields takes one operand for each field the type declares, so a type with as
  // many fields as the stack holds values does not fit.
  test("limit: a type of 256 fields, 1 deep: the hand-over faults with a stack overflow", () => {
    const outcome = runBig(256, 1);
    assert.ok(outcome.kind === "fault", JSON.stringify(outcome));
    assert.match(outcome.message, /^StackOverflow:/);
  });
});

describe("a value the compiler does not take for one of the type", () => {
  const POS = `const Pos = StructType({ name: "pos", fields: { y: "number", x: "number" } });
type Pos = StructOf<typeof Pos>;
`;
  const cases: (Case & { name: string })[] = [
    { name: "a literal cast to another type", body: "return args.k!.take({ z: 9, y: 2, x: 5 } as Wide);" },
    { name: "the factory of another type", above: POS, body: "return args.k!.take(Pos({ y: 2, x: 5 }));" },
  ];
  for (const source of cases) {
    test(`${source.name}: the host gets a value of the type`, () => {
      for (const reader of READERS) assert.deepEqual(run(source, reader).seen, ["5,2"], reader);
    });
  }
});

describe("a store that is handed over leaves the original to user code", () => {
  test("the assignment gives the original", () => {
    const source: Case = {
      body: `const v: HostVec = (args.m!.pos = flipped()); return \`\${(v as unknown) instanceof Flipped}\`;`,
    };
    assert.deepEqual(run(source, "strict"), { gives: "true", seen: ["set 5,2"] });
  });

  test("a setter of a class gets the original", () => {
    const source: Case = {
      above: `class Holder {
  gotFlipped = false;
  set pos(v: HostVec) { this.gotFlipped = (v as unknown) instanceof Flipped; }
}
`,
      body: `const o = new Holder(); ((o as Holder | HostMover) as HostMover).pos = flipped(); return \`\${o.gotFlipped}\`;`,
    };
    assert.deepEqual(run(source, "strict"), { gives: "true", seen: [] });
  });
});

describe("an operator whose other operand a conversion of the host turns into the type", () => {
  for (const { name, make } of OTHER_TYPES) {
    test(`${name}: the operator gets it as a value of the type, on either side`, () => {
      const box = "const box = literal() as HostBox;";
      for (const reader of READERS) {
        const right: Case = { body: `${box} return \`\${${make} === box}\`;` };
        assert.deepEqual(run(right, reader), { gives: "true", seen: ["from box 5,2", "5,2 = 5,2"] }, reader);
        const left: Case = { body: `${box} return \`\${box === ${make}}\`;` };
        assert.deepEqual(run(left, reader), { gives: "true", seen: ["from box 5,2", "5,2 = 5,2"] }, reader);
      }
    });
  }
});

/**
 * A `HostActor` has an `x` and a `y`, so TypeScript takes it for a `HostVec` without
 * a cast. Its fields are behind a field getter, and its own slots hold nothing.
 */
describe("a value of a hooked host type handed over under a plain host type", () => {
  const cases: (Case & { name: string; seen: string[] })[] = [
    { name: "as an argument", body: "return args.k!.take(args.a!);", seen: ["5,2"] },
    {
      name: "as an argument, through a variable",
      body: "const v: HostVec = args.a!; return args.k!.take(v);",
      seen: ["5,2"],
    },
    { name: "as a receiver", body: "return ((args.a! as HostActor | HostBox) as HostBox).sum();", seen: ["5,2"] },
    { name: "as an operand", body: `const v: HostVec = args.a!; return \`\${v === literal()}\`;`, seen: ["5,2 = 5,2"] },
    { name: "in a store to a hooked field", body: "args.m!.pos = args.a!; return '';", seen: ["set 5,2"] },
  ];
  for (const source of cases) {
    test(`${source.name}: the host reads the fields the type declares`, () => {
      for (const reader of READERS) assert.deepEqual(run(source, reader).seen, source.seen, reader);
    });
  }

  test("under its own type it arrives as the host's object", () => {
    assert.equal(run({ body: "return args.k!.takeMover(args.m!);" }, "slot").gives, "a host object");
  });

  test("limit: the new value holds what the hooks gave at the hand-over", () => {
    const source: Case = {
      body: `args.k!.keep(args.a!); args.a!.x = 9; return \`\${args.a!.x} \${args.k!.readKept()}\`;`,
    };
    for (const reader of READERS) assert.equal(run(source, reader).gives, "9 5,2", reader);
  });

  test("limit: under a type that shares no field with it, the host gets a value whose fields hold nothing", () => {
    const source: Case = { body: "return args.k!.take((args.m! as HostMover | HostVec) as HostVec);" };
    for (const reader of READERS) assert.equal(run(source, reader).gives, "-,-", reader);
  });
});

/**
 * A field without a field setter is the struct's own storage. A store to it
 * keeps TypeScript's sharing: the field and the variable hold one object.
 */
describe("a store to a field of a plain host struct shares the value", () => {
  for (const { name, make } of VALUES) {
    test(`${name}: a change to the original is seen through the field`, () => {
      const source: Case = {
        returns: "number",
        body: `const v = ${make}; args.f!.inner = v; v.y = 9; return args.f!.inner.y;`,
      };
      assert.equal(run(source, "slot").gives, 9);
    });

    test(`${name}: a change through the field is seen in the original`, () => {
      const source: Case = {
        returns: "number",
        body: `const v = ${make}; args.f!.inner = v; args.f!.inner.y = 9; return v.y;`,
      };
      assert.equal(run(source, "slot").gives, 9);
    });
  }
});

/** What a host does not get as a value of its type, or not as the caller's own object. */
describe("limits of a value handed to a host", () => {
  test("a field of the type that a cast value lacks holds nothing", () => {
    const source: Case = {
      above: "class Half { x = 5; }",
      body: "return args.k!.take(new Half() as HostVec);",
    };
    for (const reader of READERS) assert.equal(run(source, reader).gives, "5,-", reader);
  });

  test("an accessor with an effect has it at each hand-over, also where the host reads no field", () => {
    const source: Case = {
      above: "class Counts { y = 2; reads = 0; get x(): number { this.reads += 1; return 5; } }",
      returns: "number",
      body: "const o = new Counts(); const a: HostVec = o; args.k!.keep(a); args.k!.same(a, a); return o.reads;",
    };
    assert.equal(run(source, "slot").gives, 3);
  });

  test("one object as both operands is read twice, so an accessor that counts its reads makes it differ from itself", () => {
    const source: Case = {
      above: "class Counts { y = 2; reads = 0; get x(): number { this.reads += 1; return this.reads; } }",
      body: `const a: HostVec = new Counts(); const v: HostVec = a; return \`\${v === v}\`;`,
    };
    for (const reader of READERS) {
      assert.deepEqual(run(source, reader), { gives: "false", seen: ["1,2 = 2,2"] }, reader);
    }
  });

  test("one object as both operands differs from itself when an accessor changes another field between the two reads", () => {
    const source: Case = {
      above: `class Counter { n = 0; }
class Later {
  y = 2;
  held = 0;
  counter = new Counter();
  get x(): number { this.counter.n += 1; if (this.counter.n === 2) this.held = 5; return 5; }
}
`,
      body: `const a: HostVec = new Later(); const v: HostVec = a; return \`\${v !== v}\`;`,
    };
    assert.equal(run(source, "slot").gives, "true");
  });

  test("a declared field an accessor changes after it was read keeps the value read", () => {
    const source: Case = {
      above: "class Changes { x = 5; get y(): number { this.x = 9; return 2; } }",
      body: `const o = new Changes(); const a: HostVec = o; args.k!.take(a); return \`\${o.x}\`;`,
    };
    for (const reader of READERS) assert.deepEqual(run(source, reader), { gives: "9", seen: ["5,2"] }, reader);
  });

  test("an accessor that hands its own object over under the type faults on the depth of calls", () => {
    const source: Case = {
      above: `class Shows {
  y = 2;
  kit: HostKit;
  constructor(kit: HostKit) { this.kit = kit; }
  get x(): number { const me: HostVec = this; this.kit.keep(me); return 5; }
}
`,
      returns: "number",
      body: "return new Shows(args.k!).x;",
    };
    const { outcome } = runToEnd(source, "slot");
    assert.ok(outcome.kind === "fault", JSON.stringify(outcome));
    assert.match(outcome.message, /^StackOverflow:/);
  });

  for (const { name, make } of OTHER_TYPES) {
    test(`${name}: the caller does not see what the host changes in its argument`, () => {
      const source: Case = { body: `const v = ${make}; args.k!.touch(v); return \`\${v.x},\${v.y}\`;` };
      assert.equal(run(source, "slot").gives, "5,2");
    });

    test(`${name}: given as two arguments, it arrives as two objects`, () => {
      const source: Case = { body: `const v = ${make}; return args.k!.same(v, v);` };
      assert.equal(run(source, "slot").gives, "two");
    });

    test(`${name}: held in a property of a literal, a field or a list element, it arrives as it is`, () => {
      const held: Case[] = [
        { body: `const f: HostFrame = { inner: ${make} }; return args.k!.takeFrame(f);` },
        { body: `args.f!.inner = ${make}; return args.k!.takeFrame(args.f!);` },
      ];
      for (const source of held) assert.deepEqual(run(source, "strict").seen, ["frame invalid"]);
      const list: Case = { body: `const l: HostVec[] = [${make}]; return args.k!.takeList(l);` };
      assert.deepEqual(run(list, "strict").seen, ["invalid"]);
    });

    test(`${name}: a parameter that names no one struct type gets it as it is`, () => {
      for (const method of ["takeEither", "takeAny"]) {
        assert.deepEqual(run({ body: `return args.k!.${method}(${make});` }, "strict").seen, ["invalid"], method);
      }
    });

    test(`${name}: stored to a hooked field under a key of several names, it arrives as it is`, () => {
      const source: Case = {
        above: "function key(): 'pos' | 'aim' { return 'pos'; }",
        body: `args.m![key()] = ${make}; return '';`,
      };
      assert.deepEqual(run(source, "strict").seen, ["set invalid"]);
    });

    test(`${name}: stored to a hooked field of an object typed as a union, it arrives as it is`, () => {
      const source: Case = {
        above: "class Holder { pos: HostVec = literal(); }",
        body: `const u = args.m! as HostMover | Holder; u.pos = ${make}; return '';`,
      };
      assert.deepEqual(run(source, "strict").seen, ["set invalid"]);
    });

    test(`${name}: stored to a hooked field of an object typed as an intersection, it arrives as it is`, () => {
      const source: Case = {
        body: `const m = args.m! as HostMover & { pos: HostVec }; m.pos = ${make}; return '';`,
      };
      assert.deepEqual(run(source, "strict").seen, ["set invalid"]);
    });

    test(`${name}: under a hooked type it stays a value with no host object behind it`, () => {
      const source: Case = { body: `return args.k!.takeMover((${make} as HostVec | HostMover) as HostMover);` };
      assert.equal(run(source, "slot").gives, "no host object");
    });
  }
});

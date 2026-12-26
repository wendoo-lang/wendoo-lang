/**
 * A System used as a value: each way its value is reached (`reach`) by each
 * operation on it (`operation`). The System is its state's fields and its methods,
 * each a function in a field of its name.
 *
 * `$S` in an operation stands for the expression that reaches the System. The
 * statements of an operation are the body of a function the tile calls, or of the
 * method `go` of the System. `after`, where an operation has one, is what the tile gives
 * after that call, in place of what it gives. `init` runs before the tile, so `count`
 * starts at 100.
 *
 * Each other family is about one thing that can mislead a use of a System: the type it
 * is declared under (`declaredUnder`), a use before its `init` has run (`beforeStart`),
 * an accessor of its state's class (`accessorOfState`), a state that is no struct
 * (`otherState`), another System (`twoSystems`), how the name of a method is written
 * (`quotedName`) or stored under (`storedUnderKey`), another value under its type
 * (`hostValue`), a copy (`copy`), and an interface that has the rest parameter of a
 * method at another position (`restPosition`).
 *
 * A System declared as a `Map` is left out under `?.()` and a literal key, where the
 * compiler refuses a method of any `Map`. A state that is nothing is left out, because
 * the oracle's stand-in needs an object to put the methods on.
 */
import type { Row } from "../row.js";

/** The members of the System an operation uses. */
const METHODS = `add(n: number): number { this.count += n; return this.count; },
  sum(n: number): number { return this.count + n; },
  plain(n: number): number { return n + 1; },
  sibling(n: number): number { return this.plain(n) * 10; },
  half(n: number, by = 2): number { return this.count + n * by; },
  rest(...ns: number[]): number { return this.count * 10 + ns.length; },
  head(n: number, ...ns: number[]): number { return (this.count + n) * 10 + ns.length; },`;

const TYPES = `type Fn = (n: number) => number;
interface Kept { count: number; fn: Fn }
interface Bare { fn: Fn }
interface Held {
  count: number; add(n: number): number; sum(n: number): number; plain(n: number): number; sibling(n: number): number;
  half(n: number, by?: number): number; rest(...ns: number[]): number; head(n: number, ...ns: number[]): number;
}`;

/** A way to reach the System: the expression, the statements before it, and where the statements that use it stand. */
interface Reach {
  expression: string;
  before?: string;
  /** The parameter of the function that holds the statements, given the System; it has none without this. */
  parameter?: string;
  /** The statements are the body of the method `go`, not of a function. */
  inside?: true;
}

const REACHES: Readonly<Record<string, Reach>> = {
  name: { expression: "Sys" },
  variable: { expression: "s", before: "const s = Sys;" },
  interface: { expression: "s", before: "const s: Held = Sys;" },
  parameter: { expression: "s", parameter: "s: typeof Sys" },
  result: { expression: "get()" },
  listElement: { expression: "xs[0]", before: "const xs: Held[] = [Sys];" },
  this: { expression: "this", inside: true },
  thisInVariable: { expression: "self", before: "const self = this;", inside: true },
};

const NEGATE = "(n: number): number => -n";

type Operation = string | { statements: string; after: string };

const OPERATIONS: Readonly<Record<string, Operation>> = {
  call: "return $S.add(3);",
  optionalCall: "return $S.add?.(3) ?? -1;",
  optionalObject: "return $S?.add(3) ?? -1;",
  literalKey: 'return $S["add"](3);',
  keyOfTwo: 'const key = "add" as "add" | "plain"; return $S[key](3);',
  keyOfTwoOther: 'const key = "plain" as "add" | "plain"; return $S[key](3);',

  bare: "const f = $S.plain; return f(3);",
  bareReadsThis: "const f = $S.sum; return f(3);",
  bareCallsThis: "const f = $S.sibling; return f(3);",
  bareStoresThis: "const f = $S.add; return f(3);",
  pattern: "const { plain } = $S; return plain(3);",

  inLiteral: "const p: Kept = { count: 7, fn: $S.add }; return p.fn(3) * 1000 + p.count * 10 + $S.count;",
  inLiteralWithout: "const p: Bare = { fn: $S.sum }; return p.fn(3);",

  storedThenHere: `$S.plain = ${NEGATE}; return $S.plain(3);`,
  storedThenName: { statements: `$S.plain = ${NEGATE}; return 0;`, after: "Sys.plain(3)" },
  storedThenSibling: `$S.plain = ${NEGATE}; return $S.sibling(3);`,

  fieldRead: "return $S.count;",
  fieldStore: { statements: "$S.count = 5; return 0;", after: "Sys.count" },
  fieldCompound: { statements: "$S.count += 5; return 0;", after: "Sys.count" },

  defaultLeftOut: "return $S.half(3);",
  defaultGiven: "return $S.half(3, 4);",
  restNone: "return $S.rest();",
  restSome: "return $S.rest(1, 2);",
  restSpread: "const ns = [4, 5, 6]; return $S.rest(1, ...ns);",
  headSpread: "const ns = [4, 5, 6]; return $S.head(1, ...ns);",
};

function rowOf(reach: string, operation: string): Row {
  const { expression, before = "", parameter, inside } = REACHES[reach];
  const written = OPERATIONS[operation];
  const { statements, after } = typeof written === "string" ? { statements: written, after: undefined } : written;
  const body = `${before} ${statements.replaceAll("$S", expression)}`;
  const system = `const Sys = System({
  name: "sys",
  state: { count: 1 },
  init(ctx: Context) { this.count = 100; },
  ${METHODS}
  ${inside ? `go(): number { ${body} },` : ""}
});
function get(): typeof Sys { return Sys; }`;
  const call = inside ? "Sys.go()" : `run(${parameter ? "Sys" : ""})`;
  return {
    title: `${reach} ${operation}`,
    items: { family: "use", reach, operation },
    above: `${TYPES}\n${system}${inside ? "" : `\nfunction run(${parameter ?? ""}): number { ${body} }`}`,
    body: after === undefined ? `return ${call};` : `${call}; return ${after};`,
  };
}

const uses = Object.keys(REACHES).flatMap((reach) =>
  Object.keys(OPERATIONS).map((operation) => rowOf(reach, operation))
);

/** The title of a row, the member of the interface, the method of the System and the call. */
const REST_POSITIONS: readonly [string, string, string, string][] = [
  [
    "restUnderSingles",
    "m(a: number, b: number): number",
    "m(...ns: number[]): number { return ns.length; }",
    "m(1, 2)",
  ],
  [
    "singlesUnderRest",
    "m(...ns: number[]): number",
    "m(a: number, b: number): number { return a * 10 + b; }",
    "m(1, 2)",
  ],
];

const restPosition = REST_POSITIONS.map(
  ([use, member, method, call]): Row => ({
    title: `restPosition ${use}`,
    items: { family: "restPosition", use },
    above: `interface Other { ${member} }\nconst Sys = System({ name: "sys", state: { count: 1 }, ${method} });`,
    body: `const s: Other = Sys; return s.${call};`,
  })
);

/** A row of a family whose rows are written out, named by the family and the item `use`. */
function written(family: string, use: string, above: string, body: string, more: Partial<Row> = {}): Row {
  return { title: `${family} ${use}`, items: { family, use }, above, body, ...more };
}

/** The ways a method of a System is reached by the System's name; `$M` is the method and `$A` its arguments. */
const BY_NAME: Readonly<Record<string, string>> = {
  call: "Sys.$M($A)",
  optionalObject: "Sys?.$M($A)",
  optionalCall: "Sys.$M?.($A)",
  literalKey: 'Sys["$M"]($A)',
  value: "[Sys.$M][0]($A)",
};

/** Each type a System is declared under, which has methods of its own; the System's methods; and a use of each, `$C` being the call. */
const DECLARED_TYPES: Readonly<
  Record<
    string,
    {
      system: string;
      uses: readonly (readonly [method: string, args: string, body: string])[];
      /** The spellings of `BY_NAME` left out. */
      without?: readonly string[];
    }
  >
> = {
  HostSpot: {
    system: `state: { x: 1, y: 2 },
  readSelfSlots(): string { return "mine"; },
  readSelf(): string { return "own"; },`,
    uses: [
      ["readSelfSlots", "", 'return $C === "mine" ? 1 : 0;'],
      ["readSelf", "", 'return $C === "own" ? 1 : 0;'],
    ],
  },
  Widget: {
    system: `state: { id: 1, mode: HX.a as HX, level: HN.b as HN },
  getValue(key: string): number { return 500 + key.length; },
  reset(): number { return 9; },
  getMode(): HX { return HX.a; },
  fetchData(url: string): Promise<string> { return (null as Promise<string> | null) as Promise<string>; },`,
    uses: [
      ["getValue", '"k"', "return $C ?? -1;"],
      ["reset", "", "return ($C as void | number) as number;"],
      ["getMode", "", "return $C === HX.a ? 1 : 0;"],
    ],
  },
  "Map<string, number>": {
    system: `state: { size: 4 },
  get(k: string): number | undefined { return 77; },
  set(k: string, v: number): never { return undefined as never; },
  has(k: string): boolean { return k === "a"; },
  delete(k: string): boolean { return true; },
  clear(): void {},
  keys(): string[] { const v: string[] = ["k"]; return v; },
  values(): number[] { const v: number[] = [8, 9]; return v; },
  forEach(f: (v: number, k: string) => void): void { f(1, "z"); },`,
    uses: [
      ["get", '"a"', "return $C ?? -1;"],
      ["has", '"a"', "return $C ? 1 : 0;"],
      ["values", "", "const v = $C; return v ? v.length : -1;"],
    ],
    without: ["optionalCall", "literalKey"],
  },
};

const declaredUnder = Object.entries(DECLARED_TYPES).flatMap(([type, { system, uses: methods, without = [] }]) =>
  methods.flatMap(([method, args, body]) =>
    Object.entries(BY_NAME)
      .filter(([spelling]) => !without.includes(spelling))
      .map(
        ([spelling, call]): Row => ({
          title: `declaredUnder ${type} ${method} ${spelling}`,
          items: { family: "declaredUnder", type, method, spelling },
          above: `const Sys: ${type} = System({ name: "sys", ${system} });`,
          body: body.replace("$C", call.replace("$M", method).replace("$A", args)),
        })
      )
  )
);

/** What the `init` of `First` does with `Second`, a System that starts after it. */
const BEFORE_START: Readonly<Record<string, string>> = {
  call: "return Second.plain(1);",
  optionalCall: "return Second.plain?.(1) ?? -1;",
  literalKey: 'return Second["plain"](1);',
  value: "const f = Second.plain; return f(1);",
  readsThis: "return Second.sum(1);",
  fieldRead: "return Second.count;",
  storeMethod: `Second.plain = ${NEGATE}; return 1;`,
  storeField: "Second.count = 5; return 1;",
};

// A class of the program that declares the method's name is another candidate of the call.
const beforeStart = Object.entries(BEFORE_START).flatMap(([use, statements]) =>
  Object.entries({ without: "", withMethod: "class Other { plain(n: number): number { return n + 900; } }\n" }).map(
    ([other, declared]): Row => ({
      title: `beforeStart ${use} ${other}`,
      items: { family: "beforeStart", use, other },
      above: `${declared}function reach(): number { ${statements} }
class Reacher { go(): number { return reach(); } }
const First = System({ name: "first", state: { seen: -1 }, init(ctx: Context) { this.seen = new Reacher().go(); } });
const Second = System({
  name: "second",
  state: { count: 7 },
  plain(n: number): number { return n + 1; },
  sum(n: number): number { return this.count + n; },
});`,
      body: "return First.seen;",
    })
  )
);

const ACCESSORS: Readonly<Record<string, string>> = {
  getter: "get tick(): number { return this.count * 2; }",
  setter: "set tick(v: number) { this.count = v; }",
  both: "get tick(): number { return this.count * 2; } set tick(v: number) { this.count = v; }",
};
const ACCESSOR_USES: Readonly<Record<string, string>> = {
  name: "return Sys.tick(1);",
  this: "return Sys.viaTick(1);",
  optionalCall: "return Sys.tick?.(1) ?? -1;",
  literalKey: 'return Sys["tick"](1);',
  value: 'const f = Sys.tick; return typeof f === "function" ? 1 : 0;',
  variable: "const s = Sys; return s.tick(1);",
  parameter: "return use(Sys);",
  keyOfTwo: 'const key = "tick" as "tick" | "viaTick"; return Sys[key](1);',
};
const accessorOfState = Object.entries(ACCESSORS).flatMap(([accessor, declared]) =>
  Object.entries(ACCESSOR_USES).map(
    ([use, body]): Row => ({
      title: `accessorOfState ${accessor} ${use}`,
      items: { family: "accessorOfState", accessor, use },
      above: `class State { count = 3; ${declared} }
const Sys = System({
  name: "sys",
  state: new State(),
  tick(n: number): number { return this.count + n; },
  viaTick(n: number): number { return this.tick(n) * 10; },
});
function use(s: typeof Sys): number { return s.tick(1); }`,
      body,
    })
  )
);

/** A System whose state is the value `make` of the type `type`, under a type with the field `count`. */
const stateOf = (make: string, type: string): string => `const Sys = System({
  name: "sys",
  state: (${make} as ${type} | { count: number }) as { count: number },
  plain(n: number): number { return n + 1; },
});`;
const MAP_STATE = stateOf('new Map<string, number>([["count", 3]])', "Map<string, number>");
const otherState = [
  written("otherState", "mapFieldRead", MAP_STATE, "return Sys.count ?? 5;"),
  written("otherState", "mapMethod", MAP_STATE, "return Sys.plain(1);"),
  written(
    "otherState",
    "functionMethod",
    stateOf("((n: number): number => n)", "((n: number) => number)"),
    "return Sys.plain(1);"
  ),
];

const TWO = `const One = System({ name: "one", state: { count: 1 }, tick(n: number): number { return this.count + n; }, plain(n: number): number { return n + 10; } });
const Two = System({ name: "two", state: { count: 2 }, tick(n: number): number { return this.count * 100 + n; }, plain(n: number): number { return n + 20; } });`;
const twoSystems = [
  written("twoSystems", "calls", TWO, "return One.tick(1) * 1000 + Two.tick(1);"),
  written("twoSystems", "values", TWO, "const f = One.plain; const g = Two.plain; return f(1) * 1000 + g(1);"),
  written("twoSystems", "held", TWO, "const s = One; const t = Two; return s.tick(1) * 1000 + t.tick(1);"),
  written("twoSystems", "swapped", TWO, "One.tick = Two.tick; return One.tick(1) * 1000 + Two.tick(1);"),
];

const QUOTED = `const Sys = System({
  name: "sys",
  state: { count: 1 },
  "add"(n: number): number { return this.count + n; },
  "plain"(n: number): number { return n + 5; },
  viaKey(n: number): number { return this["add"](n) * 10; },
});`;
const quotedName = [
  written("quotedName", "name", QUOTED, "return Sys.add(3);"),
  written("quotedName", "literalKey", QUOTED, 'return Sys["add"](3);'),
  written("quotedName", "literalKeyOfThis", QUOTED, "return Sys.viaKey(3);"),
  written("quotedName", "keyOfTwo", QUOTED, 'const key = "add" as "add" | "plain"; return Sys[key](3);'),
  written("quotedName", "keyOfTwoOther", QUOTED, 'const key = "plain" as "add" | "plain"; return Sys[key](3);'),
];

const STORED = `const Sys = System({
  name: "sys",
  state: { count: 1 },
  plain(n: number): number { return n + 1; },
  sibling(n: number): number { return this.plain(n) * 10; },
  replace(): void { this["plain"] = ${NEGATE}; },
});`;
const storedUnderKey = Object.entries({ name: `Sys["plain"] = ${NEGATE};`, this: "Sys.replace();" }).flatMap(
  ([from, store]) => [
    written("storedUnderKey", `${from}ThenName`, STORED, `${store} return Sys.plain(3);`),
    written("storedUnderKey", `${from}ThenSibling`, STORED, `${store} return Sys.sibling(3);`),
  ]
);

const HOST_LIKE = `const Sys = System({
  name: "sys",
  state: { id: 7 },
  getValue(key: string): number { return 40; },
  reset(): void {},
});`;
const hostValue = [
  written("hostValue", "field", HOST_LIKE, "const s: typeof Sys = args.w!; return s.id;", {
    hostValues: { w: "Widget" },
  }),
  written("hostValue", "method", HOST_LIKE, 'const s: typeof Sys = args.w!; return s.getValue("k");', {
    hostValues: { w: "Widget" },
  }),
];

const COPIED = `interface Named { count: number; add(n: number): number }
interface Unnamed { add(n: number): number }
const Sys = System({ name: "sys", state: { count: 100 }, add(n: number): number { this.count += n; return this.count; } });`;
const copy = ["Named", "Unnamed"].flatMap((type) => [
  written("copy", `spread${type}`, COPIED, `const s: ${type} = Sys; const c: ${type} = { ...s }; return c.add(1);`),
  written("copy", `rest${type}`, COPIED, `const s: ${type} = Sys; const { ...c } = s; return c.add(1);`),
]);

/** The rows of every family. */
export const rows: Row[] = [
  ...uses,
  ...restPosition,
  ...declaredUnder,
  ...beforeStart,
  ...accessorOfState,
  ...otherState,
  ...twoSystems,
  ...quotedName,
  ...storedUnderKey,
  ...hostValue,
  ...copy,
];

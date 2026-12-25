/**
 * The member `n` of a class instance is found on the value, whatever type the
 * value is held under. Struct types are structural, so the static type of a
 * receiver does not say of which class its value is an instance.
 *
 * - A getter or a setter `n` of the value's own class is the member.
 * - Otherwise the value's field `n` is.
 * - On a value that holds no field `n`, a call of `n` calls the method `n` of the
 *   value's own class, and a read gives it. A function stored in `n` of one object
 *   stands in place of the method.
 * - On a receiver that is nothing, a read and a call give nothing and run no
 *   member, and a store faults.
 *
 * The matrix cases are generated from fixed lists: values (`VALUES`), receivers
 * (`RECEIVERS`) and operations (`OPERATIONS`). The operations also run on `this`,
 * in a method of each class. The stores to `g` that TypeScript rejects
 * (`STORES_TO_G`) are left out where the type is the class with a getter alone. In
 * the matrix, `FAULT` is a store to a member with a getter alone, where
 * TypeScript's code throws. A case that ends in a value asserts the one
 * TypeScript's own emitted code gives, unless its `describe` says otherwise.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Op } from "@wendoo/core/runtime";
import { expectDiagnostic } from "../testsupport/diag-coverage.js";
import {
  compileUserSource,
  instructionsOf,
  runUserSources,
  type UserSourceOutcome,
} from "../testsupport/run-user-source.js";
import { LoweringDiagCode } from "./diag-codes.js";
import type { UserAuthoredProgram } from "./types.js";

/** Runs a sensor whose `onExecute` body is `body`; `above` precedes it and `modules` are the files it imports. */
function run(above: string, body: string, modules: Readonly<Record<string, string>> = {}): UserSourceOutcome {
  return runUserSources({
    ...modules,
    "entry.ts": `import { Sensor, StructType, type Context, type StructOf } from "wendoo";
${above}
export default Sensor({
  name: "class member",
  onExecute(ctx: Context): number {
    ${body}
  },
});
`,
  });
}

const FAULT = "fault";

function assertEnds(outcome: UserSourceOutcome, expected: number | typeof FAULT): void {
  if (expected === FAULT) {
    assert.equal(outcome.kind, "fault", JSON.stringify(outcome));
    return;
  }
  assert.equal(outcome.kind, "value", JSON.stringify(outcome));
  assert.equal((outcome as { value?: { v?: unknown } }).value?.v, expected);
}

function assertRefused(outcome: UserSourceOutcome, code: LoweringDiagCode): void {
  assert.equal(outcome.kind, "diagnostics", JSON.stringify(outcome));
  if (outcome.kind === "diagnostics") expectDiagnostic(outcome.diagnostics, code);
}

/** The members every value of the matrix has, as an interface, and what its receivers and operations use. */
const MEMBERS = `interface Pos { x: number; y: number }
interface All {
  a: number;
  b: number;
  g: number;
  p: Pos;
  m(n: number): number;
  r(...ns: number[]): number;
  d(n: number, k?: number): number;
}
interface Box { h: All }
let held: All;
let mk: "a" | "g" = "a";
function flip(): void { mk = "g"; }`;

/** The classes of the matrix; `go` is a method of each that runs `statements`. */
function classes(statements: string): string {
  const go = `go(): number { ${statements} }`;
  return `class K {
  a = 1; b = 2; q: Pos = { x: 1, y: 2 };
  get g(): number { return this.a + 10; }
  set g(v: number) { this.a = v; }
  get p(): Pos { return this.q; }
  m(n: number): number { return this.a * 10 + n; }
  r(...ns: number[]): number { return ns.length * 10 + this.a; }
  d(n: number, k = 50): number { return n + k + this.a; }
  ${go}
}
class K2 {
  a = 5; b = 6; q: Pos = { x: 1, y: 2 };
  get g(): number { return this.b + 20; }
  set g(v: number) { this.b = v; }
  get p(): Pos { return this.q; }
  m(n: number): number { return this.b * 100 + n; }
  r(...ns: number[]): number { return ns.length * 100 + this.a; }
  d(n: number, k = 50): number { return n * k; }
  ${go}
}
class RO {
  a = 7; b = 8; q: Pos = { x: 1, y: 2 };
  get g(): number { return this.a; }
  get p(): Pos { return this.q; }
  m(n: number): number { return this.a + n; }
  r(...ns: number[]): number { return ns.length + this.a; }
  d(n: number, k = 50): number { return n - k; }
  ${go}
}`;
}

interface HeldValue {
  readonly title: string;
  readonly make: string;
  /** The class the value is an instance of; absent for a plain object. */
  readonly className?: string;
}

const VALUES = {
  K: { title: "an instance of a class", make: "new K()", className: "K" },
  K2: { title: "an instance of a second class of the same shape", make: "new K2()", className: "K2" },
  RO: { title: "an instance of a class with a getter and no setter", make: "new RO()", className: "RO" },
  plain: { title: "a plain object", make: "plain()" },
} satisfies Record<string, HeldValue>;

const PLAIN = `function plain(): All {
  const o: All = {
    a: 1, b: 2, g: 40, p: { x: 1, y: 2 },
    m: (n: number): number => n + 400,
    r: (...ns: number[]): number => ns.length + 800,
    d: (n: number, k = 60): number => n + k,
  };
  return o;
}`;

/** What an operation gives on each value of `VALUES`. */
type Gives = Readonly<Record<keyof typeof VALUES, number | typeof FAULT>>;

/** What reads `o`, an expression that gives the object, in the statements of a function that returns a number. */
type Operation = readonly [write: (o: string) => string, gives: Gives];

const each = (value: number): Gives => ({ K: value, K2: value, RO: value, plain: value });
const READ: Gives = { K: 11, K2: 26, RO: 7, plain: 40 };
const STORED: Gives = { K: 72, K2: 57, RO: FAULT, plain: 12 };
const COMPOUND: Gives = { K: 122, K2: 77, RO: FAULT, plain: 12 };
const CALLED: Gives = { K: 13, K2: 603, RO: 10, plain: 403 };
const FLIP = 'mk = "a"; flip();';
const RUN_KEY = 'let k0: string = "g";';

const OPERATIONS = {
  read: [(o) => `return ${o}.g;`, READ],
  store: [(o) => `${o}.g = 7; return ${o}.a * 10 + ${o}.b;`, STORED],
  "store, then read": [(o) => `${o}.g = 7; return ${o}.g;`, { K: 17, K2: 27, RO: FAULT, plain: 7 }],
  "the result of a store": [(o) => `return (${o}.g = 7);`, { ...each(7), RO: FAULT }],
  "compound store": [(o) => `${o}.g += 1; return ${o}.a * 10 + ${o}.b;`, COMPOUND],
  call: [(o) => `return ${o}.m(3);`, CALLED],
  "a call of what a call gives": [(o) => `return ${o}.m(${o}.m(3));`, { K: 23, K2: 1203, RO: 17, plain: 803 }],
  "a call of a method with a rest parameter": [(o) => `return ${o}.r(4, 5);`, { K: 21, K2: 205, RO: 9, plain: 802 }],
  "a call that gives a rest parameter nothing": [(o) => `return ${o}.r();`, { K: 1, K2: 5, RO: 7, plain: 800 }],
  "a call that leaves out a parameter with a default": [
    (o) => `return ${o}.d(3);`,
    { K: 54, K2: 150, RO: -47, plain: 63 },
  ],
  "a call that gives a parameter with a default": [(o) => `return ${o}.d(3, 4);`, { K: 8, K2: 12, RO: -1, plain: 7 }],
  pattern: [(o) => `const { g } = ${o}; return g;`, READ],
  "pattern with a default, under another name": [(o) => `const { g: z = 9, a } = ${o}; return z - a + a;`, READ],
  "read with ?.": [(o) => `const v = now() < 0 ? undefined : ${o}; return v?.g ?? -1;`, READ],
  "call with ?.": [(o) => `const v = now() < 0 ? undefined : ${o}; return v?.m(3) ?? -1;`, CALLED],
  "call with ?.()": [(o) => `return ${o}.m?.(3) ?? -1;`, CALLED],
  "call of a callee in ( )": [(o) => `return (${o}.m)(3);`, CALLED],
  "call of a callee behind !": [(o) => `return ${o}.m!(3);`, CALLED],
  "call of a callee behind as": [(o) => `return (${o}.m as (n: number) => number)(3);`, CALLED],
  "read under a literal key": [(o) => `return ${o}["g"];`, READ],
  "store under a literal key": [(o) => `${o}["g"] = 7; return ${o}.a * 10 + ${o}.b;`, STORED],
  "call under a literal key": [(o) => `return ${o}["m"](3);`, CALLED],
  "call under a const key": [(o) => `const k = "m"; return ${o}[k](3);`, CALLED],
  "call under a key that is not certain": [(o) => `let k: "m" = "m"; return ${o}[k](3);`, CALLED],
  "read under a narrowed key": [(o) => `${FLIP} return ${o}[mk];`, READ],
  "store under a narrowed key": [(o) => `${FLIP} ${o}[mk] = 7; return ${o}.a * 10 + ${o}.b;`, STORED],
  "compound store under a narrowed key": [(o) => `${FLIP} ${o}[mk] += 1; return ${o}.a * 10 + ${o}.b;`, COMPOUND],
  "pattern under a narrowed key": [(o) => `${FLIP} const { [mk]: z } = ${o}; return z;`, READ],
  "read under a cast key": [(o) => `${RUN_KEY} return ${o}[k0 as "a"];`, READ],
  "store under a cast key": [(o) => `${RUN_KEY} ${o}[k0 as "a"] = 7; return ${o}.a * 10 + ${o}.b;`, STORED],
  "pattern under a cast key": [(o) => `${RUN_KEY} const { [k0 as "a"]: z } = ${o}; return z;`, READ],
  "read under a key of several names": [(o) => `${RUN_KEY} return ${o}[k0 as "a" | "g"];`, READ],
  "store under a key of several names": [
    (o) => `${RUN_KEY} ${o}[k0 as "a" | "g"] = 7; return ${o}.a * 10 + ${o}.b;`,
    STORED,
  ],
  "pattern under a key of several names": [(o) => `${RUN_KEY} const { [k0 as "a" | "g"]: z } = ${o}; return z;`, READ],
  "read through what a getter gives": [(o) => `return ${o}.p.x * 10 + ${o}.p.y;`, each(12)],
  "store through what a getter gives": [(o) => `${o}.p.x = 9; return ${o}.p.x * 10 + ${o}.p.y;`, each(92)],
  "compound store through what a getter gives": [(o) => `${o}.p.x += 4; return ${o}.p.x * 10 + ${o}.p.y;`, each(52)],
  "store through a key of several names": [
    (o) => `let k0: string = "p"; ${o}[k0 as "p"].x = 9; return ${o}.p.x * 10 + ${o}.p.y;`,
    each(92),
  ],
} satisfies Record<string, Operation>;

interface Receiver {
  readonly title: string;
  /** Module text and body that run `write` on `value`. */
  readonly within: (write: (o: string) => string, value: HeldValue) => readonly [above: string, body: string];
}

/** `const o` of type `type`, which `value` enters by a cast. */
const cast =
  (type: (value: HeldValue) => string): Receiver["within"] =>
  (write, value) => ["", `const o = ${value.make} as unknown as ${type(value)}; ${write("o")}`];

const RECEIVERS: readonly Receiver[] = [
  {
    title: "its own type",
    within: (write, value) => ["", `const o = ${value.make}; ${write("o")}`],
  },
  { title: "an interface", within: cast(() => "All") },
  { title: "a union of two classes", within: cast(() => "K | K2") },
  { title: "a class it is no instance of", within: cast(({ className }) => (className === "K" ? "K2" : "K")) },
  { title: "an intersection", within: cast(() => "All & { tag?: number }") },
  { title: "a mapped type", within: cast(() => "Pick<All, keyof All>") },
  {
    title: "a type parameter",
    within: (write, value) => [
      `function on<T extends All>(o: T): number { ${write("o")} }`,
      `return on(${value.make} as unknown as All);`,
    ],
  },
  {
    title: "an element of a list",
    within: (write, value) => ["", `const xs: All[] = [${value.make} as unknown as All]; ${write("xs[0]")}`],
  },
  {
    title: "a value of a map",
    within: (write, value) => [
      "",
      `const mp = new Map<string, All>(); mp.set("k", ${value.make} as unknown as All); ${write('mp.get("k")!')}`,
    ],
  },
  {
    title: "a field of a struct",
    within: (write, value) => ["", `const bx: Box = { h: ${value.make} as unknown as All }; ${write("bx.h")}`],
  },
  {
    title: "a module-level let",
    within: (write, value) => ["", `held = ${value.make} as unknown as All; ${write("held")}`],
  },
];

/** Operations that store to `g`, which TypeScript rejects on the type of a class with a getter alone. */
const STORES_TO_G = /\.g \+?= |"g"\] = /;

function assertOperation(
  { within }: Receiver,
  value: HeldValue,
  [write]: Operation,
  expected: number | typeof FAULT
): void {
  const [above, body] = within(write, value);
  const module = `${MEMBERS}\nfunction now(): number { return 0; }\n${classes("return 0;")}\n${PLAIN}\n${above}`;
  assertEnds(run(module, body), expected);
}

describe("a member of a value is found on the value, whatever the type it is held under", () => {
  for (const receiver of RECEIVERS) {
    for (const [key, value] of Object.entries(VALUES) as [keyof typeof VALUES, HeldValue][]) {
      describe(`${value.title}, under ${receiver.title}`, () => {
        for (const [operation, how] of Object.entries(OPERATIONS) as [string, Operation][]) {
          const expected = how[1][key];
          const isRejected = receiver.title === "its own type" && key === "RO" && STORES_TO_G.test(how[0]("o"));
          if (isRejected) continue;
          test(operation, () => assertOperation(receiver, value, how, expected));
        }
      });
    }
  }

  describe("this, in a method of the class", () => {
    for (const key of ["K", "K2", "RO"] as const) {
      for (const [operation, [write, gives]] of Object.entries(OPERATIONS) as [string, Operation][]) {
        const statements = write("this");
        if (key === "RO" && STORES_TO_G.test(statements)) continue;
        test(`${VALUES[key].title}: ${operation}`, () => {
          const others = classes("return 0;").replaceAll(`class ${key} {`, `class Other${key} {`);
          const own = classes(statements)
            .split(/^(?=class )/m)
            .find((text) => text.startsWith(`class ${key} {`));
          const above = `${MEMBERS}\nfunction now(): number { return 0; }\n${others}\n${own}`;
          assertEnds(run(above, `return new ${key}().go();`), gives[key]);
        });
      }
    }
  });
});

const PAIR = `interface HasG { g: number }
interface HasM { m(n: number): number }
class K { a = 1; b = 2; get g(): number { return this.a + 10; } set g(v: number) { this.a = v; } m(n: number): number { return this.a * 10 + n; } }
class K2 { a = 5; b = 6; get g(): number { return this.b + 20; } set g(v: number) { this.b = v; } m(n: number): number { return this.b * 100 + n; } }`;

describe("the object, the key, the arguments and the right side are evaluated once, in source order", () => {
  /** `note` appends its digit to `log.n`: 1 for the object, 2 for the key, 3 and 4 for what follows. */
  const ABOVE = `${PAIR}
interface Log { n: number }
interface Both { a: number; g: number; m(n: number): number; two(n: number, k: number): number }
class T { a = 1; get g(): number { return this.a + 10; } set g(v: number) { this.a = v; } m(n: number): number { return n; } two(n: number, k: number): number { return n * 10 + k; } }
function note<X>(log: Log, digit: number, value: X): X { log.n = log.n * 10 + digit; return value; }`;
  for (const type of ["T", "Both"]) {
    for (const [title, use, expected] of [
      ["a store", "note(log, 1, o).g = note(log, 3, 7); return log.n * 100 + o.g;", 1317],
      [
        "a store under a key",
        'note(log, 1, o)[note<"g">(log, 2, "g")] = note(log, 3, 7); return log.n * 100 + o.g;',
        12317,
      ],
      ["a compound store", "note(log, 1, o).g += note(log, 3, 7); return log.n * 100 + o.g;", 1328],
      [
        "a compound store under a key",
        'note(log, 1, o)[note<"g">(log, 2, "g")] += note(log, 3, 7); return log.n * 100 + o.g;',
        12328,
      ],
      ["the value of a store", "const z = (note(log, 1, o).g = note(log, 3, 7)); return log.n * 100 + z;", 1307],
      ["a read under a key", 'const z = note(log, 1, o)[note<"g">(log, 2, "g")]; return log.n * 100 + z;', 1211],
      ["a call", "const z = note(log, 1, o).two(note(log, 3, 5), note(log, 4, 6)); return log.n * 100 + z;", 13456],
      [
        "a call under a key",
        'const z = note(log, 1, o)[note<"two">(log, 2, "two")](note(log, 3, 5), note(log, 4, 6)); return log.n * 100 + z;',
        123456,
      ],
      ["a call with ?.()", "const z = note(log, 1, o).m?.(note(log, 3, 5)) ?? -1; return log.n * 100 + z;", 1305],
    ] as const) {
      test(`${title}, under ${type === "T" ? "the class" : "an interface"}`, () => {
        const body = `const log: Log = { n: 0 }; const o = new T() as unknown as ${type}; ${use}`;
        assertEnds(run(ABOVE, body), expected);
      });
    }
  }

  test("a call reads the function a field holds before it evaluates the arguments", () => {
    const above = "interface F { m: (n: number) => number } class D { m(n: number): number { return n * 2; } }";
    const body =
      "const o: F = { m: (n: number): number => n + 1 }; const swap = (): number => { o.m = (n: number): number => n + 50; return 3; }; return o.m(swap());";
    assertEnds(run(above, body), 4);
  });
});

/**
 * The arguments of a call are lowered for the signature the call sees, and the
 * method they reach is one of any class of the program. Each interface here
 * declares `m` with other parameters than some of the classes do.
 */
describe("a call passes a method the arguments its own parameters take", () => {
  const ABOVE = `interface One { m(n: number): number }
interface Two { m(n: number, k: number): number }
interface Opt { m(n: number, k?: number): number }
interface Rest { m(...ns: number[]): number }
interface OneRest { m(n: number, ...ns: number[]): number }
interface OptRest { m(n: number, k?: number, ...ns: number[]): number }
class None { m(): number { return 9; } }
class First { m(n: number): number { return n; } }
class Maybe { m(n: number, k?: number): number { return n * 10 + (k ?? 100); } }
class Default { m(n: number, k = 50): number { return n * 10 + k; } }
class All { m(...ns: number[]): number { return ns.length * 100 + (ns[ns.length - 1] ?? 0); } }
class Later { m(n: number, ...ns: number[]): number { return n * 1000 + ns.length * 100 + (ns[0] ?? 0); } }`;
  const receivers = ["None", "First", "Maybe", "Default", "All", "Later"];
  for (const [type, call, gives] of [
    ["One", "o.m(3)", [9, 3, 130, 80, 103, 3000]],
    ["Two", "o.m(3, 4)", [9, 3, 34, 34, 204, 3104]],
    ["Opt", "o.m(3)", [9, 3, 130, 80, 103, 3000]],
    ["Opt", "o.m(3, 5)", [9, 3, 35, 35, 205, 3105]],
    ["Rest", "o.m(3)", [9, 3, 130, 80, 103, 3000]],
    ["Rest", "o.m(3, 4, 5)", [9, 3, 34, 34, 305, 3204]],
    ["Rest", "o.m(...[6, 7])", [9, 6, 67, 67, 207, 6107]],
    ["OneRest", "o.m(3)", [9, 3, 130, 80, 103, 3000]],
    ["OneRest", "o.m(3, 4, 5)", [9, 3, 34, 34, 305, 3204]],
    ["OptRest", "o.m(3)", [9, 3, 130, 80, 103, 3000]],
    ["OptRest", "o.m(3, 4)", [9, 3, 34, 34, 204, 3104]],
    ["OptRest", "o.m(3, 4, 5)", [9, 3, 34, 34, 305, 3204]],
  ] as const) {
    receivers.forEach((name, i) => {
      test(`${call} under ${type}, on an instance of ${name}`, () =>
        assertEnds(run(ABOVE, `const o = new ${name}() as unknown as ${type}; return ${call};`), gives[i]));
    });
  }

  /** The interface has an optional parameter before its rest one, and the spread stands at or before it. */
  for (const [call, all, later] of [
    ["o.m(1, ...none)", 101, 1000],
    ["o.m(1, ...one)", 206, 1106],
    ["o.m(1, ...three)", 408, 1306],
    ["o.m(...one)", 106, 6000],
    ["o.m(...three)", 308, 6207],
    ["o.m(1, 2, ...none)", 202, 1102],
    ["o.m(1, 2, ...one)", 306, 1202],
  ] as const) {
    test(`${call}: a spread fills the parameters it reaches, and a method's rest list has no other`, () => {
      const lists = "const none: number[] = []; const one = [6]; const three = [6, 7, 8];";
      const type = call.startsWith("o.m(...") ? "Loose" : "OptRest";
      const above = `${ABOVE}\ninterface Loose { m(n?: number, k?: number, ...ns: number[]): number }`;
      const on = (name: string) =>
        run(above, `${lists} const o = new ${name}() as unknown as ${type}; return ${call};`);
      assertEnds(on("All"), all);
      assertEnds(on("Later"), later);
    });
  }

  test("a spread before an optional parameter of an overload", () => {
    const above = `class O { a = 1; m(n: number, k?: number, ...ns: number[]): number; m(...ns: number[]): number { return ns.length + this.a; } }`;
    assertEnds(run(above, "const es: number[] = []; const o = new O(); return o.m(1, ...es);"), 2);
  });

  test("a call that gives a rest parameter nothing", () => {
    const body =
      "const o = new All() as unknown as Rest; const p = new Later() as unknown as One; return o.m() + p.m(2);";
    assertEnds(run(ABOVE, body), 2000);
  });
});

describe("a function stored in a member, beside a method or an accessor of that name", () => {
  const REPLACE = "const k = new K(); const o = k as unknown as HasM; o.m = (n: number): number => n + 400;";
  for (const [title, call, expected] of [
    ["under the interface", "o.m(3)", 403],
    ["under the class", "k.m(3)", 403],
    ["with ?.()", "o.m?.(3) ?? -1", 403],
    ["under a key", 'o["m"](3)', 403],
    ["on another instance the method is called", "new K().m(3)", 13],
  ] as const) {
    test(title, () => assertEnds(run(PAIR, `${REPLACE} return ${call};`), expected));
  }

  test("a call on this", () => {
    const above = `interface HasH { h(): number } class C { h(): number { return 1; } go(): number { return this.h(); } }`;
    const body = "const c = new C(); (c as unknown as HasH).h = (): number => 5; return c.go() * 10 + new C().go();";
    assertEnds(run(above, body), 51);
  });

  test("a function stored where the class has a getter goes to the setter", () => {
    const above = `interface HasF { f: (n: number) => number }
class C { kept: (n: number) => number = (n: number): number => n; get f(): (n: number) => number { return next; } set f(v: (n: number) => number) { this.kept = v; } }
function next(n: number): number { return n + 1; }`;
    const body =
      "const c = new C(); const o = c as unknown as HasF; o.f = (n: number): number => n + 400; return o.f(3) * 1000 + c.kept(3);";
    assertEnds(run(above, body), 4403);
  });

  test("a field and a method of one name in two classes", () => {
    const above = `interface F { m(n: number): number } class A { m = (n: number): number => n + 1; } class B { m(n: number): number { return n * 2; } }`;
    const body = "const xs: F[] = [new A(), new B() as unknown as F]; return xs[0].m(3) * 10 + xs[1].m(3);";
    assertEnds(run(above, body), 46);
  });
});

/** `Get` has a getter `p` that gives a function, and `Has` a method `p`. */
describe("a getter that gives a function is called where the static type declares a method of the name", () => {
  const ABOVE = `class Get { a = 2; get p(): (n: number) => number { return (n: number): number => n + 200; } }
class Has { a = 3; p(n: number): number { return n + 300; } }`;
  for (const call of ["o.p(1)", "o.p?.(1)", 'o["p"](1)', "o?.p(1)", "(o.p)(1)"]) {
    for (const [title, above, body] of [
      ["assigned", "", `const o: Has = new Get(); return ${call} ?? -1;`],
      ["a parameter", `function on(o: Has): number { return ${call} ?? -1; }`, "return on(new Get());"],
      ["reassigned", "", `let o = new Has(); o = new Get(); return ${call} ?? -1;`],
      ["in a list", "", `const xs: Has[] = [new Has(), new Get()]; const o = xs[1]; return ${call} ?? -1;`],
      ["behind a cast", "", `const o = new Get() as unknown as Has; return ${call} ?? -1;`],
    ]) {
      test(`${call}, ${title}`, () => assertEnds(run(`${ABOVE}\n${above}`, body), 201));
    }
  }

  test("a third class with a getter, under a union of two classes with a method, by a literal key", () => {
    const above = `${ABOVE} class Also { p(n: number): number { return n + 400; } }`;
    assertEnds(run(above, 'const o = new Get() as unknown as Has | Also; return o["p"](1);'), 201);
  });
});

describe("a call in a callback, a loop and a parameter default", () => {
  const ABOVE = `${PAIR}
function both(): HasM[] { return [new K() as unknown as HasM, new K2() as unknown as HasM]; }`;
  for (const [title, body, expected] of [
    ["map", "const [p, q] = both().map((x: HasM) => x.m(3)); return p * 1000 + q;", 13603],
    ["forEach", "const at = { t: 0 }; both().forEach((x: HasM) => { at.t += x.m(3); }); return at.t;", 616],
    ["a loop", "const xs = both(); let t = 0; for (let i = 0; i < 4; i++) t += xs[i % 2].m(i); return t;", 1226],
    [
      "a parameter default",
      "const f = (x: HasM, n = x.m(3)): number => n; const [k, k2] = both(); return f(k) * 1000 + f(k2) + f(k, 1);",
      13604,
    ],
  ] as const) {
    test(title, () => assertEnds(run(ABOVE, body), expected));
  }
});

/**
 * An object literal, a spread copy and a rest copy are plain objects, also where
 * the type they are written under is a class.
 */
describe("a literal and a copy are no instance of a class", () => {
  const FIELDS = `${PAIR}\nclass F { a = 1; b = 2; }`;
  const LITERAL = "const o: K = { b: 2, a: 1, g: 99, m: (n: number): number => n + 100 };";
  for (const [title, body, expected] of [
    ["a literal of every member: a read", `${LITERAL} return o.g;`, 99],
    ["a literal of every member: a store", `${LITERAL} o.g = 7; return o.g * 100 + o.a * 10 + o.b;`, 712],
    ["a literal of every member: a compound store", `${LITERAL} o.g += 1; return o.g;`, 100],
    ["a literal of every member: a call", `${LITERAL} return o.m(3);`, 103],
    ["a literal of every member: its fields", `${LITERAL} return o.a * 10 + o.b;`, 12],
    ["a literal of every member: instanceof", `${LITERAL} return o instanceof K ? 1 : 0;`, 0],
    [
      "a literal with a method written as one",
      "const o: K = { a: 1, b: 2, g: 9, m(n: number): number { return n; } }; return o.m(3);",
      3,
    ],
    [
      "a literal of a class with fields alone: instanceof",
      "const o: F = { a: 1, b: 2 }; return o instanceof F ? 1 : 0;",
      0,
    ],
    [
      "a literal of a class with fields alone: its fields",
      "const o: F = { b: 2, a: 1 }; o.b += 5; return o.a * 10 + o.b;",
      17,
    ],
    ["a cast literal without the members", "const o = { a: 1, b: 2 } as K; return (o as unknown as HasG).g ?? -1;", -1],
    [
      "a cast literal without the members: instanceof",
      "const o = { a: 1, b: 2 } as K; return o instanceof K ? 1 : 0;",
      0,
    ],
    ["a literal with ?. on a method it leaves out", "const o = { a: 1, b: 2 } as K; return o.m?.(3) ?? -1;", -1],
    [
      "a literal in a list of a class",
      "const xs: F[] = [new F(), { a: 3, b: 4 }]; return xs.filter((x: F) => x instanceof F).length * 10 + xs[1].b;",
      14,
    ],
    [
      "a literal given to a parameter of a class",
      "const f = (o: F): number => (o instanceof F ? 1 : 0); return f({ a: 1, b: 2 }) * 10 + f(new F());",
      1,
    ],
    [
      "a spread copy",
      "const k = new K(); k.a = 4; const c = { ...k } as K; return ((c as unknown as HasG).g ?? -1) * 10 + c.a;",
      -6,
    ],
    ["a spread copy: instanceof", "const c: F = { ...new F() }; return c instanceof F ? 1 : 0;", 0],
    [
      "a spread copy with the members written after it",
      "const c: K = { ...new K(), g: 9, m: (n: number): number => n }; return c.g * 10 + c.m(3);",
      93,
    ],
    [
      "a rest copy of every field",
      "const { ...r } = new K(); return ((r as unknown as HasG).g ?? -1) * 100 + r.a * 10 + r.b;",
      -88,
    ],
    [
      "a rest copy: instanceof",
      "const { a, ...r } = new F(); return ((r as unknown) instanceof F ? 1 : 0) * 100 + a * 10 + r.b;",
      12,
    ],
    [
      "a rest copy beside a computed key",
      'let k0: string = "a"; const { [k0 as "a"]: z, ...r } = new K(); return ((r as unknown as HasG).g ?? -1) * 100 + z * 10 + (r as unknown as K).b;',
      -88,
    ],
    [
      "a rest copy beside a computed key, of an instance under an interface",
      'const o: { a: number; b: number } = new K(); let k0: string = "a"; const { [k0 as "a"]: z, ...r } = o; return ((r as unknown) instanceof K ? 100 : 0) + z * 10 + (r as unknown as K).b;',
      12,
    ],
    [
      "a method called on a rest copy with ?.()",
      "const { ...r } = new K(); return (r as unknown as HasM).m?.(3) ?? -1;",
      -1,
    ],
  ] as const) {
    test(title, () => assertEnds(run(FIELDS, body), expected));
  }

  /** A brain reads a field of a sensor's result by the field's id in the declared type, here the class. */
  test("a literal keeps the class's fields under the class's ids", () => {
    const source = `import { Sensor, type Context } from "wendoo";
class F { a = 1; b = 2; get g(): number { return 3; } }
export default Sensor({ name: "literal", onExecute(ctx: Context): F { return { g: 7, b: 6, a: 5 }; } });`;
    const outcome = runUserSources({ "entry.ts": source });
    assert.equal(outcome.kind, "value", JSON.stringify(outcome));
    const { value } = outcome as { value: { v: { get(id: number): { v: unknown } } } };
    assert.deepEqual([value.v.get(0).v, value.v.get(1).v], [5, 6]);
  });

  test("a literal of a generic class", () => {
    const above = "class Held<T> { v: T; constructor(v: T) { this.v = v; } get twice(): T { return this.v; } }";
    const body =
      "const o: Held<number> = { v: 4, twice: 7 }; const n = new Held<number>(5); return (o instanceof Held ? 1000 : 0) + o.twice * 100 + n.twice * 10 + o.v;";
    assertEnds(run(above, body), 754);
  });
});

/** Each module declares a class `K` of its own; the entry's holds 1 and the other's holds 5. */
describe("two classes of one name in two modules are two classes", () => {
  const OTHER = `export class K {
  static made = 7;
  static get count(): number { return 8; }
  static twice(n: number): number { return n * 2; }
  a: number;
  constructor(a: number) { this.a = a; }
  get g(): number { return this.a + 20; }
  set g(v: number) { this.a = v + 1; }
  m(n: number): number { return this.a * 100 + n; }
}
export interface Held { a: number; g: number; m(n: number): number }
export function mk(): K { return new K(5); }
export function isK(o: Held): number { return o instanceof K ? 1 : 0; }
export function read(o: Held): number { return o.g; }
export function call(o: Held): number { return o.m(3); }
export function readK(o: K): number { return o.g; }
export function statics(): number { return K.made * 100 + K.count * 10 + K.twice(3); }`;
  const ABOVE = `import { call, type Held, isK, mk, read, readK, statics } from "./other";
class K {
  static made = 1;
  static get count(): number { return 2; }
  static twice(n: number): number { return n * 3; }
  a = 1;
  get g(): number { return this.a + 10; }
  set g(v: number) { this.a = v; }
  m(n: number): number { return this.a * 10 + n; }
}`;
  for (const [title, body, expected] of [
    ["each is built by its own constructor", "return new K().a * 10 + mk().a;", 15],
    ["a getter read in the entry", "return new K().g * 100 + mk().g;", 1125],
    ["a method called in the entry", "return new K().m(3) * 1000 + mk().m(3);", 13503],
    ["a setter called in the entry", "const k = new K(); const o = mk(); k.g = 4; o.g = 4; return k.a * 10 + o.a;", 45],
    [
      "a getter read in the module",
      "return read(new K() as unknown as Held) * 100 + read(mk() as unknown as Held);",
      1125,
    ],
    [
      "a method called in the module",
      "return call(new K() as unknown as Held) * 1000 + call(mk() as unknown as Held);",
      13503,
    ],
    [
      "an instance of one under the type of the other",
      "const o = new K() as unknown as ReturnType<typeof mk>; return readK(o) * 100 + (mk() as unknown as K).g;",
      1125,
    ],
    [
      "instanceof in the entry",
      "return (new K() instanceof K ? 10 : 0) + ((mk() as unknown as K) instanceof K ? 1 : 0);",
      10,
    ],
    ["instanceof in the module", "return isK(new K() as unknown as Held) * 10 + isK(mk() as unknown as Held);", 1],
    ["static members in the entry", "return K.made * 100 + K.count * 10 + K.twice(3);", 129],
    ["static members in the module", "return statics();", 786],
  ] as const) {
    test(title, () => assertEnds(run(ABOVE, body, { "other.ts": OTHER }), expected));
  }

  test("a class imported under another name, beside one of its own name", () => {
    const above = 'import { K as Far } from "./other"; class K { a = 1; m(n: number): number { return n; } }';
    const body = "const far = new Far(6); return far.m(3) * 10 + new K().m(4) + Far.made;";
    assertEnds(run(above, body, { "other.ts": OTHER }), 6041);
  });
});

describe("a static and an instance accessor of one name in one class are two members", () => {
  for (const [title, members] of [
    ["the static one first", (s: string, i: string) => `${s} ${i}`],
    ["the instance one first", (s: string, i: string) => `${i} ${s}`],
  ] as const) {
    const statics = "static n = 40; static get g(): number { return K.n; } static set g(v: number) { K.n = v; }";
    const instance = "a = 1; get g(): number { return this.a + 10; } set g(v: number) { this.a = v; }";
    const above = `class K { ${members(statics, instance)} }`;
    test(`${title}: reads`, () => assertEnds(run(above, "return K.g * 100 + new K().g;"), 4011));
    test(`${title}: stores`, () =>
      assertEnds(run(above, "const o = new K(); K.g = 5; o.g = 6; K.g += 1; o.g += 1; return K.n * 100 + o.a;"), 617));
  }
});

/** TypeScript's own code throws on each of these receivers. */
describe("a receiver that is nothing runs no member", () => {
  const ABOVE = `${PAIR}
interface Log { n: number }
class C { a = 1; get g(): number { return 5; } set g(v: number) { this.a = v; } m(n: number): number { return 6; } }
interface Held { a: number; g: number; m(n: number): number }
function tick(log: Log): number { log.n += 1; return 3; }`;
  for (const type of ["C", "Held"]) {
    const NONE = `const log: Log = { n: 0 }; const none: ${type}[] = []; const o = none[0];`;
    test(`a read gives nothing, under ${type}`, () => assertEnds(run(ABOVE, `${NONE} return o.g ?? -1;`), -1));
    test(`a call gives nothing and evaluates no argument, under ${type}`, () =>
      assertEnds(run(ABOVE, `${NONE} const z = o.m(tick(log)) ?? -1; return z * 10 + log.n;`), -10));
    test(`a pattern gives nothing, under ${type}`, () =>
      assertEnds(run(ABOVE, `${NONE} const { g: z = 7 } = o; return z;`), 7));
    test(`a store faults, under ${type}`, () => assertEnds(run(ABOVE, `${NONE} o.g = 4; return 1;`), FAULT));
    test(`a compound store faults, under ${type}`, () => assertEnds(run(ABOVE, `${NONE} o.g += 4; return 1;`), FAULT));
  }
});

describe("this and new give an instance of a class", () => {
  test("a method calls another method and an accessor of its class on this", () => {
    const above = `${PAIR}
class C {
  a = 1;
  get g(): number { return this.a + 10; }
  set g(v: number) { this.a = v; }
  h(n: number): number { return n * 2; }
  m(n: number): number { this.g = n; this.g += 1; const { g } = this; return this.g * 1000 + g * 10 + this.h(n); }
}
interface Held { m(n: number): number }`;
    assertEnds(run(above, "const o = new C() as unknown as Held; return o.m(3);"), 24246);
  });

  test("this handed on under an interface", () => {
    const above = `${PAIR} function on(o: HasM): number { return o.m(4); }
class C { a = 3; m(n: number): number { return n * this.a; } go(): number { return on(this as unknown as HasM); } }`;
    assertEnds(run(above, "return new C().go();"), 12);
  });

  test("a method that returns this", () => {
    const above =
      "interface Chain { a: number; inc(): Chain } class C { a = 1; inc(): this { this.a += 1; return this; } }";
    assertEnds(run(above, "const o = new C() as unknown as Chain; return o.inc().inc().a;"), 3);
  });

  test("a member of new", () => {
    assertEnds(run(PAIR, "return new K().g * 1000 + new K2().m(3) + (new K2() as unknown as HasG).g;"), 11629);
  });

  test("this of a literal's method is refused, and is not taken for an instance of the class it is written under", () => {
    const body = "const o: K = { a: 1, b: 2, g: 9, m(n: number): number { return this.g; } }; return o.m(3);";
    assertRefused(run(PAIR, body), LoweringDiagCode.ThisOutsideClassContext);
  });
});

describe("++ and -- on an accessor of the static type's class reach the accessor of the value's class", () => {
  for (const [title, use, onK, onK2, onPlain] of [
    ["x++", "const z = o.g++;", 11 * 100 + 12 * 10 + 2, 26 * 100 + 5 * 10 + 27, 40 * 100 + 41],
    ["++x", "const z = ++o.g;", 12 * 100 + 12 * 10 + 2, 27 * 100 + 5 * 10 + 27, 41 * 100 + 41],
    ["x--", "const z = o.g--;", 11 * 100 + 10 * 10 + 2, 26 * 100 + 5 * 10 + 25, 40 * 100 + 39],
    ["--x", "const z = --o.g;", 10 * 100 + 10 * 10 + 2, 25 * 100 + 5 * 10 + 25, 39 * 100 + 39],
  ] as const) {
    test(`${title}, on an instance of the class`, () =>
      assertEnds(run(PAIR, `const o = new K(); ${use} return z * 100 + o.a * 10 + o.b;`), onK));
    test(`${title}, on an instance of another class`, () =>
      assertEnds(run(PAIR, `const o = new K2() as unknown as K; ${use} return z * 100 + o.a * 10 + o.b;`), onK2));
    test(`${title}, on a plain object`, () =>
      assertEnds(run(PAIR, `const l = { g: 40 }; const o = l as unknown as K; ${use} return z * 100 + l.g;`), onPlain));
  }
});

describe("a member with a setter alone", () => {
  const ABOVE = `class WO { a = 7; set g(v: number) { this.a = v; } }
interface HasG { a: number; g: number }`;
  const D = LoweringDiagCode;
  for (const [title, body, code] of [
    ["a read of a member with a setter alone", "const o = new WO(); return o.g;", D.PropertyNotOnStruct],
    ["a compound store to one", "const o = new WO(); o.g += 1; return 1;", D.CompoundAssignRequiresGetterAndSetter],
    ["a pattern that binds one", "const { g } = new WO(); return g;", D.PropertyNotOnStruct],
    [
      "a read of one under a key that is not certain",
      'const o = new WO(); let k: "g" = "g"; return o[k];',
      D.PropertyNotOnStruct,
    ],
    [
      "a pattern that binds one under a key that is not certain",
      'const o = new WO(); let k: "g" = "g"; const { [k]: z } = o; return z;',
      D.PropertyNotOnStruct,
    ],
  ] as const) {
    test(`${title}, on the class, is refused`, () => assertRefused(run(ABOVE, body), code));
  }

  test("under another type, a member with a setter alone reads as nothing, and its setter is called", () => {
    const body =
      "const w = new WO(); const o = w as unknown as HasG; const was = o.g ?? -1; o.g = 4; return was * 10 + w.a;";
    assertEnds(run(ABOVE, body), -6);
  });
});

/** A key with no name known at compile time finds an accessor, a field or a method by the name it holds. */
describe("a method under a key with no name known at compile time", () => {
  const ABOVE = `interface Held { m(n: number): number; h(n: number): number }
class C { m(n: number): number { return n; } h(n: number): number { return n + 1; } }
function pick(): "m" | "h" { return "h"; }`;
  test("a read gives the method", () => {
    assertEnds(run(ABOVE, "const o = new C(); const f = o[pick()]; return f(3);"), 4);
  });
  test("a call calls the method", () => {
    assertEnds(run(ABOVE, "const o = new C(); return o[pick()](3);"), 4);
  });
  test("a call with ?.() calls the method", () => {
    assertEnds(run(ABOVE, "const o = new C(); return o[pick()]?.(3) ?? -1;"), 4);
  });
  test("a store is refused", () => {
    const body = "const o = new C(); o[pick()] = (n: number): number => n; return 1;";
    assertRefused(run(ABOVE, body), LoweringDiagCode.ElementAccessAssignOnNonListType);
  });

  test("a call under an enum member that names a method calls the method", () => {
    const above = `${ABOVE} enum Name { M = "m" }`;
    assertEnds(run(above, "const o = new C() as unknown as Held; return o[Name.M](3);"), 3);
  });
});

describe("a call under a key of one literal type calls the method whose name the key holds", () => {
  const ABOVE = `interface Held { m(n: number): number; h(n: number): number }
class C { m(n: number): number { return n; } h(n: number): number { return n + 1; } }`;
  test("a call under a key narrowed to one method calls the method the key holds", () => {
    const above = `${ABOVE} let mk: "m" | "h" = "m"; function flip(): void { mk = "h"; }`;
    for (const type of ["C", "Held"]) {
      const body = `const o = new C() as unknown as ${type}; mk = "m"; flip(); return o[mk](3);`;
      assertEnds(run(above, body), 4);
    }
  });

  test("a call under a key cast to one method calls the method, or the function, the key holds", () => {
    const body = 'let k0: string = "h"; const o = new C(); return o[k0 as "m"](3);';
    assertEnds(run(ABOVE, body), 4);
    const plain =
      'let k0: string = "h"; const o: Held = { m: (n: number): number => n, h: (n: number): number => n + 9 }; return o[k0 as "m"](3);';
    assertEnds(run(ABOVE, plain), 12);
  });

  test("an enum variable behind a cast", () => {
    const above = `${ABOVE} enum Name { M = "m", H = "h" }`;
    for (const type of ["C", "Held"]) {
      const body = `const e: Name = Name.H; const o = new C() as unknown as ${type}; return o[e as unknown as "h"](3);`;
      assertEnds(run(above, body), 4);
    }
  });
});

/**
 * Limits of a call. A field that holds nothing and no field are the same to a
 * read, so a method set to nothing on one object is called all the same;
 * TypeScript's own code gives nothing for `?.()` and throws for the plain call. A
 * function held in a field, or given by a getter, gets the arguments as they are
 * gathered for the signature the call sees; TypeScript's own code gives 503.
 */
describe("limits of a call that reaches a function no method is, or a field set to nothing", () => {
  test("a method set to nothing on one object is called", () => {
    const above = `${PAIR} interface Opt { m?: (n: number) => number } function off(o: Opt): void { o.m = undefined; }`;
    for (const call of ["o.m?.(3) ?? -1", "o.m!(3)"]) {
      assertEnds(run(above, `const o = new K() as unknown as Opt; off(o); return ${call};`), 13);
    }
  });

  for (const [title, member] of [
    ["held in a field", "m: (n: number) => number = (n: number): number => n + 500;"],
    ["a getter gives", "get m(): (n: number) => number { return (n: number): number => n + 500; }"],
  ]) {
    test(`a function ${title}, with no rest parameter, under a class whose method has one, gets the list`, () => {
      const above = `class A { m(...ns: number[]): number { return ns.length; } }
class B { ${member} }
function on(o: A): number { return o.m(3) ?? -1; }`;
      for (const call of ["o.m(3)", "o.m?.(3)", 'o["m"](3)']) {
        assertEnds(run(above, `const o: A = new B(); return ${call} ?? -1;`), -1);
      }
      assertEnds(run(above, "return on(new B());"), -1);
    });
  }
});

/** Each program has a class `K` that is not exported, and one that is found under the same name. */
describe("a class its module does not export is refused", () => {
  const OWN = "class K { a = 1; b = 2; } export function f(): number { const k = new K(); return k.b; }";
  for (const [title, above, modules] of [
    ["beside a class of the entry of its name", 'import { f } from "./m"; class K { a = 1; b = 2; }', {}],
    [
      "beside a class of another module of its name",
      'import { f } from "./m"; import { K } from "./k";',
      { "k.ts": "export class K { a = 1; b = 2; }" },
    ],
  ] as const) {
    test(title, () => {
      const outcome = run(above, "const k = new K(); return f() + k.a;", { ...modules, "m.ts": OWN });
      assertRefused(outcome, LoweringDiagCode.NewExpressionUnknownClass);
    });
  }
});

/**
 * The code a site emits. The value is tested against each class that declares the
 * member, the class of the static type first, and not at all where no class
 * declares it or the value is certain to be an instance: `new K()` written as the
 * receiver, where no constructor of `K` returns a value, and `this` in a
 * constructor, an accessor or a field initializer.
 */
describe("the tests of the value's class a site emits", () => {
  function compile(above: string, body: string): UserAuthoredProgram {
    const source = `import { Sensor, type Context } from "wendoo";
${above}
export default Sensor({ name: "structure", onExecute(ctx: Context): number { ${body} } });`;
    const compiled = compileUserSource(source).results.get("entry.ts");
    assert.deepEqual(compiled?.diagnostics, []);
    assert.ok(compiled?.program);
    return compiled.program;
  }

  function codeOf(program: UserAuthoredProgram, name: string) {
    const fn = program.functions.toArray().find((f) => f.name === name);
    assert.ok(fn, name);
    return fn.code.toArray();
  }

  const testsIn = (program: UserAuthoredProgram, name: string): number =>
    codeOf(program, name).filter((instr) => instr.op === Op.INSTANCE_OF).length;

  /** `count` classes that each declare the members of \`Mine\`. */
  const others = (count: number): string =>
    Array.from(
      { length: count },
      (_, i) =>
        `class Other${i} { a = ${i}; get g(): number { return this.a; } set g(v: number) { this.a = v; } m(n: number): number { return n; } }`
    ).join("\n");
  const MINE =
    "class Mine { a = 1; get g(): number { return this.a; } set g(v: number) { this.a = v; } m(n: number): number { return n + this.a; } own(): number { this.g = 2; this.g += 1; return this.g + this.m(1); } }";

  test("a site whose names no class declares is the code it is in a program with no class", () => {
    const use = `interface In { y: number }
interface P { x: number; f: (n: number) => number; in: In }
function use(o: P): number { o.x = 2; o.x += 1; o["x"] = 3; o.in.y = 4; const { x } = o; return x + o.x + o.f(1) + (o.f?.(2) ?? 0) + o.in.y; }`;
    const body = "return use({ x: 1, f: (n: number): number => n, in: { y: 1 } });";
    const [alone, beside] = [compile(use, body), compile(`${use}\n${others(3)}`, body)];
    assert.deepEqual(codeOf(beside, "use"), codeOf(alone, "use"));
    assert.equal(testsIn(beside, "use"), 0);
  });

  test("this in a constructor, an accessor and a field initializer, and new as the receiver, are not tested", () => {
    const above = `${others(3)}
class Sure {
  a = 1; b = this.g + this.m(1);
  constructor() { this.g = 2; this.g += 1; this.a = this.g + this.m(1); }
  get g(): number { return this.a; }
  set g(v: number) { this.a = v; }
  get h(): number { this.g = 4; return this.g + this.m(1); }
  set h(v: number) { this.g = v; this.a = this.g + this.m(1); }
  m(n: number): number { return n; }
}
function fresh(): number { new Sure().g = 3; return new Sure().g + new Sure().m(1); }`;
    const program = compile(above, "const o = new Sure(); o.h = 2; return fresh() + o.h;");
    const own = program.functions
      .toArray()
      .map(({ name }) => name ?? "")
      .filter((name) => name.startsWith("Sure") && name !== "Sure.m");
    assert.ok(own.length >= 5, JSON.stringify(own));
    for (const name of [...own, "fresh"]) assert.equal(testsIn(program, name), 0, name);
  });

  /** A method can be called with another object, or nothing, as `this`. The class of the method is tested first. */
  test("this in a method is tested, and beside 30 classes runs as many instructions on its own object as beside none", () => {
    const body = "return new Mine().own();";
    const [alone, beside] = [0, 30].map((count) => compile(`${others(count)}\n${MINE}`, body));
    assert.ok(testsIn(alone, "Mine.own") > 0);
    assert.equal(instructionsOf(beside), instructionsOf(alone));
  });

  test("a read, a store and a call under an interface test each class that declares the member once", () => {
    const above = `${others(3)}
interface Held { g: number; m(n: number): number }
function read(o: Held): number { return o.g; }
function store(o: Held): void { o.g = 1; }
function call(o: Held): number { return o.m(1); }`;
    const program = compile(above, "const o = new Other0() as unknown as Held; store(o); return read(o) + call(o);");
    assert.deepEqual(
      ["read", "store", "call"].map((name) => testsIn(program, name)),
      [3, 3, 3]
    );
  });

  for (const [title, use] of [
    ["a read", "return o.g;"],
    ["a store", "o.g = 3; return 1;"],
    ["a call", "return o.m(1);"],
    ["a call with ?.()", "return o.m?.(1) ?? 0;"],
    ["a pattern", "const { g } = o; return g;"],
  ]) {
    test(`${title} on a receiver typed by its own class runs as many instructions beside 30 classes as beside none`, () => {
      const used = [0, 30].map((count) => {
        const above = `${others(count)}\n${MINE}\nfunction use(o: Mine): number { ${use} }`;
        return instructionsOf(compile(above, "return use(new Mine());"));
      });
      assert.equal(used[1], used[0]);
    });
  }
});

/** The kinds of declaration that name a type a class instance can be held under, and where the declarations stand. */
describe("an instance held under each kind of declared type, declared above and below the use and in other modules", () => {
  const CLASS = `class K { a = 1; b = 2; get g(): number { return this.a + 10; } set g(v: number) { this.a = v; } m(n: number): number { return this.a * 10 + n; } }`;
  const USE = "o.g = 4; return o.g * 100 + o.m(3);";
  for (const [title, type] of [
    ["an interface", "interface Held { g: number; m(n: number): number }"],
    ["a type alias", "type Held = { g: number; m(n: number): number };"],
    ["an alias of an intersection", "type Held = { g: number } & { m(n: number): number };"],
    ["a generic interface", "interface Of<T> { g: T; m(n: T): T } type Held = Of<number>;"],
  ] as const) {
    const use = `function on(o: Held): number { ${USE} }`;
    const body = "return on(new K() as unknown as Held);";
    test(`${title}, declared above the use`, () => assertEnds(run(`${CLASS}\n${type}\n${use}`, body), 1443));
    test(`${title}, declared below the use`, () => assertEnds(run(`${use}\n${type}\n${CLASS}`, body), 1443));
    test(`${title}, with the class in a module the use imports`, () => {
      const above = `import { K } from "./k"; ${type}\n${use}`;
      assertEnds(run(above, body, { "k.ts": `export ${CLASS}` }), 1443);
    });
    test(`${title}, with the use in a module that does not import the class`, () => {
      const modules = {
        "k.ts": `export ${CLASS}`,
        "use.ts": `export ${type.replace(" type Held", " export type Held")}\nexport ${use}`,
      };
      const above = 'import { type Held, on } from "./use"; import { K } from "./k";';
      assertEnds(run(above, body, modules), 1443);
    });
    test(`${title}, with the class in the entry and the use in a module`, () => {
      const modules = { "use.ts": `export ${type.replace(" type Held", " export type Held")}\nexport ${use}` };
      assertEnds(run(`import { type Held, on } from "./use"; ${CLASS}`, body, modules), 1443);
    });
  }

  for (const [title, type, access] of [
    ["an optional receiver", "K | undefined", "o?"],
    ["a nullable receiver", "K | null", "o?"],
    ["an optional receiver of a union of classes", "K | K2 | undefined", "o?"],
  ] as const) {
    test(title, () => {
      const above = `${PAIR} function on(o: ${type}): number { return (${access}.g ?? -1) * 1000 + (${access}.m(3) ?? -1); }`;
      const none = type.includes("null") ? "null" : "undefined";
      assertEnds(run(above, `return on(new K()) - on(${none});`), 11013 + 1001);
    });
  }

  test("a StructType value beside a class of its shape", () => {
    const above = `export const Pt = StructType({ name: "pt", fields: { a: "number", g: "number" } });
export type Pt = StructOf<typeof Pt>;
class K { a = 1; get g(): number { return this.a + 10; } set g(v: number) { this.a = v; } }
function on(o: Pt): number { o.g = 4; return o.g * 10 + o.a; }`;
    assertEnds(run(above, "return on(Pt({ a: 1, g: 2 })) * 1000 + on(new K() as unknown as Pt);"), 41144);
  });

  test("an enum member as the key", () => {
    const above = `enum Name { G = "g", A = "a" } ${PAIR} interface Held { g: number; m(n: number): number }`;
    const body = "const o = new K() as unknown as Held; o[Name.G] = 4; return o[Name.G];";
    assertEnds(run(above, body), 14);
  });

  test("two instances of a generic class", () => {
    const above = `interface Held { twice: number; add(n: number): number }
class Cell<T> { v: T; n = 2; constructor(v: T) { this.v = v; } get twice(): number { return this.n * 2; } add(n: number): number { return this.n + n; } }`;
    const body =
      'const xs: Held[] = [new Cell<number>(1) as unknown as Held, new Cell<string>("s") as unknown as Held]; return xs[0].twice * 1000 + xs[0].add(1) * 100 + xs[1].twice * 10 + xs[1].add(2);';
    assertEnds(run(above, body), 4344);
  });

  test("a value destructured from an any", () => {
    assertEnds(run(PAIR, "const o: any = new K(); const { g } = o; return g;"), 11);
  });

  test("a list of two classes and a literal", () => {
    const above = `interface Shape { area(): number }
class Sq { s = 3; area(): number { return this.s * this.s; } }
class Ci { r = 4; area(): number { return this.r * 3; } }`;
    const body =
      "const xs: Shape[] = [new Sq() as unknown as Shape, new Ci() as unknown as Shape, { area: (): number => 100 }]; let t = 0; for (const x of xs) t += x.area(); return t;";
    assertEnds(run(above, body), 121);
  });
});

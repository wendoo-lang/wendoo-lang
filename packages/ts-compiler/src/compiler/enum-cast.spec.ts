/**
 * A cast of a value of an enum to its number or text type (`e as number`, `s as string`),
 * and a store of such a value to a static setter.
 *
 * TypeScript takes a member of an enum for its number or its text. The compiler holds it
 * as a value of its own kind. A cast of an operand whose type admits an enum converts a
 * member in it: to its own value where the cast's type names a number and no text, and to
 * the text of that value where it names a text and no number. The conversion tests the
 * value, so one that is no member stays as it is. A cast to a type that names an enum,
 * both a number and a text, or neither, converts nothing.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { NativeType, type Value } from "@wendoo/core/runtime";
import { hostStruct } from "../testsupport/compare/host.js";
import { RowHost } from "../testsupport/compare/host-services.js";
import { filesOf } from "../testsupport/compare/row.js";
import {
  type CompiledEntry,
  compileEntry,
  mkUserSourceHost,
  runProgram,
  type UserSourceOutcome,
} from "../testsupport/run-user-source.js";
import { LoweringDiagCode } from "./diag-codes.js";

/** Module-level text of every sensor. The key of each member of an enum of texts differs from its text. */
const ABOVE = `enum Mode { Off = 0, Slow = 3 }
enum Other { Zero = 0, Four = 4 }
enum Word { None = "", Long = "bb" }
enum Letter { None = "", X = "x" }
class ModeHolder { static held: Mode = Mode.Off; constructor(public m: Mode) {} cast(): number { return this.m as number; } }
class WordHolder { static held: Word = Word.None; constructor(public m: Word) {} cast(): string { return this.m as string; } }
class LevelHolder { static held: HN = HN.a; constructor(public m: HN) {} cast(): number { return this.m as number; } }
class TextHolder { static held: HX = HX.a; constructor(public m: HX) {} cast(): string { return this.m as string; } }
interface NumberBox { v: number }
interface TextBox { v: string }
function id<T>(v: T): T { return v; }
function plusOne(n: number): number { return n + 1; }
function bang(s: string): string { return s + "!"; }`;

/** The variables of every body: members of the enums of the source, and a flag of each value. */
const BOUND = `const slow = id<Mode>(Mode.Slow); const off = id<Mode>(Mode.Off);
const four = id<Other>(Other.Four); const zero = id<Other>(Other.Zero);
const long = id<Word>(Word.Long); const none = id<Word>(Word.None); const letter = id<Letter>(Letter.X);
const yes = id<boolean>(true); const no = id<boolean>(false);`;

const rowHost = new RowHost([]);
const host = mkUserSourceHost((services) => rowHost.register(services));

/** The struct types of the arguments. The `level` of `w` is `HN.b`, and its `mode` is `HX.a`. The host object `m` takes only a member in its `mode`. */
const HOST_VALUES = { w: "Widget", m: "HostMover" };

function compile(body: string, returns: string, above = ""): CompiledEntry {
  const row = { title: "cast", above: `${ABOVE}\n${above}`, body: `${BOUND} ${body}`, returns };
  return compileEntry(filesOf({ ...row, hostValues: HOST_VALUES }), host);
}

/** How the run of the sensor ends. The compile reports nothing. */
function outcomeOf(body: string, returns: string, above = ""): UserSourceOutcome {
  const compiled = compile(body, returns, above);
  assert.ok(compiled.kind === "program", `${body}: ${JSON.stringify(compiled)}`);
  assert.deepEqual(compiled.diagnostics, []);
  const args = Object.values(HOST_VALUES).map((type) => rowHost.startValue(hostStruct(type)!));
  return runProgram(compiled.program, { host, args });
}

/** The value of the VM the sensor gives. */
function vmValueOf(body: string, returns: string, above = ""): Value {
  const outcome = outcomeOf(body, returns, above);
  assert.ok(outcome.kind === "value", `${body}: ${JSON.stringify(outcome)}`);
  assert.ok(outcome.value !== undefined);
  return outcome.value;
}

/** What the sensor gives, a number, a text, a boolean or nothing. */
function run(body: string, returns = "number", above = ""): unknown {
  const value = vmValueOf(body, returns, above);
  return value.t === NativeType.Nil ? undefined : (value as { v: unknown }).v;
}

/** Asserts that each expression gives the value beside it. */
function assertGives(cases: Readonly<Record<string, number | string | boolean>>, bind = ""): void {
  for (const [expression, expected] of Object.entries(cases)) {
    assert.equal(run(`${bind} return ${expression};`, typeof expected), expected, expression);
  }
}

/** The instructions of every function of the program, each with its operands. */
function instructions(body: string, returns = "number", above = ""): string[] {
  const compiled = compile(body, returns, above);
  assert.ok(compiled.kind === "program", `${body}: ${JSON.stringify(compiled)}`);
  return compiled.program.functions.toArray().flatMap(({ code }) => code.toArray().map((i) => JSON.stringify(i)));
}

type Result = number | string | boolean;

/**
 * A use of a cast: the statements that use it, with the cast written `CAST`, and what they give
 * where the cast has the value `v`.
 */
type Uses<V> = Readonly<Record<string, readonly [statements: string, gives: (v: V) => Result]>>;

const NUMBER_USES: Uses<number> = {
  "arithmetic, on the left": ["return CAST + 1;", (n) => n + 1],
  "arithmetic, on the right": ["return 10 - CAST;", (n) => 10 - n],
  "an order": ["return CAST > 2;", (n) => n > 2],
  "an equality": ["return CAST === 3;", (n) => n === 3],
  "an inequality": ["return CAST !== 3;", (n) => n !== 3],
  "`typeof`": ['return typeof CAST === "number";', () => true],
  "a template literal": [`return \`<\${CAST}>\`;`, (n) => `<${n}>`],
  "a `switch`": [
    "switch (CAST) { case 3: return 30; case 1: return 10; case 0: return 5; default: return 7; }",
    (n) => ({ 3: 30, 1: 10, 0: 5 })[n] ?? 7,
  ],
  "a condition": ["if (CAST) return 1; return 2;", (n) => (n ? 1 : 2)],
  "`!`": ["return !CAST;", (n) => !n],
  "`||`": ["return (CAST || 9) + 1;", (n) => (n || 9) + 1],
  "`Math.floor`": ["return Math.floor(CAST);", (n) => n],
  "`Math.max`": ["return Math.max(CAST, 1);", (n) => Math.max(n, 1)],
  "`includes`": ["return [1, 3].includes(CAST);", (n) => [1, 3].includes(n)],
  "`indexOf`": ["return [5, 0, 1, 3].indexOf(CAST);", (n) => [5, 0, 1, 3].indexOf(n)],
  "an index of a list": ["return [10, 11, 12, 13][CAST] ?? -1;", (n) => [10, 11, 12, 13][n] ?? -1],
  "a key of a `Map`": [
    "const m = new Map<number, number>([[0, 5], [1, 6], [3, 30]]); return m.get(CAST) ?? -1;",
    (n) => ({ 0: 5, 1: 6, 3: 30 })[n] ?? -1,
  ],
  "a key of a record": [
    'const r: Record<string, number> = { "0": 5, "1": 6, "3": 30 }; return r[CAST] ?? -1;',
    (n) => ({ 0: 5, 1: 6, 3: 30 })[n] ?? -1,
  ],
  "a compound assignment": ["let n = 1; n += CAST; return n;", (n) => n + 1],
  "a declaration": ["const n = CAST; return n + 1;", (n) => n + 1],
  "an annotated declaration": ["const n: number = CAST; return n + 1;", (n) => n + 1],
  "an argument": ["return plusOne(CAST);", (n) => n + 1],
  "a list literal": ["const xs = [CAST, 1]; return xs[0] + 1;", (n) => n + 1],
  "an object literal": ["const box: NumberBox = { v: CAST }; return box.v + 1;", (n) => n + 1],
};

const TEXT_USES: Uses<string> = {
  "text `+`, on the left": ['return CAST + "!";', (s) => `${s}!`],
  "text `+`, on the right": ['return "<" + CAST;', (s) => `<${s}`],
  "an equality": ['return CAST === "bb";', (s) => s === "bb"],
  "an inequality": ['return CAST !== "bb";', (s) => s !== "bb"],
  "`typeof`": ['return typeof CAST === "string";', () => true],
  "a template literal": [`return \`<\${CAST}>\`;`, (s) => `<${s}>`],
  "a `switch`": [
    'switch (CAST) { case "bb": return 30; case "b": return 10; case "": return 5; default: return 7; }',
    (s) => ({ bb: 30, b: 10, "": 5 })[s] ?? 7,
  ],
  "a condition": ["if (CAST) return 1; return 2;", (s) => (s ? 1 : 2)],
  "`!`": ["return !CAST;", (s) => !s],
  "`||`": ['return (CAST || "zzz").length;', (s) => (s || "zzz").length],
  "`length`": ["return CAST.length;", (s) => s.length],
  "`toUpperCase`": ["return CAST.toUpperCase();", (s) => s.toUpperCase()],
  "`indexOf` of the text": ['return CAST.indexOf("b");', (s) => s.indexOf("b")],
  "`includes` of a list": ['return ["b", "bb"].includes(CAST);', (s) => ["b", "bb"].includes(s)],
  "`indexOf` of a list": ['return ["q", "", "b", "bb"].indexOf(CAST);', (s) => ["q", "", "b", "bb"].indexOf(s)],
  "a key of a `Map`": [
    'const m = new Map<string, number>([["", 5], ["b", 6], ["bb", 30]]); return m.get(CAST) ?? -1;',
    (s) => ({ "": 5, b: 6, bb: 30 })[s] ?? -1,
  ],
  "a key of a record": [
    "const r: Record<string, number> = { b: 6, bb: 30 }; return r[CAST] ?? -1;",
    (s) => ({ b: 6, bb: 30 })[s] ?? -1,
  ],
  "a separator": ["return [1, 2].join(CAST);", (s) => [1, 2].join(s)],
  "a compound assignment": ['let w = "x"; w += CAST; return w;', (s) => `x${s}`],
  "a declaration": ["const w = CAST; return w.length;", (s) => s.length],
  "an annotated declaration": ["const w: string = CAST; return w.length;", (s) => s.length],
  "an argument": ["return bang(CAST);", (s) => `${s}!`],
  "a list literal": ['const xs = [CAST, "z"]; return xs[0].length;', (s) => s.length],
  "an object literal": ["const box: TextBox = { v: CAST }; return box.v.length;", (s) => s.length],
};

/** An enum whose members are cast: its name, the type they are cast to, and its members, a truthy one first, each with its value. */
interface Kind<V> {
  enum: string;
  primitive: "number" | "string";
  members: readonly (readonly [member: string, value: V])[];
  /** A literal that is the value of no member, as written, and its value. */
  literal: string;
  literalValue: V;
  /** The class whose fields hold the enum. */
  holder: string;
  /** The field of the host's `Widget` that has the enum, and the value of its member. */
  field?: readonly [name: string, value: V];
}
const NUMBER_KINDS: readonly Kind<number>[] = [
  {
    enum: "Mode",
    primitive: "number",
    members: [
      ["Mode.Slow", 3],
      ["Mode.Off", 0],
    ],
    literal: "5",
    literalValue: 5,
    holder: "ModeHolder",
  },
  {
    enum: "HN",
    primitive: "number",
    members: [
      ["HN.b", 1],
      ["HN.a", 0],
    ],
    literal: "5",
    literalValue: 5,
    holder: "LevelHolder",
    field: ["level", 1],
  },
];
const TEXT_KINDS: readonly Kind<string>[] = [
  {
    enum: "Word",
    primitive: "string",
    members: [
      ["Word.Long", "bb"],
      ["Word.None", ""],
    ],
    literal: '"else"',
    literalValue: "else",
    holder: "WordHolder",
  },
  {
    enum: "HX",
    primitive: "string",
    members: [
      ["HX.a", "b"],
      ["HX.b", "a"],
    ],
    literal: '"else"',
    literalValue: "else",
    holder: "TextHolder",
    field: ["mode", "b"],
  },
];

/**
 * How a cast gets the member `m` of the enum of `kind`, which the variable `e` holds: the
 * statements before the use, and the cast. `orLiteral` marks an operand that is the literal where `m` is falsy.
 */
interface Operand {
  bind?: (kind: Kind<unknown>, m: string) => string;
  cast: (kind: Kind<unknown>, m: string) => string;
  orLiteral?: true;
}
const OPERANDS: Record<string, Operand> = {
  "a variable": { cast: ({ primitive }) => `(e as ${primitive})` },
  "a call": { cast: ({ primitive }) => `(id(e) as ${primitive})` },
  "a field": { bind: () => "const o = { m: e };", cast: ({ primitive }) => `(o.m as ${primitive})` },
  "a field of `this`": { cast: ({ holder }) => `new ${holder}(e).cast()` },
  "a static field": {
    bind: ({ holder }) => `${holder}.held = e;`,
    cast: ({ holder, primitive }) => `(${holder}.held as ${primitive})`,
  },
  "an element": {
    bind: (kind) => `const es: ${kind.enum}[] = [e];`,
    cast: ({ primitive }) => `(es[0] as ${primitive})`,
  },
  "a member by its name": { cast: ({ primitive }, m) => `(${m} as ${primitive})` },
  "a `?:`": {
    bind: (kind) => `const f = id<${kind.enum}>(${kind.members[0][0]});`,
    cast: ({ primitive }) => `((no ? f : e) as ${primitive})`,
  },
  "a value with a literal": {
    cast: ({ primitive, literal }) => `((e || ${literal}) as ${primitive})`,
    orLiteral: true,
  },
  "a variable that holds a value with a literal": {
    bind: ({ literal }) => `const q = e || ${literal};`,
    cast: ({ primitive }) => `(q as ${primitive})`,
    orLiteral: true,
  },
  "a value that may be nothing": {
    bind: (kind) => `const u = id<${kind.enum} | undefined>(e);`,
    cast: ({ primitive }) => `(u as ${primitive})`,
  },
  "a value that may be nothing, with `!`": {
    bind: (kind) => `const u = id<${kind.enum} | undefined>(e);`,
    cast: ({ primitive }) => `(u! as ${primitive})`,
  },
};

function castsConvert<V>(kinds: readonly Kind<V>[], uses: Uses<V>): void {
  /** Asserts what every use of `cast`, whose value is `value`, gives. */
  const assertUses = (bind: string, cast: string, value: V): void => {
    for (const [use, [statements, gives]] of Object.entries(uses)) {
      const expected = gives(value);
      const body = `${bind} ${statements.replaceAll("CAST", cast)}`;
      assert.equal(run(body, typeof expected), expected, `${use}: ${body}`);
    }
  };
  for (const kind of kinds) {
    for (const [name, { bind, cast, orLiteral }] of Object.entries(OPERANDS)) {
      for (const [member, value] of kind.members) {
        test(`${member}, by ${name}`, () => {
          const held = `const e = id<${kind.enum}>(${member}); ${bind?.(kind, member) ?? ""}`;
          assertUses(held, cast(kind, member), orLiteral ? value || kind.literalValue : value);
        });
      }
    }
    if (kind.field) {
      const [field, value] = kind.field;
      test(`${kind.enum}, by a field of the host`, () => {
        assertUses("", `(args.w!.${field} as ${kind.primitive})`, value);
      });
    }
  }
}

describe("a cast to `number` of a member of an enum of numbers is its number", () => {
  castsConvert(NUMBER_KINDS, NUMBER_USES);
});

describe("a cast to `string` of a member of an enum of texts is its text", () => {
  castsConvert(TEXT_KINDS, TEXT_USES);
});

describe("a cast converts by the types of its operand and of the cast", () => {
  const bind = "const o = { m: slow, s: long };";

  test("to a union that names one of a number and a text", () => {
    assertGives(
      { "((o.m as number | undefined) ?? 9) + 1": 4, '((o.s as string | undefined) ?? "d") + "!"': "bb!" },
      bind
    );
    assertGives({ 'typeof (o.m as number | boolean) === "number"': true }, bind);
    assertGives({ 'typeof (o.s as string | boolean) === "string"': true }, bind);
  });

  test("to a literal type", () => {
    assertGives({ "(o.m as 3) + 1": 4, '(o.s as "bb") + "!"': "bb!", "Math.floor(o.m as 3)": 3 }, bind);
  });

  test("of an operand whose type admits two enums", () => {
    assertGives({
      "((yes ? slow : four) as number) + 1": 4,
      "((no ? slow : four) as number) + 1": 5,
      '((yes ? long : letter) as string) + "!"': "bb!",
      "((yes ? slow : long) as number) + 1": 4,
      '((no ? slow : long) as string) + "!"': "bb!",
    });
  });

  test("of an operand typed by a type parameter constrained to the enum", () => {
    const above = `function floor<T extends Mode>(t: T): number { return Math.floor(t as number); }
function upper<T extends Word>(t: T): string { return (t as string).toUpperCase(); }`;
    assert.equal(run("return floor(slow);", "number", above), 3);
    assert.equal(run("return upper(long);", "string", above), "BB");
  });
});

describe("a cast that converts nothing", () => {
  test("to the enum, to the type of a member, `as const` and to `unknown` gives the member", () => {
    for (const cast of ["slow as Mode", "slow as Mode.Slow", "Mode.Slow as const"]) {
      const value = vmValueOf(`const x = ${cast}; return x;`, "Mode");
      assert.deepEqual([value.t, (value as { v: unknown }).v], [NativeType.Enum, "Slow"], cast);
    }
    // A sensor cannot return a value of type `unknown`. A member equals the member and is no number to `typeof`.
    assertGives(
      { "(slow as unknown) === Mode.Slow": true, 'typeof x === "number"': false },
      "const x = slow as unknown;"
    );
  });

  /** Statements with a cast, and the same statements without it. */
  const cases: Record<string, readonly [cast: string, plain: string]> = {
    "to the enum": ["const x = slow as Mode; return x + 1;", "const x = slow; return x + 1;"],
    "to the type of a member": ["const x = slow as Mode.Slow; return x + 1;", "const x = slow; return x + 1;"],
    "`as const`": ["const x = Mode.Slow as const; return x + 1;", "const x = Mode.Slow; return x + 1;"],
    "to `unknown`": ["const x = slow as unknown; return 1;", "const x: unknown = slow; return 1;"],
    "to an enum of numbers with `string`": [
      "const x = id(slow) as Mode | string; return 1;",
      "const x = id(slow); return 1;",
    ],
    "to an enum of texts with `number`": [
      "const x = id(long) as Word | number; return 1;",
      "const x = id(long); return 1;",
    ],
    "to `number | string`, of a member of an enum of numbers": [
      "const x = id(slow) as number | string; return 1;",
      "const x = id(slow); return 1;",
    ],
    "to `number | string`, of a member of an enum of texts": [
      "const x = id(long) as number | string; return 1;",
      "const x = id(long); return 1;",
    ],
    "to `number | string`, of a member of the host's enum of numbers": [
      "const x = args.w!.level as number | string; return 1;",
      "const x = args.w!.level; return 1;",
    ],
    "to `number | string`, of a member of the host's enum of texts": [
      "const x = args.w!.mode as number | string; return 1;",
      "const x = args.w!.mode; return 1;",
    ],
    "of a number": ["const k = id<number>(3); return (k as number) + 1;", "const k = id<number>(3); return k + 1;"],
    "of a number that may be nothing": [
      "const k = id<number | undefined>(3); const n = k as number; return 1;",
      "const k = id<number | undefined>(3); const n = k!; return 1;",
    ],
    "of a text": [
      'const k = id<string>("a"); return (k as string).length;',
      'const k = id<string>("a"); return k.length;',
    ],
  };
  for (const [name, [cast, plain]] of Object.entries(cases)) {
    test(`${name} has the instructions of the source without the cast`, () => {
      assert.deepEqual(instructions(cast), instructions(plain));
    });
  }

  /** A key and a separator take the text of a member, and the member reaches them through both casts. */
  test("to `string | number`, and on to a text, gives a key and a separator the text of the member's value", () => {
    for (const [member, text] of [
      ["id(slow)", "3"],
      ["id(long)", "bb"],
      ["args.w!.level", "1"],
      ["args.w!.mode", "b"],
    ]) {
      const held = [`const e = ${member} as string | number;`, "(e as string)"];
      const inPlace = ["", `((${member} as string | number) as string)`];
      for (const [bind, key] of [held, inPlace]) {
        const struct = `const o = { q: 5, "${text}": 7 }; return o[${key} as keyof typeof o];`;
        assert.equal(run(`${bind} ${struct}`), 7, `${bind} ${struct}`);
        const record = `const r: Record<string, number> = { q: 5, "${text}": 7 }; return r[${key}];`;
        assert.equal(run(`${bind} ${record}`), 7, `${bind} ${record}`);
        const separator = `return [1, 2].join(${key});`;
        assert.equal(run(`${bind} ${separator}`, "string"), `1${text}2`, `${bind} ${separator}`);
      }
    }
  });
});

/** TypeScript takes an index read for present, so it types `es[0] ?? x` as the enum of the list `es`. */
describe("a cast of a value that is no member of the enum its type names", () => {
  const underMode = (value: string): string => `const es: Mode[] = []; const q = ${value};`;
  const underWord = (value: string): string => `const es: Word[] = []; const q = ${value};`;

  test("a number under an enum of numbers stays a number", () => {
    const bind = underMode("es[0] ?? id<number>(4)");
    assertGives({ "(q as number) + 1": 5, 'typeof (q as number) === "number"': true }, bind);
    assertGives({ "Math.floor(q as number)": 4, "[4].includes(q as number)": true }, bind);
  });

  test("a text under an enum of texts stays a text", () => {
    const bind = underWord('es[0] ?? "zz"');
    assertGives(
      { '(q as string) + "!"': "zz!", "(q as string).length": 2, '["zz"].includes(q as string)': true },
      bind
    );
  });

  test("a value of the other kind stays as it is", () => {
    const text = underMode('es[0] ?? "zz"');
    assertGives({ 'typeof (q as number) === "string"': true, "`<${q as number}>`": "<zz>" }, text);
    const number = underWord("es[0] ?? 5");
    assertGives({ 'typeof (q as string) === "number"': true, "`<${q as string}>`": "<5>" }, number);
  });

  test("nothing stays nothing", () => {
    assertGives({ "(q as number) === undefined": true, "(q as number) ?? 9": 9 }, underMode("es[0]"));
    assertGives({ "(q as string) === undefined": true, '(q as string) ?? "d"': "d" }, underWord("es[0]"));
  });

  test("a member of another enum of the same kind gives its own value", () => {
    const four = underMode("es[0] ?? four");
    assertGives({ "(q as number) + 1": 5, "Math.floor(q as number)": 4, "(q as number) === 4": true }, four);
    assertGives({ "(q as number) ? 1 : 2": 2, "(q as number) + 1": 1 }, underMode("es[0] ?? zero"));
    const letter = underWord("es[0] ?? letter");
    assertGives(
      { '(q as string) + "!"': "x!", "(q as string).toUpperCase()": "X", '(q as string) === "x"': true },
      letter
    );
  });

  test("a member of an enum of texts under a cast to `number` gives its own value, the text", () => {
    const bind = underMode("es[0] ?? long");
    assertGives({ 'typeof (q as number) === "string"': true, "`<${q as number}>`": "<bb>" }, bind);
  });

  test("a member of an enum of numbers under a cast to `string` gives the text of its number", () => {
    const bind = underWord("es[0] ?? slow");
    assertGives({ '(q as string) + "!"': "3!", "`<${q as string}>`": "<3>" }, bind);
    assert.equal(run(`${bind} const r: Record<string, number> = { "3": 30 }; return r[q as string];`), 30);
    assert.equal(run(`${bind} return [1, 2].join(q as string);`, "string"), "132");
  });

  test("limit: the text of a member of an enum of numbers is a text to `typeof` and to a search", () => {
    // TypeScript: false for each, because the value is the number 3.
    const cases = { 'typeof (q as string) === "string"': true, '["3"].includes(q as string)': true };
    assertGives(cases, underWord("es[0] ?? slow"));
  });
});

/** Each is a limit: TypeScript gives the value named beside the assertion. */
describe("limits of a cast of a member", () => {
  test("a cast to a type that names both a number and a text, or neither, keeps the member", () => {
    const bind = "const o = { m: slow, s: long };";
    for (const type of ["number | string", "unknown", "number & { readonly brand?: 1 }"]) {
      // TypeScript: true.
      assertGives({ [`typeof (o.m as ${type}) === "number"`]: false }, bind);
    }
    // TypeScript: "bb!".
    assert.equal(run(`${bind} return ((o.s as number | string) as string) + "!";`, "string"), undefined);
    // With a variable typed as the enum the second cast converts, as in TypeScript.
    assertGives({ '((long as number | string) as string) + "!"': "bb!" });
  });

  test("a member converted to its text and cast back faults in a host's enum field", () => {
    const above = 'class W { static held: string = ""; static set v(s: string) { W.held = s; } }';
    // TypeScript: 1 for each.
    for (const store of ["args.m!.mode = (x as string) as HX;", "W.v = x; args.m!.mode = W.held as HX;"]) {
      const outcome = outcomeOf(`const x = id<HX>(HX.b); ${store} return 1;`, "number", above);
      assert.equal(outcome.kind, "fault", `${store}: ${JSON.stringify(outcome)}`);
    }
    assert.equal(run("const x = id<HX>(HX.b); args.m!.mode = x; return 1;"), 1);
  });

  test("a member of an enum of texts under the type of an enum of numbers gives nothing in arithmetic", () => {
    const body = "const es: Mode[] = []; const q = es[0] ?? long; return ((q as number) || 7) + 1;";
    // TypeScript: "bb1".
    assert.equal(run(body), undefined);
  });

  test("a cast of a member held under a type parameter constrained to `number` converts nothing", () => {
    const above = "function plus<T extends number>(t: T): number { return (t as number) + 1; }";
    // TypeScript: 4.
    assert.equal(run("return plus(slow);", "number", above), undefined);
  });
});

describe("a cast taken back as the enum", () => {
  /**
   * How the member of the enum `enumName` that the variable `e` holds is cast to its type
   * `primitive` and back: the statements before the use, and the value.
   */
  const ways: Record<string, (enumName: string, primitive: string) => readonly [bind: string, value: string]> = {
    "in one expression": (enumName, primitive) => ["", `((e as ${primitive}) as ${enumName})`],
    "by way of a variable": (enumName, primitive) => [`const p = e as ${primitive};`, `(p as ${enumName})`],
    "from a field": (enumName, primitive) => ["const o = { m: e };", `((o.m as ${primitive}) as ${enumName})`],
  };
  for (const kind of [...NUMBER_KINDS, ...TEXT_KINDS]) {
    const [[truthy], [second]] = kind.members;
    const above = `function which(m: ${kind.enum}): number { return m === ${truthy} ? 1 : m === ${second} ? 2 : 3; }`;
    /** The uses of the value `CAST`, each of which gives 1 for the first member of the enum and 2 for the second. */
    const uses: Record<string, string> = {
      "`===`": `return CAST === ${truthy} ? 1 : CAST === ${second} ? 2 : 3;`,
      "a `switch`": `switch (CAST) { case ${truthy}: return 1; case ${second}: return 2; default: return 3; }`,
      "an argument": "return which(CAST);",
      "`includes`": `const ms: ${kind.enum}[] = [${truthy}]; return ms.includes(CAST) ? 1 : 2;`,
      "`indexOf`": `const ms: ${kind.enum}[] = [${truthy}, ${second}]; return ms.indexOf(CAST) + 1;`,
      "a key": `const r: Partial<Record<${kind.enum}, number>> = {}; r[${truthy}] = 1; r[${second}] = 2; return r[CAST] ?? 3;`,
    };
    for (const [way, make] of Object.entries(ways)) {
      test(`${kind.enum}, ${way}`, () => {
        const [bind, value] = make(kind.enum, kind.primitive);
        for (const [i, [member]] of kind.members.entries()) {
          for (const [use, statements] of Object.entries(uses)) {
            const body = `const e = id<${kind.enum}>(${member}); ${bind} ${statements.replaceAll("CAST", value)}`;
            assert.equal(run(body, "number", above), i + 1, `${use}: ${body}`);
          }
        }
      });
    }
  }
});

describe("a store to a static setter", () => {
  const above = `class Both { static held: number = 50; static set v(n: number) { Both.held = n; } static get v(): number { return Both.held; } }
class Alone { static held: number = 50; static set v(n: number) { Alone.held = n; } }
class ByThis {
  static held: number = 50;
  static set v(n: number) { ByThis.held = n; }
  static put(m: Mode): void { this.v = m; }
}
class Texts { static held: string = "ff"; static set v(s: string) { Texts.held = s; } static get v(): string { return Texts.held; } }
class TextsAlone { static held: string = "ff"; static set v(s: string) { TextsAlone.held = s; } }
class Optional {
  static held: number | undefined = 50;
  static set v(n: number | undefined) { Optional.held = n; }
}
class Modes { static held: Mode = Mode.Off; static set v(m: Mode) { Modes.held = m; } static get v(): Mode { return Modes.held; } }`;

  /** Asserts that each store leaves in `held` a number or a text that computes to the value beside it. */
  const assertStores = (stores: Readonly<Record<string, number | string>>, held: string): void => {
    for (const [store, expected] of Object.entries(stores)) {
      assert.equal(run(`${store} return ${held};`, typeof expected, above), expected, store);
    }
  };

  for (const [name, target] of [
    ["a getter and a setter", "Both"],
    ["a setter alone", "Alone"],
  ]) {
    test(`a class with ${name} is given the number`, () => {
      const stores = {
        [`${target}.v = slow;`]: 103,
        [`${target}.v = off;`]: 100,
        [`${target}["v"] = slow;`]: 103,
        [`${target}.v = slow || 1;`]: 103,
        [`${target}.v = off || 1;`]: 101,
        [`${target}.v = yes ? slow : four;`]: 103,
        [`${target}.v = no ? slow : four;`]: 104,
      };
      assertStores(stores, `${target}.held + 100`);
    });
  }

  for (const [name, target] of [
    ["a getter and a setter", "Texts"],
    ["a setter alone", "TextsAlone"],
  ]) {
    test(`a class with ${name} is given the text`, () => {
      const stores = {
        [`${target}.v = long;`]: "bb!",
        [`${target}.v = none;`]: "!",
        [`${target}["v"] = long;`]: "bb!",
        [`${target}.v = long || "d";`]: "bb!",
        [`${target}.v = none || "d";`]: "d!",
        [`${target}.v = no ? long : letter;`]: "x!",
      };
      assertStores(stores, `${target}.held + "!"`);
    });
  }

  test("through `this` in a static method", () => {
    assertStores({ "ByThis.put(slow);": 103 }, "ByThis.held + 100");
  });

  test("a value of type `E | undefined` is given as its number, or as nothing", () => {
    assertStores({ "Optional.v = id<Mode | undefined>(slow);": 103 }, "(Optional.held ?? 1) + 100");
    assertStores({ "Optional.v = id<Mode | undefined>(undefined);": 101 }, "(Optional.held ?? 1) + 100");
  });

  test("the value of the assignment is the member", () => {
    for (const target of ["Both", "Alone"]) {
      const value = vmValueOf(`return (${target}.v = slow);`, "Mode", above);
      assert.equal(value.t, NativeType.Enum, target);
      assert.equal((value as { v: unknown }).v, "Slow", target);
      assertStores({ [`const r = (${target}.v = slow);`]: 103 }, `${target}.held + 100`);
    }
  });

  test("a store through a static and through an instance setter leaves the same value", () => {
    /** How a value `HELD` of each kind is returned, and the return type. The branch of a `typeof` gives a value as it is held. */
    const numberHeld = ['typeof HELD === "number" ? HELD : -1', "number"] as const;
    const textHeld = ['typeof HELD === "string" ? HELD : "none"', "string"] as const;
    const memberHeld = ["HELD", "Mode"] as const;
    /**
     * The type of the parameter and of the field, a first value of the field, what is
     * stored, how the field is returned, and the kind and content of what it then holds.
     */
    const stores: readonly (readonly [
      type: string,
      start: string,
      stored: string,
      returned: readonly [string, string],
      kind: NativeType,
      content: number | string,
    ])[] = [
      ["number", "50", "slow", numberHeld, NativeType.Number, 3],
      ["string", '"q"', "long", textHeld, NativeType.String, "bb"],
      ["number | string", "50", "slow", numberHeld, NativeType.Number, 3],
      ["number | string", "50", "long", textHeld, NativeType.String, "bb"],
      ["Mode", "Mode.Off", "slow", memberHeld, NativeType.Enum, "Slow"],
      ["number | Word", "50", "slow", numberHeld, NativeType.Number, 3],
      ["string | Mode", '"q"', "long", textHeld, NativeType.String, "bb"],
    ];
    for (const [type, start, stored, [read, returns], kind, content] of stores) {
      const setters = `class Static { static held: ${type} = ${start}; static set v(x: ${type}) { Static.held = x; } }
class Instance { held: ${type} = ${start}; set v(x: ${type}) { this.held = x; } }`;
      for (const [store, held] of [
        [`Static.v = ${stored};`, "Static.held"],
        [`const i = new Instance(); i.v = ${stored};`, "i.held"],
      ]) {
        const body = `${store} const h = ${held}; return ${read.replaceAll("HELD", "h")};`;
        const value = vmValueOf(body, returns, setters);
        assert.deepEqual([value.t, (value as { v: unknown }).v], [kind, content], `${type}: ${body}`);
      }
    }
  });

  test("the type of the setter decides, and not that of the getter", () => {
    const accessors = `class ToNumber { static held: number = 50; static set v(n: number) { ToNumber.held = n; } static get v(): Mode { return Mode.Off; } }
class ToMode { static held: Mode = Mode.Off; static set v(m: Mode) { ToMode.held = m; } static get v(): number { return 1; } }`;
    assert.equal(run("ToNumber.v = slow; return ToNumber.held + 100;", "number", accessors), 103);
    assert.equal(vmValueOf("ToMode.v = slow; return ToMode.held;", "Mode", accessors).t, NativeType.Enum);
  });

  test("a setter whose parameter is the enum is given the member", () => {
    const body = "Modes.v = slow; switch (Modes.held) { case Mode.Slow: return 1; default: return 2; }";
    assert.equal(run(body, "number", above), 1);
  });

  test("a compound store has the conversion of a cast on its right and none of its own", () => {
    const ofMember = instructions(
      "const k = id<Mode>(Mode.Slow); Both.v += k as number; return Both.held;",
      "number",
      above
    );
    const ofNumber = instructions("const k = id<number>(3); Both.v += k; return Both.held;", "number", above);
    assert.equal(ofMember.length, ofNumber.length + 4);
    assertStores({ "Both.v += slow as number;": 53 }, "Both.held");
  });

  test("a compound store of a member is refused", () => {
    // TypeScript: 53.
    const compiled = compile("Both.v += slow; return Both.held;", "number", above);
    assert.ok(compiled.kind === "diagnostics", JSON.stringify(compiled));
    assert.deepEqual(
      compiled.diagnostics.map((diag) => diag.code),
      [LoweringDiagCode.NoOperatorOverload]
    );
  });
});

test("the cast of a field costs 4 instructions", () => {
  const ofMember = instructions("const o = { m: id<Mode>(Mode.Slow) }; return (o.m as number) + 1;");
  const ofNumber = instructions("const o = { m: id<number>(3) }; return o.m + 1;");
  assert.equal(ofMember.length, ofNumber.length + 4);
});

/**
 * Values that are nothing behind a type that says they are present, by how they
 * come to be nothing, under each operation; and division by zero. Each row
 * returns what the operation gives.
 */
import type { Row } from "../row.js";

/** What a value is typed as. An operation takes one of these. */
type Typed = "number" | "string" | "number[]" | "K";

const CLASS = "class K { a = 1; m(n: number): number { return this.a + n; } }";

/** How a value of type `type` comes to be nothing: module-level text, and the expression that gives it. */
type Origin = (type: Typed) => { above?: string; make: string };

/** The origins that give nothing under any type. In TypeScript each gives `undefined`. */
const ORIGINS: Record<string, Origin> = {
  cast: (type) => ({ make: `(undefined as ${type} | undefined) as ${type}` }),
  optionalField: (type) => ({
    above: `interface Box { held?: ${type} } const box: Box = {};`,
    make: "box.held!",
  }),
  optionalParam: (type) => ({ above: `function given(p?: ${type}): ${type} { return p!; }`, make: "given()" }),
  listElement: (type) => ({ above: `const held: ${type}[] = [];`, make: "held[0]" }),
};

/** The origins that are arithmetic. In TypeScript `0 / 0` gives not-a-number and `5 / 0` an infinity. */
const ARITHMETIC_ORIGINS: Record<string, Origin> = {
  zeroByZero: () => ({ above: "const zero = 0;", make: "zero / zero" }),
  fiveByZero: () => ({ above: "const zero = 0;", make: "5 / zero" }),
};

/** One operation on the value `v`: its statements, and the type it returns when that is not `number`. */
interface Operation {
  use: string;
  returns?: string;
}

/** An operation that returns the value of `expression`. */
function gives(expression: string, returns?: string): Operation {
  return { use: `return ${expression};`, returns };
}

const NUMBER_OPERATIONS: Record<string, Operation> = {
  add: gives("v + 1"),
  subtract: gives("v - 1"),
  multiply: gives("v * 2"),
  divide: gives("v / 2"),
  remainder: gives("v % 2"),
  power: gives("v ** 2"),
  negate: gives("-v"),
  increment: { use: "let w = v; w++; return w;" },
  compoundAdd: { use: "let w = 1; w += v; return w;" },
  bitAnd: gives("v & 3"),
  bitOr: gives("v | 3"),
  bitXor: gives("v ^ 3"),
  bitNot: gives("~v"),
  shiftLeft: gives("3 << v"),
  shiftRight: gives("3 >> v"),
  shiftRightUnsigned: gives("3 >>> v"),

  less: gives("v < 3", "boolean"),
  lessEqual: gives("v <= 3", "boolean"),
  greater: gives("v > 3", "boolean"),
  greaterEqual: gives("v >= 3", "boolean"),
  equal: gives("v === 3", "boolean"),
  notEqual: gives("v !== 3", "boolean"),
  looseEqual: gives("v == 3", "boolean"),
  looseNotEqual: gives("v != 3", "boolean"),
  equalItself: { use: "const w = v; return v === w;", returns: "boolean" },
  notEqualItself: { use: "const w = v; return v !== w;", returns: "boolean" },

  equalUndefined: gives("v === undefined", "boolean"),
  notEqualUndefined: gives("v !== undefined", "boolean"),
  equalNull: gives("v === null", "boolean"),
  notEqualNull: gives("v !== null", "boolean"),
  looseEqualNull: gives("v == null", "boolean"),
  looseNotEqualNull: gives("v != null", "boolean"),

  not: gives("!v", "boolean"),
  conditional: gives("v ? 1 : 2"),
  and: gives("v && 5"),
  or: gives("v || 5"),
  coalesce: gives("v ?? 5"),

  template: gives(`\`n: \${v}\``, "string"),
  textPlus: gives("'n: ' + v", "string"),
  stringOf: gives("String(v)", "string"),
  toString: gives("v.toString()", "string"),
  join: gives("[1, v].join('-')", "string"),
  mathAbs: gives("Math.abs(v)"),
  charAt: gives("'abc'.charAt(v)", "string"),
};

const OBJECT_OPERATIONS: Record<string, Operation> = {
  fieldRead: gives("v.a"),
  fieldPattern: { use: "const { a } = v; return a;" },
  fieldStore: { use: "v.a = 5; return 1;" },
  fieldCompoundStore: { use: "v.a += 5; return 1;" },
  methodCall: gives("v.m(3)"),
  optionalFieldRead: gives("v?.a ?? -1"),
  optionalMethodCall: gives("v?.m(3) ?? -1"),
  objectEqualUndefined: gives("v === undefined", "boolean"),
  objectEqualNull: gives("v === null", "boolean"),
};

const TEXT_OPERATIONS: Record<string, Operation> = {
  textLength: gives("v.length"),
  textMember: gives("v.trim()", "string"),
  textConcatenation: gives("v + '!'", "string"),
  textNotEqual: gives("v !== 'a'", "boolean"),
  optionalTextLength: gives("v?.length ?? -1"),
};

const LIST_OPERATIONS: Record<string, Operation> = {
  listLength: gives("v.length"),
  elementRead: gives("v[0]"),
  listPush: gives("v.push(1)"),
  listMap: gives("v.map((x) => x + 1).length"),
  forOf: { use: "let n = 7; for (const x of v) { n += x; } return n;" },
  optionalElementRead: gives("v?.[0] ?? -1"),
};

/** The operations of each type a value is typed as. */
const OPERATIONS: Record<Typed, Record<string, Operation>> = {
  number: NUMBER_OPERATIONS,
  K: OBJECT_OPERATIONS,
  string: TEXT_OPERATIONS,
  "number[]": LIST_OPERATIONS,
};

/** Present numbers, and the operations that divide one by zero. */
const PRESENT_VALUES: Record<string, string> = { five: "5", minusFive: "-5", zero: "0" };
const BY_ZERO: Record<string, Operation> = {
  divideByZero: gives("v / zero"),
  remainderByZero: gives("v % zero"),
  compoundDivideByZero: { use: "let w = v; w /= zero; return w;" },
};

function rowsOf(origins: Record<string, Origin>, type: Typed, operations: Record<string, Operation>): Row[] {
  return Object.entries(origins).flatMap(([value, origin]) => {
    const { above = "", make } = origin(type);
    return Object.entries(operations).map(([operation, { use, returns }]) => ({
      title: `${value} ${operation}`,
      items: { value, operation },
      above: `${CLASS}\n${above}`,
      ...(returns !== undefined && { returns }),
      body: `const v: ${type} = ${make}; ${use}`,
    }));
  });
}

/** Every origin under the operations of each type, the arithmetic ones under those of a number, and every present number divided by zero. */
export const rows: Row[] = [
  ...(Object.keys(OPERATIONS) as Typed[]).flatMap((type) => rowsOf(ORIGINS, type, OPERATIONS[type])),
  ...rowsOf(ARITHMETIC_ORIGINS, "number", NUMBER_OPERATIONS),
  ...Object.entries(PRESENT_VALUES).flatMap(([value, make]) =>
    rowsOf({ [value]: () => ({ above: "const zero = 0;", make }) }, "number", BY_ZERO)
  ),
];

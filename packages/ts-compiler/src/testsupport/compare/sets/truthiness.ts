/**
 * A test of a value, by the value with its static type and by the place that
 * tests it. The values are those whose truthiness the VM and TypeScript count
 * alike and those they count otherwise: an empty list or map, a member of an enum
 * whose value is 0 or the empty text, and a division by zero, which is nothing.
 */
import type { Row } from "../row.js";

const ABOVE = `enum E { Z, O }
enum S { E = "", A = "a" }
enum N1 { A = 1, B = 2 }
interface P { a: number }
class K { a = 0; }
function id<T>(v: T): T { return v; }
function mark<T>(l: number[], v: T): T { l.push(1); return v; }`;

/** The static type of `x`, and the expression that gives its value. `el` is an empty list of numbers. */
const VALUES: Record<string, readonly [type: string, make: string]> = {
  bTrue: ["boolean", "ctx.time >= 0"],
  bFalse: ["boolean", "ctx.time < 0"],
  bU: ["boolean | undefined", "undefined"],
  bUfalse: ["boolean | undefined", "false"],
  n0: ["number", "0"],
  n1: ["number", "1"],
  nNaN: ["number", "Math.sqrt(-1)"],
  nDiv0: ["number", "5 / (ctx.time * 0)"],
  nU0: ["number | undefined", "0"],
  sEmpty: ["string", "''"],
  sA: ["string", "'a'"],
  sUempty: ["string | undefined", "''"],
  lEmpty: ["number[]", "[]"],
  lOne: ["number[]", "[1]"],
  lU: ["number[] | undefined", "undefined"],
  lUempty: ["number[] | undefined", "[]"],
  mEmpty: ["Map<string, number>", "new Map<string, number>()"],
  mUempty: ["Map<string, number> | undefined", "new Map<string, number>()"],
  rEmpty: ["Record<string, number>", "{}"],
  struct: ["P", "{ a: 0 }"],
  structU: ["P | undefined", "undefined"],
  instanceU: ["K | undefined", "undefined"],
  fnU: ["(() => number) | undefined", "undefined"],
  host: ["HostMover", "args.m!"],
  hostU: ["HostMover | undefined", "args.m"],
  eZ: ["E", "E.Z"],
  eO: ["E", "E.O"],
  eU: ["E | undefined", "undefined"],
  eUz: ["E | undefined", "E.Z"],
  sE: ["S", "S.E"],
  sUe: ["S | undefined", "S.E"],
  n1A: ["N1", "N1.A"],
  litZ: ["E.Z", "E.Z"],
  hnA: ["HN", "HN.a"],
  hxA: ["HX", "HX.a"],
  ns0: ["number | string", "0"],
  nsE: ["number | string", "''"],
  blE: ["boolean | number[]", "el"],
  nl0: ["number | number[]", "0"],
  nlE: ["number | number[]", "el"],
  plE: ["P | number[]", "el"],
  lmE: ["number[] | Map<string, number>", "new Map<string, number>()"],
  ebZ: ["E | boolean", "E.Z"],
  ebF: ["E | boolean", "false"],
  elZ: ["E | number[]", "E.Z"],
  elE: ["E | number[]", "el"],
  esE: ["E | S", "S.E"],
  enZ: ["E | string", "E.Z"],
  u0: ["unknown", "0"],
  uS: ["unknown", "''"],
  uL: ["unknown", "el"],
  uM: ["unknown", "new Map<string, number>()"],
  uP: ["unknown", "id<P>({ a: 0 })"],
  uU: ["unknown", "undefined"],
  uEz: ["unknown", "E.Z"],
  uSe: ["unknown", "S.E"],
  uF: ["unknown", "false"],
  tUt: ["true | undefined", "true"],
  nullL: ["number[] | null", "null"],
  roL: ["readonly number[]", "el"],
};

/** The statements that test `x` and return a number the test decides, and the module-level function some of them call. */
const USES: Record<string, { use: string; above?: string }> = {
  if: { use: "if (x) return 1; return 0;" },
  ifNot: { use: "if (!x) return 1; return 0;" },
  not: { use: "return !x ? 1 : 0;" },
  notNot: { use: "return !!x ? 1 : 0;" },
  ternary: { use: "return x ? 1 : 0;" },
  while: { use: "let n = 0; while (x) { n += 1; if (n > 1) break; } return n;" },
  doWhile: { use: "let n = 0; do { n += 1; if (n > 2) break; } while (x); return n;" },
  for: { use: "let n = 0; for (; x; ) { n += 1; if (n > 1) break; } return n;" },
  and: { use: "return (x && yes) ? 1 : 0;" },
  or: { use: "return (x || no) ? 1 : 0;" },
  notAnd: { use: "return !(x && yes) ? 1 : 0;" },
  orAssign: { use: "let v = x; v ||= mark(log, x); return log.length;" },
  andAssign: { use: "let v = x; v &&= mark(log, x); return log.length;" },
  filter: { use: "return [x, x].filter((v) => v).length;" },
  some: { use: "return [x].some((v) => v) ? 1 : 0;" },
  every: { use: "return [x].every((v) => v) ? 1 : 0;" },
  findIndex: { use: "return [x].findIndex((v) => v);" },
  generic: { use: "return t(x);", above: "function t<T>(v: T): number { return v ? 1 : 0; }" },
  genericNot: { use: "return nt(x);", above: "function nt<T>(v: T): number { return !v ? 1 : 0; }" },
  argument: { use: "return f(!x);", above: "function f(b: boolean): number { return b ? 1 : 0; }" },
};

/** The uses that put `x` in a list. */
const IN_A_LIST = ["filter", "some", "every", "findIndex"];

/**
 * Every value in every use, but for a value of type `unknown` in a list: the
 * compiler refuses the members of a list of `unknown` elements.
 */
export const rows: Row[] = Object.entries(VALUES).flatMap(([value, [type, make]]) =>
  Object.entries(USES)
    .filter(([use]) => !(type === "unknown" && IN_A_LIST.includes(use)))
    .map(([use, { use: body, above = "" }]) => ({
      title: `${value} ${use}`,
      items: { value, use },
      above: `${ABOVE}\n${above}`,
      body: `const yes: boolean = id(true); const no: boolean = id(false); const el: number[] = []; const log: number[] = []; const x = id<${type}>(${make}); ${body}`,
      hostValues: { m: "HostMover" },
    }))
);

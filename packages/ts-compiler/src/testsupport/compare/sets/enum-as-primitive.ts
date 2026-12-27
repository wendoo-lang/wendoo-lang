/**
 * A member of an enum that reaches a place typed `number` or `string` with no
 * cast, by the way it gets there and by the use of it there. TypeScript takes a
 * member of an enum for a value of its number or its text. Where the way is an
 * operator with a literal, the literal reaches the place in the rows in which the
 * operator gives it.
 */
import type { Row } from "../row.js";

/** What the ways and the uses of an enum of numbers or of texts are written with. */
interface Kind {
  /** The enum, and the member `e` holds. */
  enumName: string;
  member: string;
  /** The primitive type, a truthy value of it other than the member's, and its falsy value. */
  prim: "number" | "string";
  fallback: string;
  falsy: string;
  uses: Record<string, string>;
}

/** The uses of `n`, a number. */
const NUMBER_USES: Record<string, string> = {
  truthy: "return n ? 1 : 0;",
  not: "return !n ? 1 : 0;",
  plus: "return n + 1;",
  equalsZero: "return n === 0 ? 1 : 0;",
  floor: "return Math.floor(n);",
  text: `return \`\${n}\`.length;`,
  passed: "return takesNumber(n);",
};

/** The uses of `n`, a text. */
const TEXT_USES: Record<string, string> = {
  truthy: "return n ? 1 : 0;",
  not: "return !n ? 1 : 0;",
  plus: "return (n + 'x').length;",
  equalsEmpty: "return n === '' ? 1 : 0;",
  length: "return n.length;",
  text: `return \`\${n}\`.length;`,
  passed: "return takesText(n);",
};

/** The uses of `n` taken back as the enum by a cast: compared with the member, and as a key of an object keyed by the enum. */
const enumUsesOf = ({ enumName, member }: Kind): Record<string, string> => ({
  asMember: `return (n as ${enumName}) === ${member} ? 1 : 0;`,
  asKey: `const byMember: Partial<Record<${enumName}, number>> = {}; byMember[n as ${enumName}] = 5; return byMember[e] ?? -1;`,
});

/** The module-level text of a row: what the ways and the uses name, with `prim` as the type of each place. */
const aboveOf = ({ enumName, member, prim, fallback }: Kind): string => `enum E { Z, O }
enum S { E = "", A = "a" }
interface Box { v: ${prim} }
interface Wrap { b: Box }
interface Opt { v?: ${prim} }
class Plain { v: ${prim} = ${fallback}; }
class FromConstructor { v: ${prim}; constructor(x: ${enumName}) { this.v = x; } }
class Initialized { v: ${prim} = ${member}; }
class WithStatic { static v: ${prim} = ${fallback}; }
class WithSetter { private w: ${prim} = ${fallback}; set v(x: ${prim}) { this.w = x; } get v(): ${prim} { return this.w; } }
function id<T>(v: T): T { return v; }
function asPrim(e: ${enumName}): ${prim} { return e; }
function passed(v: ${prim}): ${prim} { return v; }
function orFallback(e: ${enumName}): ${prim} { return e || ${fallback}; }
function first(xs: ${prim}[]): ${prim} { return xs[0]; }
function listOf(e: ${enumName}): ${prim}[] { return [e]; }
function takesNumber(n: number): number { return n + 100; }
function takesText(n: string): number { return n.length + 100; }`;

const NUMBERS = { enumName: "E", prim: "number", fallback: "7", falsy: "0", uses: NUMBER_USES } as const;
const TEXTS = { enumName: "S", prim: "string", fallback: "'k'", falsy: "''", uses: TEXT_USES } as const;

const KINDS: Record<string, Kind> = {
  numberZ: { ...NUMBERS, member: "E.Z" },
  numberO: { ...NUMBERS, member: "E.O" },
  textE: { ...TEXTS, member: "S.E" },
  textA: { ...TEXTS, member: "S.A" },
};

/** The ways the member `e` reaches `n`, which is typed as the primitive. */
const WAYS: Record<string, (kind: Kind) => string> = {
  assign: ({ prim }) => `const n: ${prim} = e;`,
  reassign: ({ prim, fallback }) => `let n: ${prim} = ${fallback}; n = e;`,
  returned: () => "const n = asPrim(e);",
  generic: ({ prim }) => `const n = id<${prim}>(e);`,
  or: ({ prim, falsy }) => `const zero: ${prim} = id<${prim}>(${falsy}); const n = zero || e;`,
  orLeft: ({ prim, fallback }) => `const k: ${prim} = id<${prim}>(${fallback}); const n = e || k;`,
  and: ({ prim, fallback }) => `const k: ${prim} = id<${prim}>(${fallback}); const n = e && k;`,
  nullish: ({ enumName, prim, fallback }) =>
    `const eu = id<${enumName} | undefined>(e); const k: ${prim} = id<${prim}>(${fallback}); const n = eu ?? k;`,
  nullishRight: ({ prim }) => `const ku = id<${prim} | undefined>(undefined); const n = ku ?? e;`,
  ternary: ({ prim, fallback }) => `const k: ${prim} = id<${prim}>(${fallback}); const n = yes ? e : k;`,
  ternaryElse: ({ prim, fallback }) => `const k: ${prim} = id<${prim}>(${fallback}); const n = no ? k : e;`,
  list: ({ prim }) => `const xs: ${prim}[] = [e]; const n = xs[0];`,
  listMixed: ({ prim, fallback }) => `const k: ${prim} = id<${prim}>(${fallback}); const xs = [k, e]; const n = xs[1];`,
  push: ({ prim }) => `const xs: ${prim}[] = []; xs.push(e); const n = xs[0];`,
  listNested: ({ prim }) => `const xss: ${prim}[][] = [[e]]; const n = xss[0][0];`,
  listArgument: () => "const n = first([e]);",
  listReturned: () => "const n = listOf(e)[0];",
  listWithSpread: ({ prim, fallback }) =>
    `const ks: ${prim}[] = [${fallback}]; const xs: ${prim}[] = [...ks, e]; const n = xs[1];`,
  unshift: ({ prim, fallback }) => `const xs: ${prim}[] = [${fallback}]; xs.unshift(e); const n = xs[0];`,
  splice: ({ prim, fallback }) => `const xs: ${prim}[] = [${fallback}]; xs.splice(0, 0, e); const n = xs[0];`,
  concat: ({ prim }) => `const ks: ${prim}[] = []; const xs = ks.concat(e); const n = xs[0];`,
  elementStore: ({ prim, fallback }) => `const xs: ${prim}[] = [${fallback}]; xs[0] = e; const n = xs[0];`,
  // Here and in `fieldStoreValue`, `n` is `fallback` where the value of the store equals the member, and `falsy` where it does not.
  elementStoreValue: ({ prim, member, fallback, falsy }) =>
    `const xs: ${prim}[] = [${fallback}]; const r = (xs[0] = e); const n: ${prim} = r === ${member} ? ${fallback} : ${falsy};`,
  recordStore: ({ prim }) => `const r: Record<string, ${prim}> = {}; r['a'] = e; const n = r['a'];`,
  recordDot: ({ prim }) => `const r: Record<string, ${prim}> = {}; r.a = e; const n = r.a;`,
  recordLiteral: ({ prim }) => `const r: Record<string, ${prim}> = { a: e }; const n = r['a'];`,
  mapSet: ({ prim }) => `const m = new Map<string, ${prim}>(); m.set('a', e); const n = m.get('a')!;`,
  mapConstructor: ({ prim }) => `const m = new Map<string, ${prim}>([['a', e]]); const n = m.get('a')!;`,
  field: () => "const o: Box = { v: e }; const n = o.v;",
  fieldShorthand: () => "const v = e; const o: Box = { v }; const n = o.v;",
  fieldNested: () => "const w: Wrap = { b: { v: e } }; const n = w.b.v;",
  fieldStore: ({ fallback }) => `const o: Box = { v: ${fallback} }; o.v = e; const n = o.v;`,
  fieldStoreKey: ({ fallback }) => `const o: Box = { v: ${fallback} }; o['v'] = e; const n = o.v;`,
  fieldStoreHeldKey: ({ fallback }) =>
    `const o: Box = { v: ${fallback} }; const key = id<'v'>('v'); o[key] = e; const n = o.v;`,
  fieldStoreNested: ({ fallback }) => `const w: Wrap = { b: { v: ${fallback} } }; w.b.v = e; const n = w.b.v;`,
  fieldStoreValue: ({ prim, member, fallback, falsy }) =>
    `const o: Box = { v: ${fallback} }; const r = (o.v = e); const n: ${prim} = r === ${member} ? ${fallback} : ${falsy};`,
  classStore: () => "const c = new Plain(); c.v = e; const n = c.v;",
  thisStore: () => "const c = new FromConstructor(e); const n = c.v;",
  fieldInitializer: () => "const c = new Initialized(); const n = c.v;",
  staticStore: () => "WithStatic.v = e; const n = WithStatic.v;",
  setter: () => "const c = new WithSetter(); c.v = e; const n = c.v;",
  patternDefault: () => "const o: Opt = {}; const { v: n = e } = o;",
  listPatternDefault: ({ prim }) => `const ks: ${prim}[] = []; const [n = e] = ks;`,
  unionDeclared: ({ enumName, prim }) => `const n = id<${enumName} | ${prim}>(e);`,
  // An operator with a literal, whose type names the enum beside the literal.
  orLiteral: ({ prim, fallback }) => `const n: ${prim} = e || ${fallback};`,
  nullishLiteral: ({ enumName, prim, fallback }) =>
    `const eu = id<${enumName} | undefined>(e); const n: ${prim} = eu ?? ${fallback};`,
  nullishLiteralTaken: ({ enumName, prim, fallback }) =>
    `const eu = id<${enumName} | undefined>(undefined); const n: ${prim} = eu ?? ${fallback};`,
  ternaryLiteral: ({ prim, fallback }) => `const n: ${prim} = yes ? e : ${fallback};`,
  ternaryLiteralTaken: ({ prim, fallback }) => `const n: ${prim} = no ? e : ${fallback};`,
  andLiteral: ({ prim, fallback }) => `const n: ${prim} = e && ${fallback};`,
  orLiteralReassign: ({ prim, fallback }) => `let n: ${prim} = ${fallback}; n = e || ${fallback};`,
  orLiteralArgument: ({ fallback }) => `const n = passed(e || ${fallback});`,
  orLiteralReturned: () => "const n = orFallback(e);",
  orLiteralHeld: ({ prim, fallback }) => `const q = e || ${fallback}; const n: ${prim} = q;`,
};

/** Every member by every way in every use, of its primitive type and of the enum. */
export const rows: Row[] = Object.entries(KINDS).flatMap(([member, kind]) =>
  Object.entries(WAYS).flatMap(([way, make]) =>
    Object.entries({ ...kind.uses, ...enumUsesOf(kind) }).map(([use, body]) => ({
      title: `${member} ${way} ${use}`,
      items: { member, way, use },
      above: aboveOf(kind),
      body: `const yes: boolean = id(true); const no: boolean = id(false); const e = id<${kind.enumName}>(${kind.member}); ${make(kind)} ${body}`,
    }))
  )
);

/**
 * A member of an enum that reaches a place typed `number` or `string` with no
 * cast, by the way it gets there and by the use of it there. TypeScript takes a
 * member of an enum for a value of its number or its text.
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
  /** The function that returns the member as `prim`, and the interface whose field `v` is of type `prim`. */
  as: string;
  box: string;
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

const ABOVE = `enum E { Z, O }
enum S { E = "", A = "a" }
interface Box { v: number }
interface SBox { v: string }
function id<T>(v: T): T { return v; }
function asNumber(e: E): number { return e; }
function asText(e: S): string { return e; }
function takesNumber(n: number): number { return n + 100; }
function takesText(n: string): number { return n.length + 100; }`;

const NUMBERS = { enumName: "E", prim: "number", fallback: "7", falsy: "0", as: "asNumber", box: "Box" } as const;
const TEXTS = { enumName: "S", prim: "string", fallback: "'k'", falsy: "''", as: "asText", box: "SBox" } as const;

const KINDS: Record<string, Kind> = {
  numberZ: { ...NUMBERS, member: "E.Z", uses: NUMBER_USES },
  numberO: { ...NUMBERS, member: "E.O", uses: NUMBER_USES },
  textE: { ...TEXTS, member: "S.E", uses: TEXT_USES },
  textA: { ...TEXTS, member: "S.A", uses: TEXT_USES },
};

/** The ways the member `e` reaches `n`, which is typed as the primitive. */
const WAYS: Record<string, (kind: Kind) => string> = {
  assign: ({ prim }) => `const n: ${prim} = e;`,
  reassign: ({ prim, fallback }) => `let n: ${prim} = ${fallback}; n = e;`,
  returned: ({ as }) => `const n = ${as}(e);`,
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
  field: ({ box }) => `const o: ${box} = { v: e }; const n = o.v;`,
  fieldStore: ({ box, fallback }) => `const o: ${box} = { v: ${fallback} }; o.v = e; const n = o.v;`,
  unionDeclared: ({ enumName, prim }) => `const n = id<${enumName} | ${prim}>(e);`,
};

/** Every member by every way in every use of its primitive type. */
export const rows: Row[] = Object.entries(KINDS).flatMap(([member, kind]) =>
  Object.entries(WAYS).flatMap(([way, make]) =>
    Object.entries(kind.uses).map(([use, body]) => ({
      title: `${member} ${way} ${use}`,
      items: { member, way, use },
      above: ABOVE,
      body: `const yes: boolean = id(true); const no: boolean = id(false); const e = id<${kind.enumName}>(${kind.member}); ${make(kind)} ${body}`,
    }))
  )
);

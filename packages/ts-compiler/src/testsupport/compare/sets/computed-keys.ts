/**
 * A member reached under a computed key: members by key forms by operations.
 * In several key forms the static type of the key names another member than the
 * one the key holds.
 */
import type { Row } from "../row.js";

/** How a key that holds the name `held` is written: module-level text, statements before the use, and the expression in the brackets. */
interface Key {
  above?: string;
  bind?: string;
  key: string;
}

/** Every key form, given the name the key holds and another member's name. */
const KEYS: Record<string, (held: string, other: string) => Key> = {
  literal: (held) => ({ key: `'${held}'` }),
  constLit: (held) => ({ bind: `const k = '${held}';`, key: "k" }),
  constAsConst: (held) => ({ bind: `const k = '${held}' as const;`, key: "k" }),
  moduleConst: (held) => ({ above: `const mk = '${held}';`, key: "mk" }),
  letSame: (held) => ({ bind: `let k: '${held}' = '${held}';`, key: "k" }),
  letNarrowed: (held, other) => ({
    above: `let mk: '${other}' | '${held}' = '${other}'; function flip(): void { mk = '${held}'; }`,
    bind: `mk = '${other}'; flip();`,
    key: "mk",
  }),
  localNarrowed: (held, other) => ({
    bind: `let k: '${other}' | '${held}' = '${other}'; const f = (): void => { k = '${held}'; }; k = '${other}'; f();`,
    key: "k",
  }),
  castConst: (held, other) => ({ bind: `const k0: string = '${held}'; const k = k0 as '${other}';`, key: "k" }),
  castInline: (held, other) => ({ bind: `const k0: string = '${held}';`, key: `(k0 as '${other}')` }),
  callOther: (held, other) => ({
    above: `function pick(): '${other}' { return '${held}' as '${other}'; }`,
    bind: "const k = pick();",
    key: "k",
  }),
  callSame: (held) => ({
    above: `function pick(): '${held}' { return '${held}'; }`,
    bind: "const k = pick();",
    key: "k",
  }),
  union: (held, other) => ({
    above: `function pick(): '${other}' | '${held}' { return '${held}'; }`,
    bind: "const k = pick();",
    key: "k",
  }),
  ternary: (held, other) => ({
    bind: `const k = ctx.time >= 0 ? ('${held}' as const) : ('${other}' as const);`,
    key: "k",
  }),
};

/** The key forms whose static type names the other member. */
const TYPED_AS_OTHER: readonly string[] = ["letNarrowed", "localNarrowed", "castConst", "castInline", "callOther"];

/** The key forms of the members that are no data field: one of each way the compiler can know the name, or not. */
const SOME_KEYS: readonly string[] = ["literal", "constLit", "letSame", "callSame", "letNarrowed", "castConst"];

/**
 * The members a key names: module-level text, the statements that make the
 * object, the name the key holds and the other name, the operations by the text
 * of the key, and the key forms. `lacksOther` names the operations TypeScript
 * rejects under the other name; they are left out under `TYPED_AS_OTHER`.
 */
interface Member {
  above?: string;
  make: string;
  held: string;
  other: string;
  operations: Record<string, (key: string) => string>;
  keys?: readonly string[];
  lacksOther?: readonly string[];
}

/** The operations on an object `o` of two number members; `a` and `b` read them. */
function fieldOperations(a: string, b: string): Member["operations"] {
  return {
    read: (k) => `return o[${k}];`,
    store: (k) => `o[${k}] = 9; return ${a} * 10 + ${b};`,
    compound: (k) => `o[${k}] += 5; return ${a} * 10 + ${b};`,
    pattern: (k) => `const { [${k}]: z } = o; return z;`,
    patternDefault: (k) => `const { [${k}]: z = 7 } = o; return z;`,
    rest: (k) => `const { [${k}]: z, ...r } = o; return z * 10 + ((r as { a?: number }).a ?? 7);`,
    chain: (k) => `const q: typeof o | undefined = o; return q?.[${k}] ?? -1;`,
    twice: (k) => `return o[${k}] * 10 + o[${k}];`,
  };
}

const AB = { held: "b", other: "a" };
const FIELDS = { ...AB, operations: fieldOperations("o.a", "o.b") };
const TWO_NUMBERS = "interface P { a: number; b: number }";

const MEMBERS: Record<string, Member> = {
  iface: { above: TWO_NUMBERS, make: "const o: P = { a: 1, b: 2 };", ...FIELDS },
  klass: { above: "class P { a = 1; b = 2; }", make: "const o = new P();", ...FIELDS },
  stype: {
    above: "const S = StructType({ name: 'S1', fields: { a: 'number', b: 'number' } });",
    make: "const o = S({ a: 1, b: 2 });",
    ...FIELDS,
  },
  record: {
    make: "const o: Record<string, number> = { a: 1, b: 2 };",
    ...AB,
    operations: fieldOperations("o['a']", "o['b']"),
  },
  hostRead: { make: "const h: HostVec = { x: 1, y: 2 }; const o = { a: h.x, b: h.y };", ...FIELDS },
  link: {
    above: "interface I { x: number } interface P { a: I; b: I }",
    make: "const o: P = { a: { x: 1 }, b: { x: 2 } };",
    ...AB,
    operations: {
      store: (k) => `o[${k}].x = 9; return o.a.x * 10 + o.b.x;`,
      read: (k) => `return o[${k}].x;`,
    },
  },
  accessor: {
    above:
      "class K { v = 4; w = 6; get a(): number { return this.v; } get b(): number { return this.w; } set b(x: number) { this.w = x; } }",
    make: "const o = new K();",
    ...AB,
    operations: {
      read: (k) => `return o[${k}];`,
      store: (k) => `o[${k}] = 9; return o.w;`,
      pattern: (k) => `const { [${k}]: z } = o; return z;`,
    },
    keys: SOME_KEYS,
    // `a` has no setter.
    lacksOther: ["store"],
  },
  static: {
    above: "class K { static a = 3; static b = 5; }",
    make: "",
    ...AB,
    operations: { read: (k) => `return K[${k}];` },
    keys: SOME_KEYS,
  },
  length: {
    make: "const xs = [1, 2, 3];",
    held: "length",
    other: "a",
    operations: { read: (k) => `return xs[${k}];` },
    keys: SOME_KEYS,
    // A list has no member `a`.
    lacksOther: ["read"],
  },
};

/** Every member under each of its key forms in each of its operations, without the operations TypeScript rejects. */
export const rows: Row[] = Object.entries(MEMBERS).flatMap(([memberName, member]) =>
  (member.keys ?? Object.keys(KEYS)).flatMap((keyName) => {
    const { above, bind, key } = KEYS[keyName](member.held, member.other);
    return Object.entries(member.operations)
      .filter(([name]) => !(TYPED_AS_OTHER.includes(keyName) && member.lacksOther?.includes(name)))
      .map(([operationName, use]) => ({
        title: `${memberName} ${keyName} ${operationName}`,
        items: { member: memberName, key: keyName, operation: operationName },
        above: `${above ?? ""} ${member.above ?? ""}`,
        body: `${member.make} ${bind ?? ""} ${use(key)}`,
      }));
  })
);

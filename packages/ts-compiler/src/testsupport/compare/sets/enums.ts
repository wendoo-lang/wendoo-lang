/**
 * Members of an enum, by where the member comes from and how it is used, and a
 * string literal cast to an enum. The enums are three the source declares and
 * three of the host (`HOST_ENUMS` in `../host.js`): values that are the keys
 * (`UK`, `HK`), values that are other texts (`US`, `HX`) and values that are
 * numbers (`UN`, `HN`).
 *
 * The item `family` is `member`, `cast`, `noMember` or `fallback`. A row of the first has a
 * `source`, a row of the second a `cast`, and a row of the third, a literal that
 * is the value of no member, a `literal` and a `form`. A row of the fourth, a
 * literal to the right of an operator after a value of the enum that is nothing,
 * has an `operator` and a `literal`. All have a `use`.
 */
import type { Row } from "../row.js";

const ENUMS = `enum US { A = "x", B = "y" }
enum UN { A, B }
enum UK { a = "a", b = "b" }
interface Bag { x: number; y: number; A: number; B: number; a: number; b: number; "0": number; "1": number }
function bag(): Bag { return { x: 1, y: 2, A: 10, B: 20, a: 100, b: 200, "0": 1000, "1": 2000 }; }
function same<T>(v: T): T { return v; }
function pickUS(): US { return US.B; }
function takesUK(k: UK): number { return k === UK.a ? 1 : 2; }
function takesUS(k: US): number { return k === US.A ? 1 : 2; }`;

/** The host values a row is given, by the name of each in `args`. */
type HostValues = NonNullable<Row["hostValues"]>;
const WIDGET: HostValues = { w: "Widget" };
const MOVER: HostValues = { m: "HostMover" };

/**
 * Where a member comes from: its enum, module-level text and the statements
 * before the use, the expression, the member it is and the enum's other member.
 * TypeScript narrows a `narrowed` source to the one member.
 */
interface Source {
  enum: string;
  above?: string;
  bind?: string;
  member: string;
  is: string;
  other: string;
  narrowed?: true;
  hostValues?: HostValues;
}
const SOURCES: Record<string, Source> = {
  textMember: { enum: "US", member: "US.A", is: "US.A", other: "US.B", narrowed: true },
  textVariable: { enum: "US", bind: "let k: US = US.A; k = pickUS();", member: "k", is: "US.B", other: "US.A" },
  numberMember: { enum: "UN", member: "UN.B", is: "UN.B", other: "UN.A", narrowed: true },
  numberVariable: {
    enum: "UN",
    bind: "let k: UN = UN.A; k = UN.B;",
    member: "k",
    is: "UN.B",
    other: "UN.A",
    narrowed: true,
  },
  sameTextMember: { enum: "UK", member: "UK.b", is: "UK.b", other: "UK.a", narrowed: true },
  hostSameTextMember: { enum: "HK", member: "HK.b", is: "HK.b", other: "HK.a", narrowed: true },
  hostSameTextConst: {
    enum: "HK",
    bind: "const k: HK = HK.b;",
    member: "k",
    is: "HK.b",
    other: "HK.a",
    narrowed: true,
  },
  hostSameTextVariable: {
    enum: "HK",
    bind: "let k: HK = HK.a; k = HK.b;",
    member: "k",
    is: "HK.b",
    other: "HK.a",
    narrowed: true,
  },
  hostTextMember: { enum: "HX", member: "HX.a", is: "HX.a", other: "HX.b", narrowed: true },
  hostTextConst: { enum: "HX", bind: "const k: HX = HX.a;", member: "k", is: "HX.a", other: "HX.b", narrowed: true },
  hostTextVariable: {
    enum: "HX",
    bind: "let k: HX = HX.b; k = HX.a;",
    member: "k",
    is: "HX.a",
    other: "HX.b",
    narrowed: true,
  },
  hostTextField: { enum: "HX", member: "args.w.mode", is: "HX.a", other: "HX.b", hostValues: WIDGET },
  hostTextHookedField: { enum: "HX", member: "args.m.mode", is: "HX.a", other: "HX.b", hostValues: MOVER },
  hostTextMethod: { enum: "HX", member: "args.w.getMode()", is: "HX.b", other: "HX.a", hostValues: WIDGET },
  hostTextFunction: {
    enum: "HX",
    above: "function pickHX(): HX { return HX.b; }",
    member: "pickHX()",
    is: "HX.b",
    other: "HX.a",
  },
  hostNumberMember: { enum: "HN", member: "HN.b", is: "HN.b", other: "HN.a", narrowed: true },
  hostNumberConst: { enum: "HN", bind: "const k: HN = HN.b;", member: "k", is: "HN.b", other: "HN.a", narrowed: true },
  hostNumberField: { enum: "HN", member: "args.w.level", is: "HN.b", other: "HN.a", hostValues: WIDGET },
  hostNumberFunction: {
    enum: "HN",
    above: "function pickHN(): HN { return HN.b; }",
    member: "pickHN()",
    is: "HN.b",
    other: "HN.a",
  },
};

/**
 * What is done with the member `k`. `returns` is `number` by default. `both`
 * marks a use that compares `k` with the enum's other member, which TypeScript
 * rejects on a source narrowed to one.
 */
interface MemberUse {
  use: (k: string, source: Source) => string;
  returns?: (source: Source) => string;
  both?: true;
  hostValues?: HostValues;
}
const text = (): string => "string";
const numberOrNothing = (): string => "number | undefined";
const MEMBER_USES: Record<string, MemberUse> = {
  read: { use: (k) => `const o = bag(); return o[${k}];` },
  optionalRead: { use: (k) => `const o: Bag | undefined = bag(); return o?.[${k}];`, returns: numberOrNothing },
  store: {
    use: (k) => `const o = bag(); o[${k}] = 7; return [o.x, o.y, o.A, o.B, o.a, o.b, o["0"], o["1"]].join(":");`,
    returns: text,
  },
  pattern: { use: (k) => `const o = bag(); const { [${k}]: z } = o; return z;` },
  recordRead: {
    use: (k) =>
      `const r: Record<string, number> = { x: 1, y: 2, A: 10, B: 20, a: 100, b: 200, "0": 1000, "1": 2000 }; return r[${k}];`,
    returns: numberOrNothing,
  },
  template: { use: (k) => `return \`<\${${k}}>\`;`, returns: text },
  beforeText: { use: (k) => `return ${k} + "!";`, returns: text },
  afterText: { use: (k) => `return "<" + ${k};`, returns: text },
  toStringCall: { use: (k) => `return ${k}.toString();`, returns: text },
  join: { use: (k) => `return [${k}, ${k}].join("+");`, returns: text },
  equal: { use: (k, { is }) => `return ${k} === ${is} ? 1 : 0;` },
  notEqual: { use: (k, { is }) => `return ${k} !== ${is} ? 1 : 0;` },
  equalOther: { use: (k, { other }) => `const other = ${other}; return ${k} === other ? 1 : 0;`, both: true },
  switch: {
    use: (k, { is, other }) =>
      `const v = ${k}; switch (v) { case ${other}: return 2; case ${is}: return 1; default: return 3; }`,
    both: true,
  },
  returned: { use: (k) => `return ${k};`, returns: (source) => source.enum },
  besideAStore: {
    use: (k) =>
      `args.w.mode = HX.b; args.w.level = HN.a; return [args.w.mode === HX.b ? 1 : 0, args.w.level === HN.a ? 1 : 0, ${k} === ${k} ? 1 : 0].join(",");`,
    returns: text,
    hostValues: WIDGET,
  },
  besideAHookedStore: {
    use: (k) => `args.m.mode = HX.b; return args.m.mode === HX.b ? (${k} === ${k} ? 1 : 0) : 2;`,
    hostValues: MOVER,
  },
};
const members = Object.entries(SOURCES).flatMap(([source, s]) =>
  Object.entries(MEMBER_USES)
    .filter(([, { both }]) => !(s.narrowed && both))
    .map(
      ([use, u]): Row => ({
        title: `member ${source} ${use}`,
        items: { family: "member", source, use },
        above: `${ENUMS}\n${s.above ?? ""}`,
        returns: u.returns?.(s) ?? "number",
        hostValues: { ...s.hostValues, ...u.hostValues },
        body: `${s.bind ?? ""} ${u.use(s.member, s)}`,
      })
    )
);

/** How a string becomes a value of an enum: the statements before the use, the expression, the member of that value, and a function that takes one. */
interface Cast {
  bind?: string;
  value: string;
  is: string;
  takes: string;
}
const CASTS: Record<string, Cast> = {
  sameText: { value: '("a" as UK)', is: "UK.a", takes: "takesUK" },
  sameTextConst: { bind: 'const k = "a" as UK;', value: "k", is: "UK.a", takes: "takesUK" },
  sameTextVariable: { bind: 'let k: UK = "a" as UK;', value: "k", is: "UK.a", takes: "takesUK" },
  sameTextArgument: { value: 'same("a" as UK)', is: "UK.a", takes: "takesUK" },
  otherText: { value: '("x" as US)', is: "US.A", takes: "takesUS" },
  otherTextConst: { bind: 'const k = "x" as US;', value: "k", is: "US.A", takes: "takesUS" },
  stringVariable: { bind: 'const s: string = "a"; const k = s as UK;', value: "k", is: "UK.a", takes: "takesUK" },
};
const CAST_USES: Record<string, (cast: Cast) => string> = {
  equal: ({ value, is }) => `return ${value} === ${is} ? 1 : 0;`,
  equalReversed: ({ value, is }) => `return ${is} === ${value} ? 1 : 0;`,
  notEqual: ({ value, is }) => `return ${value} !== ${is} ? 1 : 0;`,
  switch: ({ value, is }) => `const v = ${value}; switch (v) { case ${is}: return 1; default: return 3; }`,
  argument: ({ value, takes }) => `return ${takes}(${value});`,
  read: ({ value }) => `const o = bag(); return o[${value}];`,
  template: ({ value }) => `return \`<\${${value}}>\`.length;`,
  listIncludes: ({ value, is }) => `const xs = [${is}]; return xs.includes(${value}) ? 1 : 0;`,
  listIndexOf: ({ value, is }) => `const xs = [${is}]; return xs.indexOf(${value});`,
};
/** The casts with a member of that value, joined; the text itself is returned. */
const JOINED_CASTS: Record<string, string> = {
  sameText: '["a" as UK, "b" as UK]',
  otherText: '["x" as US, "y" as US]',
  hostText: '["a" as HX, "b" as HX]',
};
const casts = Object.entries(CASTS).flatMap(([cast, c]) =>
  Object.entries(CAST_USES).map(
    ([use, write]): Row => ({
      title: `cast ${cast} ${use}`,
      items: { family: "cast", cast, use },
      above: ENUMS,
      body: `${c.bind ?? ""} ${write(c)}`,
    })
  )
);

const joinedCasts = Object.entries(JOINED_CASTS).map(
  ([cast, list]): Row => ({
    title: `cast ${cast} join`,
    items: { family: "cast", cast, use: "join" },
    above: ENUMS,
    returns: "string",
    body: `const xs = ${list}; return xs.join("+");`,
  })
);

/** A string literal cast to an enum none of whose members has that value, and a member to compare it with. `keyOfText` is the key of that member. */
const NO_MEMBER: Record<string, { cast: string; member: string }> = {
  otherText: { cast: '"q" as US', member: "US.A" },
  sameText: { cast: '"q" as UK', member: "UK.a" },
  hostText: { cast: '"q" as HX', member: "HX.a" },
  keyOfText: { cast: '"A" as US', member: "US.A" },
};
const NO_MEMBER_FORMS: Record<string, (cast: string) => { bind?: string; value: string }> = {
  inline: (cast) => ({ value: `(${cast})` }),
  const: (cast) => ({ bind: `const k = ${cast};`, value: "k" }),
  call: (cast) => ({ value: `same(${cast})` }),
};
const NO_MEMBER_USES: Record<string, { use: (value: string, member: string) => string; returns?: string }> = {
  equal: { use: (v, member) => `return ${v} === ${member} ? 1 : 0;` },
  notEqual: { use: (v, member) => `return ${v} !== ${member} ? 1 : 0;` },
  equalItself: { use: (v) => `const v = ${v}; return v === v ? 1 : 0;` },
  switch: { use: (v, member) => `const v = ${v}; switch (v) { case ${member}: return 1; default: return 3; }` },
  template: { use: (v) => `return \`<\${${v}}>\`;`, returns: "string" },
  join: { use: (v) => `return [${v}].join("+");`, returns: "string" },
};
const noMember = Object.entries(NO_MEMBER).flatMap(([literal, { cast, member }]) =>
  Object.entries(NO_MEMBER_FORMS).flatMap(([form, make]) =>
    Object.entries(NO_MEMBER_USES).map(([use, u]): Row => {
      const { bind = "", value } = make(cast);
      return {
        title: `noMember ${literal} ${form} ${use}`,
        items: { family: "noMember", literal, form, use },
        above: ENUMS,
        returns: u.returns ?? "number",
        body: `${bind} ${u.use(value, member)}`,
      };
    })
  )
);

/** The literal to the right of `??` or `||` after an index past the end of a list of the enum, and the member to compare it with. */
const FALLBACKS: Record<string, { enum: string; literal: string; member: string }> = {
  memberValue: { enum: "US", literal: "x", member: "US.A" },
  noMember: { enum: "US", literal: "none", member: "US.A" },
  keyNoValue: { enum: "US", literal: "A", member: "US.A" },
  hostMemberValue: { enum: "HX", literal: "b", member: "HX.a" },
  hostNoMember: { enum: "HX", literal: "none", member: "HX.a" },
};
const FALLBACK_USES: Record<string, { use: (value: string, member: string) => string; returns?: string }> = {
  join: { use: (v) => `return [${v}].join("+");`, returns: "string" },
  template: { use: (v) => `return \`<\${${v}}>\`;`, returns: "string" },
  equal: { use: (v, member) => `return (${v}) === ${member} ? 1 : 0;` },
};
const fallbacks = Object.entries({ coalesce: "??", or: "||" }).flatMap(([operator, sign]) =>
  Object.entries(FALLBACKS).flatMap(([literal, f]) =>
    Object.entries(FALLBACK_USES).map(
      ([use, u]): Row => ({
        title: `fallback ${operator} ${literal} ${use}`,
        items: { family: "fallback", operator, literal, use },
        above: ENUMS,
        returns: u.returns ?? "number",
        body: `const ks: ${f.enum}[] = [${f.member}]; ${u.use(`ks[5] ${sign} "${f.literal}"`, f.member)}`,
      })
    )
  )
);

/** The rows of every family. */
export const rows: Row[] = [...members, ...casts, ...joinedCasts, ...noMember, ...fallbacks];

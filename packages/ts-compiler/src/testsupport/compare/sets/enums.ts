/**
 * Members of an enum, by where the member comes from and how it is used, a string
 * literal cast to an enum, and a value of an enum cast to its number or text type or
 * stored to a static setter. The enums are three the source declares and three of
 * the host (`HOST_ENUMS` in `../host.js`): values that are the keys (`UK`, `HK`),
 * values that are other texts (`US`, `HX`) and values that are numbers (`UN`, `HN`).
 *
 * The item `family` names the family, and every row but those of
 * `staticSetter` has a `use`:
 *
 * - `member`: a member, by its `source`.
 * - `operand`: a member of an `enum` computed with, by how it is `held`: alone, or in a
 *   value whose type is the enum with a literal; and the literal, held in such a value.
 * - `heldKey`: a member of an `enum` as a key and as a separator, by how the key
 *   is `held`.
 * - `numberEntry`: an entry of a record by how it is `stored`, under the number 1,
 *   its text or a member whose value is 1 (`UN.B`, `HN.b`), used under a `key`
 *   whose value is 1.
 * - `cast`: a string `cast` to an enum.
 * - `castToValue`: a value of an `enum` cast to its number or text type, by the `operand`
 *   of the cast.
 * - `staticSetter`: a value of an `enum` stored to a static setter of its number or text
 *   type, by the `accessor` and by what is `stored`.
 * - `noMember`: a `literal` cast to an enum that is the value of no member, by its
 *   `form`.
 * - `noMemberKey`: such a `literal` as a key and as a separator, held under the type of
 *   its text: an element of a list of the enum that is cast to a list of the text.
 * - `fallback`: a `literal` to the right of an `operator` after a value of the
 *   enum that is nothing.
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
  hostTextField: { enum: "HX", member: "args.w!.mode", is: "HX.a", other: "HX.b", hostValues: WIDGET },
  hostTextHookedField: { enum: "HX", member: "args.m!.mode", is: "HX.a", other: "HX.b", hostValues: MOVER },
  hostTextMethod: { enum: "HX", member: "args.w!.getMode()", is: "HX.b", other: "HX.a", hostValues: WIDGET },
  hostTextFunction: {
    enum: "HX",
    above: "function pickHX(): HX { return HX.b; }",
    member: "pickHX()",
    is: "HX.b",
    other: "HX.a",
  },
  hostNumberMember: { enum: "HN", member: "HN.b", is: "HN.b", other: "HN.a", narrowed: true },
  hostNumberConst: { enum: "HN", bind: "const k: HN = HN.b;", member: "k", is: "HN.b", other: "HN.a", narrowed: true },
  hostNumberField: { enum: "HN", member: "args.w!.level", is: "HN.b", other: "HN.a", hostValues: WIDGET },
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
      `args.w!.mode = HX.b; args.w!.level = HN.a; return [args.w!.mode === HX.b ? 1 : 0, args.w!.level === HN.a ? 1 : 0, ${k} === ${k} ? 1 : 0].join(",");`,
    returns: text,
    hostValues: WIDGET,
  },
  besideAHookedStore: {
    use: (k) => `args.m!.mode = HX.b; return args.m!.mode === HX.b ? (${k} === ${k} ? 1 : 0) : 2;`,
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

/** The enums whose member is an operand: the member, the enum's other member, a literal that is the value of neither, and what the enum's values are. */
const OPERAND_ENUMS: Record<string, { member: string; other: string; literal: string; values: "numbers" | "texts" }> = {
  US: { member: "US.B", other: "US.A", literal: '"none"', values: "texts" },
  UN: { member: "UN.B", other: "UN.A", literal: "5", values: "numbers" },
  HX: { member: "HX.b", other: "HX.a", literal: '"none"', values: "texts" },
  HN: { member: "HN.b", other: "HN.a", literal: "5", values: "numbers" },
};
/** The statements that declare the operand `k`. */
const OPERAND_HELD: Record<string, (e: string, member: string, literal: string) => string> = {
  alone: (e, member) => `const k = same<${e}>(${member});`,
  withLiteral: (e, member, literal) => `const k = same<boolean>(true) ? same<${e}>(${member}) : ${literal};`,
  literalTaken: (e, _member, literal) => `const u = same<${e} | undefined>(undefined); const k = u ?? ${literal};`,
};
/** What is computed with `k`. `only` marks a use of a number or of a text alone. */
const OPERAND_USES: Record<
  string,
  { use: (member: string, other: string) => string; returns?: string; only?: "numbers" | "texts" }
> = {
  typeofNumber: { use: () => 'return typeof k === "number" ? 1 : 0;' },
  typeofText: { use: () => 'return typeof k === "string" ? 1 : 0;' },
  typeofNumberBranch: { use: () => 'if (typeof k === "number") return k + 1; return -1;', only: "numbers" },
  typeofTextBranch: {
    use: () => 'if (typeof k === "string") return k + "!"; return "";',
    returns: "string",
    only: "texts",
  },
  plus: { use: () => "return k + 1;", only: "numbers" },
  plusText: { use: () => 'return k + "!";', returns: "string", only: "texts" },
  times: { use: () => "return 3 * k;", only: "numbers" },
  less: { use: () => "return k < 2 ? 1 : 0;", only: "numbers" },
  lessThanMember: { use: (_member, other) => `return ${other} < k ? 1 : 0;`, only: "numbers" },
  switch: { use: (member) => `switch (k) { case ${member}: return 1; default: return 2; }` },
  negate: { use: () => "return -k;", only: "numbers" },
  template: { use: () => `return \`<\${k}>\`;`, returns: "string" },
};
const operands = Object.entries(OPERAND_ENUMS).flatMap(([name, { member, other, literal, values }]) =>
  Object.entries(OPERAND_HELD).flatMap(([held, declare]) =>
    Object.entries(OPERAND_USES)
      .filter(([, { only }]) => only === undefined || only === values)
      .map(
        ([use, u]): Row => ({
          title: `operand ${name} ${held} ${use}`,
          items: { family: "operand", enum: name, held, use },
          above: ENUMS,
          returns: u.returns ?? "number",
          body: `${declare(name, member, literal)} ${u.use(member, other)}`,
        })
      )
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

/**
 * The operand of a cast of a value of the enum `e` to its number or text type: the
 * statements before the use, and the operand. `field` is the field of the host's `Widget`
 * that has the enum; an operand that is `ofHost` is left out for an enum without one.
 */
const CAST_OPERANDS: Record<
  string,
  {
    bind?: (e: string, member: string, other: string) => string;
    operand: (literal: string, field: string) => string;
    ofHost?: true;
  }
> = {
  variable: { bind: (e, member) => `const k = same<${e}>(${member});`, operand: () => "k" },
  field: { bind: (e, member) => `const o = { k: same<${e}>(${member}) };`, operand: () => "o.k" },
  otherField: { bind: (e, _member, other) => `const o = { k: same<${e}>(${other}) };`, operand: () => "o.k" },
  element: { bind: (_e, member) => `const ks = [${member}];`, operand: () => "ks[0]" },
  withLiteral: { bind: (e, member) => `const k = same<${e}>(${member});`, operand: (literal) => `(k || ${literal})` },
  conditional: {
    bind: (e, member, other) =>
      `const k = same<${e}>(${member}); const j = same<${e}>(${other}); const yes = same<boolean>(true);`,
    operand: () => "(yes ? k : j)",
  },
  hostField: { operand: (_literal, field) => `args.w!.${field}`, ofHost: true },
};
const HOST_ENUM_FIELDS: Record<string, string> = { HX: "mode", HN: "level" };
/** What is done with the cast `v`. `only` marks a use of a number or of a text alone. */
const CAST_TO_VALUE_USES: Record<
  string,
  { use: (v: string, e: string, member: string) => string; returns?: string; only?: "numbers" | "texts" }
> = {
  plus: { use: (v) => `return ${v} + 1;`, only: "numbers" },
  floor: { use: (v) => `return Math.floor(${v});`, only: "numbers" },
  index: { use: (v) => `return [10, 20][${v}];`, only: "numbers" },
  plusText: { use: (v) => `return ${v} + "!";`, returns: "string", only: "texts" },
  upperCase: { use: (v) => `return ${v}.toUpperCase();`, returns: "string", only: "texts" },
  listIncludes: { use: (v) => `return ["y", "a"].includes(${v}) ? 1 : 0;`, only: "texts" },
  condition: { use: (v) => `return ${v} ? 1 : 0;` },
  backToEnum: { use: (v, e, member) => `return (${v} as ${e}) === ${member} ? 1 : 0;` },
};
const castsToValue = Object.entries(OPERAND_ENUMS).flatMap(([name, { member, other, literal, values }]) =>
  Object.entries(CAST_OPERANDS)
    .filter(([, { ofHost }]) => !ofHost || HOST_ENUM_FIELDS[name] !== undefined)
    .flatMap(([operand, { bind, operand: write, ofHost }]) =>
      Object.entries(CAST_TO_VALUE_USES)
        .filter(([, { only }]) => only === undefined || only === values)
        .map(([use, u]): Row => {
          const cast = `(${write(literal, HOST_ENUM_FIELDS[name])} as ${values === "numbers" ? "number" : "string"})`;
          return {
            title: `castToValue ${name} ${operand} ${use}`,
            items: { family: "castToValue", enum: name, operand, use },
            above: ENUMS,
            returns: u.returns ?? "number",
            ...(ofHost && { hostValues: WIDGET }),
            body: `${bind?.(name, member, other) ?? ""} ${u.use(cast, name, member)}`,
          };
        })
    )
);

/** The accessors of the class `Held`, whose static field `held` has the type `type`. */
const STATIC_ACCESSORS: Record<string, (type: string) => string> = {
  getterAndSetter: (type) =>
    `static set v(x: ${type}) { Held.held = x; } static get v(): ${type} { return Held.held; }`,
  setterAlone: (type) => `static set v(x: ${type}) { Held.held = x; }`,
};
/** What is stored: the member, or a value of the enum with a literal, which holds the one or the other. */
const STATIC_STORES: Record<string, (literal: string) => string> = {
  member: () => "k",
  withLiteral: (literal) => `yes ? k : ${literal}`,
  literalTaken: (literal) => `yes ? ${literal} : k`,
};
const staticSetters = ["US", "UN"].flatMap((name) =>
  Object.entries(STATIC_ACCESSORS).flatMap(([accessor, accessors]) =>
    Object.entries(STATIC_STORES).map(([stored, store]): Row => {
      const { member, literal, values } = OPERAND_ENUMS[name];
      const [type, start, use] =
        values === "numbers" ? ["number", "50", "Held.held + 1"] : ["string", '"start"', 'Held.held + "!"'];
      return {
        title: `staticSetter ${name} ${accessor} ${stored}`,
        items: { family: "staticSetter", enum: name, accessor, stored },
        above: `${ENUMS}\nclass Held { static held: ${type} = ${start}; ${accessors(type)} }`,
        returns: type,
        body: `const k = same<${name}>(${member}); const yes = same<boolean>(true); Held.v = ${store(literal)}; return ${use};`,
      };
    })
  )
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

/** The enums whose member is held as a key, each with the member. */
const HELD_ENUMS: Record<string, string> = { US: "US.B", UN: "UN.B", HX: "HX.a" };
/**
 * How a key holds the member `m` of the enum `e`: the statements before the use,
 * and the key. `typed` marks a key whose static type shows the enum.
 */
const HELD: Record<
  string,
  { bind?: (m: string, e: string) => string; key: (m: string, e: string) => string; typed?: true }
> = {
  member: { key: (m) => m, typed: true },
  variable: { bind: (m, e) => `let k: ${e} = ${m};`, key: () => "k", typed: true },
  stringVariable: { bind: (m, e) => `const k: string = (${m} as ${e} | string) as string;`, key: () => "k" },
  castToString: { key: (m, e) => `((${m} as ${e} | string) as string)` },
  typeParameter: { key: (m) => `hide(${m})`, typed: true },
  generic: { key: (m) => `same(${m})`, typed: true },
  conditional: { key: (m) => `(ctx.time > -1 ? ${m} : "x")` },
  coalesce: { bind: (m, e) => `const q: ${e} | undefined = ${m};`, key: () => '(q ?? "x")', typed: true },
  keyofCast: { key: (m, e) => `((${m} as ${e} | keyof Bag) as keyof Bag)` },
};
const NUMBERS = `const r: Record<string, number> = { x: 1, y: 2, a: 100, b: 200, "0": 1000, "1": 2000 };`;
const STORED = `[r.x, r.y, r.a, r.b, r["0"], r["1"]].join(":")`;
/** What is done under the key. `cast` marks a use that casts the key to a text type, which TypeScript rejects on a number-valued enum. */
const HELD_USES: Record<string, { use: (k: string) => string; returns?: string; cast?: true }> = {
  structRead: { use: (k) => `const o = bag(); return o[${k} as keyof Bag];`, cast: true },
  structPattern: { use: (k) => `const o = bag(); const { [${k} as keyof Bag]: z } = o; return z;`, cast: true },
  recordRead: { use: (k) => `${NUMBERS} return r[${k}];`, returns: "number | undefined" },
  recordOptionalRead: {
    use: (k) => `const o: Record<string, number> | undefined = { x: 1, y: 2, b: 200, "1": 2000 }; return o?.[${k}];`,
    returns: "number | undefined",
  },
  recordStore: { use: (k) => `${NUMBERS} r[${k}] = 7; return ${STORED};`, returns: "string" },
  recordCompoundStore: { use: (k) => `${NUMBERS} r[${k}] += 5; return ${STORED};`, returns: "string" },
  recordPattern: { use: (k) => `${NUMBERS} const { [${k}]: z } = r; return z;`, returns: "number | undefined" },
  joinSeparator: { use: (k) => `return [1, 2].join(${k} as string);`, returns: "string", cast: true },
};
const heldKeys = Object.entries(HELD_ENUMS).flatMap(([name, member]) =>
  Object.entries(HELD).flatMap(([held, h]) =>
    Object.entries(HELD_USES)
      .filter(([, { cast }]) => !(name === "UN" && h.typed && cast))
      .map(
        ([use, u]): Row => ({
          title: `heldKey ${name} ${held} ${use}`,
          items: { family: "heldKey", enum: name, held, use },
          above: `${ENUMS}\nfunction hide<T extends US | UN | HX>(v: T): T { return v; }`,
          returns: u.returns ?? "number",
          body: `${h.bind?.(member, name) ?? ""} ${u.use(h.key(member, name))}`,
        })
      )
  )
);

/** How the entry `1` of the record `r` is stored, beside others. */
const STORED_ENTRIES: Record<string, string> = {
  literal: 'const r: Record<string, number> = { "0": 100, "1": 200, x: 300 };',
  number: "const r: Record<string, number> = {}; r[1] = 5; r[2] = 6;",
  text: 'const r: Record<string, number> = {}; r["1"] = 5; r["2"] = 6;',
  member: "const r: Record<string, number> = {}; r[UN.B] = 5; r[2] = 6;",
  hostMember: "const r: Record<string, number> = {}; r[HN.b] = 5; r[2] = 6;",
  loopIndex: "const r: Record<string, number> = {}; for (let i = 0; i < 3; i++) { r[i] = i + 10; }",
};
const ENTRY_KEYS: Record<string, string> = { number: "1", text: '"1"', member: "UN.B", hostMember: "HN.b" };
const ENTRY_USES: Record<string, (k: string) => string> = {
  read: (k) => `return r[${k}] ?? -1;`,
  compoundStore: (k) => `r[${k}] += 2; return r["1"] ?? -1;`,
  pattern: (k) => `const { [${k}]: z = 9 } = r; return z;`,
  rest: (k) => `const { [${k}]: z, ...s } = r; return (z ?? 0) * 100 + (s["1"] ?? 0) * 10 + (s["2"] ?? 0);`,
};
const numberEntries = Object.entries(STORED_ENTRIES).flatMap(([stored, make]) =>
  Object.entries(ENTRY_KEYS).flatMap(([key, k]) =>
    Object.entries(ENTRY_USES).map(
      ([use, write]): Row => ({
        title: `numberEntry ${stored} ${key} ${use}`,
        items: { family: "numberEntry", stored, key, use },
        above: ENUMS,
        body: `${make} ${write(k)}`,
      })
    )
  )
);

/** The literals of `NO_MEMBER` a key holds: no member's key, and the key of the member `US.A`, whose value is `x`. */
const NO_MEMBER_KEYS: Record<string, string> = { otherText: "q", keyOfText: "A" };
const NO_MEMBER_KEY_USES: Record<string, { use: string; returns?: string }> = {
  structStore: { use: "const o = { q: 1, A: 2, x: 3 }; o[k] = 7; return o.q * 100 + o.A * 10 + o.x;" },
  structPattern: { use: "const o = { q: 1, A: 2, x: 3 }; const { [k]: z } = o; return z;" },
  recordRead: {
    use: "const r: Record<string, number> = { q: 1, A: 2, x: 3 }; return r[k];",
    returns: "number | undefined",
  },
  joinSeparator: { use: "return [1, 2].join(k);", returns: "string" },
};
const noMemberKeys = Object.entries(NO_MEMBER_KEYS).flatMap(([literal, text]) =>
  Object.entries(NO_MEMBER_KEY_USES).map(
    ([use, u]): Row => ({
      title: `noMemberKey ${literal} ${use}`,
      items: { family: "noMemberKey", literal, use },
      above: ENUMS,
      returns: u.returns ?? "number",
      body: `const es: US[] = ["${text}" as US]; const k = (es as US[] | "${text}"[] as "${text}"[])[0]; ${u.use}`,
    })
  )
);

/** The rows of every family. */
export const rows: Row[] = [
  ...members,
  ...operands,
  ...heldKeys,
  ...numberEntries,
  ...casts,
  ...joinedCasts,
  ...castsToValue,
  ...staticSetters,
  ...noMember,
  ...noMemberKeys,
  ...fallbacks,
];

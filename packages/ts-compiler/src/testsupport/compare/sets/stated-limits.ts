/**
 * The limits "Struct Fields Resolve on the Value" of
 * `.github/instructions/ts-compiler.instructions.md` states, each as a small
 * family of rows; a method under a key of several names; a member of an enum as a
 * key whose type is a string literal; and a member of a host enum by where it
 * comes from and how it is used. The item `family` names the family; the other
 * items are its own.
 */
import type { Row } from "../row.js";

/** Every pair of an entry of `a` and an entry of `b`. */
function pairs<A, B>(a: Record<string, A>, b: Record<string, B>): [string, A, string, B][] {
  return Object.entries(a).flatMap(([nameA, itemA]) =>
    Object.entries(b).map(([nameB, itemB]): [string, A, string, B] => [nameA, itemA, nameB, itemB])
  );
}

function rowOf(items: Record<string, string>, row: Omit<Row, "title" | "items">): Row {
  return { title: Object.values(items).join(" "), items, ...row };
}

// A method set to nothing on one object.
const UNSET_METHOD = `class K { a = 1; m(n: number): number { return this.a + n; } }
interface MaybeM { a: number; m?: (n: number) => number }
function unset(o: MaybeM): void { o.m = undefined; }`;
const UNSET_USES: Record<string, string> = {
  plain: "o.m(3)",
  asserted: "(o as MaybeM).m!(3)",
  optional: "(o as MaybeM).m?.(3) ?? -1",
  read: "(o as MaybeM).m ? 1 : 0",
};
const unsetMethod = Object.entries(UNSET_USES).map(([use, text]) =>
  rowOf(
    { family: "unsetMethod", use },
    { above: UNSET_METHOD, body: `const o = new K(); unset(o as MaybeM); return ${text};` }
  )
);

// A function in a field, or given by a getter, whose rest parameter is not where the method's of the static type is.
const REST_TYPES = `class M { m(...xs: number[]): number { return xs.length; } }
class Field { m: (x: number) => number = (x: number): number => x * 10; }
class Getter { get m(): (x: number) => number { return (x: number): number => x * 10; } }`;
/** How an instance `new C()` becomes the receiver `o` of type `M`. */
const REST_ENTRIES: Record<string, (made: string, call: string) => { above?: string; body: string }> = {
  assigned: (made, call) => ({ body: `const o: M = ${made}; return ${call};` }),
  argument: (made, call) => ({ above: `function f(o: M): number { return ${call}; }`, body: `return f(${made});` }),
  returned: (made, call) => ({
    above: `function make(): M { return ${made}; }`,
    body: `const o = make(); return ${call};`,
  }),
  listElement: (made, call) => ({ body: `const os: M[] = [${made}]; const o = os[0]; return ${call};` }),
};
const REST_CALLS: Record<string, string> = { plain: "o.m(3)", optional: "o.m?.(3)", literalKey: "o['m'](3)" };
const restPosition = ["Field", "Getter"].flatMap((held) =>
  pairs(REST_ENTRIES, REST_CALLS).map(([entry, write, call, text]) => {
    const { above = "", body } = write(`new ${held}()`, text);
    return rowOf({ family: "restPosition", held, entry, call }, { above: `${REST_TYPES}\n${above}`, body });
  })
);

// A `for...in` over an instance held under an interface that names an accessor or a method of its class.
const LOOP_MEMBERS: Record<string, string> = {
  method: "interface I { a: number; m(x: number): number } class C { a = 5; m(x: number): number { return x; } }",
  getter: "interface I { a: number; g: number } class C { a = 5; get g(): number { return 1; } }",
};
const COUNT_NAMES = "let n = 0; for (const k in o) { n++; } return n;";
const LOOP_ENTRIES: Record<string, { above: string; body: string }> = {
  declaration: { above: "", body: `const o: I = new C(); ${COUNT_NAMES}` },
  argument: { above: `function f(o: I): number { ${COUNT_NAMES} }`, body: "return f(new C());" },
};
const forInInstance = pairs(LOOP_MEMBERS, LOOP_ENTRIES).map(([member, types, entry, { above, body }]) =>
  rowOf({ family: "forInInstance", member, entry }, { above: `${types}\n${above}`, body })
);

// A method that stores through `this`, called as an element of a list: the list is `this`.
const LIST_CALLS: Record<string, string> = {
  literal: "return [o.w][0](3);",
  variable: "const fs: Fn[] = [o.w]; return fs[0](3);",
};
const storeOnList = Object.entries(LIST_CALLS).map(([call, text]) =>
  rowOf(
    { family: "storeOnList", call },
    {
      above: "type Fn = (n: number) => number; class W { b = 1; w(n: number): number { this.b = n; return 7; } }",
      body: `const o = new W(); ${text}`,
    }
  )
);

// A class its module does not export.
const PRIVATE_CLASS = { "lib.ts": "class H { v = 3; } export function make(): number { return new H().v; }" };
const PRIVATE_CLASS_ENTRIES: Record<string, { above: string; body: string }> = {
  alone: { above: "", body: "return make();" },
  besideOneOfItsName: { above: "class H { w = 5; }", body: "return make() * 10 + new H().w;" },
};
const privateClass = Object.entries(PRIVATE_CLASS_ENTRIES).map(([entry, { above, body }]) =>
  rowOf(
    { family: "privateClass", entry },
    { above: `import { make } from "./lib";\n${above}`, body, files: PRIVATE_CLASS }
  )
);

// A compound store under a key whose type names a field of another type than the one it holds.
const COMPOUND_FIELDS: Record<string, { bind: string; key: string; right: string; read: string; returns: string }> = {
  textHeld: { bind: "const k0: string = 's';", key: "k0 as 'n'", right: "5", read: "o.s", returns: "string" },
  numberHeld: { bind: "const k0: string = 'n';", key: "k0 as 's'", right: "'y'", read: "o.n", returns: "number" },
};
const COMPOUND_FORMS: Record<string, (key: string, right: string) => string> = {
  compound: (key, right) => `o[${key}] += ${right};`,
  writtenOut: (key, right) => `o[${key}] = o[${key}] + ${right};`,
};
const compoundOfOtherType = pairs(COMPOUND_FIELDS, COMPOUND_FORMS).map(([field, f, form, write]) =>
  rowOf(
    { family: "compoundOfOtherType", field, form },
    {
      above: "interface P { n: number; s: string }",
      returns: f.returns,
      body: `const o: P = { n: 1, s: 'x' }; ${f.bind} ${write(f.key, f.right)} return ${f.read};`,
    }
  )
);

// A method under a key of several names.
const KEY_USES: Record<string, string> = {
  read: "return typeof o[key] === 'function' ? 1 : 0;",
  call: "return o[key](3);",
  optionalCall: "return o[key]?.(3) ?? -1;",
};
const methodUnderKey = Object.entries(KEY_USES).map(([use, text]) =>
  rowOf(
    { family: "methodUnderKey", use },
    {
      above:
        "class K { a = 1; m(n: number): number { return this.a + n; } n(n: number): number { return this.a - n; } }",
      body: `const o = new K(); const key = 'm' as 'm' | 'n'; ${text}`,
    }
  )
);

/**
 * How a key of the literal type `T` holds an enum member, in a function
 * `use`: its type parameters, its parameter, the statements before the use, the
 * key, and the argument it is called with, by default the member `E.B`.
 */
interface HeldMember {
  types?: string;
  param: string;
  bind?: string;
  key: string;
  given?: string;
}
const HELD_MEMBERS: Record<string, HeldMember> = {
  any: { param: "x: any", key: "x as T" },
  unknown: { param: "x: unknown", key: "x as T" },
  text: { param: "x: E", bind: "const xs: E[] = [x]; const s = (xs as string[])[0];", key: "s as T" },
  literalVariable: { param: "x: E", bind: "let held = E.B as T;", key: "held" },
  memberTypeParameter: { types: "<X extends E.B>", param: "x: X", key: "x as T" },
  unionTypeParameter: { types: "<X extends E | string>", param: "x: X", key: "x as T" },
  intersection: { param: "x: E & 'b'", key: "x as T", given: "E.B as E & 'b'" },
  castChain: { param: "x: E", key: "(x as E | T) as T" },
  conditionalBranch: { param: "x: E", key: "x === E.B ? (x as T) : 'b'" },
  coalesceBranch: { param: "x: E", key: "(x as T | undefined) ?? 'b'" },
  hostCall: { param: "w: Widget", key: "w.getMode() as T", given: "args.w!" },
  hostListElement: { param: "w: Widget", bind: "const ms = [w.getMode()];", key: "ms[0] as T", given: "args.w!" },
};
const FIELDS = "interface P { a: number; b: number }";
const MAKE_FIELDS = "const o: P = { a: 1, b: 2 };";
const SEVERAL = "'a' | 'b'";
/** What is done under the key; `several` gives the key's type both names, where it has the one name `b` otherwise. */
const MEMBER_KEY_USES: Record<string, { above: string; make: string; use: (key: string) => string; several?: true }> = {
  read: { above: FIELDS, make: MAKE_FIELDS, use: (k) => `return o[${k}];` },
  accessorRead: {
    above:
      "class P { v = 1; get a(): number { return this.v; } set a(n: number) { this.v = n; } get b(): number { return this.v + 1; } set b(n: number) { this.v = n - 1; } }",
    make: "const o = new P();",
    use: (k) => `return o[${k}];`,
  },
  link: {
    above: "interface I { x: number } interface P { a: I; b: I }",
    make: "const o: P = { a: { x: 1 }, b: { x: 2 } };",
    use: (k) => `o[${k}].x = 9; return o.a.x * 10 + o.b.x;`,
  },
  call: {
    above: "class P { a(): number { return 1; } b(): number { return 2; } }",
    make: "const o = new P();",
    use: (k) => `return o[${k}]();`,
  },
  store: { above: FIELDS, make: MAKE_FIELDS, use: (k) => `o[${k}] = 9; return o.a * 10 + o.b;` },
  pattern: { above: FIELDS, make: MAKE_FIELDS, use: (k) => `const { [${k}]: z } = o; return z;` },
  readOfSeveral: { above: FIELDS, make: MAKE_FIELDS, use: (k) => `return o[${k}];`, several: true },
  storeOfSeveral: {
    above: FIELDS,
    make: MAKE_FIELDS,
    use: (k) => `o[${k}] = 9; return o.a * 10 + o.b;`,
    several: true,
  },
  patternOfSeveral: {
    above: FIELDS,
    make: MAKE_FIELDS,
    use: (k) => `const { [${k}]: z } = o; return z;`,
    several: true,
  },
};
const enumMemberKey = pairs(HELD_MEMBERS, MEMBER_KEY_USES).map(([held, member, use, u]) =>
  rowOf(
    { family: "enumMemberKey", held, use },
    {
      above: `enum E { A = 'a', B = 'b' } type T = ${u.several ? SEVERAL : "'b'"}; ${u.above}
function use${member.types ?? ""}(${member.param}): number { ${u.make} ${member.bind ?? ""} ${u.use(member.key)} }`,
      body: `return use(${member.given ?? "E.B"});`,
      ...(member.given === "args.w!" && { hostValues: { w: "Widget" } }),
    }
  )
);

/**
 * Where a member of a host enum comes from: the enums the source has one of,
 * the statements before the use, and the expression. The host has no field or
 * method of `HK`, no hooked field and no method of `HN`. `narrowed` marks
 * a constant TypeScript narrows to the one member `b`.
 */
const SOURCES: Record<
  string,
  {
    enums: readonly string[];
    above?: (e: string) => string;
    bind?: (e: string) => string;
    member: string;
    narrowed?: true;
  }
> = {
  constant: {
    enums: ["HK", "HX", "HN"],
    bind: (e) => `const k: ${e} = ${e}.b;`,
    member: "k",
    narrowed: true,
  },
  hookedField: { enums: ["HX"], member: "args.m!.mode" },
  plainField: { enums: ["HX", "HN"], bind: (e) => `const k = args.w!.${e === "HX" ? "mode" : "level"};`, member: "k" },
  ownField: {
    enums: ["HK", "HX", "HN"],
    above: (e) => `interface Box { k: ${e} }`,
    bind: (e) => `const box: Box = { k: ${e}.b };`,
    member: "box.k",
  },
  methodResult: { enums: ["HX"], member: "args.w!.getMode()" },
  listElement: { enums: ["HK", "HX", "HN"], bind: (e) => `const ks: ${e}[] = [${e}.b];`, member: "ks[0]" },
};
/**
 * The uses of a member of the enum `e`. An object read under the member has a
 * field for each value of the host's enums. `both` marks a use that names the
 * two members, which TypeScript rejects on a constant narrowed to one.
 */
const MEMBER_USES: Record<
  string,
  { use: (member: string, e: string) => string; returns?: (e: string) => string; both?: true }
> = {
  structKey: { use: (k) => `const o = { a: 1, b: 2, m: 3, '0': 4, '1': 5 }; return o[${k}];` },
  recordKey: { use: (k) => `const o: Record<string, number> = { a: 1, b: 2, m: 3, '0': 4, '1': 5 }; return o[${k}];` },
  equal: { use: (k, e) => `return ${k} === ${e}.b;`, returns: () => "boolean" },
  notEqual: { use: (k, e) => `return ${k} !== ${e}.b;`, returns: () => "boolean" },
  switch: {
    use: (k, e) => `switch (${k}) { case ${e}.a: return 1; case ${e}.b: return 2; default: return 3; }`,
    both: true,
  },
  returned: { use: (k) => `return ${k};`, returns: (e) => e },
  text: { use: (k) => `return \`\${${k}}\`;`, returns: () => "string" },
};
const hostEnum = pairs(SOURCES, MEMBER_USES)
  .filter(([, { narrowed }, , { both }]) => !(narrowed && both))
  .flatMap(([source, s, use, u]) =>
    s.enums.map((e) =>
      rowOf(
        { family: "hostEnum", enum: e, source, use },
        {
          above: s.above?.(e) ?? "",
          hostValues: { m: "HostMover", w: "Widget" },
          returns: u.returns?.(e) ?? "number",
          body: `${s.bind?.(e) ?? ""} ${u.use(s.member, e)}`,
        }
      )
    )
  );

/**
 * What is done with a key a `for...in` gives of a record stored under the numbers
 * 0 to 2, cast to the number `n`. Each use adds its result to the text `out`.
 */
const CAST_KEY_USES: Record<string, string> = {
  times: `out += \`\${n * 3}|\`;`,
  minus: `out += \`\${n - 1}|\`;`,
  plus: `out += \`\${n + 1}|\`;`,
  less: 'out += n < 2 ? "T" : "f";',
  equal: 'out += n == 1 ? "T" : "f";',
  notEqual: 'out += n != 1 ? "T" : "f";',
  notStrictEqual: 'out += n !== 1 ? "T" : "f";',
  listStore: `xs[n] = 9; out += \`\${xs[0]}|\`;`,
  listCompound: `xs[n] += 9; out += \`\${xs[0]}|\`;`,
  listRead: `out += \`\${xs[n]}|\`;`,
};
const forInKeyAsNumber = Object.entries(CAST_KEY_USES).map(([use, text]) =>
  rowOf(
    { family: "forInKeyAsNumber", use },
    {
      returns: "string",
      body: `const r: Record<string, number> = {}; for (let i = 0; i < 3; i++) { r[i] = i + 10; }
const xs = [7, 8, 9]; let out = ""; for (const k in r) { const n = (k as string | number) as number; ${text} } return out;`,
    }
  )
);

/** The rows of every family. */
export const rows: Row[] = [
  ...unsetMethod,
  ...restPosition,
  ...forInInstance,
  ...storeOnList,
  ...privateClass,
  ...compoundOfOtherType,
  ...methodUnderKey,
  ...enumMemberKey,
  ...hostEnum,
  ...forInKeyAsNumber,
];

/**
 * A type that contains itself, and types nested deep inside one another. Seven groups of
 * rows, each with lists of its own: an alias that comes round with no struct type
 * between, by where it is written; an alias that comes round through a struct type, by
 * the struct type and where it is written; single rows that read a value of a type of
 * the second kind; a type that ends and holds many instances of one generic, by how it
 * is written and by the number of interfaces, union members or states; a generic whose
 * instances name ever new instances; a type that ends and is nested deeper than the
 * compiler follows; and a type that needs an instance over `unknown`, by the fields
 * declared before the one that needs it.
 */
import type { Row } from "../row.js";

/** Declarations of a type `J` that contains itself with no struct type between. */
const ALIASES: Record<string, string> = {
  unionWithList: "type J = string | number | J[];",
  unionWithFunction: "type J = number | ((n: number) => J);",
  unionWithMap: "type J = number | Map<string, J>;",
  unionWithRecord: "type J = number | { [k: string]: J };",
  list: "type J = J[];",
  functionOverIt: "type J = (f: J) => number;",
  functionGivingIt: "type J = () => J;",
  map: "type J = Map<string, J>;",
  ownTypeArgument: "interface Box<T> { v: T }\ntype J = Box<J>;",
  unionWithOwnTypeArgument: "interface Box<T> { v: T }\ntype J = number | Box<J>;",
  genericInstance: "type Tree<T> = T | Tree<T>[];\ntype J = Tree<number>;",
  twoAliases: "type J = number | K[];\ntype K = string | J[];",
};

/** Where `J` is written. Each gives 1 without a value of the type. */
const PLACES: Record<string, { above?: string; body: string }> = {
  variable: { body: "const j: J | undefined = undefined; return j === undefined ? 1 : 2;" },
  list: { body: "const js: J[] = []; return js.length + 1;" },
  helperParameter: { above: "function h(js: J[]): number { return js.length + 1; }", body: "return h([]);" },
  helperResult: { above: "function h(): J[] { return []; }", body: "return h().length + 1;" },
  declaredField: { above: "class C { w = 1; j?: J; }", body: "return new C().w;" },
  parameterProperty: { above: "class C { w = 1; constructor(private j?: J) {} }", body: "return new C().w;" },
  interfaceField: { above: "interface H { w: number; j?: J }", body: "const h: H = { w: 1 }; return h.w;" },
  unionBesideAStruct: {
    above: "interface R { js: J[] }\nclass C { w = 1; v?: number | Readonly<R>; }",
    body: "return new C().w;",
  },
  nowhere: { body: "return 1;" },
};

const written: Row[] = Object.entries(ALIASES).flatMap(([alias, declared]) =>
  Object.entries(PLACES).map(([place, { above, body }]) => ({
    title: `${alias} ${place}`,
    items: { alias, place },
    above: `${declared}\n${above ?? ""}`,
    body,
  }))
);

/** Declarations of a type `T` from the struct type `s`, which has a field of type `T`. */
const COMPOSITES: Record<string, (s: string) => string> = {
  union: (s) => `type T = number | ${s};`,
  unionWithList: (s) => `type T = number | ${s}[];`,
  list: (s) => `type T = ${s}[];`,
  functionOver: (s) => `type T = (s: ${s}) => number;`,
  functionGiving: (s) => `type T = (n: number) => ${s} | undefined;`,
  map: (s) => `type T = Map<string, ${s}>;`,
};

/** The struct type that stands between: its declarations, and how it is written. */
const STRUCTS: Record<string, readonly [declared: string, written: string]> = {
  interface: ["interface R { v: number; t: T }", "R"],
  objectAlias: ["type R = { v: number; t: T };", "R"],
  class: ["class R { v = 1; t?: T; }", "R"],
  readonly: ["interface R { v: number; t: T }", "Readonly<R>"],
  pick: ['interface R { v: number; z: number; t: T }\ntype P = Pick<R, "v" | "t">;', "P"],
  genericInstance: ["interface Box<X> { v: X; t: T }", "Box<number>"],
  intersection: ["interface A { v: number }\ninterface B { t: T }\ntype AB = A & B;", "AB"],
};

const SITES: Record<string, { above?: string; body: string }> = {
  list: { body: "const ts: T[] = []; return ts.length + 1;" },
  parameterProperty: { above: "class C { constructor(public f: T[]) {} }", body: "return new C([]).f.length + 1;" },
  interfaceField: { above: "interface I { f: T[] }", body: "const i: I = { f: [] }; return i.f.length + 1;" },
};

const throughAStruct: Row[] = Object.entries(COMPOSITES).flatMap(([composite, declare]) =>
  Object.entries(STRUCTS).flatMap(([struct, [declared, name]]) =>
    Object.entries(SITES).map(([site, { above, body }]) => ({
      title: `${composite} through ${struct} ${site}`,
      items: { composite, struct, site },
      above: `${declared}\n${declare(name)}\n${above ?? ""}`,
      body,
    }))
  )
);

const VALUES: Record<string, { above: string; body: string }> = {
  interfaceWithListOfItself: {
    above: "interface N { v: number; kids: N[] }",
    body: "const n: N = { v: 1, kids: [{ v: 2, kids: [] }] }; return n.kids[0].v + n.v;",
  },
  objectAliasWithListOfItself: {
    above: "type N = { v: number; kids: N[] };",
    body: "const n: N = { v: 1, kids: [{ v: 2, kids: [] }] }; return n.kids[0].v + n.v;",
  },
  classWithItself: {
    above: "class N { v = 1; next?: N; }",
    body: "const a = new N(); a.next = new N(); return a.next.v + a.v;",
  },
  interfaceWithFunctionOverItself: {
    above: "interface N { v: number; f: (n: N) => number }",
    body: "const n: N = { v: 3, f: (m: N): number => m.v + 1 }; return n.f(n);",
  },
  objectAliasWithMapOfItself: {
    above: "type N = { v: number; m: Map<string, N> };",
    body: 'const n: N = { v: 1, m: new Map<string, N>() }; n.m.set("a", { v: 5, m: new Map<string, N>() }); return n.m.get("a")!.v;',
  },
  unionThroughReadonly: {
    above: "interface R { v: number; t: T }\ntype T = number | Readonly<R>;",
    body: "const r: T = { v: 4, t: 3 }; return (r as Readonly<R>).v + ((r as Readonly<R>).t as number);",
  },
  unionThroughPartial: {
    above: "interface R { v: number; t: T }\ntype T = number | Partial<R>;",
    body: "const r: T = { v: 4, t: 3 }; return (r as Partial<R>).v! + ((r as Partial<R>).t as number);",
  },
  unionThroughGenericInstance: {
    above: "interface Box<X> { v: X; self: T }\ntype T = number | Box<number>;",
    body: "const b: T = { v: 3, self: 4 }; return (b as Box<number>).v + ((b as Box<number>).self as number);",
  },
  unionThroughIntersection: {
    above: "interface A { a: number }\ninterface B { t: T }\ntype AB = A & B;\ntype T = number | AB;",
    body: "const b: T = { a: 3, t: 4 }; return (b as AB).a + ((b as AB).t as number);",
  },
  listThroughGenericInstance: {
    above: "interface Box<X> { v: X; all: L }\ntype L = Box<number>[];",
    body: "const xs: L = []; xs.push({ v: 2, all: [] }); return xs[0].v + xs[0].all.length;",
  },
  mapThroughReadonly: {
    above: "interface R { v: number; m: M }\ntype M = Map<string, Readonly<R>>;",
    body: 'const m: M = new Map<string, Readonly<R>>(); m.set("a", { v: 5, m }); return m.get("a")!.v;',
  },
  genericAliasInAUnion: {
    above: "type Node<X> = { v: X; kids: Tree[] };\ntype Tree = number | Node<number>;",
    body: "const n: Node<number> = { v: 1, kids: [2, { v: 3, kids: [] }] }; return n.v + n.kids.length;",
  },
  // One alias written several times in a type that does not contain itself.
  oneAliasTwice: {
    above: "type F = (n: number) => number;",
    body: "const a: F = (n: number): number => n + 1; const fs: F[] = [a, a]; const g = (h: F, k: F): number => h(1) + k(2); return g(fs[0], fs[1]);",
  },
};

const values: Row[] = Object.entries(VALUES).map(([value, row]) => ({
  title: `value ${value}`,
  items: { value },
  ...row,
}));

const upTo = (count: number, write: (i: number) => string, separator = "\n") =>
  Array.from({ length: count }, (_, i) => write(i)).join(separator);

/** `count` interfaces, `S0` the outermost and declared first, each holding `wrap` of the next. */
const chain = (count: number, wrap: (name: string) => string) =>
  Array.from(
    { length: count },
    (_, i) => `interface S${i} { v?: number; z?: number; n?: ${i < count - 1 ? wrap(`S${i + 1}`) : "number"} }`
  );
const CHAIN_BODY = "const s: S0 = { v: 4 }; return s.v! + (s.n === undefined ? 1 : 2);";

const TAG_BODY = 'const b: Tag<"t1"> = { name: "t1" }; const a: Tag<"t0"> = { kids: [b, b] }; return a.kids!.length;';
const tags = (count: number) => `type Nd = ${upTo(count, (i) => `Tag<"t${i}">`, " | ")};`;

/**
 * Types that end and hold many instances of one generic. `count` is the number of
 * interfaces, union members or states they are written with.
 */
const MANY: Record<string, (count: number) => { above: string; body: string }> = {
  readonlyChain: (count) => ({ above: chain(count, (name) => `Readonly<${name}>`).join("\n"), body: CHAIN_BODY }),
  readonlyChainInnerFirst: (count) => ({
    above: chain(count, (name) => `Readonly<${name}>`)
      .reverse()
      .join("\n"),
    body: CHAIN_BODY,
  }),
  partialChain: (count) => ({ above: chain(count, (name) => `Partial<${name}>`).join("\n"), body: CHAIN_BODY }),
  requiredChain: (count) => ({ above: chain(count, (name) => `Required<${name}>`).join("\n"), body: CHAIN_BODY }),
  pickChain: (count) => ({ above: chain(count, (name) => `Pick<${name}, "n">`).join("\n"), body: CHAIN_BODY }),
  omitChain: (count) => ({ above: chain(count, (name) => `Omit<${name}, "z">`).join("\n"), body: CHAIN_BODY }),
  interfaceUnion: (count) => ({
    above: `interface Tag<N extends string> { name?: N; kids?: Nd[] }\n${tags(count)}`,
    body: TAG_BODY,
  }),
  objectAliasUnion: (count) => ({
    above: `type Tag<N extends string> = { name?: N; kids?: Nd[] };\n${tags(count)}`,
    body: TAG_BODY,
  }),
  intersectionAliasUnion: (count) => ({
    above: `interface Base { id?: number }\ntype Tag<N extends string> = Base & { name?: N; kids?: Nd[] };\n${tags(count)}`,
    body: TAG_BODY,
  }),
  tableOfStates: (count) => ({
    above: `type Next = { ${upTo(count, (i) => `s${i}: "s${Math.min(i + 1, count - 1)}"`, "; ")} };
interface St<K extends keyof Next> { k?: K; next?: St<Next[K]> }`,
    body: 'const b: St<"s1"> = { k: "s1" }; const a: St<"s0"> = { k: "s0", next: b }; return a.next!.k!.length;',
  }),
  recursiveMappedAlias: (count) => ({
    above: `type Deep<T> = { [K in keyof T]?: Deep<T[K]> };\n${chain(count, (name) => name).join("\n")}`,
    body: "const d: Deep<S0> = { v: 7 }; return d.v!;",
  }),
};

const manyInstances: Row[] = Object.entries(MANY).flatMap(([many, write]) =>
  [12, 40].map((count) => ({
    title: `${many} of ${count}`,
    items: { many, count: `${count}` },
    ...write(count),
  }))
);

const UNUSED_VALUE = (type: string) => `const x: ${type} | undefined = undefined; return x === undefined ? 1 : 2;`;

/** Generics whose instances name ever new instances. */
const EXPANDING: Record<string, { above: string; body: string }> = {
  interface: { above: "interface X<T> { v?: T; n?: X<T[]> }", body: UNUSED_VALUE("X<number>") },
  objectAlias: { above: "type X<T> = { v?: T; n?: X<Map<string, T>> };", body: UNUSED_VALUE("X<number>") },
  ring: {
    above: "interface A<T> { v?: T; n?: B<T[]> }\ninterface B<T> { w?: T; n?: A<T> }",
    body: UNUSED_VALUE("A<number>"),
  },
  utilityType: { above: "interface X<T> { v?: T; n?: Partial<X<T[]>> }", body: UNUSED_VALUE("X<number>") },
  value: {
    above: "interface X<T> { v?: T; n?: X<T[]> }",
    body: "const x: X<number> = { v: 1, n: { v: [2, 3] } }; return x.n!.v!.length;",
  },
};

const expanding: Row[] = Object.entries(EXPANDING).map(([generic, row]) => ({
  title: `expanding ${generic}`,
  items: { expanding: generic },
  ...row,
}));

/**
 * Types that end and are nested deeper than a bound allows. Two for each of: ten instances of
 * a generic, fifty instances over plain arguments, 250 structs, 700 types. One for fifty types
 * with no struct between.
 */
const TOO_DEEP: Record<string, { above: string; body: string }> = {
  elevenInstancesOverLists: {
    above: `interface X<T> { v?: T; n?: T extends unknown${"[]".repeat(10)} ? number : X<T[]> }`,
    body: UNUSED_VALUE("X<number>"),
  },
  elevenPicksOfTwoKeys: {
    above: chain(12, (name) => `Pick<${name}, "v" | "n">`).join("\n"),
    body: CHAIN_BODY,
  },
  union51: { ...MANY.interfaceUnion(51), body: UNUSED_VALUE('Tag<"t0">') },
  states51: { ...MANY.tableOfStates(51), body: UNUSED_VALUE('St<"s0">') },
  intersectionAliases251: {
    above: `type A0 = number;\n${upTo(251, (i) => `type A${i + 1} = { a?: number } & { v?: A${i} };`)}`,
    body: UNUSED_VALUE("A251"),
  },
  generics251: {
    above: `type G0<T> = { v?: T };\n${upTo(250, (i) => `type G${i + 1}<T> = { v?: T; n?: G${i}<T> };`)}`,
    body: UNUSED_VALUE("G250<number>"),
  },
  unionOf200Intersections: {
    above: `interface Base { id?: number }
${upTo(200, (i) => `type N${i} = Base & { kind${i}?: string; kids?: Nd[] };`)}
type Nd = ${upTo(200, (i) => `N${i}`, " | ")};`,
    body: UNUSED_VALUE("N0"),
  },
  listsBetween98Intersections: {
    above: `type A0 = { a?: number } & { v?: number${"[]".repeat(12)} };
${upTo(98, (i) => `type A${i + 1} = { a?: number } & { v?: A${i}[][][][][] };`)}`,
    body: UNUSED_VALUE("A98"),
  },
  listOfLists51: { above: "", body: UNUSED_VALUE(`number${"[]".repeat(51)}`) },
};

const tooDeep: Row[] = Object.entries(TOO_DEEP).map(([deep, row]) => ({
  title: `too deep ${deep}`,
  items: { deep },
  ...row,
}));

/**
 * The fields of a type that needs `W<number>`, which holds a `Box<unknown>`. `Box<unknown>`
 * has no struct of its own, and shares its derived name with `Box<T>`.
 */
const OVER_UNKNOWN: Record<string, string> = {
  alone: "r?: W<number>;",
  afterBoxOfT: "q?: Box<T>; r?: W<number>;",
  afterUnionAndBoxOfT: "p?: W<number> | number; q?: Box<T>; r?: W<number>;",
};

const overUnknown: Row[] = Object.entries(OVER_UNKNOWN).map(([fields, declared]) => ({
  title: `over unknown ${fields}`,
  items: { overUnknown: fields },
  above: `interface Box<T> { v?: T }
interface W<K> { k?: K; b?: Box<unknown> }
interface P<T> { w: number; ${declared} }
function f<T>(x: T): number { const p: P<T> = { w: 3 }; return p.w; }`,
  body: "return f<number>(2);",
}));

export const rows: Row[] = [
  ...written,
  ...throughAStruct,
  ...values,
  ...manyInstances,
  ...expanding,
  ...tooDeep,
  ...overUnknown,
];

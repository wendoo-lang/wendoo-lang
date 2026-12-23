/**
 * A type that contains itself. Three groups of rows, each with lists of its own:
 * an alias that comes round with no struct type between, by where it is written;
 * an alias that comes round through a struct type, by the struct type and where it
 * is written; and single rows that read a value of a type of the second kind.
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

export const rows: Row[] = [...written, ...throughAStruct, ...values];

/**
 * An accessor and a method of a class reached on a value under every type it
 * can be held by: values by receivers by operations. Every value has the fields
 * `a` and `b`, a `g` and an `m`, whichever type it is held by.
 */
import type { Row } from "../row.js";

const TYPES = `interface P { a: number; b: number }
interface HasG { g: number }
interface HasM { m(n: number): number }
interface Both { a: number; b: number; g: number; m(n: number): number }
class K { a = 1; b = 2; get g(): number { return this.a + 10; } set g(v: number) { this.a = v; } m(n: number): number { return this.a * n + 1; } }
class K2 { a = 5; b = 6; get g(): number { return this.b + 20; } set g(v: number) { this.b = v; } m(n: number): number { return this.b * n + 2; } }
class RO { a = 7; b = 8; get g(): number { return this.a + this.b; } m(n: number): number { return n + 70; } }
function lit(): Both { return { a: 3, b: 4, g: 40, m: (n: number): number => n + 400 }; }`;

/** The expression that makes each value, and whether its `g` can be stored to. */
const VALUES: Record<string, { make: string; storable: boolean }> = {
  K: { make: "new K()", storable: true },
  K2: { make: "new K2()", storable: true },
  RO: { make: "new RO()", storable: false },
  lit: { make: "lit()", storable: true },
};

/**
 * How the value `v` becomes the receiver `o`: by the statements `bind` in the
 * same function, or as the parameter of a function `f` with the head `within`.
 * `above` is more module-level text.
 */
type Receiver = { above?: string } & ({ bind: string } | { within: string });

const RECEIVERS: Record<string, Receiver> = {
  own: { bind: "const o = v;" },
  both: { bind: "const o: Both = v;" },
  hasG: { bind: "const o: HasG & HasM & P = v;" },
  param: { within: "function f(o: Both): number" },
  klass: { bind: "const o: K = v;" },
  unionKK2: { bind: "const o: K | K2 = v as K | K2;" },
  unionKLit: { bind: "const o: K | Both = v;" },
  inter: { bind: "const o: Both & { tag?: number } = v;" },
  partial: { bind: "const o: Required<Partial<Both>> = v;" },
  readonlyOf: { bind: "const o: Pick<Both, 'a' | 'b' | 'g' | 'm'> = v;" },
  generic: { within: "function f<T extends Both>(o: T): number" },
  listEl: { bind: "const xs: Both[] = [v]; const o = xs[0];" },
  mapVal: { bind: "const mp = new Map<string, Both>(); mp.set('k', v); const o = mp.get('k')!;" },
  field: { above: "interface Box { h: Both }", bind: "const bx: Box = { h: v }; const o = bx.h;" },
  castFromP: { bind: "const p: P = v; const o = p as Both;" },
};

/** What is done with the receiver. `stores` marks a store to `g`, and `local` a use that also reads what only the entry sees. */
const OPERATIONS: Record<string, { use: string; stores?: true; local?: true }> = {
  readG: { use: "return o.g;" },
  storeG: { use: "o.g = 9; return v.a * 100 + v.b * 10 + (o.g > 20 ? 1 : 0);", stores: true, local: true },
  compoundG: { use: "o.g += 5; return v.a * 100 + v.b;", stores: true, local: true },
  callM: { use: "return o.m(3);" },
  callTwice: { use: "return o.m(2) * 1000 + o.m(3);" },
  patternG: { use: "const { g } = o; return g;" },
  patternDefault: { use: "const { g = 7, a } = o; return g * 100 + a;" },
  literalKeyG: { use: "return o['g'];" },
  literalKeyCall: { use: "return o['m'](3);" },
  runKeyRead: {
    use: "let key: string = 'g'; return ((o as typeof o | Record<string, number>) as Record<string, number>)[key] ?? -1;",
  },
  wideKeyRead: { use: "const key = 'g' as 'g' | 'a'; return o[key];" },
  wideKeyStore: {
    use: "const key = 'g' as 'g' | 'a'; o[key] = 9; return v.a * 100 + v.b;",
    stores: true,
    local: true,
  },
  castKeyRead: { use: "const k0: string = 'g'; return o[k0 as 'a'];" },
  castKeyStore: {
    use: "const k0: string = 'g'; o[k0 as 'a'] = 9; return v.a * 100 + v.b;",
    stores: true,
    local: true,
  },
  castKeyPattern: { use: "const k0: string = 'g'; const { [k0 as 'a']: z } = o; return z;" },
  methodValue: { use: "const f = o.m; return f(3);" },
  optCall: { use: "const q = [o, undefined][0]; return q?.m(3) ?? -1;" },
  optRead: { use: "const q = [o, undefined][0]; return q?.g ?? -1;" },
  readThenField: { use: "return o.g * 100 + o.a;" },
  instance: { use: "return (o instanceof K ? 1 : 0) + (o instanceof K2 ? 10 : 0);", local: true },
};

/** Every value under every receiver in every operation, without the stores to `RO` and the `local` uses in a function. */
export const rows: Row[] = Object.entries(VALUES).flatMap(([valueName, { make, storable }]) =>
  Object.entries(RECEIVERS).flatMap(([receiverName, receiver]) =>
    Object.entries(OPERATIONS)
      .filter(([, { stores, local }]) => (storable || !stores) && !("within" in receiver && local))
      .map(([operationName, { use }]) => {
        const title = `${valueName} ${receiverName} ${operationName}`;
        const items = { value: valueName, receiver: receiverName, operation: operationName };
        const above = `${TYPES}\n${receiver.above ?? ""}`;
        return "within" in receiver
          ? { title, items, above: `${above}\n${receiver.within} { ${use} }`, body: `const v = ${make}; return f(v);` }
          : { title, items, above, body: `const v = ${make}; ${receiver.bind} ${use}` };
      })
  )
);

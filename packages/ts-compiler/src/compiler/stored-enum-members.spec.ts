/**
 * A member of an enum stored into a list, a map, a record, a field or the
 * default of a pattern. TypeScript takes a member for a value of its number or
 * its text, so a place that names a number or a text, and none of the enums the
 * stored value's type admits, holds the member's number or text. A place that
 * names one of those enums, or neither a number nor a text, holds the member, a
 * value of its own kind.
 *
 * A member and its number or text are equal under the enum's type, so a test that
 * tells them apart returns the value: a member comes back as its key ("Two"), and
 * its number or text as that value (2).
 *
 * The set `testsupport/compare/sets/enum-as-primitive.ts` compares most of these
 * ways in more uses with TypeScript's own code.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List } from "@wendoo/core";
import { mkNativeStructValue, mkTypeId, NativeType, type Value } from "@wendoo/core/runtime";
import {
  compileEntry,
  mkUserSourceHost,
  runProgram,
  type UserSourceHost,
  type UserSourceOutcome,
} from "../testsupport/run-user-source.js";

/** Module-level text every sensor of this file has. */
const ABOVE = `enum N { Zero, Two = 2 }
enum T { None = "", Word = "word" }
interface HasNumber { v: number }
function id<V>(v: V): V { return v; }`;

/** A sensor whose `onExecute` body is `body`. */
interface Sensor {
  body: string;
  /** The return type of `onExecute`; `number` by default. */
  returns?: string;
  /** Module-level text beside `ABOVE`. */
  above?: string;
  /** The declared arguments, what their slots hold, and the host. */
  args?: string;
  slots?: readonly Value[];
  host?: UserSourceHost;
}

/** How a run of the sensor ends. The compile reports nothing. */
function outcomeOf({ body, returns = "number", above = "", args = "", slots, host }: Sensor): UserSourceOutcome {
  const compiled = compileEntry(
    {
      "entry.ts": `import { type Context, param, Sensor } from "wendoo";
${ABOVE}
${above}
export default Sensor({
  name: "stored",
  args: [${args}],
  onExecute(ctx: Context, args): ${returns} { ${body} },
});`,
    },
    host
  );
  assert.ok(compiled.kind === "program", JSON.stringify(compiled));
  assert.deepEqual(compiled.diagnostics, []);
  return runProgram(compiled.program, { host, args: slots });
}

/** What the sensor gives, as a JavaScript value; a member of an enum is its key. */
function run(sensor: Sensor): unknown {
  const outcome = outcomeOf(sensor);
  assert.ok(outcome.kind === "value", JSON.stringify(outcome));
  assert.ok(outcome.value !== undefined);
  // A result here is a number, a text, a member of an enum or nothing.
  return outcome.value.t === NativeType.Nil ? undefined : (outcome.value as { v: unknown }).v;
}

/** A sensor's argument `dial`, a host struct whose field `level` holds the member `level` of the host's enum `Level`: `off` is 0, and `high` is 4. */
function dialAt(level: string): Pick<Sensor, "args" | "slots" | "host"> {
  const kLevel = mkTypeId(NativeType.Enum, "Level");
  const kDial = mkTypeId(NativeType.Struct, "Dial");
  const host = mkUserSourceHost(({ runtime: { types } }) => {
    types.addEnumType("Level", {
      atomId: 1610,
      symbols: List.from([
        { key: "off", label: "off", value: 0 },
        { key: "high", label: "high", value: 4 },
      ]),
      defaultKey: "off",
    });
    types.addStructType("Dial", {
      atomId: 1611,
      fields: List.from([{ name: "level", typeId: kLevel, fieldIndex: 0 }]),
      fieldGetter: (source) => ({
        t: NativeType.Enum,
        typeId: kLevel,
        v: (source.native as { level: string }).level,
      }),
    });
  });
  return { args: 'param("dial", { type: "Dial" })', slots: [mkNativeStructValue(kDial, { level })], host };
}

describe("a member stored into a place of type `number` or `string`", () => {
  /** An enum, its primitive type and a value of that type that no member has. */
  interface Kind {
    e: string;
    prim: string;
    other: string;
    /** Statements that return, as one text, three uses of `held` that tell the primitive from a member. */
    uses: string;
    /** The members, falsy and truthy, and what `uses` gives for the value of each. */
    members: readonly [member: string, given: string][];
  }
  const kinds: Record<string, Kind> = {
    number: {
      e: "N",
      prim: "number",
      other: "7",
      uses: `const sum = held + 1; const zero = held === 0; return \`\${sum} \${zero} \${held ? "truthy" : "falsy"}\`;`,
      members: [
        ["N.Zero", "1 true falsy"],
        ["N.Two", "3 false truthy"],
      ],
    },
    text: {
      e: "T",
      prim: "string",
      other: '"k"',
      uses: `const sum = held + "!"; const none = held === ""; return \`\${sum} \${none} \${held ? "truthy" : "falsy"}\`;`,
      members: [
        ["T.None", "! true falsy"],
        ["T.Word", "word! false truthy"],
      ],
    },
  };
  /** Module-level text the sites name; `member` initializes the field of `Initialized`. */
  const aboveOf = ({ e, prim, other }: Kind, member: string): string => `interface Box { v: ${prim} }
interface Wrap { b: Box }
interface Opt { v?: ${prim} }
class Plain { v: ${prim} = ${other}; }
class FromThis { v: ${prim} = ${other}; constructor(m: ${e}) { this.v = m; } }
class Initialized { v: ${prim} = ${member}; }
class WithSetter {
  private w: ${prim} = ${other};
  set v(x: ${prim}) { this.w = x; }
  get v(): ${prim} { return this.w; }
}
function first(xs: ${prim}[]): ${prim} { return xs[0]; }`;
  /** Statements that store the member `m` and declare `held`, the value read back from the place. */
  const sites: Record<string, (kind: Kind) => string> = {
    "an element of a list literal": ({ prim }) => `const xs: ${prim}[] = [m]; const held = xs[0];`,
    "an element of a list literal with no declared type": ({ prim, other }) =>
      `const k = id<${prim}>(${other}); const xs = [k, m]; const held = xs[1];`,
    "an element of a list in a list": ({ prim }) => `const xss: ${prim}[][] = [[m]]; const held = xss[0][0];`,
    "an element beside a spread": ({ prim, other }) =>
      `const ks: ${prim}[] = [${other}]; const xs: ${prim}[] = [...ks, m]; const held = xs[1];`,
    "an element beside a spread in a list with no declared type": ({ prim, other }) =>
      `const ks: ${prim}[] = [${other}]; const xs = [...ks, m]; const held = xs[1];`,
    "an element of a list given to a function": () => "const held = first([m]);",
    "the argument of `push`": ({ prim }) => `const xs: ${prim}[] = []; xs.push(m); const held = xs[0];`,
    "the argument of `unshift`": ({ prim, other }) =>
      `const xs: ${prim}[] = [${other}]; xs.unshift(m); const held = xs[0];`,
    "an item of `splice`": ({ prim, other }) =>
      `const xs: ${prim}[] = [${other}]; xs.splice(0, 0, ${other}, m); const held = xs[1];`,
    "an argument of `concat`": ({ prim, other }) =>
      `const ks: ${prim}[] = [${other}]; const xs = ks.concat(m); const held = xs[1];`,
    "a store to an element of a list": ({ prim, other }) =>
      `const xs: ${prim}[] = [${other}]; xs[0] = m; const held = xs[0];`,
    "a store to an entry of a record by a key": ({ prim }) =>
      `const r: Record<string, ${prim}> = {}; r["a"] = m; const held = r["a"];`,
    "a store to an entry of a record by a name": ({ prim }) =>
      `const r: Record<string, ${prim}> = {}; r.a = m; const held = r.a;`,
    "a property of a record literal": ({ prim }) => `const r: Record<string, ${prim}> = { a: m }; const held = r["a"];`,
    "a shorthand property of a record literal": ({ prim }) =>
      `const r: Record<string, ${prim}> = { m }; const held = r["m"];`,
    "the value of `set`": ({ prim }) =>
      `const map = new Map<string, ${prim}>(); map.set("a", m); const held = map.get("a")!;`,
    "an entry of `new Map`": ({ prim }) =>
      `const map = new Map<string, ${prim}>([["a", m]]); const held = map.get("a")!;`,
    "a property of an object literal": () => "const o: Box = { v: m }; const held = o.v;",
    "a shorthand property of an object literal": () => "const v = m; const o: Box = { v }; const held = o.v;",
    "a property of an object in an object": () => "const w: Wrap = { b: { v: m } }; const held = w.b.v;",
    "a store to a field": ({ other }) => `const o: Box = { v: ${other} }; o.v = m; const held = o.v;`,
    "a store to a field by a literal key": ({ other }) =>
      `const o: Box = { v: ${other} }; o["v"] = m; const held = o.v;`,
    "a store to a field by a key in a variable": ({ other }) =>
      `const o: Box = { v: ${other} }; const key = id<"v">("v"); o[key] = m; const held = o.v;`,
    "a store to a field of a field": ({ other }) =>
      `const w: Wrap = { b: { v: ${other} } }; w.b.v = m; const held = w.b.v;`,
    "a store to a field of a class": () => "const c = new Plain(); c.v = m; const held = c.v;",
    "a store through `this`": () => "const held = new FromThis(m).v;",
    "a store through a setter": () => "const c = new WithSetter(); c.v = m; const held = c.v;",
    "the initializer of a field of a class": () => "const held = new Initialized().v;",
    "the default of an object pattern": () => "const o: Opt = {}; const { v: held = m } = o;",
    "the default of a list pattern": ({ prim }) => `const ks: ${prim}[] = []; const [held = m] = ks;`,
  };
  for (const [site, declare] of Object.entries(sites)) {
    for (const [name, kind] of Object.entries(kinds)) {
      test(`${site} holds the ${name}`, () => {
        for (const [member, given] of kind.members) {
          const body = `const m = id<${kind.e}>(${member}); ${declare(kind)} ${kind.uses}`;
          assert.equal(run({ above: aboveOf(kind, member), body, returns: "string" }), given, member);
        }
      });
    }
  }

  test("a member of one of two enums is stored as its number", () => {
    const above = "enum M { Zero, Three = 3 }";
    for (const [member, value] of [
      ["N.Two", 2],
      ["M.Three", 3],
    ] as const) {
      const declared = `const m = id<N | M>(${member}); const o: HasNumber = { v: 7 };`;
      assert.equal(run({ above, body: `${declared} const xs: number[] = [m]; return xs[0] + 1;` }), value + 1, member);
      assert.equal(run({ above, body: `${declared} o.v = m; return o.v + 1;` }), value + 1, member);
    }
  });

  test("a member is stored as its number under `number | N`, which TypeScript takes for `number`", () => {
    const above = "interface Either { v: number | N }";
    const declared = "const m = id<N>(N.Two); const o: Either = { v: m }; const xs: (number | N)[] = [m];";
    assert.equal(run({ above, body: `${declared} return o.v + 1;` }), 3);
    assert.equal(run({ above, body: `${declared} return xs[0] + 1;` }), 3);
  });

  test("a member of an enum of numbers or one of texts is stored as its number or its text", () => {
    const body = (member: string): string =>
      `const xs: (number | string)[] = [id<N | T>(${member})]; const x = xs[0];
      return typeof x === "number" ? x + 1 : x.length * 10;`;
    assert.equal(run({ body: body("N.Two") }), 3);
    assert.equal(run({ body: body("T.Word") }), 40);
  });

  test("a member of a host's enum, read from a field of the host, is stored as its number", () => {
    for (const [level, value] of [
      ["off", 0],
      ["high", 4],
    ] as const) {
      const sensor = dialAt(level);
      const declared = "const xs: number[] = [args.dial!.level]; xs.push(args.dial!.level);";
      assert.equal(run({ ...sensor, body: `${declared} return xs[0] + xs[1] + 1;` }), 2 * value + 1, level);
      assert.equal(run({ ...sensor, body: `${declared} return xs[0] ? 1 : 0;` }), value ? 1 : 0, level);
    }
  });
});

describe("a member stored into a place that keeps it", () => {
  /** An enum, two members of it, the key of the second, and the primitive type it has no member of. */
  interface Kind {
    e: string;
    first: string;
    member: string;
    key: string;
    unrelated: string;
  }
  const kinds: Record<string, Kind> = {
    number: { e: "N", first: "N.Zero", member: "N.Two", key: "Two", unrelated: "string" },
    text: { e: "T", first: "T.None", member: "T.Word", key: "Word", unrelated: "number" },
  };
  /** Module-level text the places name. */
  const aboveOf = ({ e, first, member, unrelated }: Kind): string => `interface HasE { e: ${e} }
interface Opt { e?: ${e} }
interface Either { v: ${unrelated} | ${e} }
interface Of<V> { v: V }
class Holder { e: ${e} = ${member}; }
class FromThis { e: ${e} = ${first}; constructor(m: ${e}) { this.e = m; } }
class WithSetter {
  private w: ${e} = ${first};
  set e(x: ${e}) { this.w = x; }
  get e(): ${e} { return this.w; }
}
function firstOf<V extends number | string>(xs: V[]): V { return xs[0]; }`;
  /** Statements that store the member `m` and declare `held`, typed as the enum. */
  const places: Record<string, (kind: Kind) => string> = {
    "an element of a list of the enum": ({ e }) => `const es: ${e}[] = [m]; const held = es[0];`,
    "an argument of `push` on a list of the enum": ({ e }) => `const es: ${e}[] = []; es.push(m); const held = es[0];`,
    "an argument of `unshift` on a list of the enum": ({ e, first }) =>
      `const es: ${e}[] = [${first}]; es.unshift(m); const held = es[0];`,
    "an item of `splice` on a list of the enum": ({ e, first }) =>
      `const es: ${e}[] = [${first}]; es.splice(0, 0, m); const held = es[0];`,
    "an argument of `concat` on a list of the enum": ({ e, first }) =>
      `const es: ${e}[] = [${first}]; const held = es.concat(m)[1];`,
    "a store to an element of a list of the enum": ({ e, first }) =>
      `const es: ${e}[] = [${first}]; es[0] = m; const held = es[0];`,
    "an element of a list literal of members alone": ({ first }) => `const es = [${first}, m]; const held = es[1];`,
    "a field of the enum's type": () => "const o: HasE = { e: m }; const held = o.e;",
    "a shorthand property of the enum's type": () => "const e = m; const o: HasE = { e }; const held = o.e;",
    "a store to a field of the enum's type": ({ first }) =>
      `const o: HasE = { e: ${first} }; o.e = m; const held = o.e;`,
    "a store through `this` to a field of the enum's type": () => "const held = new FromThis(m).e;",
    "a store through a setter that takes the enum": () => "const c = new WithSetter(); c.e = m; const held = c.e;",
    "the initializer of a field of the enum's type": () => "const held = new Holder().e;",
    "the default of a pattern over a field of the enum's type": () => "const o: Opt = {}; const { e: held = m } = o;",
    "the default of a pattern over a list of the enum": ({ e }) => `const es: ${e}[] = []; const [held = m] = es;`,
    "a value given to `set` of a map of the enum": ({ e }) =>
      `const map = new Map<string, ${e}>(); map.set("a", m); const held = map.get("a")!;`,
    "an entry of `new Map` of the enum": ({ e }) =>
      `const map = new Map<string, ${e}>([["a", m]]); const held = map.get("a")!;`,
    "a property of a record literal of the enum": ({ e }) =>
      `const r: Record<string, ${e}> = { a: m }; const held = r["a"];`,
    "a shorthand property of a record literal of the enum": ({ e }) =>
      `const r: Record<string, ${e}> = { m }; const held = r["m"];`,
    "a field of a union of the enum and the other primitive type": ({ first, unrelated }) =>
      `const o: Either = { v: m }; const v = o.v; const held = typeof v === "${unrelated}" ? ${first} : v;`,
    "a field whose type parameter is the enum": ({ e }) => `const o: Of<${e}> = { v: m }; const held = o.v;`,
    "a list whose element type is a type parameter": () => "const held = firstOf([m]);",
  };
  for (const [place, declare] of Object.entries(places)) {
    for (const [name, kind] of Object.entries(kinds)) {
      test(`${place} holds the member of an enum of ${name}s`, () => {
        const body = `const m = id<${kind.e}>(${kind.member}); ${declare(kind)} return held;`;
        assert.equal(run({ above: aboveOf(kind), body, returns: kind.e }), kind.key);
      });
    }
  }

  test("an inferred list of numbers and members of an enum of texts keeps the members", () => {
    const declared = "const k = id<number>(7); const m = id<T>(T.Word); const xs = [k, m];";
    assert.equal(run({ body: `${declared} return xs[1] as T;`, returns: "T" }), "Word");
    assert.equal(run({ body: `${declared} const x = xs[0]; return typeof x === "number" ? x + 1 : 0;` }), 8);
  });
});

describe("a member stored into a place that names a number or a text and an enum", () => {
  /** Statements that store the member `m` into a place of type `place` and declare `held`; `other` is a value of that type. */
  const sites: Record<string, (place: string, other: string) => string> = {
    "a list literal": (place) => `const xs: (${place})[] = [m]; const held = xs[0];`,
    "`push`": (place) => `const xs: (${place})[] = []; xs.push(m); const held = xs[0];`,
    "a store to an element": (place, other) => `const xs: (${place})[] = [${other}]; xs[0] = m; const held = xs[0];`,
    "a property of an object literal": () => "const o: Mixed = { v: m }; const held = o.v;",
    "a store to a field": (_place, other) => `const o: Mixed = { v: ${other} }; o.v = m; const held = o.v;`,
  };
  /** A value `m`, the type of the place with a value of it, and what `use` gives for `held`. */
  const cases: Record<
    string,
    { m: string; place: string; other: string; use: string; returns?: string; given: number | string }
  > = {
    "a member of `N` under `number | T` is its number": {
      m: "id<N>(N.Two)",
      place: "number | T",
      other: "7",
      use: 'return typeof held === "number" ? held + 1 : -1;',
      given: 3,
    },
    "a member of `T` under `string | N` is its text": {
      m: "id<T>(T.Word)",
      place: "string | N",
      other: '"k"',
      use: 'return typeof held === "string" ? held.length : -1;',
      given: 4,
    },
    "a member of `N` under `number | T.Word` is its number": {
      m: "id<N>(N.Two)",
      place: "number | T.Word",
      other: "7",
      use: 'return typeof held === "number" ? held + 1 : -1;',
      given: 3,
    },
    "a member of `T` under `number | T` stays the member": {
      m: "id<T>(T.Word)",
      place: "number | T",
      other: "7",
      use: "return held as T;",
      returns: "T",
      given: "Word",
    },
    "a member of `T` typed `N | T`, under `number | T`, stays the member": {
      m: "id<N | T>(T.Word)",
      place: "number | T",
      other: "7",
      use: "return held as T;",
      returns: "T",
      given: "Word",
    },
  };
  for (const [title, { m, place, other, use, returns, given }] of Object.entries(cases)) {
    for (const [site, declare] of Object.entries(sites)) {
      test(`${title}: ${site}`, () => {
        const above = `interface Mixed { v: ${place} }`;
        assert.equal(run({ above, body: `const m = ${m}; ${declare(place, other)} ${use}`, returns }), given);
      });
    }
  }
});

describe("a value that is no member, under a type that admits an enum", () => {
  test("nothing is stored as nothing, and a member beside it as its number", () => {
    const stored = (value: string): string =>
      `const m = id<N | undefined>(${value}); const xs: (number | undefined)[] = [m]; xs.push(m);`;
    assert.equal(run({ body: `${stored("undefined")} return xs[1];`, returns: "number | undefined" }), undefined);
    assert.equal(run({ body: `${stored("undefined")} return xs.length;` }), 2);
    assert.equal(run({ body: `${stored("N.Two")} return (xs[0] ?? 9) + (xs[1] ?? 9);` }), 4);
  });

  /** Statements that store `m` and declare `held`, by a store that is an assignment or a call. */
  const stores: Record<string, string> = {
    "a store to a field": "const o: MayHold = { v: 7 }; o.v = m; const held = o.v;",
    "a store to an element": "const xs: (number | undefined)[] = [7]; xs[0] = m; const held = xs[0];",
    "a store to an entry of a record":
      'const r: Record<string, number | undefined> = { a: 7 }; r["a"] = m; const held = r["a"];',
    "the value of `set`":
      'const map = new Map<string, number | undefined>([["a", 7]]); map.set("a", m); const held = map.get("a");',
    "a store through `this`": "const held = new FromThis(m).v;",
  };
  for (const [title, store] of Object.entries(stores)) {
    test(`${title} holds nothing for nothing, and the number for a member`, () => {
      const above = `interface MayHold { v: number | undefined }
class FromThis { v: number | undefined = 7; constructor(m: N | undefined) { this.v = m; } }`;
      const body = (value: string): string => `const m = id<N | undefined>(${value}); ${store} return held;`;
      assert.equal(run({ above, body: body("undefined"), returns: "number | undefined" }), undefined);
      assert.equal(run({ above, body: body("N.Two"), returns: "number | undefined" }), 2);
    });
  }

  test("a number under a union with the enum is stored as it is", () => {
    const body =
      'const m = id<number | T>(5); const xs: (number | string)[] = [m]; const x = xs[0]; return typeof x === "number" ? x : 0;';
    assert.equal(run({ body }), 5);
  });
});

describe("a store whose value is used", () => {
  const above = `class Holder {
  v: number = 7;
  byName(m: N): N { return (this.v = m); }
  byKey(m: N): N { return (this["v"] = m); }
}
class WithSetter {
  private w: number = 7;
  set v(x: number) { this.w = x; }
  get v(): number { return this.w; }
}`;
  /** A store of the member `m`, which gives `r`, and the place it goes to. */
  const stores: Record<string, readonly [store: string, place: string]> = {
    "to a field": ["const o: HasNumber = { v: 7 }; const r = (o.v = m);", "o.v"],
    "to an element of a list": ["const xs: number[] = [7]; const r = (xs[0] = m);", "xs[0]"],
    "to an entry of a record": ['const e: Record<string, number> = {}; const r = (e["a"] = m);', 'e["a"]'],
    "to a field through `this`": ["const c = new Holder(); const r = c.byName(m);", "c.v"],
    "to a field through `this` by a literal key": ["const c = new Holder(); const r = c.byKey(m);", "c.v"],
    "through a setter": ["const c = new WithSetter(); const r = (c.v = m);", "c.v"],
  };
  for (const [title, [store, place]] of Object.entries(stores)) {
    test(`${title}: the value is the member, and the place holds the number`, () => {
      const declared = `const m = id<N>(N.Two); ${store}`;
      assert.equal(run({ above, body: `${declared} return r;`, returns: "N" }), "Two");
      assert.equal(run({ above, body: `${declared} return ${place} + 1;` }), 3);
    });
  }
});

describe("the parts of a store of a member", () => {
  const above = `interface Pair { v: number; w: number }
let log = "";
function mark<V>(tag: string, v: V): V { log += tag; return v; }`;
  /**
   * A store whose parts are marked "a", "b" and on in source order, the place it
   * goes to, and the marks in the order the parts run.
   */
  const stores: Record<string, readonly [store: string, place: string, order: string]> = {
    "to an element of a list": [
      'const xs: number[] = [7, 7]; mark("a", xs)[mark("b", 1)] = mark("c", m);',
      "xs[1]",
      "abc",
    ],
    "to a field": ['const o: HasNumber = { v: 7 }; mark("a", o).v = mark("b", m);', "o.v", "ab"],
    "by `push`": ['const xs: number[] = []; mark("a", xs).push(mark("b", m));', "xs[0]", "ab"],
    "by `set`": [
      'const map = new Map<string, number>(); mark("a", map).set(mark("b", "k"), mark("c", m));',
      'map.get("k")!',
      "abc",
    ],
    "by `unshift`": ['const xs: number[] = [7]; mark("a", xs).unshift(mark("b", m));', "xs[0]", "ab"],
    "by `splice`": [
      'const xs: number[] = [7]; mark("a", xs).splice(mark("b", 0), mark("c", 0), mark("d", 5), mark("e", m));',
      "xs[1]",
      "abcde",
    ],
    "by `concat`": [
      'const ks: number[] = [7]; const xs = mark("a", ks).concat(mark("b", m), mark("c", 5));',
      "xs[1]",
      "abc",
    ],
    "by `new Map`": [
      'const map = new Map<string, number>([[mark("a", "j"), mark("b", 5)], [mark("c", "k"), mark("d", m)]]);',
      'map.get("k")!',
      "abcd",
    ],
    "by an object literal": ['const o: Pair = { w: mark("a", 5), v: mark("b", m) };', "o.v", "ab"],
    "by a list literal": ['const xs: number[] = [mark("a", m), mark("b", 3), mark("c", m)];', "xs[2]", "abc"],
  };
  for (const [title, [store, place, order]] of Object.entries(stores)) {
    test(`${title}: each runs once, in source order`, () => {
      const declared = `const m = id<N>(N.Two); ${store}`;
      assert.equal(run({ above, body: `${declared} return log;`, returns: "string" }), order);
      assert.equal(run({ above, body: `${declared} return ${place} + 1;` }), 3);
    });
  }
});

/**
 * A member stored under its primitive type is held as its number or its text. Under
 * the enum's type that value stands for the member: the enum's `===`, and its
 * conversion to a text, take a number or a text for the member it is the value of.
 */
describe("a stored member taken back as the enum", () => {
  /** An enum, its primitive type, the member that is stored, another one, and the text of the stored one's value. */
  interface Kind {
    e: string;
    prim: string;
    member: string;
    another: string;
    text: string;
  }
  const kinds: Record<string, Kind> = {
    number: { e: "N", prim: "number", member: "N.Two", another: "N.Zero", text: "2" },
    text: { e: "T", prim: "string", member: "T.Word", another: "T.None", text: "word" },
  };
  for (const [name, { e, prim, member, another, text }] of Object.entries(kinds)) {
    const stored = `const m = id<${e}>(${member}); const a = id<${e}>(${another}); const xs: ${prim}[] = [a, m];`;

    test(`a search of a list of ${name}s for the member finds it`, () => {
      const pushedOnce = `const m = id<${e}>(${member}); const xs: ${prim}[] = [];
        if (!xs.includes(m)) xs.push(m);
        if (!xs.includes(m)) xs.push(m);
        return xs.length;`;
      assert.equal(run({ body: pushedOnce }), 1);
      assert.equal(run({ body: `${stored} return xs.indexOf(m);` }), 1);
      assert.equal(run({ body: `${stored} xs.push(m); return xs.lastIndexOf(m);` }), 2);
      assert.equal(run({ body: `${stored} xs.pop(); return xs.indexOf(m);` }), -1);
    });

    test(`a cast of the stored ${name} back to the enum is the member`, () => {
      assert.equal(run({ body: `${stored} return (xs[1] as ${e}) === ${member} ? 1 : 0;` }), 1);
      assert.equal(run({ body: `${stored} return (xs[1] as ${e}) === ${another} ? 1 : 0;` }), 0);
      const switched = `switch (xs[1] as ${e}) { case ${another}: return 1; case ${member}: return 2; default: return 3; }`;
      assert.equal(run({ body: `${stored} ${switched}` }), 2);
      assert.equal(run({ body: `${stored} return \`\${xs[1] as ${e}}\`;`, returns: "string" }), text);
    });

    test(`a list of the enum written through a variable typed as a list of ${name}s holds the member`, () => {
      const written = `const m = id<${e}>(${member}); const es: ${e}[] = [${another}]; const ps: ${prim}[] = es; ps[0] = m;`;
      assert.equal(run({ body: `${written} return es[0] === ${member} ? 1 : 0;` }), 1);
      assert.equal(run({ body: `${written} return es.includes(${member}) ? 1 : 0;` }), 1);
      assert.equal(run({ body: `${written} return es.includes(${another}) ? 1 : 0;` }), 0);
    });
  }

  // TypeScript takes a `number` for an enum of numbers, and no `string` for an enum of texts.
  test("a stored number read into a list of the enum equals the member", () => {
    const body = "const xs: number[] = [id<N>(N.Two)]; const es: N[] = [xs[0]]; return es[0] === N.Two ? 1 : 0;";
    assert.equal(run({ body }), 1);
  });

  for (const [name, { e, prim, member, another, text }] of Object.entries(kinds)) {
    const declared = `const m = id<${e}>(${member}); const a = id<${e}>(${another});`;

    test(`a search finds a ${name} stored by a store to an element`, () => {
      const body = `${declared} const xs: ${prim}[] = [a, a]; xs[1] = m;`;
      assert.equal(run({ body: `${body} return xs.indexOf(m);` }), 1);
      assert.equal(run({ body: `${body} return xs.includes(m) ? 1 : 0;` }), 1);
    });

    test(`a list of the enum pushed to through a list of ${name}s holds the member`, () => {
      const above = `function pushTo(ps: ${prim}[], x: ${e}): void { ps.push(x); }`;
      const body = `${declared} const es: ${e}[] = [${another}]; pushTo(es, m);`;
      assert.equal(run({ above, body: `${body} return es[1] === ${member} ? 1 : 0;` }), 1);
      assert.equal(run({ above, body: `${body} return es.filter((x) => x === ${member}).length;` }), 1);
      assert.equal(run({ above, body: `${body} return \`\${es[1]}\`;`, returns: "string" }), text);
    });

    test(`a field of the enum written as a ${name} through a type parameter holds the member`, () => {
      const above = `interface Box { v: ${prim} }
interface EnumBox { v: ${e} }
function put<B extends Box>(b: B, x: ${e}): B { b.v = x; return b; }`;
      const body = `${declared} const o: EnumBox = { v: ${another} }; const held = put(o, m).v;`;
      assert.equal(run({ above, body: `${body} return held === ${member} ? 1 : 0;` }), 1);
      assert.equal(run({ above, body: `${body} return \`\${held}\`;`, returns: "string" }), text);
      const switched = `switch (held) { case ${another}: return 1; case ${member}: return 2; default: return 3; }`;
      assert.equal(run({ above, body: `${body} ${switched}` }), 2);
    });

    test(`the cast of a stored ${name}, held in a variable and passed to a function, is the member`, () => {
      const above = `function isMember(x: ${e}): number { return x === ${member} ? 1 : 0; }`;
      const body = `${declared} const xs: ${prim}[] = [a, m]; const held = xs[1] as ${e};`;
      assert.equal(run({ above, body: `${body} return held === ${member} ? 1 : 0;` }), 1);
      assert.equal(run({ above, body: `${body} return isMember(held);` }), 1);
      assert.equal(run({ above, body: `${body} return isMember(xs[0] as ${e});` }), 0);
    });

    test(`a loop over a list of ${name}s cast to a list of the enum gives the members`, () => {
      const loop = `let count = 0; for (const x of xs as ${e}[]) { if (x === ${member}) count += 1; } return count;`;
      assert.equal(run({ body: `${declared} const xs: ${prim}[] = [m, a, m]; ${loop}` }), 2);
    });

    test(`\`!==\` between a stored ${name} and a member goes by the value`, () => {
      const body = `${declared} const xs: ${prim}[] = [m];`;
      assert.equal(run({ body: `${body} return (xs[0] as ${e}) !== ${member} ? 1 : 0;` }), 0);
      assert.equal(run({ body: `${body} return (xs[0] as ${e}) !== ${another} ? 1 : 0;` }), 1);
    });
  }

  test("a list of numbers held as a list of the enum holds the members", () => {
    const body = "const xs: number[] = [id<N>(N.Two)]; const es: N[] = xs;";
    assert.equal(run({ body: `${body} return es[0] === N.Two ? 1 : 0;` }), 1);
    assert.equal(run({ body: `${body} return es.indexOf(N.Two);` }), 0);
  });

  test("arithmetic on a stored number taken back as the enum computes with it", () => {
    const body = "const xs: number[] = [id<N>(N.Two)]; const es: N[] = [xs[0]];";
    assert.equal(run({ body: `${body} return (xs[0] as N) + 1;` }), 3);
    assert.equal(run({ body: `${body} return es[0] * 5;` }), 10);
  });
});

/**
 * A key of an object is the text of the member's value, so a stored number, a
 * stored text and the member itself name one entry.
 */
describe("a stored member taken back as the enum, as the key of an object keyed by the enum", () => {
  /** The object types keyed by the enum `e`: `R`, each entry of which can be absent, and `Full`, which has them all. */
  const objects: Record<string, (e: string) => string> = {
    "`Partial<Record<E, number>>`": (e) => `type R = Partial<Record<${e}, number>>; type Full = Record<${e}, number>;`,
    "`{ [K in E]?: number }`": (e) => `type R = { [K in ${e}]?: number }; type Full = { [K in ${e}]: number };`,
  };
  /** Statements that declare the key `k`, whose value is that of the member `m`. */
  const keys: Record<string, { e: string; member: string; declare: string }> = {
    "a stored number, by a cast": {
      e: "N",
      member: "N.Two",
      declare: "const xs: number[] = [m]; const k = xs[0] as N;",
    },
    "a stored number, with no cast": {
      e: "N",
      member: "N.Two",
      declare: "const xs: number[] = [m]; const es: N[] = [xs[0]]; const k = es[0];",
    },
    "a stored number that is 0, by a cast": {
      e: "N",
      member: "N.Zero",
      declare: "const xs: number[] = [m]; const k = xs[0] as N;",
    },
    "a member of an enum of numbers": { e: "N", member: "N.Two", declare: "const k = m;" },
    "a stored text, by a cast": {
      e: "T",
      member: "T.Word",
      declare: "const xs: string[] = [m]; const k = xs[0] as T;",
    },
    "a member of an enum of texts": { e: "T", member: "T.Word", declare: "const k = m;" },
  };
  /** Statements that use the key `k` of the object `r`, and what they return. */
  const uses: Record<string, readonly [body: string, given: number]> = {
    "a store": ["r[k] = 5; return r[m] ?? -1;", 5],
    "a read": ["r[m] = 5; return r[k] ?? -1;", 5],
    "a read of an absent entry": ["return r[k] ?? -1;", -1],
    "a compound store": ["const full = {} as Full; full[m] = 5; full[k] += 2; return full[m];", 7],
    "an object pattern": ["r[m] = 5; const { [k]: v } = r; return v ?? -1;", 5],
    "`?.[ ]`": ["r[m] = 5; const o = id<R | undefined>(r); return o?.[k] ?? -1;", 5],
  };
  for (const [object, typesOf] of Object.entries(objects)) {
    for (const [key, { e, member, declare }] of Object.entries(keys)) {
      test(`${key} is the key the member is, on ${object}`, () => {
        for (const [use, [body, given]] of Object.entries(uses)) {
          const declared = `const m = id<${e}>(${member}); ${declare} const r: R = {};`;
          assert.equal(run({ above: typesOf(e), body: `${declared} ${body}` }), given, use);
        }
      });
    }
  }

  test("a stored number of a host's enum is the key the host's member is", () => {
    for (const level of ["off", "high"]) {
      const sensor = {
        ...dialAt(level),
        above: 'import { Level } from "wendoo";\ntype R = Partial<Record<Level, number>>;',
      };
      const declared = "const m = args.dial!.level; const xs: number[] = [m]; const r: R = {};";
      assert.equal(run({ ...sensor, body: `${declared} r[xs[0] as Level] = 5; return r[m] ?? -1;` }), 5, level);
      assert.equal(run({ ...sensor, body: `${declared} r[m] = 5; return r[xs[0] as Level] ?? -1;` }), 5, level);
    }
  });

  describe("under an enum of numbers", () => {
    const above = `enum E { Z, O, T }
enum D { H = 0.5, N = -2 }
interface Part { v: number }
type Counts = Partial<Record<E, number>>;
type Parts = Partial<Record<E, Part>>;
type Calls = Partial<Record<E, () => number>>;`;

    test("a number that is the value of no member is a key of its own", () => {
      const declared = "const xs: number[] = [7]; const r: Counts = {}; r[E.Z] = 1; r[E.O] = 2; r[E.T] = 3;";
      const members = "return r[E.Z]! * 100 + r[E.O]! * 10 + r[E.T]!;";
      assert.equal(run({ above, body: `${declared} return r[xs[0] as E];`, returns: "number | undefined" }), undefined);
      assert.equal(run({ above, body: `${declared} r[xs[0] as E] = 5; return r[xs[0] as E] ?? -1;` }), 5);
      assert.equal(run({ above, body: `${declared} r[xs[0] as E] = 5; ${members}` }), 123);
    });

    for (const [value, member] of [
      ["fractional", "D.H"],
      ["negative", "D.N"],
    ] as const) {
      test(`a stored member whose value is ${value} is the key the member is`, () => {
        const declared = `const m = id<D>(${member}); const xs: number[] = [m]; const r: Partial<Record<D, number>> = {};`;
        assert.equal(run({ above, body: `${declared} r[xs[0] as D] = 5; return r[m] ?? -1;` }), 5);
        assert.equal(run({ above, body: `${declared} r[m] = 5; return r[xs[0] as D] ?? -1;` }), 5);
      });
    }

    // An index past the end of a list reads nothing, which no member's text names.
    test("a key that is nothing faults, in a read and in a store", () => {
      const declared = "const es: E[] = [E.O]; const r: Counts = {}; const k = es[3]!;";
      assert.equal(outcomeOf({ above, body: `${declared} return r[k] ?? -1;` }).kind, "fault");
      assert.equal(outcomeOf({ above, body: `${declared} r[k] = 5; return 1;` }).kind, "fault");
    });

    test("a stored number is the key of a link of a nested store", () => {
      const body = `const m = id<E>(E.O); const xs: number[] = [m]; const o: Parts = {};
        o[E.Z] = { v: 1 }; o[m] = { v: 2 }; o[xs[0] as E]!.v = 5;`;
      assert.equal(run({ above, body: `${body} return o[m]!.v;` }), 5);
      assert.equal(run({ above, body: `${body} return o[E.Z]!.v;` }), 1);
    });

    test("a stored number is the key of a call", () => {
      const body = `const m = id<E>(E.O); const xs: number[] = [m]; const o: Calls = {};
        o[E.Z] = () => 1; o[m] = () => 5; return o[xs[0] as E]!();`;
      assert.equal(run({ above, body }), 5);
    });
  });
});

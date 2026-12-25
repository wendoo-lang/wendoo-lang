/**
 * A store through a member chain (`a.b.x = v`) stores each link of the chain back
 * into the value it was read from, innermost first, with `SET_FIELD_BACK`. The
 * instruction stores where that value is a struct whose own type has a field
 * setter and declares the name, and on any other value it stores nothing
 * ("Generic field access" in docs/specs/contracts/vm-contract.md).
 *
 * The host of these tests is the one of `src/testsupport/compare/host.ts`.
 * `HostMover` and `HostTwin` are HOOKED: a read of a field that holds a plain
 * struct gives a copy, and a store goes through the setter to the host object. A
 * mover starts with `pos` {x: 1, y: 2}, `facing` {x: 1, y: 0}, which is read-only,
 * and `twin`, a host object of its own with the same `pos` and `facing`. A
 * `HostCarrier` is hooked too, and its read-only `body` holds a `HostTwin`. A HIDING
 * type is a type of user code that shows neither the hooks nor the read-only field.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Op } from "@wendoo/core/runtime";
import type { Row } from "../testsupport/compare/row.js";
import { runRow } from "../testsupport/compare/run-row.js";
import { compileUserSource } from "../testsupport/run-user-source.js";
import { LoweringDiagCode } from "./diag-codes.js";

/** What a sensor gives, with the mover `args.m`, and the calls of host field setters it makes, a rejected one included. */
interface Seen {
  end: string;
  sets: string[];
}

function run(above: string, body: string, more: Partial<Row> = {}): Seen {
  const { end, hostLog } = runRow({ title: "store", above, body, hostValues: { m: "HostMover" }, ...more });
  return {
    end: end.kind === "value" ? end.text : end.kind === "diagnostics" ? codesText(end.diagnostics) : end.kind,
    sets: (hostLog ?? []).filter((call) => call.startsWith("set ")),
  };
}

function codesText(diagnostics: readonly { code: number }[]): string {
  return `refused ${diagnostics.map(({ code }) => code).join(",")}`;
}

/** The two numbers of `struct`, as one: 52 for {x: 5, y: 2}. */
const xy = (struct: string): string => `${struct}.x * 10 + ${struct}.y`;

const HAS_POS = "interface HasPos { pos: HostVec }";

/** The ways a host object stands under a hiding type as `h`: module-level text, given the text of the store, and the body that runs it. */
const HIDING: Record<string, (store: string) => [above: string, body: string]> = {
  "an interface, by a variable": (store) => [HAS_POS, `const h: HasPos = args.m; ${store}`],
  "an interface, by a cast": (store) => [HAS_POS, store.replaceAll("h.", "(args.m as HasPos).")],
  "a union with a plain type": (store) => [HAS_POS, `const h: HostMover | HasPos = args.m; ${store}`],
  "a generic constraint": (store) => [
    `${HAS_POS} function go<T extends HasPos>(h: T): void { ${store} }`,
    "go(args.m);",
  ],
  "a class field typed by an interface": (store) => [
    `${HAS_POS} class Owner { constructor(public h: HasPos) {} go(): void { ${store.replaceAll("h.", "this.h.")} } }`,
    "new Owner(args.m).go();",
  ],
};

describe("a nested store into a host object held under a hiding type", () => {
  for (const [title, held] of Object.entries(HIDING)) {
    test(`${title}: the store reaches the host object`, () => {
      const [above, body] = held("h.pos.x = 5;");
      assert.deepEqual(run(above, `${body} return ${xy("args.m.pos")};`), {
        end: "52",
        sets: ["set HostMover.pos = {x: 5, y: 2}"],
      });
    });
  }

  test("two hooked links are both stored back, innermost first", () => {
    const above = "interface Twin { pos: HostVec } interface HasTwin { twin: Twin }";
    const { end, sets } = run(above, `const h: HasTwin = args.m; h.twin.pos.x = 5; return ${xy("args.m.twin.pos")};`);
    assert.equal(end, "52");
    assert.deepEqual(
      sets.map((set) => set.split(" = ")[0]),
      ["set HostTwin.pos", "set HostMover.twin"]
    );
  });
});

describe("a nested store into a host object: other forms of the store", () => {
  /** The name of the link is known when the program is compiled, and a class of the program has an accessor of it. */
  test("a link under a certain key, beside a class with an accessor of its name, reaches the host object", () => {
    const above = `class Own { held: HostVec = { x: 1, y: 2 }; get pos(): HostVec { return this.held; } }`;
    const body = `const own = new Own(); const k = "pos"; args.m[k].x = 5; return (${xy("args.m.pos")}) * 10 + own.pos.x;`;
    assert.deepEqual(run(above, body), { end: "521", sets: ["set HostMover.pos = {x: 5, y: 2}"] });
  });

  /** The host's method gives a text of four characters. */
  test("an awaited right side, under a hiding type: the store reaches the host object", () => {
    const body = `const h: HasPos = args.m; h.pos.x = (await args.w.fetchData("u")).length; return ${xy("args.m.pos")};`;
    assert.deepEqual(run(HAS_POS, body, { async: true, hostValues: { m: "HostMover", w: "Widget" } }), {
      end: "42",
      sets: ["set HostMover.pos = {x: 4, y: 2}"],
    });
  });
});

describe("a nested store into a plain object", () => {
  test("held under a hooked type: the struct the right side put in the link stays there", () => {
    const body = `const o: HasPos = { pos: { x: 1, y: 2 } }; const h = o as unknown as HostMover; const before = o.pos;
h.pos.x = (h.pos = { x: 7, y: 8 }).y; return (${xy("o.pos")}) * 100 + ${xy("before")};`;
    assert.deepEqual(run(HAS_POS, body), { end: "7882", sets: [] });
  });

  /** Each link of `o.a.b.c`, by the way it is written; `k*` are variables of type string that hold the names. */
  const LINKS: Record<string, readonly string[]> = {
    "by name": [".a", ".b", ".c"],
    "by a literal key": ['["a"]', '["b"]', '["c"]'],
    "by a key that is not certain": ['[ka as "a"]', '[kb as "b"]', '[kc as "c"]'],
  };
  const above = `interface C { x: number } interface B { x: number; c: C } interface A { x: number; b: B }
interface O { a: A }
function store(o: O, ka: string, kb: string, kc: string): void { STORE }`;
  for (const [way, links] of Object.entries(LINKS)) {
    for (const count of [1, 2, 3]) {
      test(`${count} plain links ${way}: the store lands, and each link has one SET_FIELD_BACK`, () => {
        const source = above.replace("STORE", `o${links.slice(0, count).join("")}.x = 5;`);
        const body = `const o: O = { a: { x: 1, b: { x: 2, c: { x: 3 } } } }; store(o, "a", "b", "c");
return o.a.x * 100 + o.a.b.x * 10 + o.a.b.c.x;`;
        assert.equal(run(source, body).end, ["", "523", "153", "125"][count]);
        assert.equal(storeBacks(source).length, count);
      });
    }
  }
});

/**
 * The three instructions that end in each `SET_FIELD_BACK` of the function
 * `store` of module-level `above`, by name.
 */
function storeBacks(above: string): string[][] {
  const compiled = compileUserSource(`import { Sensor, type Context } from "wendoo";
${above}
export default Sensor({
  name: "ops",
  onExecute(ctx: Context): number { return 1; },
});
`).results.get("entry.ts");
  assert.deepEqual(compiled?.diagnostics, []);
  const functions = compiled!.program!.functions.toArray().filter(({ name }) => name === "store");
  assert.equal(functions.length, 1);
  const ops = functions[0].code.toArray().map(({ op }) => op);
  return ops.flatMap((op, i) => (op === Op.SET_FIELD_BACK ? [ops.slice(i - 2, i + 1).map((each) => Op[each])] : []));
}

describe("the instructions that store a link back", () => {
  const above = "interface I { x: number } interface O { inner: I }";

  test("a link by name: its name, a swap and the store", () => {
    assert.deepEqual(storeBacks(`${above} function store(o: O, i: number): void { o.inner.x = i; }`), [
      ["PUSH_CONST_STR", "SWAP", "SET_FIELD_BACK"],
    ]);
  });

  test("a link by a key: the local that holds its name, a swap and the store", () => {
    assert.deepEqual(
      storeBacks(`${above} function store(o: O, k: string, i: number): void { o[k as "inner"].x = i; }`),
      [["LOAD_LOCAL", "SWAP", "SET_FIELD_BACK"]]
    );
  });
});

/** TypeScript calls the getter, changes what it gives, and does not call the setter. */
describe("a class accessor as a link of a nested store", () => {
  const above = `class K {
  held: HostVec = { x: 1, y: 2 }; sets = 0;
  get both(): HostVec { return this.held; }
  set both(v: HostVec) { this.sets += 1; this.held = v; }
  get alone(): HostVec { return this.held; }
  get pos(): HostVec { return this.held; }
  set pos(v: HostVec) { this.sets += 1; this.held = v; }
}
interface HasBoth { both: HostVec }`;
  for (const [title, store] of [
    ["with a setter", "k.both.x = 5;"],
    ["with a setter, under a key that is not certain", 'const name: string = "both"; k[name as "both"].x = 5;'],
    ["with a setter, under an interface", "const i: HasBoth = k; i.both.x = 5;"],
    ["with a setter, under a hooked type", "const h = k as unknown as HostMover; h.pos.x = 5;"],
    ["without a setter", "k.alone.x = 5;"],
  ]) {
    test(`${title}: what the getter gives is changed, and no setter is called`, () => {
      const body = `const k = new K(); ${store} return k.held.x * 10 + k.sets;`;
      assert.deepEqual(run(above, body), { end: "50", sets: [] });
    });
  }
});

describe("a nested store through a read-only hooked field", () => {
  test("under a hiding type: the host's setter rejects the store back, and the program faults", () => {
    const { end, sets } = run(
      "interface HasFacing { facing: HostVec }",
      "const h: HasFacing = args.m; h.facing.x = 5; return 1;"
    );
    assert.equal(end, "fault");
    assert.deepEqual(sets, ["set HostMover.facing = {x: 5, y: 0}"]);
  });

  test("under the host's own type: the compiler refuses it", () => {
    assert.equal(run("", "args.m.facing.x = 5; return 1;").end, `refused ${LoweringDiagCode.ReadOnlyFieldAssignment}`);
  });
});

/** The field holds the host object by reference, so its own setter takes the store and the field keeps the object. */
describe("a nested store through a read-only field that holds a host object", () => {
  const more = { hostValues: { c: "HostCarrier" } };
  for (const [title, above] of [
    ["whose field is of the host type", "interface Carried { body: HostTwin }"],
    ["whose field is of a user type", "interface Twin { pos: HostVec } interface Carried { body: Twin }"],
  ]) {
    test(`under a hiding type ${title}: the store lands, and the setter of the read-only field is not called`, () => {
      const body = `const h: Carried = args.c; h.body.pos.x = 5; return ${xy("args.c.body.pos")};`;
      assert.deepEqual(run(above, body, more), { end: "52", sets: ["set HostTwin.pos = {x: 5, y: 2}"] });
    });
  }

  test("limit: under the host's own type the compiler refuses it", () => {
    assert.equal(
      run("", "args.c.body.pos.x = 5; return 1;", more).end,
      `refused ${LoweringDiagCode.ReadOnlyFieldAssignment}`
    );
  });
});

/** In each case the host object starts with `pos` {x: 1, y: 2}; the comment on each test or group says what TypeScript gives. */
describe("stated behaviors of a nested store into a host object", () => {
  /** TypeScript's `p` is the object the field holds, so its code gives 5252. */
  test("a store to a copy of a hooked field in a variable changes the copy alone", () => {
    const body = `const p = args.m.pos; p.x = 5; return (${xy("p")}) * 100 + ${xy("args.m.pos")};`;
    assert.deepEqual(run("", body), { end: "5212", sets: [] });
  });

  /** TypeScript gives 78, the struct the right side put in the field. */
  describe("a right side that replaces the hooked link: the struct read before it ran is stored back", () => {
    const REPLACE = "h.pos.x = (h.pos = { x: 7, y: 8 }).y;";
    const sets = ["set HostMover.pos = {x: 7, y: 8}", "set HostMover.pos = {x: 8, y: 2}"];
    const holders = {
      "the host's own type": (store: string): [string, string] => ["", store.replaceAll("h.", "args.m.")],
      ...HIDING,
    };
    for (const [title, held] of Object.entries(holders)) {
      test(`under ${title}`, () => {
        const [above, body] = held(REPLACE);
        assert.deepEqual(run(above, `${body} return ${xy("args.m.pos")};`), { end: "82", sets });
      });
    }

    test("a function the right side calls replaces it", () => {
      const above = `${HAS_POS} function swap(m: HostMover): number { m.pos = { x: 7, y: 8 }; return 9; }`;
      for (const type of ["HostMover", "HasPos"]) {
        const body = `const h: ${type} = args.m; h.pos.x = swap(args.m); return ${xy("args.m.pos")};`;
        assert.equal(run(above, body).end, "92", type);
      }
    });

    test("a key of the target replaces it", () => {
      const above = `${HAS_POS} function key(m: HostMover): "x" { m.pos = { x: 7, y: 8 }; return "x"; }`;
      for (const type of ["HostMover", "HasPos"]) {
        const body = `const h: ${type} = args.m; h.pos[key(args.m)] = 5; return ${xy("args.m.pos")};`;
        assert.equal(run(above, body).end, "52", type);
      }
    });
  });

  /** TypeScript gives 88 for the right side and 58 for the key. */
  test("limit: a right side or a key that stores through the same hooked link loses its store", () => {
    assert.equal(run("", `args.m.pos.x = args.m.pos.y = 8; return ${xy("args.m.pos")};`).end, "82");
    const above = 'function key(m: HostMover): "x" { m.pos.y = 8; return "x"; }';
    assert.equal(run(above, `args.m.pos[key(args.m)] = 5; return ${xy("args.m.pos")};`).end, "52");
  });
});

describe("the keys of a nested store with two keyed links", () => {
  /** The digits of `log` are the parts in the order they ran: 1 and 2 are the keys, 3 is the right side. */
  const above = `interface Log { n: number }
function note<T>(log: Log, digit: number, value: T): T { log.n = log.n * 10 + digit; return value; }
interface B { x: number } interface A { b: B } interface O { a: A }
interface Twin { pos: HostVec } interface HasTwin { twin: Twin }`;

  test("on a plain object: each key runs once, before the right side", () => {
    const body = `const log: Log = { n: 0 }; const o: O = { a: { b: { x: 1 } } };
o[note<"a">(log, 1, "a")][note<"b">(log, 2, "b")].x = note<number>(log, 3, 5); return log.n * 10 + o.a.b.x;`;
    assert.equal(run(above, body).end, "1235");
  });

  test("on a host object under a hiding type: each key runs once, before the right side", () => {
    const body = `const log: Log = { n: 0 }; const h: HasTwin = args.m;
h[note<"twin">(log, 1, "twin")][note<"pos">(log, 2, "pos")].x = note<number>(log, 3, 5); return log.n * 10 + args.m.twin.pos.x;`;
    assert.equal(run(above, body).end, "1235");
  });
});

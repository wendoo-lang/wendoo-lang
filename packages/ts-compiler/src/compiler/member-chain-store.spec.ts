/**
 * A store through a member chain (`a.b.x = v`) stores each link of the chain back
 * into the value it was read from, its parent, innermost first. The program tests
 * the parent against the host struct types that have a field setter and declare the
 * link's name: on an instance of one the link is stored with `SET_FIELD`, and on any
 * other value nothing is stored. A link whose name no such type declares has no test.
 *
 * Where the right side or a key can run code, a link a host object hands out as a copy
 * is read again once the right side has run, with every link beneath it, so a store
 * that code makes through the same field is kept. Any other link is held by reference
 * and is read once.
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
import { HOST_STRUCTS } from "../testsupport/compare/host.js";
import { RowHost } from "../testsupport/compare/host-services.js";
import { filesOf, type Row } from "../testsupport/compare/row.js";
import { runRow } from "../testsupport/compare/run-row.js";
import { compileEntry, mkUserSourceHost } from "../testsupport/run-user-source.js";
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

/** A function of a compiled program. A call of a function of the program is the instruction `CALL <name>`. */
interface CompiledFunction {
  ops: string[];
  locals: number;
}

/** The functions, by name, of a sensor with module-level text `above`, compiled against the host of these tests. */
function compiled(above: string, body = "return 1;"): Map<string, CompiledFunction> {
  const host = mkUserSourceHost((services) => new RowHost([]).register(services));
  const entry = compileEntry(filesOf({ title: "store", above, body, hostValues: { m: "HostMover" } }), host);
  assert.ok(entry.kind === "program", `expected a program: ${JSON.stringify(entry)}`);
  assert.deepEqual(entry.diagnostics, []);
  const functions = entry.program.functions.toArray();
  return new Map(
    functions.map(({ name, code, numParams, numLocals }) => [
      name ?? "",
      {
        ops: code.toArray().map(({ op, a }) => (op === Op.CALL ? `CALL ${functions[a!].name}` : Op[op])),
        locals: numLocals ?? numParams,
      },
    ])
  );
}

/** The instructions of the function `store` that module-level `above` declares. */
function storeOps(above: string): string[] {
  const store = compiled(above).get("store");
  assert.ok(store, "the program has the function store");
  return store.ops;
}

const countOf = (ops: readonly string[], op: string): number => ops.filter((each) => each === op).length;

const HAS_POS = "interface HasPos { pos: HostVec }";

/** The ways a host object stands under a hiding type as `h`: module-level text, given the text of the store, and the body that runs it. */
const HIDING: Record<string, (store: string) => [above: string, body: string]> = {
  "an interface, by a variable": (store) => [HAS_POS, `const h: HasPos = args.m!; ${store}`],
  "an interface, by a cast": (store) => [HAS_POS, store.replaceAll("h.", "(args.m! as HasPos).")],
  "a union with a plain type": (store) => [HAS_POS, `const h: HostMover | HasPos = args.m!; ${store}`],
  "a generic constraint": (store) => [
    `${HAS_POS} function go<T extends HasPos>(h: T): void { ${store} }`,
    "go(args.m!);",
  ],
  "a class field typed by an interface": (store) => [
    `${HAS_POS} class Owner { constructor(public h: HasPos) {} go(): void { ${store.replaceAll("h.", "this.h.")} } }`,
    "new Owner(args.m!).go();",
  ],
};

describe("a nested store into a host object held under a hiding type", () => {
  for (const [title, held] of Object.entries(HIDING)) {
    test(`${title}: the store reaches the host object`, () => {
      const [above, body] = held("h.pos.x = 5;");
      assert.deepEqual(run(above, `${body} return ${xy("args.m!.pos")};`), {
        end: "52",
        sets: ["set HostMover.pos = {x: 5, y: 2}"],
      });
    });
  }

  test("two hooked links are both stored back, innermost first", () => {
    const above = "interface Twin { pos: HostVec } interface HasTwin { twin: Twin }";
    const { end, sets } = run(above, `const h: HasTwin = args.m!; h.twin.pos.x = 5; return ${xy("args.m!.twin.pos")};`);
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
    const body = `const own = new Own(); const k = "pos"; args.m![k].x = 5; return (${xy("args.m!.pos")}) * 10 + own.pos.x;`;
    assert.deepEqual(run(above, body), { end: "521", sets: ["set HostMover.pos = {x: 5, y: 2}"] });
  });

  /** The host's method gives a text of four characters. */
  test("an awaited right side, under a hiding type: the store reaches the host object", () => {
    const body = `const h: HasPos = args.m!; h.pos.x = (await args.w!.fetchData("u")).length; return ${xy("args.m!.pos")};`;
    assert.deepEqual(run(HAS_POS, body, { async: true, hostValues: { m: "HostMover", w: "Widget" } }), {
      end: "42",
      sets: ["set HostMover.pos = {x: 4, y: 2}"],
    });
  });
});

describe("a nested store into a plain object", () => {
  test("held under a hooked type: the struct the right side put in the link stays there", () => {
    const body = `const o: HasPos = { pos: { x: 1, y: 2 } }; const h = (o as HasPos | HostMover) as HostMover; const before = o.pos;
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
      test(`${count} plain links ${way}: the store lands, and nothing is stored into a parent`, () => {
        const source = above.replace("STORE", `o${links.slice(0, count).join("")}.x = 5;`);
        const body = `const o: O = { a: { x: 1, b: { x: 2, c: { x: 3 } } } }; store(o, "a", "b", "c");
return o.a.x * 100 + o.a.b.x * 10 + o.a.b.c.x;`;
        assert.deepEqual(run(source, body), { end: ["", "523", "153", "125"][count], sets: [] });
        const ops = storeOps(source);
        assert.equal(countOf(ops, "SET_FIELD"), 1);
        // A name held at run time can be a host field's, so the generated function tests each such link.
        assert.equal(countOf(ops, "CALL <store-back>"), way === "by a key that is not certain" ? count : 0);
      });
    }
  }
});

describe("the instructions that store a link back", () => {
  test("a link is stored back with SET_FIELD or by <store-back>, whichever way it is written", () => {
    const above = `${HAS_POS}
function byName(h: HasPos): void { h.pos.x = 5; }
function byLiteralKey(h: HasPos): void { h["pos"].x = 5; }
function byCertainKey(h: HasPos): void { const k = "pos"; h[k].x = 5; }
function byHeldKey(h: HasPos, k: string): void { h[k as "pos"].x = 5; }`;
    const listing = compiled(
      above,
      'byName(args.m!); byLiteralKey(args.m!); byCertainKey(args.m!); byHeldKey(args.m!, "pos"); return 1;'
    );
    // One `SET_FIELD` is the store into the target, and each of the two host types that declare `pos` has one more.
    for (const [name, stores, calls] of [
      ["byName", 3, 0],
      ["byLiteralKey", 3, 0],
      ["byCertainKey", 3, 0],
      ["byHeldKey", 1, 1],
    ] as const) {
      const { ops } = listing.get(name)!;
      assert.equal(countOf(ops, "SET_FIELD"), stores, name);
      assert.equal(countOf(ops, "CALL <store-back>"), calls, name);
    }
  });

  test("a link whose name no hooked host type declares: its value is dropped, with no test and no second store", () => {
    const ops = storeOps(
      "interface I { x: number } interface O { inner: I } function store(o: O, i: number): void { o.inner.x = i; }"
    );
    const after = ops.slice(ops.indexOf("SET_FIELD") + 1);
    assert.equal(countOf(after, "INSTANCE_OF"), 0);
    assert.equal(countOf(after, "SET_FIELD"), 0);
    assert.deepEqual(after.slice(0, 2), ["POP", "POP"]);
  });

  /** The link, and the host types with a setter that declare its name. */
  for (const [link, types] of [
    ["frame", ["HostMover"]],
    ["pos", ["HostMover", "HostTwin"]],
  ] as const) {
    test(`a link named as the host field ${link}: one test for each of ${types.join(" and ")}, right on both objects`, () => {
      const above = `interface Spot { x: number; y: number } interface Frame { inner: Spot } interface Outer { pos: Spot; frame: Frame }
function store(o: Outer): void { o.${link}${link === "frame" ? ".inner" : ""}.x = 5; }`;
      const path = link === "frame" ? "frame.inner" : "pos";
      const plain = "const o: Outer = { pos: { x: 1, y: 2 }, frame: { inner: { x: 3, y: 4 } } }; store(o);";
      const body = `${plain} store(args.m!); return (${xy(`o.${path}`)}) * 100 + ${xy(`args.m!.${path}`)};`;
      const { end, sets } = run(above, body);
      assert.equal(end, link === "frame" ? "5454" : "5252");
      assert.deepEqual(
        sets.map((set) => set.split(" = ")[0]),
        [`set HostMover.${link}`]
      );
      const ops = storeOps(above);
      assert.equal(countOf(ops, "INSTANCE_OF"), types.length);
      assert.equal(countOf(ops, "SET_FIELD"), 1 + types.length);
    });
  }

  /** `HostMover` and `HostTwin` declare `pos`, so the store back alone has two tests. */
  describe("a store whose right side and keys run no code has only the tests of the store back", () => {
    const above = `${HAS_POS} interface Flag { on: boolean | null } interface HasFlag { pos: Flag }
function give(): number { return 5; }`;
    const tests = (store: string, holder = "HasPos"): number =>
      countOf(
        storeOps(`${above} function store(h: ${holder}, v: number, b: boolean, k: "x" | "y"): void { ${store} }`),
        "INSTANCE_OF"
      );

    test("a right side that is a literal, a variable, or - or ! of one", () => {
      for (const right of ["5", "v", "-v", "(v)"]) assert.equal(tests(`h.pos.x = ${right};`), 2, right);
      for (const right of ["true", "null", "b", "!b"]) assert.equal(tests(`h.pos.on = ${right};`, "HasFlag"), 2, right);
    });

    test("a right side that is `this`", () => {
      const listing = compiled(`interface Owned { owner: K } interface HasOwned { pos: Owned }
class K { n = 1; keep(h: HasOwned): void { h.pos.owner = this; } }`);
      const keep = [...listing].find(([name]) => name.endsWith("keep"));
      assert.ok(keep, "the program has the method keep");
      assert.equal(countOf(keep[1].ops, "INSTANCE_OF"), 2);
    });

    test("a key that is a literal or a variable", () => {
      for (const store of ['h["pos"]["x"] = 5;', 'const c = "pos"; h[c].x = 5;', "h.pos[k] = 5;"]) {
        assert.equal(tests(store), 2, store);
      }
    });

    test("a call as the right side, or as a key, adds the tests of the second read", () => {
      assert.equal(tests("h.pos.x = give();"), 4);
      assert.equal(tests('h.pos[give() > 4 ? "x" : "y"] = 5;'), 4);
    });
  });

  /** Core's context type for a rule declares `rule` with a field getter and no setter, so its values take no store back. */
  test("a link named as a field of a core type that only has a getter: no test, with a call as the right side", () => {
    const ops = storeOps(`interface Part { x: number } interface HasRule { rule: Part }
function give(): number { return 5; } function store(h: HasRule): void { h.rule.x = give(); }`);
    assert.equal(countOf(ops, "INSTANCE_OF"), 0);
  });

  test("<hands-out-copy> tests for the struct types of the host that have both hooks, and for no type of core", () => {
    const listing = compiled(`${HAS_POS} function give(): number { return 5; }
function store(h: HasPos, k: string): void { h[k as "pos"].x = give(); }`);
    const hooked = HOST_STRUCTS.filter((struct) => struct.hooked).length;
    assert.equal(countOf(listing.get("<hands-out-copy>")!.ops, "INSTANCE_OF"), hooked);
  });

  describe("a link under a key that is not certain goes through the generated function <store-back>", () => {
    const above = `${HAS_POS} function store(h: HasPos, k: string): void { h[k as "pos"].x = 5; }`;

    test("a host object gets the store back", () => {
      assert.equal(countOf(storeOps(above), "CALL <store-back>"), 1);
      assert.deepEqual(run(above, `store(args.m!, "pos"); return ${xy("args.m!.pos")};`), {
        end: "52",
        sets: ["set HostMover.pos = {x: 5, y: 2}"],
      });
    });

    test("a plain object keeps a struct the right side put in the field", () => {
      const body = `const o: HasPos = { pos: { x: 1, y: 2 } }; const before = o.pos; const k: string = "pos";
o[k as "pos"].x = (o.pos = { x: 7, y: 8 }).y; return (${xy("o.pos")}) * 100 + ${xy("before")};`;
      assert.deepEqual(run(HAS_POS, body), { end: "7882", sets: [] });
    });

    /** `extra` is no field of the host's type, so the object holds it by reference, and the function compares the name. */
    test("a field a host object gained keeps a struct the right side put there", () => {
      const body = `const w = args.m! as Wide; w.extra = { x: 1, y: 2 }; const before = w.extra;
const k: "pos" | "extra" = ctx.time >= 0 ? "extra" : "pos";
w[k]!.x = (w.extra = { x: 7, y: 8 }).y; return (${xy("w.extra")}) * 100 + ${xy("before")};`;
      assert.equal(run("interface Wide { pos: HostVec; extra?: HostVec }", body).end, "7882");
    });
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
    ["with a setter, under a hooked type", "const h = (k as K | HostMover) as HostMover; h.pos.x = 5;"],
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
      "const h: HasFacing = args.m!; h.facing.x = 5; return 1;"
    );
    assert.equal(end, "fault");
    assert.deepEqual(sets, ["set HostMover.facing = {x: 5, y: 0}"]);
  });

  test("under the host's own type: the compiler refuses it", () => {
    assert.equal(run("", "args.m!.facing.x = 5; return 1;").end, `refused ${LoweringDiagCode.ReadOnlyFieldAssignment}`);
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
      const body = `const h: Carried = args.c!; h.body.pos.x = 5; return ${xy("args.c!.body.pos")};`;
      assert.deepEqual(run(above, body, more), { end: "52", sets: ["set HostTwin.pos = {x: 5, y: 2}"] });
    });
  }

  test("limit: under the host's own type the compiler refuses it", () => {
    assert.equal(
      run("", "args.c!.body.pos.x = 5; return 1;", more).end,
      `refused ${LoweringDiagCode.ReadOnlyFieldAssignment}`
    );
  });
});

/** In each case the host object starts with `pos` {x: 1, y: 2}; the comment on each test or group says what TypeScript gives. */
describe("stated behaviors of a nested store into a host object", () => {
  /** TypeScript's `p` is the object the field holds, so its code gives 5252. */
  test("a store to a copy of a hooked field in a variable changes the copy alone", () => {
    const body = `const p = args.m!.pos; p.x = 5; return (${xy("p")}) * 100 + ${xy("args.m!.pos")};`;
    assert.deepEqual(run("", body), { end: "5212", sets: [] });
  });

  /**
   * TypeScript stores into the object the right side or the key took out of the field, and
   * gives 78 in every test of this group.
   */
  describe("a right side that replaces the hooked link: the store lands in the struct it put there", () => {
    const REPLACE = "h.pos.x = (h.pos = { x: 7, y: 8 }).y;";
    const sets = ["set HostMover.pos = {x: 7, y: 8}", "set HostMover.pos = {x: 8, y: 8}"];
    const holders = {
      "the host's own type": (store: string): [string, string] => ["", store.replaceAll("h.", "args.m!.")],
      ...HIDING,
    };
    for (const [title, held] of Object.entries(holders)) {
      test(`under ${title}`, () => {
        const [above, body] = held(REPLACE);
        assert.deepEqual(run(above, `${body} return ${xy("args.m!.pos")};`), { end: "88", sets });
      });
    }

    test("a function the right side calls replaces it", () => {
      const above = `${HAS_POS} function swap(m: HostMover): number { m.pos = { x: 7, y: 8 }; return 9; }`;
      for (const type of ["HostMover", "HasPos"]) {
        const body = `const h: ${type} = args.m!; h.pos.x = swap(args.m!); return ${xy("args.m!.pos")};`;
        assert.equal(run(above, body).end, "98", type);
      }
    });

    test("a key of the target replaces it", () => {
      const above = `${HAS_POS} function key(m: HostMover): "x" { m.pos = { x: 7, y: 8 }; return "x"; }`;
      for (const type of ["HostMover", "HasPos"]) {
        const body = `const h: ${type} = args.m!; h.pos[key(args.m!)] = 5; return ${xy("args.m!.pos")};`;
        assert.equal(run(above, body).end, "58", type);
      }
    });
  });

  /**
   * The right side puts another host object, whose `pos` is {x: 3, y: 4}, in the upper link. The links are read
   * again from the upper one, so the store reaches that object. TypeScript stores into the object that was there
   * and gives 34 for both.
   */
  test("a right side that replaces the upper of two host links: the store reaches the object it put there", () => {
    const body = `args.n!.twin.pos = { x: 3, y: 4 }; const h: HostMover = args.m!; const g: HostMover = args.n!;
h.twin.pos.x = (h.twin = g.twin).pos.y + 5; return (${xy("h.twin.pos")}) * 100 + ${xy("g.twin.pos")};`;
    assert.equal(run("", body, { hostValues: { m: "HostMover", n: "HostMover" } }).end, "9494");
  });
});

describe("a store the right side or a key makes through the hooked link of the store is kept", () => {
  const holders = {
    "the host's own type": (store: string): [string, string] => ["", store.replaceAll("h.", "args.m!.")],
    ...HIDING,
  };
  for (const [title, held] of Object.entries(holders)) {
    test(`a chained store, under ${title}`, () => {
      const [above, body] = held("h.pos.x = h.pos.y = 8;");
      assert.equal(run(above, `${body} return ${xy("args.m!.pos")};`).end, "88");
    });
  }

  test("a function the right side calls stores", () => {
    const above = `${HAS_POS} function setY(m: HasPos): number { m.pos.y = 8; return 5; }`;
    for (const type of ["HostMover", "HasPos"]) {
      const body = `const h: ${type} = args.m!; h.pos.x = setY(args.m!); return ${xy("args.m!.pos")};`;
      assert.equal(run(above, body).end, "58", type);
    }
  });

  test("a key of the target stores", () => {
    const above = 'function key(m: HostMover): "x" { m.pos.y = 8; return "x"; }';
    assert.equal(run(above, `args.m!.pos[key(args.m!)] = 5; return ${xy("args.m!.pos")};`).end, "58");
  });

  test("a key of a deeper link stores", () => {
    const above = 'function key(m: HostMover): "inner" { m.frame.inner.y = 8; return "inner"; }';
    const body = `args.m!.frame[key(args.m!)].x = 5; return ${xy("args.m!.frame.inner")};`;
    assert.equal(run(above, body).end, "58");
  });

  test("two links, the second plain inside the copy the first gives", () => {
    const body = `args.m!.frame.inner.x = args.m!.frame.inner.y = 8; return ${xy("args.m!.frame.inner")};`;
    assert.equal(run("", body).end, "88");
  });

  test("two links that are both host fields", () => {
    const body = `args.m!.twin.pos.x = args.m!.twin.pos.y = 8; return ${xy("args.m!.twin.pos")};`;
    assert.equal(run("", body).end, "88");
  });

  test("a compound store", () => {
    assert.equal(run("", `args.m!.pos.x += (args.m!.pos.y = 8); return ${xy("args.m!.pos")};`).end, "98");
  });

  /** Each of the two outer stores keeps the same parent, so the test holds the order of the stores and their second reads. */
  test("a store nested in the right side of a store nested in another, through one host object", () => {
    const body = `args.m!.pos.x = (args.m!.frame.inner.y = (args.m!.pos.y = 8));
return (${xy("args.m!.pos")}) * 100 + ${xy("args.m!.frame.inner")};`;
    assert.equal(run("", body).end, "8838");
  });

  /** The store through `g` runs between the read and the second read of `h.pos`, whose kept parent has to be `h`. */
  test("a store through another host object nested in the right side", () => {
    const body = `args.n!.pos = { x: 3, y: 4 }; const h: HostMover = args.m!; const g: HostMover = args.n!;
h.pos.x = (g.pos.y = (h.pos.y = 8) + 1); return (${xy("h.pos")}) * 100 + ${xy("g.pos")};`;
    assert.equal(run("", body, { hostValues: { m: "HostMover", n: "HostMover" } }).end, "9839");
  });

  /** The kept parents are locals of the function that holds the store: neither function's parameters nor results are touched. */
  test("two functions that both read links again, one called in the right side of the other's store", () => {
    const above = `${HAS_POS}
function outer(h: HasPos, a: number, b: number, c: number): number { h.pos.x = inner(h); return a * 100 + b * 10 + c; }
function inner(h: HasPos): number { h.pos.y = (h.pos.x = 3) + 5; return 5; }`;
    const body = `const kept = outer(args.m!, 1, 2, 3); return (${xy("args.m!.pos")}) * 1000 + kept;`;
    assert.equal(run(above, body).end, "58123");
  });

  test("a `?.` chain whose links are present", () => {
    const above = `interface Frame { inner?: HostVec } interface HasFrame { frame?: Frame }
function setY(h: HasFrame): number { h.frame!.inner!.y = 8; return 5; }`;
    const body = `const h: HasFrame = args.m!; (h.frame?.inner)!.x = setY(h); return ${xy("args.m!.frame.inner")};`;
    assert.equal(run(above, body).end, "58");
  });

  /** The host's method gives a text of four characters. */
  test("a right side that stores through the link and awaits a call of the host", () => {
    const body = `args.m!.pos.x = (args.m!.pos.y = 8) - (await args.w!.fetchData("u")).length; return ${xy("args.m!.pos")};`;
    assert.equal(run("", body, { async: true, hostValues: { m: "HostMover", w: "Widget" } }).end, "48");
  });

  test("a link under a key that is not certain", () => {
    const body = `const k: "pos" | "facing" = ctx.time >= 0 ? "pos" : "facing"; const h: Both = args.m!;
h[k].x = (args.m!.pos.y = 8); return ${xy("args.m!.pos")};`;
    assert.equal(run("interface Both { pos: HostVec; facing: HostVec }", body).end, "88");
  });

  /** Because a class has a getter `inner`, both reads of the link test the frame for that class and then read the field. */
  test("a link under a certain key, beside a class with an accessor of its name", () => {
    const above = `interface Frame { inner?: HostVec } interface HasFrame { frame: Frame }
class Other { held: HostVec = { x: 1, y: 2 }; get inner(): HostVec { return this.held; } }
function setY(o: HasFrame): number { o.frame.inner!.y = 8; return 5; }`;
    const body = `const other = new Other(); const o: HasFrame = args.m!; const ci = "inner"; o.frame[ci]!.x = setY(o);
return (${xy("args.m!.frame.inner")}) * 10 + other.held.x;`;
    assert.equal(run(above, body).end, "581");
  });

  /** The last digit is how often the getter runs: once for each chain, as in TypeScript. */
  test("a host object behind a class getter, which is above the link that is read again", () => {
    const above = `class K { reads = 0; constructor(private m: HostMover) {}
  get mover(): HostMover { this.reads += 1; return this.m; } }`;
    const body = `const k = new K(args.m!); k.mover.pos.x = (k.mover.pos.y = 8); return (${xy("args.m!.pos")}) * 10 + k.reads;`;
    assert.equal(run(above, body).end, "882");
  });
});

/**
 * A link that is no struct (nothing, a number or a text) before the right side runs, or
 * after it, was replaced and not stored through, so the store goes by the links read first.
 */
describe("a right side or a key that puts a struct in a link that holds none, or takes one out", () => {
  const above = `interface Frame { inner?: HostVec } interface HasFrame { frame: Frame }
function fill(h: HasFrame): number { const f: Frame = { inner: { x: 7, y: 8 } }; h.frame = f; return 5; }
function clear(h: HasFrame): number { const f: Frame = {}; h.frame = f; return 5; }
function put(h: HasFrame, value: HostVec | number | string): number { const f: Frame = { inner: value as HostVec }; h.frame = f; return 5; }
function fillKey(h: HasFrame): "x" { fill(h); return "x"; }
function clearKey(h: HasFrame): "x" { clear(h); return "x"; }`;
  const bind = "const h = args.m! as HasFrame;";

  /** TypeScript throws: the object of the store is evaluated first, and it is nothing. */
  for (const [title, store] of [
    ["the right side fills", "h.frame.inner!.x = fill(h);"],
    ["a key of the target fills", "h.frame.inner![fillKey(h)] = 5;"],
  ]) {
    test(`a link that is nothing when it is first read, and that ${title}: the store faults`, () => {
      assert.equal(run(above, `${bind} clear(h); ${store} return ${xy("h.frame.inner!")};`).end, "fault");
    });
  }

  /** The store lands in the struct read first, and the field then holds the one `fill` puts there. */
  for (const [title, store] of [
    ["the right side", "h.frame.inner!.x = clear(h);"],
    ["a key of the target", "h.frame.inner![clearKey(h)] = 5;"],
  ]) {
    test(`a link that ${title} clears: the store does not fault, and the field can be filled again`, () => {
      assert.equal(run(above, `${bind} ${store} fill(h); return ${xy("h.frame.inner!")};`).end, "78");
    });
  }

  for (const [title, value] of [
    ["a number", "7"],
    ["a text", '"ab"'],
  ]) {
    /** The store lands in the struct read first, as where the right side clears the link. */
    test(`a struct the right side replaces by ${title}: the store does not fault, and the field can be filled again`, () => {
      const body = `${bind} h.frame.inner!.x = put(h, ${value}); fill(h); return ${xy("h.frame.inner!")};`;
      assert.equal(run(above, body).end, "78");
    });

    /** TypeScript throws: the object of the store is evaluated first, and it is no object. */
    test(`${title} behind a cast that the right side replaces by a struct: the store faults`, () => {
      const body = `${bind} put(h, ${value}); h.frame.inner!.x = fill(h); return ${xy("h.frame.inner!")};`;
      assert.equal(run(above, body).end, "fault");
    });
  }

  /** TypeScript leaves the field cleared. The copy of the frame read first, whose `inner` was {x: 3, y: 4}, is stored back. */
  test("limit: a link the right side clears holds the struct read first again, with the store", () => {
    assert.equal(run(above, `${bind} h.frame.inner!.x = clear(h); return ${xy("h.frame.inner!")};`).end, "54");
  });
});

describe("the locals of a function with nested stores", () => {
  for (const [title, link] of [
    ["their link", "pos"],
    ["their two links", "twin.pos"],
  ]) {
    test(`four stores that read ${title} again, one after the other, take as many as one does`, () => {
      const localsOf = (count: number): number =>
        compiled(`interface Twin { pos: HostVec } interface Both { pos: HostVec; twin: Twin } function give(): number { return 5; }
function store(h: Both): void { ${`h.${link}.x = give(); `.repeat(count)} }`).get("store")!.locals;
      assert.equal(localsOf(4), localsOf(1));
    });
  }
});

describe("a link that is held by reference is read once", () => {
  for (const [way, link] of [
    ["by name", ".pos"],
    ["by a key that is not certain", '[k as "pos"]'],
  ]) {
    test(`a plain object whose field is named as a host field, ${way}: the store lands in the struct read first`, () => {
      const above = `${HAS_POS} function swap(o: HasPos): number { o.pos = { x: 7, y: 8 }; return 9; }`;
      const body = `const o: HasPos = { pos: { x: 1, y: 2 } }; const before = o.pos; const k: string = "pos";
o${link}.x = swap(o); return (${xy("o.pos")}) * 100 + ${xy("before")};`;
      assert.deepEqual(run(above, body), { end: "7892", sets: [] });
    });
  }

  /** The last digit is how often the getter runs: once for each chain, as in TypeScript. */
  test("a class accessor named as a host field", () => {
    const above = `class K { reads = 0; held: HostVec = { x: 1, y: 2 };
  get pos(): HostVec { this.reads += 1; return this.held; } }`;
    const body = `const k = new K(); k.pos.x = (k.pos.y = 8); return (${xy("k.held")}) * 10 + k.reads;`;
    assert.equal(run(above, body).end, "882");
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
    const body = `const log: Log = { n: 0 }; const h: HasTwin = args.m!;
h[note<"twin">(log, 1, "twin")][note<"pos">(log, 2, "pos")].x = note<number>(log, 3, 5); return log.n * 10 + args.m!.twin.pos.x;`;
    assert.equal(run(above, body).end, "1235");
  });
});

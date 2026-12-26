/**
 * An enum member used as a key of a struct, as a key of a record or as the
 * separator of a join is the text of its value, as in TypeScript's own code. The
 * value decides, so the member is found also where its static type hides it.
 *
 * A key of a record is a text, as in TypeScript: a number names the entry of its
 * text too. A `Map` keeps the number 1 and the text "1" apart. A key, or a separator,
 * that is a constant text when the program is compiled is not tested when it runs.
 *
 * The cases are generated from fixed lists: members (`MEMBERS`), the ways a key
 * holds one (`HELD`), and sites (`STRUCT_SITES`, `RECORD_SITES`). Every object
 * holds 1 under `x`, 2 under `y`, 3 under `0` and 4 under `1`, and each member's
 * value is `y` or `1`. The key of a text-valued member is never its value.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List } from "@wendoo/core";
import { Op } from "@wendoo/core/runtime";
import {
  type CompiledEntry,
  compileEntry,
  mkUserSourceHost,
  runProgram,
  type UserSourceHost,
  type UserSourceOutcome,
} from "../testsupport/run-user-source.js";

/** A host with the enums `HostText`, each of whose keys is the other's value, and `HostNumber`. */
const HOST: UserSourceHost = mkUserSourceHost(({ runtime: { types } }) => {
  types.addEnumType("HostText", {
    atomId: 1024,
    symbols: List.from([
      { key: "y", label: "Y", value: "x" },
      { key: "x", label: "X", value: "y" },
    ]),
    defaultKey: "x",
  });
  types.addEnumType("HostNumber", {
    atomId: 1025,
    symbols: List.from([
      { key: "low", label: "Low", value: 0 },
      { key: "high", label: "High", value: 1 },
    ]),
    defaultKey: "low",
  });
});

const ABOVE = `enum Text { A = "x", B = "y" }
enum Num { A, B }
interface Bag { x: number; y: number; "0": number; "1": number }
interface Calls { x(): number; y(): number; "0"(): number; "1"(): number }
function bag(): Bag { return { x: 1, y: 2, "0": 3, "1": 4 }; }
function calls(): Calls { return { x: () => 1, y: () => 2, "0": () => 3, "1": () => 4 }; }
function record(): Record<string, number> { return { x: 1, y: 2, "0": 3, "1": 4 }; }`;

/** Compiles a sensor of result type `returns` whose `onExecute` body is `body`; `above` is module-level text. */
function compile(body: string, returns = "number", above = ""): CompiledEntry {
  return compileEntry(
    {
      "entry.ts": `import { HostNumber, HostText, Sensor, type Context } from "wendoo";
${ABOVE}
${above}
export default Sensor({
  name: "enum member key",
  onExecute(ctx: Context): ${returns} {
    ${body}
  },
});
`,
    },
    HOST
  );
}

/** Runs the sensor `compile` gives. */
function run(body: string, returns?: string, above?: string): UserSourceOutcome {
  const entry = compile(body, returns, above);
  if (entry.kind !== "program") return entry;
  assert.deepEqual(entry.diagnostics, []);
  return runProgram(entry.program, { host: HOST });
}

function assertGives(outcome: UserSourceOutcome, expected: number | string): void {
  assert.equal(outcome.kind, "value", JSON.stringify(outcome));
  assert.equal((outcome as { value?: { v?: unknown } }).value?.v, expected);
}

function assertFaults(outcome: UserSourceOutcome): void {
  assert.equal(outcome.kind, "fault", JSON.stringify(outcome));
}

/** Each member, with the text of its value. */
const MEMBERS: readonly (readonly [member: string, text: "y" | "1"])[] = [
  ["Text.B", "y"],
  ["Num.B", "1"],
  ["HostText.x", "y"],
  ["HostNumber.high", "1"],
];

/** The enum type of a member written `Enum.member`. */
const enumOf = (member: string): string => member.split(".")[0];

/** How a key holds a member behind a type that shows no enum: runs `use`, which is given the key as an expression of type `type`. */
const HELD: Readonly<
  Record<string, (member: string, type: string, use: (key: string) => string) => UserSourceOutcome>
> = {
  "as any": (member, type, use) => run(`const e: any = ${member}; ${use(`(e as ${type})`)}`),
  "as unknown": (member, type, use) => run(`const e: unknown = ${member}; ${use(`(e as ${type})`)}`),
  "in a string variable": (member, type, use) =>
    run(`const e: string = (${member} as ${enumOf(member)} | string) as string; ${use(`(e as ${type})`)}`),
  "behind a type parameter": (member, type, use) =>
    run(`return go(${member});`, "number", `function go<T>(e: T): number { ${use(`(e as ${type})`)} }`),
  "behind a cast": (member, type, use) => run(use(`((${member} as ${enumOf(member)} | ${type}) as ${type})`)),
};

type Site = readonly [use: (key: string) => string, expected: Readonly<Record<"y" | "1", number>>];

const STRUCT_SITES: Readonly<Record<string, Site>> = {
  read: [(k) => `const o = bag(); return o[${k}];`, { y: 2, "1": 4 }],
  store: [(k) => `const o = bag(); o[${k}] = 7; return o.y * 10 + o["1"];`, { y: 74, "1": 27 }],
  pattern: [(k) => `const { [${k}]: z } = bag(); return z;`, { y: 2, "1": 4 }],
  call: [(k) => `const o = calls(); return o[${k}]();`, { y: 2, "1": 4 }],
};

const RECORD_SITES: Readonly<Record<string, Site>> = {
  read: [(k) => `const r = record(); return r[${k}];`, { y: 2, "1": 4 }],
  "?. read": [
    (k) => `const r: Record<string, number> | undefined = record(); return r?.[${k}] ?? -1;`,
    { y: 2, "1": 4 },
  ],
  store: [(k) => `const r = record(); r[${k}] = 7; return r.y * 10 + r["1"];`, { y: 74, "1": 27 }],
  "compound store": [(k) => `const r = record(); r[${k}] += 5; return r.y * 10 + r["1"];`, { y: 74, "1": 29 }],
  pattern: [(k) => `const { [${k}]: z } = record(); return z;`, { y: 2, "1": 4 }],
  "pattern with a rest": [
    (k) => `const { [${k}]: z, ...s } = record(); return (z ?? 0) * 100 + (s.y ?? 0) * 10 + (s["1"] ?? 0);`,
    { y: 204, "1": 420 },
  ],
};

describe("an enum member as a key of a struct, held where its type shows no enum", () => {
  for (const [member, text] of MEMBERS) {
    for (const [held, runHeld] of Object.entries(HELD)) {
      for (const [site, [use, expected]] of Object.entries(STRUCT_SITES)) {
        test(`${member} ${held}: ${site}`, () => assertGives(runHeld(member, "keyof Bag", use), expected[text]));
      }
    }
  }
});

describe("an enum member as a key of a record", () => {
  for (const [member, text] of MEMBERS) {
    for (const [site, [use, expected]] of Object.entries(RECORD_SITES)) {
      test(`${member} written in place: ${site}`, () => assertGives(run(use(member)), expected[text]));
      for (const [held, runHeld] of Object.entries(HELD)) {
        test(`${member} ${held}: ${site}`, () => assertGives(runHeld(member, "string", use), expected[text]));
      }
    }
  }

  test("the key is evaluated once at each site", () => {
    const above = `interface Runs { n: number }
function pick(runs: Runs): Text { runs.n += 1; return Text.B; }`;
    const body = `const runs: Runs = { n: 0 }; const r = record();
r[pick(runs)] = 3; r[pick(runs)] += 1; const { [pick(runs)]: z } = r;
return runs.n * 1000 + z * 100 + r[pick(runs)] * 10 + runs.n;`;
    assertGives(run(body, "number", above), 3444);
  });
});

describe("a key of a record is a text", () => {
  const EMPTY = "const r: Record<string, number> = {};";
  for (const [title, body, expected] of [
    ["stored under a number, read under its text", 'r[1] = 5; return r["1"] ?? -1;', 5],
    ["stored under a text, read under the number", 'r["1"] = 5; return r[1] ?? -1;', 5],
    ["stored under a number, read under the number", "r[1.5] = 5; const n: number = 1.5; return r[n] ?? -1;", 5],
    ["stored under a loop index", 'for (let i = 0; i < 3; i++) { r[i] = i + 10; } return r["1"] ?? -1;', 11],
    ["stored compound under a number", 'r["1"] = 5; r[1] += 2; return r["1"] ?? -1;', 7],
    [
      "one entry for a number and its text",
      'r[1] = 5; r["1"] = 6; let c = 0; for (const k in r) { c += 1; } return c;',
      1,
    ],
    ["bound by a pattern under a number", 'r["1"] = 5; const { [1]: z = 9 } = r; return z;', 5],
    [
      "left out by a rest under a number",
      'r["1"] = 5; r.x = 6; const { [1]: z, ...s } = r; return s.x * 10 + (s["1"] ?? 0);',
      60,
    ],
  ] as const) {
    test(title, () => assertGives(run(`${EMPTY} ${body}`), expected));
  }

  test("an entry of an object literal, read under a number", () => {
    assertGives(run("const r = record(); return r[1] ?? -1;"), 4);
  });

  test("a for...in gives the key of an entry stored under a number as a text", () => {
    assertGives(run(`${EMPTY} r[1] = 5; let t = ""; for (const k in r) { t = k + "!"; } return t;`, "string"), "1!");
  });

  for (const member of ["Num.B", "HostNumber.high"]) {
    for (const [title, body, expected] of [
      ["reads an entry stored under its number", `r[1] = 5; return r[${member}] ?? -1;`, 5],
      ["stores the entry its number reads", `r[${member}] = 5; return r[1] ?? -1;`, 5],
      ["stores compound to an entry stored under its number", `r[1] = 5; r[${member}] += 2; return r[1] ?? -1;`, 7],
      ["binds an entry stored under its number", `r[1] = 5; const { [${member}]: z = 9 } = r; return z;`, 5],
      [
        "leaves out of a rest an entry stored under its number",
        `r[1] = 5; r[2] = 6; const { [${member}]: z, ...s } = r; return s["2"] * 10 + (s["1"] ?? 0);`,
        60,
      ],
      [
        "reads an entry stored under a loop index",
        `for (let i = 0; i < 3; i++) { r[i] = i + 10; } return r[${member}] ?? -1;`,
        11,
      ],
    ] as const) {
      test(`${member} ${title}`, () => assertGives(run(`${EMPTY} ${body}`), expected));
    }
  }

  test("a Map keeps a number key and its text apart", () => {
    const map = "const m = new Map<number | string, number>(); m.set(1, 5);";
    assertGives(run(`${map} return m.get("1") ?? -1;`), -1);
    assertGives(run(`${map} return m.get(1) ?? -1;`), 5);
    assertGives(run(`${map} m.set("1", 6); return m.size;`), 2);
  });
});

describe("a key of a record, or a separator, that is a constant text has no type test", () => {
  const RECORD = "const r: Record<string, number> = { x: 1, y: 2 };";
  /** The number of type tests in the program of a body. */
  const typeTests = (body: string, returns?: string): number => {
    const entry = compile(body, returns);
    assert.ok(entry.kind === "program", JSON.stringify(entry));
    let count = 0;
    entry.program.functions.forEach((fn) => {
      fn.code.forEach((instr) => {
        if (instr.op === Op.TYPE_CHECK) count += 1;
      });
    });
    return count;
  };

  for (const [written, access] of [
    ["a property name", "r.x"],
    ["a string literal", 'r["x"]'],
    ["a template with no substitution", "r[`x`]"],
  ]) {
    test(`${written}: a read, a store and a compound store`, () => {
      assert.equal(typeTests(`${RECORD} return ${access};`), 0);
      assert.equal(typeTests(`${RECORD} ${access} = 7; return 1;`), 0);
      assert.equal(typeTests(`${RECORD} ${access} += 7; return 1;`), 0);
    });
  }

  for (const [written, element] of [
    ["a name", "x"],
    ["a quoted name", '"x": z'],
    ["a string literal in brackets", '["x"]: z'],
    ["a template with no substitution", "[`x`]: z"],
  ]) {
    test(`${written} in a pattern, alone and beside a rest`, () => {
      assert.equal(typeTests(`${RECORD} const { ${element} } = r; return 1;`), 0);
      assert.equal(typeTests(`${RECORD} const { ${element}, ...s } = r; return 1;`), 0);
    });
  }

  test("a separator written as a string literal", () => {
    assert.equal(
      typeTests('const xs = ["p", "q"]; return xs.join("-");', "string"),
      typeTests('const xs = ["p", "q"]; return xs.join();', "string")
    );
  });

  /** The count is of real tests: a key known only when the program runs has one for an enum member and one for a number. */
  test("a key held by a variable has both tests", () => {
    assert.equal(typeTests(`${RECORD} let k: string = "x"; return r[k];`), 2);
  });
});

/** Each is written like a constant text, or holds one, and names the entry TypeScript's own code names. */
describe("a key of a record that looks like a constant text", () => {
  const ENTRIES = 'const r: Record<string, number> = { x: 1, y: 2, "1": 4 };';
  const SUM = 'r.x * 100 + r.y * 10 + r["1"]';
  /** A read, a store of 7, a compound store of 5, and the value bound beside the rest's other entries. */
  for (const [title, key, read, stored, added, rest] of [
    ["a literal cast to an enum with a member of that value", '"x" as Text', 1, 724, 624, 124],
    ["a number literal", "1", 4, 127, 129, 520],
    ["a const that holds a text", "KEY", 2, 174, 174, 304],
  ] as const) {
    test(title, () => {
      const above = 'const KEY = "y";';
      assertGives(run(`${ENTRIES} return r[${key}];`, "number", above), read);
      assertGives(run(`${ENTRIES} r[${key}] = 7; return ${SUM};`, "number", above), stored);
      assertGives(run(`${ENTRIES} r[${key}] += 5; return ${SUM};`, "number", above), added);
      const pattern = `const { [${key}]: z, ...s } = r; return (z ?? 0) * 100 + (s.x ?? 0) * 100 + (s.y ?? 0) * 10 + (s["1"] ?? 0);`;
      assertGives(run(`${ENTRIES} ${pattern}`, "number", above), rest);
    });
  }
});

/**
 * A limit against TypeScript, whose own code turns the text into the number: an
 * operator and an index of a list store take the value as it is, and a cast
 * converts nothing.
 */
describe("a for...in key of a record stored under numbers, cast to a number", () => {
  const ENTRIES = "const r: Record<string, number> = {}; for (let i = 0; i < 3; i++) { r[i] = i + 10; }";

  test("the key is a text", () => {
    const length = "let t = 0; for (const k in r) { t += k.length; } return t;";
    assertGives(run(`${ENTRIES} ${length}`), 3);
    const joined = 'let t = ""; for (const k in r) { t += "<" + k + ">"; } return t;';
    assertGives(run(`${ENTRIES} ${joined}`, "string"), "<0><1><2>");
  });

  test("arithmetic gives nothing, and a comparison with a number is false", () => {
    const cast = "(k as string | number) as number";
    for (const expression of ["n * 3", "n - 1", "n + 1", "n / 2", "-n"]) {
      const body = `let c = 0; for (const k in r) { const n: number = ${cast}; const v: number | undefined = ${expression}; if (v === undefined) { c += 1; } } return c;`;
      assertGives(run(`${ENTRIES} ${body}`), 3);
    }
    for (const comparison of ["n < 2", "n > 0", "n <= 2", "n >= 0", "n == 1", "n != 1", "n !== 1"]) {
      const body = `let c = 0; for (const k in r) { const n: number = ${cast}; if (${comparison}) { c += 1; } } return c;`;
      assertGives(run(`${ENTRIES} ${body}`), 0);
    }
  });

  test("arithmetic gives nothing where the key reaches the number type through any, with no cast", () => {
    const body =
      "let c = 0; for (const k in r) { const a: any = k; const n: number = a; const v: number | undefined = n * 3; if (v === undefined) { c += 1; } } return c;";
    assertGives(run(`${ENTRIES} ${body}`), 3);
  });

  test("a list store under it, plain or compound, faults, and a list read finds the element", () => {
    const list = `${ENTRIES} const xs = [7, 8, 9];`;
    assertFaults(run(`${list} for (const k in r) { xs[(k as string | number) as number] = 9; } return 1;`));
    assertFaults(run(`${list} for (const k in r) { xs[(k as string | number) as number] += 9; } return 1;`));
    assertGives(
      run(`${list} let t = 0; for (const k in r) { t += xs[(k as string | number) as number]; } return t;`),
      24
    );
  });
});

test("a struct store under a key typed as an index name that holds an enum member names the member's text", () => {
  for (const member of ["Num.B", "HostNumber.high"]) {
    assertGives(
      run(
        `const o = bag(); let k: "1" = (${member} as ${enumOf(member)} | "1") as "1"; o[k] = 9; return o["0"] * 10 + o["1"];`
      ),
      39
    );
    assertGives(
      run(
        `const o = bag(); let k: "0" = (${member} as ${enumOf(member)} | "0") as "0"; o[k] = 9; return o["0"] * 10 + o["1"];`
      ),
      39
    );
  }
});

describe("an enum member as the separator of a join", () => {
  test("a text-valued member written in place", () => {
    assertGives(run("return [1, 2].join(Text.B);", "string"), "1y2");
    assertGives(run("return [1, 2].join(HostText.x);", "string"), "1y2");
  });
  for (const [member, text] of MEMBERS) {
    test(`${member} behind a type that shows no enum`, () => {
      for (const declare of [
        `const e = ${member} as string | number;`,
        `const e: string = (${member} as ${enumOf(member)} | string) as string;`,
      ]) {
        assertGives(run(`${declare} return [1, 2].join(e as string);`, "string"), `1${text}2`);
      }
    });
  }
});

/** Limits. TypeScript's own code gives a value for each. */
describe("an enum member as the key of a Map and as an index", () => {
  /** A converted key would come back from `keys()` as text under the enum's type. */
  test("a Map faults on one, in a store and in a read", () => {
    for (const member of ["Text.B", "Num.B"]) {
      const type = enumOf(member);
      assertFaults(run(`const m = new Map<${type}, number>(); m.set(${member}, 1); return 1;`));
      assertFaults(run(`const m = new Map<${type}, number>(); return m.get(${member}) ?? -1;`));
    }
  });

  /** TypeScript reads and stores the element at the member's number. */
  test("a list or text read under a number-valued member gives nothing, and a list store faults", () => {
    for (const member of ["Num.B", "HostNumber.high"]) {
      assertGives(run(`const xs = [5, 6]; return xs[${member}] ?? -1;`), -1);
      assertFaults(run(`const xs = [5, 6]; xs[${member}] = 7; return xs[1];`));
      assertGives(run(`const t = "pq"; return t[${member}] ?? "none";`, "string"), "none");
    }
  });
});

/**
 * A limit against TypeScript, whose value is the string `"q"` or `"B"` itself. A
 * literal cast to an enum none of whose members has that value is an enum value
 * with the text as its key: `"q" as Text` has no text, and `"B" as Text` is the
 * member `Text.B`, whose text is `y`. The cast to the text's literal type hides
 * the enum from the key's type.
 */
describe("a literal cast to an enum that has no member of that value, as a key and as a separator", () => {
  const NO_MEMBER = 'let k: "q" = (("q" as Text) as Text | "q") as "q";';
  const KEY_OF_MEMBER = 'let k: "B" = (("B" as Text) as Text | "B") as "B";';
  const OBJECT = "const o = { q: 1, B: 2, y: 3 };";
  const RECORD = "const r: Record<string, number> = { q: 1, B: 2, y: 3 };";

  test("one that is no member's key faults", () => {
    for (const use of [
      `${OBJECT} return o[k];`,
      `${OBJECT} o[k] = 7; return o.q;`,
      `${OBJECT} const { [k]: z } = o; return z;`,
      `${RECORD} return r[k];`,
      `${RECORD} r[k] = 7; return r.q;`,
      `${RECORD} const { [k]: z } = r; return z;`,
      "return [1].join(k).length;",
    ]) {
      assertFaults(run(`${NO_MEMBER} ${use}`));
    }
  });

  test("one that is a member's key names the text of that member", () => {
    for (const [use, expected] of [
      [`${OBJECT} return o[k];`, 3],
      [`${OBJECT} o[k] = 7; return o.B * 10 + o.y;`, 27],
      [`${OBJECT} const { [k]: z } = o; return z;`, 3],
      [`${RECORD} return r[k];`, 3],
      [`${RECORD} r[k] = 7; return r.B * 10 + r.y;`, 27],
      [`${RECORD} const { [k]: z } = r; return z;`, 3],
    ] as const) {
      assertGives(run(`${KEY_OF_MEMBER} ${use}`), expected);
    }
    assertGives(run(`${KEY_OF_MEMBER} return [1, 2].join(k);`, "string"), "1y2");
  });
});

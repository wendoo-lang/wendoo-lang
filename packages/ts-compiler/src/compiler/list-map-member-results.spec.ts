/**
 * The results of the list and map members that change or copy a list or map,
 * compiled through the project harness and run in the VM. The model is
 * TypeScript's with the departures and refusals of
 * `docs/specs/user-code-builtins.md` ("Built-ins this spec adds or fixes",
 * "Receivers and arguments that are nothing", and "The rule", second
 * paragraph, for the iterator refusal):
 *
 * - `xs.push(v)` and `xs.unshift(v)` give the list's length after the call.
 * - `xs.reverse()` reverses the receiver in place and gives the receiver
 *   itself, so a later change through the result is seen through the receiver.
 * - `xs.slice(start?, end?)` truncates an index toward zero, counts a negative
 *   index from the end, clamps each index to the list, and gives an empty list
 *   for an end before the start; an index that is nothing acts as the omitted
 *   one. `xs.splice(start, deleteCount?, ...items)` resolves its start the same
 *   way and clamps its count to the elements after the start; a start that is
 *   nothing changes nothing and gives nothing, and a count that is nothing
 *   removes to the end, as an omitted count does.
 * - `xs.concat(...items)` adds the elements of an item that is a list and any
 *   other item as one element, decided per item when the call runs.
 * - `m.delete(k)` is `true` when the map held the key before the call.
 * - The ambient `ConcatArray<T>` exists to type `concat`: a value of that type
 *   is an item of `concat`, and a use of its members is refused.
 * - A value typed by a type alias of a list or map type is that list or map; a
 *   user type named like an ambient one (`Array`, `ReadonlyArray`, `Map`) is the
 *   user's type.
 * - A receiver expression and each argument are evaluated once.
 * - An array literal takes the list type expected of it, and its own type where
 *   none is expected; where any other type is expected, such as `any` or a union
 *   of a list and another type, it is refused. One given to `concat` as an item
 *   is a list of the receiver's list type.
 * - A spread is refused when its operand is not a list by its static type.
 * - A member of a value typed by the ambient `Iterator` or `IterableIterator`
 *   is refused with `BuiltinMethodCallNotSupported`, once per use.
 *
 * In the receiver tables, each list receiver starts as `[1, 2, 3]` and each
 * map receiver as `{a: 1, b: 2}`; a use reports the member's result and then
 * the receiver as it reads after the call, so one expected text checks both.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List, runtime } from "@wendoo/core";
import { type BrainServices, mkVariableTileId } from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef, BrainTileOperatorDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  CoreTypeIds,
  type ExecutionContext,
  extractNumberValue,
  HandleTable,
  type IBrain,
  isListValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  type Scheduler,
  type Value,
  VmStatus,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";
import { registerUserTile } from "../runtime/registration-bridge.js";
import { buildUserTileMetadata } from "../runtime/user-tile-metadata.js";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { expectDiagnostic } from "../testsupport/diag-coverage.js";
import { compileUserSource, runUserSource, runUserSources } from "../testsupport/run-user-source.js";
import { buildAmbientDeclarations } from "./ambient.js";
import { LoweringDiagCode } from "./diag-codes.js";
import { UserTileProject } from "./project.js";
import type { CompileDiagnostic } from "./types.js";

/** A sensor returning `returns` whose onExecute body is `body`; `above` precedes it and `below` follows it. */
function sensor(returns: string, body: string, above = "", below = ""): string {
  return `import { Sensor, type Context } from "wendoo";
${above}
export default Sensor({
  name: "member result probe",
  onExecute(ctx: Context): ${returns} {
    ${body}
  },
});
${below}
`;
}

/** The value `outcome` returns, asserting the source compiled clean and ran to completion. */
function returnedValue(outcome: ReturnType<typeof runUserSource>): number | string | boolean {
  assert.equal(outcome.kind, "value", `expected a value: ${JSON.stringify(outcome)}`);
  const value = (outcome as { value: Value | undefined }).value;
  assert.ok(value, "expected a return value");
  return (value as { v: number | string | boolean }).v;
}

function runText(body: string, above = "", below = ""): string | number | boolean {
  return returnedValue(runUserSource(sensor("string", body, above, below)));
}

function runNumber(body: string, above = ""): string | number | boolean {
  return returnedValue(runUserSource(sensor("number", body, above)));
}

/** TypeScript errors and compile diagnostics of `source`, in one list. */
function diagnosticsOf(source: string): CompileDiagnostic[] {
  const result = compileUserSource(source);
  return [...[...result.tsErrors.values()].flat(), ...(result.results.get("entry.ts")?.diagnostics ?? [])];
}

/** Assert `source` is refused with `code` exactly once and with nothing else. */
function expectRefusedOnce(source: string, code: LoweringDiagCode): void {
  const diagnostics = diagnosticsOf(source);
  expectDiagnostic(diagnostics, code);
  assert.deepEqual(
    diagnostics.map((d) => d.code),
    [code],
    `expected one diagnostic ${code}, got ${JSON.stringify(diagnostics)}`
  );
}

/** The values the list uses push, insert and concatenate, as locals of the function the use is in. */
const VALUES = "const zero = 0; const four = 4; const five = 5;";

/**
 * A place a list or map receiver lives. `r` is the receiver expression a use
 * calls the member on, `o` an expression reading the receiver afterwards, and
 * `place` puts the use's statements where `r` and `o` are in scope. `suffix`
 * is what the source appends to the use's result.
 */
interface Receiver {
  name: string;
  r: string;
  o: string;
  place: (stmts: string) => { above?: string; body: string };
  suffix?: string;
  /** The receiver is a readonly list, so only the members that copy apply. */
  readonly?: boolean;
}

const LIST_RECEIVERS: readonly Receiver[] = [
  {
    name: "a local",
    r: "xs",
    o: "xs",
    place: (s) => ({ body: `const xs = [1, 2, 3]; ${VALUES} ${s}` }),
  },
  {
    name: "a readonly list",
    r: "xs",
    o: "xs",
    readonly: true,
    place: (s) => ({ body: `const xs: readonly number[] = [1, 2, 3]; ${VALUES} ${s}` }),
  },
  {
    name: "a field of an interface value",
    r: "b.xs",
    o: "b.xs",
    place: (s) => ({
      above: "interface Box { xs: number[] }",
      body: `const b: Box = { xs: [1, 2, 3] }; ${VALUES} ${s}`,
    }),
  },
  {
    name: "a class field through this",
    r: "this.xs",
    o: "this.xs",
    place: (s) => ({
      above: `class Holder { xs: number[] = [1, 2, 3]; run(): string { ${VALUES} ${s} } }`,
      body: "return new Holder().run();",
    }),
  },
  {
    name: "a module-level let",
    r: "xs",
    o: "xs",
    place: (s) => ({ above: "let xs = [1, 2, 3];", body: `${VALUES} ${s}` }),
  },
  {
    name: "a map's value",
    r: 'm.get("a")!',
    o: 'm.get("a")!',
    place: (s) => ({ body: `const m = new Map<string, number[]>([["a", [1, 2, 3]]]); ${VALUES} ${s}` }),
  },
  {
    // `#1`: the call that gives the receiver runs once.
    name: "a call's result",
    r: "make()",
    o: "held",
    suffix: "#1",
    place: (s) => ({
      above: "let count = 0;\nconst held = [1, 2, 3];\nfunction make(): number[] { count += 1; return held; }",
      body: `function use(): string { ${VALUES} ${s} }\nreturn \`\${use()}#\${count}\`;`,
    }),
  },
  {
    name: "a parameter",
    r: "a",
    o: "a",
    place: (s) => ({ above: `function f(a: number[]): string { ${VALUES} ${s} }`, body: "return f([1, 2, 3]);" }),
  },
  {
    name: "a list of a type parameter",
    r: "a",
    o: "a",
    place: (s) => ({
      above: `function f<T>(a: T[], zero: T, four: T, five: T): string { ${s} }`,
      body: "return f([1, 2, 3], 0, 4, 5);",
    }),
  },
  {
    name: "a non-null assertion",
    r: "xs!",
    o: "xs!",
    place: (s) => ({
      above: "function maybe(): number[] | undefined { return [1, 2, 3]; }",
      body: `const xs = maybe(); ${VALUES} ${s}`,
    }),
  },
  {
    name: "parentheses",
    r: "(xs)",
    o: "xs",
    place: (s) => ({ body: `const xs = [1, 2, 3]; ${VALUES} ${s}` }),
  },
  {
    name: "an element of a list of lists",
    r: "xss[0]",
    o: "xss[0]",
    place: (s) => ({ body: `const xss = [[1, 2, 3]]; ${VALUES} ${s}` }),
  },
];

/**
 * A use of a list member: `use` builds its statements from the receiver and
 * the read-back expression; `expected` is the text TypeScript returns for a
 * receiver holding `[1, 2, 3]`. `mutates` marks a member a readonly list lacks.
 */
interface ListUse {
  member: string;
  mutates: boolean;
  use: (r: string, o: string) => string;
  expected: string;
}

const LIST_USES: readonly ListUse[] = [
  {
    member: "push",
    mutates: true,
    use: (r, o) => `const n = ${r}.push(four); return \`\${n}|\${${o}.join()}\`;`,
    expected: "4|1,2,3,4",
  },
  {
    member: "unshift",
    mutates: true,
    use: (r, o) => `const n = ${r}.unshift(zero); return \`\${n}|\${${o}.join()}\`;`,
    expected: "4|0,1,2,3",
  },
  {
    // The result is the receiver: the push through it shows in both.
    member: "reverse",
    mutates: true,
    use: (r, o) => `const v = ${r}.reverse(); v.push(five); return \`\${v.join()}|\${${o}.join()}\`;`,
    expected: "3,2,1,5|3,2,1,5",
  },
  {
    member: "splice",
    mutates: true,
    use: (r, o) => `const v = ${r}.splice(1, 1, four); return \`\${v.join()}|\${${o}.join()}\`;`,
    expected: "2|1,4,3",
  },
  {
    member: "slice",
    mutates: false,
    use: (r, o) => `const v = ${r}.slice(-2); return \`\${v.join()}|\${${o}.join()}\`;`,
    expected: "2,3|1,2,3",
  },
  {
    member: "concat",
    mutates: false,
    use: (r, o) => `const v = ${r}.concat(four, [five]); return \`\${v.join()}|\${${o}.join()}\`;`,
    expected: "1,2,3,4,5|1,2,3",
  },
];

describe("a list member's result and its receiver, on each kind of receiver", () => {
  for (const receiver of LIST_RECEIVERS) {
    for (const use of LIST_USES) {
      if (receiver.readonly && use.mutates) continue;
      test(`${use.member} on ${receiver.name}`, () => {
        const { above, body } = receiver.place(use.use(receiver.r, receiver.o));
        assert.equal(runText(body, above), use.expected + (receiver.suffix ?? ""));
      });
    }
  }

  const maybe = "function maybe(): number[] | undefined { return [1, 2, 3]; }";
  test("push through ?. on a nullable list", () => {
    assert.equal(
      runText(`const xs = maybe(); const n = xs?.push(4) ?? -1; return \`\${n}|\${xs!.join()}\`;`, maybe),
      "4|1,2,3,4"
    );
  });

  test("unshift through ?. on a nullable list", () => {
    assert.equal(
      runText(`const xs = maybe(); const n = xs?.unshift(0) ?? -1; return \`\${n}|\${xs!.join()}\`;`, maybe),
      "4|0,1,2,3"
    );
  });

  test("reverse through ?. on a nullable list", () => {
    assert.equal(
      runText(
        `const xs = maybe(); const v = xs?.reverse(); v?.push(5); return \`\${v?.join() ?? ''}|\${xs!.join()}\`;`,
        maybe
      ),
      "3,2,1,5|3,2,1,5"
    );
  });

  test("slice and concat through ?. on a nullable list", () => {
    assert.equal(
      runText(
        `const xs = maybe(); return \`\${xs?.slice(-2).join() ?? ''}|\${xs?.concat(4, [5]).join() ?? ''}\`;`,
        maybe
      ),
      "2,3|1,2,3,4,5"
    );
  });

  test("a member through ?. on a list that is nothing does not run", () => {
    assert.equal(
      runText(
        `const xs = none(); const n = xs?.push(4) ?? -1; const v = xs?.reverse(); return \`\${n}|\${v === undefined ? 'none' : 'list'}\`;`,
        "function none(): number[] | undefined { return undefined; }"
      ),
      "-1|none"
    );
  });
});

const MAP_INIT = 'new Map<string, number>([["a", 1], ["b", 2]])';

const MAP_RECEIVERS: readonly Receiver[] = [
  { name: "a local", r: "m", o: "m", place: (s) => ({ body: `const m = ${MAP_INIT}; ${s}` }) },
  {
    name: "a field of an interface value",
    r: "g.m",
    o: "g.m",
    place: (s) => ({
      above: "interface Reg { m: Map<string, number> }",
      body: `const g: Reg = { m: ${MAP_INIT} }; ${s}`,
    }),
  },
  {
    name: "a class field through this",
    r: "this.m",
    o: "this.m",
    place: (s) => ({
      above: `class Holder { m: Map<string, number> = ${MAP_INIT}; run(): string { ${s} } }`,
      body: "return new Holder().run();",
    }),
  },
  { name: "a module-level let", r: "m", o: "m", place: (s) => ({ above: `let m = ${MAP_INIT};`, body: s }) },
  {
    name: "a map's value",
    r: 'mm.get("k")!',
    o: 'mm.get("k")!',
    place: (s) => ({ body: `const mm = new Map<string, Map<string, number>>([["k", ${MAP_INIT}]]); ${s}` }),
  },
  {
    // `#2`: the use deletes twice, and each call that gives the receiver runs once.
    name: "a call's result",
    r: "make()",
    o: "held",
    suffix: "#2",
    place: (s) => ({
      above: `let count = 0;\nconst held = ${MAP_INIT};\nfunction make(): Map<string, number> { count += 1; return held; }`,
      body: `function use(): string { ${s} }\nreturn \`\${use()}#\${count}\`;`,
    }),
  },
  {
    name: "a parameter",
    r: "p",
    o: "p",
    place: (s) => ({ above: `function f(p: Map<string, number>): string { ${s} }`, body: `return f(${MAP_INIT});` }),
  },
  {
    name: "a map of a type parameter",
    r: "p",
    o: "p",
    place: (s) => ({ above: `function f<V>(p: Map<string, V>): string { ${s} }`, body: `return f(${MAP_INIT});` }),
  },
  {
    name: "a non-null assertion",
    r: "m!",
    o: "m!",
    place: (s) => ({
      above: `function maybe(): Map<string, number> | undefined { return ${MAP_INIT}; }`,
      body: `const m = maybe(); ${s}`,
    }),
  },
  { name: "parentheses", r: "(m)", o: "m", place: (s) => ({ body: `const m = ${MAP_INIT}; ${s}` }) },
  {
    name: "an element of a list of maps",
    r: "ms[0]",
    o: "ms[0]",
    place: (s) => ({ body: `const ms = [${MAP_INIT}]; ${s}` }),
  },
];

describe("m.delete(k) on each kind of receiver: whether the map held the key", () => {
  const use = (r: string, o: string): string =>
    `const a = ${r}.delete("a"); const z = ${r}.delete("z"); return \`\${a ? "y" : "n"}\${z ? "y" : "n"}|\${${o}.size}\`;`;
  for (const receiver of MAP_RECEIVERS) {
    test(`delete on ${receiver.name}`, () => {
      const { above, body } = receiver.place(use(receiver.r, receiver.o));
      assert.equal(runText(body, above), `yn|1${receiver.suffix ?? ""}`);
    });
  }

  test("delete through ?. on a nullable map", () => {
    assert.equal(
      runText(
        `const m = maybe(); const a = m?.delete("a") ?? false; return \`\${a ? "y" : "n"}|\${m!.size}\`;`,
        `function maybe(): Map<string, number> | undefined { return ${MAP_INIT}; }`
      ),
      "y|1"
    );
  });

  test("the key argument is evaluated once", () => {
    assert.equal(
      runText(
        `const m = ${MAP_INIT}; const a = m.delete(key()); return \`\${a ? "y" : "n"}|\${m.size}|\${count}\`;`,
        'let count = 0;\nfunction key(): string { count += 1; return "a"; }'
      ),
      "y|1|1"
    );
  });
});

describe("uses of a member's value", () => {
  test("push in an expression", () => {
    assert.equal(runNumber("const xs = [1, 2, 3]; return xs.push(4) + 1;"), 5);
  });

  test("push and reverse as statements", () => {
    assert.equal(runText("const xs = [1, 2, 3]; xs.push(4); xs.reverse(); return xs.join();"), "4,3,2,1");
  });

  test("reverse chained", () => {
    assert.equal(runText(`const xs = [1, 2, 3]; return \`\${xs.reverse().join()}|\${xs.join()}\`;`), "3,2,1|3,2,1");
  });

  test("a push on the result of reverse is seen through the receiver", () => {
    assert.equal(runText("const xs = [1, 2, 3]; xs.reverse().push(9); return xs.join();"), "3,2,1,9");
  });

  test("returned from functions typed by each member's result type", () => {
    assert.equal(
      runText(
        `const xs = [1, 2, 3]; const m = new Map<string, number>([["a", 1]]);\nreturn \`\${grow(xs)}|\${front(xs)}|\${flip(xs).join()}|\${tail(xs).join()}|\${more(xs).join()}|\${drop(m) ? "y" : "n"}\`;`,
        [
          "function grow(a: number[]): number { return a.push(4); }",
          "function front(a: number[]): number { return a.unshift(0); }",
          "function flip(a: number[]): number[] { return a.reverse(); }",
          "function tail(a: number[]): number[] { return a.slice(-2); }",
          "function more(a: number[]): number[] { return a.concat(9); }",
          'function drop(m: Map<string, number>): boolean { return m.delete("a"); }',
        ].join("\n")
      ),
      // grow: [1,2,3,4] -> 4; front: [0,1,2,3,4] -> 5; flip: [4,3,2,1,0]; tail of that; more of that.
      "4|5|4,3,2,1,0|1,0|4,3,2,1,0,9|y"
    );
  });

  test("tested in a condition", () => {
    assert.equal(
      runText(
        'const xs = [1, 2, 3]; const m = new Map<string, number>([["a", 1]]);\nlet s = "";\nif (xs.push(4) === 4) s += "p";\nif (m.delete("a")) s += "d";\nif (m.delete("a")) s += "x";\nreturn m.delete("z") ? "wrong" : s;'
      ),
      "pd"
    );
  });

  test("delete's value is a boolean", () => {
    assert.equal(returnedValue(runUserSource(sensor("boolean", `const m = ${MAP_INIT}; return m.delete("b");`))), true);
  });
});

describe("slice resolves each index as TypeScript does", () => {
  const cases: readonly [string, string][] = [
    ["xs.slice(-2)", "2,3"],
    ["xs.slice(1, -1)", "2"],
    ["xs.slice(-3, -1)", "1,2"],
    ["xs.slice(-10)", "1,2,3"],
    ["xs.slice(0, 100)", "1,2,3"],
    ["xs.slice(2, 1)", ""],
    ["xs.slice(3)", ""],
    ["xs.slice(1, -10)", ""],
    ["xs.slice(-1, 3)", "3"],
    ["xs.slice()", "1,2,3"],
    ["xs.slice(1)", "2,3"],
    ["xs.slice(1.5)", "2,3"],
    ["xs.slice(-1.5)", "3"],
    ["xs.slice(-0.5)", "1,2,3"],
    ["xs.slice(0, -0.5)", ""],
  ];
  for (const [call, expected] of cases) {
    test(call, () => {
      assert.equal(runText(`const xs = [1, 2, 3]; return ${call}.join();`), expected);
    });
  }

  test("a computed start between -1 and 0 on a one-element list", () => {
    assert.equal(runText("const ys = [7]; return ys.slice(-ys.length / 2).join();"), "7");
  });

  test("indexes held in variables, a negative one included", () => {
    assert.equal(
      runText(
        `const xs = [1, 2, 3]; const k = -2; const s = 1; const e = -1; return \`\${xs.slice(k).join()}|\${xs.slice(s, e).join()}\`;`
      ),
      "2,3|2"
    );
  });

  test("an index that is nothing acts as the omitted index", () => {
    assert.equal(
      runText(
        `const xs = [1, 2, 3]; const s = none(); return \`\${xs.slice(s).join()}|\${xs.slice(1, s).join()}\`;`,
        "function none(): number | undefined { return undefined; }"
      ),
      "1,2,3|2,3"
    );
  });

  test("each index argument is evaluated once", () => {
    assert.equal(
      runText(
        `const xs = [1, 2, 3, 4]; const v = xs.slice(at(-3), at(-1)); return \`\${v.join()}|\${count}\`;`,
        "let count = 0;\nfunction at(i: number): number { count += 1; return i; }"
      ),
      "2,3|2"
    );
  });
});

describe("splice resolves its start as slice resolves an index and clamps its count", () => {
  const cases: readonly [string, string][] = [
    ["xs.splice(-2)", "2,3|1"],
    ["xs.splice(1, 10)", "2,3|1"],
    ["xs.splice(-2, 1, 9)", "2|1,9,3"],
    ["xs.splice(5, 0, 9)", "|1,2,3,9"],
    ["xs.splice(1, -1)", "|1,2,3"],
    ["xs.splice(-10, 1)", "1|2,3"],
    ["xs.splice(1, 1.9)", "2|1,3"],
  ];
  for (const [call, expected] of cases) {
    test(call, () => {
      assert.equal(
        runText(`const xs = [1, 2, 3]; const r = ${call}; return \`\${r.join()}|\${xs.join()}\`;`),
        expected
      );
    });
  }

  // user-code-builtins.md, "Optional argument": a count that is nothing acts as the
  // omitted count and removes to the end. TypeScript removes none for `undefined` and
  // to the end for `1 / 0` (Infinity); nothing stands for both, and the spec's rule decides.
  test("a count that is nothing removes to the end of the list, as an omitted count does", () => {
    assert.equal(
      runText(
        `const xs = [1, 2, 3]; const ys = [1, 2, 3]; const z = 0;
const r = xs.splice(1, none()); const q = ys.splice(1, 1 / z);
return \`\${r.join()}|\${xs.join()}|\${q.join()}|\${ys.join()}\`;`,
        "function none(): number | undefined { return undefined; }"
      ),
      "2,3|1|2,3|1"
    );
  });

  // user-code-builtins.md, "Required operand": a start that is nothing is a position
  // the member computes with, so the call changes nothing and its value is nothing.
  // TypeScript takes `undefined` as 0 and `1 / 0` (Infinity) as the length.
  test("a start that is nothing changes nothing and gives nothing", () => {
    assert.equal(
      runText(
        `const xs = [1, 2, 3]; const z = 0;
const r = xs.splice(1 / z, 1); const q = xs.splice(none() as number, 1, 9);
return \`\${r === undefined ? "none" : r.join()}|\${q === undefined ? "none" : q.join()}|\${xs.join()}\`;`,
        "function none(): number | undefined { return undefined; }"
      ),
      "none|none|1,2,3"
    );
  });

  test("a start between -1 and 0 is 0", () => {
    assert.equal(
      runText(`const xs = [1, 2, 3]; const r = xs.splice(-0.5, 1); return \`\${r.join()}|\${xs.join()}\`;`),
      "1|2,3"
    );
  });

  test("an item is evaluated before the list changes", () => {
    assert.equal(
      runText(`const xs = [1, 2, 3]; const r = xs.splice(0, 1, xs[1]); return \`\${r.join()}|\${xs.join()}\`;`),
      "1|2,2,3"
    );
  });

  test("each argument is evaluated once", () => {
    assert.equal(
      runText(
        `const xs = [1, 2, 3]; const r = xs.splice(at(-2), at(1), at(9)); return \`\${r.join()}|\${xs.join()}|\${count}\`;`,
        "let count = 0;\nfunction at(i: number): number { count += 1; return i; }"
      ),
      "2|1,9,3|3"
    );
  });
});

describe("concat adds a list item's elements and any other item as one element", () => {
  const cases: readonly [string, string, string, string?][] = [
    ["a value", "const xs = [1, 2, 3]; return xs.concat(4).join();", "1,2,3,4"],
    ["a list variable", "const xs = [1, 2, 3]; const ys = [4, 5]; return xs.concat(ys).join();", "1,2,3,4,5"],
    ["a list literal", "const xs = [1, 2, 3]; return xs.concat([4]).join();", "1,2,3,4"],
    ["an empty list literal", "const xs = [1, 2, 3]; return xs.concat([]).join();", "1,2,3"],
    [
      "several items, mixed",
      "const xs = [1, 2, 3]; const ys = [4]; return xs.concat(ys, 5, [6, 7]).join();",
      "1,2,3,4,5,6,7",
    ],
    [
      "a union-typed item, as a list and as a value",
      "const xs = [1, 2, 3]; return xs.concat(pick(true), pick(false)).join();",
      "1,2,3,4,5,6",
      "function pick(l: boolean): number | number[] { const ys = [4, 5]; return l ? ys : 6; }",
    ],
    [
      "an item of a type parameter",
      "return add([1, 2, 3], 4).join();",
      "1,2,3,4",
      "function add<T>(a: T[], v: T): T[] { return a.concat(v); }",
    ],
    [
      "a ConcatArray-typed list",
      "const xs = [1, 2, 3]; const ys = [4, 5]; const c: ConcatArray<number> = ys; return xs.concat(c).join();",
      "1,2,3,4,5",
    ],
    [
      "a ConcatArray-typed variable given a list variable",
      "const xs = [1, 2, 3]; const ys = [4, 5]; const c: ConcatArray<number> = ys; return xs.concat(c, 6, c).join();",
      "1,2,3,4,5,6,4,5",
    ],
    [
      "a ConcatArray-typed parameter given a list",
      "const ys = [4, 5]; return add(ys);",
      "1,4,5",
      "function add(c: ConcatArray<number>): string { return [1].concat(c).join(); }",
    ],
    [
      "a list literal of object literals",
      "const ps: P[] = [{ v: 1 }]; return ps.concat({ v: 2 }, [{ v: 3 }]).map((p) => p.v).join();",
      "1,2,3",
      "interface P { v: number }",
    ],
    [
      "a list of lists given an empty list",
      "const xss = [[1], [2]]; const v = xss.concat([[]]); return [v.length, v[2].length].join();",
      "3,0",
    ],
    [
      // A list of lists gains the elements of a list of lists, one level.
      "a list of lists given a list of lists",
      `const xss = [[1], [2]]; const v = xss.concat([[3, 4]], [[5]]); return \`\${v.length}|\${v[2].join()}|\${v[3].join()}\`;`,
      "4|3,4|5",
    ],
    [
      "an item that is nothing is one element",
      `const xs: (number | undefined)[] = [1]; const v = xs.concat(none(), 2); return \`\${v.length}|\${v[1] === undefined ? 'none' : 'value'}|\${v[2] ?? -1}\`;`,
      "3|none|2",
      "function none(): number | undefined { return undefined; }",
    ],
    [
      "spread items, each spread element an item",
      `const xs = [1]; const yss = [[2, 3], [4]]; const v = xs.concat(...yss); return \`\${v.length}|\${v.join()}\`;`,
      "4|1,2,3,4",
    ],
    [
      "a list literal in parentheses, and one spread",
      "const xs = [1]; return xs.concat(([2]), ...[3, 4], ...([5])).join();",
      "1,2,3,4,5",
    ],
    [
      "a list literal on a readonly receiver",
      "const xs: readonly number[] = [1]; return xs.concat([2], 3, []).join();",
      "1,2,3",
    ],
    [
      "a list literal on a receiver of a type parameter's list",
      "return add([1], 2).join();",
      "1,2,2",
      "function add<T>(a: T[], v: T): T[] { return a.concat([v, v]); }",
    ],
    ["the receiver is not changed", "const xs = [1, 2, 3]; xs.concat(4, [5]); return xs.join();", "1,2,3"],
  ];
  for (const [name, body, expected, above] of cases) {
    test(name, () => {
      assert.equal(runText(body, above), expected);
    });
  }

  test("each item is evaluated once", () => {
    assert.equal(
      runText(
        `const xs = [1, 2, 3]; const v = xs.concat(more(), item()); return \`\${v.join()}|\${count}\`;`,
        "let count = 0;\nfunction more(): number[] { count += 1; return [4]; }\nfunction item(): number { count += 10; return 5; }"
      ),
      "1,2,3,4,5|11"
    );
  });
});

describe("an argument of push and unshift is evaluated once", () => {
  const above = "let count = 0;\nfunction next(): number { count += 1; return 9; }";
  test("push", () => {
    assert.equal(
      runText(`const xs = [1]; const n = xs.push(next()); return \`\${n}|\${xs.join()}|\${count}\`;`, above),
      "2|1,9|1"
    );
  });

  test("unshift", () => {
    assert.equal(
      runText(`const xs = [1]; const n = xs.unshift(next()); return \`\${n}|\${xs.join()}|\${count}\`;`, above),
      "2|9,1|1"
    );
  });
});

describe("an array literal's expected type decides whether it is a list", () => {
  const refused: readonly [string, string, string?][] = [
    ["a variable of an object type", "const x: { length: number } = [1, 2, 3]; return x.length;"],
    ["a let assigned later", "let x: { length: number }; x = [1, 2, 3]; return x.length;"],
    ["an argument", "return f([1, 2, 3]);", "function f(x: { length: number }): number { return x.length; }"],
    [
      "a method argument",
      "return new C().m([1]);",
      "class C { m(x: { length: number }): number { return x.length; } }",
    ],
    ["a return value", "return f().length;", "function f(): { length: number } { return [1, 2, 3]; }"],
    ["an arrow's result", "const f = (): { length: number } => [1, 2, 3]; return f().length;"],
    [
      "a default parameter",
      "return f();",
      "function f(x: { length: number } = [1, 2, 3]): number { return x.length; }",
    ],
    ["a ternary branch", "const x: { length: number } = ctx ? [1, 2] : [3]; return x.length;"],
    ["an assertion", "return ([1, 2, 3] as { length: number }).length;"],
    ["an object type or null", "const x: { length: number } | null = [1, 2, 3]; return x.length;"],
    ["a destructured object type", "const { length }: { length: number } = [1, 2, 3]; return length;"],
    ["an intersection", "const x: { length: number } & { 0: number } = [1, 2, 3]; return x.length;"],
    ["an object type of a list's method", "const x: { join(): string } = [1, 2, 3]; return x.join().length;"],
    ["a named interface", "const x: Sized = [1, 2, 3]; return x.length;", "interface Sized { length: number }"],
    ["the empty object type", "const x: {} = [1, 2, 3]; return 1;"],
    ["an Iterable", "const x: Iterable<number> = [1, 2, 3]; return 1;"],
    ["an ArrayLike", "const x: ArrayLike<number> = [1, 2, 3]; return x.length;"],
    [
      "a union of a list type and an object type the literal fits",
      "return f([1, 2, 3]);",
      "function f(x: { length: number } | number[]): number { return x.length; }",
    ],
    ["a destructuring pattern", "const [a, b] = [1, 2]; return a + b;"],
  ];
  for (const [name, body, above] of refused) {
    test(`${name} refuses the literal`, () => {
      expectDiagnostic(diagnosticsOf(sensor("number", body, above)), LoweringDiagCode.CannotDetermineListType);
    });
  }

  // A value whose static type is not purely a list is not read as a list, so the
  // literal is refused where it would become such a value.
  const mixed = `interface Q { q: number; length: number }
interface P { length: number }
class Stack { n = 0; push(v: number): number { this.n += v; return this.n; } }
function size(x: number[] | Q): number { return x.length; }
`;
  const refusedOnce: readonly [string, string, string?][] = [
    ["a list or a value", "const v: number | number[] = [1, 2]; return typeof v === 'number' ? 0 : v.length;"],
    ["two list types", "const v: number[] | string[] = [1, 2]; return v.length;"],
    ["a list or an interface, an argument", "return size([1, 2, 3]);"],
    ["a list or an interface, a return value", "return f().length;", "function f(): number[] | Q { return [1, 2]; }"],
    [
      "a list or an interface, a field",
      "const h: H = { v: [1, 2] }; return h.v.length;",
      "interface H { v: number[] | Q }",
    ],
    ["a list or an interface, a class field", "return new H().v.length;", "class H { v: number[] | Q = [1, 2]; }"],
    ["a list or an interface, a list element", "const h: (number[] | Q)[] = [[1, 2]]; return h[0].length;"],
    [
      "a list or an interface, a ternary branch",
      "return f(true).length;",
      "function f(l: boolean): number[] | Q { const q: Q = { q: 1, length: 9 }; return l ? [1, 2] : q; }",
    ],
    [
      "a list, an interface or null",
      "return f([1, 2]);",
      "function f(x: number[] | Q | null): number { return x?.length ?? -1; }",
    ],
    [
      "a list or an interface, an optional parameter",
      "return f([1, 2, 3]);",
      "function f(x?: number[] | Q): number { return x?.length ?? -1; }",
    ],
    [
      "a list or an object type, a destructured parameter",
      "return f([1, 2]);",
      "function f({ length }: number[] | { q: number; length: number }): number { return length; }",
    ],
    [
      "a list or a class with a method of the same name",
      "return add([1, 2, 3]);",
      "function add(x: number[] | Stack): number { return x.push(4); }",
    ],
    [
      "two list types or an interface",
      "return f([1]);",
      "function f(x: number[] | string[] | Q): number { return x.length; }",
    ],
    [
      "a list or an ArrayLike",
      "return f([1, 2]);",
      "function f(x: number[] | ArrayLike<string>): number { return x.length; }",
    ],
    [
      "a list or an intersection",
      "return f([1, 2]);",
      "function f(x: number[] | ({ length: number } & { 0: number })): number { return x.length; }",
    ],
    [
      "a list or an interface, inside a concat item",
      "const hs: (number[] | Q)[] = []; const r = hs.concat([[1, 2]]); return r[0].length;",
    ],
    ["any, read as an object type", "const x: any = [1, 2, 3]; const p: { length: number } = x; return p.length;"],
    [
      "any, read as an interface",
      "return g([1, 2]);",
      "function g(p: any): number { const q: P = p; return q.length; }",
    ],
    ["any, by an assertion, read as text", "const s: string = [1, 2] as any; return s.length;"],
    ["unknown, read by an assertion", "const x: unknown = [1, 2, 3]; return (x as { length: number }).length;"],
    ["a ConcatArray, a variable", "const c: ConcatArray<number> = [4, 5]; return 1;"],
    ["a ConcatArray, an argument", "return f([4, 5]);", "function f(c: ConcatArray<number>): number { return 1; }"],
    [
      "a ConcatArray or an interface",
      "return f([1, 2]);",
      "function f(x: ConcatArray<number> | Q): number { return x.length; }",
    ],
    [
      "a ConcatArray or a class with a method of the same name",
      "return f([1, 2]).length;",
      'class K { join(): string { return "k"; } }\nfunction f(x: ConcatArray<number> | K): string { return x.join(); }',
    ],
    [
      "a ConcatArray read as an object type",
      "const x: ConcatArray<number> = [1, 2]; const p: { length: number } = x; return p.length;",
    ],
    ["a ConcatArray read as an interface", "const x: ConcatArray<number> = [1, 2]; const p: P = x; return p.length;"],
    ["a type parameter", "return f<number[]>();", "function f<T>(): number { const v = [1, 2] as T; return 1; }"],
  ];
  for (const [name, body, above = ""] of refusedOnce) {
    test(`${name}: the literal is refused, once`, () => {
      expectRefusedOnce(sensor("number", body, mixed + above), LoweringDiagCode.CannotDetermineListType);
    });
  }

  const lists: readonly [string, string, string, string?][] = [
    [
      "a type parameter given a list type",
      "return new Holder<number[]>([1, 2]).v.join();",
      "1,2",
      "class Holder<T> { v: T; constructor(v: T) { this.v = v; } }",
    ],
    ["an item of concat after a value", "const xs = [1]; return xs.concat(0, [2, 3]).join();", "1,0,2,3"],
  ];
  for (const [name, body, expected, above] of lists) {
    test(`${name} takes the literal as a list`, () => {
      assert.equal(runText(body, above), expected);
    });
  }
});

describe("a spread whose operand is not a list by its static type is refused", () => {
  const operands: readonly [string, string, string?][] = [
    ["a string literal", '"abc"'],
    ["a string variable", "s()", "function s(): string { return 'ab'; }"],
    ["a string or a list", "s()", "function s(): string | string[] { return 'ab'; }"],
    ["an Iterable", "s", "function use(s: Iterable<string>): number { BODY }"],
    ["any", "s", "function use(s: any): number { BODY }"],
  ];
  const sites: readonly [string, (operand: string) => string][] = [
    ["a concat item", (o) => `const xs: string[] = ["z"]; return xs.concat(...${o}).length;`],
    ["an array literal element", (o) => `const xs: string[] = ["z", ...${o}]; return xs.length;`],
    ["a rest argument", (o) => `return count(...${o});`],
    ["a rest argument after another", (o) => `return count("z", ...${o});`],
    ["an argument before the rest parameter", (o) => `return after(...${o});`],
    ["a function value's argument", (o) => `const f = (...p: string[]): number => p.length; return f(...${o});`],
  ];
  const callees =
    "function count(...p: string[]): number { return p.length; }\nfunction after(a?: string, ...p: string[]): number { return p.length; }";
  for (const [siteName, site] of sites) {
    for (const [operandName, operand, above = ""] of operands) {
      test(`${operandName} spread as ${siteName}`, () => {
        const body = site(operand);
        const inFunction = above.includes("BODY");
        expectRefusedOnce(
          sensor("number", inFunction ? "return 1;" : body, `${callees}\n${above.replace("BODY", body)}`),
          LoweringDiagCode.SpreadOperandNotList
        );
      });
    }
  }

  const lists: readonly [string, string, string?][] = [
    ["a readonly list", "xs", "function use(xs: readonly number[]): string { BODY }"],
    ["a tuple", "xs", "function use(xs: [number, number]): string { BODY }"],
    [
      "a union of two list types",
      "xs",
      "function use(ys: number[]): string { return each(ys); }\nfunction each(xs: number[] | [number, number]): string { BODY }",
    ],
    ["a type parameter constrained to a list", "xs", "function use<T extends number[]>(xs: T): string { BODY }"],
    ["a list or undefined, asserted present", "xs!", "function use(xs: number[] | undefined): string { BODY }"],
  ];
  for (const [name, operand, above = ""] of lists) {
    test(`${name} is spread at each site`, () => {
      const body = `const a: number[] = [0, ...${operand}]; const b = [0].concat(...${operand}); return \`\${a.join()}|\${b.join()}|\${join(...${operand})}\`;`;
      assert.equal(
        runText(
          "return use([1, 2]);",
          `function join(...p: number[]): string { return p.join(); }\n${above.replace("BODY", body)}`
        ),
        "0,1,2|0,1,2|1,2"
      );
    });
  }
});

describe("rest destructuring of a list whose element type does not resolve", () => {
  const cases: readonly [string, string, string?][] = [
    ["a tuple", "const a: [number, number, number] = [1, 2, 3]; const [h, ...t] = a; return h + t.length;"],
    [
      "a tuple alias",
      "const a: P = [1, 2, 3]; const [h, ...t] = a; return h + t.length;",
      "type P = [number, number, number];",
    ],
    ["a tuple into a nested pattern", "const a: [number, number] = [1, 2]; const [h, ...[i]] = a; return h + i;"],
    [
      "a tuple parameter",
      "return f([1, 2]);",
      "function f([h, ...t]: [number, number]): number { return h + t.length; }",
    ],
    ["any", "const xs = [1, 2]; return f(xs);", "function f(v: any): number { const [h, ...t] = v; return 1; }"],
  ];
  for (const [name, body, above] of cases) {
    test(`${name} is refused, once`, () => {
      expectRefusedOnce(sensor("number", body, above), LoweringDiagCode.CannotDetermineListType);
    });
  }

  test("an array literal is refused at the literal and at the rest element", () => {
    const diagnostics = diagnosticsOf(sensor("number", "const [h, ...t] = [1, 2]; return h + t.length;"));
    expectDiagnostic(diagnostics, LoweringDiagCode.CannotDetermineListType);
    assert.deepEqual(
      diagnostics.map((d) => d.code),
      [LoweringDiagCode.CannotDetermineListType, LoweringDiagCode.CannotDetermineListType]
    );
  });
});

describe("a map whose key type is an object type that does not resolve", () => {
  for (const key of ["[number, number]", "{ a: number }"]) {
    test(`new Map with the key type ${key} is refused`, () => {
      expectRefusedOnce(
        sensor("number", `const m = new Map<${key}, number>(); return 1;`),
        LoweringDiagCode.MapConstructorUnresolvableType
      );
    });
  }

  test("a key type of unknown, any or a branded string holds a string key", () => {
    assert.equal(
      runNumber(
        'const a = new Map<unknown, number>(); a.set("k", 1); const b = new Map<any, number>(); b.set("k", 1); const c = new Map<Id, number>(); c.set("k" as Id, 1); return a.size + b.size + c.size;',
        "type Id = string & { __id: true };"
      ),
      3
    );
  });
});

// `ConcatArray<T>` is declared for the parameters of `concat`. TypeScript accepts
// values for it that are not lists, such as an instance of `Like`.
describe("a member of a value typed ConcatArray<T> is refused", () => {
  const { BuiltinMethodCallNotSupported, BuiltinMemberReadNotSupported, ElementAccessOnNonListType } = LoweringDiagCode;
  const uses: readonly [string, string, LoweringDiagCode][] = [
    ["length", "return c.length;", BuiltinMemberReadNotSupported],
    ["length, destructured", "const { length } = c; return length;", BuiltinMemberReadNotSupported],
    ["an index", "return c[1];", ElementAccessOnNonListType],
    ["length through [...]", 'return c["length"];', BuiltinMemberReadNotSupported],
    ["join", "return c.join().length;", BuiltinMethodCallNotSupported],
    ["join with a separator", 'return c.join("-").length;', BuiltinMethodCallNotSupported],
    ["join with ?.()", "return c.join?.().length;", BuiltinMethodCallNotSupported],
    ["join through [...]", 'return c["join"]().length;', BuiltinMethodCallNotSupported],
    ["join read as a value", "const j = c.join; return 1;", BuiltinMemberReadNotSupported],
    ["slice", "return c.slice().length;", BuiltinMethodCallNotSupported],
    ["slice with a start and an end", "return c.slice(1, 2).length;", BuiltinMethodCallNotSupported],
  ];
  for (const [name, use, code] of uses) {
    test(`${name}, of a variable`, () => {
      expectRefusedOnce(sensor("number", `const xs = [1, 2, 3]; const c: ConcatArray<number> = xs; ${use}`), code);
    });
    test(`${name}, of a parameter given a list`, () => {
      expectRefusedOnce(
        sensor(
          "number",
          "const xs = [1, 2, 3]; return f(xs);",
          `function f(c: ConcatArray<number>): number { ${use} }`
        ),
        code
      );
    });
  }

  const receivers: readonly [string, string][] = [
    ["an optional parameter", "function f(c?: ConcatArray<number>): number { return c?.length ?? 0; }"],
    [
      "a type parameter constrained to it",
      "function f<T extends ConcatArray<number>>(c: T): number { return c.length; }",
    ],
    ["a union with a list type", "function f(c: ConcatArray<number> | number[]): number { return c.length; }"],
    [
      "a union narrowed to it",
      'function f(c: ConcatArray<number> | number): number { return typeof c === "number" ? 0 : c.length; }',
    ],
    ["a field read through an object type", "function f(h: { c: ConcatArray<number> }): number { return h.c.length; }"],
  ];
  for (const [name, above] of receivers) {
    test(`length of ${name}`, () => {
      expectRefusedOnce(sensor("number", "return 1;", above), BuiltinMemberReadNotSupported);
    });
  }

  // `Like` declares every member of `ConcatArray<number>`.
  const like = `class Like { [n: number]: number; length: number; constructor() { this.length = 4; } join(s?: string): string { return "j"; } slice(a?: number, b?: number): number[] { return [7]; } }
type CA = ConcatArray<number>;
`;

  test("a class instance typed ConcatArray is accepted in a variable, and a member of it is refused", () => {
    assert.equal(runNumber("const c: CA = new Like(); return 1;", like), 1);
    expectRefusedOnce(
      sensor("number", "const c: CA = new Like(); return c.length;", like),
      BuiltinMemberReadNotSupported
    );
    expectRefusedOnce(
      sensor("number", "const c: CA = new Like(); return c.join().length;", like),
      BuiltinMethodCallNotSupported
    );
  });

  test("a field typed ConcatArray does not resolve", () => {
    expectDiagnostic(
      diagnosticsOf(sensor("number", "const h: H = { c: new Like() }; return 1;", `${like}interface H { c: CA }`)),
      LoweringDiagCode.UnresolvableInterfaceFieldType
    );
    expectDiagnostic(
      diagnosticsOf(sensor("number", "const h = new H(); return 1;", `${like}class H { c: CA = new Like(); }`)),
      LoweringDiagCode.UnresolvableClassFieldType
    );
  });

  test("a push to a list of ConcatArray is refused", () => {
    const diagnostics = diagnosticsOf(sensor("number", "const h: CA[] = []; h.push(new Like()); return 1;", like));
    expectDiagnostic(diagnostics, LoweringDiagCode.CannotDetermineListType);
    expectDiagnostic(diagnostics, BuiltinMethodCallNotSupported);
  });

  test("a class instance is one item of concat, whichever overload TypeScript picks", () => {
    assert.equal(runNumber("return [1].concat(new Like()).length * 10 + [1].concat(2, new Like()).length;", like), 23);
  });
});

// TypeScript accepts any value with a `length` and number-keyed elements as an
// `ArrayLike<T>`, so a value of that type is not taken for a list.
describe("a value typed ArrayLike<T> is an object with a length", () => {
  const cases: readonly [string, string, string?][] = [
    ["a variable", "const a: ArrayLike<number> = o; return a.length;"],
    ["a parameter", "return f(o);", "function f(a: ArrayLike<number>): number { return a.length; }"],
    ["a return value", "return f().length;", "function f(): ArrayLike<number> { const v = { length: 1 }; return v; }"],
    ["a nullable variable", "const a: ArrayLike<number> | null = o; return a.length;"],
  ];
  for (const [name, body, above] of cases) {
    test(`${name} holding { length: 1 } reads its length`, () => {
      assert.equal(runNumber(`const o = { length: 1 }; ${body}`, above), 1);
    });
  }

  const refused: readonly [string, string, LoweringDiagCode][] = [
    [
      "a list",
      "const xs = [1]; const a: ArrayLike<number> = xs; return a.length;",
      LoweringDiagCode.NoConversionToTargetType,
    ],
    ["a string", 'const a: ArrayLike<string> = "abc"; return a.length;', LoweringDiagCode.NoConversionToTargetType],
    [
      "an ArrayLike given to Array.from",
      "const o = { length: 1 }; const a: ArrayLike<number> = o; return Array.from(a).length;",
      LoweringDiagCode.ArrayFromNonListSource,
    ],
  ];
  for (const [name, body, code] of refused) {
    test(`${name} is refused`, () => {
      expectRefusedOnce(sensor("number", body), code);
    });
  }
});

describe("a member of a value typed Iterator or IterableIterator is refused once", () => {
  const cases: readonly [string, string][] = [
    ["next", "function step(it: Iterator<number>): number { const r = it.next(); return r.done ? 0 : r.value; }"],
    [
      "next with a value",
      "function step(it: Iterator<number>): number { const r = it.next(5); return r.done ? 0 : r.value; }",
    ],
    ["return through ?.()", "function stop(it: Iterator<number>): number { const r = it.return?.(); return 1; }"],
    ["throw through ?.()", "function fail(it: Iterator<number>): number { const r = it.throw?.(5); return 1; }"],
    ["next on an IterableIterator", "function step(it: IterableIterator<number>): number { it.next(); return 1; }"],
  ];
  for (const [name, above] of cases) {
    test(name, () => {
      expectRefusedOnce(sensor("number", "return 1;", above), LoweringDiagCode.BuiltinMethodCallNotSupported);
    });
  }

  test("for...of over a list and IteratorResult as a type work", () => {
    assert.equal(
      runNumber(
        "const xs = [1, 2, 3]; let s = 0; for (const v of xs) { s += v; } const r: IteratorResult<number> = { done: false, value: 10 }; return s + (r.done ? 0 : r.value);"
      ),
      16
    );
  });
});

describe("element and value types", () => {
  /**
   * Each element type with five values keyed 1 to 5 by `key` (the boolean
   * entry 1 or 0, by truthiness); the use pushes
   * the fourth, reverses, slices the last two and concatenates the fifth and
   * a list of the first, and reports the length push gave, the keys of each
   * result and the receiver's length.
   */
  const ELEMENT_TYPES: readonly { name: string; type: string; values: string[]; key: string; above?: string }[] = [
    { name: "number", type: "number", values: ["1", "2", "3", "4", "5"], key: "(x: number): number => x" },
    {
      name: "string",
      type: "string",
      values: ['"1"', '"2"', '"3"', '"4"', '"5"'],
      key: "(x: string): string => x",
    },
    {
      name: "boolean",
      type: "boolean",
      values: ["true", "false", "true", "false", "true"],
      key: "(x: boolean): number => (x ? 1 : 0)",
    },
    {
      name: "an interface",
      type: "P",
      values: ["{ v: 1 }", "{ v: 2 }", "{ v: 3 }", "{ v: 4 }", "{ v: 5 }"],
      key: "(x: P): number => x.v",
      above: "interface P { v: number }",
    },
    {
      name: "a type alias of an object type",
      type: "Q",
      values: ["{ v: 1 }", "{ v: 2 }", "{ v: 3 }", "{ v: 4 }", "{ v: 5 }"],
      key: "(x: Q): number => x.v",
      above: "type Q = { v: number };",
    },
    {
      name: "a class instance",
      type: "K",
      values: ["new K(1)", "new K(2)", "new K(3)", "new K(4)", "new K(5)"],
      key: "(x: K): number => x.v",
      above: "class K { v: number; constructor(v: number) { this.v = v; } }",
    },
    {
      name: "a number enum",
      type: "E",
      values: ["E.A", "E.B", "E.C", "E.D", "E.X"],
      key: "(x: E): number => x",
      above: "enum E { A = 1, B = 2, C = 3, D = 4, X = 5 }",
    },
    {
      name: "a string enum",
      type: "S",
      values: ["S.A", "S.B", "S.C", "S.D", "S.X"],
      key: "(x: S): string => x",
      above: 'enum S { A = "1", B = "2", C = "3", D = "4", X = "5" }',
    },
    {
      name: "a StructType instance",
      type: "Pt",
      values: ["Pt({ v: 1 })", "Pt({ v: 2 })", "Pt({ v: 3 })", "Pt({ v: 4 })", "Pt({ v: 5 })"],
      key: "(x: Pt): number => x.v",
      above:
        'import { NumberType, StructType, type StructOf } from "wendoo";\nconst Pt = StructType({ name: "member result point", fields: { v: NumberType } });\ntype Pt = StructOf<typeof Pt>;',
    },
  ];

  for (const t of ELEMENT_TYPES) {
    test(t.name, () => {
      const [a, b, c, d, e] = t.values;
      const body = `const k = ${t.key};
const xs: ${t.type}[] = [${a}, ${b}, ${c}];
const n = xs.push(${d});
const r = xs.reverse();
const s = xs.slice(-2);
const u = xs.concat(${e}, [${a}]);
return \`\${n}|\${r.map(k).join()}|\${s.map(k).join()}|\${u.map(k).join()}|\${xs.length}\`;`;
      const expected = t.name === "boolean" ? "4|0,1,0,1|0,1|0,1,0,1,1,1|4" : "4|4,3,2,1|2,1|4,3,2,1,5,1|4";
      assert.equal(runText(body, t.above ?? ""), expected);
    });
  }

  test("a list of lists", () => {
    assert.equal(
      runText(
        `const xss = [[1], [2], [3]]; const n = xss.push([4]); xss.reverse(); const s = xss.slice(-2); const u = xss.concat([[5]], [[1]]); const k = (x: number[]): number => x[0]; return \`\${n}|\${xss.map(k).join()}|\${s.map(k).join()}|\${u.map(k).join()}\`;`
      ),
      "4|4,3,2,1|2,1|4,3,2,1,5,1"
    );
  });

  test("a nullable element", () => {
    assert.equal(
      runText(
        `const xs: (number | undefined)[] = [1, undefined, 3]; const n = xs.push(undefined); xs.reverse(); const s = xs.slice(-2); const u = xs.concat(none(), [1]); const k = (x: number | undefined): number => x ?? 0; return \`\${n}|\${xs.map(k).join()}|\${s.map(k).join()}|\${u.map(k).join()}\`;`,
        "function none(): number | undefined { return undefined; }"
      ),
      "4|0,3,0,1|0,1|0,3,0,1,0,1"
    );
  });

  test("a map whose values are an interface", () => {
    assert.equal(
      runText(
        `const m = new Map<string, P>([["a", { v: 1 }]]); const d = m.delete("a"); return \`\${d ? "y" : "n"}|\${m.size}\`;`,
        "interface P { v: number }"
      ),
      "y|0"
    );
  });
});

describe("optional, nullable and union spellings", () => {
  test("an optional list field", () => {
    assert.equal(
      runText(
        `const b: Box = { xs: [1, 2, 3] }; const n = b.xs?.push(4) ?? -1; b.xs?.reverse(); return \`\${n}|\${b.xs?.slice(-2).join() ?? ''}|\${b.xs?.concat(5).join() ?? ''}\`;`,
        "interface Box { xs?: number[] }"
      ),
      "4|2,1|4,3,2,1,5"
    );
  });

  test("a readonly list field", () => {
    assert.equal(
      runText(
        `const b: Box = { xs: [1, 2, 3] }; return \`\${b.xs.slice(-2).join()}|\${b.xs.concat(4, [5]).join()}|\${b.xs.length}\`;`,
        "interface Box { xs: readonly number[] }"
      ),
      "2,3|1,2,3,4,5|3"
    );
  });

  test("a list or undefined, narrowed", () => {
    assert.equal(
      runText(
        `const xs: number[] | undefined = maybe(); if (xs === undefined) return 'none'; const n = xs.push(4); return \`\${n}|\${xs.reverse().join()}\`;`,
        "function maybe(): number[] | undefined { return [1, 2, 3]; }"
      ),
      "4|4,3,2,1"
    );
  });

  test("a list or null, narrowed", () => {
    assert.equal(
      runText(
        `const xs: number[] | null = maybe(); if (xs === null) return 'none'; const n = xs.unshift(0); return \`\${n}|\${xs.slice(-2).join()}\`;`,
        "function maybe(): number[] | null { return [1, 2, 3]; }"
      ),
      "4|2,3"
    );
  });

  test("a map or undefined, narrowed", () => {
    assert.equal(
      runText(
        `const m = maybe(); if (m === undefined) return "none"; return \`\${m.delete("a") ? "y" : "n"}|\${m.size}\`;`,
        `function maybe(): Map<string, number> | undefined { return ${MAP_INIT}; }`
      ),
      "y|1"
    );
  });

  test("a union of a list and a value, reached after narrowing", () => {
    assert.equal(
      runText(
        `return \`\${grow(pick(true))}|\${grow(pick(false))}\`;`,
        "function pick(l: boolean): number[] | number { const xs = [1, 2, 3]; return l ? xs : 7; }\nfunction grow(v: number[] | number): number { if (typeof v === 'number') return v; return v.push(4); }"
      ),
      "4|7"
    );
  });
});

describe("a user type named like an ambient list or map type is the user's type", () => {
  const cases: readonly [string, string, string][] = [
    ["ReadonlyArray", "interface ReadonlyArray<T> { first: T; count: number }", "ReadonlyArray<number>"],
    ["Array", "interface Array<T> { first: T; count: number }", "Array<number>"],
    ["Map", "interface Map<K, V> { first: K; count: V }", "Map<number, number>"],
  ];
  for (const [name, decl, type] of cases) {
    const use = `const r: ${type} = { first: 1, count: 2 }; return r.first + r.count;`;
    test(`a generic interface named ${name} in the entry`, () => {
      assert.equal(runNumber(use, decl), 3);
    });

    test(`a generic interface named ${name}, imported`, () => {
      const outcome = runUserSources({
        "types.ts": `export ${decl}`,
        "entry.ts": sensor("number", use, `import type { ${name} } from "./types";`),
      });
      assert.equal(returnedValue(outcome), 3);
    });
  }

  test("a class named Map, constructed with new", () => {
    assert.equal(runNumber("return new Map().n;", "class Map { n: number; constructor() { this.n = 3; } }"), 3);
  });
});

describe("a receiver typed by an alias of a list or map type", () => {
  /**
   * Each alias with an initial value, and a use of a receiver `r` of it that
   * calls a mutating member and a reading one. Each runs with the receiver a
   * local, a parameter and a field of an interface value.
   */
  const ALIASES: readonly {
    name: string;
    above: string;
    type: string;
    init: string;
    use: (r: string) => string;
    expected: string;
    /** False where a field of the aliased type is refused whatever its spelling (a tuple field, 3150). */
    asField?: false;
  }[] = [
    {
      name: "an alias of number[]",
      above: "type Nums = number[];",
      type: "Nums",
      init: "[1, 2, 3]",
      use: (r) => `${r}.reverse(); return ${r}.join();`,
      expected: "3,2,1",
    },
    {
      name: "an alias of readonly number[]",
      above: "type Ro = readonly number[];",
      type: "Ro",
      init: "[1, 2, 3]",
      use: (r) => `return \`\${${r}.slice(-2).join()}|\${${r}.concat(4).join()}\`;`,
      expected: "2,3|1,2,3,4",
    },
    {
      name: "an alias of a tuple",
      above: "type Trio = [number, number, number];",
      type: "Trio",
      init: "[1, 2, 3]",
      use: (r) => `${r}.reverse(); return ${r}.join();`,
      expected: "3,2,1",
      asField: false,
    },
    {
      name: "an alias of Array<P> with an interface P",
      above: "interface P { v: number }\ntype Ps = Array<P>;",
      type: "Ps",
      init: "[{ v: 1 }, { v: 2 }, { v: 3 }]",
      use: (r) => `${r}.push({ v: 4 }); return ${r}.map((p) => p.v).join();`,
      expected: "1,2,3,4",
    },
    {
      name: "an alias of another alias",
      above: "type Nums = number[];\ntype More = Nums;",
      type: "More",
      init: "[1, 2, 3]",
      use: (r) => `const n = ${r}.unshift(0); return \`\${n}|\${${r}.slice(1, -1).join()}\`;`,
      expected: "4|1,2",
    },
    {
      name: "a generic alias",
      above: "type Bag<T> = T[];",
      type: "Bag<number>",
      init: "[1, 2, 3]",
      use: (r) => `const n = ${r}.push(4); return \`\${n}|\${${r}.slice(-2).join()}\`;`,
      expected: "4|3,4",
    },
    {
      name: "an alias of a map",
      above: "type Reg = Map<string, number>;",
      type: "Reg",
      init: 'new Map<string, number>([["a", 1], ["b", 2]])',
      use: (r) => `const d = ${r}.delete("a"); return \`\${d ? "y" : "n"}|\${${r}.size}|\${${r}.get("b") ?? 0}\`;`,
      expected: "y|1|2",
    },
  ];
  for (const a of ALIASES) {
    test(`${a.name}, a local`, () => {
      assert.equal(runText(`const v: ${a.type} = ${a.init}; ${a.use("v")}`, a.above), a.expected);
    });

    test(`${a.name}, a parameter`, () => {
      assert.equal(
        runText(`return f(${a.init});`, `${a.above}\nfunction f(v: ${a.type}): string { ${a.use("v")} }`),
        a.expected
      );
    });

    if (a.asField === false) continue;
    test(`${a.name}, a field of an interface value`, () => {
      assert.equal(
        runText(`const b: Box = { v: ${a.init} }; ${a.use("b.v")}`, `${a.above}\ninterface Box { v: ${a.type} }`),
        a.expected
      );
    });
  }

  test("an alias imported from another module, as a local and a parameter", () => {
    const outcome = runUserSources({
      "types.ts": "export type Nums = number[];\nexport function grow(v: Nums): number { return v.push(4); }",
      "entry.ts": sensor(
        "string",
        `const xs: Nums = [1, 2, 3]; const n = grow(xs); xs.reverse(); return \`\${n}|\${xs.join()}\`;`,
        'import { grow, type Nums } from "./types";'
      ),
    });
    assert.equal(returnedValue(outcome), "4|4,3,2,1");
  });
});

describe("layouts", () => {
  test("a function that mutates its parameter, declared below its caller", () => {
    assert.equal(
      runText(
        `const xs = [1, 2, 3]; const n = grow(xs); return \`\${n}|\${xs.join()}\`;`,
        "",
        "function grow(a: number[]): number { a.reverse(); return a.push(4); }"
      ),
      "4|3,2,1,4"
    );
  });

  test("an imported function that pushes to, reverses, slices and concatenates its parameter", () => {
    const outcome = runUserSources({
      "helpers.ts": [
        "export function grow(a: number[]): number { return a.push(4); }",
        "export function flip(a: number[]): number[] { return a.reverse(); }",
        "export function tail(a: number[]): number[] { return a.slice(-2); }",
        "export function more(a: number[]): number[] { return a.concat(9, [8]); }",
        'export function drop(m: Map<string, number>): boolean { return m.delete("a"); }',
      ].join("\n"),
      "entry.ts": sensor(
        "string",
        `const xs = [1, 2, 3]; const m = new Map<string, number>([["a", 1]]);\nconst n = grow(xs); const f = flip(xs); f.push(0);\nreturn \`\${n}|\${xs.join()}|\${tail(xs).join()}|\${more(xs).join()}|\${drop(m) ? "y" : "n"}|\${m.size}\`;`,
        'import { drop, flip, grow, more, tail } from "./helpers";'
      ),
    });
    assert.equal(returnedValue(outcome), "4|4,3,2,1,0|1,0|4,3,2,1,0,9,8|y|0");
  });

  test("a list and a map returned by an imported function, mutated in the entry", () => {
    const outcome = runUserSources({
      "helpers.ts": [
        "export function makeList(): number[] { return [1, 2, 3]; }",
        'export function makeMap(): Map<string, number> { return new Map<string, number>([["a", 1], ["b", 2]]); }',
      ].join("\n"),
      "entry.ts": sensor(
        "string",
        `const xs = makeList(); const m = makeMap();\nconst n = xs.push(4); xs.reverse(); const d = m.delete("b");\nreturn \`\${n}|\${xs.join()}|\${xs.slice(-3, -1).join()}|\${xs.concat([0]).join()}|\${d ? "y" : "n"}|\${m.size}\`;`,
        'import { makeList, makeMap } from "./helpers";'
      ),
    });
    assert.equal(returnedValue(outcome), "4|4,3,2,1|3,2|4,3,2,1,0|y|1");
  });
});

/**
 * Compile `files` over `services`, register each entry in `entryPaths`, and
 * return the action tile of each (undefined for a conversion, which has none).
 */
function compileAndRegister(services: BrainServices, files: Record<string, string>, entryPaths: string[]) {
  const project = new UserTileProject({
    projectNamespace: TEST_PROJECT_NAMESPACE,
    ambientFiles: [{ path: "ambient.d.ts", content: buildAmbientDeclarations(services.runtime.types) }],
    services,
  });
  project.setFiles(new Map(Object.entries(files)));
  const result = project.compileAll();
  assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
  return entryPaths.map((path) => {
    const entry = result.results.get(path);
    assert.ok(entry, `expected a result for ${path}`);
    assert.deepEqual(entry.diagnostics, [], `Diagnostics for ${path}: ${JSON.stringify(entry.diagnostics)}`);
    assert.ok(entry.program, `expected a compiled program for ${path}`);
    registerUserTile(entry.program, services);
    if (entry.program.kind === "conversion") return undefined;
    const metadata = buildUserTileMetadata(entry.program, (name) => services.runtime.types.resolveByName(name));
    assert.ok(metadata, `expected tile metadata for ${path}`);
    return metadata.actionTile;
  });
}

/** Run a brain whose one rule is `DO [out := tiles...]` for `ticks` thinks and return `out`. */
function runAssignment(services: BrainServices, tiles: unknown[], ticks: number): number | undefined {
  const brainDef = new BrainDef(services);
  const pageResult = brainDef.appendNewPage();
  assert.ok(pageResult.success);
  const rule = pageResult.value!.page.children().get(0)! as BrainRuleDef;
  const out = new BrainTileVariableDef(
    mkVariableTileId("member-result-out"),
    "out",
    CoreTypeIds.Number,
    "member-result-out"
  );
  __test__appendTile(rule.do(), out as never);
  __test__appendTile(rule.do(), new BrainTileOperatorDef("assign", {}, services) as never);
  for (const tile of tiles) {
    __test__appendTile(rule.do(), tile as never);
  }
  const brain: IBrain = brainDef.compile();
  brain.initialize();
  brain.startup();
  for (let i = 0; i < ticks; i++) {
    brain.think((i + 1) * 16);
  }
  const v: Value | undefined = brain.getVariable(out.varName);
  return v === undefined ? undefined : extractNumberValue(v);
}

describe("System state and conversions", () => {
  test("a list and a map in a System's state, changed in a method and read on later calls", () => {
    const services = __test__createBrainServices();
    const [step] = compileAndRegister(
      services,
      {
        "sys.ts": `import { System, Sensor, type Context } from "wendoo";

const Store = System({
  name: "member result store",
  state: { xs: [1, 2, 3], m: new Map<string, number>([["a", 1], ["b", 2]]) },
  step(): number {
    const n = this.xs.push(this.xs.length + 1);
    this.xs.reverse();
    const d = this.m.delete("a");
    const last = this.xs.slice(-1)[0];
    const added = this.xs.concat(0).length - this.xs.length;
    return n * 100000 + this.xs[0] * 10000 + last * 1000 + (d ? 100 : 0) + this.m.size * 10 + added;
  },
});

export default Sensor({
  name: "member result step",
  onExecute(ctx: Context): number { return Store.step(); },
});
`,
      },
      ["sys.ts"]
    );
    // Each digit, from the left: push's length, the first and last element after
    // the reverse, whether "a" was held, the map's size, and the one element concat adds.
    // think1: [1,2,3,4] -> [4,3,2,1], "a" held: 441111. think2: [4,3,2,1,5] -> [5,1,2,3,4]: 554011.
    // think3: [5,1,2,3,4,6] -> [6,4,3,2,1,5]: 665011.
    assert.equal(runAssignment(services, [step], 3), 665011);
  });

  test("a Conversion whose convert uses push, reverse, concat and slice", () => {
    const services = __test__createBrainServices();
    const [, decoder] = compileAndRegister(
      services,
      {
        "conv.ts": `import { BufferType, Conversion, NumberType } from "wendoo";

export default Conversion({
  id: "convmemberres001",
  from: NumberType,
  to: BufferType,
  cost: 2,
  convert(value: number): Buffer {
    const xs = [value];
    xs.push(value + 1);
    xs.reverse();
    return Buffer.from(xs.concat(7, [8]).slice(-3));
  },
});
`,
        "decoder.ts": `import { type Context, param, Sensor } from "wendoo";

export default Sensor({
  name: "member result decode",
  args: [param("packet", { type: "buffer", anonymous: true })],
  onExecute(ctx: Context, args: { packet: Buffer | undefined }): number {
    const b = args.packet!;
    if (b.length() !== 3) return -2;
    return b.get(0) * 10000 + b.get(1) * 100 + b.get(2);
  },
});
`,
      },
      ["conv.ts", "decoder.ts"]
    );
    // [5] -> [5, 6] -> [6, 5] -> [6, 5, 7, 8] -> the last three: bytes 5, 7, 8.
    assert.equal(
      runAssignment(services, [decoder, new BrainTileLiteralDef(CoreTypeIds.Number, 5, {}, services)], 1),
      50708
    );
  });

  test("a sensor whose declared returnType is a list type returns the result of concat and of slice", () => {
    const services = __test__createBrainServices();
    const numberList = mkTypeId(NativeType.List, "NumberList");
    if (!services.runtime.types.get(numberList)) {
      services.runtime.types.addListType("NumberList", { atomId: 1025, elementTypeId: CoreTypeIds.Number });
    }
    const run = (body: string): number[] => {
      const project = new UserTileProject({
        projectNamespace: TEST_PROJECT_NAMESPACE,
        ambientFiles: [{ path: "ambient.d.ts", content: buildAmbientDeclarations(services.runtime.types) }],
        services,
      });
      project.setFiles(
        new Map([
          [
            "entry.ts",
            `import { Sensor, type Context, type NumberList } from "wendoo";

export default Sensor({
  name: "member result list",
  returnType: "NumberList",
  onExecute(ctx: Context): NumberList {
    ${body}
  },
});
`,
          ],
        ])
      );
      const result = project.compileAll();
      assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
      const entry = result.results.get("entry.ts");
      assert.ok(entry?.program, `expected a program: ${JSON.stringify(entry?.diagnostics)}`);
      const vmServices = __test__createPlatformServices({
        runtime: { functions: services.runtime.functions, types: services.runtime.types },
      }).runtime;
      const vm = new runtime.VM(entry.program, vmServices, { handles: new HandleTable(100) });
      const ctx: ExecutionContext = {
        services: __test__createPlatformServices(),
        getVariableBySlot: () => NIL_VALUE,
        setVariableBySlot: () => {},
        getSystemVarBySlot: () => NIL_VALUE,
        setSystemVarBySlot: () => {},
        time: 0,
        dt: 0,
        currentTick: 0,
      };
      const scheduler: Scheduler = {
        onHandleCompleted: () => {},
        enqueueRunnable: () => {},
        getFiber: () => undefined,
      };
      const fiber = vm.spawnFiber(1, entry.program.entryFuncId, List.empty<Value>(), ctx);
      fiber.instrBudget = 10000;
      const r = vm.runFiber(fiber, scheduler);
      assert.equal(r.status, VmStatus.DONE);
      const value = (r as { result?: Value }).result;
      assert.ok(value && isListValue(value), "expected a list");
      const out: number[] = [];
      value.v.forEach((e: Value) => {
        out.push((e as { v: number }).v);
      });
      return out;
    };
    assert.deepEqual(run("const xs: NumberList = [1, 2, 3]; return xs.concat(4, [5]);"), [1, 2, 3, 4, 5]);
    assert.deepEqual(run("const xs: NumberList = [1, 2, 3]; return xs.slice(-2);"), [2, 3]);
  });
});

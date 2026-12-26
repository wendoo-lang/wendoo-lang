/**
 * A `return;` with no expression ends its function there and gives what the
 * function gives when it runs off its end: nothing, and in a constructor the
 * instance under construction. An arrow or a nested function inside a
 * constructor is a function of its own and gives nothing.
 *
 * Each case runs its source with the return taken and with it not taken. The
 * set `testsupport/compare/sets/early-returns.ts` holds the kinds of function
 * by the places a return stands in; the cases here also cover a System, whose
 * code TypeScript's output cannot be asked about, and what a constructor hands
 * its caller.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { mkNumberValue, NativeType, type Value } from "@wendoo/core/runtime";
import type { Row } from "../testsupport/compare/row.js";
import { runRow } from "../testsupport/compare/run-row.js";
import { compileEntry, runProgram } from "../testsupport/run-user-source.js";

/** What the program of a row gives, or how it ends without a value. */
function given(row: Omit<Row, "title">): string {
  const { end } = runRow({ title: "early return", ...row });
  return end.kind === "value" ? end.text : JSON.stringify(end);
}

/** A sensor whose body is `body`, below the module-level `let log = 0;` and `above`. */
function sensor(above: string, body: string): Omit<Row, "title"> {
  return { above: `let log = 0;\n${above}`, body };
}

/** The source of a case for one `n`; the return is taken when `n` is above 0. */
interface Case {
  row: (n: number) => Omit<Row, "title">;
  taken: string;
  notTaken: string;
}

/** The statements of a function that leaves early when `n` is above 0. */
const LEAVE = "log = log + 1; if (n > 0) { return; } log = log + 100;";

/** A sensor that calls a function which runs `LEAVE` and returns what it left in `log`. */
function leaving(above: string, call: (n: number) => string): Case {
  return { row: (n) => sensor(above, `${call(n)} return log;`), taken: "1", notTaken: "101" };
}

function assertCase({ row, taken, notTaken }: Case): void {
  assert.equal(given(row(1)), taken, "taken");
  assert.equal(given(row(0)), notTaken, "not taken");
}

/**
 * A sensor that returns the state `count` of the System `config` in each of
 * three thinks. The rules of a think run before the System's own `think`, so the
 * sensor gives what the think before it left.
 */
function system(config: string): Omit<Row, "title"> {
  return {
    above: `const S = System({ name: "s", state: { count: 0 }, ${config} });`,
    body: "return S.count;",
    run: { thinks: 3 },
  };
}

describe("a return with no expression in a function that gives nothing", () => {
  const cases: Record<string, Case> = {
    "a function declaration": leaving(`function h(n: number): void { ${LEAVE} }`, (n) => `h(${n});`),
    "a function declared in a function": leaving(
      "",
      (n) => `const step = ${n}; function h(): void { const n: number = step; ${LEAVE} } h();`
    ),
    "an arrow with a block body": leaving(`const h = (n: number): void => { ${LEAVE} };`, (n) => `h(${n});`),
    "a method": leaving(`class K { m(n: number): void { ${LEAVE} } }`, (n) => `new K().m(${n});`),
    "a static method": leaving(`class K { static m(n: number): void { ${LEAVE} } }`, (n) => `K.m(${n});`),
    "a setter": leaving(`class K { set s(n: number) { ${LEAVE} } }`, (n) => `new K().s = ${n};`),
    "a callback given to forEach": leaving("", (n) => `[${n}].forEach((n: number): void => { ${LEAVE} });`),
    "an onPageEntered": {
      row: (n) => ({
        files: {
          "entry.ts": `import { Sensor, type Context } from "wendoo";
let log = 0;
export default Sensor({
  name: "s",
  onPageEntered(ctx: Context): void { const n: number = ${n}; ${LEAVE} },
  onExecute(ctx: Context): number { return log; },
});`,
        },
      }),
      taken: "1",
      notTaken: "101",
    },
    "a System's think": {
      row: (n) => system(`think(ctx: Context) { if (this.count >= ${n > 0 ? 1 : 99}) { return; } this.count += 1; }`),
      taken: "o = 0; o = 1; o = 1",
      notTaken: "o = 0; o = 1; o = 2",
    },
    "a System's init": {
      row: (n) => system(`init(ctx: Context) { this.count = 5; if (${n} > 0) { return; } this.count = 9; }`),
      taken: "o = 5; o = 5; o = 5",
      notTaken: "o = 9; o = 9; o = 9",
    },
    "a System's method": {
      row: (n) =>
        system(
          `think(ctx: Context) { this.step(${n}); }, step(n: number) { this.count += 1; if (n > 0) { return; } this.count += 10; }`
        ),
      taken: "o = 0; o = 1; o = 2",
      notTaken: "o = 0; o = 11; o = 22",
    },
  };
  for (const [title, spec] of Object.entries(cases)) {
    test(title, () => {
      assertCase(spec);
    });
  }

  for (const [title, head, before] of [
    ["an actuator's onExecute", "onExecute(ctx: Context, args: { w: Widget | undefined }): void", ""],
    [
      "an actuator's async onExecute, after a wait",
      "async onExecute(ctx: Context, args: { w: Widget | undefined }): Promise<void>",
      'await args.w!.fetchData("k");',
    ],
  ]) {
    test(title, () => {
      const idAfter = (n: number): string | undefined => {
        const { end, hostState } = runRow({
          title,
          hostValues: { w: "Widget" },
          files: {
            "entry.ts": `import { Actuator, param, type Context, type Widget } from "wendoo";
export default Actuator({
  name: "a",
  args: [param("w", { type: "Widget" })],
  ${head} { const n: number = ${n}; args.w!.id = 5; ${before} if (n > 0) { return; } args.w!.id = 9; },
});`,
          },
        });
        assert.deepEqual(end, { kind: "value", text: "nothing" });
        return hostState?.w;
      };
      assert.match(idAfter(1) ?? "", /id: 5\b/, "taken");
      assert.match(idAfter(0) ?? "", /id: 9\b/, "not taken");
    });
  }
});

describe("a return with no expression in a function whose type admits nothing", () => {
  test("a sensor's onExecute gives nothing", () => {
    assertCase({
      row: (n) => ({
        returns: "number | undefined",
        body: `const n: number = ${n}; if (n > 0) { return; } return 5;`,
      }),
      taken: "nothing",
      notTaken: "5",
    });
  });

  test("a getter gives nothing", () => {
    assertCase({
      row: (n) =>
        sensor(
          `class K { n = ${n}; get g(): number | undefined { if (this.n > 0) { return; } return 5; } }`,
          "return (new K().g ?? 3) + 10;"
        ),
      taken: "13",
      notTaken: "15",
    });
  });
});

describe("a return with no expression in a conversion's convert", () => {
  test("gives nothing", () => {
    const entry = compileEntry({
      "entry.ts": `import { BufferType, Conversion, NumberType } from "wendoo";
export default Conversion({
  from: NumberType,
  to: BufferType,
  cost: 2,
  convert(value: number): Buffer | undefined { if (value > 0) { return; } return Buffer.from([value]); },
});`,
    });
    assert.ok(entry.kind === "program", JSON.stringify(entry));
    const converted = (n: number): Value["t"] | undefined => {
      const outcome = runProgram(entry.program, { args: [mkNumberValue(n)] });
      assert.ok(outcome.kind === "value", JSON.stringify(outcome));
      return outcome.value?.t;
    };
    assert.equal(converted(1), NativeType.Nil, "taken");
    assert.equal(converted(0), NativeType.Buffer, "not taken");
  });
});

describe("a return with no expression in a constructor gives the instance", () => {
  /** A sensor that makes `new K(n)` and returns `v * 10 + w` of it. */
  const made = (members: string, taken: string, notTaken: string): Case => ({
    row: (n) => sensor(`class K { v = 1; w = 2; ${members} }`, `const k = new K(${n}); return k.v * 10 + k.w;`),
    taken,
    notTaken,
  });
  const cases: Record<string, Case> = {
    "with its initialized fields and those set before the return": made(
      "constructor(n: number) { this.w = 3; if (n > 0) { return; } this.v = 7; }",
      "13",
      "73"
    ),
    "where parameters with defaults stand before the instance": made(
      "constructor(n: number, a: number = 4, b: number = 5) { this.w = a; if (n > 0) { return; } this.v = b; }",
      "14",
      "54"
    ),
    "from inside a loop": made(
      "constructor(n: number) { for (const x of [3, 4]) { this.w = x; if (n > 0) { return; } } this.v = 7; }",
      "13",
      "74"
    ),
    "as its last statement": made("constructor(n: number) { if (n > 0) { this.w = 3; } return; }", "13", "12"),
  };
  for (const [title, spec] of Object.entries(cases)) {
    test(title, () => {
      assertCase(spec);
    });
  }

  test("and an arrow in it that returns early leaves the constructor running", () => {
    assertCase({
      row: (n) =>
        sensor(
          `class K { v = 1; constructor(k: number) { const f = (n: number): void => { ${LEAVE} }; f(k); this.v = 7; } }`,
          `const k = new K(${n}); return log + k.v * 1000;`
        ),
      taken: "7001",
      notTaken: "7101",
    });
  });

  /**
   * A sensor that makes `new K(n)`, whose constructor declares the function `f`
   * and stores what `f(n, 8)` gives, or 3 for nothing. It returns that and `v`,
   * which the constructor sets after the call, as `got * 10 + v`. The
   * instance is local 1 of the constructor, and local 1 of `f` is its second
   * parameter: an `f` that gave the constructor's end value would give 8.
   */
  const inner = (declareF: string): Case => ({
    row: (n) =>
      sensor(
        `class K { got = 0; v = 1; constructor(n: number) { ${declareF} this.got = f(n, 8) ?? 3; this.v = 7; } }`,
        `const k = new K(${n}); return k.got * 10 + k.v;`
      ),
    taken: "37",
    notTaken: "57",
  });
  const innerFunctions: Record<string, string> = {
    "an arrow": "const f = (n: number, other: number): number | undefined => { if (n > 0) { return; } return 5; };",
    "a nested function that captures nothing":
      "function f(n: number, other: number): number | undefined { if (n > 0) { return; } return 5; }",
    "a nested function that captures a local of the constructor":
      "const five = 5; function f(n: number, other: number): number | undefined { if (n > 0) { return; } return five; }",
  };
  for (const [title, declareF] of Object.entries(innerFunctions)) {
    test(`${title} in it gives nothing, not the instance`, () => {
      assertCase(inner(declareF));
    });
  }

  test("the instance is one of its class", () => {
    assertCase({
      row: (n) =>
        sensor(
          "class K { v = 1; constructor(n: number) { if (n > 0) { return; } this.v = 2; } m(): number { return this.v; } }",
          `const k = new K(${n}); return k instanceof K ? k.m() : -1;`
        ),
      taken: "1",
      notTaken: "2",
    });
  });
});

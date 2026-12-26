/**
 * A `return;` with no expression, by the kind of function it is in, by where it
 * stands in the body, taken or not. What a row gives, or the state it leaves a
 * host value in, shows which statements ran.
 */
import type { Row } from "../row.js";

/**
 * The statements of a body, where `after` is what the function does when the
 * return is not taken. The return is taken when `n` is above 0; at `last` it is
 * always taken, and `n` decides what runs before it.
 */
const POSITIONS: Record<string, (after: string) => string> = {
  ifBlock: (after) => `if (n > 0) { return; } ${after}`,
  ifStatement: (after) => `if (n > 0) return; ${after}`,
  elseBranch: (after) => `if (n <= 0) { log = log + 1; } else { return; } ${after}`,
  inWhile: (after) => `while (true) { if (n > 0) { return; } break; } ${after}`,
  inDoWhile: (after) =>
    `let i = 0; do { if (i === 1 && n > 0) { return; } log = log + 1; i++; } while (i < 3); ${after}`,
  inFor: (after) => `for (let i = 0; i < 3; i++) { if (i === 1 && n > 0) { return; } log = log + 1; } ${after}`,
  inForOf: (after) => `for (const x of [1, 2, 3]) { if (x === 2 && n > 0) { return; } log = log + x; } ${after}`,
  inForIn: (after) => `for (const k in [5, 6]) { if (k === "1" && n > 0) { return; } log = log + 1; } ${after}`,
  inSwitch: (after) => `switch (n) { case 1: return; default: log = log + 2; } ${after}`,
  nestedBlock: (after) => `{ { if (n > 0) return; } } ${after}`,
  last: () => "if (n > 0) { log = log + 50; } return;",
};

/** What a function that gives no value does after the return. */
const ADD = "log = log + 100;";

/** One kind of function: what it does when the return is not taken, and the row around its statements. */
interface Kind {
  after: string;
  row: (statements: string, n: number) => Omit<Row, "title" | "items">;
}

/** A kind whose function is module-level text; `call` runs it and `gives` is what the row returns. */
function above(
  after: string,
  declare: (statements: string) => string,
  call: (n: number) => string,
  gives = "log"
): Kind {
  return {
    after,
    row: (statements, n) => ({
      above: `let log = 0;\n${declare(statements)}`,
      body: `${call(n)} return ${gives};`,
    }),
  };
}

/** A kind whose function is made in the body of the sensor. */
function within(after: string, write: (statements: string, n: number) => string, gives = "log"): Kind {
  return {
    after,
    row: (statements, n) => ({ above: "let log = 0;", body: `${write(statements, n)} return ${gives};` }),
  };
}

const KINDS: Record<string, Kind> = {
  moduleFunction: above(
    ADD,
    (b) => `function h(n: number): void { ${b} }`,
    (n) => `h(${n});`
  ),
  // A function of another module has no `log` of the entry's: it is given a struct that holds one.
  importedFunction: {
    after: ADD,
    row: (b, n) => ({
      above: 'import { h } from "./lib";',
      body: `const out = { log: 0 }; h(${n}, out); return out.log;`,
      files: {
        "lib.ts": `export function h(n: number, out: { log: number }): void { ${b.replaceAll("log", "out.log")} }`,
      },
    }),
  },
  nestedFunction: within(ADD, (b, n) => `function h(n: number): void { ${b} } h(${n});`),
  capturingFunction: within(
    "log = log + step;",
    (b, n) => `const step = 100; function h(n: number): void { ${b} } h(${n});`
  ),
  arrow: above(
    ADD,
    (b) => `const h = (n: number): void => { ${b} };`,
    (n) => `h(${n});`
  ),
  functionExpression: within(ADD, (b, n) => `const h = function (n: number): void { ${b} }; h(${n});`),
  forEachCallback: within(ADD, (b, n) => `[${n}, 0].forEach((n: number): void => { ${b} });`),
  mapCallback: within(
    `${ADD} return 5;`,
    (b, n) => `const out = [${n}, 0].map((n: number): number | undefined => { ${b} });`,
    "log + (out[0] ?? 3) * 1000 + out.length * 10000"
  ),
  filterCallback: within(
    `${ADD} return true;`,
    (b, n) => `const out = [${n}, 0].filter((n: number): boolean | undefined => { ${b} });`,
    "log + out.length * 1000"
  ),
  method: above(
    ADD,
    (b) => `class K { c = 0; m(n: number): void { this.c = this.c + 1; ${b} } }`,
    (n) => `const k = new K(); k.m(${n}); k.m(0);`,
    "log + k.c * 1000"
  ),
  staticMethod: above(
    ADD,
    (b) => `class K { static m(n: number): void { ${b} } }`,
    (n) => `K.m(${n});`
  ),
  getter: above(
    `${ADD} return 5;`,
    (b) => `class K { n = 0; get g(): number | undefined { const n = this.n; ${b} } }`,
    (n) => `const k = new K(); k.n = ${n}; const got = k.g ?? 3;`,
    "log + got * 1000"
  ),
  staticGetter: above(
    `${ADD} return 5;`,
    (b) => `class K { static n = 0; static get g(): number | undefined { const n = K.n; ${b} } }`,
    (n) => `K.n = ${n}; const got = K.g ?? 3;`,
    "log + got * 1000"
  ),
  setter: above(
    ADD,
    (b) => `class K { set s(n: number) { ${b} } }`,
    (n) => `new K().s = ${n};`
  ),
  staticSetter: above(
    ADD,
    (b) => `class K { static set s(n: number) { ${b} } }`,
    (n) => `K.s = ${n};`
  ),
  constructor: above(
    `${ADD} this.v = 9;`,
    (b) => `class K { v = 7; w = 1; constructor(n: number) { this.w = 2; ${b} } }`,
    (n) => `const k = new K(${n});`,
    "log + k.v * 1000 + k.w * 10000"
  ),
  constructorWithDefault: above(
    `${ADD} this.v = 9;`,
    (b) => `class K { v = 7; w = 1; constructor(n: number, w: number = 4) { this.w = w; ${b} } }`,
    (n) => `const k = new K(${n});`,
    "log + k.v * 1000 + k.w * 10000"
  ),
  arrowInConstructor: above(
    ADD,
    (b) => `class K { v = 7; constructor(k: number) { const f = (n: number): void => { ${b} }; f(k); this.v = 9; } }`,
    (n) => `const k = new K(${n});`,
    "log + k.v * 1000"
  ),
  sensor: {
    after: "return log + 5;",
    row: (b, n) => ({ above: "let log = 0;", returns: "number | undefined", body: `const n: number = ${n}; ${b}` }),
  },
  actuator: {
    after: "args.m!.id = log + 100;",
    row: (b, n) => ({
      hostValues: { m: "HostMover" },
      files: {
        "entry.ts": `import { Actuator, param, type Context, type HostMover } from "wendoo";
let log = 0;
export default Actuator({
  name: "row",
  args: [param("m", { type: "HostMover" })],
  onExecute(ctx: Context, args: { m: HostMover | undefined }): void { const n: number = ${n}; args.m!.id = 50; ${b} },
});`,
      },
    }),
  },
  asyncActuator: {
    after: "args.m!.id = log + 100;",
    row: (b, n) => ({
      hostValues: { m: "HostMover", w: "Widget" },
      files: {
        "entry.ts": `import { Actuator, param, type Context, type HostMover, type Widget } from "wendoo";
let log = 0;
export default Actuator({
  name: "row",
  args: [param("m", { type: "HostMover" }), param("w", { type: "Widget" })],
  async onExecute(ctx: Context, args: { m: HostMover | undefined; w: Widget | undefined }): Promise<void> {
    const n: number = ${n}; args.m!.id = 50; await args.w!.fetchData("k"); ${b}
  },
});`,
      },
    }),
  },
  pageEntered: {
    after: ADD,
    row: (b, n) => ({
      files: {
        "entry.ts": `import { Sensor, type Context } from "wendoo";
let log = 0;
export default Sensor({
  name: "row",
  onPageEntered(ctx: Context): void { const n: number = ${n}; ${b} },
  onExecute(ctx: Context): number { return log; },
});`,
      },
    }),
  },
};

const TAKEN: Record<string, number> = { taken: 1, notTaken: 0 };

/** The rows of every kind at every position. */
export const rows: Row[] = Object.entries(KINDS).flatMap(([kind, { after, row }]) =>
  Object.entries(POSITIONS).flatMap(([position, statements]) =>
    Object.entries(TAKEN).map(([taken, n]) => ({
      title: `${kind} ${position} ${taken}`,
      items: { kind, position, taken },
      ...row(statements(after), n),
    }))
  )
);

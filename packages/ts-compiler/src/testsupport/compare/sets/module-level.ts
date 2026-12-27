/**
 * A statement at the module level of the tile's file, by its kind (`statement`), and what
 * reads its effect (`read`). A row's `above` is the declarations of the statement and then the
 * statement itself. Where the statement does not run, the row gives another value than where it
 * does: the start value or the stand-in -1, each plus 1 for a later `const`.
 *
 * `read` is where the value the statement leaves is read:
 *
 * - `tile`: in the body of the tile.
 * - `laterConst`: by the initializer of a `const` below the statement.
 *
 * `order` is the second family: statements, variables and classes whose start values depend on
 * the order in which the file has them. `place` is the third: a statement below the tile. `used`
 * is the fourth: a closure, a System and a class whose value a statement makes or changes.
 *
 * Every value a row reads is a number. A statement the compiler refuses in a function body (`try`,
 * a comma expression, `void`, a label) is left out, because it is refused here with the same code.
 */
import type { Row } from "../row.js";

/** One kind of statement: the declarations it uses, the statement, and the expression that reads its effect. */
type Statement = readonly [declarations: string, statement: string, effect: string];

const STATEMENTS: Readonly<Record<string, Statement>> = {
  assign: ["let a = 1;", "a = 5;", "a"],
  compound: ["let a = 1;", "a += 4;", "a"],
  increment: ["let a = 1;", "a++;", "a"],
  logicalAssign: ["let a: number | undefined;", "a ??= 4;", "(a ?? -1)"],
  fieldStore: ["interface P { x: number } const o: P = { x: 1 };", "o.x = 5;", "o.x"],
  elementStore: ["const xs = [1, 2];", "xs[0] = 7;", "xs[0]"],
  recordStore: ["const r: Record<string, number> = {};", 'r["k"] = 6;', '(r["k"] ?? -1)'],
  mapSet: ["const m = new Map<string, number>();", 'm.set("a", 4);', '(m.get("a") ?? -1)'],
  staticStore: ["class K { static n = 1; }", "K.n = 5;", "K.n"],
  functionCall: ["let a = 1; function bump(): void { a += 1; }", "bump();", "a"],
  arrowCall: ["let a = 1; const bump = (): void => { a += 1; };", "bump();", "a"],
  methodCall: ["class C { n = 1; bump(): void { this.n += 1; } } const c = new C();", "c.bump();", "c.n"],
  staticMethodCall: ["class K { static n = 1; static bump(): void { K.n += 1; } }", "K.bump();", "K.n"],
  push: ["const xs = [1];", "xs.push(3);", "xs.length"],
  iife: ["let a = 1;", "(() => { a = 4; })();", "a"],
  ifTaken: ["let a = 1;", "if (a > 0) { a = 9; }", "a"],
  ifElse: ["let a = 1;", "if (a > 5) { a = 9; } else { a = 3; }", "a"],
  forLoop: ["let a = 0;", "for (let i = 0; i < 4; i += 1) { a += i; }", "a"],
  forOf: ["let a = 0;", "for (const x of [1, 2, 3]) { a += x; }", "a"],
  forIn: ["let a = 0; const xs = [5, 6];", "for (const k in xs) { a += k.length; }", "a"],
  whileLoop: ["let a = 0;", "while (a < 3) { a += 1; }", "a"],
  doLoop: ["let a = 5;", "do { a += 1; } while (a < 3);", "a"],
  switchCase: ["let a = 1;", "switch (a) { case 1: a = 8; break; default: a = 2; }", "a"],
  blockLocal: ["let a = 1;", "{ const t = 5; a = t + 1; }", "a"],
};

/** Each read: the module-level text below the statement, and the body of the tile. */
const READS: Readonly<Record<string, (effect: string) => { below: string; body: string }>> = {
  tile: (effect) => ({ below: "", body: `return ${effect};` }),
  laterConst: (effect) => ({ below: `const read = ${effect} + 1;`, body: "return read;" }),
};

/** Module-level text, and the body of the tile. */
type Written = readonly [above: string, body: string];

const ORDERS: Readonly<Record<string, Written>> = {
  earlierConst: ["let a = 1; const b = a + 1; a = 5;", "return b * 10 + a;"],
  storeThenStatic: ["let a = 1; a = 5; class K { static n = a + 1; }", "return K.n;"],
  staticThenVariable: ["class K { static n = 3; } const a = K.n + 1;", "return a;"],
  staticStoredThenVariable: ["class K { static n = 1; } K.n = 9; const b = K.n + 1;", "return b;"],
  staticOfEarlierClass: ["class A { static n = 1; } A.n = 4; class B { static m = A.n + 1; }", "return B.m;"],
  functionBelow: ["let a = 1; bump(); function bump(): void { a += 1; }", "return a;"],
  twoStatements: ["let a = 1; a = 5; a = a * 2;", "return a;"],
};

const BELOW: Readonly<Record<string, string>> = {
  assign: "a = 5;",
  loop: "for (const x of [1, 2]) { a = a * 2 + x; }",
  call: "bump(); function bump(): void { a += 1; }",
};

const USES: Readonly<Record<string, Written>> = {
  closure: ["const fs: (() => number)[] = []; let a = 1; fs.push(() => a); a = 5;", "a += 1; return fs[0]();"],
  closureOverBlock: ["const fs: (() => number)[] = []; { const t = 4; fs.push(() => t); }", "return fs[0]();"],
  systemMethod: [
    'const Sys = System({ name: "sys", state: { n: 1 }, bump(): number { this.n += 1; return this.n; } }); Sys.bump();',
    "return Sys.n;",
  ],
  instanceInStatic: [
    "class P { constructor(public x: number) {} } class K { static p = new P(1); } K.p.x = 7;",
    "return K.p.x;",
  ],
};

/** The rows of a list of written sources, whose items name the list. */
function written(list: string, sources: Readonly<Record<string, Written>>): Row[] {
  return Object.entries(sources).map(([name, [above, body]]) => ({
    title: `${list} ${name}`,
    items: { [list]: name },
    above,
    body,
  }));
}

export const rows: Row[] = [
  ...Object.entries(STATEMENTS).flatMap(([statement, [declarations, text, effect]]) =>
    Object.entries(READS).map(([read, write]) => {
      const { below, body } = write(effect);
      return {
        title: `${statement} ${read}`,
        items: { statement, read },
        above: `${declarations} ${text} ${below}`,
        body,
      };
    })
  ),
  ...written("order", ORDERS),
  ...Object.entries(BELOW).map(([place, statement]) => ({
    title: `place ${place}`,
    items: { place },
    files: {
      "entry.ts": `import { Sensor, type Context } from "wendoo";
let a = 1;
export default Sensor({ name: "row", onExecute(ctx: Context): number { return a; } });
${statement}`,
    },
  })),
  ...written("used", USES),
];

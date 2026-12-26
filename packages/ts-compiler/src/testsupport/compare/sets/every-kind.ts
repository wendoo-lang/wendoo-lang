import type { RowClass } from "../classes.js";
import type { Row } from "../row.js";

/** A row with how it ends on the compiler beside this file: its class, or for a row the oracle does not judge the text of its value or fault. */
export interface KnownRow {
  row: Row;
  ends: RowClass | { unjudged: string };
}

const FLIPPED = "class Flipped { y = 2; x = 5; }";
const NAMED = "interface P { a: number }";
const COUNTER = `const Counter = System({
  name: "counter",
  state: { count: 0 },
  init(ctx: Context) { this.count = 100; },
  think(ctx: Context) { this.count += 1; },
});`;
const CALL_NOTHING = "const f = (undefined as (() => number) | undefined) as () => number; return f();";

/** One row or a few for each way a row is written, each way it is run, each part of the host and each class. */
export const knownRows: readonly KnownRow[] = [
  { row: { title: "a body", body: "return 1 + 1;" }, ends: "right" },
  {
    row: { title: "module-level text and a named return type", above: NAMED, returns: "P", body: "return { a: 1 };" },
    ends: "right",
  },
  {
    row: {
      title: "a body that imports a module",
      above: 'import { two } from "./lib/two";',
      body: "return two() + 1;",
      files: { "lib/two.ts": "export function two(): number { return 2; }" },
    },
    ends: "right",
  },
  {
    row: {
      title: "whole files",
      files: {
        "entry.ts": `import { Sensor, type Context } from "wendoo";
import { Mode } from "./mode";
export default Sensor({ name: "mode", onExecute(ctx: Context): Mode { return Mode.Go; } });`,
        "mode.ts": "export enum Mode { Stop = 0, Go = 2 }",
      },
    },
    ends: "right",
  },
  // The oracle's System is its state with its methods; `init` runs before the tile, and `think` does not run.
  { row: { title: "a System called once", above: COUNTER, body: "return Counter.count;" }, ends: "right" },
  {
    row: {
      title: "a method of a System called once, held under an interface",
      above: `interface Adder { add(n: number): number }
const Total = System({
  name: "total",
  state: { sum: 1 },
  init(ctx: Context) { this.add(10); },
  add(n: number): number { this.sum += n; return this.sum; },
});`,
      body: "const adder: Adder = Total; return adder.add(5) * 100 + Total.sum;",
    },
    ends: "right",
  },
  {
    row: {
      title: "the keys of a map are a list",
      body: "const m = new Map<string, number>(); m.set('k', 4); return m.keys().length;",
    },
    ends: "right",
  },

  // The classes a row with a body can have beside `right`.
  { row: { title: "TypeScript rejects it", body: "return 'text';" }, ends: "typescript-error" },
  {
    row: {
      title: "a key on a value that may be a list or a struct",
      above: NAMED,
      body: "const p = { a: 1 } as P | number[]; return (p as P & number[])[0] ?? 1;",
    },
    ends: "refused",
  },
  // absent-values.md: a division by zero is nothing, where JavaScript has an infinity.
  { row: { title: "a division by zero", body: "return 5 / 0;" }, ends: "wrong" },
  { row: { title: "a call of nothing", body: CALL_NOTHING }, ends: "throws" },
  // The key is not certain, so the store compiles, and the setter of the host refuses the read-only field it holds.
  {
    row: {
      title: "a store under a key that holds the name of a read-only field",
      hostValues: { m: "HostMover" },
      body: "const key: string = 'facing'; args.m![key as 'pos'] = { x: 5, y: 5 }; return 1;",
    },
    ends: "fault",
  },
  // absent-values.md: a property read of nothing gives nothing.
  {
    row: {
      title: "a field of nothing",
      above: NAMED,
      body: "const p = (undefined as P | undefined) as P; return p.a;",
    },
    ends: "value-where-throws",
  },

  // Host values given to the entry.
  {
    row: {
      title: "a store through a hooked field",
      hostValues: { m: "HostMover" },
      body: "args.m!.pos.x = 9; args.m!.frame.inner.y += 1; args.m!.twin.pos.y = 5; return args.m!.pos.x + args.m!.id;",
    },
    ends: "right",
  },
  {
    row: {
      title: "a store to a link of a hooked read-only field",
      hostValues: { m: "HostMover" },
      body: "args.m!.facing.x = 9; return 1;",
    },
    ends: "refused",
  },
  {
    row: {
      title: "a store through a read-only field that holds a host object, under a type that hides the flag",
      above: "interface Carried { body: HostTwin }",
      hostValues: { c: "HostCarrier" },
      body: "const h: Carried = args.c!; h.body.pos.x = 9; return args.c!.body.pos.x + args.c!.id;",
    },
    ends: "right",
  },
  {
    row: {
      title: "a store through a read-only field that holds a host object, under the host's own type",
      hostValues: { c: "HostCarrier" },
      body: "args.c!.body.pos.x = 9; return 1;",
    },
    ends: "refused",
  },
  // The value is right; the host object is not left as a JavaScript object is, because a hooked read gives a copy.
  {
    row: {
      title: "a store to a copy a hooked field gave",
      hostValues: { m: "HostMover" },
      body: "const p = args.m!.pos; p.x = 9; return p.x;",
    },
    ends: "wrong",
  },
  {
    row: {
      title: "several plain host structs",
      hostValues: { v: "HostVec", p: "HostPin", r: "HostRO" },
      body: "args.v!.x = 9; args.r!.a = args.p!.y; return args.r!.ro.y + args.r!.rn;",
    },
    ends: "right",
  },
  {
    row: {
      title: "host methods",
      hostValues: { w: "Widget" },
      body: "args.w!.reset(); return args.w!.getValue('k') + args.w!.id;",
    },
    ends: "right",
  },
  {
    row: {
      title: "an awaited host method",
      async: true,
      returns: "string",
      hostValues: { w: "Widget" },
      body: "const a = await args.w!.fetchData('u'); return a + (await args.w!.fetchData('v'));",
    },
    ends: "right",
  },
  {
    row: {
      title: "a host method that is not awaited, which compiles with a warning",
      async: true,
      hostValues: { w: "Widget" },
      body: "args.w!.fetchData('u'); return 1;",
    },
    ends: "right",
  },

  // Host methods that are given a struct. A `Flipped` is no `HostVec`, and its fields stand in another order.
  {
    row: {
      title: "a host method that reads the slots of a struct",
      returns: "string",
      hostValues: { r: "HostReader" },
      above: FLIPPED,
      body: "return args.r!.readSlots(new Flipped());",
    },
    ends: "right",
  },
  {
    row: {
      title: "a host method that tests the type of a struct",
      returns: "string",
      hostValues: { r: "HostReader", v: "HostVec" },
      above: FLIPPED,
      body: "return args.r!.read(new Flipped()) + args.r!.readTwo({ x: 1, y: 2 }, args.v!);",
    },
    ends: "right",
  },
  {
    row: {
      title: "an awaited host method that tests the type of a struct",
      returns: "string",
      hostValues: { r: "HostReader" },
      above: FLIPPED,
      async: true,
      body: "return await args.r!.readAsync(new Flipped());",
    },
    ends: "right",
  },
  {
    row: {
      title: "a host method that is given a list, a struct with a struct in it, and a member of a union",
      returns: "string",
      hostValues: { r: "HostReader", v: "HostVec", f: "HostFrame" },
      body: "return args.r!.readList([args.v!]) + args.r!.readFrame(args.f!) + args.r!.readFrameSlots(args.f!) + args.r!.readEither(args.f!);",
    },
    ends: "right",
  },
  {
    row: {
      title: "host methods that read their receiver",
      returns: "string",
      hostValues: { s: "HostSpot" },
      body: "return args.s!.readSelf() + args.s!.readSelfSlots();",
    },
    ends: "right",
  },
  {
    row: {
      title: "a host method that is given a struct with enum members",
      returns: "string",
      hostValues: { r: "HostReader", w: "Widget" },
      body: "return args.r!.readWidget(args.w!);",
    },
    ends: "right",
  },
  // The host tests the type of the struct a field holds, too.
  {
    row: {
      title: "a struct of another type in a field, given to a host method that tests the type",
      returns: "string",
      hostValues: { r: "HostReader" },
      above: FLIPPED,
      body: "const f: HostFrame = { inner: new Flipped() }; return args.r!.readFrame(f);",
    },
    ends: "wrong",
  },
  {
    row: {
      title: "a host method that changes its argument",
      returns: "number",
      hostValues: { r: "HostReader", v: "HostVec" },
      body: "args.r!.change(args.v!); return args.v!.y;",
    },
    ends: "right",
  },
  {
    row: {
      title: "a host method that says whether its two arguments are one object",
      returns: "number",
      hostValues: { r: "HostReader", v: "HostVec" },
      body: "return args.r!.same(args.v!, args.v!) * 10 + args.r!.same(args.v!, { x: 1, y: 2 });",
    },
    ends: "right",
  },

  // Host enums. User code sees an enum of the host's keys and values.
  {
    row: { title: "a host enum whose values are its keys", returns: "HK", body: "const k: HK = HK.b; return k;" },
    ends: "right",
  },
  {
    row: { title: "a host enum whose values are other keys", returns: "HX", body: "const k: HX = HX.a; return k;" },
    ends: "right",
  },
  {
    row: { title: "a host enum whose values are numbers", returns: "HN", body: "const k: HN = HN.b; return k;" },
    ends: "right",
  },
  {
    row: {
      title: "a member whose value is another key, as a key",
      body: "const k = HX.a; const o = { a: 1, b: 2 }; return o[k];",
    },
    ends: "right",
  },

  // Members of a host enum the host hands out.
  {
    row: {
      title: "a member from a hooked field",
      hostValues: { m: "HostMover" },
      returns: "HX",
      body: "return args.m!.mode;",
    },
    ends: "right",
  },
  {
    row: {
      title: "a member from a plain field, of an enum with number values",
      hostValues: { w: "Widget" },
      returns: "HN",
      body: "return args.w!.level;",
    },
    ends: "right",
  },
  {
    row: {
      title: "a member from a method",
      hostValues: { w: "Widget" },
      returns: "HX",
      body: "return args.w!.getMode();",
    },
    ends: "right",
  },
  {
    row: {
      title: "a member from a method, stored to a hooked field",
      hostValues: { m: "HostMover", w: "Widget" },
      returns: "HX",
      body: "args.m!.mode = args.w!.getMode(); return args.m!.mode;",
    },
    ends: "right",
  },
  {
    row: {
      title: "a member compared with a variable of the enum",
      hostValues: { m: "HostMover" },
      body: "const k: HX = HX.a; return args.m!.mode === k ? 1 : 0;",
    },
    ends: "right",
  },
  // As a key a member is its value: `HX` gives the other key, and `HN` a number.
  {
    row: {
      title: "a member from a hooked field, compared with a member",
      hostValues: { m: "HostMover" },
      body: "return args.m!.mode === HX.a ? 1 : 0;",
    },
    ends: "right",
  },
  {
    row: {
      title: "a member with a number value, compared with a member",
      hostValues: { w: "Widget" },
      body: "return args.w!.level === HN.b ? 1 : 0;",
    },
    ends: "right",
  },
  {
    row: {
      title: "a member from a method, compared with a member",
      hostValues: { w: "Widget" },
      body: "return args.w!.getMode() === HX.b ? 1 : 0;",
    },
    ends: "right",
  },
  {
    row: {
      title: "a member from a hooked field, as a key",
      hostValues: { m: "HostMover" },
      body: "const o = { a: 1, b: 2 }; return o[args.m!.mode];",
    },
    ends: "right",
  },
  {
    row: {
      title: "a member from a plain field, as a key",
      hostValues: { w: "Widget" },
      body: "const o = { a: 1, b: 2 }; return o[args.w!.mode];",
    },
    ends: "right",
  },
  {
    row: {
      title: "a member with a number value, as a key",
      hostValues: { w: "Widget" },
      body: "const o = { '0': 1, '1': 2 }; return o[args.w!.level];",
    },
    ends: "right",
  },
  {
    row: {
      title: "a member from a method, as a key",
      hostValues: { w: "Widget" },
      body: "const o = { a: 1, b: 2 }; return o[args.w!.getMode()];",
    },
    ends: "right",
  },
  {
    row: {
      title: "a member from a list element, as a key",
      hostValues: { w: "Widget" },
      body: "const o = { a: 1, b: 2 }; const modes = [args.w!.mode]; return o[modes[0]];",
    },
    ends: "right",
  },

  // What a row adds to the host. JavaScript compares two objects by identity and has no text of its own for one.
  {
    row: {
      title: "two host structs compared without the equality overload",
      body: "const a: HostVec = { x: 1, y: 2 }; const b: HostVec = { x: 1, y: 2 }; return a === b ? 1 : 0;",
    },
    ends: "refused",
  },
  {
    row: {
      title: "two host structs compared with the equality overload",
      host: ["equality"],
      body: "const a: HostVec = { x: 1, y: 2 }; const b: HostVec = { x: 1, y: 2 }; return a === b ? 1 : 0;",
    },
    ends: "wrong",
  },
  {
    row: {
      title: "the text of a host struct with the text conversion",
      host: ["text"],
      returns: "string",
      body: `const a: HostVec = { x: 1, y: 2 }; return \`\${a}\`;`,
    },
    ends: "wrong",
  },

  // What the oracle does not judge.
  {
    row: { title: "a loop without an end", body: "let n = 0; while (true) { n += 1; } return n;" },
    ends: { unjudged: "fault: YIELDED" },
  },
  {
    row: {
      title: "module-level state over several thinks",
      above: "let n = 0;",
      body: "n += 1; return n;",
      run: { thinks: 3 },
    },
    ends: { unjudged: "o = 1; o = 2; o = 3" },
  },
  {
    row: { title: "a System", above: COUNTER, body: "return Counter.count;", run: { thinks: 3 } },
    ends: { unjudged: "o = 100; o = 101; o = 102" },
  },
  {
    row: {
      title: "a host value in a brain variable",
      hostValues: { m: "HostMover" },
      body: "const m = ctx.brain.getVariable('m') as HostMover; m.pos.x += 1; return m.pos.x;",
      run: { thinks: 2 },
    },
    ends: { unjudged: "o = 2; o = 3" },
  },
  {
    row: {
      title: "tile rules that read a host struct the tile gives",
      returns: "HostVec",
      body: "return { x: 3, y: 4 };",
      run: { rules: ["$v = tile", "$n = $v .x + 7"], thinks: 1 },
    },
    ends: { unjudged: "v = {x: 3, y: 4}, n = 10" },
  },
  {
    row: {
      title: "a tile rule that writes a field of what the tile gave",
      above: `const Spot = StructType({ name: "spot", fields: { x: "number", y: "number" } });
type Spot = StructOf<typeof Spot>;`,
      returns: "Spot",
      body: "return Spot({ x: 3, y: 4 });",
      run: { rules: ["$o = tile", "$o .x = 9"], thinks: 1 },
    },
    ends: { unjudged: "o = {x: 9, y: 4}" },
  },
];

export const rows: Row[] = knownRows.map(({ row }) => row);

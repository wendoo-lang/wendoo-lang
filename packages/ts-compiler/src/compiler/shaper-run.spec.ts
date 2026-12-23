/**
 * Compiled `Shaper({...})` tiles placed in rules and run on the VM.
 *
 * The rig's `Context` has these host methods: `input()` reads the number
 * staged for the think being run (nothing for a staged `null`); `log(label,
 * value)`, `logNumber(label, value)` and `logBoolean(label, value)` log
 * `label=value` (`nil` for nothing), the last two taking a nullable number
 * and a nullable boolean; `tally(tag)` counts in the
 * call-site state of its call and records the count and the call site, as in
 * `host-call-site-per-placement.spec.ts`; `waitHere()` is asynchronous, and
 * its handle is settled by the test. Three compiled tiles stand around the
 * shapers: the sensor `src` reads `ctx.input()`, the actuator `rec` logs
 * `rec=<the WHEN result>`, and the actuator `set` takes an anonymous number and
 * logs `set=<it>`.
 *
 * A run builds a brain of pages of rules, each written as its WHEN and DO
 * tiles, and runs one think per staged input at 1000, 2000, ... ms, settling
 * every pending wait after each think unless the run holds them. A think's
 * observation is what it logged, joined by `,`, or `.` when nothing was; a rule
 * that faults logs `fault: <its message>`.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List, type ReadonlyList } from "@wendoo/core";
import { Brain, type IBrainTileDef } from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainDef, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef } from "@wendoo/core/brain/tiles";
import {
  type AsyncHandle,
  ContextTypeIds,
  CoreParameterId,
  CoreTypeIds,
  type ExecutionContext,
  getCallSiteState,
  isDeclaredArgSlot,
  mkNumberValue,
  mkParameterTileId,
  NativeType,
  NIL_VALUE,
  setCallSiteState,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";
import { registerUserTile } from "../runtime/registration-bridge.js";
import { buildUserTileMetadata } from "../runtime/user-tile-metadata.js";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { buildAmbientDeclarations } from "./ambient.js";
import { compileUserTile, UserTileProject } from "./compile.js";
import type { UserAuthoredProgram } from "./types.js";

/** Host function ids of the rig's `Context` methods. */
const INPUT_FN_ID = 6501;
const LOG_FN_ID = 6502;
const TALLY_FN_ID = 6503;
const WAIT_HERE_FN_ID = 6504;
const LOG_NUMBER_FN_ID = 6505;
const LOG_BOOLEAN_FN_ID = 6506;

/** One `tally` call: its tag, the count its call site reached, and that call site. */
interface Tally {
  tag: number;
  count: number;
  site: number;
}

/** A brain under test: its services, the staged inputs, and what the host methods recorded. */
interface Rig {
  services: ReturnType<typeof __test__createBrainServices>;
  input: readonly (number | null)[];
  think: number;
  log: string[];
  tallies: Tally[];
  waits: AsyncHandle[];
  settled: number;
}

function show(value: Value | undefined): string {
  if (value === undefined || value.t === NativeType.Nil) return "nil";
  if (
    value.t === NativeType.Number ||
    value.t === NativeType.Boolean ||
    value.t === NativeType.String ||
    value.t === NativeType.Enum
  ) {
    return String(value.v);
  }
  return `<${value.t}>`;
}

/** Fresh services whose `Context` has the methods `input`, `log`, `logNumber`, `logBoolean`, `tally` and `waitHere`. */
function mkRig(): Rig {
  const services = __test__createBrainServices();
  const { types, functions } = services.runtime;
  const rig: Rig = { services, input: [], think: 0, log: [], tallies: [], waits: [], settled: 0 };
  const logMethod = (name: string, typeId: string) => ({
    name,
    params: List.from([
      { name: "label", typeId: CoreTypeIds.String },
      { name: "value", typeId },
    ]),
    returnTypeId: CoreTypeIds.Void,
    isAsync: false,
  });
  types.addStructMethods(
    ContextTypeIds.Context,
    List.from([
      { name: "input", params: List.empty(), returnTypeId: CoreTypeIds.Number, isAsync: false },
      logMethod("log", CoreTypeIds.Any),
      logMethod("logNumber", types.addNullableType(CoreTypeIds.Number)),
      logMethod("logBoolean", types.addNullableType(CoreTypeIds.Boolean)),
      {
        name: "tally",
        params: List.from([{ name: "tag", typeId: CoreTypeIds.Number }]),
        returnTypeId: CoreTypeIds.Void,
        isAsync: false,
      },
      { name: "waitHere", params: List.empty(), returnTypeId: CoreTypeIds.Void, isAsync: true },
    ])
  );
  const noSlots = { callSpec: { type: "bag" as const, items: [] }, argSlots: List.empty<never>() };
  functions.register(
    INPUT_FN_ID,
    "Context.input",
    false,
    {
      exec: () => {
        const staged = rig.input[rig.think - 1];
        return staged === null || staged === undefined ? NIL_VALUE : mkNumberValue(staged);
      },
    },
    noSlots
  );
  const logFn = {
    exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>) => {
      const label = args.get(args.size() - 2);
      rig.log.push(`${show(label)}=${show(args.get(args.size() - 1))}`);
      return VOID_VALUE;
    },
  };
  functions.register(LOG_FN_ID, "Context.log", false, logFn, noSlots);
  functions.register(LOG_NUMBER_FN_ID, "Context.logNumber", false, logFn, noSlots);
  functions.register(LOG_BOOLEAN_FN_ID, "Context.logBoolean", false, logFn, noSlots);
  functions.register(
    TALLY_FN_ID,
    "Context.tally",
    false,
    {
      exec: (ctx: ExecutionContext, args: ReadonlyList<Value>) => {
        const count = (getCallSiteState<number>(ctx) ?? 0) + 1;
        setCallSiteState(ctx, count);
        const tag = args.get(args.size() - 1);
        rig.tallies.push({ tag: tag.t === NativeType.Number ? tag.v : -1, count, site: ctx.currentCallSiteId! });
        return VOID_VALUE;
      },
    },
    noSlots
  );
  functions.register(
    WAIT_HERE_FN_ID,
    "Context.waitHere",
    true,
    {
      exec: (_ctx: ExecutionContext, _args: ReadonlyList<Value>, handle: AsyncHandle) => {
        rig.waits.push(handle);
      },
    },
    noSlots
  );
  return rig;
}

/** A compiled and registered tile, with its program and the tiles of its arguments. */
interface Compiled {
  tile: IBrainTileDef;
  program: UserAuthoredProgram;
  parameters: readonly IBrainTileDef[];
  modifiers: readonly IBrainTileDef[];
}

/** Compile `source` against the rig's services and register it. */
function compileTile(rig: Rig, source: string): Compiled {
  const types = rig.services.runtime.types;
  const compiled = compileUserTile(source, {
    projectNamespace: TEST_PROJECT_NAMESPACE,
    ambientFiles: [{ path: "ambient.d.ts", content: buildAmbientDeclarations(types) }],
    services: rig.services,
  });
  assert.ok(compiled.program, `diagnostics: ${JSON.stringify(compiled.diagnostics)}`);
  assert.deepStrictEqual(compiled.diagnostics, []);
  registerUserTile(compiled.program, rig.services);
  const metadata = buildUserTileMetadata(compiled.program, (name) => types.resolveByName(name));
  assert.ok(metadata, "expected tile metadata");
  return {
    tile: metadata.actionTile,
    program: compiled.program,
    parameters: metadata.parameterTiles,
    modifiers: metadata.modifierTiles,
  };
}

/** Compile `files` as one project against the rig's services and register the programs of `entries`, by path. */
function compileFiles(
  rig: Rig,
  files: Record<string, string>,
  entries: readonly string[]
): Record<string, IBrainTileDef> {
  const types = rig.services.runtime.types;
  const project = new UserTileProject({
    projectNamespace: TEST_PROJECT_NAMESPACE,
    ambientFiles: [{ path: "ambient.d.ts", content: buildAmbientDeclarations(types) }],
    services: rig.services,
  });
  project.setFiles(new Map(Object.entries(files)));
  const result = project.compileAll();
  assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
  const tiles: Record<string, IBrainTileDef> = {};
  for (const path of entries) {
    const entry = result.results.get(path);
    assert.ok(entry?.program, `diagnostics of ${path}: ${JSON.stringify(entry?.diagnostics)}`);
    assert.deepStrictEqual(entry.diagnostics, []);
    registerUserTile(entry.program, rig.services);
    const metadata = buildUserTileMetadata(entry.program, (name) => types.resolveByName(name));
    assert.ok(metadata, "expected tile metadata");
    tiles[path] = metadata.actionTile;
  }
  return tiles;
}

const SRC = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "src",
  onExecute(ctx: Context): number {
    return ctx.input();
  },
});
`;

const REC = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "rec",
  onExecute(ctx: Context): void {
    ctx.log("rec", ctx.getWhenResult());
  },
});
`;

const SET = `
import { Actuator, param, NumberType, type Context } from "wendoo";

export default Actuator({
  name: "set",
  args: [param("v", { type: NumberType, anonymous: true })],
  onExecute(ctx: Context, args: { v?: number }): void {
    ctx.logNumber("set", args.v ?? null);
  },
});
`;

/** The rig with `src`, `rec` and `set` compiled, and the compiled tiles of `shapers` by name. */
function setUp(shapers: Record<string, string>) {
  const rig = mkRig();
  const tiles: Record<string, IBrainTileDef> = {
    src: compileTile(rig, SRC).tile,
    rec: compileTile(rig, REC).tile,
    set: compileTile(rig, SET).tile,
  };
  const compiled: Record<string, Compiled> = {};
  for (const [name, source] of Object.entries(shapers)) {
    compiled[name] = compileTile(rig, source);
    tiles[name] = compiled[name].tile;
  }
  return { rig, tiles, compiled };
}

/** A number literal tile. */
function num(rig: Rig, value: number): IBrainTileDef {
  return new BrainTileLiteralDef(CoreTypeIds.Number, value, {}, rig.services);
}

/** A rule: its WHEN and DO tiles. */
interface RuleSpec {
  when: readonly IBrainTileDef[];
  do: readonly IBrainTileDef[];
}

/** How a run is staged: the inputs, one think each, and what happens before a think. */
interface Staging {
  input: readonly (number | null)[];
  /** Page index to change to, keyed by the think (1-based) it is changed before. */
  pageAt?: Readonly<Record<number, number>>;
  /** Thinks (1-based) before which the page restarts. */
  restartAt?: readonly number[];
  /** When true, waits stay pending until `settleAt` settles them. */
  holdWaits?: boolean;
  /** Thinks (1-based) after which every pending wait settles, for a run that holds them. */
  settleAt?: readonly number[];
}

/** Build a brain of `pages`, run it as `staging` says, and return each think's observation. */
function run(rig: Rig, pages: readonly (readonly RuleSpec[])[], staging: Staging): string[] {
  const brainDef = new BrainDef(rig.services);
  for (const rules of pages) {
    const appended = brainDef.appendNewPage();
    assert.ok(appended.success, "expected a page");
    const page = appended.value.page as BrainPageDef;
    rules.forEach((spec, r) => {
      const rule = r === 0 ? (page.children().get(0) as BrainRuleDef) : page.appendNewRule();
      for (const tile of spec.when) __test__appendTile(rule.when(), tile as never);
      for (const tile of spec.do) __test__appendTile(rule.do(), tile as never);
    });
  }
  const brain = new Brain(brainDef, rig.services);
  brain.initialize(undefined, {
    onFiberFault: ({ err }) => {
      rig.log.push(`fault: ${err.message}`);
    },
  });
  brain.startup();
  rig.input = staging.input;
  const settleAll = (): void => {
    while (rig.settled < rig.waits.length) {
      rig.waits[rig.settled]!.resolve(VOID_VALUE);
      rig.settled += 1;
    }
  };
  const observations: string[] = [];
  for (let i = 1; i <= staging.input.length; i++) {
    const page = staging.pageAt?.[i];
    if (page !== undefined) brain.requestPageChange(page);
    if (staging.restartAt?.includes(i)) brain.requestPageRestart();
    rig.think = i;
    rig.log = [];
    brain.think(i * 1000);
    observations.push(rig.log.join(",") || ".");
    if (!staging.holdWaits || staging.settleAt?.includes(i)) settleAll();
  }
  return observations;
}

/** The cells the tallies wrote, one string per call site, sorted. */
function cellsOf(tallies: readonly Tally[]): string[] {
  const bySite = new Map<number, string[]>();
  for (const t of tallies) {
    const cell = bySite.get(t.site) ?? [];
    cell.push(`${t.tag}#${t.count}`);
    bySite.set(t.site, cell);
  }
  return [...bySite.values()].map((cell) => cell.join(" ")).sort();
}

/** Bit to bit: true on a rising edge of its signal. */
const RISING = `
import { Shaper } from "wendoo";

let last = false;

export default Shaper({
  name: "rising",
  onSignal(ctx, signal) {
    const rose = signal && !last;
    last = signal;
    return rose;
  },
});
`;

/** Bit to value: the number of thinks its signal has been true without a break, 0 when false. */
const HELD = `
import { Shaper, NumberType } from "wendoo";

let n = 0;

export default Shaper({
  name: "held",
  output: NumberType,
  onSignal(ctx, signal) {
    n = signal ? n + 1 : 0;
    return n;
  },
});
`;

/** Value to value: the running total of the values it was handed. */
const SUM = `
import { Shaper, NumberType } from "wendoo";

let total = 0;

export default Shaper({
  name: "sum",
  input: NumberType,
  output: NumberType,
  onSignal(ctx, value) {
    total += value;
    return total;
  },
});
`;

/** Value to value: the value when it is above 0, else nothing. */
const POSITIVE = `
import { Shaper, NumberType } from "wendoo";

export default Shaper({
  name: "positive",
  input: NumberType,
  output: NumberType,
  onSignal(ctx, value) {
    return value > 0 ? value : undefined;
  },
});
`;

describe("each domain pair runs in a rule", () => {
  test("bit to bit in the trailing chain of a WHEN side", () => {
    const { rig, tiles } = setUp({ rising: RISING });
    const observed = run(rig, [[{ when: [tiles.src, tiles.rising], do: [tiles.rec] }]], {
      input: [0, 1, 1, 0, 1],
    });
    assert.deepStrictEqual(observed, [".", "rec=1", ".", ".", "rec=1"]);
  });

  test("bit to value on a WHEN side gates on its number", () => {
    const { rig, tiles } = setUp({ held: HELD });
    const observed = run(rig, [[{ when: [tiles.src, tiles.held], do: [tiles.rec] }]], { input: [1, 1, 0, 1] });
    assert.deepStrictEqual(observed, ["rec=1", "rec=2", ".", "rec=1"]);
  });

  test("value to value after an operand on a WHEN side is not called on nothing, and its state stays", () => {
    const { rig, tiles } = setUp({ sum: SUM });
    const observed = run(rig, [[{ when: [tiles.src, tiles.sum], do: [tiles.rec] }]], { input: [1, null, 2] });
    assert.deepStrictEqual(observed, ["rec=1", ".", "rec=3"]);
  });

  test("value to value in a DO argument", () => {
    const { rig, tiles } = setUp({ sum: SUM });
    const observed = run(rig, [[{ when: [], do: [tiles.set, tiles.src, tiles.sum] }]], { input: [1, null, 2] });
    assert.deepStrictEqual(observed, ["set=1", ".", "set=3"]);
  });

  test("a value producer returning undefined gives nothing", () => {
    const { rig, tiles } = setUp({ positive: POSITIVE });
    const observed = run(rig, [[{ when: [tiles.src, tiles.positive], do: [tiles.rec] }]], { input: [1, -1, 2] });
    assert.deepStrictEqual(observed, ["rec=1", ".", "rec=2"]);
  });
});

describe("a return with no expression in an onSignal gives nothing", () => {
  test("in a value producer whose result type admits nothing", () => {
    const { rig, tiles } = setUp({
      above: `
import { Shaper, NumberType, type Context } from "wendoo";

export default Shaper({
  name: "above",
  input: NumberType,
  output: NumberType,
  onSignal(ctx: Context, value: number): number | undefined {
    if (value < 0) { return; }
    return value;
  },
});
`,
    });
    const observed = run(rig, [[{ when: [tiles.src, tiles.above], do: [tiles.rec] }]], { input: [1, -1, 2] });
    assert.deepStrictEqual(observed, ["rec=1", ".", "rec=2"]);
  });

  test("in an async value producer, after a wait", () => {
    const { rig, tiles } = setUp({
      slowAbove: `
import { Shaper, NumberType, type Context } from "wendoo";

export default Shaper({
  name: "slow-above",
  input: NumberType,
  output: NumberType,
  async onSignal(ctx: Context, value: number): Promise<number | undefined> {
    await ctx.waitHere();
    if (value < 0) { ctx.logNumber("left", value); return; }
    return value;
  },
});
`,
    });
    // The body starts on the think after the rule dispatches it, ends on the
    // next, and the rule resumes on the one after: with nothing it does not
    // fire, and with 5 it does.
    const rule = { when: [tiles.src, tiles.slowAbove], do: [tiles.rec] };
    assert.deepStrictEqual(run(rig, [[rule]], { input: [-1, -1, -1, -1] }), [".", ".", "left=-1", "."]);
    assert.deepStrictEqual(run(rig, [[rule]], { input: [5, 5, 5, 5] }), [".", ".", ".", "rec=5"]);
  });
});

/** Bit to bit: tallies 1 in its body and 2 in a helper, and 3 in `onPageEntered`; hands its signal on. */
const TALLYING = `
import { Shaper, type Context } from "wendoo";

function helper(ctx: Context): void {
  ctx.tally(2);
}

export default Shaper({
  name: "tallying",
  onPageEntered(ctx: Context): void {
    ctx.tally(3);
  },
  onSignal(ctx: Context, signal: boolean): boolean {
    ctx.tally(1);
    helper(ctx);
    return signal;
  },
});
`;

describe("one compiled shaper placed twice keeps its state per placement", () => {
  test("in two rules, each placement totals on its own", () => {
    const { rig, tiles } = setUp({ sum: SUM });
    const rule = { when: [tiles.src, tiles.sum], do: [tiles.rec] };
    assert.deepStrictEqual(run(rig, [[rule, rule]], { input: [1, 2] }), ["rec=1,rec=1", "rec=3,rec=3"]);
  });

  test("twice in one rule, the second placement totals what the first gives", () => {
    // The first `sum` gives 1 then 3; the second totals those. One shared
    // total would give 2, then 8.
    const { rig, tiles } = setUp({ sum: SUM });
    const observed = run(rig, [[{ when: [tiles.src, tiles.sum, tiles.sum], do: [tiles.rec] }]], { input: [1, 2] });
    assert.deepStrictEqual(observed, ["rec=1", "rec=4"]);
  });

  test("a host call in its body, in a helper it calls and in its page hook has a cell per placement in two rules", () => {
    const { rig, tiles } = setUp({ tallying: TALLYING });
    const rule = { when: [tiles.src, tiles.tallying], do: [] };
    run(rig, [[rule, rule]], { input: [1, 1] });
    assert.deepStrictEqual(cellsOf(rig.tallies), ["1#1 1#2", "1#1 1#2", "2#1 2#2", "2#1 2#2", "3#1", "3#1"]);
  });

  test("a host call in its body, in a helper it calls and in its page hook has a cell per placement twice in one chain", () => {
    const { rig, tiles } = setUp({ tallying: TALLYING });
    run(rig, [[{ when: [tiles.src, tiles.tallying, tiles.tallying], do: [] }]], { input: [1, 1] });
    assert.deepStrictEqual(cellsOf(rig.tallies), ["1#1 1#2", "1#1 1#2", "2#1 2#2", "2#1 2#2", "3#1", "3#1"]);
  });
});

/** Bit to value: counts the thinks it is called on, from 0 again whenever its page is entered. */
const COUNT_RESET = `
import { Shaper, NumberType, type Context } from "wendoo";

let n = 0;

export default Shaper({
  name: "count-reset",
  output: NumberType,
  onPageEntered(ctx: Context): void {
    n = 0;
  },
  onSignal(ctx, signal) {
    n += 1;
    return n;
  },
});
`;

/** Bit to value: counts the thinks it is called on, with no page hook. */
const COUNT_KEEP = `
import { Shaper, NumberType } from "wendoo";

let n = 0;

export default Shaper({
  name: "count-keep",
  output: NumberType,
  onSignal(ctx, signal) {
    n += 1;
    return n;
  },
});
`;

describe("count-reset assigns its count in onPageEntered; count-keep has no page hook", () => {
  test("count-reset counts from 1 again after a page change while count-keep counts on, and a page restart runs neither's onPageEntered", () => {
    // Page 0 holds the two rules, page 1 is empty. Thinks 1-2 on page 0,
    // think 3 on page 1, think 4 back on page 0, think 5 after a restart.
    const { rig, tiles } = setUp({ reset: COUNT_RESET, keep: COUNT_KEEP });
    const observed = run(
      rig,
      [
        [
          { when: [tiles.src, tiles.reset], do: [tiles.rec] },
          { when: [tiles.src, tiles.keep], do: [tiles.rec] },
        ],
        [],
      ],
      { input: [1, 1, 1, 1, 1], pageAt: { 3: 1, 4: 0 }, restartAt: [5] }
    );
    assert.deepStrictEqual(observed, ["rec=1,rec=1", "rec=2,rec=2", ".", "rec=1,rec=3", "rec=2,rec=4"]);
  });
});

/**
 * The debounce shaper of `docs/specs/shapers.md`, "Defining shapers in
 * ts-code": passes the signal once it has held steady for the window, in
 * seconds.
 */
const DEBOUNCE = `
import { Shaper, param, NumberType, type Context } from "wendoo";

let lastSignal = false;
let settled = false;
let changedAt = 0;

export default Shaper({
  name: "debounce",
  args: [param("window", { type: NumberType, anonymous: true })],
  onSignal(ctx: Context, signal: boolean, args: { window?: number }): boolean {
    if (signal !== lastSignal) {
      lastSignal = signal;
      changedAt = ctx.time;
    }
    if (ctx.time - changedAt >= (args.window ?? 0) * 1000) {
      settled = signal;
    }
    return settled;
  },
});
`;

/** Value to value: logs each of its arguments (a placed modifier is the count of its words) and hands its value on. */
const PICK = `
import { Shaper, param, modifier, optional, NumberType, type Context } from "wendoo";

export default Shaper({
  name: "pick",
  input: NumberType,
  output: NumberType,
  args: [
    optional(param("n", { type: NumberType, anonymous: true })),
    optional(param("by", { type: NumberType })),
    optional(modifier("twice", { label: "twice" })),
    optional(param("extra", { type: NumberType })),
  ],
  onSignal(ctx: Context, value: number, args: { n?: number; by?: number; twice?: number; extra?: number }): number {
    ctx.logNumber("n", args.n ?? null);
    ctx.logNumber("by", args.by ?? null);
    ctx.logNumber("twice", args.twice ?? null);
    ctx.logNumber("extra", args.extra ?? null);
    return value;
  },
});
`;

describe("a shaper's arguments", () => {
  test("an unnamed number is core's anonymous number, read as `debounce 1.5`", () => {
    const { rig, tiles, compiled } = setUp({ debounce: DEBOUNCE });
    const slot = compiled.debounce.program.callDef.argSlots.get(1);
    assert.ok(isDeclaredArgSlot(slot), "slot 1 is declared");
    assert.equal(slot.argSpec.tileId, mkParameterTileId(CoreParameterId.AnonymousNumber));
    const observed = run(rig, [[{ when: [tiles.src, tiles.debounce, num(rig, 1.5)], do: [tiles.rec] }]], {
      input: [1, 1, 1, 0, 0, 0],
    });
    // The WHEN result is the signal's value when its bit was true, and nothing
    // while the debounced bit holds true over a signal of 0.
    assert.deepStrictEqual(observed, [".", ".", "rec=1", "rec=nil", "rec=nil", "."]);
  });

  test("every declared slot of the call definition reaches the body as the argument it declares", () => {
    // Each slot gets a value of its own, so a body local one off from its
    // slot reads another argument's value.
    const { rig, tiles, compiled } = setUp({ pick: PICK });
    const { program, parameters, modifiers } = compiled.pick;
    const tileOf = (suffix: string): IBrainTileDef => {
      const tile = [...parameters, ...modifiers].find((t) => t.tileId.endsWith(suffix));
      assert.ok(tile, `tile ${suffix}`);
      return tile;
    };
    assert.deepStrictEqual(
      program.callDef.argSlots
        .toArray()
        .map((slot) => [slot.slotId, isDeclaredArgSlot(slot) ? slot.argSpec.tileId : slot.kind]),
      [
        [0, "signal"],
        [1, mkParameterTileId(CoreParameterId.AnonymousNumber)],
        [2, tileOf(".by").tileId],
        [3, tileOf(".twice").tileId],
        [4, tileOf(".extra").tileId],
      ]
    );
    const when = [
      tiles.src,
      tiles.pick,
      num(rig, 5),
      tileOf(".by"),
      num(rig, 7),
      tileOf(".twice"),
      tileOf(".extra"),
      num(rig, 9),
    ];
    assert.deepStrictEqual(run(rig, [[{ when, do: [tiles.rec] }]], { input: [1] }), ["n=5,by=7,twice=1,extra=9,rec=1"]);
  });

  test("an optional argument not placed is undefined in the body", () => {
    const { rig, tiles } = setUp({ pick: PICK });
    assert.deepStrictEqual(run(rig, [[{ when: [tiles.src, tiles.pick], do: [tiles.rec] }]], { input: [1] }), [
      "n=nil,by=nil,twice=nil,extra=nil,rec=1",
    ]);
  });
});

/** Value to value, asynchronous: logs its value, waits, logs it again, and gives the value plus 1. */
const SLOW_PLUS = `
import { Shaper, NumberType, type Context } from "wendoo";

export default Shaper({
  name: "slow-plus",
  input: NumberType,
  output: NumberType,
  async onSignal(ctx: Context, value: number): Promise<number> {
    ctx.logNumber("slow", value);
    await ctx.waitHere();
    ctx.logNumber("done", value);
    return value + 1;
  },
});
`;

describe("an async onSignal", () => {
  test("parks its rule and resumes it with its result", () => {
    // As a compiled async sensor's: the rule dispatches the body on think 1,
    // the body starts on think 2 and waits, the wait settles after think 2,
    // the body ends on think 3 and the rule resumes with its result on think
    // 4; think 5 dispatches again, and the body starts on think 6.
    const { rig, tiles } = setUp({ slow: SLOW_PLUS });
    const observed = run(rig, [[{ when: [tiles.src, tiles.slow], do: [tiles.rec] }]], { input: [5, 6, 7, 8, 9, 10] });
    assert.deepStrictEqual(observed, [".", "slow=5", "done=5", "rec=6", ".", "slow=9"]);
  });

  test("is cancelled when its page is left", () => {
    // The body starts on think 2 and waits; the page changes before think 3
    // and the wait settles after it; back on page 0 for think 4 the rule
    // dispatches afresh. A body left running would log `done=5`.
    const { rig, tiles } = setUp({ slow: SLOW_PLUS });
    const observed = run(rig, [[{ when: [tiles.src, tiles.slow], do: [tiles.rec] }], []], {
      input: [5, 6, 7, 8, 9, 10],
      pageAt: { 3: 1, 4: 0 },
      holdWaits: true,
      settleAt: [3],
    });
    assert.deepStrictEqual(observed, [".", "slow=5", ".", ".", "slow=8", "."]);
  });
});

/** Bit to bit: logs `bit=<its signal>` and hands the signal on. */
const LOG_BIT = `
import { Shaper, type Context } from "wendoo";

export default Shaper({
  name: "log-bit",
  onSignal(ctx: Context, signal: boolean): boolean {
    ctx.logBoolean("bit", signal);
    return signal;
  },
});
`;

/** Value to value: two body locals beside two declared arguments; logs the arguments and the value, gives 300. */
const LOCALS = `
import { Shaper, param, NumberType, type Context } from "wendoo";

export default Shaper({
  name: "locals",
  input: NumberType,
  output: NumberType,
  args: [param("a", { type: NumberType, anonymous: true }), param("b", { type: NumberType })],
  onSignal(ctx: Context, value: number, args: { a?: number; b?: number }): number {
    const x = 100;
    const y = 200;
    ctx.logNumber("a", args.a ?? null);
    ctx.logNumber("b", args.b ?? null);
    ctx.logNumber("v", value);
    return x + y;
  },
});
`;

describe("a shaper's body locals", () => {
  test("take locals after the signal and every declared slot", () => {
    // The body's first local follows the last declared slot; a body local
    // one slot early would overwrite `b`.
    const { rig, tiles, compiled } = setUp({ locals: LOCALS });
    const b = compiled.locals.parameters.find((t) => t.tileId.endsWith(".b"));
    assert.ok(b, "tile .b");
    const when = [tiles.src, tiles.locals, num(rig, 5), b, num(rig, 7)];
    assert.deepStrictEqual(run(rig, [[{ when, do: [tiles.rec] }]], { input: [1] }), ["a=5,b=7,v=1,rec=300"]);
  });
});

/** Value to value: the running total of the values it was handed, from 0 again whenever its page is entered. */
const SUM_RESET = `
import { Shaper, NumberType, type Context } from "wendoo";

let total = 0;

export default Shaper({
  name: "sum-reset",
  input: NumberType,
  output: NumberType,
  onPageEntered(ctx: Context): void {
    total = 0;
  },
  onSignal(ctx, value) {
    total += value;
    return total;
  },
});
`;

describe("one compiled shaper that assigns its state in onPageEntered, placed twice", () => {
  // Page 0 holds the rules, page 1 is empty: thinks 1-2 on page 0, think 3 on
  // page 1, thinks 4-5 back on page 0.
  const staging = { input: [1, 2, 9, 3, 4], pageAt: { 3: 1, 4: 0 } };

  test("in two rules, each placement's total is assigned on a page change", () => {
    const { rig, tiles } = setUp({ sum: SUM_RESET });
    const rule = { when: [tiles.src, tiles.sum], do: [tiles.rec] };
    assert.deepStrictEqual(run(rig, [[rule, rule], []], staging), [
      "rec=1,rec=1",
      "rec=3,rec=3",
      ".",
      "rec=3,rec=3",
      "rec=7,rec=7",
    ]);
  });

  test("twice in one chain, each placement's total is assigned on a page change", () => {
    // The second placement totals what the first gives: 1, then 1 + 3. Back
    // on page 0 both start from 0: the first gives 3 then 7, the second
    // totals 3 then 3 + 7.
    const { rig, tiles } = setUp({ sum: SUM_RESET });
    const observed = run(rig, [[{ when: [tiles.src, tiles.sum, tiles.sum], do: [tiles.rec] }], []], staging);
    assert.deepStrictEqual(observed, ["rec=1", "rec=4", ".", "rec=3", "rec=10"]);
  });
});

describe("a value of a declared type passes through a value-to-value shaper", () => {
  test("an enum value", () => {
    const rig = mkRig();
    const rec = compileTile(rig, REC).tile;
    const tiles = compileFiles(
      rig,
      {
        "mood.ts": "export enum Mood { Calm, Cross }\n",
        "mood-src.ts": `
import { Sensor, type Context } from "wendoo";
import { Mood } from "./mood";

export default Sensor({
  name: "mood-src",
  returnType: Mood,
  onExecute(ctx: Context): Mood {
    return ctx.input() > 0 ? Mood.Cross : Mood.Calm;
  },
});
`,
        "flip-mood.ts": `
import { Shaper, type Context } from "wendoo";
import { Mood } from "./mood";

export default Shaper({
  name: "flip-mood",
  input: Mood,
  output: Mood,
  onSignal(ctx: Context, mood: Mood): Mood {
    return mood === Mood.Calm ? Mood.Cross : Mood.Calm;
  },
});
`,
      },
      ["mood-src.ts", "flip-mood.ts"]
    );
    const observed = run(rig, [[{ when: [tiles["mood-src.ts"]!, tiles["flip-mood.ts"]!], do: [rec] }]], {
      input: [1, 0],
    });
    assert.deepStrictEqual(observed, ["rec=Calm", "rec=Cross"]);
  });

  test("a StructType value", () => {
    const rig = mkRig();
    const rec = compileTile(rig, REC).tile;
    const tiles = compileFiles(
      rig,
      {
        "spot.ts": `
import { NumberType, StructType, type StructOf } from "wendoo";

export const Spot = StructType({ name: "spot", fields: { x: NumberType } });
export type Spot = StructOf<typeof Spot>;
`,
        "spot-src.ts": `
import { Sensor, type Context } from "wendoo";
import { Spot } from "./spot";

export default Sensor({
  name: "spot-src",
  returnType: Spot,
  onExecute(ctx: Context): Spot {
    return Spot({ x: ctx.input() });
  },
});
`,
        "spot-x.ts": `
import { Shaper, NumberType, type Context } from "wendoo";
import { Spot } from "./spot";

export default Shaper({
  name: "spot-x",
  input: Spot,
  output: NumberType,
  onSignal(ctx: Context, spot: Spot): number {
    return spot.x + 10;
  },
});
`,
      },
      ["spot-src.ts", "spot-x.ts"]
    );
    const observed = run(rig, [[{ when: [tiles["spot-src.ts"]!, tiles["spot-x.ts"]!], do: [rec] }]], {
      input: [1, 2],
    });
    assert.deepStrictEqual(observed, ["rec=11", "rec=12"]);
  });
});

/** Bit to value: produces its signal as a boolean value. */
const TO_BOOLEAN = `
import { Shaper, BooleanType } from "wendoo";

export default Shaper({
  name: "to-boolean",
  output: BooleanType,
  onSignal(ctx, signal) {
    return signal;
  },
});
`;

/** Bit to bit: the same body as `to-boolean`, with no `output`. */
const PASS = `
import { Shaper } from "wendoo";

export default Shaper({
  name: "pass",
  onSignal(ctx, signal) {
    return signal;
  },
});
`;

describe("output BooleanType with no input", () => {
  test("is bit to value: the WHEN result is the produced boolean, where the same body with no output passes the upstream value", () => {
    const { rig, tiles } = setUp({ toBoolean: TO_BOOLEAN, pass: PASS });
    const observed = run(
      rig,
      [
        [
          { when: [tiles.src, tiles.toBoolean], do: [tiles.rec] },
          { when: [tiles.src, tiles.pass], do: [tiles.rec] },
        ],
      ],
      { input: [5] }
    );
    assert.deepStrictEqual(observed, ["rec=true,rec=5"]);
  });
});

/** Bit to bit, asynchronous: waits, then hands its signal on. */
const SLOW_BIT = `
import { Shaper, type Context } from "wendoo";

export default Shaper({
  name: "slow-bit",
  async onSignal(ctx: Context, signal: boolean): Promise<boolean> {
    await ctx.waitHere();
    return signal;
  },
});
`;

/**
 * Body shapes, each a chain `src`, the shapers in order (with `literal`
 * placed after the first when given) and the actuator `rec`. Where the
 * signal is false and the chain gives true, the WHEN result is nothing, as
 * the false signal carried no value.
 */
const kBodyShapes: {
  shape: string;
  shapers: readonly string[];
  literal?: number;
  input: readonly number[];
  expected: readonly string[];
}[] = [
  {
    shape: "a function expression property",
    shapers: [
      `import { Shaper, type Context } from "wendoo";
export default Shaper({ name: "fn-expr", onSignal: function (ctx: Context, signal: boolean): boolean { return !signal; } });`,
    ],
    input: [1, 0],
    expected: [".", "rec=nil"],
  },
  {
    shape: "a block-bodied arrow",
    shapers: [
      `import { Shaper, type Context } from "wendoo";
export default Shaper({ name: "block-arrow", onSignal: (ctx: Context, signal: boolean): boolean => { return !signal; } });`,
    ],
    input: [1, 0],
    expected: [".", "rec=nil"],
  },
  {
    shape: "an expression-bodied arrow",
    shapers: [
      `import { Shaper } from "wendoo";
export default Shaper({ name: "expr-arrow", onSignal: (ctx, signal) => !signal });`,
    ],
    input: [1, 0],
    expected: [".", "rec=nil"],
  },
  {
    shape: "signal omitted from the parameters, with no declared args",
    shapers: [
      `import { Shaper, type Context } from "wendoo";
export default Shaper({ name: "no-signal", onSignal(ctx: Context): boolean { return true; } });`,
    ],
    input: [1, 0],
    expected: ["rec=1", "rec=nil"],
  },
  {
    shape: "signal omitted from the parameters, with a declared arg placed",
    shapers: [
      `import { Shaper, param, NumberType, type Context } from "wendoo";
export default Shaper({
  name: "no-signal-args",
  args: [param("n", { type: NumberType, anonymous: true })],
  onSignal(ctx: Context): boolean { return true; },
});`,
    ],
    literal: 5,
    input: [1, 0],
    expected: ["rec=1", "rec=nil"],
  },
  {
    shape: "signal reassigned in the body",
    shapers: [
      `import { Shaper, type Context } from "wendoo";
export default Shaper({ name: "reassign", onSignal(ctx: Context, signal: boolean): boolean { signal = !signal; return signal; } });`,
    ],
    input: [1, 0],
    expected: [".", "rec=nil"],
  },
  {
    // As a compiled async sensor's: the rule dispatches the body on think 1,
    // the body starts on think 2 and waits, ends on think 3, and the rule
    // resumes with its result on think 4, where `log-bit` reads it.
    shape: "an async bit-to-bit shaper followed by a synchronous bit shaper",
    shapers: [SLOW_BIT, LOG_BIT],
    input: [1, 1, 1, 1],
    expected: [".", ".", ".", "bit=true,rec=1"],
  },
];

describe("onSignal in each body shape runs", () => {
  for (const { shape, shapers, literal, input, expected } of kBodyShapes) {
    test(shape, () => {
      const rig = mkRig();
      const src = compileTile(rig, SRC).tile;
      const rec = compileTile(rig, REC).tile;
      const chain = shapers.map((source) => compileTile(rig, source).tile);
      const when = [src, chain[0]!];
      if (literal !== undefined) when.push(num(rig, literal));
      when.push(...chain.slice(1));
      assert.deepStrictEqual(run(rig, [[{ when, do: [rec] }]], { input }), expected);
    });
  }
});

describe("an expression-bodied arrow entry runs", () => {
  test("a sensor's onExecute", () => {
    const rig = mkRig();
    const src = compileTile(
      rig,
      `import { Sensor, type Context } from "wendoo";
export default Sensor({ name: "src-arrow", onExecute: (ctx: Context): number => ctx.input() + 1 });`
    ).tile;
    const rec = compileTile(rig, REC).tile;
    assert.deepStrictEqual(run(rig, [[{ when: [src], do: [rec] }]], { input: [1, 4] }), ["rec=2", "rec=5"]);
  });

  test("an actuator's onExecute", () => {
    const rig = mkRig();
    const src = compileTile(rig, SRC).tile;
    const rec = compileTile(
      rig,
      `import { Actuator, type Context } from "wendoo";
export default Actuator({ name: "rec-arrow", onExecute: (ctx: Context): void => ctx.log("arrow", ctx.getWhenResult()) });`
    ).tile;
    assert.deepStrictEqual(run(rig, [[{ when: [src], do: [rec] }]], { input: [1, 4] }), ["arrow=1", "arrow=4"]);
  });

  test("a shaper's async onSignal", () => {
    const { rig, tiles } = setUp({
      plusOne: `import { Shaper, NumberType, type Context } from "wendoo";
export default Shaper({
  name: "plus-one-arrow",
  input: NumberType,
  output: NumberType,
  onSignal: async (ctx: Context, v: number): Promise<number> => v + 1,
});`,
    });
    // As `slow-plus` with no wait: the rule dispatches the body on think 1,
    // the body runs to its end on think 2, and the rule resumes with 5 + 1 on
    // think 3; think 4 dispatches again.
    assert.deepStrictEqual(
      run(rig, [[{ when: [tiles.src, tiles.plusOne], do: [tiles.rec] }]], { input: [5, 6, 7, 8, 9] }),
      [".", ".", "rec=6", ".", "."]
    );
  });

  test("a shaper's onSignal", () => {
    const { rig, tiles } = setUp({
      flip: `import { Shaper } from "wendoo";
export default Shaper({ name: "flip-arrow", onSignal: (ctx, signal) => !signal });`,
    });
    assert.deepStrictEqual(run(rig, [[{ when: [tiles.src, tiles.flip], do: [tiles.rec] }]], { input: [1, 0] }), [
      ".",
      "rec=nil",
    ]);
  });
});

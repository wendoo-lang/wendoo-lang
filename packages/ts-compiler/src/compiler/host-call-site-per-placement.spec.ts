/**
 * A host call made inside a compiled tile has a call site of its own for each
 * placement of the tile: the VM binds `S * (p + 1) + c` for a call inside an
 * action body, where `p` is the call site of the innermost action body, `c` the
 * instruction's call-site operand and `S` the program's call-site count, and it
 * binds `c` alone for a function that runs under no action body (a System's
 * `init` and `think`). The compiler counts `c` across all the functions of a
 * program, and the brain linker offsets each artifact's operands by the count
 * of what it links before the artifact, so no two call instructions of a
 * linked program share `c` ("Callsite-id binding discipline" of
 * `docs/specs/contracts/vm-contract.md`).
 *
 * `tally(tag)` is a synchronous host method that counts in the call-site state
 * of the call (`getCallSiteState` / `setCallSiteState`) and logs the tag, the
 * count and the bound call site; `waitHere` is an asynchronous host method
 * whose handle the test settles. A cell is the log of one call site, written
 * `tag#count` per call in order; `cellsOf` lists the cells sorted, so a test
 * pins how many cells there are and what each counted, never a call site's
 * number. Two calls that share a cell count on from each other.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List, type ReadonlyList } from "@wendoo/core";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainDef, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileActuatorDef } from "@wendoo/core/brain/tiles";
import {
  type ActionDescriptor,
  type AsyncHandle,
  ContextTypeIds,
  CoreTypeIds,
  type ExecutionContext,
  extractNumberValue,
  getCallSiteState,
  isCallInstruction,
  mkCallDef,
  Op,
  setCallSiteState,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";
import { registerUserTile } from "../runtime/registration-bridge.js";
import { buildUserTileMetadata } from "../runtime/user-tile-metadata.js";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { buildAmbientDeclarations } from "./ambient.js";
import { compileUserTile } from "./compile.js";

/**
 * Registry ids: the host functions of the `Context` methods `tally` and
 * `waitHere`, and the host function and host action of the `host-tally`
 * actuator.
 */
const TALLY_FN_ID = 6231;
const WAIT_HERE_FN_ID = 6232;
const HOST_TALLY_FN_ID = 6233;
const HOST_TALLY_ACTION_ID = 6234;

/** One `tally` call: its tag, the count its call site reached, and that call site. */
interface Tally {
  tag: number;
  count: number;
  site: number;
}

/** A brain under test: the services the tiles compile against, and what the host methods recorded. */
interface Rig {
  services: ReturnType<typeof __test__createBrainServices>;
  tallies: Tally[];
  waits: AsyncHandle[];
  settled: number;
}

/** Counts in the call-site state of the call and records the call. */
function tallyAt(rig: Rig, ctx: ExecutionContext, tag: number): void {
  const count = (getCallSiteState<number>(ctx) ?? 0) + 1;
  setCallSiteState(ctx, count);
  rig.tallies.push({ tag, count, site: ctx.currentCallSiteId! });
}

/** Fresh services whose `Context` has the methods `tally` and `waitHere`. */
function mkRig(): Rig {
  const services = __test__createBrainServices();
  const { types, functions } = services.runtime;
  const rig: Rig = { services, tallies: [], waits: [], settled: 0 };
  types.addStructMethods(
    ContextTypeIds.Context,
    List.from([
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
    TALLY_FN_ID,
    "Context.tally",
    false,
    {
      exec: (ctx: ExecutionContext, args: ReadonlyList<Value>) => {
        tallyAt(rig, ctx, extractNumberValue(args.get(args.size() - 1))!);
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

/** Register the rule-level host actuator `host-tally`, which tallies tag 9, and return its tile. */
function registerHostTally(rig: Rig): BrainTileActuatorDef {
  const callDef = mkCallDef({ type: "bag", items: [] });
  const descriptor: ActionDescriptor = { key: "host-tally", kind: "actuator", callDef, isAsync: false };
  const execSync = (ctx: ExecutionContext): Value => {
    tallyAt(rig, ctx, 9);
    return VOID_VALUE;
  };
  rig.services.runtime.functions.register(HOST_TALLY_FN_ID, descriptor.key, false, { exec: execSync }, callDef);
  rig.services.runtime.actions.register({ binding: "host", id: HOST_TALLY_ACTION_ID, descriptor, execSync });
  const tile = new BrainTileActuatorDef(descriptor.key, descriptor);
  rig.services.edit.tiles.registerTileDef(tile);
  return tile;
}

/** Compile `source` against the rig's services and register it; returns the program and its tile. */
function compileTile(rig: Rig, source: string) {
  const types = rig.services.runtime.types;
  const compiled = compileUserTile(source, {
    projectNamespace: TEST_PROJECT_NAMESPACE,
    ambientFiles: [{ path: "ambient.d.ts", content: buildAmbientDeclarations(types) }],
    services: rig.services,
  });
  assert.ok(compiled.program, `diagnostics: ${JSON.stringify(compiled.diagnostics)}`);
  registerUserTile(compiled.program, rig.services);
  const metadata = buildUserTileMetadata(compiled.program, (name) => types.resolveByName(name));
  assert.ok(metadata, "expected tile metadata");
  return { program: compiled.program, tile: metadata.actionTile };
}

/** A brain of one page whose rules each hold `DO [tile]`, one rule per entry of `rules`. */
function mkBrain(rig: Rig, rules: readonly unknown[]): BrainDef {
  const brainDef = new BrainDef(rig.services);
  const appended = brainDef.appendNewPage();
  assert.ok(appended.success, "expected a page");
  const page = appended.value.page as BrainPageDef;
  for (let i = 0; i < rules.length; i++) {
    const rule = i === 0 ? (page.children().get(0) as BrainRuleDef) : page.appendNewRule();
    __test__appendTile(rule.do(), rules[i] as never);
  }
  return brainDef;
}

/**
 * Start `brainDef`'s brain and run `thinks` thinks, settling every pending
 * wait after each; `beforeThink`, when given, runs before think `i`.
 */
function run(
  rig: Rig,
  brainDef: BrainDef,
  thinks: number,
  beforeThink?: (brain: ReturnType<BrainDef["compile"]>, i: number) => void
): void {
  const brain = brainDef.compile();
  brain.initialize();
  brain.startup();
  for (let i = 1; i <= thinks; i++) {
    beforeThink?.(brain, i);
    brain.think(i * 1000);
    while (rig.settled < rig.waits.length) {
      rig.waits[rig.settled]!.resolve(VOID_VALUE);
      rig.settled += 1;
    }
  }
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

/** The actuator's body calls `tally` on two lines. */
const TWO_LINES = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "two-lines",
  onExecute(ctx: Context): void {
    ctx.tally(1);
    ctx.tally(2);
  },
});
`;

/** The body tallies 1, then calls a helper that tallies 2, twice. */
const IN_HELPER = `
import { Actuator, type Context } from "wendoo";

function helper(ctx: Context): void {
  ctx.tally(2);
}

export default Actuator({
  name: "in-helper",
  onExecute(ctx: Context): void {
    ctx.tally(1);
    helper(ctx);
    helper(ctx);
  },
});
`;

/** The body tallies 1 in a loop of two iterations. */
const IN_LOOP = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "in-loop",
  onExecute(ctx: Context): void {
    for (let i = 0; i < 2; i++) {
      ctx.tally(1);
    }
  },
});
`;

/** `onPageEntered` tallies 1 and the body tallies 2. */
const IN_HOOK = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "in-hook",
  onPageEntered(ctx: Context): void {
    ctx.tally(1);
  },
  onExecute(ctx: Context): void {
    ctx.tally(2);
  },
});
`;

/** An async body that tallies 1, waits, and tallies 2. */
const ACROSS_AWAIT = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "across-await",
  async onExecute(ctx: Context): Promise<void> {
    ctx.tally(1);
    await ctx.waitHere();
    ctx.tally(2);
  },
});
`;

/** A System whose `init` tallies 3, whose `think` tallies 1, and whose method the body calls tallies 2. */
const WITH_SYSTEM = `
import { Actuator, System, type Context } from "wendoo";

const Tallies = System({
  name: "tallies",
  state: { n: 0 },
  init(ctx: Context) { ctx.tally(3); },
  think(ctx: Context) { ctx.tally(1); },
  poke(ctx: Context) { ctx.tally(2); },
});

export default Actuator({
  name: "with-system",
  onExecute(ctx: Context): void {
    Tallies.poke(ctx);
  },
});
`;

/** The body tallies 1. */
const ONE_CALL = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "one-call",
  onExecute(ctx: Context): void {
    ctx.tally(1);
  },
});
`;

/** `onPageExited` tallies 1 and the body tallies 2. */
const IN_EXIT_HOOK = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "in-exit-hook",
  onPageExited(ctx: Context): void {
    ctx.tally(1);
  },
  onExecute(ctx: Context): void {
    ctx.tally(2);
  },
});
`;

/** A sensor whose body tallies 1 and reads true. */
const TALLY_SENSOR = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "tally-sensor",
  onExecute(ctx: Context): boolean {
    ctx.tally(1);
    return true;
  },
});
`;

/**
 * A tile with a System of its own whose `think` tallies `tag`, and a body that
 * makes no host call. A System's identity is its file and binding name, so
 * each tile binds its System under a name of its own.
 */
function systemTile(name: string, tag: number): string {
  return `
import { Actuator, System, type Context } from "wendoo";

const Ticks${tag} = System({
  name: "${name}-ticks",
  state: { n: 0 },
  think(ctx: Context) { ctx.tally(${tag}); },
});

export default Actuator({
  name: "${name}",
  onExecute(ctx: Context): void {
    Ticks${tag}.n = 1;
  },
});
`;
}

describe("a host call inside a compiled tile keeps call-site state per placement", () => {
  test("two rules that place one tile keep a cell for each call of its body", () => {
    const rig = mkRig();
    const { tile } = compileTile(rig, TWO_LINES);
    run(rig, mkBrain(rig, [tile, tile]), 2);
    assert.deepEqual(cellsOf(rig.tallies), ["1#1 1#2", "1#1 1#2", "2#1 2#2", "2#1 2#2"]);
  });

  test("a call in a helper the body calls twice has one cell per placement", () => {
    // The helper's call is one instruction, so both helper calls of a think
    // reach the same cell: it counts 2 a think, apart from the body's own call.
    const rig = mkRig();
    const { tile } = compileTile(rig, IN_HELPER);
    run(rig, mkBrain(rig, [tile, tile]), 2);
    assert.deepEqual(cellsOf(rig.tallies), ["1#1 1#2", "1#1 1#2", "2#1 2#2 2#3 2#4", "2#1 2#2 2#3 2#4"]);
  });

  test("a call in a loop has one cell per placement", () => {
    const rig = mkRig();
    const { tile } = compileTile(rig, IN_LOOP);
    run(rig, mkBrain(rig, [tile, tile]), 2);
    assert.deepEqual(cellsOf(rig.tallies), ["1#1 1#2 1#3 1#4", "1#1 1#2 1#3 1#4"]);
  });

  test("a call in onPageEntered has a cell per placement apart from the body's", () => {
    // The hook runs once for each placement at startup; the body once a think.
    const rig = mkRig();
    const { tile } = compileTile(rig, IN_HOOK);
    run(rig, mkBrain(rig, [tile, tile]), 2);
    assert.deepEqual(cellsOf(rig.tallies), ["1#1", "1#1", "2#1 2#2", "2#1 2#2"]);
  });

  test("an async body keeps a cell per placement on both sides of an await", () => {
    // Each placement's body starts in the think after its rule dispatches it,
    // waits, and resumes in the next think after the test settles the wait.
    const rig = mkRig();
    const { tile } = compileTile(rig, ACROSS_AWAIT);
    run(rig, mkBrain(rig, [tile, tile]), 7);
    assert.deepEqual(cellsOf(rig.tallies), ["1#1 1#2", "1#1 1#2", "2#1 2#2", "2#1 2#2"]);
  });

  test("a System's init and think have one cell each; its method called from the body one per placement", () => {
    const rig = mkRig();
    const { tile } = compileTile(rig, WITH_SYSTEM);
    run(rig, mkBrain(rig, [tile, tile]), 2);
    assert.deepEqual(cellsOf(rig.tallies), ["1#1 1#2", "2#1 2#2", "2#1 2#2", "3#1"]);
  });

  test("the Systems of two tiles in one brain have a cell each", () => {
    // Each tile is its own artifact, whose operands the compiler counts from 0;
    // the brain linker offsets each artifact's by the call-site count of the
    // rules and the artifacts linked before it.
    const rig = mkRig();
    const first = compileTile(rig, systemTile("first", 1));
    const second = compileTile(rig, systemTile("second", 2));
    run(rig, mkBrain(rig, [first.tile, second.tile]), 2);
    assert.deepEqual(cellsOf(rig.tallies), ["1#1 1#2", "2#1 2#2"]);
  });

  test("a rule-level host action's call-site state and a body's cells do not meet", () => {
    // The rule-level calls take the low call-site ids, from 0; the body's
    // call binds an id above every operand of the program.
    const rig = mkRig();
    const hostTally = registerHostTally(rig);
    const { tile } = compileTile(rig, ONE_CALL);
    run(rig, mkBrain(rig, [hostTally, tile]), 2);
    assert.deepEqual(cellsOf(rig.tallies), ["1#1 1#2", "9#1 9#2"]);
  });

  test("a call in onPageExited has a cell per placement, and the body's cells count on after a page change", () => {
    // Page 1 places the tile in two rules; page 2 is empty. The body runs in
    // thinks 1 and 2, the brain goes to page 2 for think 3, where the exit
    // hook runs once for each placement, and back to page 1 for thinks 4 and
    // 5. Call-site state is kept across the page change, so each body cell
    // counts on from 2.
    const rig = mkRig();
    const { tile } = compileTile(rig, IN_EXIT_HOOK);
    const brainDef = mkBrain(rig, [tile, tile]);
    assert.ok(brainDef.appendNewPage().success, "expected a second page");
    run(rig, brainDef, 5, (brain, i) => {
      if (i === 3) brain.requestPageChange(1);
      if (i === 4) brain.requestPageChange(0);
    });
    assert.deepEqual(cellsOf(rig.tallies), ["1#1", "1#1", "2#1 2#2 2#3 2#4", "2#1 2#2 2#3 2#4"]);
  });

  test("a compiled sensor on the WHEN side of two rules has a cell per placement", () => {
    const rig = mkRig();
    const { tile } = compileTile(rig, TALLY_SENSOR);
    const brainDef = new BrainDef(rig.services);
    const appended = brainDef.appendNewPage();
    assert.ok(appended.success, "expected a page");
    const page = appended.value.page as BrainPageDef;
    __test__appendTile((page.children().get(0) as BrainRuleDef).when(), tile as never);
    __test__appendTile(page.appendNewRule().when(), tile as never);
    run(rig, brainDef, 2);
    assert.deepEqual(cellsOf(rig.tallies), ["1#1 1#2", "1#1 1#2"]);
  });

  test("a tile placed in a root rule and in its child rule has a cell per placement", () => {
    // The root rule fires every think and spawns its child, which runs in the
    // same think.
    const rig = mkRig();
    const { tile } = compileTile(rig, ONE_CALL);
    const brainDef = new BrainDef(rig.services);
    const appended = brainDef.appendNewPage();
    assert.ok(appended.success, "expected a page");
    const root = (appended.value.page as BrainPageDef).children().get(0) as BrainRuleDef;
    __test__appendTile(root.do(), tile as never);
    __test__appendTile(root.appendNewRule().do(), tile as never);
    run(rig, brainDef, 2);
    assert.deepEqual(cellsOf(rig.tallies), ["1#1 1#2", "1#1 1#2"]);
  });
});

/** A tile with a helper, a hook and a System, whose functions each make host calls; the hook and the body start a `waitHere` they do not wait for. */
const MANY_FUNCTIONS = `
import { Actuator, System, type Context } from "wendoo";

const Tallies = System({
  name: "many-tallies",
  state: { n: 0 },
  think(ctx: Context) { ctx.tally(1); ctx.tally(2); },
});

function helper(ctx: Context, k: number): void {
  ctx.tally(k + 1);
}

export default Actuator({
  name: "many-functions",
  onPageEntered(ctx: Context): void {
    ctx.tally(3);
    ctx.waitHere();
  },
  async onExecute(ctx: Context): Promise<void> {
    ctx.waitHere();
    helper(ctx, 4);
    await ctx.waitHere();
    ctx.tally(5);
  },
});
`;

describe("a compiled program's call-site operands", () => {
  test("no two call instructions share an operand, and the debug metadata carries the instructions' ids", () => {
    const rig = mkRig();
    const { program } = compileTile(rig, MANY_FUNCTIONS);
    const operands: number[] = [];
    const byFunctionAndPc = new Map<string, number>();
    let detached = 0;
    for (let f = 0; f < program.functions.size(); f++) {
      const code = program.functions.get(f)!.code;
      for (let pc = 0; pc < code.size(); pc++) {
        const ins = code.get(pc)!;
        if (ins.op === Op.HOST_CALL_DETACHED) detached += 1;
        if (isCallInstruction(ins.op)) {
          operands.push(ins.c ?? 0);
          byFunctionAndPc.set(`${f}:${pc}`, ins.c ?? 0);
        }
      }
    }
    assert.ok(program.functions.size() >= 4, "the program holds the entry, the hook, the helper and the think");
    assert.equal(detached, 2, "the program holds two detached calls");
    assert.equal(new Set(operands).size, operands.length, `operands: ${JSON.stringify(operands)}`);

    const metadata = program.debugMetadata;
    assert.ok(metadata, "expected debug metadata");
    let recorded = 0;
    for (const fn of metadata.functions) {
      for (const site of fn.callSites) {
        assert.equal(
          site.callSiteId,
          byFunctionAndPc.get(`${fn.compiledFuncId}:${site.pc}`),
          `${fn.prettyName} pc ${site.pc}`
        );
        recorded += 1;
      }
    }
    assert.equal(recorded, operands.length, "every call instruction has its debug call site");
  });
});

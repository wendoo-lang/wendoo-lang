/**
 * An `async onExecute` of a TypeScript actuator reads the clock of the think
 * each of its slices runs in: `ctx.time`, `ctx.tick` and `ctx.dt` after an
 * `await` are the values of the think the body resumes in. Two bodies of the
 * same tile, dispatched by two rules, keep their own module-level state and
 * read their own rule's WHEN result however their resumes interleave.
 *
 * `waitHere` is an asynchronous host method whose handle the test settles;
 * `mark` is a synchronous host method that logs its number. Thinks run at
 * 1000, 2000, ...; `|` ends a think; `@k` is the think a line was logged in,
 * and `wait#i` and `settle#i` name the i-th `waitHere` call. A rule dispatches
 * a body mid-round, so the body dispatched in think 1 first runs in think 2.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List, type ReadonlyList } from "@wendoo/core";
import { mkVariableTileId } from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainDef, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  type AsyncHandle,
  ContextTypeIds,
  CoreTypeIds,
  type ExecutionContext,
  extractNumberValue,
  mkNumberValue,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";
import { registerUserTile } from "../runtime/registration-bridge.js";
import { buildUserTileMetadata } from "../runtime/user-tile-metadata.js";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { buildAmbientDeclarations } from "./ambient.js";
import { compileUserTile } from "./compile.js";

/** An actuator that marks the clock when it starts and again after a host wait. */
const CLOCK_READER = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "clock-reader",
  async onExecute(ctx: Context): Promise<void> {
    ctx.mark(ctx.time);
    ctx.mark(ctx.tick);
    await ctx.waitHere();
    ctx.mark(ctx.time);
    ctx.mark(ctx.tick);
    ctx.mark(ctx.dt);
  },
});
`;

/** An actuator that waits until 2500 ms after it starts, then marks the time. */
const DEADLINE_WAITER = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "deadline-waiter",
  async onExecute(ctx: Context): Promise<void> {
    const deadline = ctx.time + 2500;
    while (ctx.time < deadline) {
      await ctx.waitHere();
    }
    ctx.mark(ctx.time);
  },
});
`;

/**
 * An actuator that adds one to a module-level `n` when it starts and again
 * after a host wait, and each time marks `100 * the WHEN result + n`, or -1
 * when the WHEN result is not a number.
 */
const COUNTER = `
import { Actuator, type Context } from "wendoo";

let n = 0;

function stamp(ctx: Context): number {
  const result = ctx.getWhenResult();
  return typeof result === "number" ? 100 * result + n : -1;
}

export default Actuator({
  name: "counter",
  consumesWhenResult: "boolean",
  async onExecute(ctx: Context): Promise<void> {
    n += 1;
    ctx.mark(stamp(ctx));
    await ctx.waitHere();
    n += 1;
    ctx.mark(stamp(ctx));
  },
});
`;

/** Host function ids of the `Context` methods the test registers. */
const WAIT_HERE_FN_ID = 6211;
const MARK_FN_ID = 6212;

/** What a scenario does between thinks. */
interface Steps {
  think(): void;
  settle(index: number): void;
  /** Settle, in order, every `waitHere` call not settled yet. */
  settlePending(): void;
}

/** A brain under test: the services the tiles compile against, and the log the host methods write. */
interface Rig {
  services: ReturnType<typeof __test__createBrainServices>;
  log: string[];
  waits: AsyncHandle[];
  /** How many of `waits`, from the first, the test has settled. */
  settled: number;
  now: { think: number };
}

/** Fresh services whose `Context` has the methods `waitHere` and `mark`. */
function mkRig(): Rig {
  const services = __test__createBrainServices();
  const { types, functions } = services.runtime;
  const rig: Rig = { services, log: [], waits: [], settled: 0, now: { think: 0 } };
  types.addStructMethods(
    ContextTypeIds.Context,
    List.from([
      { name: "waitHere", params: List.empty(), returnTypeId: CoreTypeIds.Void, isAsync: true },
      {
        name: "mark",
        params: List.from([{ name: "n", typeId: CoreTypeIds.Number }]),
        returnTypeId: CoreTypeIds.Void,
        isAsync: false,
      },
    ])
  );
  const noSlots = { callSpec: { type: "bag" as const, items: [] }, argSlots: List.empty<never>() };
  functions.register(
    WAIT_HERE_FN_ID,
    "Context.waitHere",
    true,
    {
      exec: (_ctx: ExecutionContext, _args: ReadonlyList<Value>, handle: AsyncHandle) => {
        rig.log.push(`wait#${rig.waits.length}@${rig.now.think}`);
        rig.waits.push(handle);
      },
    },
    noSlots
  );
  functions.register(
    MARK_FN_ID,
    "Context.mark",
    false,
    {
      exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>) => {
        rig.log.push(`mark(${extractNumberValue(args.get(args.size() - 1))})@${rig.now.think}`);
        return VOID_VALUE;
      },
    },
    noSlots
  );
  return rig;
}

/** Compile `source` against the rig's services, register it, and return its tile. */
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
  return metadata.actionTile;
}

/** Start `brainDef`'s brain, after `prepare` when given, and run `script` over it; returns the log. */
function runBrain(
  rig: Rig,
  brainDef: BrainDef,
  script: (steps: Steps) => void,
  prepare?: (brain: ReturnType<BrainDef["compile"]>) => void
): string {
  const brain = brainDef.compile();
  brain.initialize();
  prepare?.(brain);
  brain.startup();
  const settle = (index: number) => {
    rig.log.push(`settle#${index}`);
    rig.waits[index]!.resolve(VOID_VALUE);
  };
  script({
    think: () => {
      rig.now.think += 1;
      brain.think(rig.now.think * 1000);
      rig.log.push("|");
    },
    settle,
    settlePending: () => {
      while (rig.settled < rig.waits.length) {
        settle(rig.settled);
        rig.settled += 1;
      }
    },
  });
  return rig.log.join(" ");
}

/** Append a page to `brainDef` and return it. */
function appendPage(brainDef: BrainDef): BrainPageDef {
  const appended = brainDef.appendNewPage();
  assert.ok(appended.success, "expected a page");
  return appended.value.page as BrainPageDef;
}

/** Run `script` over a brain whose one page holds `DO [source's actuator]`. */
function runActuator(source: string, script: (steps: Steps) => void): string {
  const rig = mkRig();
  const tile = compileTile(rig, source);
  const brainDef = new BrainDef(rig.services);
  const page = appendPage(brainDef);
  __test__appendTile((page.children().get(0) as BrainRuleDef).do(), tile as never);
  return runBrain(rig, brainDef, script);
}

describe("an async onExecute reads the clock of the think it runs in", () => {
  test("time and tick when the body starts, and time, tick and dt after its wait, are each think's", () => {
    const log = runActuator(CLOCK_READER, (s) => {
      s.think();
      s.think();
      s.think();
      s.think();
      s.settle(0);
      s.think();
    });
    assert.equal(log, "| mark(2000)@2 mark(2)@2 wait#0@2 | | | settle#0 mark(5000)@5 mark(5)@5 mark(1000)@5 |");
  });

  test("a body that waits until a time has passed ends on the think that time is reached", () => {
    // The body starts in think 2 at 2000, so its deadline is 4500. After each
    // think the test settles the wait taken in it, and the body resumes in the
    // next think. A body that read the clock of its dispatch think would wait
    // in every think and never mark.
    const log = runActuator(DEADLINE_WAITER, (s) => {
      for (let i = 0; i < 5; i++) {
        s.think();
        s.settlePending();
      }
    });
    assert.equal(log, "| wait#0@2 | settle#0 wait#1@3 | settle#1 wait#2@4 | settle#2 mark(5000)@5 |");
  });
});

describe("two bodies of one tile, resumed in the opposite order to their dispatch", () => {
  test("each body keeps its own count and reads its own rule's WHEN result", () => {
    // Rule A: WHEN level-a (1) DO [counter]. Rule B: WHEN level-b (2) DO
    // [counter]. Both dispatch in think 1 and start in think 2, A first, so
    // wait#0 is A's and wait#1 is B's; B is settled first. A mark is
    // 100 * the WHEN result + n: one count shared by the two call sites would
    // mark 202 when B starts, and a WHEN result read from the other rule would
    // change the hundreds.
    const rig = mkRig();
    const counter = compileTile(rig, COUNTER);
    const levelA = new BrainTileVariableDef(
      mkVariableTileId("context-level-a"),
      "level a",
      CoreTypeIds.Number,
      "context-level-a"
    );
    const levelB = new BrainTileVariableDef(
      mkVariableTileId("context-level-b"),
      "level b",
      CoreTypeIds.Number,
      "context-level-b"
    );
    const brainDef = new BrainDef(rig.services);
    const page = appendPage(brainDef);
    const ruleA = page.children().get(0) as BrainRuleDef;
    __test__appendTile(ruleA.when(), levelA as never);
    __test__appendTile(ruleA.do(), counter as never);
    const ruleB = page.appendNewRule();
    __test__appendTile(ruleB.when(), levelB as never);
    __test__appendTile(ruleB.do(), counter as never);

    const log = runBrain(
      rig,
      brainDef,
      (s) => {
        s.think();
        s.think();
        s.settle(1);
        s.think();
        s.settle(0);
        s.think();
      },
      (brain) => {
        brain.setVariable(levelA.varName, mkNumberValue(1));
        brain.setVariable(levelB.varName, mkNumberValue(2));
      }
    );
    assert.equal(log, "| mark(101)@2 wait#0@2 mark(201)@2 wait#1@2 | settle#1 mark(202)@3 | settle#0 mark(102)@4 |");
  });
});

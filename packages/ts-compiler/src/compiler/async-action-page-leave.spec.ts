/**
 * An `async onExecute` of a TypeScript actuator runs in a fiber of its own, and
 * leaving its page cancels that body with the rule that dispatched it: a body
 * dispatched and not yet started never starts, and a body waiting on a host
 * call does not resume when the host settles the call. A page hook reads the
 * clock of the think it runs in.
 *
 * `SLOW_ACTUATOR` keeps a module-level count `n`. Its body adds one, marks
 * `n`, awaits `ctx.waitHere()`, adds one and marks `n` again. Its
 * `onPageEntered` sets `n` to 100 and marks `100000 + ctx.time`; its
 * `onPageExited` marks `200000 + ctx.time`. `waitHere` is an asynchronous host
 * method whose handle the test settles; `mark` is a synchronous host method
 * that logs. `runActuator` builds page 0 as the one rule `DO [the actuator]`
 * and page 1 empty; the last test builds its own brain. Thinks run at 1000,
 * 2000, ...; `|` ends a think; `@k` is the think a line was logged in, and
 * `wait#i` and `settle#i` name the i-th `waitHere` call.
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

const SLOW_ACTUATOR = `
import { Actuator, type Context } from "wendoo";

let n = 0;

export default Actuator({
  name: "slow-act",
  async onExecute(ctx: Context): Promise<void> {
    n += 1;
    ctx.mark(n);
    await ctx.waitHere();
    n += 1;
    ctx.mark(n);
  },
  onPageEntered(ctx: Context): void {
    n = 100;
    ctx.mark(100000 + ctx.time);
  },
  onPageExited(ctx: Context): void {
    ctx.mark(200000 + ctx.time);
  },
});
`;

/** An actuator whose body leaves its own page between two marks. */
const LEAVING_ACTUATOR = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "leaving-act",
  async onExecute(ctx: Context): Promise<void> {
    ctx.mark(1);
    ctx.leavePage();
    ctx.mark(2);
    await ctx.waitHere();
    ctx.mark(3);
  },
});
`;

/** A signal that parks its rule on a host wait, then reads true. */
const SLOW_SIGNAL = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "slow-signal",
  async onExecute(ctx: Context): Promise<boolean> {
    await ctx.waitHere();
    return true;
  },
});
`;

/** An actuator that awaits a host wait, then marks the WHEN result it reads, or -1 when that is not a number. */
const WHEN_RESULT_READER = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "late-reader",
  consumesWhenResult: "boolean",
  async onExecute(ctx: Context): Promise<void> {
    await ctx.waitHere();
    const result = ctx.getWhenResult();
    ctx.mark(typeof result === "number" ? result : -1);
  },
});
`;

/** Host function ids of the `Context` methods the test registers. */
const WAIT_HERE_FN_ID = 6201;
const MARK_FN_ID = 6202;
const LEAVE_PAGE_FN_ID = 6203;

/** What a scenario does between thinks. */
interface Steps {
  think(): void;
  page(index: number): void;
  restart(): void;
  settle(index: number): void;
}

/** A brain under test: the services the tiles compile against, and the log the host methods write. */
interface Rig {
  services: ReturnType<typeof __test__createBrainServices>;
  log: string[];
  waits: AsyncHandle[];
  now: { think: number };
  leave: { run: () => void };
}

/** Fresh services whose `Context` has the methods `waitHere`, `mark` and `leavePage`. */
function mkRig(): Rig {
  const services = __test__createBrainServices();
  const { types, functions } = services.runtime;
  const rig: Rig = { services, log: [], waits: [], now: { think: 0 }, leave: { run: () => {} } };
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
      { name: "leavePage", params: List.empty(), returnTypeId: CoreTypeIds.Void, isAsync: false },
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
  functions.register(
    LEAVE_PAGE_FN_ID,
    "Context.leavePage",
    false,
    {
      exec: () => {
        rig.log.push(`leave@${rig.now.think}`);
        rig.leave.run();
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
  rig.leave.run = () => brain.requestPageChange(1);
  brain.startup();
  script({
    think: () => {
      rig.now.think += 1;
      brain.think(rig.now.think * 1000);
      rig.log.push("|");
    },
    page: (index) => {
      rig.log.push(`page->${index}`);
      brain.requestPageChange(index);
    },
    restart: () => {
      rig.log.push("restart");
      brain.requestPageRestart();
    },
    settle: (index) => {
      rig.log.push(`settle#${index}`);
      rig.waits[index]!.resolve(VOID_VALUE);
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

/** Run `script` over a brain whose page 0 holds `DO [source's actuator]` and whose page 1 is empty. */
function runActuator(source: string, script: (steps: Steps) => void): string {
  const rig = mkRig();
  const tile = compileTile(rig, source);
  const brainDef = new BrainDef(rig.services);
  const page0 = appendPage(brainDef);
  appendPage(brainDef);
  __test__appendTile((page0.children().get(0) as BrainRuleDef).do(), tile as never);
  return runBrain(rig, brainDef, script);
}

describe("leaving a page cancels the body of an async onExecute", () => {
  test("a body left alone runs to its end (control)", () => {
    const log = runActuator(SLOW_ACTUATOR, (s) => {
      s.think();
      s.think();
      s.settle(0);
      s.think();
    });
    assert.equal(log, "mark(100000)@0 | mark(101)@2 wait#0@2 | settle#0 mark(102)@3 |");
  });

  test("a body dispatched and not yet started never starts after a page change", () => {
    const log = runActuator(SLOW_ACTUATOR, (s) => {
      s.think();
      s.page(1);
      s.think();
      s.think();
    });
    assert.equal(log, "mark(100000)@0 | page->1 mark(202000)@2 | |");
  });

  test("a body waiting on a host call writes nothing after a page change, when the call settles", () => {
    const log = runActuator(SLOW_ACTUATOR, (s) => {
      s.think();
      s.think();
      s.page(1);
      s.think();
      s.settle(0);
      s.think();
    });
    assert.equal(log, "mark(100000)@0 | mark(101)@2 wait#0@2 | page->1 mark(203000)@3 | settle#0 |");
  });

  test("a body of a page left and entered again writes nothing over the entered hook's state", () => {
    // The entered hook of the second visit sets n to 100; the body of the
    // first visit, settled after it, would add one to that.
    const log = runActuator(SLOW_ACTUATOR, (s) => {
      s.think();
      s.think();
      s.page(1);
      s.think();
      s.page(0);
      s.think();
      s.think();
      s.settle(0);
      s.think();
    });
    assert.equal(
      log,
      "mark(100000)@0 | mark(101)@2 wait#0@2 | page->1 mark(203000)@3 | page->0 mark(104000)@4 | " +
        "mark(101)@5 wait#1@5 | settle#0 |"
    );
  });

  test("a body of a restarted page writes nothing beside the body the restart dispatches", () => {
    const log = runActuator(SLOW_ACTUATOR, (s) => {
      s.think();
      s.think();
      s.restart();
      s.think();
      s.think();
      s.settle(0);
      s.think();
    });
    assert.equal(log, "mark(100000)@0 | mark(101)@2 wait#0@2 | restart | mark(102)@4 wait#1@4 | settle#0 |");
  });

  test("a body that leaves its own page stops at that call", () => {
    const log = runActuator(LEAVING_ACTUATOR, (s) => {
      s.think();
      s.think();
      s.think();
    });
    assert.equal(log, "| mark(1)@2 leave@2 | |");
  });

  test("a body of a restarted page reads no WHEN result of the rule fired again", () => {
    // Parent: WHEN level (77). Child: WHEN [slow-signal] DO [late-reader].
    // wait#0 is the signal's, settled; wait#1 is the reader's, pending at the
    // restart. The restart re-fires the child, which parks on its signal
    // (wait#2) between its WHEN_START and its gate, holding no WHEN result of
    // its own; a reader body of the first firing resuming on settle#1 would read
    // the parent's 77.
    const rig = mkRig();
    const signal = compileTile(rig, SLOW_SIGNAL);
    const reader = compileTile(rig, WHEN_RESULT_READER);
    const level = new BrainTileVariableDef(
      mkVariableTileId("page-leave-level"),
      "level",
      CoreTypeIds.Number,
      "page-leave-level"
    );
    const brainDef = new BrainDef(rig.services);
    const page0 = appendPage(brainDef);
    const parent = page0.children().get(0) as BrainRuleDef;
    __test__appendTile(parent.when(), level as never);
    const child = parent.appendNewRule() as BrainRuleDef;
    __test__appendTile(child.when(), signal as never);
    __test__appendTile(child.do(), reader as never);

    const log = runBrain(
      rig,
      brainDef,
      (s) => {
        s.think();
        s.think();
        s.settle(0);
        s.think();
        s.think();
        s.think();
        s.restart();
        s.think();
        s.think();
        s.settle(1);
        s.think();
      },
      (brain) => brain.setVariable(level.varName, mkNumberValue(77))
    );
    assert.equal(log, "| wait#0@2 | settle#0 | | wait#1@5 | restart | wait#2@7 | settle#1 |");
  });
});

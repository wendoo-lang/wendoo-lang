/**
 * How often a root rule fires when its child rule runs a TypeScript actuator.
 *
 * The brain is one page with one root rule, `DO [move]`, and one child rule
 * under it, `DO [the actuator under test]`; neither has a WHEN side. `move` is
 * a synchronous host actuator that logs `move`. `ctx.blip()` is a synchronous
 * host method that logs `blip`. `ctx.hum()` is an asynchronous host method that
 * logs `hum` and never settles its handle. A root rule fires again only when no fiber of
 * its child rules is still live ("Rule respawn" in
 * `docs/specs/contracts/vm-contract.md`), so an actuator that keeps the child
 * rule's fiber alive past the end of a think shows as a think without `move`.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices, __test__liveHandleCount } from "@wendoo/core/brain/__test__";
import { BrainDef, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileActuatorDef } from "@wendoo/core/brain/tiles";
import {
  type ActionDescriptor,
  ContextTypeIds,
  CoreTypeIds,
  mkCallDef,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";
import { registerUserTile } from "../runtime/registration-bridge.js";
import { buildUserTileMetadata } from "../runtime/user-tile-metadata.js";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { buildAmbientDeclarations } from "./ambient.js";
import { compileUserTile } from "./compile.js";

/** Registry ids: the host functions of `ctx.blip` and `ctx.hum`, and the host function and host action of `move`. */
const BLIP_FN_ID = 6241;
const HUM_FN_ID = 6244;
const MOVE_FN_ID = 6242;
const MOVE_ACTION_ID = 6243;

/** How many thinks each test runs. */
const THINKS = 9;

/** Makes a synchronous host call from a plain `onExecute`. */
const PLAIN_SYNC_CALL = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "plain-blip",
  onExecute(ctx: Context): void {
    ctx.blip();
  },
});
`;

/** Starts an asynchronous host call from a plain `onExecute`, which does not wait for it. */
const PLAIN_ASYNC_CALL = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "plain-hum",
  onExecute(ctx: Context): void {
    ctx.hum();
  },
});
`;

/** Awaits an asynchronous host call in an `async onExecute`. */
const AWAITED_CALL = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "awaited-hum",
  async onExecute(ctx: Context): Promise<void> {
    await ctx.hum();
  },
});
`;

/** Register the host methods `ctx.blip` and `ctx.hum`, which log their names. */
function registerMethods(services: BrainServices, log: string[]): void {
  const { types, functions } = services.runtime;
  types.addStructMethods(
    ContextTypeIds.Context,
    List.from([
      { name: "blip", params: List.empty(), returnTypeId: CoreTypeIds.Void, isAsync: false },
      { name: "hum", params: List.empty(), returnTypeId: CoreTypeIds.Void, isAsync: true },
    ])
  );
  const start = (): void => {
    log.push("hum");
  };
  functions.register(HUM_FN_ID, "Context.hum", true, { exec: start }, mkCallDef({ type: "bag", items: [] }));
  const exec = (): Value => {
    log.push("blip");
    return VOID_VALUE;
  };
  functions.register(BLIP_FN_ID, "Context.blip", false, { exec }, mkCallDef({ type: "bag", items: [] }));
}

/** Register the host actuator `move`, which logs `move`, and return its tile. */
function registerMove(services: BrainServices, log: string[]): BrainTileActuatorDef {
  const callDef = mkCallDef({ type: "bag", items: [] });
  const descriptor: ActionDescriptor = { key: "move", kind: "actuator", callDef, isAsync: false };
  const execSync = (): Value => {
    log.push("move");
    return VOID_VALUE;
  };
  services.runtime.functions.register(MOVE_FN_ID, descriptor.key, false, { exec: execSync }, callDef);
  services.runtime.actions.register({ binding: "host", id: MOVE_ACTION_ID, descriptor, execSync });
  const tile = new BrainTileActuatorDef(descriptor.key, descriptor);
  services.edit.tiles.registerTileDef(tile);
  return tile;
}

/** Compile `source` against `services`, register it, and return its tile. */
function compileTile(services: BrainServices, source: string) {
  const types = services.runtime.types;
  const compiled = compileUserTile(source, {
    projectNamespace: TEST_PROJECT_NAMESPACE,
    ambientFiles: [{ path: "ambient.d.ts", content: buildAmbientDeclarations(types) }],
    services,
  });
  assert.ok(compiled.program, `diagnostics: ${JSON.stringify(compiled.diagnostics)}`);
  registerUserTile(compiled.program, services);
  const metadata = buildUserTileMetadata(compiled.program, (name) => types.resolveByName(name));
  assert.ok(metadata, "expected tile metadata");
  return metadata.actionTile;
}

/**
 * Run the brain of the file header, with `source`'s actuator in the child rule,
 * for {@link THINKS} thinks. Returns one string per think, what the host logged
 * in it, in order, separated by spaces; and how many handles the brain holds at
 * the end.
 */
function runInChildRule(source: string): { thinks: string[]; handles: number } {
  const log: string[] = [];
  const services = __test__createBrainServices();
  registerMethods(services, log);
  const move = registerMove(services, log);
  const underTest = compileTile(services, source);

  const brainDef = new BrainDef(services);
  const appended = brainDef.appendNewPage();
  assert.ok(appended.success, "expected a page");
  const root = (appended.value.page as BrainPageDef).children().get(0) as BrainRuleDef;
  __test__appendTile(root.do(), move as never);
  const child = root.appendNewRule() as BrainRuleDef;
  __test__appendTile(child.do(), underTest as never);

  const brain = brainDef.compile();
  brain.initialize();
  brain.startup();
  const thinks: string[] = [];
  for (let i = 1; i <= THINKS; i++) {
    brain.think(i * 1000);
    thinks.push(log.splice(0).join(" "));
  }
  return { thinks, handles: __test__liveHandleCount(brain) };
}

describe("a root rule whose child rule runs a TypeScript actuator", () => {
  test("fires on every think when the actuator is plain and calls a synchronous host method", () => {
    // The body runs as a frame of the child rule's own fiber, and that fiber
    // drains to its end inside the root rule's think.
    assert.deepEqual(runInChildRule(PLAIN_SYNC_CALL).thinks, Array(THINKS).fill("move blip"));
  });

  test("fires on every think when the actuator is plain and starts an asynchronous host method, and keeps no handle", () => {
    assert.deepEqual(runInChildRule(PLAIN_ASYNC_CALL), { thinks: Array(THINKS).fill("move hum"), handles: 0 });
  });

  test("fires once when the actuator awaits a host method that never settles, and keeps its handles", () => {
    const { thinks, handles } = runInChildRule(AWAITED_CALL);
    assert.deepEqual(
      thinks.filter((logged) => logged.includes("move")),
      thinks.slice(0, 1)
    );
    assert.ok(handles > 0, "the pending call holds a handle");
  });
});

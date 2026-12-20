/**
 * `ctx.getWhenResult()` in a compiled sensor on the WHEN side of a child rule
 * reads the parent rule's WHEN result of the firing that spawned the child.
 * The parent's WHEN side is a number variable the test sets before each think;
 * the child's DO side, running the same sensor, reads the child's own WHEN
 * result, which is what the WHEN-side read returned, and assigns it to a
 * variable the test reads after each think.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { mkVariableTileId } from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainDef, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileOperatorDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import { CoreTypeIds, extractNumberValue, mkNumberValue } from "@wendoo/core/runtime";
import { registerUserTile } from "../runtime/registration-bridge.js";
import { buildUserTileMetadata } from "../runtime/user-tile-metadata.js";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { compileUserTile } from "./compile.js";

const WHEN_RESULT_SENSOR = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "when-side-reader",
  consumesWhenResult: "number",
  onExecute(ctx: Context): number {
    const result = ctx.getWhenResult();
    return typeof result === "number" ? result : -1;
  },
});
`;

const ASYNC_WHEN_RESULT_SENSOR = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "when-side-reader-async",
  consumesWhenResult: "number",
  async onExecute(ctx: Context): Promise<number> {
    const result = ctx.getWhenResult();
    return typeof result === "number" ? result : -1;
  },
});
`;

/**
 * Compile `source`, place its sensor on the WHEN and DO sides of a child of a
 * rule whose WHEN side is the variable `level`, and run one think per entry of
 * `levels` with `level` set to it. Returns `seen` after each think.
 */
function runChildReader(source: string, levels: readonly number[]): (number | undefined)[] {
  const services = __test__createBrainServices();
  const compiled = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
  assert.deepEqual(compiled.diagnostics, [], `diagnostics: ${JSON.stringify(compiled.diagnostics)}`);
  assert.ok(compiled.program, "expected a compiled program");
  registerUserTile(compiled.program, services);
  const metadata = buildUserTileMetadata(compiled.program, (name) => services.runtime.types.resolveByName(name));
  assert.ok(metadata, "expected tile metadata");
  const reader = metadata.actionTile;

  const numVar = (name: string) =>
    new BrainTileVariableDef(mkVariableTileId(`when-side-${name}`), name, CoreTypeIds.Number, `when-side-${name}`);
  const level = numVar("level");
  const seen = numVar("seen");

  // Parent: WHEN level. Child: WHEN reader, DO seen = reader.
  const brainDef = new BrainDef(services);
  const pageResult = brainDef.appendNewPage();
  assert.ok(pageResult.success);
  const parent = (pageResult.value!.page as BrainPageDef).children().get(0)! as BrainRuleDef;
  __test__appendTile(parent.when(), level as never);
  const child = parent.appendNewRule() as BrainRuleDef;
  __test__appendTile(child.when(), reader as never);
  for (const tile of [seen, new BrainTileOperatorDef("assign", {}, services), reader]) {
    __test__appendTile(child.do(), tile as never);
  }

  const brain = brainDef.compile();
  brain.initialize();
  brain.startup();
  return levels.map((value, think) => {
    brain.setVariable(level.varName, mkNumberValue(value));
    brain.think(16 * (think + 1));
    const v = brain.getVariable(seen.varName);
    return v === undefined ? undefined : extractNumberValue(v);
  });
}

test("a compiled sensor on a child rule's WHEN side reads the parent's WHEN result of each think", () => {
  assert.deepEqual(runChildReader(WHEN_RESULT_SENSOR, [5, 7, 9]), [5, 7, 9]);
});

test("an async compiled sensor on a child rule's WHEN side reads the parent's WHEN result of the firing that spawned the child", () => {
  // The body runs in a fiber of its own, so each read of the sensor parks the
  // child until a later think, and the root does not respawn while the child
  // is live. The child spawned on think 1 assigns 5 on think 5; the root fires
  // again on think 6, when `level` is 15, and that child assigns 15 on think
  // 10. A read of the child's own WHEN result of its first evaluation would
  // give 5 there.
  assert.deepEqual(
    runChildReader(ASYNC_WHEN_RESULT_SENSOR, [5, 7, 9, 11, 13, 15, 17, 19, 21, 23]),
    [0, 0, 0, 0, 5, 5, 5, 5, 5, 15]
  );
});

/**
 * Corpus case `async-function-fault-frees-handle`. A rule whose asynchronous
 * host function raises on every think, beside a rule that needs a handle each
 * time it runs:
 *
 * ```
 * DO [emit 1 defer fault 2]
 * DO [defer echo 3 ticks 1]
 * ```
 *
 * `defer fault` compiles to a host-function dispatch and an await. The
 * dispatch allocates a handle and calls the host function, which raises before
 * it returns: the fiber faults with `ScriptError` and the handle is freed. The
 * rule respawns and faults again on every think of a schedule longer than the
 * profile's `maxHandles`, and the sibling rule's `defer echo` finds a free
 * handle every time it dispatches: on every odd think, since its handle settles
 * one tick after the dispatch and its rule completes and respawns on the think
 * after that. The twin case `async-action-fault-frees-handle` holds the same
 * fact for a host action whose body raises.
 *
 * A VM that kept the handle of each raising dispatch would fill its table
 * within `maxHandles` faults; from then on both dispatches would park on a full
 * table, the raising rule would stop faulting and the sibling would stop
 * dispatching.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { ErrorCode, Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, newBrain, numberLiteral } from "../authoring";
import { assertCaseIsStable, assertCompiledOps, mintCase, traceEventsByTick } from "../mint";
import { CONFORMANCE_SCHEDULER_CONFIG, ConformanceHostActions, ConformanceOperators } from "../profile";

const CASE_ID = "async-function-fault-frees-handle";

/** Ticks between the sibling's `defer echo` and its handle resolving. */
const DEFER_TICKS = 1;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  appendDo(firstRule, tiles.emit, literal(1), tiles.deferFault, literal(2));

  const sibling = page.appendNewRule()!;
  appendDo(sibling, tiles.deferEcho, literal(3), tiles.ticks, literal(DEFER_TICKS));

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_CALL_ASYNC, a: ConformanceOperators.DeferFault.fnId },
    { op: Op.HOST_ACTION_CALL_ASYNC, a: ConformanceHostActions.DeferEcho.actionId },
  ]);

  const thinks = minted.entry.schedule.length;
  assert.ok(thinks > CONFORMANCE_SCHEDULER_CONFIG.maxHandles, "the schedule runs past the handle cap");

  const faultSuffix = ` ${ErrorCode.ScriptError.toString(16)}`;
  const dispatchPrefix = `action ${ConformanceHostActions.DeferEcho.actionId.toString(16)} `;
  for (const variant of minted.variants) {
    const byTick = traceEventsByTick(variant.trace);
    assert.equal(byTick.length, thinks);
    for (const [index, lines] of byTick.entries()) {
      const think = index + 1;
      const faults = lines.filter((line) => line.startsWith("fault "));
      assert.equal(faults.length, 1, `the raising rule faults on think ${think}`);
      assert.ok(faults[0]!.endsWith(faultSuffix), "a raising host function faults with ScriptError");
      const dispatches = lines.filter((line) => line.startsWith(dispatchPrefix) && line.endsWith(" async"));
      assert.equal(
        dispatches.length,
        think % 2 === 1 ? 1 : 0,
        `the sibling dispatches on think ${think} exactly when its cycle has it dispatch: odd thinks only`
      );
      assert.equal(lines.length, faults.length + dispatches.length, "nothing else lands in the trace");
    }
  }
});

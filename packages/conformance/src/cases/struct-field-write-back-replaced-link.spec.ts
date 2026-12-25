/**
 * Corpus case `struct-field-write-back-replaced-link`. A field assignment
 * through a plain struct's field, whose assigned value comes from a sensor that
 * puts another struct into that field of the object the variable holds:
 *
 * ```
 * DO [loop = ring]
 *   DO [loop.next.x = replace next loop]
 *     DO [emit loop.next.x]
 *     DO [emit loop.x]
 * ```
 *
 * `loop.next` holds `loop` itself when the chain is read. The value evaluates
 * next: `replace next` puts a new `Ring`, whose `x` is 9.5, into `loop.next`,
 * and reads 4.75. The store of `x` goes into the struct the chain read, so
 * `loop.x` reads 4.75. `Ring` registers no field setter, so the write-back of
 * the link stores nothing, and `loop.next.x` reads the 9.5 of the struct the
 * sensor put there; a write-back that stored the link would put `loop` back
 * into its own `next`, and the read would give 4.75. `replace next` has a
 * bytecode body, whose `tile` line shows its argument as the body left it.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreOpId } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, newBrain, operatorTile, ringVariable } from "../authoring";
import {
  assertCaseIsStable,
  compiledStructOps,
  eventKinds,
  mintCase,
  numberToken,
  traceEventsByTick,
  traceLines,
} from "../mint";
import { CONFORMANCE_REPLACE_NEXT, ConformanceHostActions } from "../profile";

const CASE_ID = "struct-field-write-back-replaced-link";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const assign = () => operatorTile(environment, CoreOpId.Assign);

  const loop = ringVariable(brainDef, "loop");
  appendDo(firstRule, loop, assign(), tiles.ring);

  const write = firstRule.appendNewRule()!;
  appendDo(write, loop, tiles.ringNext, tiles.ringX, assign(), tiles.replaceNext, loop);

  appendDo(write.appendNewRule()!, tiles.emit, loop, tiles.ringNext, tiles.ringX);
  appendDo(write.appendNewRule()!, tiles.emit, loop, tiles.ringX);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  // No type with a field setter declares `next`, so the read of the first `emit` follows the store of `x`.
  assert.deepEqual(compiledStructOps(minted.program).slice(0, 5), ["get next", "copy", "set x", "get next", "get x"]);

  const readEvent = `action ${ConformanceHostActions.Ring.actionId.toString(16)}`;
  const replaceEvent = "tile 0";
  const emitEvent = `action ${ConformanceHostActions.Emit.actionId.toString(16)}`;

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    assert.deepEqual(traceEventsByTick(variant.trace).map(eventKinds), [
      [readEvent, replaceEvent, emitEvent, emitEvent],
    ]);

    const { x, result } = CONFORMANCE_REPLACE_NEXT;
    const [readNextX, readX] = traceLines(variant.trace, `${emitEvent} `);
    assert.ok(
      readNextX?.endsWith(` args 1 ${numberToken(x, variant.precision)} result void`),
      `the field holds the struct the sensor put there: ${readNextX}`
    );
    assert.ok(
      readX?.endsWith(` args 1 ${numberToken(result, variant.precision)} result void`),
      `the struct the chain read has the stored value: ${readX}`
    );
  }
});

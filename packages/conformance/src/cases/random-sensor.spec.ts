/**
 * Corpus case `random-sensor`. One call site of the core `random number`
 * sensor, read inline as the argument of `emit` on every think:
 *
 * ```
 * WHEN []  DO [emit [random number]]
 * ```
 *
 * The trace pins that each read returns the next number of the run's random
 * stream at the profile's precision: the profile's declared draw list in
 * order, starting over from its first draw once the last has been read. The
 * case runs more thinks than the list holds draws, so the reads wrap.
 *
 * Every draw but the last is exactly representable at both precisions, so it
 * reads as itself at either. The last, `1 - 2^-26`, lies between the largest
 * f32 number below 1 (`1 - 2^-24`) and 1, nearer to 1, so it rounds to 1 at
 * f32; a reading is always less than 1, so the sensor reads it there as
 * `1 - 2^-24`. At f64 it reads as itself.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { type NumberPrecision, Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, coreRandomTile, newBrain } from "../authoring";
import { assertCaseIsStable, assertCompiledOps, mintCase, numberToken, traceEventsByTick } from "../mint";
import { CONFORMANCE_RANDOM_DRAWS, ConformanceHostActions } from "../profile";

const CASE_ID = "random-sensor";

/** The largest f32 number below 1, the reading of a draw that rounds to 1 at f32. */
const F32_LARGEST_BELOW_ONE = 1 - 2 ** -24;

/** The number the sensor reads for `draw` at `precision`. */
function readingOf(draw: number, precision: NumberPrecision): number {
  return precision === "f32" && Math.fround(draw) === 1 ? F32_LARGEST_BELOW_ONE : draw;
}

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  appendDo(firstRule, tiles.emit, coreRandomTile(environment));
  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Random.actionId },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.Emit.actionId },
  ]);

  const thinks = minted.entry.schedule.length;
  assert.ok(thinks > CONFORMANCE_RANDOM_DRAWS.length, "the reads run past the end of the draw list");
  const randomEvent = `action ${CoreHostActions.Random.actionId.toString(16)} `;
  const emitEvent = `action ${ConformanceHostActions.Emit.actionId.toString(16)} `;
  for (const variant of minted.variants) {
    const ticks = traceEventsByTick(variant.trace);
    assert.equal(ticks.length, thinks);
    for (const [index, lines] of ticks.entries()) {
      const reading = readingOf(CONFORMANCE_RANDOM_DRAWS[index % CONFORMANCE_RANDOM_DRAWS.length], variant.precision);
      const draw = numberToken(reading, variant.precision);
      const reads = lines.filter((line) => line.startsWith(randomEvent));
      const emits = lines.filter((line) => line.startsWith(emitEvent));
      assert.equal(reads.length, 1, `think ${index + 1} reads the sensor once`);
      assert.ok(reads[0].endsWith(`args 0 result ${draw}`), `think ${index + 1} reads ${draw}`);
      assert.equal(emits.length, 1, `think ${index + 1} emits once`);
      assert.ok(emits[0].endsWith(`args 1 ${draw} result void`), `think ${index + 1} emits ${draw}`);
      assert.ok(lines.every((line) => !line.startsWith("fault ")));
    }
  }
});

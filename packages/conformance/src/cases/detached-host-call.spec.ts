/**
 * Corpus case `detached-host-call`. Rules that fill the handle table, above two
 * rules that each place one bytecode-bound action, which starts an asynchronous
 * host function and keeps no handle:
 *
 * ```
 * page 1: DO [defer echo 1 ticks 3]
 *         ... one rule per value, maxHandles of them
 *         DO [detached tile]
 *         DO [detached tile]
 * ```
 *
 * The first rules dispatch on think 1 and take every handle of the profile's
 * `maxHandles`. Their handles settle before think 4, the rules finish on it,
 * and they dispatch again on think 5. So the table is at its cap when the last
 * two rules run on thinks 1, 2, 3 and 5.
 *
 * `detached tile` is synchronous. Its body first emits what `finished starts`
 * returns, then calls `start` by `HOST_CALL_DETACHED` twice, with the value 5
 * and with the value 6. A call of `start` counts itself at its call site, and
 * one think later reads its argument and records it with that count. Three
 * things land in the trace:
 *
 * - The finished starts. On think n the first placement emits the four calls of
 *   think n - 1, as 5 and 6 from each placement, every one with the count n - 1;
 *   nothing has finished since when the second placement runs, so it emits an
 *   empty list. A call that waited for a free handle would finish late. A count
 *   shared by the two placements, as binding the bare operand `c` inside the body
 *   gives, would reach 2 on think 1.
 * - The value 9 after each call. The body pushes 9 under the argument, and emits
 *   the top of the stack after the call. A value pushed by the opcode would be
 *   emitted in its place.
 * - The argument itself. The body writes 8 into the stack slot the argument left
 *   before `start` reads it, so an argument list that is a view of the stack
 *   would no longer hold 5 and 6.
 *
 * `start` settles the handle it was given when its work is done. A settle that
 * reached a handle of the table would resume one of the waiting rules early, and
 * that rule would dispatch before think 5. A VM without the opcode faults in the
 * body at the first call of `start`, on every think.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, newBrain, numberLiteral } from "../authoring";
import { actionCallsBySite, assertCaseIsStable, assertCompiledOps, mintCase, numberToken, traceLines } from "../mint";
import {
  CONFORMANCE_DETACHED_TILE_BODY,
  CONFORMANCE_SCHEDULER_CONFIG,
  ConformanceHostActions,
  ConformanceHostFunctions,
} from "../profile";

const CASE_ID = "detached-host-call";

/** Ticks between each `defer echo` dispatch and its handle resolving. */
const DEFER_TICKS = 3;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  for (let index = 0; index < CONFORMANCE_SCHEDULER_CONFIG.maxHandles; index++) {
    appendDo(
      index === 0 ? firstRule : page.appendNewRule()!,
      tiles.deferEcho,
      numberLiteral(environment, brainDef, index + 1),
      tiles.ticks,
      numberLiteral(environment, brainDef, DEFER_TICKS)
    );
  }
  appendDo(page.appendNewRule()!, tiles.detachedTile);
  appendDo(page.appendNewRule()!, tiles.detachedTile);
  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.ACTION_CALL },
    { op: Op.HOST_CALL_DETACHED, a: ConformanceHostFunctions.Start.fnId },
  ]);

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);

    const number = (value: number) => numberToken(value, variant.precision);
    const emits = [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].map((calls) =>
      calls.map((call) => call.args)
    );
    const { starts, below } = CONFORMANCE_DETACHED_TILE_BODY;
    const thinks = [1, 2, 3, 4, 5];
    const nothingFinished = "list 0";
    // Both placements' calls of the think before, each a value and its count.
    const finishedBy = (think: number) =>
      think === 1
        ? nothingFinished
        : ["list 8", ...[...starts, ...starts].flatMap((value) => [number(value), number(think - 1)])].join(" ");
    const belowEachThink = thinks.map(() => number(below));
    assert.deepEqual(
      emits,
      [
        thinks.map(finishedBy),
        belowEachThink,
        belowEachThink,
        thinks.map(() => nothingFinished),
        belowEachThink,
        belowEachThink,
      ],
      "for each placement: the finished starts, then the value under the argument after each call"
    );

    const waits = [...actionCallsBySite(variant.trace, ConformanceHostActions.DeferEcho.actionId).values()];
    assert.deepEqual(
      waits.map((calls) => calls.map((call) => call.think)),
      Array.from({ length: CONFORMANCE_SCHEDULER_CONFIG.maxHandles }, () => [1, 5]),
      "each waiting rule dispatches again only after its own handle settled"
    );
  }
});

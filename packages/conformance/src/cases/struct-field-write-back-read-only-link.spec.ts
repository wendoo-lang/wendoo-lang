/**
 * Corpus case `struct-field-write-back-read-only-link`. A field assignment
 * through a chain of three field reads whose first link is a read-only field
 * of the object the variable holds:
 *
 * ```
 * DO [rig = mounted rig]
 *   DO [rig.anchor.at.y = -6.5]
 *     DO [emit rig.anchor.at.y]
 *     DO [emit rig.anchor.at.x]
 *   DO [spot = waypoint]
 * ```
 *
 * `mounted rig` is declared to read a `Rig`, whose `anchor` a rule may write
 * through, and gives a `Mount`, which declares `anchor` read-only and whose
 * field getter reads it as a fresh `Anchor` value over the world's one anchor
 * host object. The assignment stores `y` into the `Point` snapshot of the
 * anchor's `at`, then stores each link back innermost first, behind an
 * `INSTANCE_OF` test of the object the link was read from. The snapshot goes to
 * the host object through the field setter of `Anchor`. For the anchor, the
 * object is a `Mount`, the one type that has a field setter and declares
 * `anchor`, so the test is true. Its field is read-only and the value is an
 * `Anchor`, a host object the field holds by reference, so a second test
 * branches past the store.
 *
 * The field setter of `Mount` rejects every store, so a store of the anchor
 * faults the fiber before either `emit` runs. Each read of the chain takes a
 * fresh value over the host object, so the emitted `y` is the one the store
 * left there, and the emitted `x` the one the object started with. The `spot`
 * rule keeps the `Point` type in the program's type table, which a VM building
 * the snapshot from that table needs.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreOpId } from "@wendoo/core/runtime";
import {
  appendDo,
  conformanceTiles,
  newBrain,
  numberLiteral,
  operatorTile,
  pointVariable,
  rigVariable,
} from "../authoring";
import {
  assertCaseIsStable,
  compiledStructOps,
  eventKinds,
  mintCase,
  numberToken,
  traceEventsByTick,
  traceLines,
} from "../mint";
import {
  CONFORMANCE_ANCHOR_READING,
  CONFORMANCE_ANCHOR_TYPE_ID,
  CONFORMANCE_MOUNT_TYPE_ID,
  ConformanceHostActions,
} from "../profile";

const CASE_ID = "struct-field-write-back-read-only-link";

/** Value the case writes through the snapshot's `y` field; exactly representable at f32. */
const WRITTEN_Y = -6.5;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const assign = () => operatorTile(environment, CoreOpId.Assign);

  const rig = rigVariable(brainDef, "rig");
  appendDo(firstRule, rig, assign(), tiles.mountedRig);

  const write = firstRule.appendNewRule()!;
  appendDo(
    write,
    rig,
    tiles.rigAnchor,
    tiles.anchorAt,
    tiles.pointY,
    assign(),
    numberLiteral(environment, brainDef, WRITTEN_Y)
  );

  appendDo(write.appendNewRule()!, tiles.emit, rig, tiles.rigAnchor, tiles.anchorAt, tiles.pointY);
  appendDo(write.appendNewRule()!, tiles.emit, rig, tiles.rigAnchor, tiles.anchorAt, tiles.pointX);

  const carryPoint = firstRule.appendNewRule()!;
  appendDo(carryPoint, pointVariable(brainDef, "spot"), assign(), tiles.pointWaypoint);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  // The test for an `Anchor` value stands between the test for a `Mount` and the store it guards.
  const structOps = compiledStructOps(minted.program);
  const cascade = [
    "get anchor",
    "get at",
    "copy",
    "set y",
    `is ${CONFORMANCE_ANCHOR_TYPE_ID}`,
    "set at",
    `is ${CONFORMANCE_MOUNT_TYPE_ID}`,
    `is ${CONFORMANCE_ANCHOR_TYPE_ID}`,
    "set anchor",
  ];
  assert.ok(
    structOps.join(" ").includes(cascade.join(" ")),
    `the chain reads down, stores, then writes back innermost first: ${structOps.join(", ")}`
  );

  const readEvent = `action ${ConformanceHostActions.MountedRig.actionId.toString(16)}`;
  const emitEvent = `action ${ConformanceHostActions.Emit.actionId.toString(16)}`;
  const perThink = [readEvent, emitEvent, emitEvent];

  for (const variant of minted.variants) {
    assert.deepEqual(traceLines(variant.trace, "fault "), []);
    assert.deepEqual(traceEventsByTick(variant.trace).map(eventKinds), [perThink, perThink, perThink, perThink]);

    const writtenY = numberToken(WRITTEN_Y, variant.precision);
    const keptX = numberToken(CONFORMANCE_ANCHOR_READING.x, variant.precision);
    const emits = traceLines(variant.trace, `${emitEvent} `);
    for (const [index, line] of emits.entries()) {
      const token = index % 2 === 0 ? writtenY : keptX;
      assert.ok(line.endsWith(`args 1 ${token} result void`), `unexpected emit line: ${line}`);
    }
  }
});

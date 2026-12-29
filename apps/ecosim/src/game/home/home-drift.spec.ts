/**
 * The creatures of the home screen drift for as long as the page stands open,
 * so nothing that goes wrong slowly may go wrong at all: over a long run no two
 * bodies touch, none leaves its area, and none gets stuck. A run follows from
 * its area and its seed alone, so each case here is one fixed run.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { actorBodyRadius } from "@/brain/archetypes";
import { type Area, type Drifter, HomeDrift } from "./home-drift";

/** Areas as the page gives them, in world pixels: beside the text on three widths of screen, over it on two, and beside it on two phones held sideways. */
const BESIDE_THE_TEXT: readonly Area[] = [
  { left: 480, top: 260, width: 218, height: 330 },
  { left: 540, top: 260, width: 330, height: 250 },
  { left: 500, top: 280, width: 520, height: 208 },
];
const ON_A_PHONE: Area = { left: 387, top: 299, width: 250, height: 170 };
const ON_A_TABLET: Area = { left: 262, top: 294, width: 500, height: 180 };
const ON_PHONES_HELD_SIDEWAYS: readonly Area[] = [
  { left: 598, top: 299, width: 75, height: 171 },
  { left: 619, top: 299, width: 115, height: 171 },
];
const AREAS = [...BESIDE_THE_TEXT, ON_A_PHONE, ON_A_TABLET, ...ON_PHONES_HELD_SIDEWAYS];

const FRAME = 1 / 30;

function assertInsideAndApart({ left, top, width, height }: Area, drifters: readonly Drifter[], when: string): void {
  for (const [index, { archetype, x, y }] of drifters.entries()) {
    const radius = actorBodyRadius(archetype);
    const room = Math.min(x - left, left + width - x, y - top, top + height - y) - radius;
    assert.ok(room >= 0, `${archetype} ${index} is ${-room} out of the area ${when}`);
    for (const other of drifters.slice(index + 1)) {
      const gap = Math.hypot(x - other.x, y - other.y) - radius - actorBodyRadius(other.archetype);
      assert.ok(gap > 0, `${archetype} ${index} touches a ${other.archetype} ${when}`);
    }
  }
}

describe("the drift of the home screen's creatures", () => {
  for (const area of AREAS) {
    for (const seed of [1, 8]) {
      test(`stays inside and apart in ${area.width} by ${area.height} from seed ${seed}`, () => {
        const drift = new HomeDrift(area, seed);
        const paths = drift.drifters.map(() => 0);
        assertInsideAndApart(area, drift.drifters, "at the start");
        for (let frame = 1; frame <= 10 * 60 * 30; frame++) {
          const before = drift.drifters.map(({ x, y }) => ({ x, y }));
          drift.advance(FRAME);
          assertInsideAndApart(area, drift.drifters, `after ${frame} frames`);
          for (const [index, { x, y }] of drift.drifters.entries()) {
            paths[index]! += Math.hypot(x - before[index]!.x, y - before[index]!.y);
          }
        }
        for (const [index, path] of paths.entries()) assert.ok(path > 100, `creature ${index} went only ${path}`);
      });
    }
  }

  test("stands still over a step of no time, which a paused world is drawn again with", () => {
    const drift = new HomeDrift(ON_A_PHONE, 1);
    for (let frame = 0; frame < 300; frame++) drift.advance(FRAME);
    const before = drift.drifters.map((drifter) => ({ ...drifter }));
    drift.advance(0);
    for (const [index, { x, y, heading }] of drift.drifters.entries()) {
      const was = before[index]!;
      const change = Math.hypot(x - was.x, y - was.y, heading - was.heading);
      assert.ok(change < 1e-3, `creature ${index} changed by ${change}`);
    }
  });

  test("keeps the same creatures inside and apart as its area changes size and place", () => {
    const [first, ...others] = BESIDE_THE_TEXT;
    const drift = new HomeDrift(first!, 1);
    const creatures = [...drift.drifters];
    for (const area of [...others, first!]) {
      assert.equal(drift.moveInto(area), true);
      assertInsideAndApart(area, drift.drifters, `once in ${area.width} by ${area.height}`);
      for (const [index, creature] of drift.drifters.entries()) assert.equal(creature, creatures[index]);
      for (let frame = 0; frame < 300; frame++) drift.advance(FRAME);
    }
  });

  test("leaves an area too small for its creatures to a new drift", () => {
    const [area] = BESIDE_THE_TEXT;
    const drift = new HomeDrift(area!, 1);
    const before = drift.drifters.map((drifter) => ({ ...drifter }));
    assert.equal(drift.moveInto(ON_A_PHONE), false);
    assert.deepEqual(drift.drifters, before);
    assert.ok(new HomeDrift(ON_A_PHONE, 1).drifters.length < before.length);
  });
});

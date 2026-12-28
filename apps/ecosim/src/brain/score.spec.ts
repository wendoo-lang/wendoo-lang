/**
 * Pins the one average lifespan the score snapshot carries for each kind of
 * actor. The Dashboard's average life and the ecosystem score both read
 * `avgLifespan` from the snapshot, so the two cannot disagree: the completed
 * lifespans over the deaths once a death is recorded, before that the
 * survival time accumulated by `update` over the number alive.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Archetype } from "./actor";
import { ScoreTracker } from "./score";

/** Per-archetype counts with the given carnivore and herbivore values and no plants. */
function counts(carnivore: number, herbivore: number): Record<Archetype, number> {
  return { carnivore, herbivore, plant: 0 };
}

/** Runs `update` for `seconds` one-second ticks with the given alive counts and no energy. */
function runSeconds(tracker: ScoreTracker, seconds: number, alive: Record<Archetype, number>): void {
  for (let i = 1; i <= seconds; i++) {
    tracker.update(alive, counts(0, 0), i * 1000, 1000);
  }
}

describe("ScoreTracker average lifespan", () => {
  test("before any death, is the survival time over the number alive", () => {
    const tracker = new ScoreTracker();
    runSeconds(tracker, 10, counts(2, 5));
    const snapshot = tracker.getSnapshot();
    // Two carnivores alive for 10 s accumulate 20 s; 20 / 2 = 10.
    assert.equal(snapshot.carnivore.avgLifespan, 10);
    assert.equal(snapshot.herbivore.avgLifespan, 10);
  });

  test("once a death is recorded, is the completed lifespans over the deaths", () => {
    const tracker = new ScoreTracker();
    runSeconds(tracker, 10, counts(2, 5));
    tracker.recordDeath("carnivore", 4000);
    tracker.recordDeath("carnivore", 8000);
    assert.equal(tracker.getSnapshot().carnivore.avgLifespan, 6);
  });

  test("is 0 for a kind with no deaths and none alive", () => {
    const tracker = new ScoreTracker();
    runSeconds(tracker, 3, counts(0, 0));
    assert.equal(tracker.getSnapshot().carnivore.avgLifespan, 0);
  });

  test("is the value the ecosystem score is computed from", () => {
    const tracker = new ScoreTracker();
    runSeconds(tracker, 15, counts(1, 1));
    tracker.recordDeath("carnivore", 3000);
    const snapshot = tracker.getSnapshot();
    assert.equal(snapshot.carnivore.avgLifespan, 3);
    assert.equal(snapshot.herbivore.avgLifespan, 15);
    // round(sqrt((3 + 1) * (15 + 1)) - 1) = round(sqrt(64) - 1) = 7.
    assert.equal(snapshot.ecosystemScore, 7);
  });
});

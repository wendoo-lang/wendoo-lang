import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ArchetypeScore, ScoreSnapshot } from "@/brain/score";
import {
  CHART_SECONDS,
  chartLine,
  EMPTY_HISTORY,
  type PopulationHistory,
  spreadApart,
  withSnapshot,
} from "./population-chart";

function score(aliveCount: number): ArchetypeScore {
  return {
    aliveCount,
    deaths: 0,
    totalLifespan: 0,
    longestLife: 0,
    totalSurvivalTime: 0,
    totalEnergy: 0,
    avgLifespan: 0,
  };
}

/** The scores of a world that has run for `elapsed` seconds, with these many alive. */
function snapshot(elapsed: number, carnivore = 2, herbivore = 5, plant = 5): ScoreSnapshot {
  return {
    elapsed,
    ecosystemScore: 0,
    carnivore: score(carnivore),
    herbivore: score(herbivore),
    plant: score(plant),
  };
}

/** The history of a world whose scores are read every `step` seconds, `count` times. */
function historyOf(step: number, count: number): PopulationHistory {
  let history = EMPTY_HISTORY;
  for (let i = 1; i <= count; i++) history = withSnapshot(history, snapshot(i * step));
  return history;
}

const times = (history: PopulationHistory) => history.map(({ elapsed }) => elapsed);

describe("the history of the populations", () => {
  test("keeps the last minute of simulation time", () => {
    const kept = times(historyOf(1, 200));
    assert.equal(kept[0], 200 - CHART_SECONDS);
    assert.equal(kept[kept.length - 1], 200);
    assert.equal(kept.length, CHART_SECONDS + 1);
  });

  // At a Time Scale of 0.1x the scores are read about every 0.025 seconds of simulation time.
  test("holds about one sample a second and the newest one, however slowly the time passes", () => {
    const kept = times(historyOf(0.025, 4000));
    assert.ok(kept.length <= CHART_SECONDS + 2);
    assert.equal(kept[kept.length - 1], 100);
    assert.ok(kept[0] >= 100 - CHART_SECONDS && kept[0] < 100 - CHART_SECONDS + 1.1);
  });

  test("shows the newest scores at once", () => {
    const history = withSnapshot(withSnapshot(historyOf(1, 3), snapshot(3.2, 1)), snapshot(3.4, 0));
    assert.deepEqual(times(history), [1, 2, 3, 3.4]);
    assert.equal(history[3].alive.carnivore, 0);
  });

  test("stays the same history while no simulation time passes", () => {
    const history = historyOf(1, 5);
    assert.equal(withSnapshot(history, snapshot(5)), history);
  });

  test("starts over with another world, whose time begins again", () => {
    const history = withSnapshot(historyOf(1, 30), snapshot(0.5, 1, 1, 1));
    assert.deepEqual(history, [{ elapsed: 0.5, alive: { carnivore: 1, herbivore: 1, plant: 1 } }]);
  });

  test("is empty for a world that has not run", () => {
    assert.equal(withSnapshot(historyOf(1, 30), snapshot(0, 0, 0, 0)), EMPTY_HISTORY);
  });
});

describe("the lines of the chart", () => {
  test("share a scale whose top is the largest number in the history, of any archetype", () => {
    const history = [snapshot(1, 2, 5, 20), snapshot(2, 4, 10, 10)].reduce(withSnapshot, EMPTY_HISTORY);
    assert.deepEqual(
      (["carnivore", "herbivore", "plant"] as const).map((archetype) =>
        chartLine(history, archetype).map(({ y }) => y)
      ),
      [
        [0.1, 0.2],
        [0.25, 0.5],
        [1, 0.5],
      ]
    );
  });

  test("lie at the bottom when nothing is alive", () => {
    const history = withSnapshot(EMPTY_HISTORY, snapshot(1, 0, 0, 0));
    assert.deepEqual(
      chartLine(history, "plant").map(({ y }) => y),
      [0]
    );
  });

  test("grow from the left edge during the first minute", () => {
    assert.deepEqual(
      chartLine(historyOf(15, 2), "plant").map(({ x }) => x),
      [0.25, 0.5]
    );
  });

  test("reach from edge to edge once a minute has passed", () => {
    const line = chartLine(historyOf(1, 200), "plant");
    assert.equal(line[0].x, 0);
    assert.equal(line[line.length - 1].x, 1);
  });

  test("have no points before the world has run", () => {
    assert.deepEqual(chartLine(EMPTY_HISTORY, "plant"), []);
  });
});

describe("spreadApart", () => {
  test("leaves places alone that are far enough apart", () => {
    assert.deepEqual(spreadApart([80, 20, 50], 20, 10, 90), [80, 20, 50]);
  });

  test("moves close places apart in their order", () => {
    assert.deepEqual(spreadApart([52, 50, 51], 20, 10, 90), [90, 50, 70]);
  });

  test("stays inside the range at both ends", () => {
    assert.deepEqual(spreadApart([95, 95, 95], 20, 10, 90), [50, 70, 90]);
    assert.deepEqual(spreadApart([0, 0, 0], 20, 10, 90), [10, 30, 50]);
  });
});

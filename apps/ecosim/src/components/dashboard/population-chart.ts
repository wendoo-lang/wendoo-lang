import type { Archetype } from "@/brain/actor";
import type { ScoreSnapshot } from "@/brain/score";

/** The simulation time the chart covers, in seconds. */
export const CHART_SECONDS = 60;

/** The least simulation time between two samples that stay in the history, in seconds. */
const SAMPLE_SPACING_SECONDS = 1;

/** How many of each archetype were alive at one moment of a world. */
export interface PopulationSample {
  /** Seconds of simulation time since the world began. */
  readonly elapsed: number;
  readonly alive: Readonly<Record<Archetype, number>>;
}

/** The samples of one world's last {@link CHART_SECONDS}, oldest first. */
export type PopulationHistory = readonly PopulationSample[];

/** The history of a world that has not run yet. */
export const EMPTY_HISTORY: PopulationHistory = [];

/**
 * The history with `snapshot` as its newest sample. The same `history` comes
 * back when no simulation time has passed since its newest one, as while the
 * simulation is paused. A snapshot of an earlier time is of another world, so
 * the history starts over with it. The newest sample gives way to the next one
 * while it is less than a second after the one before it, or after the start of
 * the world, which bounds the length at any time scale.
 */
export function withSnapshot(history: PopulationHistory, snapshot: ScoreSnapshot): PopulationHistory {
  const { elapsed, carnivore, herbivore, plant } = snapshot;
  if (elapsed === 0) return EMPTY_HISTORY;
  const newest = history[history.length - 1];
  if (newest?.elapsed === elapsed) return history;
  const sample: PopulationSample = {
    elapsed,
    alive: { carnivore: carnivore.aliveCount, herbivore: herbivore.aliveCount, plant: plant.aliveCount },
  };
  if (!newest || elapsed < newest.elapsed) return [sample];
  const beforeNewest = history[history.length - 2]?.elapsed ?? 0;
  const isNewestKept = newest.elapsed - beforeNewest >= SAMPLE_SPACING_SECONDS;
  const kept = isNewestKept ? history : history.slice(0, -1);
  return [...kept.filter((past) => past.elapsed >= elapsed - CHART_SECONDS), sample];
}

/** A point of a chart line, each coordinate a share from 0 to 1. */
export interface ChartPoint {
  /** 0 at the left edge, the start of the minute shown, and 1 at the right edge. */
  readonly x: number;
  /** 0 for none alive, and 1 for the largest number any archetype has in the history. */
  readonly y: number;
}

/** The line of `archetype`, on the scale all lines of `history` share. */
export function chartLine(history: PopulationHistory, archetype: Archetype): ChartPoint[] {
  const newest = history[history.length - 1];
  if (!newest) return [];
  const start = Math.max(0, newest.elapsed - CHART_SECONDS);
  const largest = Math.max(1, ...history.flatMap(({ alive }) => Object.values(alive)));
  return history.map(({ elapsed, alive }) => ({
    x: (elapsed - start) / CHART_SECONDS,
    y: alive[archetype] / largest,
  }));
}

/**
 * The places nearest to `places` that lie at least `gap` apart and between
 * `low` and `high`, in the order given. The range has to have room for them all.
 */
export function spreadApart(places: readonly number[], gap: number, low: number, high: number): number[] {
  const order = places.map((_, index) => index).sort((a, b) => places[a] - places[b]);
  const spread = [...places];
  let floor = low;
  for (const index of order) {
    spread[index] = Math.max(spread[index], floor);
    floor = spread[index] + gap;
  }
  let ceiling = high;
  for (const index of order.reverse()) {
    spread[index] = Math.min(spread[index], ceiling);
    ceiling = spread[index] - gap;
  }
  return spread;
}

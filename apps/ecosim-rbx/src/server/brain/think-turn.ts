/**
 * Simulation time in ms from one think of a brain to the next. A brain thinks
 * in the first engine tick at or after each of its turns, once however many of
 * them the tick passes.
 */
export const THINK_INTERVAL_MS = 100;

/** The fractional part of the golden ratio, whose multiples spread evenly over 0..1 however many are taken. */
const GOLDEN_FRACTION = 0.6180339887498949;

/**
 * Simulation time in ms at which the turn to think that `actorId` is in at
 * `simTime` began. The turns of one actor are exactly
 * {@link THINK_INTERVAL_MS} apart, and those of different actors are spread
 * over the interval by their ids. A turn begins half a millisecond off the
 * whole one, where no tick of an even 60 a second falls.
 *
 * @param actorId - The actor's id.
 * @param simTime - Simulation time in ms.
 */
export function thinkTurnAt(actorId: number, simTime: number): number {
  const offset = math.floor(((actorId * GOLDEN_FRACTION) % 1) * THINK_INTERVAL_MS) + 0.5;
  return math.floor((simTime - offset) / THINK_INTERVAL_MS) * THINK_INTERVAL_MS + offset;
}

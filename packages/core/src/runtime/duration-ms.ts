import type { ProfileNumerics } from "./profile-numerics";

/**
 * The milliseconds a duration of `seconds` is: `round(seconds * 1000)`, where
 * `round` is the profile's result rounding, so a duration of 0.1 seconds is
 * 100 ms at f32 as at f64. The milliseconds keep any fraction of a
 * millisecond.
 *
 * @param numerics - The profile's numerics.
 * @param seconds - The duration in seconds, as the profile holds it.
 */
export function durationMs(numerics: ProfileNumerics, seconds: number): number {
  return numerics.round(seconds * 1000);
}

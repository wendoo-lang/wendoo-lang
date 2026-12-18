import { MathOps } from "../../platform/math";
import { param } from "../call-spec";
import { durationMs } from "../duration-ms";
import type { BrainActionCallArgSpec } from "../function-defs";
import type { ProfileNumerics } from "../profile-numerics";
import { CoreParameterId } from "../tile-ids";
import { isNilValue, isNumberValue, mkNumberValue, type Value } from "../value";

/** The seconds a timing shaper's duration is when its number is left out. */
const kDefaultDurationSeconds = 1;

/**
 * The argument of a timing shaper (`sustained`, `linger`, `cooldown`): an
 * optional bare number, the duration in seconds, which acts as 1 second when
 * left out. Each call returns a spec of its own, which a call spec holds
 * inside `optional`.
 */
export function timingDurationArg(): BrainActionCallArgSpec {
  return param(CoreParameterId.AnonymousNumber, {
    name: "seconds",
    anonymous: true,
    unit: "seconds",
    default: mkNumberValue(kDefaultDurationSeconds),
  });
}

/**
 * The duration in milliseconds that `value`, the slot of
 * {@link timingDurationArg}, gives: the default when it is left out (absent or
 * nil), and when it is a number, `round(seconds * 1000)` by the profile's
 * result rounding (`durationMs`), so 0.1 is 100 at f32 and at f64; undefined
 * when it is not a number (NaN included).
 */
export function timingDurationMs(numerics: ProfileNumerics, value: Value | undefined): number | undefined {
  if (value === undefined || isNilValue(value)) return durationMs(numerics, kDefaultDurationSeconds);
  if (!isNumberValue(value) || MathOps.isNaN(value.v)) return undefined;
  return durationMs(numerics, value.v);
}

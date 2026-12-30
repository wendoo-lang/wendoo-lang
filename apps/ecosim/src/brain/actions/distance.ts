import {
  choice,
  type ExecutionContext,
  extractNumberValue,
  mod,
  optional,
  type ReadonlyList,
  repeated,
  type Value,
} from "@wendoo/core/app";
import { setRuleTarget } from "@/brain/actions/utils";
import type { Referent } from "@/brain/barrier";
import { TileIds } from "@/brain/tileids";

/** The `nearby` modifier of {@link distanceSpec}. */
export const Nearby = mod(TileIds.Modifier.DistanceNearby);
/** The `far away` modifier of {@link distanceSpec}. */
export const FarAway = mod(TileIds.Modifier.DistanceFarAway);

/** What a sensor's call spec takes to filter by distance: `nearby` or `far away`, each up to three times. */
export const distanceSpec = optional(choice(repeated(Nearby, { max: 3 }), repeated(FarAway, { max: 3 })));

const NEARBY_DISTANCE_SQ = 100 * 100; // 100 pixels
const FAR_AWAY_DISTANCE_SQ = 300 * 300; // 300 pixels

/** Something a sensor found, and the squared distance to it in pixels. */
export interface Finding<T extends Referent = Referent> {
  readonly target: T;
  readonly distanceSq: number;
}

/**
 * Keep the `findings` that pass the call's distance filter and store the
 * nearest as the rule's target. Returns the nearest, or undefined when none
 * passed, which leaves the rule's target as it was.
 *
 * @param nearbySlotId - The slot of {@link Nearby} in the sensor's call definition.
 * @param farAwaySlotId - The slot of {@link FarAway} there.
 */
export function targetNearest<F extends Finding>(
  ctx: ExecutionContext,
  args: ReadonlyList<Value>,
  nearbySlotId: number,
  farAwaySlotId: number,
  findings: readonly F[]
): F | undefined {
  const nearbyCount = extractNumberValue(args.at(nearbySlotId)) ?? 0;
  const farAwayCount = extractNumberValue(args.at(farAwaySlotId)) ?? 0;

  let nearest: F | undefined;
  const passed: Referent[] = [];
  for (const finding of findings) {
    // Each further modifier narrows the filter: a smaller circle for nearby, a larger one to be outside of for far away.
    if (nearbyCount > 0 && finding.distanceSq > NEARBY_DISTANCE_SQ / nearbyCount) continue;
    if (farAwayCount > 0 && finding.distanceSq < FAR_AWAY_DISTANCE_SQ * farAwayCount) continue;
    passed.push(finding.target);
    if (!nearest || finding.distanceSq < nearest.distanceSq) nearest = finding;
  }
  if (!nearest) return undefined;

  setRuleTarget(ctx, nearest.target, passed);
  return nearest;
}

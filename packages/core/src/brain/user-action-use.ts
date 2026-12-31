import { type ActionKey, mkActuatorTileId, mkSensorTileId, mkShaperTileId } from "../runtime";
import type { IBrainDef } from "./interfaces";

/**
 * Whether a rule of `brain` places the tile of the action `actionKey`: a
 * sensor's, an actuator's or a shaper's, or the placeholder that stands for it
 * while it is missing. A conversion has no tile, so its use is not seen.
 */
export function brainUsesAction(brain: IBrainDef, actionKey: ActionKey): boolean {
  return (
    brain.containsTileId(mkSensorTileId(actionKey)) ||
    brain.containsTileId(mkActuatorTileId(actionKey)) ||
    brain.containsTileId(mkShaperTileId(actionKey))
  );
}

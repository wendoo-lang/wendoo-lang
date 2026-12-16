import { Error } from "../../platform/error";
import { type ActionDescriptor, mkSensorTileId, type TypeId, type UserActionIdentity } from "../../runtime";
import fnCurrentPage from "../../runtime/sensors/current-page";
import fnOnPageEntered from "../../runtime/sensors/on-page-entered";
import fnPreviousPage from "../../runtime/sensors/previous-page";
import fnRandom from "../../runtime/sensors/random";
import fnTimeout from "../../runtime/sensors/timeout";
import { BitSet } from "../../util/bitset";
import { type BrainTileDefCreateOptions, CoreCapabilityBits, TilePlacement } from "../interfaces";
import { BrainActionTileBase } from "../model/tiledef";
import type { BrainServices } from "../services";

/**
 * Options for a {@link BrainTileSensorDef}: the tile options other than
 * `placement`, which follows from the sensor's class.
 */
export type BrainTileSensorDefCreateOptions = Omit<BrainTileDefCreateOptions, "placement"> & {
  /**
   * True for a head-only sensor, which stands only at the head of a WHEN side
   * (`TilePlacement.WhenSide`). Absent or false, the sensor is inline and stands
   * wherever a value of its output type is legal, on either side
   * (`TilePlacement.EitherSide | TilePlacement.Inline`).
   */
  headOnly?: boolean;
  /** Namespace and stable id of the compiled user action backing the tile. */
  userIdentity?: UserActionIdentity;
};

/**
 * Defines a sensor tile for the brain system.
 *
 * Sensors are brain tiles that read environmental or entity state and produce output values.
 * They can be synchronous or asynchronous, accept optional arguments, and return typed outputs.
 * A sensor's class sets its placement: an inline sensor is a value on either side, and a
 * head-only sensor stands only at the head of a WHEN side (see `isHeadOnlyTileDef`).
 */
export class BrainTileSensorDef extends BrainActionTileBase {
  /** The type of brain tile - always "sensor" for sensor tiles */
  readonly kind = "sensor";

  /** Unique identifier for this sensor, used to reference it in brain configurations */
  readonly sensorId: string;

  /** The type identifier of the value this sensor outputs (e.g., "number", "boolean", "entity") */
  readonly outputType: TypeId;

  /**
   * When true, the sensor's returned value is a writable l-value: a field write
   * on its result is permitted. Defaults to false, making the result read-only.
   */
  readonly writableResult: boolean;

  /** Namespace and stable id of the compiled user action backing this tile. Absent for platform sensors. */
  readonly userIdentity?: UserActionIdentity;

  /**
   * Creates a new sensor tile definition.
   *
   * @param sensorId - Unique identifier for this sensor
   * @param action - Stable action metadata for this sensor
   * @param opts - Optional class, display and capability configuration
   */
  constructor(sensorId: string, action: ActionDescriptor, opts: BrainTileSensorDefCreateOptions = {}) {
    if (action.kind !== "sensor") {
      throw new Error(`BrainTileSensorDef: expected sensor action for ${sensorId}`);
    }
    if (action.outputType === undefined) {
      throw new Error(`BrainTileSensorDef: missing output type for ${sensorId}`);
    }
    const placement = opts.headOnly ? TilePlacement.WhenSide : TilePlacement.EitherSide | TilePlacement.Inline;
    super(mkSensorTileId(sensorId), action, { ...opts, placement });
    this.sensorId = sensorId;
    this.outputType = action.outputType;
    this.writableResult = opts.writableResult ?? false;
    this.userIdentity = opts.userIdentity;
  }
}

/** Register the built-in core sensor tiles on `services`. */
export function registerCoreSensorTileDefs(services: BrainServices) {
  const tiles = services.edit.tiles;
  const register = (sensorId: string, action: typeof fnRandom.descriptor, opts: BrainTileSensorDefCreateOptions) => {
    const tileDef = new BrainTileSensorDef(sensorId, action, opts);
    tiles.registerTileDef(tileDef);
  };
  register(fnRandom.key, fnRandom.descriptor, {
    metadata: { label: "random number" },
  });
  register(fnOnPageEntered.key, fnOnPageEntered.descriptor, {
    metadata: { label: "this page starts" },
  });
  register(fnTimeout.key, fnTimeout.descriptor, {
    metadata: { label: "timer" },
  });
  const pageSensorCaps = new BitSet().set(CoreCapabilityBits.PageSensor);
  register(fnCurrentPage.key, fnCurrentPage.descriptor, {
    capabilities: pageSensorCaps,
    metadata: { label: "current page" },
  });
  register(fnPreviousPage.key, fnPreviousPage.descriptor, {
    capabilities: pageSensorCaps,
    metadata: { label: "previous page" },
  });
}

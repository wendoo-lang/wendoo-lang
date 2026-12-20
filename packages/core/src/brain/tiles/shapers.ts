import { Error } from "../../platform/error";
import {
  type ActionDescriptor,
  mkShaperTileId,
  type ShaperSignature,
  shaperOutputType,
  type UserActionIdentity,
} from "../../runtime";
import fnChanged from "../../runtime/shapers/changed";
import fnCooldown from "../../runtime/shapers/cooldown";
import fnCount from "../../runtime/shapers/count";
import fnInvert from "../../runtime/shapers/invert";
import fnLatch from "../../runtime/shapers/latch";
import fnLinger from "../../runtime/shapers/linger";
import fnMapped from "../../runtime/shapers/mapped";
import fnNth from "../../runtime/shapers/nth";
import fnOnce from "../../runtime/shapers/once";
import fnRamp from "../../runtime/shapers/ramp";
import fnSmoothed from "../../runtime/shapers/smoothed";
import fnSustained from "../../runtime/shapers/sustained";
import fnThreshold from "../../runtime/shapers/threshold";
import fnToggle from "../../runtime/shapers/toggle";
import { type BrainTileDefCreateOptions, TilePlacement } from "../interfaces";
import { BrainActionTileBase } from "../model/tiledef";
import type { BrainServices } from "../services";

/**
 * Options for a {@link BrainTileShaperDef}: the tile options other than
 * `placement`, which follows from what the shaper produces.
 */
export type BrainTileShaperDefCreateOptions = Omit<BrainTileDefCreateOptions, "placement"> & {
  /**
   * True for a shaper the tile picker offers again in a run of shapers (each
   * reading the one before it) that already holds it. Absent or false, the
   * picker does not offer it in a run that already holds it.
   */
  canRepeat?: boolean;
  /** Namespace and stable id of the compiled user action backing the tile. */
  userIdentity?: UserActionIdentity;
};

/**
 * The placement of a shaper with `signature`: a bit-producing shaper stands on
 * a WHEN side (`TilePlacement.WhenSide`), a value-producing one on either side
 * (`TilePlacement.EitherSide`).
 */
export function shaperPlacement(signature: ShaperSignature): TilePlacement {
  return signature.produces === "bit" ? TilePlacement.WhenSide : TilePlacement.EitherSide;
}

/**
 * Throw when `action` is not a shaper's descriptor: a kind other than
 * `shaper`, no signature, an `outputType` other than the one its signature
 * returns, or a call definition whose slot 0 is not the signal slot.
 */
function validateShaperAction(shaperId: string, action: ActionDescriptor): ShaperSignature {
  const where = `BrainTileShaperDef ${shaperId}`;
  if (action.kind !== "shaper") throw new Error(`${where}: expected a shaper action`);
  const signature = action.shaper;
  if (signature === undefined) throw new Error(`${where}: missing shaper signature`);
  if (action.outputType !== shaperOutputType(signature)) {
    throw new Error(`${where}: the action's output type is not the one its signature returns`);
  }
  if (action.callDef.argSlots.at(0)?.kind !== "signal") {
    throw new Error(`${where}: the call definition has no signal slot; build it with mkShaperCallDef`);
  }
  return signature;
}

/**
 * Defines a shaper tile: a tile that transforms the signal or value standing
 * before it. Its action descriptor declares what it reads and produces
 * (`action.shaper`) and its call definition leads with the signal slot. Its
 * placement follows from what it produces (see {@link shaperPlacement}). The
 * constructor throws on a descriptor that is not a well-formed shaper's.
 */
export class BrainTileShaperDef extends BrainActionTileBase {
  readonly kind = "shaper";

  /** Unique identifier for this shaper, the id fragment of its tile id. */
  readonly shaperId: string;

  /** What the shaper reads and produces, as its action descriptor declares. */
  readonly signature: ShaperSignature;

  /** Whether the tile picker offers the shaper in a run of shapers that already holds it; false by default. */
  readonly canRepeat: boolean;

  /** Namespace and stable id of the compiled user action backing this tile. Absent for a core or host shaper. */
  readonly userIdentity?: UserActionIdentity;

  /**
   * Creates a shaper tile definition.
   *
   * @param shaperId - Unique identifier for this shaper
   * @param action - The shaper's action descriptor (see `mkShaperActionDescriptor`)
   * @param opts - Optional display, capability, repeat and user-identity configuration
   */
  constructor(shaperId: string, action: ActionDescriptor, opts: BrainTileShaperDefCreateOptions = {}) {
    const signature = validateShaperAction(shaperId, action);
    super(mkShaperTileId(shaperId), action, { ...opts, placement: shaperPlacement(signature) });
    this.shaperId = shaperId;
    this.signature = signature;
    this.canRepeat = opts.canRepeat ?? false;
    this.userIdentity = opts.userIdentity;
  }
}

/** Register the built-in core shaper tiles on `services`. */
export function registerCoreShaperTileDefs(services: BrainServices) {
  const shapers: [{ key: string; descriptor: ActionDescriptor }, string][] = [
    [fnOnce, "once"],
    [fnThreshold, "threshold"],
    [fnCount, "count"],
    [fnInvert, "invert"],
    [fnLatch, "latch"],
    [fnToggle, "toggle"],
    [fnNth, "nth"],
    [fnSustained, "sustained"],
    [fnLinger, "linger"],
    [fnCooldown, "cooldown"],
    [fnMapped, "mapped"],
    [fnChanged, "changed"],
    [fnSmoothed, "smoothed"],
    [fnRamp, "ramp"],
  ];
  for (const [shaper, label] of shapers) {
    services.edit.tiles.registerTileDef(new BrainTileShaperDef(shaper.key, shaper.descriptor, { metadata: { label } }));
  }
}

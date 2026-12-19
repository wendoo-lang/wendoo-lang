import {
  CoreParameterId,
  CoreTypeIds,
  mkParameterTileId,
  type NamespacedTypeName,
  type TypeId,
  type UserArgIdentity,
} from "../../runtime";
import { type BrainTileDefCreateOptions, TilePlacement } from "../interfaces";
import { BrainTileDefBase } from "../model/tiledef";
import type { BrainServices } from "../services";

/** Identity options for parameter tiles derived from compiled user actions. */
export interface BrainParameterTileIdentityOptions {
  /** Components of a private arg tile id. Absent for anonymous and platform parameters. */
  userArg?: UserArgIdentity;
  /** Type name keying an anonymous parameter tile. Absent for named and platform parameters. */
  anonType?: NamespacedTypeName;
}

/** Tile definition for a named parameter slot of a sensor, actuator or shaper, typed by `dataType`. */
export class BrainTileParameterDef extends BrainTileDefBase {
  readonly kind = "parameter";
  readonly parameterId: string;
  readonly dataType: TypeId;

  /** Components of this tile's private arg id. Absent for anonymous and platform parameters. */
  readonly userArg?: UserArgIdentity;

  /** Type name keying this anonymous parameter tile. Absent for named and platform parameters. */
  readonly anonType?: NamespacedTypeName;

  constructor(
    parameterId: string,
    dataType: TypeId,
    opts: BrainTileDefCreateOptions & BrainParameterTileIdentityOptions = {}
  ) {
    if (opts.placement === undefined) opts.placement = TilePlacement.EitherSide;
    super(mkParameterTileId(parameterId), opts);
    this.parameterId = parameterId;
    this.dataType = dataType;
    this.userArg = opts.userArg;
    this.anonType = opts.anonType;
  }
}

/**
 * Register the built-in parameter tiles on `services`: the hidden anonymous
 * ones for boolean, number and string args, the number parameters `above` and
 * `below` that core's `threshold` names, the number parameters `from`, `to`,
 * `as` and `to` that core's `mapped` names, its input `to` and its output `to`
 * two tiles of one label, and the number parameter `by` that core's `changed`
 * names.
 */
export function registerCoreParameterTileDefs(services: BrainServices) {
  const tiles = services.edit.tiles;
  const register = (parameterId: string, dataType: TypeId, opts: BrainTileDefCreateOptions = {}) => {
    const tileDef = new BrainTileParameterDef(parameterId, dataType, opts);
    tiles.registerTileDef(tileDef);
  };
  register(CoreParameterId.AnonymousBoolean, CoreTypeIds.Boolean, { hidden: true });
  register(CoreParameterId.AnonymousNumber, CoreTypeIds.Number, { hidden: true });
  register(CoreParameterId.AnonymousString, CoreTypeIds.String, { hidden: true });
  register(CoreParameterId.Above, CoreTypeIds.Number, { metadata: { label: "above" } });
  register(CoreParameterId.Below, CoreTypeIds.Number, { metadata: { label: "below" } });
  register(CoreParameterId.From, CoreTypeIds.Number, { metadata: { label: "from" } });
  register(CoreParameterId.InputTo, CoreTypeIds.Number, { metadata: { label: "to" } });
  register(CoreParameterId.As, CoreTypeIds.Number, { metadata: { label: "as" } });
  register(CoreParameterId.OutputTo, CoreTypeIds.Number, { metadata: { label: "to" } });
  register(CoreParameterId.By, CoreTypeIds.Number, { metadata: { label: "by" } });
}

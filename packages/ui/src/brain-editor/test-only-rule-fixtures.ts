import type { BrainServices, IBrainTileDef } from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import { BrainDef, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileActuatorDef, BrainTileSensorDef } from "@wendoo/core/brain/tiles";
import {
  type BrainActionCallDef,
  bag,
  CoreTypeIds,
  mkActionDescriptor,
  mkCallDef,
  mod,
  NIL_VALUE,
  optional,
} from "@wendoo/core/runtime";
import { createElement } from "react";
import type { ArmedTileTarget } from "./ArmedTargetContext";
import type { CandidateStripState } from "./hooks/useCandidateStrip";
import { TilePicker } from "./TilePicker";

/** Tile id of the object modifier a fixture sensor's object slot accepts. */
const kObjectModifierId = "fixture-mod-object";

let nextFnId = 5600;

/** Register a host function for `tileId` on `services` and return its entry. */
function registerFn(services: BrainServices, tileId: string, callDef: BrainActionCallDef) {
  const fnId = nextFnId;
  nextFnId += 1;
  return services.runtime.functions.register(fnId, `${tileId}#${fnId}`, false, { exec: () => NIL_VALUE }, callDef);
}

/**
 * Remove every shaper from `services`' tile catalog. A WHEN side holding a
 * complete signal no operator reads, such as `makeSensor`'s, is then offered
 * nothing; with a bit shaper in the catalog, core's `once` among them, the
 * side's trailing chain takes one after it.
 */
export function removeShapers(services: BrainServices): void {
  for (const tile of services.edit.tiles.getAll().toArray()) {
    if (tile.kind === "shaper") services.edit.tiles.delete(tile.tileId);
  }
}

/**
 * A sensor tile whose call spec declares no argument slot and whose result, of
 * the void type, no operator or accessor takes: a WHEN side holding it alone is
 * complete, and in a catalog holding no shaper (`removeShapers`) nothing is
 * offered after it. Inline, or head-only with `headOnly`.
 */
export function makeSensor(services: BrainServices, sensorId: string, headOnly = false): BrainTileSensorDef {
  const fnEntry = registerFn(services, sensorId, mkCallDef(bag()));
  return new BrainTileSensorDef(sensorId, mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Void), {
    metadata: { label: sensorId },
    headOnly,
  });
}

/** A boolean sensor tile whose one optional slot takes an object modifier. */
export function makeObjectSensor(services: BrainServices, sensorId: string): BrainTileSensorDef {
  const fnEntry = registerFn(services, sensorId, mkCallDef(bag(optional(mod(kObjectModifierId)))));
  return new BrainTileSensorDef(sensorId, mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Boolean), {
    metadata: { label: sensorId },
  });
}

/** An actuator tile whose call spec declares no argument slot. */
export function makeActuator(services: BrainServices, actuatorId: string): BrainTileActuatorDef {
  const fnEntry = registerFn(services, actuatorId, mkCallDef(bag()));
  return new BrainTileActuatorDef(actuatorId, mkActionDescriptor("actuator", fnEntry), {
    metadata: { label: actuatorId },
  });
}

/** An actuator tile whose action is async, so a placement of it carries the badge for work that may take time. */
export function makeAsyncActuator(services: BrainServices, actuatorId: string): BrainTileActuatorDef {
  const fnId = nextFnId;
  nextFnId += 1;
  const fnEntry = services.runtime.functions.register(
    fnId,
    `${actuatorId}#${fnId}`,
    true,
    { exec: () => NIL_VALUE },
    mkCallDef(bag())
  );
  return new BrainTileActuatorDef(actuatorId, mkActionDescriptor("actuator", fnEntry), {
    metadata: { label: actuatorId },
  });
}

/** What {@link PickerSurface} renders: what the picker takes, with what a spec leaves out filled in. */
export interface PickerSurfaceOptions {
  readonly target: ArmedTileTarget;
  /** What the offering holds; whatever is left out is an offering of no tile. */
  readonly state?: Partial<CandidateStripState>;
}

/** The tile picker as a rule card renders it, showing the offering it is given. */
export function PickerSurface({ target, state }: PickerSurfaceOptions) {
  const offering: CandidateStripState = {
    bestNext: [],
    sections: [],
    search: undefined,
    matches: undefined,
    positionOffersTile: true,
    duplicateMarked: undefined,
    setSearch: () => {},
    commit: () => {},
    ...state,
  };
  return createElement(TilePicker, { id: "picker", state: offering, target, onClose: () => {} });
}

/** An empty brain whose page's first rule holds `whenTiles` and `doTiles`. */
export function makeBrain(
  services: BrainServices,
  whenTiles: readonly IBrainTileDef[],
  doTiles: readonly IBrainTileDef[]
) {
  const brainDef = BrainDef.emptyBrainDef(services);
  const pageDef = brainDef.pages().get(0) as BrainPageDef;
  const ruleDef = pageDef.children().get(0) as BrainRuleDef;
  for (const tileDef of whenTiles) __test__appendTile(ruleDef.when(), tileDef);
  for (const tileDef of doTiles) __test__appendTile(ruleDef.do(), tileDef);
  return { brainDef, pageDef, ruleDef };
}

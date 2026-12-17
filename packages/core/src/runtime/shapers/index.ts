import type { BrainServices } from "../../brain/services";
import { CoreHostActions } from "../abi-ids";
import fnOnce from "./once";

/** Register the built-in shapers on `services`: each shaper's host action and its host function. */
export function registerCoreShapers(services: BrainServices) {
  services.runtime.actions.register(fnOnce.binding);

  services.runtime.functions.register(
    CoreHostActions.Once.fnId,
    CoreHostActions.Once.key,
    false,
    fnOnce.fn,
    fnOnce.callDef
  );
}

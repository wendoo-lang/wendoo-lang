import type { BrainServices } from "../../brain/services";
import { CoreHostActions } from "../abi-ids";
import fnCount from "./count";
import fnOnce from "./once";
import fnThreshold from "./threshold";

/** Register the built-in shapers on `services`: each shaper's host action and its host function. */
export function registerCoreShapers(services: BrainServices) {
  services.runtime.actions.register(fnOnce.binding);
  services.runtime.actions.register(fnThreshold.binding);
  services.runtime.actions.register(fnCount.binding);

  services.runtime.functions.register(
    CoreHostActions.Once.fnId,
    CoreHostActions.Once.key,
    false,
    fnOnce.fn,
    fnOnce.callDef
  );
  services.runtime.functions.register(
    CoreHostActions.Threshold.fnId,
    CoreHostActions.Threshold.key,
    false,
    fnThreshold.fn,
    fnThreshold.callDef
  );
  services.runtime.functions.register(
    CoreHostActions.Count.fnId,
    CoreHostActions.Count.key,
    false,
    fnCount.fn,
    fnCount.callDef
  );
}

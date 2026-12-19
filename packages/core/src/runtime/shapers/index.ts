import type { BrainServices } from "../../brain/services";
import { CoreHostActions, type HostActionIds } from "../abi-ids";
import type { HostActionBinding } from "../context";
import type { BrainActionCallDef } from "../function-defs";
import type { HostSyncFn } from "../vm-types";
import fnChanged from "./changed";
import fnCooldown from "./cooldown";
import fnCount from "./count";
import fnInvert from "./invert";
import fnLatch from "./latch";
import fnLinger from "./linger";
import fnMapped from "./mapped";
import fnNth from "./nth";
import fnOnce from "./once";
import fnRamp from "./ramp";
import fnSmoothed from "./smoothed";
import fnSustained from "./sustained";
import fnThreshold from "./threshold";
import fnToggle from "./toggle";

/** What registering one core shaper takes: its ids and its module's binding, host function and call definition. */
type CoreShaperModule = {
  ids: HostActionIds;
  binding: HostActionBinding;
  fn: HostSyncFn;
  callDef: BrainActionCallDef;
};

/** Register the built-in shapers on `services`: each shaper's host action and its host function. */
export function registerCoreShapers(services: BrainServices) {
  const shapers: CoreShaperModule[] = [
    { ids: CoreHostActions.Once, ...fnOnce },
    { ids: CoreHostActions.Threshold, ...fnThreshold },
    { ids: CoreHostActions.Count, ...fnCount },
    { ids: CoreHostActions.Invert, ...fnInvert },
    { ids: CoreHostActions.Latch, ...fnLatch },
    { ids: CoreHostActions.Toggle, ...fnToggle },
    { ids: CoreHostActions.Nth, ...fnNth },
    { ids: CoreHostActions.Sustained, ...fnSustained },
    { ids: CoreHostActions.Linger, ...fnLinger },
    { ids: CoreHostActions.Cooldown, ...fnCooldown },
    { ids: CoreHostActions.Mapped, ...fnMapped },
    { ids: CoreHostActions.Changed, ...fnChanged },
    { ids: CoreHostActions.Smoothed, ...fnSmoothed },
    { ids: CoreHostActions.Ramp, ...fnRamp },
  ];
  for (const shaper of shapers) services.runtime.actions.register(shaper.binding);
  for (const shaper of shapers) {
    services.runtime.functions.register(shaper.ids.fnId, shaper.ids.key, false, shaper.fn, shaper.callDef);
  }
}

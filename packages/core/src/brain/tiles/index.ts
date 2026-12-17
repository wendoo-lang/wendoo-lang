export * from "../../runtime/type-system";
export * from "./accessors";
export * from "./actuators";
export * from "./builder";
export * from "./catalog";
export * from "./controlflow";
export * from "./display-format";
export * from "./factories";
export * from "./literals";
export * from "./manufacture";
export * from "./missing";
export * from "./modifiers";
export * from "./operators";
export * from "./outputs";
export * from "./pagetiles";
export * from "./parameters";
export * from "./parameters";
export * from "./sensors";
export * from "./shapers";
export * from "./tile-label";
export * from "./variables";

import type { BrainServices } from "../services";
import { registerCoreActuatorTileDefs } from "./actuators";
import { registerCoreControlFlowTileDefs } from "./controlflow";
import { registerCoreLiteralFactoryTileDefs } from "./literals";
import { registerCoreOperatorTileDefs } from "./operators";
import { registerCoreParameterTileDefs } from "./parameters";
import { registerCoreSensorTileDefs } from "./sensors";
import { registerCoreShaperTileDefs } from "./shapers";
import { registerCoreVariableFactoryTileDefs } from "./variables";

/** Register every built-in tile component (operators, control-flow, factories, parameters, actuators, sensors, shapers). */
export function registerCoreTileComponents(services: BrainServices) {
  registerCoreOperatorTileDefs(services);
  registerCoreControlFlowTileDefs(services);
  registerCoreVariableFactoryTileDefs(services);
  registerCoreLiteralFactoryTileDefs(services);
  registerCoreParameterTileDefs(services);
  registerCoreActuatorTileDefs(services);
  registerCoreSensorTileDefs(services);
  registerCoreShaperTileDefs(services);
}

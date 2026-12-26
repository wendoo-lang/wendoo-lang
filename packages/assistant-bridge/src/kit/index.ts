/**
 * What a target adapter is built from and runs on: the seeded rehearsal
 * environment, and the run loop over a world driver.
 *
 * Every module this entry reaches is free of Node builtins, so an adapter that
 * imports only from here bundles for a browser as it stands.
 */

export type { RehearsalEnvironmentOptions } from "./environment.js";
export { createRehearsalEnvironment, createSeededRng } from "./environment.js";
export type {
  OperationEndingReport,
  RehearsalAdapterOptions,
  RehearsalWorld,
  RunningSubject,
  WorldDriver,
  WorldStaging,
} from "./rehearsal-adapter.js";
export {
  createRehearsalAdapter,
  RehearsalRejection,
  RehearsalRejectionCode,
  ScenarioRejection,
  ScenarioRejectionCode,
} from "./rehearsal-adapter.js";

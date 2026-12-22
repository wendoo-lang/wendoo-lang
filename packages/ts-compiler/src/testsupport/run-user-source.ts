import { List, runtime } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { ExecutionContext, Scheduler, Value } from "@wendoo/core/runtime";
import { HandleTable, NIL_VALUE, VmStatus } from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";
import { buildAmbientDeclarations } from "../compiler/ambient.js";
import { type ProjectCompileResult, UserTileProject } from "../compiler/project.js";
import type { CompileDiagnostic, UserAuthoredProgram } from "../compiler/types.js";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";

let sharedServices: BrainServices | undefined;
let sharedAmbient = "";

/** The brain services every compile and run of this module shares, created on first use. */
function services(): BrainServices {
  if (!sharedServices) {
    sharedServices = __test__createBrainServices();
    sharedAmbient = buildAmbientDeclarations(sharedServices.runtime.types);
  }
  return sharedServices;
}

/**
 * The ambient declaration text the sources of this module compile against:
 * `buildAmbientDeclarations` of the shared registry.
 */
export function userSourceAmbient(): string {
  services();
  return sharedAmbient;
}

/**
 * Compile `source` as the single entry `entry.ts` of a fresh `UserTileProject`
 * over the shared services and ambient declaration, and return the result.
 */
export function compileUserSource(source: string): ProjectCompileResult {
  return compileUserSources({ "entry.ts": source });
}

/**
 * Compile `files` (path to source; the entry is `entry.ts`, the others are
 * modules it imports) as a fresh `UserTileProject` over the shared services and
 * ambient declaration, and return the result.
 */
export function compileUserSources(files: Readonly<Record<string, string>>): ProjectCompileResult {
  const project = new UserTileProject({
    projectNamespace: TEST_PROJECT_NAMESPACE,
    ambientFiles: [{ path: "ambient.d.ts", content: userSourceAmbient() }],
    services: services(),
  });
  project.setFiles(new Map(Object.entries(files)));
  return project.compileAll();
}

/**
 * How a compile and run of one source ends:
 *
 * - `typescript-error`: TypeScript rejects the source; `diagnostics` are its errors.
 * - `diagnostics`: TypeScript accepts it and the compile reports diagnostics.
 * - `fault`: the program compiles clean and its run faults, stops before it
 *   completes, or throws; `detail` says how.
 * - `value`: the program compiles clean and its `onExecute` returns `value`
 *   (`undefined` when it completes without a value).
 */
export type UserSourceOutcome =
  | { kind: "typescript-error"; diagnostics: CompileDiagnostic[] }
  | { kind: "diagnostics"; diagnostics: CompileDiagnostic[] }
  | { kind: "fault"; detail: string }
  | { kind: "value"; value: Value | undefined };

function mkCtx(b: BrainServices): ExecutionContext {
  return {
    services: __test__createPlatformServices({ runtime: { functions: b.runtime.functions, types: b.runtime.types } }),
    getVariableBySlot: () => NIL_VALUE,
    setVariableBySlot: () => {},
    getSystemVarBySlot: () => NIL_VALUE,
    setSystemVarBySlot: () => {},
    time: 0,
    dt: 0,
    currentTick: 0,
  };
}

function mkScheduler(): Scheduler {
  return { onHandleCompleted: () => {}, enqueueRunnable: () => {}, getFiber: () => undefined };
}

/** The instructions a run of one function may take. */
const INSTRUCTION_BUDGET = 10000;

/**
 * The number of instructions the entry function of `prog` runs, in a VM as of
 * `runUserSource`. Throws when the run does not complete.
 */
export function instructionsOf(prog: UserAuthoredProgram): number {
  let used = 0;
  const outcome = runProgram(prog, (count) => {
    used = count;
  });
  if (outcome.kind !== "value") throw new Error(`the program ends in ${JSON.stringify(outcome)}`);
  return used;
}

/**
 * Run the initializer, the activation and then the entry function of `prog`
 * once each, in a VM whose context holds the shared type registry the program
 * compiled against. Returns the entry's outcome; never throws. `onRun` is given
 * the number of instructions of each function that completes.
 */
function runProgram(prog: UserAuthoredProgram, onRun?: (instructions: number) => void): UserSourceOutcome {
  const b = services();
  const vmServices = __test__createPlatformServices({
    runtime: { functions: b.runtime.functions, types: b.runtime.types },
  }).runtime;
  const handles = new HandleTable(100);
  const callsiteVars = List.from<Value>(Array.from({ length: prog.numStateSlots }, () => NIL_VALUE));
  const runFn = (funcId: number): UserSourceOutcome => {
    const vm = new runtime.VM(prog, vmServices, { handles });
    const fiber = vm.spawnFiber(1, funcId, List.empty<Value>(), mkCtx(b));
    fiber.callsiteVars = callsiteVars;
    fiber.instrBudget = INSTRUCTION_BUDGET;
    const r = vm.runFiber(fiber, mkScheduler());
    if (r.status === VmStatus.DONE) {
      onRun?.(INSTRUCTION_BUDGET - fiber.instrBudget);
      return { kind: "value", value: r.result };
    }
    return { kind: "fault", detail: JSON.stringify(r) };
  };
  try {
    for (const funcId of [prog.initializerFuncId, prog.activationFuncId]) {
      if (funcId !== undefined) {
        const outcome = runFn(funcId);
        if (outcome.kind !== "value") {
          return outcome;
        }
      }
    }
    return runFn(prog.entryFuncId);
  } catch (e) {
    return { kind: "fault", detail: `thrown: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * Compile `source` (see `compileUserSource`) and, when it compiles clean with
 * no diagnostic of any severity, run it (see `UserSourceOutcome`). Reports each
 * way the source can end as an outcome; never throws.
 */
export function runUserSource(source: string): UserSourceOutcome {
  return runUserSources({ "entry.ts": source });
}

/**
 * Compile `files` (see `compileUserSources`) and, when `entry.ts` compiles
 * clean with no diagnostic of any severity, run it (see `UserSourceOutcome`).
 * Reports each way the sources can end as an outcome; never throws.
 */
export function runUserSources(files: Readonly<Record<string, string>>): UserSourceOutcome {
  let result: ProjectCompileResult;
  try {
    result = compileUserSources(files);
  } catch (e) {
    return { kind: "fault", detail: `compile threw: ${e instanceof Error ? e.message : String(e)}` };
  }
  const tsErrors = [...result.tsErrors.values()].flat();
  if (tsErrors.length > 0) {
    return { kind: "typescript-error", diagnostics: tsErrors };
  }
  const compiled = result.results.get("entry.ts");
  if (compiled === undefined) {
    return { kind: "fault", detail: "the compile produced no result for entry.ts" };
  }
  if (compiled.diagnostics.length > 0) {
    return { kind: "diagnostics", diagnostics: [...compiled.diagnostics] };
  }
  if (!compiled.program) {
    return { kind: "fault", detail: "the compile reported no diagnostic and produced no program" };
  }
  return runProgram(compiled.program);
}

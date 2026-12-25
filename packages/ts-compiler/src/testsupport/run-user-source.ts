import { List, runtime } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { ExecutionContext, Scheduler, Value, VmConfig } from "@wendoo/core/runtime";
import { errorCodeName, HandleTable, NIL_VALUE, VmStatus } from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";
import { buildAmbientDeclarations } from "../compiler/ambient.js";
import { type ProjectCompileResult, UserTileProject } from "../compiler/project.js";
import type { CompileDiagnostic, UserAuthoredProgram } from "../compiler/types.js";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";

/** What user sources compile and run against: brain services, and the ambient declaration of their type registry. */
export interface UserSourceHost {
  services: BrainServices;
  ambient: string;
  /** Mints the id of a tile whose source declares none, for each project compiled against the host; a random id by default. */
  generateActionId?: () => string;
}

/**
 * A host over fresh brain services. `register`, when given, adds the types and
 * functions of the host to them before the ambient declaration is built.
 */
export function mkUserSourceHost(register?: (services: BrainServices) => void): UserSourceHost {
  const services = __test__createBrainServices();
  register?.(services);
  return { services, ambient: buildAmbientDeclarations(services.runtime.types) };
}

let shared: UserSourceHost | undefined;

/** The host every call of this module that names none shares, created on first use. */
function sharedHost(): UserSourceHost {
  shared ??= mkUserSourceHost();
  return shared;
}

/**
 * The ambient declaration text the sources of this module compile against:
 * `buildAmbientDeclarations` of the shared registry.
 */
export function userSourceAmbient(): string {
  return sharedHost().ambient;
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
 * modules it imports) as a fresh `UserTileProject` over `host`, the shared one
 * by default, and return the result.
 */
export function compileUserSources(
  files: Readonly<Record<string, string>>,
  host: UserSourceHost = sharedHost()
): ProjectCompileResult {
  const project = new UserTileProject({
    projectNamespace: TEST_PROJECT_NAMESPACE,
    ambientFiles: [{ path: "ambient.d.ts", content: host.ambient }],
    services: host.services,
    generateActionId: host.generateActionId,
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
 *   completes, or throws; `detail` says how, and `message` says it in one
 *   line without the place in the program.
 * - `value`: the program compiles clean and its `onExecute` returns `value`
 *   (`undefined` when it completes without a value).
 */
export type UserSourceOutcome =
  | { kind: "typescript-error"; diagnostics: CompileDiagnostic[] }
  | { kind: "diagnostics"; diagnostics: CompileDiagnostic[] }
  | { kind: "fault"; detail: string; message: string }
  | { kind: "value"; value: Value | undefined };

/** The context of one run, whose Systems are held in `systemStore` by slot. */
function mkCtx(b: BrainServices, systemStore: Map<number, Value>): ExecutionContext {
  return {
    services: __test__createPlatformServices({ runtime: { functions: b.runtime.functions, types: b.runtime.types } }),
    getVariableBySlot: () => NIL_VALUE,
    setVariableBySlot: () => {},
    getSystemVarBySlot: (slot) => systemStore.get(slot) ?? NIL_VALUE,
    setSystemVarBySlot: (slot, value) => {
      systemStore.set(slot, value);
    },
    time: 0,
    dt: 0,
    currentTick: 0,
  };
}

function mkScheduler(): Scheduler {
  return { onHandleCompleted: () => {}, enqueueRunnable: () => {}, getFiber: () => undefined };
}

/** The fault whose whole account is `text`. */
function faultOf(text: string): Extract<UserSourceOutcome, { kind: "fault" }> {
  return { kind: "fault", detail: text, message: text };
}

/** What a run of a program is given beyond the program. */
export interface ProgramRun {
  /** The host the program compiled against; the shared one by default. */
  host?: UserSourceHost;
  /** The declared arguments the entry is called with; none by default. */
  args?: readonly Value[];
  /**
   * Settles every asynchronous host call in flight, and answers whether there
   * was one. Called each time the program waits; without it, or when it answers
   * false, a program that waits ends in a fault.
   */
  settle?: () => boolean;
  /** The most operands and the most frames a fiber may hold; those of the VM by default. */
  limits?: Pick<VmConfig, "maxStackSize" | "maxFrameDepth">;
  /** Given the number of instructions of each function that completes. */
  onRun?: (instructions: number) => void;
}

/** The instructions a run of one function may take. */
const INSTRUCTION_BUDGET = 10000;

/**
 * The number of instructions the entry function of `prog` runs, in a VM as of
 * `runUserSource`. Throws when the run does not complete.
 */
export function instructionsOf(prog: UserAuthoredProgram): number {
  let used = 0;
  const outcome = runProgram(prog, {
    onRun: (count) => {
      used = count;
    },
  });
  if (outcome.kind !== "value") throw new Error(`the program ends in ${JSON.stringify(outcome)}`);
  return used;
}

/**
 * Run `prog` once, in the order a brain does: the init function of each System
 * it registers, in registration order, also of one no reachable code names, which
 * a brain leaves out; then its initializer, its activation and its entry function.
 * All of them share one System store, and the context holds the type registry the
 * program compiled against (see `ProgramRun`). No System's `think` runs. Returns
 * the outcome of the entry, or of the first function before it that does not
 * complete; never throws.
 */
export function runProgram(prog: UserAuthoredProgram, run: ProgramRun = {}): UserSourceOutcome {
  const b = (run.host ?? sharedHost()).services;
  const vmServices = __test__createPlatformServices({
    runtime: { functions: b.runtime.functions, types: b.runtime.types },
  }).runtime;
  const handles = new HandleTable(100);
  const callsiteVars = List.from<Value>(Array.from({ length: prog.numStateSlots }, () => NIL_VALUE));
  const systemStore = new Map<number, Value>();
  const runFn = (funcId: number, args: readonly Value[] = []): UserSourceOutcome => {
    const vm = new runtime.VM(prog, vmServices, { handles, ...run.limits });
    const fiber = vm.spawnFiber(1, funcId, List.from(args), mkCtx(b, systemStore));
    fiber.callsiteVars = callsiteVars;
    fiber.instrBudget = INSTRUCTION_BUDGET;
    const scheduler = mkScheduler();
    let r = vm.runFiber(fiber, scheduler);
    while (r.status === VmStatus.WAITING && run.settle?.()) {
      vm.resumeFiberFromHandle(fiber, r.handleId, scheduler);
      r = vm.runFiber(fiber, scheduler);
    }
    if (r.status === VmStatus.DONE) {
      run.onRun?.(INSTRUCTION_BUDGET - fiber.instrBudget);
      return { kind: "value", value: r.result };
    }
    const message = r.status === VmStatus.FAULT ? `${errorCodeName(r.error.code)}: ${r.error.message}` : r.status;
    return { kind: "fault", detail: JSON.stringify(r), message };
  };
  try {
    const systemInits = prog.artifactSystems?.toArray().map(({ initFuncId }) => initFuncId) ?? [];
    for (const funcId of [...systemInits, prog.initializerFuncId, prog.activationFuncId]) {
      if (funcId !== undefined) {
        const outcome = runFn(funcId);
        if (outcome.kind !== "value") {
          return outcome;
        }
      }
    }
    return runFn(prog.entryFuncId, run.args);
  } catch (e) {
    return faultOf(`thrown: ${e instanceof Error ? e.message : String(e)}`);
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

/** A compile of `files` that gives a program, with the diagnostics that do not stop it, or the outcome it ends in. */
export type CompiledEntry =
  | { kind: "program"; program: UserAuthoredProgram; diagnostics: CompileDiagnostic[] }
  | Exclude<UserSourceOutcome, { kind: "value" }>;

/**
 * Compile `files` (see `compileUserSources`) and return the program of
 * `entry.ts`, or how the compile ends without one. Throws what the compiler
 * throws.
 */
export function compileEntry(files: Readonly<Record<string, string>>, host?: UserSourceHost): CompiledEntry {
  const result = compileUserSources(files, host);
  const tsErrors = [...result.tsErrors.values()].flat();
  if (tsErrors.length > 0) {
    return { kind: "typescript-error", diagnostics: tsErrors };
  }
  const compiled = result.results.get("entry.ts");
  if (compiled === undefined) {
    return faultOf("the compile produced no result for entry.ts");
  }
  const diagnostics = [...compiled.diagnostics];
  if (compiled.program && diagnostics.every((d) => d.severity !== "error")) {
    return { kind: "program", program: compiled.program, diagnostics };
  }
  if (diagnostics.length > 0) {
    return { kind: "diagnostics", diagnostics };
  }
  return faultOf("the compile reported no diagnostic and produced no program");
}

/**
 * Compile `files` (see `compileUserSources`) and, when `entry.ts` compiles
 * clean with no diagnostic of any severity, run it (see `UserSourceOutcome`).
 * Reports each way the sources can end as an outcome; never throws.
 */
export function runUserSources(files: Readonly<Record<string, string>>): UserSourceOutcome {
  let entry: CompiledEntry;
  try {
    entry = compileEntry(files);
  } catch (e) {
    return faultOf(`compile threw: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (entry.kind !== "program") {
    return entry;
  }
  if (entry.diagnostics.length > 0) {
    return { kind: "diagnostics", diagnostics: entry.diagnostics };
  }
  return runProgram(entry.program);
}

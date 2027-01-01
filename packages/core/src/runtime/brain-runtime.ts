import { Dict } from "../platform/dict";
import { Error } from "../platform/error";
import { EventEmitter, type EventEmitterConsumer } from "../platform/event-emitter";
import { List } from "../platform/list";
import { MathOps } from "../platform/math";
import { UniqueSet } from "../platform/uniqueset";
import { createCallsiteStore, type ICallsiteStore } from "./callsite-store";
import type { BytecodeExecutableAction, ExecutionContext } from "./context";
import type { VmEvents } from "./events";
import type { BrainEvents, IBrainRuntime, PageMetadata } from "./host-bindings";
import type { Program } from "./program";
import { NO_VARIABLE_INIT, variableInitAt } from "./program";
import {
  type AbandonedRuleFirings,
  createProgramServices,
  createRuleCompletionServices,
  createRuleFiringServices,
  createRuleNewnessServices,
  createRuleVariableServices,
  type RuleFiringStates,
  type RuleVariableStores,
  type RuleWatcherSlots,
} from "./rule-services";
import { createRuntimeServices } from "./runtime-services";
import type { PlatformServices } from "./services";
import { NativeType, type StructTypeDef, type TypeId } from "./type-defs";
import { isStructValue, NIL_VALUE, type Value } from "./value";
import { copyWithContainers, declaredStructTypes, isPortableValue, type VariableSnapshot } from "./variable-snapshot";
import { DEFAULT_SCHEDULER_CONFIG, FiberScheduler, type SchedulerConfig, VM } from "./vm";
import type { VmConfig } from "./vm-types";
import { FiberState, VmStatus } from "./vm-types";

/**
 * Element of a variable slot that holds nothing: a variable nothing has written
 * to, or that was cleared, whose type declares no starting value. Told apart by
 * identity from {@link NIL_VALUE}, which is a value a rule or a host stored. A
 * list holds this element and never `undefined`: a Luau table has no element
 * for nil, so a list holding one there has no defined size or positions.
 */
const EMPTY_SLOT: Value = { t: NativeType.Nil };

/** Where a run stands among the pages of its brain, by page identity. */
export interface BrainPlace {
  /** The page the run is on, or is about to go to. */
  readonly pageId: string;
  /** The page it was on before that one. Absent when the run has entered no other page. */
  readonly previousPageId?: string;
}

/**
 * Runtime entry point for a compiled Wendoo brain. Owns the VM, the fiber
 * scheduler, the page lifecycle FSM, and brain- and rule-scoped variable
 * storage. Built once per linked {@link Program} from a pre-built
 * {@link PlatformServices} aggregate (minus the `brain` tier, which the
 * runtime constructs internally).
 *
 * A runtime-only target instantiates `BrainRuntime` directly from a
 * deserialized `Program` blob and a host-supplied `PlatformServices`
 * view; the authoring-side {@link Brain} facade does the same after
 * running the compile / link / treeshake pipeline, then bridges
 * {@link BrainEvents} to per-page authoring callbacks.
 *
 * The runtime surface (`think`, page-change requests, variable accessors,
 * etc.) is declared on {@link IBrainRuntime}.
 */
export class BrainRuntime implements IBrainRuntime {
  /**
   * Variable storage at the Brain level, indexed by compiler-assigned slot id.
   * Slot ids correspond to positions in the loaded program's variableNames pool;
   * they are the operand of LOAD_VAR_SLOT / STORE_VAR_SLOT. A slot that holds
   * no value holds {@link EMPTY_SLOT}, which bytecode reads as `NIL_VALUE` and
   * {@link getVariable} as `undefined`.
   */
  private variables: List<Value> = List.empty();

  /**
   * Map from variable name to slot id. Populated from `Program.variableNames`
   * at program load. Names not in the program may be lazily added by host
   * functions calling the name-keyed `setVariable` API; such slots are addressable
   * by name only (no bytecode operand can target them).
   */
  private varSlotByName: Dict<string, number> = new Dict<string, number>();

  /**
   * The program-declared struct types the values of this runtime are made as:
   * those of its program and those of the values it was given, as they were
   * declared at construction. A later compile can declare one again with other
   * fields.
   */
  private readonly structTypes: Dict<TypeId, StructTypeDef>;

  /**
   * Brain-global System state storage, indexed by the linker-assigned store
   * slot (the operand of `LOAD_SYSTEM_VAR` / `STORE_SYSTEM_VAR`). One slot per
   * registered System; shared across all callsites and not reachable from brain
   * code. Writes are by reference (no deep copy), so a System's state struct
   * mutates in place. Grows lazily on out-of-range writes; an unwritten slot
   * holds `NIL_VALUE`.
   */
  private systemStore: List<Value> = List.empty();

  /**
   * The linked program loaded into the VM.
   */
  private readonly program: Program;

  /**
   * Per-page metadata produced by the linker (root rule funcIds, action call
   * sites, sensors, actuators).
   */
  private readonly pageMetadata: List<PageMetadata>;

  /**
   * Single VM instance for executing all rules.
   */
  private readonly vm: VM;

  /**
   * Single scheduler for managing all fibers.
   */
  private readonly scheduler: FiberScheduler;

  /**
   * Resolved scheduler tunables for this brain instance. Also supplies the
   * instruction budget for page-lifecycle hook fibers.
   */
  private readonly schedulerConfig: SchedulerConfig;

  /**
   * Persistent execution context shared across all fibers. Provides variable
   * access and services to host functions and the VM dispatch loop.
   */
  private readonly executionContext: ExecutionContext;

  /**
   * Brain-instance-scoped owner of per-callsite state. Backs
   * `services.brain.callsite`; cleared on shutdown.
   */
  private readonly callsiteStore: ICallsiteStore;

  /**
   * Per-rule variable storage keyed by rule funcId, then by variable name.
   * Backs `services.brain.ruleVars`. Allocated lazily per rule on first write.
   */
  private readonly ruleVariableStores: RuleVariableStores;

  /**
   * The canonical brain-scheduler interface. Each entry holds the program
   * funcId and the scheduler-assigned fiberId for an active root rule.
   */
  private activeRuleFiberIds: List<{ funcId: number; fiberId: number | undefined }> = List.empty();

  private nextInlineFiberId: number = -1000000;

  /** Whether {@link startup} has begun a run that {@link stop} has not ended. */
  private started: boolean = false;

  /** Where the last run stood when {@link stop} ended it. */
  private stoppedPlace: BrainPlace | undefined;

  // Page lifecycle FSM state
  private enabled: boolean = true;
  private interrupted: boolean = false;
  private currentPageIndex: number = 0;
  private desiredPageIndex: number = 0;
  private previousPageIndex: number = -1;
  private restartPageRequested: boolean = false;
  private lastThinkTime: number = 0;

  /** O(1) lookup from stable pageId (UUID) to page index. */
  private pageIdToIndex: Dict<string, number> = new Dict();

  /** O(1) lookup from page name to page index. */
  private pageNameToIndex: Dict<string, number> = new Dict();

  /**
   * Construct a fully ready-to-`startup()` runtime around a linked,
   * treeshaken {@link Program}.
   *
   * @param program - Linked program loaded into the VM. Variable-name to
   *   slot binding is read from `program.variableNames`.
   * @param pageMetadata - Per-page metadata produced by the linker
   *   (root rule funcIds, action call sites, sensors, actuators).
   * @param hostServices - The three host-supplied platform tiers (`runtime`,
   *   `shared`, `app`). The runtime builds the `brain` tier internally.
   * @param contextData - Application-specific data attached to the
   *   brain's `ExecutionContext`. Host functions read this via `ctx.data`.
   * @param previousVariables - Optional snapshot of the variables of the
   *   runtime this one replaces. Each value is taken over by the variable of
   *   its name; one whose name the program does not declare is dropped.
   * @param schedulerConfig - Optional scheduler tunables for this brain
   *   (fiber slice budget, hook budget, fiber cap). Omitted fields fall
   *   back to {@link DEFAULT_SCHEDULER_CONFIG}. Device profiles pin these
   *   values so the reference VM and a device VM schedule identically.
   * @param emitter_ - Emitter the runtime reports its {@link BrainEvents} to,
   *   and {@link events} subscribes to. A {@link Brain} gives every runtime it
   *   builds its own; omitted, the runtime has one to itself.
   */
  constructor(
    program: Program,
    pageMetadata: List<PageMetadata>,
    hostServices: Omit<PlatformServices, "brain">,
    contextData: unknown = undefined,
    previousVariables?: VariableSnapshot,
    vmEvents?: VmEvents,
    schedulerConfig?: Partial<SchedulerConfig> &
      Partial<Pick<VmConfig, "maxStackSize" | "maxLocalsSize" | "maxFrameDepth" | "maxHandlers" | "maxHandles">>,
    private readonly emitter_: EventEmitter<BrainEvents> = new EventEmitter<BrainEvents>()
  ) {
    this.program = program;
    this.pageMetadata = pageMetadata;

    const callsiteStore = createCallsiteStore();
    const ruleVariableStores: RuleVariableStores = new Dict();
    // One firing record per rule, keyed by rule funcId and allocated with the
    // runtime: a rule's record lives exactly as long as this brain instance.
    const ruleFiringStates: RuleFiringStates = new Dict();
    const ruleWatcherSlots: RuleWatcherSlots = new Dict();
    const abandonedRuleFirings: AbandonedRuleFirings = new UniqueSet();
    this.callsiteStore = callsiteStore;
    this.ruleVariableStores = ruleVariableStores;

    this.structTypes = declaredStructTypes(program, hostServices.runtime.types);
    previousVariables?.structTypes.forEach((def, typeId) => {
      this.structTypes.set(typeId, def);
    });
    this.installVariableTable(previousVariables);

    for (let i = 0; i < pageMetadata.size(); i++) {
      const meta = pageMetadata.get(i);
      if (meta) {
        this.pageIdToIndex.set(meta.pageId, i);
        this.pageNameToIndex.set(meta.pageName, i);
      }
    }

    const runtimeServices = createRuntimeServices(this, callsiteStore);
    const services: PlatformServices = {
      ...hostServices,
      brain: {
        program: createProgramServices(program, pageMetadata),
        brainVars: runtimeServices.brainVars,
        ruleVars: createRuleVariableServices(program, ruleVariableStores),
        ruleFiring: createRuleFiringServices(ruleFiringStates),
        ruleNewness: createRuleNewnessServices(program.ruleAncestors),
        ruleCompletion: createRuleCompletionServices(ruleWatcherSlots, abandonedRuleFirings, (ruleFuncId: number) =>
          this.scheduler.hasLiveRuleSubtree(ruleFuncId)
        ),
        pages: runtimeServices.brainPages,
        callsite: callsiteStore,
      },
    };

    const emitter = this.emitter_;
    const observedVmEvents: VmEvents = {
      ...vmEvents,
      onRuleWhenGate: (payload) => {
        emitter.emit("rule_when_evaluated", payload);
        vmEvents?.onRuleWhenGate?.(payload);
      },
      onHostActionDispatch: (payload) => {
        emitter.emit("host_action_dispatched", payload);
        vmEvents?.onHostActionDispatch?.(payload);
      },
      onHostActionReturn: (payload) => {
        emitter.emit("host_action_returned", payload);
        vmEvents?.onHostActionReturn?.(payload);
      },
      onFiberWaiting: (payload) => {
        emitter.emit("fiber_waiting", payload);
        vmEvents?.onFiberWaiting?.(payload);
      },
      onHandleSettle: (payload) => {
        emitter.emit("handle_settled", payload);
        vmEvents?.onHandleSettle?.(payload);
      },
    };

    // Thread the per-fiber caps into the VM config; undefined entries fall back
    // to the VM defaults.
    this.vm = new VM(program, services.runtime, {
      events: observedVmEvents,
      maxStackSize: schedulerConfig?.maxStackSize,
      maxLocalsSize: schedulerConfig?.maxLocalsSize,
      maxFrameDepth: schedulerConfig?.maxFrameDepth,
      maxHandlers: schedulerConfig?.maxHandlers,
      maxHandles: schedulerConfig?.maxHandles,
    });
    this.schedulerConfig = { ...DEFAULT_SCHEDULER_CONFIG, ...schedulerConfig };
    this.scheduler = new FiberScheduler(this.vm, this.schedulerConfig);

    const runtime = this;
    this.executionContext = {
      services,
      getVariableBySlot(slotId: number): Value {
        return runtime.getVariableBySlot(slotId);
      },
      setVariableBySlot(slotId: number, value: Value): void {
        runtime.setVariableBySlot(slotId, value);
      },
      getSystemVarBySlot(slotId: number): Value {
        return runtime.getSystemVarBySlot(slotId);
      },
      setSystemVarBySlot(slotId: number, value: Value): void {
        runtime.setSystemVarBySlot(slotId, value);
      },
      time: 0,
      dt: 0,
      currentTick: 0,
      data: contextData,
    };
  }

  /**
   * Linked executable program loaded into the VM.
   */
  getProgram(): Program | undefined {
    return this.program;
  }

  /**
   * Per-page metadata for the loaded program.
   */
  getPages(): List<PageMetadata> {
    return this.pageMetadata;
  }

  /**
   * Event stream for brain lifecycle notifications.
   */
  events(): EventEmitterConsumer<BrainEvents> {
    return this.emitter_.consumer();
  }

  /**
   * Get a variable value by its name. The brain looks up the slot id assigned
   * to the name (either by the loaded program or lazily by a previous host
   * write) and returns the slot's current value. A variable of a type with a
   * starting value returns that value until something writes to it. Returns
   * `undefined` only when the name has no slot, or when its type declares no
   * starting value and nothing has written to it.
   *
   * @param varId - Variable name
   * @returns The variable's current value, or undefined per the rule above
   */
  getVariable<T extends Value>(varId: string): T | undefined {
    const slotId = this.varSlotByName.get(varId);
    if (slotId === undefined) return undefined;
    if (slotId >= this.variables.size()) return undefined;
    const v = this.variables.get(slotId);
    return v === EMPTY_SLOT ? undefined : (v as T);
  }

  /**
   * Set a variable value by its name. If the name is not yet bound to a slot,
   * a new slot is allocated and `varSlotByName` is extended. Slots allocated
   * this way are not addressable from bytecode (no `LOAD_VAR_SLOT` operand can
   * target them) -- only host functions that use the name-keyed API can read
   * them back.
   *
   * @param varId - Variable name
   * @param value - The value to store
   */
  setVariable(varId: string, value: Value): void {
    const existingSlot = this.varSlotByName.get(varId);
    if (existingSlot !== undefined) {
      this.variables.set(existingSlot, value);
      return;
    }
    const newSlot = this.variables.size();
    this.variables.push(value);
    this.varSlotByName.set(varId, newSlot);
  }

  /**
   * Clear a variable by its name. Resets the underlying slot to a fresh copy
   * of its type's starting value, or to holding no value when the type declares none; the
   * slot itself is retained so subsequent bytecode operands remain valid (a
   * slot holding no value reads as `NIL_VALUE`).
   *
   * @param varId - Variable name
   */
  clearVariable(varId: string): void {
    const slotId = this.varSlotByName.get(varId);
    if (slotId === undefined) return;
    if (slotId < this.variables.size()) {
      this.variables.set(slotId, this.seedForSlot(slotId));
    }
  }

  /**
   * Reset every slot to a fresh copy of its type's starting value, or to
   * holding no value when the type declares none, while preserving the program-derived slot layout
   * (slot ids and `varSlotByName` mappings remain stable).
   */
  clearVariables(): void {
    for (let i = 0; i < this.variables.size(); i++) {
      this.variables.set(i, this.seedForSlot(i));
    }
  }

  /**
   * What `slotId` holds before anything writes to it: a fresh copy of the
   * starting value the program gives it, or {@link EMPTY_SLOT} when it gives none.
   */
  private seedForSlot(slotId: number): Value {
    const initIdx = variableInitAt(this.program, slotId);
    return initIdx === NO_VARIABLE_INIT ? EMPTY_SLOT : freshSeed(this.program.constantPools.values.get(initIdx));
  }

  /**
   * Read a variable by its compiler-assigned slot id. Returns the slot's
   * starting value until something writes to it, and `NIL_VALUE` when the slot
   * is out of range or its type declares no starting value. Called by the
   * VM dispatch loop on every `LOAD_VAR_SLOT`.
   */
  getVariableBySlot(slotId: number): Value {
    if (slotId < 0 || slotId >= this.variables.size()) return NIL_VALUE;
    const v = this.variables.get(slotId);
    return v === EMPTY_SLOT ? NIL_VALUE : v;
  }

  /**
   * Write a variable by its compiler-assigned slot id. Called by the VM
   * dispatch loop on every `STORE_VAR_SLOT`. Out-of-range slot ids are
   * a compiler / linker bug; the VM enforces bounds against
   * `program.variableNames.size()` before calling this.
   */
  setVariableBySlot(slotId: number, value: Value): void {
    if (slotId < 0) return;
    while (this.variables.size() <= slotId) {
      this.variables.push(EMPTY_SLOT);
    }
    this.variables.set(slotId, value);
  }

  /**
   * Read a System's state by its store slot. Returns `NIL_VALUE` if the slot is
   * out of range or has never been written. Called by the VM on `LOAD_SYSTEM_VAR`.
   */
  getSystemVarBySlot(slotId: number): Value {
    if (slotId < 0 || slotId >= this.systemStore.size()) return NIL_VALUE;
    return this.systemStore.get(slotId);
  }

  /**
   * Write a System's state by its store slot. Grows the store lazily. Writes by
   * reference (no deep copy): a System's state struct mutates in place. Called
   * by the VM on `STORE_SYSTEM_VAR`.
   */
  setSystemVarBySlot(slotId: number, value: Value): void {
    if (slotId < 0) return;
    while (this.systemStore.size() <= slotId) {
      this.systemStore.push(NIL_VALUE);
    }
    this.systemStore.set(slotId, value);
  }

  /**
   * Copy the variables for a runtime that replaces this one. A variable that
   * holds nothing, or a value that means something in this runtime alone
   * ({@link isPortableValue}), is left out. Call {@link stop} first, so that
   * what the page's deactivation hooks write is in the snapshot.
   */
  snapshotVariables(): VariableSnapshot {
    const values = new Dict<string, Value>();
    const copies = new Dict<Value, Value>();
    this.varSlotByName.forEach((slotId, name) => {
      const value = this.variables.get(slotId);
      if (value === EMPTY_SLOT || !isPortableValue(value)) return;
      values.set(name, copyWithContainers(value, copies));
    });
    return { values, structTypes: this.structTypes };
  }

  // -------------------------------------------------------------------------
  // Activation / deactivation hook drivers
  // -------------------------------------------------------------------------

  /**
   * Run the host-binding activation hook for a call site.
   */
  private runHostActivationHook(callSiteId: number, onPageEntered: (ctx: ExecutionContext) => void): void {
    const executionContext = this.executionContext;
    const previousCallSiteId = executionContext.currentCallSiteId;
    const previousRuleFuncId = executionContext.currentRuleFuncId;

    executionContext.currentCallSiteId = callSiteId;
    executionContext.currentRuleFuncId = undefined;

    try {
      onPageEntered(executionContext);
    } finally {
      executionContext.currentCallSiteId = previousCallSiteId;
      executionContext.currentRuleFuncId = previousRuleFuncId;
    }
  }

  /**
   * Run the host-binding initializer hook for a call site.
   */
  private runHostInitializerHook(callSiteId: number, onInitialized: (ctx: ExecutionContext) => void): void {
    const executionContext = this.executionContext;
    const previousCallSiteId = executionContext.currentCallSiteId;
    const previousRuleFuncId = executionContext.currentRuleFuncId;

    executionContext.currentCallSiteId = callSiteId;
    executionContext.currentRuleFuncId = undefined;

    try {
      onInitialized(executionContext);
    } finally {
      executionContext.currentCallSiteId = previousCallSiteId;
      executionContext.currentRuleFuncId = previousRuleFuncId;
    }
  }

  /**
   * Run the bytecode initializer hook for an action.
   */
  private runBytecodeInitializerHook(action: BytecodeExecutableAction, actionSlot: number, callSiteId: number): void {
    if (action.initializerFuncId === undefined) return;
    this.runBytecodeHook(action, actionSlot, callSiteId, action.initializerFuncId, "initialization");
  }

  /**
   * Run the bytecode activation hook for an action.
   */
  private runBytecodeActivationHook(action: BytecodeExecutableAction, actionSlot: number, callSiteId: number): void {
    if (action.activationFuncId === undefined) return;
    this.runBytecodeHook(action, actionSlot, callSiteId, action.activationFuncId, "activation");
  }

  /**
   * Run the bytecode deactivation hook for an action.
   */
  private runBytecodeDeactivationHook(action: BytecodeExecutableAction, actionSlot: number, callSiteId: number): void {
    if (action.deactivationFuncId === undefined) return;
    this.runBytecodeHook(action, actionSlot, callSiteId, action.deactivationFuncId, "deactivation");
  }

  /**
   * Run the host-binding deactivation hook for a call site.
   */
  private runHostDeactivationHook(callSiteId: number, onPageExited: (ctx: ExecutionContext) => void): void {
    const executionContext = this.executionContext;
    const previousCallSiteId = executionContext.currentCallSiteId;
    const previousRuleFuncId = executionContext.currentRuleFuncId;

    executionContext.currentCallSiteId = callSiteId;
    executionContext.currentRuleFuncId = undefined;

    try {
      onPageExited(executionContext);
    } finally {
      executionContext.currentCallSiteId = previousCallSiteId;
      executionContext.currentRuleFuncId = previousRuleFuncId;
    }
  }

  /**
   * Spawn a synchronous fiber for a hook function and run it to completion.
   * Throws a platform {@link Error} if the fiber faults or suspends.
   */
  private runBytecodeHook(
    action: BytecodeExecutableAction,
    actionSlot: number,
    callSiteId: number,
    funcId: number,
    label: string
  ): void {
    const executionContext = this.executionContext;
    const vm = this.vm;
    const scheduler = this.scheduler;

    const hookContext: ExecutionContext = {
      ...executionContext,
      currentCallSiteId: callSiteId,
      currentRuleFuncId: undefined,
    };
    const hookFiber = vm.spawnFiber(this.nextInlineFiberId--, funcId, List.empty(), hookContext);
    const hookFrame = hookFiber.frames.get(0)!;
    hookFrame.actionBinding = {
      actionSlot,
      actionKey: action.descriptor.key,
      callSiteId,
      isAsync: false,
    };
    hookFiber.instrBudget = this.schedulerConfig.hookBudget;

    const result = vm.runFiber(hookFiber, scheduler);
    if (result.status === VmStatus.FAULT) {
      throw new Error(`Page ${label} for action '${action.descriptor.key}' faulted: ${result.error.message}`);
    }
    if (result.status !== VmStatus.DONE) {
      throw new Error(`Page ${label} for action '${action.descriptor.key}' cannot suspend`);
    }
  }

  /**
   * Wire variable storage to the program's `variableNames` pool.
   * Allocates one slot per pool entry and builds a fresh name->slot map. A slot
   * takes the value `previousVariables` holds under its name. Every other slot
   * starts at a fresh copy of its type's starting value, or holds no value when
   * the type declares none.
   */
  private installVariableTable(previousVariables?: VariableSnapshot): void {
    const programVariableNames = this.program.variableNames;
    const newSize = programVariableNames.size();
    const newValues = List.empty<Value>();
    const newSlots = new Dict<string, number>();
    for (let i = 0; i < newSize; i++) {
      const name = programVariableNames.get(i)!;
      newSlots.set(name, i);
      newValues.push(previousVariables?.values.get(name) ?? this.seedForSlot(i));
    }

    this.variables = newValues;
    this.varSlotByName = newSlots;
  }

  // -------------------------------------------------------------------------
  // Page lifecycle FSM
  // -------------------------------------------------------------------------

  /** Enable or disable the brain's tick loop. */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  /** Returns `true` if the brain is enabled. */
  isEnabled(): boolean {
    return this.enabled;
  }

  /** Pause execution until `clearInterrupt` is called. */
  interrupt(): void {
    this.interrupted = true;
  }

  /** Resume execution after a call to `interrupt`. */
  clearInterrupt(): void {
    this.interrupted = false;
  }

  /** Returns `true` if the brain has been interrupted and has not yet been cleared. */
  isInterrupted(): boolean {
    return this.interrupted;
  }

  /**
   * Request a page change by zero-based page index. If `pageIndex` equals the
   * current page, triggers a restart instead. An index that names no page --
   * outside the brain's pages, or not a whole number -- is a no-op: the
   * current page stays active and no request is pending.
   */
  requestPageChange(pageIndex: number): void {
    if (!this.isValidPageIndex(pageIndex)) {
      return;
    }
    if (pageIndex === this.currentPageIndex) {
      this.requestPageRestart();
      return;
    }
    this.desiredPageIndex = pageIndex;
    this.cancelActiveFibers();
  }

  /**
   * Request a page change by stable page identifier (UUID), falling back to a
   * page-name lookup. A no-op when no page carries the identifier or the name.
   */
  requestPageChangeByPageId(pageId: string): void {
    const idx = this.pageIdToIndex.get(pageId);
    if (idx !== undefined) {
      this.requestPageChange(idx);
      return;
    }
    this.requestPageChangeByName(pageId);
  }

  /** Request a page change by page name. A no-op when no page carries the name. */
  requestPageChangeByName(name: string): void {
    const idx = this.pageNameToIndex.get(name);
    if (idx !== undefined) {
      this.requestPageChange(idx);
    }
  }

  /** Request that the current page restart at the next tick. */
  requestPageRestart(): void {
    this.restartPageRequested = true;
    this.cancelActiveFibers();
  }

  /** Returns the stable page identifier (UUID) of the current page, or `""` if none. */
  getCurrentPageId(): string {
    if (!this.isValidPageIndex(this.currentPageIndex)) return "";
    const meta = this.pageMetadata.get(this.currentPageIndex);
    return meta ? meta.pageId : "";
  }

  /** Returns the stable page identifier (UUID) of the most recently deactivated page. */
  getPreviousPageId(): string {
    if (!this.isValidPageIndex(this.previousPageIndex)) {
      return this.getCurrentPageId();
    }
    const meta = this.pageMetadata.get(this.previousPageIndex);
    return meta ? meta.pageId : this.getCurrentPageId();
  }

  /**
   * Begin execution. Resets all FSM state and the clock (`time`, `dt`,
   * `currentTick`) to 0, then activates one page as just entered: the page of
   * `place`, or the first page when `place` is omitted or its page is not in
   * the program. Must be called after construction and before `think`.
   *
   * @param place - Where the run this one continues stood. Its previous page, where the program has it, is what
   *   {@link getPreviousPageId} returns.
   */
  startup(place?: BrainPlace): void {
    this.started = true;
    this.stoppedPlace = undefined;
    this.currentPageIndex = this.desiredPageIndex = this.pageIndexOf(place?.pageId) ?? 0;
    this.previousPageIndex = this.pageIndexOf(place?.previousPageId) ?? -1;
    this.restartPageRequested = false;
    this.lastThinkTime = 0;
    this.executionContext.time = 0;
    this.executionContext.dt = 0;
    this.executionContext.currentTick = 0;
    this.interrupted = false;

    this.runSystemInits();

    if (this.pageMetadata.size() > 0) {
      this.activatePage(this.currentPageIndex);
    }
  }

  /** {@link stop}, forget where the run stood, and return every variable to its starting value. */
  shutdown(): void {
    this.stop();
    this.stoppedPlace = undefined;
    this.clearVariables();
  }

  /**
   * Where the last run stood when {@link stop} ended it, for the
   * {@link startup} of a runtime that replaces this one. `undefined` while the
   * runtime is started, before its first startup, and after {@link shutdown}.
   */
  getStoppedPlace(): BrainPlace | undefined {
    return this.stoppedPlace;
  }

  /** Where the run stands. A page change that is requested and not yet taken counts as taken. */
  private currentPlace(): BrainPlace | undefined {
    const page = this.pageMetadata.at(this.desiredPageIndex);
    if (!page) return undefined;
    const switching = this.desiredPageIndex !== this.currentPageIndex;
    const previousIndex = switching ? this.currentPageIndex : this.previousPageIndex;
    const previous = this.isValidPageIndex(previousIndex) ? this.pageMetadata.get(previousIndex) : undefined;
    return { pageId: page.pageId, previousPageId: previous?.pageId };
  }

  private pageIndexOf(pageId: string | undefined): number | undefined {
    return pageId === undefined ? undefined : this.pageIdToIndex.get(pageId);
  }

  /**
   * Halt execution and keep the brain variables. Runs deactivation hooks for
   * the current page, cancels all active fibers, and clears callsite state and
   * rule variables. Does nothing when the runtime is not started.
   */
  stop(): void {
    if (!this.started) return;
    this.started = false;
    // Read first: a deactivation hook can request a page.
    this.stoppedPlace = this.currentPlace();
    this.deactivateCurrentPage();
    this.vm.shutdown();
    this.callsiteStore.clearAll();
    this.ruleVariableStores.clear();
  }

  /**
   * Advance the brain by one tick. Stamps the clock (`time`, `dt`,
   * `currentTick`) first, then carries out a pending page change with its
   * hooks, then runs the current page's rules; a hook and the rules of one
   * think read the same clock.
   *
   * @param currentTime - The host's own clock in milliseconds, never decreasing from one think to the next.
   */
  think(currentTime: number): void {
    if (!this.enabled || this.interrupted || !this.pageMetadata.size()) return;

    const executionContext = this.executionContext;
    executionContext.dt = this.lastThinkTime === 0 ? 0 : currentTime - this.lastThinkTime;
    executionContext.time = currentTime;
    executionContext.currentTick += 1;

    if (this.restartPageRequested) {
      this.restartPageRequested = false;
    }

    if (this.currentPageIndex !== this.desiredPageIndex) {
      this.deactivateCurrentPage();

      this.previousPageIndex = this.currentPageIndex;
      this.currentPageIndex = this.desiredPageIndex;

      if (this.isValidPageIndex(this.currentPageIndex)) {
        this.activatePage(this.currentPageIndex);
      }
    }

    if (this.isValidPageIndex(this.currentPageIndex)) {
      this.thinkPage();
    }

    this.lastThinkTime = currentTime;
  }

  /**
   * Activate a page by running its action hooks and spawning fibers for root rules.
   * Emits `page_activated` after fibers are spawned; the facade's event subscriber
   * calls `BrainPage.activate()` synchronously inside the emit.
   */
  private activatePage(pageIndex: number): void {
    const meta = this.pageMetadata.at(pageIndex);
    if (!meta) return;

    this.activeRuleFiberIds = List.empty();

    for (let i = 0; i < meta.actionCallSites.size(); i++) {
      const site = meta.actionCallSites.get(i)!;

      if (site.binding === "host") {
        const action = this.executionContext.services.runtime.actions.getById(site.actionId);
        if (!action || action.binding !== "host") {
          continue;
        }
        if (action.onInitialized) {
          const newlyAllocated = this.callsiteStore.ensure(site.callSiteId);
          if (newlyAllocated) {
            this.runHostInitializerHook(site.callSiteId, action.onInitialized);
          }
        }
        if (action.onPageEntered) {
          this.runHostActivationHook(site.callSiteId, action.onPageEntered);
        }
        continue;
      }

      const actions = this.program.actions;
      const action = actions ? actions.get(site.actionSlot) : undefined;
      if (!action) {
        continue;
      }
      if (action.initializerFuncId !== undefined) {
        const newlyAllocated = this.callsiteStore.ensure(site.callSiteId);
        if (newlyAllocated) {
          this.runBytecodeInitializerHook(action, site.actionSlot, site.callSiteId);
        }
      }
      if (action.activationFuncId !== undefined) {
        this.runBytecodeActivationHook(action, site.actionSlot, site.callSiteId);
      }
    }

    this.executionContext.currentCallSiteId = undefined;
    this.executionContext.currentRuleFuncId = undefined;

    for (let i = 0; i < meta.rootRuleFuncIds.size(); i++) {
      const funcId = meta.rootRuleFuncIds.get(i)!;
      const fiberId = this.scheduler.spawn(funcId, List.empty(), this.executionContext);
      this.activeRuleFiberIds.push({ funcId, fiberId });
    }

    this.emitter_.emit("page_activated", { pageIndex });
  }

  /**
   * Cancel all active fibers for the current page: every root-rule fiber, then
   * every child-rule fiber spawned beneath them, then every fiber running the
   * body of an asynchronous bytecode action those rules dispatched, whose
   * pending handle is cancelled with it. The newness of the rules is forgotten
   * with them, so the page starts afresh when it is next entered or restarted.
   */
  private cancelActiveFibers(): void {
    for (let i = 0; i < this.activeRuleFiberIds.size(); i++) {
      const entry = this.activeRuleFiberIds.get(i)!;
      if (entry.fiberId !== undefined) {
        this.scheduler.cancel(entry.fiberId);
      }
    }
    this.scheduler.cancelChildRuleFibers();
    this.scheduler.cancelActionBodyFibers();
    this.executionContext.services.brain.ruleNewness.reset();
  }

  /**
   * Deactivate the current page by running its actions' deactivation hooks
   * and then cancelling its fibers. Emits `page_deactivated` after hooks and
   * fiber-cancel; the facade's event subscriber calls `BrainPage.deactivate()`
   * synchronously inside the emit.
   */
  private deactivateCurrentPage(): void {
    this.runDeactivationHooksForCurrentPage();

    this.cancelActiveFibers();
    this.activeRuleFiberIds = List.empty();
    this.executionContext.currentCallSiteId = undefined;
    this.executionContext.currentRuleFuncId = undefined;

    if (this.isValidPageIndex(this.currentPageIndex)) {
      this.emitter_.emit("page_deactivated", { pageIndex: this.currentPageIndex });
    }
  }

  private runDeactivationHooksForCurrentPage(): void {
    if (!this.isValidPageIndex(this.currentPageIndex)) return;
    const meta = this.pageMetadata.at(this.currentPageIndex);
    if (!meta) return;

    for (let i = 0; i < meta.actionCallSites.size(); i++) {
      const site = meta.actionCallSites.get(i)!;

      if (site.binding === "host") {
        const action = this.executionContext.services.runtime.actions.getById(site.actionId);
        if (action && action.binding === "host" && action.onPageExited) {
          this.runHostDeactivationHook(site.callSiteId, action.onPageExited);
        }
        continue;
      }

      const actions = this.program.actions;
      const action = actions ? actions.get(site.actionSlot) : undefined;
      if (!action) continue;
      if (action.deactivationFuncId !== undefined) {
        this.runBytecodeDeactivationHook(action, site.actionSlot, site.callSiteId);
      }
    }
  }

  /**
   * Execute one frame of the current page's rules on the clock `think` has
   * stamped: respawn each finished root rule, run one scheduler round, run the
   * Systems' `think`, and collect finished fibers.
   */
  private thinkPage(): void {
    for (let i = 0; i < this.activeRuleFiberIds.size(); i++) {
      const entry = this.activeRuleFiberIds.get(i)!;
      // A root rule re-fires only once it is dead and no descendant child-rule
      // fiber is still in flight (the rule quiesces while a child it spawned is
      // parked).
      const dead = this.shouldRespawnFiber(entry.fiberId);
      const heldByDescendant = dead && this.scheduler.hasLiveDescendantOfRoot(entry.funcId);

      if (heldByDescendant) {
        this.emitter_.emit("root_rule_quiesced", { ruleFuncId: entry.funcId });
        continue;
      }
      if (dead) {
        const newFiberId = this.scheduler.spawn(entry.funcId, List.empty(), this.executionContext);
        entry.fiberId = newFiberId;
      }
    }

    this.scheduler.tick();
    this.runSystemThinks();
    this.scheduler.gc();
  }

  /**
   * Run every registered System's `init` once, in registration order. State
   * persists for the brain instance lifetime; `init` runs before the first
   * page activation, rule, or `think`.
   */
  private runSystemInits(): void {
    const systems = this.program.systems;
    if (!systems) return;
    for (let i = 0; i < systems.size(); i++) {
      const initFuncId = systems.get(i)!.initFuncId;
      if (initFuncId !== undefined) {
        this.runSystemFunction(initFuncId, "init");
      }
    }
  }

  /**
   * Run every registered System's `think` once, in registration order. Runs
   * every think regardless of the active page; state persists across page
   * switches.
   */
  private runSystemThinks(): void {
    const systems = this.program.systems;
    if (!systems) return;
    for (let i = 0; i < systems.size(); i++) {
      const thinkFuncId = systems.get(i)!.thinkFuncId;
      if (thinkFuncId !== undefined) {
        this.runSystemFunction(thinkFuncId, "think");
      }
    }
  }

  /**
   * Spawn a synchronous fiber for a System lifecycle function and run it to
   * completion. The function receives the injected `ctx` as its sole argument.
   * Throws a platform {@link Error} if the fiber faults or suspends (a System
   * `init` / `think` may not await).
   */
  private runSystemFunction(funcId: number, label: string): void {
    const fiber = this.vm.spawnFiber(this.nextInlineFiberId--, funcId, List.empty(), this.executionContext);
    fiber.instrBudget = this.schedulerConfig.hookBudget;

    const result = this.vm.runFiber(fiber, this.scheduler);
    if (result.status === VmStatus.FAULT) {
      throw new Error(`System ${label} faulted: ${result.error.message}`);
    }
    if (result.status !== VmStatus.DONE) {
      throw new Error(`System ${label} cannot suspend`);
    }
  }

  /**
   * Check if a fiber needs to be respawned (completed, faulted, or cancelled).
   */
  private shouldRespawnFiber(fiberId: number | undefined): boolean {
    if (fiberId === undefined) return true;
    const fiber = this.scheduler.getFiber(fiberId);
    if (!fiber) return true;

    return fiber.state === FiberState.DONE || fiber.state === FiberState.FAULT || fiber.state === FiberState.CANCELLED;
  }

  /** True when `pageIndex` names a page: a whole number inside the brain's pages. */
  private isValidPageIndex(pageIndex: number): boolean {
    return pageIndex >= 0 && pageIndex < this.pageMetadata.size() && MathOps.floor(pageIndex) === pageIndex;
  }
}

/**
 * A fresh copy of the pooled starting value `zero` for storing in a variable
 * slot: a struct copies into a new struct cell, field by field and
 * recursively, so no slot ever holds the pooled constant or shares a cell
 * with another slot; any other value is immutable and returned as is.
 */
function freshSeed(zero: Value): Value {
  if (!isStructValue(zero)) return zero;
  const fields = List.empty<Value>();
  const source = zero.v;
  if (source) {
    for (let i = 0; i < source.size(); i++) {
      fields.push(freshSeed(source.get(i)));
    }
  }
  return { t: NativeType.Struct, typeId: zero.typeId, v: fields };
}

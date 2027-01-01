import type { ReadonlyList } from "../platform/list";
import type { ActionDescriptor } from "./function-defs";
import type { PlatformServices } from "./services";
import { mkOutputVarKey } from "./tile-ids";
import type { TypeId } from "./type-defs";
import type { AsyncHandle, Value } from "./value";

/** Action binding implemented by a host (sync or async) function. */
export interface HostActionBinding {
  binding: "host";
  descriptor: ActionDescriptor;
  /**
   * Author-assigned stable numeric action id, validated by the brain action
   * registry at registration: a non-negative integer, unique across the
   * registry's host actions, and inside the registering owner's range. Used
   * by `HOST_ACTION_CALL` / `HOST_ACTION_CALL_ASYNC` dispatch via the
   * registry's `getById`. Once assigned, never changed or reused.
   */
  id: number;
  /**
   * Invoked exactly once per `(brainInstance, callSiteId)`, on the first
   * activation that allocates the call site, before {@link onPageEntered}
   * fires for the same activation. Symmetric to the bytecode
   * {@link BytecodeExecutableAction.initializerFuncId} hook. Cleared by
   * `services.callsite.reset(callSiteId)` (re-runs on the next activation)
   * and by `Brain.shutdown()` (re-runs on the next `Brain.startup()`).
   * Soft `requestPageRestart` does not re-fire this hook.
   */
  onInitialized?: (ctx: ExecutionContext) => void;
  /**
   * Invoked every time the action's owning page is activated, with the
   * action's call site bound on `ctx.currentCallSiteId`. Symmetric to
   * {@link onPageExited}.
   */
  onPageEntered?: (ctx: ExecutionContext) => void;
  /**
   * Invoked every time the action's owning page is deactivated, before the
   * page's fibers are cancelled. Runs with `ctx.currentCallSiteId` bound to
   * the action's call site so the hook can inspect or clear per-call-site
   * host state via `ctx.services.brain.callsite.getHostState` /
   * `setHostState` / `clearHostState`.
   */
  onPageExited?: (ctx: ExecutionContext) => void;
  execSync?: (ctx: ExecutionContext, args: ReadonlyList<Value>) => Value;
  execAsync?: (ctx: ExecutionContext, args: ReadonlyList<Value>, handle: AsyncHandle) => void;
  /**
   * When true, `HOST_ACTION_CALL_ASYNC` allocates this action's handles outside
   * the runtime's `maxHandles` accounting: the dispatch skips the capacity
   * check and the handle is not counted while live. Set it only on an action
   * whose live pending handles the runtime bounds by construction. Absent or
   * false means the ordinary capped allocation.
   */
  uncappedHandles?: boolean;
}

/**
 * Bytecode-backed action ready for VM execution.
 *
 * `entryFuncId` is the action body invoked on every `ACTION_CALL` /
 * `ACTION_CALL_ASYNC`. The three lifecycle hooks below are independent and
 * may all be set, all be unset, or any combination. Each is `undefined`
 * when the action has no hook for that lifetime stage; numeric `0` is a
 * real `funcId`, so `undefined` is the only "no hook" sentinel.
 */
export interface BytecodeExecutableAction {
  binding: "bytecode";
  descriptor: ActionDescriptor;
  entryFuncId: number;
  /**
   * Runs exactly once per `(brainInstance, callSiteId)`, on the first
   * allocation of the call site (or after an explicit
   * `services.callsite.reset`). Backs the module-level code of
   * user-language actions.
   */
  initializerFuncId?: number;
  /**
   * Runs every time the action's owning page is activated, after
   * {@link initializerFuncId} on the first activation that allocates the
   * call site. Symmetric to the host {@link HostActionBinding.onPageEntered}
   * hook.
   */
  activationFuncId?: number;
  /**
   * Runs every time the action's owning page is deactivated, before the
   * page's fibers are cancelled. Symmetric to the host
   * {@link HostActionBinding.onPageExited} hook.
   */
  deactivationFuncId?: number;
  numStateSlots: number;
}

/**
 * Execution context passed to host functions and bytecode dispatch paths.
 *
 * Provides id-keyed and slot-indexed access to per-tick scalar anchors
 * (`time`, `dt`, `currentTick`), the currently-executing call site / rule,
 * and program-global variable slot storage. Brain, rule and per-call-site
 * state is reached by id through the {@link PlatformServices} ops on
 * `services`.
 *
 * Apps may extend this interface (e.g. sim's `ActorExecutionContext`) to
 * carry app-specific payloads through the `data` field; the base shape
 * stays portable across constrained-target VM implementations.
 */
export interface ExecutionContext {
  /**
   * Per-VM service aggregate exposing program-table lookups, brain/rule
   * variable storage, page lifecycle, RNG, and per-callsite state
   * (slots and host-owned cell). Host functions reach into runtime
   * services through this field.
   */
  services: PlatformServices;

  /**
   * Read a variable by its compiler-assigned slot index. The slot index is
   * the operand of `LOAD_VAR_SLOT` and corresponds to a position in the
   * loaded program's `variableNames` list. Returns the slot's current value,
   * which is its type's starting value until something writes to it, or
   * `NIL_VALUE` when the slot is out of range or its type declares no
   * starting value.
   *
   * @param slotId - Slot index assigned by the compiler
   */
  getVariableBySlot(slotId: number): Value;

  /**
   * Write a variable by its compiler-assigned slot index. The slot index is
   * the operand of `STORE_VAR_SLOT` and corresponds to a position in the
   * loaded program's `variableNames` list.
   *
   * @param slotId - Slot index assigned by the compiler
   * @param value - The value to store
   */
  setVariableBySlot(slotId: number, value: Value): void;

  /**
   * Read a System's state by its compiler-assigned store slot. The slot index
   * is the operand of `LOAD_SYSTEM_VAR` and indexes the brain-global System
   * store, a namespace separate from `variableNames`. Returns the slot's
   * current value, or `NIL_VALUE` if the slot has never been written.
   *
   * @param slotId - System store slot assigned by the linker
   */
  getSystemVarBySlot(slotId: number): Value;

  /**
   * Write a System's state by its compiler-assigned store slot. The slot index
   * is the operand of `STORE_SYSTEM_VAR`. The value is written by reference
   * (no deep copy), so a System's state struct mutates in place across
   * methods, `think`, and callsites.
   *
   * @param slotId - System store slot assigned by the linker
   * @param value - The value to store
   */
  setSystemVarBySlot(slotId: number, value: Value): void;

  /**
   * Optional application-specific data attached to the execution context.
   * Allows host functions (sensors, actuators) to reach environment-specific
   * state without coupling the core VM to application-specific types.
   *
   * Type is `unknown` to maintain cross-platform compatibility; consumers
   * use type guards or assertions when accessing this field.
   */
  data?: unknown;

  /**
   * The call site being executed. Before each host call, action call and
   * lifecycle hook the VM binds it to that call's site, which inside an action
   * body is one per placement of the body ("Callsite-id binding discipline" of
   * the VM contract); at the start of each fiber slice and after each host or
   * action call returns, to the call site of the innermost action body the
   * fiber runs, or `undefined` when it runs none; a lifecycle hook leaves it as
   * it found it. Host functions use it with `ctx.services.brain.callsite` to
   * reach per-call-site host state.
   */
  currentCallSiteId?: number;

  /**
   * The funcId of the rule being executed, or `undefined` outside any rule
   * and in a lifecycle hook; for an action body, the rule that dispatched it.
   * The VM binds it from the running fiber's frames at the start of each fiber
   * slice and around each host or action call.
   */
  currentRuleFuncId?: number;

  /**
   * In the body of an asynchronous bytecode action, whether the body is new:
   * its rule was new in the think that dispatched it, and the body is in its
   * first fiber slice. `undefined` in every other fiber. The VM binds it from
   * the running fiber at the start of each fiber slice. Ask through
   * {@link isCurrentRuleNew}.
   */
  currentActionBodyNew?: boolean;

  /**
   * The time `think()` was given for the current think: the host's own clock,
   * in milliseconds. Stamped at the start of each think; `startup()` sets it
   * to 0.
   */
  time: number;

  /**
   * Milliseconds from the previous think's `time` to this one's, 0 on the
   * first think after startup. Stamped at the start of each think; `startup()`
   * sets it to 0.
   */
  dt: number;

  /**
   * Ordinal of the current think, counted from 1 after startup. Stamped at the
   * start of each think; `startup()` sets it to 0.
   */
  currentTick: number;
}

// ============================================================================
// Rule Variable Helper Functions
// ============================================================================

/**
 * Read a rule-scoped variable by name from the rule currently being executed.
 * Returns `NIL_VALUE` when execution is not inside any rule (i.e.
 * {@link ExecutionContext.currentRuleFuncId} is `undefined`) or when the
 * named variable has never been written.
 *
 * The optional type parameter `T` narrows the return type for callers that
 * know the expected `Value` shape; the runtime does not validate the cast,
 * so callers must guard against `NIL_VALUE` when reads can be absent.
 *
 * @param ctx - The execution context
 * @param name - The variable name as authored on the rule
 */
export function getRuleVariable<T extends Value = Value>(ctx: ExecutionContext, name: string): T {
  return ctx.services.brain.ruleVars.getByName(ctx.currentRuleFuncId, name) as T;
}

/**
 * Write a rule-scoped variable by name on the rule currently being executed.
 * No-op when execution is not inside any rule (i.e.
 * {@link ExecutionContext.currentRuleFuncId} is `undefined`).
 *
 * @param ctx - The execution context
 * @param name - The variable name as authored on the rule
 * @param value - The value to store
 */
export function setRuleVariable(ctx: ExecutionContext, name: string, value: Value): void {
  ctx.services.brain.ruleVars.setByName(ctx.currentRuleFuncId, name, value);
}

/**
 * Write a built-in action's named, typed output for the current evaluation. Sugar
 * over {@link setRuleVariable} keyed by {@link mkOutputVarKey}; the matching
 * output value-tile reads the same backing rule variable, in the writing rule or
 * any rule below it. Pass `NIL_VALUE` to clear an output.
 *
 * @param ctx - The execution context
 * @param typeId - The output's resolved {@link TypeId}
 * @param name - The output name as declared on the action's descriptor
 * @param value - The value to store
 */
export function setSensorOutput(ctx: ExecutionContext, typeId: TypeId, name: string, value: Value): void {
  setRuleVariable(ctx, mkOutputVarKey(typeId, name), value);
}

/**
 * Read the WHEN result, the reserved `__whenResult` rule variable: the current
 * rule's own where it holds one, else the nearest enclosing rule's that holds
 * one, else `NIL_VALUE`. A rule holds one from its WHEN gate to its next
 * `WHEN_START`. So a read in a DO section gets the rule's own; a read in a WHEN
 * section gets the enclosing rule's, the value of the firing that spawned the
 * rule, and nil in a root rule; a rule with no WHEN section passes the read on.
 *
 * @param ctx - The execution context
 */
export function getWhenResult(ctx: ExecutionContext): Value {
  return ctx.services.brain.ruleVars.getByName(ctx.currentRuleFuncId, "__whenResult");
}

/**
 * Set the current rule's own WHEN result, which {@link getWhenResult} then
 * reads in that rule's DO section and in the rules below it that hold none of
 * their own. No-op when execution is not inside any rule.
 *
 * @param ctx - The execution context
 * @param value - The value to store
 */
export function setWhenResult(ctx: ExecutionContext, value: Value): void {
  ctx.services.brain.ruleVars.setByName(ctx.currentRuleFuncId, "__whenResult", value);
}

/**
 * Whether the rule currently being executed is new in this think: its WHEN
 * passed and did not pass when last checked, or a rule that encloses it is new.
 * A `then` rule is as new as the rule it follows. The body of an asynchronous
 * bytecode action, which starts in a later think than its dispatch, is as new as
 * its rule was at the dispatch. False outside any rule, and false again from the
 * next think on, so in code that awaited across thinks.
 *
 * @param ctx - The execution context
 */
export function isCurrentRuleNew(ctx: ExecutionContext): boolean {
  if (ctx.currentRuleFuncId !== undefined && ctx.currentActionBodyNew !== undefined) {
    return ctx.currentActionBodyNew;
  }
  return ctx.services.brain.ruleNewness.isNew(ctx.currentRuleFuncId, ctx.currentTick);
}

// ============================================================================
// Call-Site Host State Helper Functions
// ============================================================================

/**
 * Read the host-owned state attached to the current call site, or
 * `undefined` if no state has been written. The call site is
 * {@link ExecutionContext.currentCallSiteId}, which the runtime binds during a
 * `HOST_CALL`, `HOST_CALL_ASYNC`, `HOST_CALL_DETACHED`, `HOST_ACTION_CALL` or
 * `HOST_ACTION_CALL_ASYNC` and during a host lifecycle hook. Raises when
 * `currentCallSiteId` is `undefined`. `T` narrows the return type; the
 * runtime does not validate the cast.
 *
 * @param ctx - The execution context
 */
export function getCallSiteState<T>(ctx: ExecutionContext): T | undefined {
  return ctx.services.brain.callsite.getHostState(ctx.currentCallSiteId) as T | undefined;
}

/**
 * Write the host-owned state attached to the current call site, bound as
 * {@link getCallSiteState} says. The state persists for the lifetime of the
 * brain instance and survives page deactivation/reactivation; use
 * {@link clearCallSiteState} from an `onPageExited` hook to drop it. Raises
 * when `currentCallSiteId` is `undefined`, and writes nothing.
 *
 * @param ctx - The execution context
 * @param value - The host-owned state to store
 */
export function setCallSiteState(ctx: ExecutionContext, value: unknown): void {
  ctx.services.brain.callsite.setHostState(ctx.currentCallSiteId, value);
}

/**
 * Drop the host-owned state attached to the current call site, bound as
 * {@link getCallSiteState} says. Subsequent {@link getCallSiteState} calls
 * return `undefined` until the next {@link setCallSiteState}. Raises when
 * `currentCallSiteId` is `undefined`, and drops nothing.
 *
 * @param ctx - The execution context
 */
export function clearCallSiteState(ctx: ExecutionContext): void {
  ctx.services.brain.callsite.clearHostState(ctx.currentCallSiteId);
}

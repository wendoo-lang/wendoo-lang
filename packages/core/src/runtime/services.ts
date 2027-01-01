import type { IBrainTileDefBuilder, ITileCatalog } from "../brain/interfaces/catalog";
import type { Localizer } from "../localization/localizer";
import type { ExecutionContext } from "./context";
import type { IConversionRegistry } from "./conversion-defs";
import type { IFunctionRegistry } from "./function-defs";
import type { IBrainActionRegistry } from "./host-bindings";
import type { IOperatorOverloads, IOperatorTable } from "./operator-defs";
import type { ProfileNumerics } from "./profile-numerics";
import type { RuleFiringState } from "./rule-services";
import type { ITypeRegistry } from "./type-defs";
import type { HandleId, Value } from "./value";

/**
 * Program-table lookups exposed to the VM and host functions. Allocations are
 * compile-time per the dense-state id allocation policy.
 */
export interface IProgramServices {
  /**
   * Resolve the rule that owns a function id. Returns the rule's own funcId
   * when `funcId` is itself a rule entry, or the enclosing rule's funcId for
   * functions nested inside a rule. Returns `undefined` for functions that
   * are not owned by any rule.
   */
  getRuleFuncIdForFunc(funcId: number): number | undefined;

  /**
   * Resolve an enum symbol's declared primitive value through the loaded
   * program's type table. Returns `undefined` when the program's type table
   * carries no enum entry for `typeId` or the entry has no symbol `key`.
   */
  getEnumSymbolValue(typeId: string, key: string): string | number | undefined;

  /**
   * Resolve the rule that immediately precedes `ruleFuncId` at its own nesting
   * level: the same parent for a child rule, the same page's root-rule run for
   * a root rule. Returns `undefined` when `ruleFuncId` is the first rule at its
   * level, or is not a rule the loaded program declares.
   */
  getPrecedingSiblingRuleFuncId(ruleFuncId: number): number | undefined;
}

/**
 * Brain-level variable storage keyed by variable name. Backs the
 * {@link BrainContext.getVariable} / {@link BrainContext.setVariable} host
 * functions and any host-side reads of program-global variables.
 */
export interface IBrainVariableServices {
  getByName(name: string): Value;
  setByName(name: string, value: Value): void;
  clearByName(name: string): void;
}

/**
 * Per-rule variable storage keyed by rule funcId and variable name. Backs the
 * {@link RuleContext.getVariable} / {@link RuleContext.setVariable} host
 * functions. When `ruleFuncId` is `undefined` (i.e. execution is not inside
 * a rule), reads return {@link NIL_VALUE} and writes are no-ops.
 */
export interface IRuleVariableServices {
  getByName(ruleFuncId: number | undefined, name: string): Value;
  setByName(ruleFuncId: number | undefined, name: string, value: Value): void;
  clearByName(ruleFuncId: number | undefined, name: string): void;
}

/**
 * Per-rule firing records keyed by rule funcId: the outcome of each rule's most
 * recent WHEN evaluation. The VM writes a record at the WHEN boundary opcodes --
 * `WHEN_START` marks the rule {@link RuleFiringState.EVALUATING}, and both gates
 * (`WHEN_END` and `WHEN_END_PRESENT`) store the outcome they computed. The
 * records are runtime-internal: they are never VM values, never serialized, and
 * never traced.
 */
export interface IRuleFiringServices {
  /**
   * The outcome of `ruleFuncId`'s most recent completed WHEN evaluation, or
   * {@link RuleFiringState.DID_FIRE} when the rule has never recorded one.
   */
  get(ruleFuncId: number): RuleFiringState;

  /**
   * Record `state` for `ruleFuncId`. A `ruleFuncId` of `undefined` (execution
   * is not inside a rule) is a no-op.
   */
  set(ruleFuncId: number | undefined, state: RuleFiringState): void;
}

/**
 * Which rules are new: a rule is new in the one think in which its WHEN passes
 * after it did not pass when last checked, and in a think in which the rule
 * above it in the rule tree is new. The first check after the page is entered
 * or restarted counts as following one that did not pass. A host function asks
 * through `isCurrentRuleNew`, which also answers for the body of an asynchronous
 * action. Newness is runtime-internal: never a VM value, never serialized, never traced.
 *
 * Every `tick` is the {@link ExecutionContext.currentTick} of the think the call
 * is made in.
 */
export interface IRuleNewnessServices {
  /**
   * Record that a WHEN check of `ruleFuncId` completed in think `tick`, and
   * whether it passed. Do not call it for an `otherwise` rule whose expression
   * was not evaluated because a rule above it in its ladder fired. A
   * `ruleFuncId` of `undefined` is a no-op.
   */
  recordCheck(ruleFuncId: number | undefined, passed: boolean, tick: number): void;

  /**
   * Make a `then` rule exactly as new in think `tick` as `subjectFuncId`, the
   * rule it follows. Call it each time the `then` rule starts to evaluate; the
   * check that follows makes the rule no newer.
   */
  followSubject(ruleFuncId: number, subjectFuncId: number, tick: number): void;

  /**
   * True when `ruleFuncId`, or a rule that encloses it, is new in think `tick`.
   * False for `undefined`: code outside every rule is never new.
   */
  isNew(ruleFuncId: number | undefined, tick: number): boolean;

  /** Forget every rule's checks, so that the next one of each rule counts as its first. */
  reset(): void;
}

/**
 * Rule-cluster liveness, the per-rule watcher slot behind the rule trigger, and
 * the per-rule abandonment mark that records a fault or cancellation in a
 * rule's cluster.
 *
 * A rule's cluster is its own fiber plus every fiber spawned beneath it;
 * membership is the static rule ancestry declared by `Program.ruleAncestors`.
 * Slots and marks are runtime-internal: never VM values, never serialized,
 * never traced.
 */
export interface IRuleCompletionServices {
  /**
   * True while any fiber in `ruleFuncId`'s cluster is live (runnable or
   * waiting), including the rule's own fiber.
   */
  hasLiveSubtree(ruleFuncId: number): boolean;

  /** The handle parked on `ruleFuncId`'s completion, or `undefined` when no rule watches it. */
  getWatcher(ruleFuncId: number): HandleId | undefined;

  /**
   * Park `handleId` on `ruleFuncId`'s completion, replacing any handle the slot
   * already holds.
   */
  setWatcher(ruleFuncId: number, handleId: HandleId): void;

  /** Empty `ruleFuncId`'s watcher slot. */
  clearWatcher(ruleFuncId: number): void;

  /**
   * True while `ruleFuncId`'s current firing has lost a fiber to a fault or a
   * cancellation anywhere in its cluster.
   */
  isAbandoned(ruleFuncId: number): boolean;

  /** Mark `ruleFuncId`'s current firing abandoned. */
  markAbandoned(ruleFuncId: number): void;

  /** Drop `ruleFuncId`'s abandonment mark, so it describes the firing starting now. */
  clearAbandoned(ruleFuncId: number): void;
}

/**
 * Page lifecycle operations (current/previous page query, page-change requests).
 * Backs the core page-related sensors and actuators.
 */
export interface IBrainPageServices {
  getCurrentPageId(): string;
  getPreviousPageId(): string;
  requestPageChange(pageIndex: number): void;
  requestPageChangeByPageId(pageId: string): void;
  requestPageRestart(): void;
}

/**
 * Random number generator. Lifetime and isolation (one-per-brain vs shared
 * across all brains in the process) are the host's choice; the runtime makes
 * no isolation guarantees.
 */
export interface IRngServices {
  /** Returns the next pseudo-random number in `[0, 1)`. */
  next(): number;
}

/**
 * Per-callsite runtime state, keyed by `callSiteId`.
 *
 * Each callsite carries two distinct kinds of state, both
 * brain-instance-scoped:
 *
 * - **Slots:** a typed pad of {@link Value} slots indexed by `slotIdx`,
 *   backing the bytecode `LOAD_CALLSITE_VAR` / `STORE_CALLSITE_VAR`
 *   opcodes that implement compiled-action local state. The slot list is
 *   allocated empty on first touch and grows on demand to cover the
 *   largest `slotIdx` ever written; reads of unwritten slots return
 *   {@link NIL_VALUE} without allocating.
 * - **Host state:** a single opaque cell of type `unknown`, used by host
 *   sensors, actuators and shapers (e.g. cooldown timers, consumption
 *   windows, the last bit `once` read) to persist private payloads across
 *   ticks at one call site.
 *
 * Both kinds share a single per-callsite record. The first {@link setSlot},
 * {@link setHostState}, or {@link ensure} for a `callSiteId` allocates the
 * record; {@link reset} drops both. {@link clearHostState} drops only the
 * host-state cell and leaves any slot list intact.
 *
 * Lifetime is brain-instance-scoped: callsite records survive page
 * deactivation / activation cycles and are dropped en masse on
 * `Brain.shutdown()`.
 */
export interface ICallsiteServices {
  /**
   * Mark the call site as touched, allocating an empty record if the
   * call site has not been touched before. Used as the one-time gate
   * for bytecode-action initializer dispatch.
   *
   * @returns `true` if the call site was newly allocated by this call,
   *   `false` if it already existed.
   */
  ensure(callSiteId: number): boolean;

  /**
   * Drop the call site's record (slot list and host-state cell). The
   * next {@link ensure} for this `callSiteId` returns `true`, which
   * Brain uses to re-run a bytecode action's `initializerFuncId`.
   */
  reset(callSiteId: number): void;

  /**
   * Read state slot `slotIdx` at `callSiteId`. Returns {@link NIL_VALUE}
   * when the call site has not been allocated or the slot has not been
   * written.
   */
  getSlot(callSiteId: number, slotIdx: number): Value;

  /**
   * Write `value` to state slot `slotIdx` at `callSiteId`. Allocates
   * the call-site record if absent; grows the slot list as needed.
   */
  setSlot(callSiteId: number, slotIdx: number, value: Value): void;

  /**
   * Read the host-owned opaque cell at `callSiteId`. Returns
   * `undefined` when the call site has not been allocated or the cell
   * has not been written. Raises when `callSiteId` is `undefined`: no
   * call site is bound.
   */
  getHostState(callSiteId: number | undefined): unknown;

  /**
   * Write the host-owned opaque cell at `callSiteId`. Allocates the
   * call-site record if absent. Raises when `callSiteId` is `undefined`,
   * and writes nothing.
   */
  setHostState(callSiteId: number | undefined, state: unknown): void;

  /**
   * Drop the host-owned cell at `callSiteId` while leaving any
   * allocated slot list intact. After this call, {@link getHostState}
   * returns `undefined` until the next {@link setHostState}. Raises when
   * `callSiteId` is `undefined`, and drops nothing.
   */
  clearHostState(callSiteId: number | undefined): void;
}

/**
 * Host-supplied capabilities the embedding application provides at
 * environment construction. These cross the host/core seam and are not
 * configured by `coreModule()` or other Wendoo modules. Future
 * host-injected capabilities (logger, network, clock, persistence, etc.)
 * land here.
 */
export interface AppServices {
  /** Random-number stream. */
  rng: IRngServices;

  /**
   * Brain-observable numeric semantics for the environment's device
   * profile. Captured by the operator, conversion, and math-builtin exec
   * bodies when the core components are registered.
   */
  numerics: ProfileNumerics;

  /**
   * Display-time translation service for the host's current locale. Every
   * user-visible string core renders goes through it; nothing it produces is
   * persisted or compiled.
   */
  localizer: Localizer;
}

/**
 * Language-side registries the VM consults during fiber execution. Owned
 * and populated by `coreModule()` and other Wendoo modules during
 * environment setup; the host does not supply these.
 */
export interface RuntimeLangServices {
  /** Type registry used by VM value copying and struct field access paths. */
  types: ITypeRegistry;

  /** Host function registry used by HOST_CALL, HOST_CALL_ASYNC and HOST_CALL_DETACHED dispatch. */
  functions: IFunctionRegistry;

  /** Operator dispatch table used by the VM arithmetic / comparison opcodes. */
  operatorTable: IOperatorTable;

  /** Action registry used to resolve `BrainAction` invocations to bound impls. */
  actions: IBrainActionRegistry;
}

/**
 * Language-side registries the compiler, language service, and editor
 * consult at edit / compile time. Not consumed by the VM.
 */
export interface EditLangServices {
  /** Tile catalog used by the editor and the parser to resolve tile defs. */
  tiles: ITileCatalog;

  /** Builder used by tile registration to construct {@link IBrainTileDef}s. */
  tileBuilder: IBrainTileDefBuilder;

  /** Operator overload table used by tile suggestion ranking and the parser. */
  operatorOverloads: IOperatorOverloads;
}

/**
 * Language-side registries consulted by both the VM (at runtime) and the
 * compiler / editor (at edit time). Conversions are the canonical example:
 * the registry is invoked from the VM when an implicit conversion fires,
 * and inspected by tile suggestion ranking at edit time.
 */
export interface SharedLangServices {
  /** Implicit-conversion registry. */
  conversions: IConversionRegistry;
}

/**
 * Brain-instance-scoped services: built fresh for each brain, closing over
 * that brain's program, variable storage, page lifecycle, rule-variable
 * stores, and callsite store. The runtime constructs these internally.
 */
export interface BrainInstanceServices {
  /** Program-table lookups (rule resolution by funcId). */
  program: IProgramServices;

  /** Brain-level variable storage by name. */
  brainVars: IBrainVariableServices;

  /** Per-rule variable storage by (rule funcId, name). */
  ruleVars: IRuleVariableServices;

  /** Per-rule WHEN-evaluation outcome records by rule funcId. */
  ruleFiring: IRuleFiringServices;

  /** Which rules are new in the current think, by rule funcId. */
  ruleNewness: IRuleNewnessServices;

  /** Per-rule cluster liveness and pending trigger-handle slots by rule funcId. */
  ruleCompletion: IRuleCompletionServices;

  /** Page lifecycle operations. */
  pages: IBrainPageServices;

  /**
   * Per-callsite state: bytecode-addressable typed slots
   * (`LOAD_CALLSITE_VAR` / `STORE_CALLSITE_VAR`) and a host-owned
   * opaque cell. Both share a per-callsite record and lifetime.
   */
  callsite: ICallsiteServices;
}

/**
 * Runtime service aggregate required by VM execution paths. Each tier is
 * exposed as a nested field; the VM and host functions reach into the
 * appropriate tier (`services.runtime.types`, `services.app.rng`,
 * `services.brain.callsite`, etc.) when consuming a member.
 */
export interface PlatformServices {
  runtime: RuntimeLangServices;
  shared: SharedLangServices;
  app: AppServices;
  brain: BrainInstanceServices;
}

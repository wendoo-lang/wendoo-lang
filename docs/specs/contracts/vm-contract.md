# VM Contract

The implementation contract shared between the TypeScript reference VM
(`packages/core/src/runtime/vm.ts`) and the eventual C++ MCU
port. Covers opcode set, operand semantics, value model, numeric
semantics, calling convention, fiber scheduling, error model, feature
flags, and resource limits. Does
_not_ cover wire format; the
[Binary format appendix](#binary-format-appendix) is reserved for the
MCU binary layout once that container format is specified.

When this spec and the code disagree, the spec is wrong; fix it in
the same change.

## Trust model

The VM trusts the bytecode it receives. There is no static
verification layer; the compiler is the sole guarantor of validity.
Malformed bytecode -- out-of-bounds operands, unknown opcodes, jump
targets past end-of-function, mismatched call arities, etc. --
surfaces as a `ScriptError` fault on the offending fiber. No
platform-level throw escapes `runFiber`.

## Single-entry guarantee

The VM is **single-entry**. Only the wendoo host loop may call
`brain.think()`, `scheduler.tick()`, `runFiber()`, or
resolve / reject async handles. These entry points are mutually
exclusive in time -- one is active at a time, on one thread of
execution, with no nesting.

The design rule that produces this property:

```
ISR / event source / CODAL / browser callback  ->  enqueue only
wendoo host loop                             ->  drain, resolve,
                                                    schedule, execute
```

Anything outside the host loop -- a microbit fiber, a CODAL ISR, a
DOM event handler, a `setTimeout` callback, an MQTT message
listener -- only ever **enqueues** work onto a host-owned queue
(typically a handle-completion queue or a deferred-event queue).
The host loop is the sole consumer of those queues and the sole
caller of the VM entry points listed above. This rule applies
identically on Node, browser, and the C++ MCU port -- the names of
the outer event sources differ, the rule does not.

The "enqueue only" constraint is transitive. Any callback the host
fans out to from inside a host call -- e.g. CODAL `MessageBus::send`
delivering to immediate listeners synchronously, an `EventEmitter`
firing handlers inline, a Promise `.then` resolved while a host
function is executing -- is also forbidden from re-entering the VM.
Such callbacks are allowed to run inline because they themselves
only enqueue: the work they post is observed by the host loop on
its next drain, after `runFiber()` returns. The VM is not
re-entered. The single-entry guarantee survives intact even though
the call graph fans out arbitrarily, because the only edges that
return _into_ the VM are the four entry points, and only the host
loop ever takes those edges.

A `HostSyncFn.exec` or `HostAsyncFn.exec` body MUST NOT invoke any
of these entry points, directly or transitively. The operand stack,
fiber state, scheduler queue, and any host-call argument view
(`ReadonlyList<Value>`) are owned by the active
dispatcher and are valid only for the synchronous duration of the
host call. Re-entry corrupts all of these without diagnostic.

This is a contract, not a runtime check. It is enforced by code
review at the small set of host-function registration sites in
`packages/core/src/runtime/*` and at the public seam in
`packages/core/src/wendoo.ts`. User TS code never registers host
functions and is not subject to this rule.

### Optional re-entry guard

Implementations MAY install a cheap dispatcher-level re-entry guard
to surface contract violations as a deterministic fault rather than
silent stack corruption. The recommended shape is a single `inVm`
boolean (or equivalent flag) on the VM, set on entry to any of the
four entry points named above and cleared on exit; re-entry while the
flag is set raises a fatal `VmReentry` fault (not a recoverable
`ScriptError`, because the operand stack and any active argument view
are in an indeterminate state). The check is one branch on the
dispatch entry path, not per-instruction.

## Construction and services boundary

This section pins the VM's external surface: the constructor, the
service aggregate it consumes, the passive event aggregate it emits
through, and the import firewall that holds them in place.

### Construction signature

The VM is constructed as
`new VM(program: Program, services: RuntimeLangServices, options?: VmOptions)`.
The VM consumes only the `runtime` service tier; the `shared`, `app`,
and `brain` tiers reach host functions through
`ExecutionContext.services` (the full `PlatformServices`) carried on
each fiber, not through VM construction.
`options.events?: VmEvents` is the passive observer slot; omitting
`options` (or omitting `options.events`) must yield identical
program execution and identical host-visible side effects. The
remaining `VmOptions` fields (`handles?`, plus `Partial<VmConfig>`
overrides) tune resource shapes and do not change the boundary.

### `PlatformServices` responsibilities

The VM accepts the `runtime` tier (`RuntimeLangServices`) at
construction and consumes no other tier directly. The full
`PlatformServices` aggregate -- `runtime` plus the `shared`, `app`, and
`brain` tiers -- reaches host functions through
`ExecutionContext.services`. The members the VM and the host calls it
dispatches consume:

- `runtime.functions: IFunctionRegistry` -- resolved by `HOST_CALL`,
  `HOST_CALL_ASYNC` and `HOST_CALL_DETACHED` dispatch to obtain the
  host function record for a given function id.
- `runtime.types: ITypeRegistry` -- consulted by VM value copying
  and struct field access paths to look up type definitions, native
  snapshot functions, and field getters/setters.
- `runtime.actions: IBrainActionRegistry` -- used while constructing
  the loaded `Program` action table; bytecode-action dispatch executes
  `Program.actions` by slot and does not resolve descriptors on the hot
  path. Host-action dispatch (`HOST_ACTION_CALL` / `HOST_ACTION_CALL_ASYNC`)
  resolves the binding by stable id via `getById(actionId)`.
- `runtime.operatorTable: IOperatorTable` -- used by runtime helper
  functions that are registered as host functions; primitive
  operator dispatch remains monomorphized into host calls.
- `shared.conversions: IConversionRegistry` -- used by registered
  runtime conversion functions and mirrored by the edit-time language
  services.
- `app.rng: IRngServices` -- the brain-scoped random-number stream.
- `brain.program`, `brain.brainVars`, `brain.ruleVars`,
  `brain.pages`, and `brain.callsite` -- the id-keyed brain-instance
  state surface described below.

Scope rule (binding on every future addition): `PlatformServices`
covers only runtime registries, shared runtime/edit registries,
host-injected app services, and the runtime state members enumerated in the
[Runtime state surface](#runtime-state-surface) section. The VM
does **not** receive a program verifier; the reference VM trusts its
in-process compiler, and verification is reserved for ports that
accept bytecode from an untrusted source.

### `VmEvents` permissions and prohibitions

`VmEvents` is the optional passive observer aggregate. Its methods
are:

- `onFiberFault?(payload: FiberFaultEvent)` -- a fiber faulted;
  payload is `{ fiberId, err }`.
- `onFiberDone?(payload: FiberDoneEvent)` -- a fiber completed
  normally; payload is `{ fiberId, retv }`.
- `onFiberCancelled?(payload: FiberCancelledEvent)` -- a fiber was
  cancelled; payload is `{ fiberId }`.
- `onFiberWaiting?(payload: FiberWaitingEvent)` -- a fiber
  transitioned to waiting on a handle; payload is
  `{ fiberId, handleId }`.

**Passivity property.** An event observer is *passive* iff:

1. `vm.ts` never reads from `events` to make a control-flow
   decision (no branches, no return values consumed).
2. Final `Program` state and any host-visible side effects are
   identical for any two executions of the same program that
   differ only in their `VmEvents` argument (including
   `undefined`).

**Event-payload content rule.** Each event payload contains only
values already locally available at the emit site. Nothing is
computed, looked up, or allocated solely to satisfy an event.
Payloads carry only ids and primitive values that are expressible
through the runtime state surface. Payloads do **not** carry
references to authoring-graph objects.

Both rules bind every future event method added to `VmEvents` by
any downstream spec.

### Import-firewall rule

The runtime is a closed module: its source files may value-depend
only on other runtime files and on the platform-abstraction layer
(no upward imports into the brain, compiler, or app layers). The TS
reference enforces this through a build-time import allow-list and a
test-suite gate; ports are expected to maintain the same closure by
whatever mechanism their build system provides.

### Out of scope for this boundary

This section does not cover runtime state shape or host ABI
portability. Runtime state shape is documented in the
[Runtime state surface](#runtime-state-surface) section
below, which builds on this boundary.

### Maintenance rule

Any subsequent spec that modifies the VM constructor signature,
adds or removes a `PlatformServices` field, adds or removes a
`VmEvents` method, or changes the firewall rule **must update this
section in lock-step** with the code change. Per the workflow
convention, update `docs/specs/contracts/vm-contract.md` as part of the
same unit when the change is contract-shaping.

## Runtime state surface

`ExecutionContext` and the `PlatformServices` runtime state members form
the portable runtime boundary. Every operation here is expressible by a
static-allocation, no-GC implementation.

### `ExecutionContext` shape

`ExecutionContext` carries:

- `services: PlatformServices` -- the runtime service aggregate below.
- `getVariableBySlot(slotId)` / `setVariableBySlot(slotId, value)` --
  slot-indexed brain-global access; back `LOAD_VAR_SLOT` / `STORE_VAR_SLOT`.
- `getSystemVarBySlot(slotId)` / `setSystemVarBySlot(slotId, value)` --
  slot-indexed access to the brain-global System store; back
  `LOAD_SYSTEM_VAR` / `STORE_SYSTEM_VAR`. The setter writes by reference (no
  deep-copy); reads of an unwritten slot return `NIL_VALUE`.
- `currentCallSiteId?: number` -- the call site being executed: a call's or a
  lifecycle hook's own site during it, otherwise the site of the innermost
  action body the running fiber runs, or `undefined`.
- `currentRuleFuncId?: number` -- `undefined` means no active rule; `0` is
  a valid rule id.
- `currentActionBodyNew?: boolean` -- in the body of an asynchronous bytecode
  action, whether the body is new (see "Rule newness" under
  [Section boundary markers](#section-boundary-markers)); `undefined` in every
  other fiber.
- `time`, `dt`, `currentTick` -- per-tick scalars stamped at the start of
  each think, before a pending page change is carried out.
- `data?: unknown` -- opaque per-tick application payload. The
  reference VM exposes this as a TS field; ports may render it as a
  `void*` user-data slot, a generic parameter, or another idiomatic
  pass-through. The contract is only that an opaque slot exists.

Every field is a scalar id, a primitive, a slot accessor, or a service
reference. No field holds an authoring-graph object, and there is no
`currentFiberId`; fiber identity is scheduler-internal.

### `PlatformServices` runtime state members

These id-keyed members live under `services.brain`:

- `program` -- `getRuleFuncIdForFunc(funcId)`: owning rule id or `undefined`.
  `getEnumSymbolValue(typeId, key)`: the declared primitive value of enum symbol
  `key` on type `typeId`, or `undefined` when the loaded program's type table
  carries no such enum entry or symbol.
  `getPrecedingSiblingRuleFuncId(ruleFuncId)`: the rule directly above it at
  its own nesting level under the same parent, or `undefined` for the first
  rule at a level; derived from `Program.ruleAncestors` for child rules and
  from the page's root-rule run for root rules.
- `brainVars` -- `getByName` / `setByName` / `clearByName`: brain-global vars.
- `ruleVars` -- same three, keyed by `(ruleFuncId, name)`. `undefined`
  ruleFuncId: reads return `NIL_VALUE`, writes are no-ops; store walks
  `Program.ruleAncestors` for inherited values.
- `ruleFiring` -- `get(ruleFuncId)` / `set(ruleFuncId, state)`: the per-rule
  firing record written at the WHEN boundary opcodes (see
  [Section boundary markers](#section-boundary-markers)). An unwritten record
  reads `DidFire`; an `undefined` ruleFuncId write is a no-op.
- `ruleNewness` -- `recordCheck(ruleFuncId, passed, tick)`,
  `followSubject(ruleFuncId, subjectFuncId, tick)`, `isNew(ruleFuncId, tick)`,
  `reset()`: which rules are new in a think (see "Rule newness" under
  [Section boundary markers](#section-boundary-markers)). `tick` is
  `currentTick`; an `undefined` ruleFuncId is never new.
- `ruleCompletion` -- `hasLiveSubtree(ruleFuncId)`: true while any fiber in that
  rule's cluster is live (runnable or waiting), cluster membership being the
  static rule ancestry. `getWatcher(ruleFuncId)` / `setWatcher(ruleFuncId,
  handleId)` / `clearWatcher(ruleFuncId)`: the rule's single watcher slot,
  filled by the rule trigger host action and read and cleared by the settle
  walk (see [Fiber scheduling](#fiber-scheduling)).
  `isAbandoned(ruleFuncId)` / `markAbandoned(ruleFuncId)` /
  `clearAbandoned(ruleFuncId)`: the rule's abandonment mark, set by the settle
  walk on a fault or a cancellation anywhere in the rule's cluster and cleared
  when a fiber is spawned at that rule's own entry point, which begins its next
  firing. All three are runtime-internal: never serialized, never traced.
- `pages` -- `getCurrentPageId()`, `getPreviousPageId()`,
  `requestPageChange(pageIndex)`, `requestPageChangeByPageId(pageId)`,
  `requestPageRestart()`. A page change takes effect at the next think, and
  requesting the active page restarts it instead. A request that names no page
  -- a `pageIndex` outside the program's pages, or a `pageId` no page carries
  -- is a **no-op**: nothing is pending, the active page stays active, and no
  fiber of it is cancelled. A `switch page` reading nil in every argument slot
  -- the buffer an unsupplied argument leaves behind -- is a
  `requestPageRestart()` of the active page, not a page change.
- `callsite` -- `ensure(id)`, `reset(id)`, `getSlot(id, slotIdx)`,
  `setSlot(id, slotIdx, value)`, `getHostState(id)`, `setHostState(id,
  value)`, `clearHostState(id)`.

The brain-scoped random stream lives at `services.app.rng` and exposes
`next(): number` in `[0, 1)`.

Every member operates on ids, names, and primitives. Time, clock,
and platform-entity services are not `PlatformServices` members.
Action dispatch does not consult `services.brain`: bytecode action
dispatch resolves from `Program.actions` by slot, and host action
dispatch resolves from `services.runtime.actions` by stable id.

### Callsite-id binding discipline

Before dispatching `HOST_CALL`, `HOST_CALL_ASYNC`, `HOST_CALL_DETACHED`,
`HOST_ACTION_CALL`, `HOST_ACTION_CALL_ASYNC`, or any lifecycle hook
(`onInitialized` / `onPageEntered` / `onPageExited`), the VM binds
`currentCallSiteId` and `currentRuleFuncId` on `ExecutionContext`. Host
functions reach per-callsite host state through
`services.brain.callsite.{getHostState, setHostState, clearHostState}`,
keyed by `ctx.currentCallSiteId`. Given an `undefined` id, each of the
three raises an error and reads or changes no state. A raise made during
a host function call or a host action call faults the calling fiber with
`ScriptError`, as any raise from a host body does; made anywhere else, a
lifecycle hook included, it propagates to the host code that made the
access. Host functions never dereference an authoring-graph object.

The call site of a call instruction (`HOST_CALL`, `HOST_CALL_ASYNC`,
`HOST_CALL_DETACHED`, `ACTION_CALL`, `ACTION_CALL_ASYNC`, `HOST_ACTION_CALL`,
`HOST_ACTION_CALL_ASYNC`) is its `callSiteId` operand `c` when the fiber runs
no action body. Inside an action body it is `S * (p + 1) + c`, where `p` is
the call site of the innermost action body the fiber runs and `S` is the
program's call-site count: one more than the largest `callSiteId` operand of
any call instruction in the program, and 0 when the program holds none. The
call site is the id the VM binds as `currentCallSiteId` for the call, the id
an action-return event reports, and, for an action call, the call site of the
body it enters. A call made inside an action body therefore has one call site
for each call site of that body: two rules that place one bytecode action
keep separate host state for each call in its body, in a function the body
calls and in its lifecycle hooks as in its entry function, as they keep
separate state slots. Within one call site of the body, an instruction
reached again, in a loop or by a second call of its function, is the same
call site. A call made under no action body, in a rule or in a System's
`init` or `think`, binds `c`.

No two call instructions of a linked program carry the same `callSiteId`
operand. A compiler counts the operands of an artifact from 0 across its
functions, and the linker adds to each the call-site count of what it links
before the artifact: the rules, then the artifacts before it.

At the start of every fiber slice, and after each host call and action call
returns, the VM binds `currentRuleFuncId` from the running fiber's frames and
`currentCallSiteId` to the call site of the innermost action body the fiber
runs, or `undefined` when it runs none; a lifecycle hook leaves both as it
found them. A fiber therefore reads its own bindings for the length of its
slice; a host function that keeps the context past its call reads those of
whichever fiber runs then.

### Action call state model

`ACTION_CALL` and `ACTION_CALL_ASYNC` both route per-callsite state-slot
traffic through `services.brain.callsite.{getSlot, setSlot}` keyed by
`(callSiteId, slotIdx)`, backing `LOAD_CALLSITE_VAR` / `STORE_CALLSITE_VAR`.
`services.brain.callsite.reset(callSiteId)` drops both slots and host state
together; `services.brain.callsite.clearHostState(callSiteId)` drops only
the host-owned cell.

`ACTION_CALL_ASYNC` (bytecode) allocates a `HandleId` and spawns a child
fiber; `HOST_ACTION_CALL_ASYNC` (host) allocates a `HandleId` and calls
`execAsync(ctx, args, handle)`, where `handle` is the `AsyncHandle` bound
to that id. Both paths resolve through
`handles.events.on("completed", ...)`. **Host obligation:** every
asynchronous host body that returns -- the `execAsync` of a
`HOST_ACTION_CALL_ASYNC` and the host function of a `HOST_CALL_ASYNC` --
must eventually resolve, reject, or cancel the handle it is given. A
`HOST_CALL_ASYNC` or `HOST_ACTION_CALL_ASYNC` dispatch that faults after its
handle is allocated and before its body has returned, a body that raises
included, frees that handle: the fault holds no slot of `maxHandles`, and a
later settle through the handle the body was given does nothing. A body that
returns and drops its handle leaves it pending indefinitely unless the host
later resolves, rejects, or cancels it. `HandleTable.gc()` only reclaims
terminal handles that have no waiters.

**Detached host calls.** `HOST_CALL_DETACHED` starts an asynchronous host
function that nothing awaits, and allocates no handle: the size and the capped
count of the `HandleTable` are the same after the dispatch as before it, and
the dispatch runs the same way with the table at `maxHandles`. The `AsyncHandle`
its body receives has the id `NO_HANDLE_ID`, which is `0` and names no handle
(see [Id-spaces](#id-spaces)). Its `resolve`, `reject` and `cancel` do nothing,
during the call and at any time after it, so one host body serves both
`HOST_CALL_ASYNC` and `HOST_CALL_DETACHED` and settles its handle either way.
Every detached call carries the same id, so an id does not tell one pending
detached call from another in a record a host keeps of them. The work the body
starts is the host's: no fiber waits on it, and cancelling the fiber that made
the call does not reach it.

A `ctx` the body keeps past the call is the execution context of the fiber that
made it. For a rule, an action body or a System's `init` or `think`, that is the
context the brain's rules run on, so a later read gets the `time`, `dt` and
`currentTick` of the think it is made in. A bytecode page hook runs on a copy of
that context made for the hook, so a `ctx` kept from one goes on reading the
hook's `time`, `dt` and `currentTick`.

The child fiber of `ACTION_CALL_ASYNC` runs on the execution context of the
fiber that dispatched it, the context the brain's rules run on, so the body
reads the `time`, `dt` and `currentTick` of the think each of its slices runs
in. Its entry frame carries the dispatching rule and the call site of the
dispatch, which the VM binds at the start of each of the body's slices (see
[Callsite-id binding discipline](#callsite-id-binding-discipline)), so a body
that resumes after another fiber ran reads its own.

**Backpressure on handle exhaustion.** When an async dispatch
(`HOST_CALL_ASYNC`, `ACTION_CALL_ASYNC`, `HOST_ACTION_CALL_ASYNC`) cannot
allocate a handle because the `HandleTable` is at `maxHandles`, the fiber
parks and retries the same dispatch on a later think, and faults only as
"Starvation faults", below, says. The op checks handle capacity BEFORE any
side effect -- before snapshotting or
popping args, before allocating the handle, before spawning a child fiber or
calling `execAsync`, and before advancing the pc -- and, when full, returns
the fiber to the run queue for the next round with its pc unchanged. Because
nothing was consumed on the failed attempt, the retry is an exact
re-execution of the identical instruction; once an in-flight async settles a
slot, it succeeds. Independent async breadth therefore spills across thinks in
bounded waves, losing no action and bounding live capped handles to
`maxHandles` at any breadth. A drained child rule that backpressures re-enters
the NEXT round (not a same-think retry), since handles free only across
thinks. Below the cap the path is unreachable, so a brain that never exhausts
handles behaves identically. For independent breadth over hosts that settle,
`maxHandles` is a latency knob, not a correctness cliff: the longest run of
consecutive retries is bounded by the breadth over the cap.
(Fiber-pool exhaustion at `ACTION_CALL_ASYNC` is separate and still faults
`StackOverflow`.)

**Uncapped handles.** A `HostActionBinding` may set `uncappedHandles`. Its
`HOST_ACTION_CALL_ASYNC` dispatches then skip the capacity check entirely and
allocate handles that are not counted while live, so they never consume or
backpressure against `maxHandles`. The flag is only correct on an action whose
live pending handles the runtime already bounds by construction; `maxHandles`
then measures concurrent host work alone. The rule-trigger sensor sets it: a
waiting `then` parks on its subject's watcher slot, a rule holds at most one
watcher, and the live trigger-handle count is therefore bounded by the
program's rule count. Every other handle path is capped. `HandleTable`
exposes the capped count separately from its total size, and only the capped
count gates `hasCapacity()`.

**Starvation faults.** A dispatch that keeps backpressuring is not retried
forever. When one fiber re-executes the same dispatch pc without a free handle
for `HANDLE_BACKPRESSURE_FAULT_ROUNDS` consecutive rounds, the runtime faults
that fiber `ErrorCode.StackOverflow` through the ordinary fault path: the
fault reaches `Scheduler.onFiberFault`, marks the rule's cluster abandoned, and
cascades the skip down any `then` chain watching it. A dispatch that allocates
clears the count, and a backpressure at a different pc restarts it. The
threshold sits far above any bounded-wave spill (whose run is the breadth over
the cap, itself bounded by `maxFibers`), so it fires only when a host has
stopped honouring its obligation to settle. Both VMs use the same constant.

### Id-spaces

Rule ids and program-local bytecode action slots are compiler-assigned and
stable for the lifetime of a compiled `Program`. `0` is a valid `RuleId`;
`undefined` is the only "no rule" sentinel. Fiber ids are scheduler-internal;
the contract does not specify their allocation scheme. `HandleId`s come from
the `HandleTable`, which never allocates `0`: that id is `NO_HANDLE_ID`, the id
of no handle.

Host function ids (the `funcId` operand of `HOST_CALL`, `HOST_CALL_ASYNC` and
`HOST_CALL_DETACHED`) and host action ids (the `actionId` operand of
`HOST_ACTION_CALL` / `HOST_ACTION_CALL_ASYNC`) are separate spaces of
author-assigned stable ids, declared as explicitly-valued enum members and
validated by the registries at
registration: each id must be a non-negative integer, unique within its
space, and inside its owner's reserved range. The shared funcId space is
partitioned by owner: core owns `[0, TARGET_FUNC_ID_BASE)` and the active
target owns `[TARGET_FUNC_ID_BASE, ...)`. There is no program-dependent
funcId region: every funcId a serialized program carries is a core or target
id, so a fresh runtime resolves all of them without any compile-session
registrations. Enum operators and conversions are not program-dependent:
every enum type's `==` / `!=` overload entries dispatch to the shared core
host functions `OpEqualToEnum` / `OpNotEqualToEnum`, which compare two enum
values by symbol identity (same enum type, same symbol; on the TS reference
VM the symbol key, on an integer-identity port the symbol ordinal) and
evaluate false for two values of different enum types. An operand that is a
number or a string stands for the member it is the value of, because a
front-end's typing can place a member's value where its type names the enum:
where either operand is one, the two are compared by value, a number at the
profile precision and an enum value by its symbol's declared primitive value
as `ConvEnumToValue` gives it, and they are equal when both values are
numbers or both are strings and are the same. Both functions evaluate false
for an operand of any other kind, for a not-a-number operand, as a number
comparison does, and for an enum value whose symbol value does not resolve
beside a number or a string; every enum type's enum->string and enum->number
conversion entries dispatch to the shared core host functions
`ConvEnumToString` / `ConvEnumToNumber`, which resolve the symbol's declared
primitive value at runtime (through the runtime's type registry for
registered enum types, else through the loaded program's type table, which
carries per-symbol values) and take an operand that is a number or a string
as the value itself: `ConvEnumToString` gives the string, or the number as a
string as it gives a member of that value, and `ConvEnumToNumber` gives the
number at the profile precision. They fault the host call when the operand is
of any other kind or an enum value's symbol value does not resolve.
`ConvEnumToNumber` faults on a string-valued enum and on a string; the
compiler only emits it for numeric-valued enums. `ConvEnumToValue` is a third
shared core host function: it resolves the symbol's declared primitive value
the same way and gives it as it is, a number at the profile precision for a
numeric-valued enum and a string for a string-valued one; it gives an operand
that is a number or a string as it is, a number at the profile precision, and
faults as the other two do. No conversion entry dispatches to it; a front-end
calls it where an enum member counts as its value. The host-action space
partitions at `TARGET_ACTION_ID_BASE` (core below, target at and above).
`TARGET_FUNC_ID_BASE = 1024` and `TARGET_ACTION_ID_BASE = 1024` are exported
from core (`runtime/abi-ids.ts`). An id, once assigned, is never changed or
reused; removing a registration leaves a permanent gap. Serialized programs
record these ids verbatim, so they are stable across separate builds by
construction.

### Orchestrator opacity

The runtime orchestrator that owns the VM, scheduler, brain-instance
variable storage, and page-lifecycle state exposes an id-only public
surface. No orchestrator method accepts or returns an authoring-graph
reference, and the active-fiber set the scheduler exchanges with the
orchestrator carries fiber ids only.

### Out of scope for this section

`functions`, `types`, and `VmEvents` are covered by
[Construction and services boundary](#construction-and-services-boundary).
The runtime state members above extend that aggregate without redefining the
registry surface. Conversions and operators belong to `services.shared` and
`services.runtime` respectively, not to the brain-instance state surface.

### Maintenance rule

Any subsequent spec that adds or removes a `PlatformServices` runtime
state member, changes the `ExecutionContext` field set or its exported helpers,
changes the callsite-id or rule-id binding discipline, changes the action
state-slot keying, changes the `HandleId` host-obligation contract, or
changes Brain's runtime-facing surface **must update this section in
lock-step** with the code change, in the same unit.

## Opcode completeness

Every conforming VM implementation -- the TypeScript reference VM
and any port (notably the C++ MCU port) -- implements every opcode
listed in this spec. Subsetting is not permitted.

The compiler is **target-unaware**: it emits the same bytecode
regardless of the eventual host. It does not consult a target
descriptor, does not gate opcode emission on host capability, and
does not lower a single source construct into different opcodes for
different targets. A compile-time `CompileTarget` descriptor would
create pressure for per-target lowering branches and, because no
configuration runs the TS VM in a mode that faithfully mimics a
different port, divergence on fault shape and check timing would be
invisible.

Not all opcodes are reachable from all host configurations, but
every conforming VM must be able to execute any of them:

- **Async opcodes** are emitted only when a host function or action
  declares `isAsync: true`. A host that registers no async
  functions will never receive bytecode that uses them, but must
  still implement them.
- **`try` / `throw` / `yield` opcodes** are part of the opcode set
  and must be implemented by every conforming VM.

---

## Opcode reference

One row per opcode: mnemonic, numeric code, operand widths, stack
effect, side effects, fault conditions.

> **Source of truth.** The numeric assignments below are the
> contract; the canonical TS expression of the same assignments is
> the `Op` enum in `packages/core/src/runtime/bytecode.ts`. Any
> divergence between the table and the enum is a bug in one of the
> two; reconcile in the same change. The one admitted exception is a
> number this contract assigns ahead of its implementation: such a row
> says so in its prose, and the enum is appended at the recorded
> number rather than at a number of its own choosing.

### Conventions

These conventions apply to every row in every group below; rows omit
what would otherwise repeat in every cell.

- **Operand encoding.** Every operand is a u16 unless a row says
  otherwise. Operand cells use the form `name (slot)` where `slot`
  is `a`, `b`, or `c` (the three operand fields on `Instr`); the
  type is u16 by default.
- **Stack-effect notation.** `[x, y, z] -> [w]` reads bottom-to-top
  with the rightmost element being the top of stack. An empty `[]`
  on either side means "no change at that boundary."
- **Universal faults.** Every opcode raises `StackUnderflow` if the
  dispatcher cannot pop the operands its stack effect requires, and
  raises `ScriptError` if a constant-pool, function-table, or
  type-table operand is out of range. Per-row "Faults" cells list
  only opcode-specific failures beyond these.
- **PC advance.** Every opcode advances the program counter by one
  instruction unless its row says otherwise (`JMP`, `RET`, etc. are
  the obvious exceptions).
- **Side effects.** Side effects beyond the stack effect (deep
  copies, host calls, scheduler interaction, type-registry lookups)
  are described in the prose paragraph following each table, not in
  the table itself.

### Stack manipulation

| Mnemonic         | Numeric | Operands     | Stack effect           | Faults |
| ---------------- | ------- | ------------ | ---------------------- | ------ |
| `PUSH_CONST_VAL` | 0       | `k` (`a`)    | `[] -> [value]`        | -      |
| `POP`            | 1       | none         | `[value] -> []`        | -      |
| `DUP`            | 2       | none         | `[value] -> [value, value]` | - |
| `SWAP`           | 3       | none         | `[a, b] -> [b, a]`     | -      |
| `PUSH_CONST_NUM` | 4       | `k` (`a`)    | `[] -> [number]`       | -      |
| `PUSH_CONST_STR` | 5       | `k` (`a`)    | `[] -> [string]`       | -      |
| `STACK_SET_REL`  | 6       | `d` (`a`)    | `[value] -> []`        | `ScriptError` if `d` exceeds the post-pop top index (out-of-bounds write). |

`PUSH_CONST_VAL`, `PUSH_CONST_NUM`, and `PUSH_CONST_STR` each address
their own independent constant sub-pool: `k` indexes
`Program.constantPools.values`, `.numbers`, and `.strings`
respectively. The numeric and string pushes wrap the raw constant in
a `NumberValue` / `StringValue` at runtime; `PUSH_CONST_VAL` pushes
the residual-pool entry directly. See
[Constant pool layout](#constant-pool-layout) for the pool partitioning.

`POP` discards the top of stack. `DUP` re-pushes the top of stack
(by reference; struct values are not deep-copied). `SWAP` exchanges
the top two values.

`STACK_SET_REL` pops one value off the operand stack, then writes
it to `vstack[top - d]` where `top` is the index of the topmost
element after the pop. `d = 0` writes the popped value to the new
topmost slot (a meaningful instruction under the top-element
convention -- not a no-op). Used to populate fixed-width arg
buffers at call sites; see [Calling convention](#calling-convention).

### Variable access

| Mnemonic         | Numeric | Operands       | Stack effect    | Faults |
| ---------------- | ------- | -------------- | --------------- | ------ |
| `LOAD_VAR_SLOT`  | 10      | `slotId` (`a`) | `[] -> [value]` | `ScriptError` if `slotId >= program.variableNames.size()`. |
| `STORE_VAR_SLOT` | 11      | `slotId` (`a`) | `[value] -> []` | `ScriptError` if `slotId >= program.variableNames.size()`. |
| `LOAD_SYSTEM_VAR`  | 12    | `slotId` (`a`) | `[] -> [value]` | -- (out-of-range / unwritten reads observe `NIL_VALUE`). |
| `STORE_SYSTEM_VAR` | 13    | `slotId` (`a`) | `[value] -> []` | -- (grows the store lazily on out-of-range writes). |

Variable access is slot-keyed at dispatch time. `slotId` is a
program-scoped index into `Program.variableNames`; the runtime hosts
a parallel value list of the same length. The dispatch loop performs
no name lookup for variable access -- name -> slot resolution is the
compiler's job, performed once at program build, and re-bound to the
host's value list at program load via the orchestrator's
variable-table install step.

Every slot is seeded at program load with its starting value, so a
`LOAD_VAR_SLOT` before any store observes that value. The starting values
travel with the program: `Program.variableInitValues` holds, per slot, an
index into `constantPools.values` or a none-marker, and a conforming VM
materializes the referenced constant into the slot at load. A VM applies no
zero policy of its own; the brain compiler resolves each slot type's zero and
emits the constant, so a slot whose entry is the none-marker starts `NIL`.
`Number` starts `0`, `Boolean` starts `false`, and `String` starts `""`. A
struct type may declare a starting value at registration -- a value of the
type holding no native handle -- carried like any other zero; every other
type starts `NIL`.

A re-initialization that replaces a brain's running program with a
revision of it -- a hot reload, or an edited brain saved while the brain it
replaces runs -- installs the revision's slots by name from the replaced
program's value list instead of seeding them all. The list is read after the
replaced program has stopped and its deactivation hooks have run, and a
revision that does not build leaves it as it is for the next one that does.

A slot takes the value the replaced list held under its variable name when
all of these hold, and is seeded with its starting value as at program load
otherwise:

- The value fits the type the revision gives the variable. Nil fits every
  type; a struct fits a type it is structurally compatible with; a list or a
  map fits when its type is the variable's or each of its elements fits.
- Every struct in the value is of a type whose fields have the names, ids and
  types they had in the replaced program, and every enum value names a symbol
  its type still has.
- Nothing in the value belongs to the replaced program or its run: no
  function value, handle, error value or context struct, at any depth.

The slot holds a copy, made with every struct, list and map in the value and
with their sharing among the carried values, so no slot refers to a constant
of the replaced program. The native handle of a struct is the host's and
carries as it is. A slot a host write allocated carries the same way into a
revision declaring its name, and a name the revision does not declare is
dropped with its value: a renamed variable starts at its starting value.

Where the replaced program's run stood among its pages carries over too, by
page id and never by index or name. The first startup of the revision
activates the page the run was on, or, where a page change was requested and
not yet taken, the page it was about to go to. The page the run was on before
that one becomes the revision's previous page. A revision without the page
starts on its first page, and one without the previous page has none. The
place is read as the replaced program stops, before its deactivation hooks
run, and a revision that does not build leaves it for the next one that does.
One startup uses it up: every later startup begins on the first page. A
program that was shut down has no place to hand over, and one that was never
started has only the place it took over itself.

The page begins afresh, entered as any page is, and no other page is activated
before it. Nothing else carries over: callsite state, rule variables, System
state and the clock start as on a first load.

The type of each variable comes from the compile that produced the revision;
the program does not carry it. Every other start of a program -- its first
load on a brain, or a brain switching to a different program -- carries
nothing, seeds every slot and begins on the first page. The C++ MCU port never
hot-reloads: a device takes a new program by flashing, which is a fresh start.

Each seed stores a fresh deep copy of the referenced constant: a struct
constant materializes into a new struct cell, field by field, at every seed
-- program load, a host's clear of one variable or of all of them, and a
slot new to a hot-reloaded program -- so two slots never share a cell, a
field write through one slot reaches no other slot, and a later seed
observes the constant as the program carries it. The pooled constant itself
is never stored in a slot.

`STORE_VAR_SLOT` deep-copies struct values before writing
(consulting `ITypeRegistry`); primitive values are written by
reference. The slot list grows lazily on out-of-range writes from
host code -- the bytecode path bounds-checks first and faults --
but bytecode reads/writes always observe a slot already sized to
`Program.variableNames.size()`.

Name-keyed access remains available to host code via
`services.brain.brainVars.{getByName, setByName, clearByName}`. A host that
writes through a name not present in `variableNames` allocates a
fresh slot at the end of the value list; that slot is not addressable
from bytecode (no `LOAD_VAR_SLOT` operand can target it) and is
dropped on the next variable-table install (i.e. hot-reload).

#### System namespace

`LOAD_SYSTEM_VAR` / `STORE_SYSTEM_VAR` address a separate, brain-global System
store -- one value slot per registered System (a user-code shared singleton),
backing `ctx.getSystemVarBySlot` / `ctx.setSystemVarBySlot`. The store is
distinct from the `variableNames` pool: System slots have their own index space,
are not present in `variableNames`, and are not reachable from brain-editor
code. `slotId` is a program-scoped index assigned by the linker, which resolves
each System's exported-symbol identity to one shared store slot across every
artifact that references it.

Unlike `STORE_VAR_SLOT`, `STORE_SYSTEM_VAR` writes **by reference -- no
deep-copy**. A System's state is held in place, so a struct field written
through a method (`SET_FIELD` on the loaded state struct) persists in the
store without a store-back. `LOAD_SYSTEM_VAR` of an unwritten or out-of-range
slot yields `NIL_VALUE`; the store grows lazily on out-of-range writes. The
store is sized to the program's registered System count (carve-on-demand), not a
fixed cap.

A linked program carries a `systems` registry: one entry per reachable System,
each with a `storeSlot` and an optional `initFuncId` and `thinkFuncId`. The
entries are kept in registration order. A System is included in a program only
when reachable -- the tree-shaker marks a System's wrappers reachable when a
reachable function references its `storeSlot` -- so a brain that touches no code
referencing a System neither registers nor runs it.

The orchestrator runs the registry in two phases, both **page-independent** (a
System is a brain-level service, not owned by a page):

- **Startup-init:** before the first page activation, rule, or `think`, run each
  registered System's `initFuncId` once, in registration order. The init
  function builds the initial state struct into the System slot and then runs
  the user `init`.
- **Per-think tick:** every `think`, after rule evaluation (`scheduler.tick()`)
  and before GC, run each registered System's `thinkFuncId`, in registration
  order, regardless of the active page.

Both wrapper functions receive the injected context as their sole argument and
must run to completion without suspending (they may not `AWAIT`). System state
persists for the brain-instance lifetime; a page switch neither resets nor
re-inits it.

### Control flow

| Mnemonic       | Numeric | Operands         | Stack effect    | Faults |
| -------------- | ------- | ---------------- | --------------- | ------ |
| `JMP`          | 20      | `rel: i16` (`a`) | `[] -> []`      | -      |
| `JMP_IF_FALSE` | 21      | `rel: i16` (`a`) | `[value] -> []` | -      |
| `JMP_IF_TRUE`  | 22      | `rel: i16` (`a`) | `[value] -> []` | -      |

`rel` is a signed PC delta relative to the current instruction's
address. `JMP` always sets `pc = pc + rel`. `JMP_IF_FALSE` pops the
top of stack and jumps when the value is falsy (otherwise advances
to `pc + 1`); `JMP_IF_TRUE` is the symmetric truthy branch.
Truthiness is the same rule wherever it is tested: unknown,
void, nil, `false`, numeric `0` of either sign, not-a-number, the
empty string, empty lists, empty maps, empty buffers, and error values
are falsy. Enums, structs, function values, handle values, numbers
that are neither zero nor not-a-number, non-empty strings, non-empty
collections, and non-empty buffers are truthy, except a struct whose
type's existence hook reports it gone, which is falsy.

**Existence hook.** A native-backed struct type may declare one
optional existence hook (`StructTypeDef.exists`): a read-only
predicate over a value of the type that answers whether the host
object behind the value still exists. A struct value whose type
declares the hook is truthy exactly when the hook answers true; a
struct value whose type declares none is always truthy. A truthiness
test checks the value's tag first and consults the hook only for a
struct whose type declares one, calling it afresh on every test --
the answer may change between tests, and no VM caches it. The hook is
consulted by truthiness alone, which is what `JMP_IF_FALSE`,
`JMP_IF_TRUE`, `WHEN_END`, and `WHEN_END_CHAIN` test; the presence
gates, equality, deep copy, field access, and the arguments handed to
host calls are unaffected, and the value keeps holding its host
object.

**Conversions to boolean.** Each core conversion to boolean has the
truthiness of its operand. Number to boolean (`ConvNumberToBoolean`)
is `false` for `0` of either sign and for not-a-number, and `true` for
every other number. String to boolean (`ConvStringToBoolean`) is
`false` for the empty string and `true` for every other string, a
string of only whitespace included.

### Function calls

| Mnemonic | Numeric | Operands                              | Stack effect                           | Faults |
| -------- | ------- | ------------------------------------- | -------------------------------------- | ------ |
| `CALL`   | 30      | `funcId` (`a`), `argc` (`b`)          | `[arg0, ..., arg(argc-1)] -> []`       | `ScriptError` if `funcId` is out of bounds or `argc != callee.numParams`. `StackOverflow` if frame depth would exceed `maxFrameDepth`. |
| `RET`    | 31      | none                                  | `[retv] -> []` (caller frame: `[] -> [retv]`) | -      |
| `SPAWN_RULE` | 32  | `funcId` (`a`)                        | `[] -> []`                             | `StackOverflow` on fiber-pool exhaustion. |

`CALL` pops `argc` values right-to-left into the callee's local-slot
0..argc-1, pushes a new frame whose `pc` starts at 0, and resumes
execution in the callee. The arg values are not duplicated on the
operand stack; they are moved into locals.

`RET` pops one return value, discards the current frame, restores
the caller's stack base, and pushes the return value onto the
caller's operand stack. If `RET` runs in the root frame, the fiber
transitions to `DONE` and any owning async-action handle is
resolved with the return value.

`SPAWN_RULE` spawns a child-rule fiber running `funcId` (a rule entry)
and holds it in the tick's spawn drain, then continues at the next
instruction in the spawning fiber without awaiting and without pushing
anything. The compiler emits one `SPAWN_RULE` per child rule at the
parent rule's tail, after the parent's `DO` section (including any async
action and its `AWAIT`) and before the WHEN-false skip target, so a child
rule is reached only if its parent fired and only after the parent's own
slice -- including the resolution of the parent's own `AWAIT` -- is
complete. Every rule at every nesting level runs in its own fiber:
sibling child rules are concurrent, and a child's `AWAIT` parks only that
child. The spawned child drains within the SAME think as its parent's
slice, as a synchronous depth-first cascade -- unless it parks on `AWAIT`
or `YIELD`, which keeps it cross-think; see
[Fiber scheduling](#fiber-scheduling) for the drain order, re-fire
quiescence, and cancellation rules.

### Host calls

| Mnemonic          | Numeric | Operands                                          | Stack effect                                | Faults |
| ----------------- | ------- | ------------------------------------------------- | ------------------------------------------- | ------ |
| `HOST_CALL`       | 40      | `fnId` (`a`), `argc` (`b`), `callSiteId` (`c`)    | `[arg0, ..., arg(argc-1)] -> [result]`      | `ScriptError` if `fnId` is out of bounds; host-thrown errors propagate as `ScriptError`. `StackUnderflow` if `argc` exceeds the operand stack height. |
| `HOST_CALL_ASYNC` | 41      | `fnId` (`a`), `argc` (`b`), `callSiteId` (`c`)    | `[arg0, ..., arg(argc-1)] -> [handle]`      | Same as `HOST_CALL`; a full handle table backpressures (parks and retries next think), faulting `StackOverflow` only after `HANDLE_BACKPRESSURE_FAULT_ROUNDS` starved rounds. |
| `HOST_CALL_DETACHED` | 46   | `fnId` (`a`), `argc` (`b`), `callSiteId` (`c`)    | `[arg0, ..., arg(argc-1)] -> []`            | Same as `HOST_CALL`. |

`HOST_CALL` faults `ScriptError` when `fnId` names no synchronous host
function; `HOST_CALL_ASYNC` and `HOST_CALL_DETACHED` do when it names
no asynchronous one.

All three opcodes bind `currentCallSiteId` and `currentRuleFuncId` on
`ExecutionContext` before dispatch; see
[Calling convention](#host-call-layout) for the full arg-buffer
shape, sync-vs-async lifetime contract, and the host re-entry rule.

`HOST_CALL_ASYNC` faults `ScriptError` when the innermost action body
the fiber runs is a synchronous action's, a page hook included. In a
fiber that runs no action body -- a rule or a System's `init` or
`think` -- it dispatches. A System function must still run to
completion, so one that then parks on the handle, or that finds the
handle table full, fails as one that awaits does.

`HOST_CALL_DETACHED` calls the same host function body as
`HOST_CALL_ASYNC`, with the same owned argument snapshot, and differs
from it only in the handle: it allocates none, hands the body the
`AsyncHandle` of id `NO_HANDLE_ID`, and pushes nothing. It checks
neither suspendability nor handle capacity, so it is legal in every
frame, the body of a synchronous action, a page hook and a System's
`init` or `think` included, and it neither parks nor yields the fiber.
See "Detached host calls" under
[Action call state model](#action-call-state-model). `HOST_CALL_ASYNC`
and `HOST_CALL_DETACHED` report no event for the dispatch.

### Action calls

| Mnemonic            | Numeric | Operands                                              | Stack effect                                | Faults |
| ------------------- | ------- | ----------------------------------------------------- | ------------------------------------------- | ------ |
| `ACTION_CALL`            | 42      | `actionSlot` (`a`), `argc` (`b`), `callSiteId` (`c`)  | `[arg0, ..., arg(argc-1)] -> [result]`      | `ScriptError` if `actionSlot` is out of bounds or the program defines no actions. |
| `ACTION_CALL_ASYNC`      | 43      | `actionSlot` (`a`), `argc` (`b`), `callSiteId` (`c`)  | `[arg0, ..., arg(argc-1)] -> [handle]`      | Same as `ACTION_CALL`; a full handle table backpressures (parks and retries next think), faulting `StackOverflow` after `HANDLE_BACKPRESSURE_FAULT_ROUNDS` starved rounds or on fiber-pool exhaustion. |
| `HOST_ACTION_CALL`       | 44      | `actionId` (`a`), `argc` (`b`), `callSiteId` (`c`)    | `[arg0, ..., arg(argc-1)] -> [result]`      | `ScriptError` if no action holds `actionId`, the resolved action is not host-backed, it is async, or its `execSync` is missing. |
| `HOST_ACTION_CALL_ASYNC` | 45      | `actionId` (`a`), `argc` (`b`), `callSiteId` (`c`)    | `[arg0, ..., arg(argc-1)] -> [handle]`      | Same as `HOST_ACTION_CALL` but faults if the action is sync or its `execAsync` is missing; a full handle table backpressures (parks and retries next think), faulting `StackOverflow` only after `HANDLE_BACKPRESSURE_FAULT_ROUNDS` starved rounds. A binding declaring `uncappedHandles` skips the capacity check and allocates outside the cap. |

`actionSlot` indexes `Program.actions`, which holds bytecode actions
only; `ACTION_CALL` / `ACTION_CALL_ASYNC` fault if the indexed entry is
not a bytecode action. Host actions are invoked by id through
`HOST_ACTION_CALL` / `HOST_ACTION_CALL_ASYNC` and carry no `Program.actions`
entry. See [Calling convention](#host-call-layout) for the shared arg-buffer
shape and [Action call state model](#action-call-state-model) for
state-slot routing and `HandleId` allocation.

`HOST_ACTION_CALL` / `HOST_ACTION_CALL_ASYNC` dispatch a host action by
its stable registry `actionId` (assigned at registration; see
[Id-spaces](#id-spaces)) rather than by a program-local slot: the VM
resolves the binding via `services.runtime.actions.getById(actionId)`,
validates it is host-backed with the opcode-matching sync/async-ness, and
invokes `execSync` / `execAsync` with the same arg-buffer, callsite
binding, and `HandleId` discipline as a host function call. They carry no
`Program.actions` entry.

#### Rule trigger host action

This contract does not enumerate host actions; their ids and bodies
belong to the modules that register them. One is specified here because
the scheduler participates in settling it: the **rule trigger**,
`actionId` 9, backed by core host function id 107. It is asynchronous,
takes no arguments, and is dispatched through `HOST_ACTION_CALL_ASYNC`
immediately before the WHEN expression of a rule whose trigger mode is
`then`; the rule consumes the handle with an ordinary `AWAIT`.

The action reads the calling rule's **subject** -- the immediately
preceding sibling, resolved through
`services.brain.program.getPrecedingSiblingRuleFuncId` -- and answers
one of three ways:

- **Immediate true**, when the subject completed this think: its firing
  record reads `DidFire`, no fiber in its subtree is live, and it carries
  no abandonment mark. The `AWAIT` falls through without suspending.
- **A pending handle**, while any fiber in the subject's subtree is
  live. Before returning it, the action writes the *calling* rule's own
  firing record as `DidNotFire`, so a chain-gated sibling below it
  evaluates during the wait. The handle occupies the subject's watcher
  slot; see [Fiber scheduling](#fiber-scheduling).
- **Immediate false**, when the subject is settled without a firing (its
  record reads `DidNotFire`) or its firing was abandoned: a fault or a
  cancellation anywhere in its cluster left it marked, so an emptied
  subtree it fired into is not a completion.

A pending handle resolves with the subject's final outcome: `true` when
the subject's subtree emptied after a firing, `false` when the subject's
evaluation ended without firing, its cluster faulted, or it was
cancelled. Page cancellation cancels the waiting fiber like any child
fiber; its pending trigger handle is settled by the cancelled subject
cluster's settle walk, resolving `false` -- the ordinary skip -- so the
handle never reports a distinct cancelled state and nothing leaks.

Whatever it answers, the action first makes the calling rule exactly as
new in the current think as its subject is; see "Rule newness" under
[Section boundary markers](#section-boundary-markers).

The trigger's binding declares `uncappedHandles`, so its handles are
allocated outside the `maxHandles` accounting. A rule holds at most one
watcher, so the live trigger-handle count is bounded by the program's rule
count; a `then` chain's length is therefore bounded by fibers and memory,
never by the profile's concurrent-handle cap.

### Async and cooperative scheduling

| Mnemonic | Numeric | Operands | Stack effect      | Faults |
| -------- | ------- | -------- | ----------------- | ------ |
| `AWAIT`  | 50      | none     | `[handle] -> [value]` (or fault on rejection) | `ScriptError` if the top of stack is not a handle value, or the handle id is unknown. The fiber must be suspendable. |
| `YIELD`  | 51      | none     | `[] -> []`        | The fiber must be suspendable. |

`AWAIT` pops one handle value. If the handle is already resolved,
the resolved value is pushed and execution continues in the same
tick. If rejected or cancelled, the rejection error enters the
exception path (caught by an active `TRY`, otherwise faulting the
fiber). If still pending, the fiber transitions to `WAITING` and
records its resume PC, stack height, and frame depth; the scheduler
resumes the fiber when the handle completes.

`YIELD` is a cooperative suspension point that does not allocate a
handle: the fiber's slice ends and the scheduler re-enqueues it.
Ticks are rounds (see [Fiber scheduling](#fiber-scheduling)), so the
fiber resumes at the next instruction on the **next tick**, never
later in the same tick.

Both opcodes require the fiber to be suspendable (i.e. not running
inside a non-suspendable host frame). Use in a non-suspendable
context faults the fiber with `ScriptError`.

### Exception handling

| Mnemonic  | Numeric | Operands              | Stack effect    | Faults |
| --------- | ------- | --------------------- | --------------- | ------ |
| `TRY`     | 60      | `catchRel: i16` (`a`) | `[] -> []`      | `StackOverflow` if the handler stack would exceed `maxHandlers`. |
| `END_TRY` | 61      | none                  | `[] -> []`      | -      |
| `THROW`   | 62      | none                  | `[value] -> []` | `ScriptError` if the popped value is not an error value (the dispatch loop wraps the non-error value into a `ScriptError` payload before unwinding). |

`TRY` pushes a handler entry recording the catch PC
(`pc + catchRel`), the current operand-stack height, and the
current frame depth. `END_TRY` pops the topmost handler entry
without altering the operand stack.

`THROW` pops one value. If it is an error value, that error becomes
the in-flight exception; otherwise the dispatch loop synthesizes a
`ScriptError` whose detail captures the popped value. The dispatch
loop unwinds operand stack and frames to the depths recorded by the
topmost matching handler, sets `pc = catchPc`, and pushes the error
value onto the operand stack at the handler's entry. With no active
handler, the fiber transitions to `FAULT` and any owning
async-action handle is rejected with the error.

### Section boundary markers

| Mnemonic                 | Numeric | Operands            | Stack effect         | Faults |
| ------------------------ | ------- | ------------------- | -------------------- | ------ |
| `WHEN_START`             | 70      | none                | `[] -> []`           | -      |
| `WHEN_END`               | 71      | `endRel: i16` (`a`) | `[whenResult] -> []` | -      |
| `DO_START`               | 72      | none                | `[] -> []`           | -      |
| `DO_END`                 | 73      | none                | `[] -> []`           | -      |
| `WHEN_END_PRESENT`       | 74      | `endRel: i16` (`a`) | `[whenResult] -> []` | -      |
| `WHEN_END_CHAIN`         | 172     | `endRel: i16` (`a`) | `[whenResult] -> []` | -      |
| `WHEN_END_PRESENT_CHAIN` | 173     | `endRel: i16` (`a`) | `[whenResult] -> []` | -      |

`DO_START` and `DO_END` are pure markers: they advance the PC by one
and have no other effect. They exist so the compiled bytecode
preserves the source-level rule structure for diagnostics and debug
walkers; conforming VMs must execute them without observable side
effect.

`WHEN_START` opens the WHEN section. It has no stack effect, but it is
not a pure marker: it writes the current rule's firing record as
`Evaluating`, and it clears the current rule's `__whenResult` rule
variable, so the rule holds no WHEN result of its own from here until
its gate writes one.

**The firing record.** Every rule carries one three-state value --
`Evaluating`, `DidFire`, `DidNotFire` -- held in
`services.brain.ruleFiring` and keyed by rule funcId. `WHEN_START`
writes `Evaluating`; each of the four gates below writes its computed
outcome, `DidFire` or `DidNotFire` (an `otherwise` chain gate writes a
chain-aware value derived from it, see below). The gates already
compute that outcome, so the record stores it and never re-derives it
from the WHEN value: the captured value is the pre-gate value, and
re-deriving would report the wrong answer for a presence-gated sensor
delivering a present-but-falsy value. A rule with no record reads
`DidFire`, which is what a rule whose trigger mode is `when` and whose
WHEN side is empty observes -- such a rule emits no WHEN boundary
opcodes and never writes a record, and an empty WHEN means always. The
store is allocated with the brain instance and lives exactly as long as
it; a brain re-initialization rebuilds it at that initial value. Records
are runtime-internal: not serialized and not traced.

**Rule newness.** A host function can ask whether the calling rule is
new in the current think. A rule is new in the think in which a WHEN
check of it passes after its last completed check did not, and in any
think in which a rule that encloses it is new. Each gate records a
completed check, passed or not, with one exception: an `otherwise` rule
that did not fire while its subject's record is not `DidNotFire` had its
expression skipped, and its last check stands. Cancelling the page's
rules, as leaving and restarting the page do, forgets every check, so
the first check after the page is entered counts as following one that
did not pass. A `then` rule is as new as its subject was in the think its
trigger ran in, and its own gate makes it no newer; one that waited into
a later think is not new. A rule that emits no gate is new only through
the rules that enclose it, and code outside every rule never is. The
state is runtime-internal: not serialized and not traced.

The body of an asynchronous bytecode action starts in a later think than
the `ACTION_CALL_ASYNC` that dispatches it, so the dispatch takes the
answer for the running code and the body's fiber carries it. In the
body's first fiber slice, in every function it calls and for every
asynchronous action it dispatches there, that answer stands for the
rule's own; from the body's second slice on the answer is no. What the
rule's own checks say meanwhile does not reach the body. The VM binds
the answer at the start of each slice, as it does `currentRuleFuncId`.

`WHEN_END` is the conditional gate. It pops the result of the
WHEN expression block and writes it into the current rule's reserved
`__whenResult` rule variable (every rule captures, before the gate
below), so a DO-side actuator that received no explicit argument can
read it back. Then, if the result is truthy, execution continues into
the DO block (PC advances by one); if falsy, PC advances by `endRel`,
skipping the DO block and any nested boundaries. Either way it writes
the rule's firing record with the gate outcome and records the completed
check. The capture and the record writes are side effects only; the stack
effect is unchanged.

`WHEN_END_PRESENT` is the presence-gated form of the WHEN boundary. It
captures `__whenResult` identically to `WHEN_END` (every rule captures,
before the gate), with the same operand and stack effect. It differs only
in the gate condition: the DO block runs when the WHEN result is *present*
(any non-nil value, including a falsy `0`, not-a-number, `""`, `false`,
or empty collection), and is skipped by `endRel` only when the result is nil
(absent). Both gate modes are static, compile-time properties of the rule:
the compiler emits `WHEN_END_PRESENT` only when a rule's WHEN root
expression is a sensor whose tile declares the `PresenceGated`
capability, alone or followed only by value-reading shapers, none of
them with a Boolean output, and `WHEN_END` for every other rule. A
presence-gated sensor used inside an expression (e.g. `(sensor) > 100`)
is not the bare root, so that rule emits `WHEN_END` and gates on
truthiness of the expression result.

`WHEN_END_CHAIN` and `WHEN_END_PRESENT_CHAIN` are the chain-gate
variants, emitted in place of their base gates for a rule whose
trigger mode is `otherwise`. Each carries the same single signed
`endRel` operand, captures `__whenResult` identically, computes its
fired outcome exactly as its base gate does (`WHEN_END_CHAIN` on
truthiness, `WHEN_END_PRESENT_CHAIN` on presence), and advances or
skips by `endRel` on that same condition. They differ only in the
value written to the firing record, which is chain-aware. The rule's
**subject** is the immediately preceding sibling, resolved at the gate
through `services.brain.program.getPrecedingSiblingRuleFuncId`. With
`S` the subject's record, the gate writes:

- `DidFire` when the rule fired;
- `DidNotFire` when the rule did not fire and `S` is `DidNotFire`;
- `S` unchanged otherwise (the rule did not fire and `S` is `DidFire`
  or `Evaluating`).

Read down a run of chain-gated rules, `DidNotFire` therefore means "no
rule in the run up to and including this one fired this think", which
is what makes a flat run of `otherwise` rules an if / else-if / else
ladder. Conforming VMs implement both variants.

**The WHEN result.** The `__whenResult` rule variable the four gates
write is the rule's WHEN result. A rule holds one from its gate to its
next `WHEN_START`, which clears it; a rule whose trigger mode is `when`
and whose WHEN side is empty emits no boundary opcodes and holds none.
Core host function 101 (`ContextGetWhenResult`) reads the running
rule's own where the rule holds one, else that of the nearest enclosing
rule that holds one, else nil. A read made while the running rule's
WHEN section is being evaluated, a rule parked inside its WHEN section
included, therefore reads the WHEN result of the nearest enclosing rule
that holds one -- where that is the rule's parent, the value of the
parent's firing that spawned the running rule -- and nil in a root
rule. A read made in a DO section reads the running rule's own, or, in
a rule that holds none, that of the nearest enclosing rule that holds
one. Core host function 109 (`ContextSetWhenResult`), called by
`HOST_CALL` with one argument, sets the running rule's own to that
argument and returns nil. The compiler calls 109 at the head of the DO
section of a rule whose WHEN side ends in a trailing chain of shapers,
with the value the chain's signal left on the operand stack, or nil
where the signal's bit was false. It is no method of `Context`: only
compiled rules call it.

### Frame locals

| Mnemonic      | Numeric | Operands     | Stack effect    | Faults |
| ------------- | ------- | ------------ | --------------- | ------ |
| `LOAD_LOCAL`  | 130     | `idx` (`a`)  | `[] -> [value]` | `ScriptError` if `idx >= frame.locals.size()`. |
| `STORE_LOCAL` | 131     | `idx` (`a`)  | `[value] -> []` | `ScriptError` if `idx >= frame.locals.size()`. |

Frame locals are indexed slots on the current call frame, sized at
frame creation from `FunctionBytecode.numLocals` (defaults to
`numParams`). Locals 0..numParams-1 are populated from call args
on entry; the remaining slots are nil-initialized.

### Per-callsite state slots

| Mnemonic             | Numeric | Operands     | Stack effect    | Faults |
| -------------------- | ------- | ------------ | --------------- | ------ |
| `LOAD_CALLSITE_VAR`  | 140     | `idx` (`a`)  | `[] -> [value]` | `ScriptError` if no callsite is bound and the local fallback array is unavailable, or if `idx` is out of bounds in the fallback array. |
| `STORE_CALLSITE_VAR` | 141     | `idx` (`a`)  | `[value] -> []` | Same as `LOAD_CALLSITE_VAR`. |

Per-callsite storage backs `let` / `const` variables declared at
action scope. Reads and writes route through
`services.brain.callsite.{getSlot, setSlot}` keyed by
`(currentCallSiteId, idx)`; callsite-id binding follows the
[Callsite-id binding discipline](#callsite-id-binding-discipline)
and the [Action call state model](#action-call-state-model).

### Type introspection

| Mnemonic      | Numeric | Operands    | Stack effect       | Faults |
| ------------- | ------- | ----------- | ------------------ | ------ |
| `TYPE_CHECK`  | 150     | `tag` (`a`) | `[value] -> [bool]` | -     |
| `INSTANCE_OF` | 151     | `t` (`a`)   | `[value] -> [bool]` | `ScriptError` if `t` is out of range in the program type table. |

`TYPE_CHECK` compares the popped value's tag (`Value.t`) to the
operand and pushes the boolean result. Each operand value names one
native type by its `NativeType` number, and the numbers are part of
the bytecode contract:

| Operand | Native type |
| ------- | ----------- |
| 0       | void        |
| 1       | nil         |
| 2       | boolean     |
| 3       | number      |
| 4       | string      |
| 5       | enum        |
| 6       | list        |
| 7       | map         |
| 8       | struct      |
| 9       | any         |
| 10      | union       |
| 11      | function    |
| 12      | buffer      |

`any` and `union` are static types that no value carries, so operands
9 and 10 match no value. An unknown value, an error value, and a
handle value match no operand.

`INSTANCE_OF` reads the target type from program type-table entry
`t` (see [Program type table](#program-type-table)) and pushes
`true` when the popped value is a struct value of that exact type
(on the TS reference VM, `typeId` string equality; on an integer-
identity port, type-handle equality). Non-struct values always
yield `false`.

### Indirect function calls

| Mnemonic             | Numeric | Operands     | Stack effect                                       | Faults |
| -------------------- | ------- | ------------ | -------------------------------------------------- | ------ |
| `CALL_INDIRECT`      | 160     | `argc` (`a`) | `[func, arg0, ..., arg(argc-1)] -> []`             | `ScriptError` if the popped function reference is not a `FunctionValue`, the resolved `funcId` is out of bounds, `argc` is not the number of the callee's argument parameters, or the callee declares a receiver and has `numParams` 0. `StackOverflow` if frame depth would exceed `maxFrameDepth`. |
| `CALL_INDIRECT_ARGS` | 161     | `argc` (`a`) | `[func, arg0, ..., arg(argc-1)] -> []`             | Same as `CALL_INDIRECT` minus the arity check; surplus args are dropped and missing args are nil-padded to the callee's argument parameters. |
| `CALL_MEMBER_ARGS`   | 162     | `argc` (`a`) | `[func, receiver, arg0, ..., arg(argc-1)] -> []`   | Same as `CALL_INDIRECT_ARGS`. |

A function declares whether it takes a receiver
(`FunctionBytecode.takesReceiver`). The receiver is its parameter 0
and is counted in `numParams`; the parameters after it are its
argument parameters, and a function that takes no receiver has
`numParams` of them. `CALL` passes a receiver as it passes any
argument, and so does the start of a fiber on the function. An
indirect call supplies it: `CALL_MEMBER_ARGS` passes the value below
the arguments, and `CALL_INDIRECT` and `CALL_INDIRECT_ARGS` pass
`nil`.

`CALL_INDIRECT` resolves a `FunctionValue` from the operand stack
(below the args), enforces strict arity against the callee's
argument parameters, and otherwise behaves like `CALL`. Captured
environment from the `FunctionValue` is bound to the new frame.

`CALL_INDIRECT_ARGS` is the lenient variant: it accepts any
`argc`, zero included, truncates excess args, and nil-pads missing
args to match the callee's argument parameters. It is used where
the call site cannot prove the callee's arity: a compiled
TypeScript call of a function value, whose callee may declare fewer
or more parameters than the call gives, and a callback the compiled
code calls itself (a list method's, a map's `forEach`, the map
function of `Array.from`).

`CALL_MEMBER_ARGS` is the call of a function value read from an
object, `o.f(...)`: the object is on the stack between the function
value and the arguments. A callee that takes a receiver gets the
object as its parameter 0, the same value and not a copy. Any other
callee gets the arguments alone, and the object is dropped. Arity is
lenient, as for `CALL_INDIRECT_ARGS`.

### Closures

| Mnemonic       | Numeric | Operands                                | Stack effect                                            | Faults |
| -------------- | ------- | --------------------------------------- | ------------------------------------------------------- | ------ |
| `MAKE_CLOSURE` | 170     | `funcId` (`a`), `captureCount` (`b`)    | `[capture0, ..., capture(captureCount-1)] -> [func]`    | -      |
| `LOAD_CAPTURE` | 171     | `captureIdx` (`a`)                      | `[] -> [value]`                                         | `ScriptError` if the current frame has no captures, or `captureIdx >= captures.size()`. |

`MAKE_CLOSURE` pops `captureCount` values right-to-left to preserve
push order, and pushes a `FunctionValue` bound to `funcId` whose
`captures` field carries the popped values. The resulting value is
callable through `CALL_INDIRECT` / `CALL_INDIRECT_ARGS` /
`CALL_MEMBER_ARGS`; the new frame's `captures` field aliases the
closure's captures.

`LOAD_CAPTURE` reads the current frame's capture by index; only
frames created by an indirect call from a closure value carry a
captures list.

### List operations

| Mnemonic      | Numeric | Operands              | Stack effect                          | Faults |
| ------------- | ------- | --------------------- | ------------------------------------- | ------ |
| `LIST_NEW`    | 90      | `_` (`a`), `k?` (`b`) | `[] -> [list]`                        | -      |
| `LIST_PUSH`   | 91      | none                  | `[list, item] -> [list]`              | `ScriptError` if the popped list is not a list value. |
| `LIST_GET`    | 92      | none                  | `[list, index] -> [value]`            | `ScriptError` if not a list, or `index` is not a number. Out-of-bounds reads return `nil`. |
| `LIST_SET`    | 93      | none                  | `[list, index, value] -> [list]`      | `ScriptError` if not a list, or `index` is not a number. |
| `LIST_LEN`    | 94      | none                  | `[list] -> [number]`                  | `ScriptError` if not a list. |
| `LIST_POP`    | 95      | none                  | `[list] -> [value]`                   | `ScriptError` if not a list. Empty-list pop yields `nil`. |
| `LIST_SHIFT`  | 96      | none                  | `[list] -> [value]`                   | `ScriptError` if not a list. Empty-list shift yields `nil`. |
| `LIST_REMOVE` | 97      | none                  | `[list, index] -> [value]`            | `ScriptError` if not a list, or `index` is not a number. |
| `LIST_INSERT` | 98      | none                  | `[list, index, value] -> []`          | `ScriptError` if not a list, or `index` is not a number. |
| `LIST_SWAP`   | 99      | none                  | `[list, i, j] -> []`                  | `ScriptError` if not a list, or either index is not a number. |

`LIST_NEW`'s `b` operand is optional: when present, it indexes the
program type table for the list's type (faulting `ScriptError` when
out of range); when omitted, the typeId defaults to
`list:<unknown>`. The `a` operand is reserved.

All in-place list mutations (`LIST_PUSH`, `LIST_SET`, `LIST_INSERT`,
`LIST_SWAP`, `LIST_POP`, `LIST_SHIFT`, `LIST_REMOVE`) modify the
target list value directly; the list reference is the same value
seen elsewhere on the stack and in variables. Numeric indices are
floored to integers before indexing.

### Map operations

| Mnemonic     | Numeric | Operands              | Stack effect                  | Faults |
| ------------ | ------- | --------------------- | ----------------------------- | ------ |
| `MAP_NEW`    | 100     | `_` (`a`), `k?` (`b`) | `[] -> [map]`                 | -      |
| `MAP_SET`    | 101     | none                  | `[map, key, value] -> [map]`  | `ScriptError` if the popped value is not a map, or `key` is not a string or number. |
| `MAP_GET`    | 102     | none                  | `[map, key] -> [value]`       | Same constraints as `MAP_SET`. Missing keys yield `nil`. |
| `MAP_HAS`    | 103     | none                  | `[map, key] -> [bool]`        | Same constraints as `MAP_SET`. |
| `MAP_DELETE` | 104     | none                  | `[map, key] -> [map]`         | Same constraints as `MAP_SET`. |

`MAP_NEW`'s `b` operand has the same optional type-table-index
behavior as `LIST_NEW`'s; the default typeId is `map:<unknown>`.
Map keys are restricted to string and number values; key equality
follows the underlying platform `Dict` semantics (numbers compare
by value, strings by character sequence).

### Struct operations

| Mnemonic             | Numeric | Operands                          | Stack effect                                                            | Faults |
| -------------------- | ------- | --------------------------------- | ----------------------------------------------------------------------- | ------ |
| `STRUCT_NEW`         | 110     | `_` (`a`), `t?` (`b`)             | `[] -> [struct]`                                                        | `ScriptError` if `a` is non-zero (reserved) or `t` is out of range in the program type table. |
| `RESERVED_111`       | 111     | none (reserved)                   | reserved opcode number, no handler                                     | The VM has no handler; the dispatcher faults `ScriptError` ("Unknown opcode") if one is encountered. |
| `RESERVED_112`       | 112     | none (reserved)                   | reserved opcode number, no handler                                     | The VM has no handler; the dispatcher faults `ScriptError` ("Unknown opcode") if one is encountered. |
| `STRUCT_COPY_EXCEPT` | 113     | `numExclude` (`a`), `t?` (`b`)    | `[source, key0, ..., key(numExclude-1)] -> [struct]`                    | `ScriptError` if any exclude key is not a string, or the source value is not a struct. |
| `RESERVED_114`       | 114     | none (reserved)                   | reserved opcode number, no handler                                     | The VM has no handler; the dispatcher faults `ScriptError` ("Unknown opcode") if one is encountered. |
| `STRUCT_SET_FIELD`   | 115     | `fieldId` (`a`)                   | `[struct, value] -> [struct]`                                           | `ScriptError` if the source is not a struct, or the registered `fieldSetter` returns `false`. |
| `STRUCT_DEEP_COPY`   | 116     | none                              | `[value] -> [copy]`                                                     | Never faults. |

`STRUCT_NEW`'s `b` operand, when present, indexes the program type
table for the struct's type (faulting `ScriptError` when out of
range); when omitted, the typeId defaults to `struct:<anonymous>`.
The dispatcher pre-allocates a field list sized to the type's field
storage (`maxFieldId + 1` slots; empty for an anonymous struct) and
pushes the empty struct. Field population is id-based: the compiler
follows `STRUCT_NEW` with one `STRUCT_SET_FIELD <fieldId>` per
initialized field. The `a` operand is reserved and must be 0.

`RESERVED_111`, `RESERVED_112` and `RESERVED_114` are reserved opcode
numbers with no VM handler. Their enum members and empty
`OPERAND_SCHEMA` entries are kept so the struct opcodes keep their
numbers and the binary codec round-trips the reserved numbers. The VM
has no dispatch case for them, so executing one faults `ScriptError`
("Unknown opcode").

`STRUCT_COPY_EXCEPT` builds a new struct value (typed by the optional
`b` operand, or carried over from the source's typeId when no
replacement type is given) by copying every field `source` stores, in
a slot of its type or added (see [Added fields](#added-fields)),
except those whose names appear in the popped exclude key set. A
copied field goes into the slot the result's type gives its name;
where the result's type has no field of that name, it becomes an added
field of the result. The result's added fields are the fields of the
source's type that its own type lacks, in the order the source's type
lists them, then the source's added fields in their order. It is the
dynamic-key fallback of the name-keyed field-access family
(`GET_FIELD` / `SET_FIELD`): the compiler emits it only when an
exclusion key or the rest type is unknowable at compile time (computed
property keys). A statically-typed object-rest copy does not use it;
it lowers to `STRUCT_NEW` plus, per field, a `GET_FIELD` by name from
the source and a `STRUCT_SET_FIELD` by id into the new struct.

`STRUCT_SET_FIELD` is the id-keyed field store. A front-end emits it
where it knows the struct type of the value itself when it compiles, as
for a struct it has just built with `STRUCT_NEW`. The operand is the
field's numeric `fieldId` (its `StructFieldDef.fieldIndex`). Dispatch:
if the struct's registered `StructTypeDef` has a `fieldSetter`, the
opcode calls it with the `fieldId` (this is how native-backed structs
project host objects); otherwise it writes `StructValue.v` at the
`fieldId` slot. Closed structs store field values in
`StructValue.v: List<Value>` indexed by `fieldId`; missing list entries
read as `nil`. `STRUCT_SET_FIELD` is a **pure store -- it does not
copy** the value (JavaScript-style reference semantics). A field is
read by its name, with `GET_FIELD` (see [Generic field
access](#generic-field-access)).

A registered `fieldSetter` that returns `false` **rejects the write**,
and a rejection is a fault, never a no-op: the field is left unwritten,
and the instruction raises `ScriptError` located at itself. The fault
does not unwind through the handler stack -- an enclosing `TRY` does
not catch it -- so the fiber transitions to `FAULT` at that instruction
and executes nothing further. From there it is an ordinary fault: the
fault event carries `ScriptError`, any async-action handle the fiber
owns is rejected with it, and the fiber's rule respawns on the next
think.

`STRUCT_DEEP_COPY` pops a value and pushes a deep copy of it. It
copies struct values recursively (a new `StructValue` with a cloned
field list, cloned added fields, and a snapshotted native handle when
the type registers `snapshotNative`); lists, maps, and primitives pass
through unchanged (reference/immutable). A struct reached more than
once from the copied value, through slots or added fields, is copied
once, and every reference to it in the copy is to that one copy: a
copy has the shape of its source, a struct that holds itself included.
`snapshotNative` is called once for each copied struct that has a
native handle and whose type registers the hook. A list or a map is
shared by the copy and its source, so a struct held in one is not
copied: a struct that holds itself only through a list copies to a
struct whose list still holds the source. `STRUCT_DEEP_COPY` is the
explicit primitive a front-end emits before `STRUCT_SET_FIELD` or
`SET_FIELD` when it wants struct *value* semantics on assignment.

### Generic field access

| Mnemonic         | Numeric | Operands | Stack effect                              | Faults |
| ---------------- | ------- | -------- | ----------------------------------------- | ------ |
| `GET_FIELD`      | 120     | none     | `[source, fieldName] -> [value]`          | `ScriptError` if `fieldName` is not a string. Non-struct sources yield `nil`. |
| `SET_FIELD`      | 121     | none     | `[source, fieldName, value] -> [source]`  | `ScriptError` if `fieldName` is not a string, the source is not a struct, or the registered `fieldSetter` returns `false`. |

`GET_FIELD` and `SET_FIELD` are the name-keyed field-access opcodes: the
field name is on the stack. `GET_FIELD` is the read of a struct field. A
front-end emits `SET_FIELD` where it does not know the struct type of
the value itself when it compiles: a field selected by a computed key,
and a field of a value whose own struct type may differ from the type
the source gives it, as in a structurally typed language. The brain rule
compiler emits `GET_FIELD` for every field a rule reads and `SET_FIELD`
for the field an assignment names: an action can hand a rule a value of
another struct type than the one it declares. For each link of the chain
of declared field reads the assignment goes through, it emits a store
back that goes by the object the link was read from: an `INSTANCE_OF`
test of that object against each struct type that has a `fieldSetter`
and declares the link's name, of those registered, with the fields and
the setter they have, when the rule is compiled, and a `SET_FIELD` where
the object is an instance of one. It stores nothing into any other
object. Where the type declares the field read-only, the compiled rule
leaves the field as it is for a value that is an instance of a type the
field's declared type gives, a nullable wrapper aside: that type where
it is a struct type with a `fieldGetter` or a `fieldSetter`, none where
it is another struct type, and every registered struct type with either
hook where it is no struct type. Any other value goes to the setter. A
host that compiles a rule on one machine and runs it on another
registers each type where it compiles with the `fieldSetter` and the
fields the type has where it runs. `GET_FIELD` and `SET_FIELD` resolve
the name to its numeric `fieldId` through the
`StructTypeDef.fieldIndexByName` of the value's own type, then dispatch
by that id: `GET_FIELD` calls the registered `fieldGetter` where the
type has one and otherwise reads `StructValue.v` at the `fieldId` slot,
and `SET_FIELD` stores as `STRUCT_SET_FIELD` does (a `fieldGetter` or
`fieldSetter` receives the numeric `fieldId`, not the name). For a
program-local struct the name -> id map travels in the program type
table (the TYPS `struct.fields`, see
[Program type table](#program-type-table)), so a separately-built VM
resolves the same id without a host type registry. A name that resolves
to no field of the value's type names an added field of the value (see
[Added fields](#added-fields)): `GET_FIELD` reads the added field of
that name, or `nil` when the value has none, and `SET_FIELD` stores the
value as the added field of that name, adding it when the value has
none. Neither calls a `fieldGetter` or `fieldSetter` for such a name. A
non-struct source reads as `nil` (`GET_FIELD`) or faults (`SET_FIELD`).
A name that does resolve carries the setter rejection of
`STRUCT_SET_FIELD` unchanged: a `fieldSetter` returning `false` raises
`ScriptError` at the `SET_FIELD` instruction.

`SET_FIELD` is a pure store, as `STRUCT_SET_FIELD` is: it does not
copy the value. A front-end that wants struct value semantics on
assignment emits `STRUCT_DEEP_COPY` before either store.

A store through a chain of field reads (`a.b.c = v`) takes more than the
one store, because a `fieldGetter` can hand out a copy of what the host
holds. A front-end compiles such a store as a read of each link of the
chain, a store into the last value read, and then a store of each link's
value back into the value it was read from, innermost first, where the
type of that value has a `fieldSetter` that takes the link's name. A
value held by reference needs no store back, and one would put back a
value that code between the read and the store replaced. A read-only
field that holds an object of the host by reference is left as it is: a
store through the object reaches the host through the object's own
hooks, and storing it back would ask the host to replace a read-only
field with the object it holds. Where the host handed out a copy of such
an object instead, a change to the copy is not stored back. The brain
rule compiler's form of these stores is the one this section describes
above.

---

## Value model

### Struct field indices

Every registered `StructTypeDef` exposes its fields as a
`List<StructFieldDef>`, each carrying a `fieldIndex` that is the
field's **author-assigned** numeric id, supplied at registration
(`StructFieldInput.fieldIndex`) and validated to be a non-negative
integer that is unique within the struct (including across
`addStructFields` extensions). The id is durable: ids are assigned by
hand, are intended to be append-only and never reused after a field is
removed, and are decoupled from declaration position -- so a struct may
have a sparse id set (a removed field leaves a reserved gap), and
`fields.get(i).fieldIndex === i` does **not** hold in general.

`fieldIndex` is also the field's **storage slot**: a struct value's
`StructValue.v: List<Value>` is sized to `maxFieldId + 1`, and
`STRUCT_SET_FIELD <fieldId>` uses the id directly as the index, as
`GET_FIELD` and `SET_FIELD` do once they have resolved a name to it.
Consumers that need a stable per-field id should use `fieldIndex`
rather than the field's name string.

### Added fields

A struct value holds, beside the slots of its type, zero or more added
fields: each a name and a value, kept in order. `STRUCT_NEW` builds a
value with none, and a constant struct value in `constantPools.values`
holds none. `SET_FIELD` adds one after the others, or replaces the
value of the one the value has, when it is given a name the value's
type lacks; storing `nil` leaves the field in place, holding `nil`.
`GET_FIELD` reads one.

A field of the value's type takes precedence over an added field of
its name. Such a pair arises only when a type is defined again with
one more field while a value of it is held: `GET_FIELD` and
`SET_FIELD` then act on the declared field, and `STRUCT_COPY_EXCEPT`
does not copy the added one.

Added fields belong to the value. They do not change its `typeId`, its
truthiness, or what `INSTANCE_OF` answers, and `STRUCT_SET_FIELD` does
not write them. `STRUCT_DEEP_COPY` and `STORE_VAR_SLOT` copy them with
the value, in their order; a struct held in an added field is copied
recursively, as one held in a slot is. `STRUCT_COPY_EXCEPT` carries
them as its own paragraph states.

A native-backed value holds its added fields on the struct value, not
on the host object: a field hook is never called for a name the type
lacks, and a struct value a host builds for a host object, a field
hook's result included, starts with none. A field added to a value a
`fieldGetter` returned is therefore on that returned value alone. A
host function given a struct value reads the slots of the value's type
or its native handle; an added field is outside what an operator
overload or a conversion registered for the type reads.

### Constant pool layout

Programs carry an aggregate `constantPools: ConstantPools` whose three
parallel sub-pools each have an independent index space:

- `constantPools.numbers: List<number>` -- raw `number` values pushed by
  `PUSH_CONST_NUM` and wrapped into `NumberValue` at runtime.
- `constantPools.strings: List<string>` -- raw `string` values pushed by
  `PUSH_CONST_STR`. String constants carry data only; type identity
  lives in the [program type table](#program-type-table).
- `constantPools.values: List<Value>` -- residual pool for tagged values
  that do not fit the typed pools (e.g. `BoolValue`, `NilValue`,
  `FunctionValue`, `StructValue`, `BufferValue`). Pushed by `PUSH_CONST_VAL`.

Pool indices are independent: a `PUSH_CONST_NUM 3` and a
`PUSH_CONST_STR 3` reference unrelated entries. The linker and
tree-shaker remap each pool independently; cross-pool offsets are
carried as a `ConstantOffsets` aggregate.

### Buffer values

A `BufferValue` is an immutable sequence of raw bytes (each `0-255`),
the `NativeType.Buffer = 12` native type (appended after
`Function = 11`). It carries no typeId and no nested values; equality is
byte-for-byte content equality. The reference VM backs it with the
platform `IByteArray`; an integer-identity port mirrors the byte run
(constant buffers may borrow the program-image byte slab; host-built
buffers own a managed byte run). There are no buffer opcodes: a buffer
enters the VM only as a `PUSH_CONST_VAL` constant (host-function access
to buffers is a separate host-function surface, not part of this
opcode contract).

In the binary `.mcprogram` value encoding (the `CVAL` section, format
version 5), a buffer is the value tag byte `12`, then a var-uint byte
count, then exactly that many raw bytes (distinct from the UTF-8
length-prefixed string encoding). The tag and encoding are append-only:
a buffer-free program never emits them, and the format version is
unchanged.

### Program type table

Programs carry a type table (`Program.types: List<ProgramTypeEntry>`)
holding one entry per distinct type the program references. Type
identity travels exclusively by table index:

- `INSTANCE_OF.a`, and the optional `b` operands of `LIST_NEW`,
  `MAP_NEW`, `STRUCT_NEW`, and `STRUCT_COPY_EXCEPT`, are type-table
  indices.
- `FunctionBytecode.injectCtxTypeIdx` (the injected execution-context
  struct type of a function) is a type-table index.
- Constant values in `constantPools.values` resolve their typeIds
  through the table on the wire; enum constants carry
  `(type index, symbol ordinal)` pairs.

Entry kinds (child references are table indices strictly less than
the entry's own index, so a single forward pass interns the table):

- `atom { atomId }` -- a core/target nominal type identified by its
  stable type-atom id (declared in `runtime/abi-ids.ts` and the
  target's id declarations; core ids are below
  `TARGET_TYPE_ATOM_BASE = 1024`, target ids at or above it).
- `list { elem }`, `map { key, value }` -- parameterized containers.
- `union { members }` -- members follow the registry's canonical
  sorted member order.
- `function { params, result }` -- structural function type.
- `nullable { base }` -- nullable wrapper.
- `struct { name, maxFieldId, fields }` -- a program-local struct.
  Identity is the table position; `name` is carried for round-trip;
  field storage holds `maxFieldId + 1` slots (`maxFieldId` is -1 for a
  fieldless struct). `fields` is the field name -> id map (a list of
  `{ name, fieldIndex }` pairs) the name-keyed opcodes (`GET_FIELD` /
  `SET_FIELD` / `STRUCT_COPY_EXCEPT`) resolve names against; a struct
  accessed only by field id may carry none.
- `enum { name, symbols }` -- a program-local enum; `symbols` lists
  the symbols in declared order (defining the ordinals used by enum
  constant values), each carrying its key and its declared primitive
  value. All symbols of one enum share a value kind: all string or
  all number (the registry rejects mixed enums at registration).
  Numeric values are at the profile precision. The shared
  `ConvEnumToString`, `ConvEnumToNumber` and `ConvEnumToValue` core
  host functions read these values at runtime.

For an enum type registered as an atom, the registered declaration's
symbol order is the ordinal source and is ABI: append-only, never
reordered, never reused; its symbol values resolve through the
runtime's type registry.

On the TS reference VM each entry resolves to its `TypeId` string and
the runtime keeps string-keyed type identity; an integer-identity
port interns the table once at load (atoms bind to the statically
mirrored atom table; structural and program-local entries become
local handles) and compares types as integers.

#### TYPS binary section

The binary `.mcprogram` form (format version 5) encodes the table as
the `TYPS` section, positioned after `CSTR` and before `CNUM` so the
later sections can reference it. Layout: a var-uint entry count, then
per entry a tag byte followed by its fields (all var-uints):

| Tag | Kind     | Fields |
| --- | -------- | ------ |
| 0   | atom     | `atomId` |
| 1   | list     | `elem` |
| 2   | map      | `key`, `value` |
| 3   | union    | `memberCount`, members |
| 4   | function | `paramCount`, params, `result` |
| 5   | nullable | `base` |
| 6   | struct   | `nameIdx` (CSTR), `slotCount` (= `maxFieldId + 1`), `fieldCount`, then per field `nameIdx` (CSTR) and `fieldId` |
| 7   | enum     | `nameIdx` (CSTR), `symbolCount`, then when `symbolCount > 0` a value-kind byte (`0` number, `1` string) followed per symbol by its key CSTR index and its value (a CNUM-format number entry for kind `0`, a CSTR index for kind `1`) |

TypeId strings are never written; the decoder reconstructs them
(atoms through the runtime's atom registrations, structural entries
through the deterministic composition rules, program-local entries
through their carried names). A reader rejects: an unknown tag byte,
a child reference at or beyond its entry's own index, an atom id not
registered in the decoding runtime, an enum ordinal outside its
type's symbol list, an enum value-kind byte other than `0`/`1`, and
a format version other than its own.

---

## Calling convention

### Host-call layout

Host functions registered through `IFunctionRegistry` are invoked
via the `HOST_CALL`, `HOST_CALL_ASYNC` and `HOST_CALL_DETACHED`
opcodes (see the [Host calls](#host-calls) rows in the opcode
reference for numeric assignments and per-row stack effects).

Operands:

- `fnId` is the function id assigned at registration time by
  `IFunctionRegistry`.
- `argc` is the **arg buffer width**. The dispatcher trusts `argc`
  to be the width on the operand stack;
  `argc == fnEntry.callDef.argSlots.size()` is true by construction
  for compiler-emitted call sites. Carried as an operand to avoid the
  registry indirection on the hot dispatch path.
- `callSiteId` is the instruction's call-site operand. The call site a host
  keys per-call-site state by (e.g. timer carry, accumulator state) is
  derived from it; see
  [Callsite-id binding discipline](#callsite-id-binding-discipline).

Before invoking the host, the dispatcher sets
`fiber.executionContext.currentCallSiteId` to the call's call site.

**Arg buffer.** The compiler reserves `argc` operand-stack slots
immediately preceding the call by emitting `argc` `PUSH_CONST_VAL`
of `NIL_VALUE` followed, for each user-supplied slot, by a
`STACK_SET_REL d` that overwrites the right filler. Slot ids are
indices into `callDef.argSlots`. The host reads slot `i` as
`args.get(i)`. Unsupplied slots are observed as `NIL_VALUE`; check
via `isNilValue(args.get(i))`. There is no `args.has(i)` distinct
from this -- "missing" and "explicitly nil" are not separable in
this ABI.

**Emit-side `d` formula.** Let `N = argc`. After pushing the `N`
NIL fillers the stack top is at the position of the last filler.
For target slot `s` in `0..N-1`, after pushing the user expression
the new top sits one slot above the buffer; after the implicit pop
in `STACK_SET_REL`, the new top is at the position of the last
filler. The d that addresses slot `s` from that new top is:

```
d = (N - 1) - s
```

Slot `0` therefore emits `STACK_SET_REL N-1` (deepest fill); slot
`N-1` emits `STACK_SET_REL 0` (overwrites the topmost filler with
the popped expression -- not a no-op under the top-element
convention). The compiler emits the same
`lower expr; STACK_SET_REL d` pair for every supplied slot
regardless of order; the formula is independent of emission order.

**Sync vs async.** Sync and async hosts share the slot layout but
have different lifetime contracts:

- `HostSyncFn.exec(ctx, args: ReadonlyList<Value>): Value` --
  `args` is a `Sublist` view over the operand stack. The wrapper is
  ephemeral; the sync host must read what it needs into locals and
  return. Individual `Value` heap objects retrieved through
  `args.get(i)` are always safe to retain.
- `HostAsyncFn.exec(ctx, args: ReadonlyList<Value>, handle: AsyncHandle)` --
  `args` is an owned snapshot allocated by the dispatcher (a fresh
  `List<Value>`). The async host may close over the wrapper and
  individual values across the async boundary, then resolve or
  reject the handle whenever the work completes. The contract is the
  same under `HOST_CALL_ASYNC` and `HOST_CALL_DETACHED`.

The dispatcher pops the buffer (or, for async, copies it then
pops) before the host call returns, so the buffer is no longer
visible to the host's continuation.

**Re-entry.** A host `exec` body must not invoke any of the four VM
entry points listed in [Single-entry guarantee](#single-entry-guarantee).
Within the synchronous duration of an `exec` call the host may read
its `args` view and the rest of `ctx`, but must not call back into
`brain.think()`, `scheduler.tick()`, `runFiber()`, or async-handle
resolution. See that section for the full transitive rule.

Action calls (`ACTION_CALL` / `ACTION_CALL_ASYNC` and
`HOST_ACTION_CALL` / `HOST_ACTION_CALL_ASYNC`) use the same
positional buffer shape as host calls. The compiler pushes one
`NIL_VALUE` filler per declared action slot, lowers each supplied
argument expression, and stores it into the slot with
`STACK_SET_REL argc-1-slotId`. Operand `a` is the bytecode action
slot (`ACTION_CALL`) or the stable host action id (`HOST_ACTION_CALL`),
operand `b` is `argc`, and operand `c` is the call-site operand, from
which the VM derives the call's call site (see
[Callsite-id binding discipline](#callsite-id-binding-discipline)).

Host-bound sync actions receive a transient
`ReadonlyList<Value>` stack view and host-bound async actions receive
an owned snapshot, matching the host function lifetime contract
above. Bytecode actions do not receive an args map or list object:
their frame locals are laid out as `ctx` (when injected), then one
local per action slot. `args.<name>` in user-authored action code
lowers directly to that slot local. Reading the whole `args` object
is unsupported.

Sparse, optional, conditional, and repeated slots are represented by
`NIL_VALUE` when absent. There is no per-call presence map, so user
code that needs an omitted value to behave like a default must express
that fallback explicitly, for example with `??`.

**The nothing test and the conversion guard.** Both are obligations
on the compilers. The brain compiler evaluates a call's argument
values in placement order -- the order their tiles are placed, bare
values and the values placed after parameter words together, the
values of one repeated slot evaluating together at the position of
the slot's first value, each tested on its own -- and applies the
nothing test to every placed value that is not a literal (the nil
literal, or a literal of a non-nullable number, boolean, string, or
enum type), as soon as the value evaluates and before any conversion
of it. A value whose static type is number, boolean, or string is
nothing exactly when it is nil; a value of any other static type is
nothing exactly when it is nil, void, unknown, an error value, or a
struct whose type's existence hook reports it gone. A placed value
the build drops as uncompilable evaluates to nothing, is tested, and
suppresses its call. When a tested value is nothing the call is
suppressed: no later argument value evaluates, the action is not
dispatched (no body runs, no handle is allocated, no `AWAIT` runs,
the call site's per-call state is untouched, and none of the action's
outputs is written), and the call's result is `NIL_VALUE`. A lone
parameter word places no value: nothing in it is tested, the action
is dispatched, and the parameter's value slot keeps its `NIL_VALUE`
filler. No compiler that emits an implicit conversion calls it with
nil, so a conversion of nil is nil because the call is skipped; this
binds every such compiler and no conversion. A VM sees ordinary
bytecode, and owes the test and the guard nothing beyond the opcodes
and host functions this contract requires of it, `TYPE_CHECK`
included.

**Sync host-call failure.** A synchronous host body reports failure
instead of producing a result, and the failure escapes the dispatch
before the call is observed. The calling fiber faults with the
failure's `ErrorCode` -- `ScriptError` for a plain dispatch-time
exception -- on the direct fault path, not through the fiber's `TRY`
handlers: nothing is pushed, the pc does not advance, and no
action-return event is emitted, so a `HOST_ACTION_CALL` that fails
renders a `fault` record and no `action` record in an observable
trace. The TS reference expresses the failure as a raise out of
`exec`; an implementation whose sync bodies instead return an error
value applies the same ordering, faulting before any observation.

### Operator monomorphization

Arithmetic on primitive `NumberValue` (and other primitive) operands
is monomorphic on the dispatch hot path. Operator overload resolution
happens at compile time: the compiler resolves each operator use to a
concrete `BrainFunctionEntry` and emits `HOST_CALL <fnId>` over the
prescribed NIL+STACK_SET_REL arg-buffer pattern (above). The runtime's
dispatch loop never consults `IOperatorTable`, `IOperatorOverloads`,
or `ITypeRegistry` to dispatch a primitive arithmetic instruction.
The dispatch loop only consults `ITypeRegistry` for struct-shaped
opcodes (e.g. `GET_FIELD`, `SET_FIELD`, `STORE_VAR_SLOT` when
deep-copying a struct value).

---

## Page lifecycle hooks

Every `BytecodeExecutableAction` declares up to three optional
hook function ids that the brain runtime dispatches at well-defined
points in a page's life. Every host-bound action declares up to two
optional host hook callbacks that the brain runtime dispatches at
the same points. These hooks own all per-callsite state setup,
re-setup on respawn, and teardown.

A hook reads the clock of the think it runs in: a pending page change is
carried out at the start of a think, after that think's `time`, `dt` and
`currentTick` are stamped, so a deactivation or activation hook reads the
values the rules and the action bodies of the same think read. The hooks
that run when the brain starts, on every start, read a `time`, a `dt` and a
`currentTick` of 0. The deactivation hooks that `shutdown` runs belong to no
think and read the clock of the last think.

### Bytecode hook fields

`BytecodeExecutableAction` carries:

- `initializerFuncId?: number` -- runs at most once per
  `(brainInstance, callSiteId)` pair, the first time that callsite
  is activated. The compiler emits the module-level code of the
  tile's file into this function: its `let` / `const` initializers,
  its static-field initializers, and its other top-level statements,
  in source order. After the first run, the callsite's storage is
  considered initialized and the function is not invoked again for
  the same brain instance, even across page exits and re-entries,
  until the brain itself is shut down.
- `activationFuncId?: number` -- runs every time the page
  containing this callsite becomes active. The compiler reserves
  this slot for an in-action `onPageEntered` handler; without that
  source-level construct, user programs leave it unset.
- `deactivationFuncId?: number` -- runs every time the page
  containing this callsite becomes inactive. The compiler reserves
  this slot for an in-action `onPageExited` handler; without that
  source-level construct, user programs leave it unset.

### Host hook fields

Host-bound actions carry:

- `onInitialized?: (...) => void` -- runs at most once per
  `(brainInstance, callSiteId)` pair, on the first activation
  that allocates the call site, before `onPageEntered` fires
  for the same activation. Symmetric to the bytecode
  `initializerFuncId`. Cleared by
  `services.brain.callsite.reset(callSiteId)` (re-runs on the next
  activation) and by the orchestrator's brain shutdown (re-runs on
  the next brain startup). Soft `requestPageRestart` does not
  re-fire this hook.
- `onPageEntered?: (...) => void` -- runs every time the page
  containing this callsite becomes active.
- `onPageExited?: (...) => void` -- runs every time the page
  containing this callsite becomes inactive.

When `onInitialized` is set, the brain runtime calls
`services.brain.callsite.ensure(callSiteId)` for the host callsite to
detect first-touch; when it is unset, no callsite record is
allocated for the host action and no first-touch dispatch
occurs.

### Brain-instance-scoped lifetime

All callsite storage -- bytecode state slots and host state -- is
scoped to a single brain instance. The runtime contract is:

- Storage is allocated **lazily** on first write
  (`services.brain.callsite.setSlot`, `services.brain.callsite.setHostState`) or
  on the first `services.brain.callsite.ensure(callSiteId)` call for
  actions that declare an `initializerFuncId`.
- `services.brain.callsite.ensure(callSiteId)` returns `true` on the first
  call for a callsite (newly allocated) and `false` thereafter. The
  brain runtime uses this result to dispatch `initializerFuncId`
  exactly once per allocation.
- Storage **persists** across page exits and re-entries within the
  same brain instance. Returning to a page does not reset its
  callsite state.

### Explicit reset primitives

The runtime exposes two primitives for callers (host code and the
brain runtime itself) to discard callsite state explicitly:

- `services.brain.callsite.reset(callSiteId)` -- deallocates the bytecode
  state slot block and the host-side cell for the callsite together.
  The next `services.brain.callsite.ensure` for the same id returns `true`
  and the next page activation re-runs the `initializerFuncId` for
  that callsite.
- `services.brain.callsite.clearHostState(callSiteId)` -- clears the
  host-side state cell for the callsite without affecting bytecode
  state slots.

Each acts on the record of the id it is given. A call made inside an action
body has a call site of its own, so resetting the body's call site leaves
the host state of the calls made inside it.

These primitives are the only sanctioned way to force a re-init
short of tearing down the whole brain.

### Brain shutdown teardown contract

The orchestrator's brain-shutdown operation is the brain-wide
teardown counterpart to allocation. It is required to release every
callsite's storage so that a subsequent brain startup on the same
instance behaves identically to a fresh brain: every
`initializerFuncId` runs again on first activation, and every host
hook re-binds against freshly allocated host state. Implementations
must not leak callsite state across a shutdown / startup boundary.

---

## Numeric semantics and profile precision

Brain-observable numbers are computed at the **device profile's
precision**: f64 (native double) or f32 (IEEE-754 binary32). The
selection is a `ProfileNumerics` instance
(`packages/core/src/runtime/profile-numerics.ts`) chosen once at
environment construction (`AppServices.numerics`) and captured by the
operator, conversion, and math-builtin exec bodies at registration.
There is no ambient or per-call selection; environments with
different precisions coexist in one process.

VM-internal mechanics are profile-invariant: operand-stack indexing,
list/map index coercion, codec encoding, and scheduler bookkeeping do
not vary with the profile. Only host-function results that a brain
can observe go through `ProfileNumerics`.

The f32 rules model a single-precision FPU (e.g. the M4F) bit-exactly:

- **Result rounding.** Every numeric operator result is rounded to the
  nearest binary32 value (`Math.fround` semantics in the TS reference;
  native f32 arithmetic on a device). For `+ - * / %` and `sqrt` on
  f32-representable inputs, rounding the double-precision result is
  provably the correctly-rounded f32 result, so the TS reference and
  native f32 hardware agree bit-for-bit. A result whose magnitude
  exceeds the f32 range rounds to an infinity, matching hardware
  overflow.
- **Bitwise and shift ops** keep i32/ToInt32 coercion semantics
  (precision-independent mechanics), and the i32 result is then stored
  at the profile's precision -- at f32, a result needing more than 24
  mantissa bits rounds.
- **Invalid-operand conventions are unchanged by precision**: NaN
  operands collapse arithmetic to `nil` and comparisons to `false`;
  `div` / `mod` by zero produce `nil`.
- **Constant pools are already profile-rounded** by the binary codec
  (the `.mcprogram` is profile-tagged and an f32 program never carries
  f64 numeric entries), so constants need no runtime rounding.

The transcendental slots (`pow`, `sin`, ...), `formatNumber`, and
`parseNumber` are **not yet pinned**: until the device reference
implementations are chosen, the f32 instance delegates to the host's
double-precision math and rounds numeric results to f32. Their
low-order result bits are therefore not yet part of the cross-VM
parity surface; result rounding, basic arithmetic, `sqrt`, and the
invalid-operand conventions are.

### Invalid operands

Each operator use resolves to one overload at compile time, by the
static types of its operands; at run time an operand of any static
type may be nil, not-a-number, or a value of another kind. The core
operator host functions take every such operand without faulting, and
at both precisions:

- **Arithmetic** (`+ - * / % **`, negation, and the bitwise and shift
  operators on numbers) given an operand that is nil, not-a-number, or
  not a number is `nil`, as is a result that is not-a-number. `div` and
  `mod` by a zero of either sign are `nil`.
- **A number comparison** (`< <= > >= == !=`) given such an operand is
  `false`, `!=` included.
- **String `+`** given an operand that is nil or not a string is `nil`,
  and string `==` and `!=` given such an operand are `false`.
- **The comparisons with nil** test presence: `==` between a number,
  boolean, or string and nil, in either operand order, is `true`
  exactly when that operand is nil, and `!=` exactly when it is not.
  `nil == nil` is `true`, `nil != nil` is `false`, and `not nil` is
  `true`.
- **An enum comparison** given two enum values of different types, or
  an operand that is nil or of any kind but an enum value, a number,
  or a string, is `false`. A number or a string operand is compared by
  value with the other operand, as the paragraph on `OpEqualToEnum`
  states.
- **Boolean `not`** given an operand that is nil or not a boolean
  (void, unknown, an error value, or a value of any other kind) is
  `true`, and **boolean `==` and `!=`** given such an operand, one or
  both, are `false`, `!=` included.

`and` and `or` are compiler lowering over the stack and control-flow
opcodes; no compiled rule calls the host functions core registers for
boolean `and` and `or`. Each operand that is not a boolean is first
converted to a boolean on its own, by the implicit conversion type
inference chose for it, behind the nothing test, so an operand that is
nil stays nil; the expression then evaluates to the converted operand
that decides it under the truthiness rule (see
[Control flow](#control-flow)), and the right operand, with its
conversion, is not evaluated when the left decides. An `and` or `or`
with an operand of a type that has no conversion to a boolean (a
struct type with none registered, the `any` type, the nil literal) is
a type problem; as for every operator use no overload takes, both
operands evaluate and the expression evaluates to nil.

### Signed zero

Zero is signed at both precisions. The arithmetic operators
(`+ - * / %` and negation) give a zero result its IEEE-754 sign:
`-6 % 3`, `-(0)`, `0 * -5`, `0 / -5`, `-0 + -0`, and `-0 - 0` are
negative zero, and a negative result that underflows rounds to
negative zero (at f32, `-1e-30 * 1e-30`). The bitwise and shift
operators produce an i32 result, which has no negative zero, so their
zero result is positive zero even from a negative-zero operand.

The two zeros compare equal: `==`, `<=`, and `>=` are `true` and `!=`,
`<`, and `>` are `false` between them. A negative-zero divisor is a
zero divisor, so `div` / `mod` by either zero produce `nil`. Both
zeros are falsy, and both convert to the text `0`.

Negative zero is observable wherever a value leaves the brain: in the
arguments it hands to host calls, and so in an observable trace
(`observable-trace.md`), where negative zero renders as a bit pattern
with the sign bit set. The sign of zero is part of the cross-VM parity
surface: a conforming VM produces negative zero wherever the reference
does.

### Declared deviations

Conformance is byte-exact: a conforming VM's trace of a corpus program
matches the committed golden byte for byte. A platform that genuinely
cannot represent a value this contract requires -- for example, a
number representation with no negative zero -- declares that
representational limitation in its device profile. Its conformance
runner then applies the limitation's documented, minimal transform when
comparing against the goldens -- for negative zero, canonicalizing each
negative-zero `number` token to positive zero -- and reports every
application.

- No implementation applies a transform it has not declared. An
  implementation with no declared limitation compares byte-exact, and a
  platform that can represent a value but computes it differently has a
  defect, not a deviation.
- A declared deviation never changes the corpus or its goldens. They
  are authored against this contract, and no case is weakened to
  accommodate a platform's limitation.

---

## Fiber scheduling

Scheduler behavior is observable (it orders side effects from
different fibers), so it is part of the contract. Conforming VMs
reproduce it exactly.

- **FIFO run queue.** Runnable fibers are dispatched in enqueue
  order. A fiber id appears at most once in the queue.
- **A tick is a round.** `FiberScheduler.tick()` snapshots the
  runnable queue at entry and gives every fiber in the snapshot
  exactly one budget slice (`instrBudget = defaultBudget`). Anything
  enqueued while the round runs -- a `YIELD` or budget-exhaustion
  re-enqueue, a handle-completion resume -- joins the **next** round.
  Fresh child-rule spawns are the exception: they drain within the same
  tick (see **Synchronous child-rule cascade** below). There is no
  per-tick invocation cap: every top-level rule on the active page
  evaluates every think by construction, and `YIELD` deterministically
  resumes on the next tick. Per-tick work is bounded by
  `liveFibers x defaultBudget`.
- **Synchronous child-rule cascade.** A `SPAWN_RULE` does not enqueue
  its child into the run queue; it holds the child in a per-tick spawn
  drain. After each fiber's slice, the tick drains that fiber's freshly
  spawned children depth-first -- a child runs to completion or park,
  its own freshly spawned grandchildren drain before the child's next
  sibling, one subtree finishing before the next begins -- so a whole
  synchronous rule hierarchy runs within one think, in causal order.
  Placing an action in a child rule versus on its parent does not change
  its timing. Only a child that completes frees within the think; a
  child that reaches `AWAIT` (parked), `YIELD`, or budget exhaustion
  takes its normal next-round / handle-wait path and resumes across the
  think boundary, exactly like any other fiber. A brain that spawns no
  child rules never populates the drain, so its tick is byte-identical
  to a scheduler without it.
- **Budgets are profile-pinned.** `defaultBudget` (TS default 1000)
  is the per-slice instruction budget. `hookBudget` (TS default
  10000) is the budget for page-lifecycle hook fibers, which run to
  completion via a direct `runFiber` call outside the tick loop and
  may not suspend. A device profile pins both values and the device
  build mirrors them as build constants; they are not free tuning
  knobs.
- **Rule respawn.** Completed **and faulted** root-rule fibers
  respawn on the next think; a fault kills the fiber, not the rule. A
  root rule does **not** respawn while any live (runnable or waiting)
  child-rule fiber belongs to its subtree: the rule quiesces -- it does
  not re-fire its `WHEN`/`DO` -- while a descendant child it spawned is
  still in flight (e.g. parked awaiting), and re-fires only once the
  whole subtree has settled. Subtree membership is the static rule
  ancestry: a child-rule fiber carries the funcId of the root rule it
  descends from.
- **Every rule is a fiber.** Root rules are spawned one per
  `rootRuleFuncIds` entry on page activation. Child rules (nested in a
  parent's `DO`) are spawned by the parent's `SPAWN_RULE` at its tail,
  fire-and-forget, and run in their own fibers -- so a child rule's
  `AWAIT` parks only that child and sibling child rules are concurrent.
  A synchronous child rule drains within its parent's think (see
  **Synchronous child-rule cascade**); only `AWAIT`, `YIELD`, and budget
  exhaustion cross the think boundary.
- **Cancellation cascade.** Deactivating, restarting, or switching away
  from the active page cancels its root-rule fibers and, via the cascade,
  every live child-rule fiber spawned beneath them -- including a child
  still pending in the current tick's spawn drain. It also cancels every
  live fiber running the body of an asynchronous bytecode action, and that
  fiber's pending handle with it: a body dispatched and not yet started
  never starts, and a body waiting on a handle does not resume. Exactly
  one page is active, so every live child-rule fiber descends from one of
  its roots and every live action-body fiber was dispatched beneath them;
  a round skips a cancelled fiber still in its run queue, so the cascade is
  safe when a host body triggers it mid-round or mid-drain. No child-rule
  fiber and no action-body fiber is orphaned.
- **Settle walk at terminal transitions.** Every fiber terminal
  transition -- `DONE`, `FAULT`, `CANCELLED` -- runs a settle walk: the
  scheduler takes the finishing fiber's rule and walks it and its
  ancestors. A fiber that faulted or was cancelled marks every rule on
  that walk -- exactly the clusters it belonged to -- as an **abandoned
  firing**. Then, for each rule whose subtree has emptied, the walk
  resolves that rule's pending trigger handle, if it holds one, with that
  rule's firing outcome: a `DidFire` record with no abandonment mark
  resolves the handle `true`, and a `DidNotFire` record or an abandoned
  firing resolves it as a skip (`false`). The mark, not the finishing
  fiber's own terminal state, decides the skip, so a fault anywhere in a
  cluster abandons it even when a later fiber empties the cluster `DONE`.
  A rule's mark is cleared when a fiber is spawned at that rule's own
  entry point, which begins its next firing, so the mark always describes
  the rule's current firing. A rule holds at most one **watcher slot**,
  because only the immediately following sibling can watch it. Subtree
  membership is the static rule ancestry -- the same relation **Rule
  respawn** uses for re-fire quiescence, evaluated here for an arbitrary
  rule rather than only for a root, from the fiber table and
  `Program.ruleAncestors`. Watcher slots and abandonment marks, like the
  firing record, are runtime-internal: not serialized, not traced.
- **Handle-completion resume timing.** A fiber made runnable by a handle
  settling joins the run queue and runs in the next round, never the
  current one (the round rule). A handle that settles while a round runs
  (an async-action child completing) resumes its waiter for the next
  round; a handle settled out of band between thinks resumes its waiter
  before the next round opens.
- **`maxFibers` is a generous runaway-spawn guard, not a memory cap.**
  Fibers are allocated on demand; the count is bounded structurally by
  available memory (a fixed-capacity port faults `StackOverflow` at
  spawn when fiber memory is exhausted) and, above that, by `maxFibers`
  -- a deliberately generous ceiling far beyond any reasonable brain
  (default 10000; the microbit-v2 profile pins 100). Exhausting it is a
  loud, deterministic fault -- an `OverflowError` from a host-side
  `spawn`/`addFiber`, surfacing as a `StackOverflow` fault on the
  spawning fiber when the spawn came from bytecode -- never a silent
  skip. On a constrained device, memory is reached first, so the guard
  binds only once per-fiber stacks are small enough that the count
  could otherwise run away.

---

## Feature flags

None, by design. See [Opcode completeness](#opcode-completeness)
for the architectural commitment (every conforming VM implements
every opcode; the compiler is target-unaware).

Runtime feature flags (`fibers`, `structuredExceptions`,
`asyncHandles`) and a compile-time `CompileTarget` capability
descriptor were considered and rejected. Capability differences
between hosts are surfaced through host registration (async
functions / actions) and language-tile gating in the compiler,
not through VM-level flags or compiler-level target awareness.

Two invariants follow from this:

- **Adding an opcode to this spec obligates every conforming VM to implement it.**
  There is no per-host capability gate. Host constraints belong in
  the decision to add an opcode, not in the VM or compiler.
- **Runtime flags do not help C++ ports.**
  A C++ MCU port makes
  capability decisions at build time via `#ifdef` / build
  constants, not by reading a runtime flag. A TS-side runtime
  flag would impose per-opcode dispatch overhead in the TS VM
  with no corresponding mechanism on the C++ side.

Per-deployment caps for memory-constrained hosts are documented
under [Limits](#limits).

---

## Error model

Every fault produced by the VM carries an `ErrorCode` tag:

```ts
type ErrorValue = {
  code: ErrorCode; // numeric, wire-stable
  // implementations may include additional diagnostic fields
};
```

Only `code` is contractual.

`code` is a numeric `ErrorCode`. Values are explicit and never reordered:

| Code             | Numeric | Raised when                                                                                                                                                                                             |
| ---------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Timeout`        | 1       | Reserved; not yet emitted by the runtime.                                                                                                                                                               |
| `Cancelled`      | 2       | A handle is cancelled, or `cancelFiber` is invoked on a runnable/waiting fiber.                                                                                                                         |
| `HostError`      | 3       | An async handle rejects without an explicit error, or the host async path fails.                                                                                                                        |
| `ScriptError`    | 4       | Bytecode-level fault: missing frame, PC out of bounds, unknown opcode, dispatch-time exception, `THROW` of a non-error value.                                                                           |
| `StackOverflow`  | 5       | A configured capacity cap is exceeded: operand stack (`maxStackSize`), total locals (`maxLocalsSize`), frame depth (`maxFrameDepth`), handler stack (`maxHandlers`), pending handles (`maxHandles`), or the `maxFibers` runaway-spawn guard. |
| `StackUnderflow` | 6       | An opcode handler attempts to `pop` or `peek` from an empty operand stack. Indicates malformed bytecode (the compiler should never emit such a sequence).                                               |

The runtime never compares against the string label. Render the label at
the diagnostics boundary via `errorCodeName(code)` (returns `"ScriptError"`,
`"HostError"`, etc.).

### Host fault callback

`Scheduler.onFiberFault?: (fiberId: number, error: ErrorValue) => void`
is invoked exactly once per faulting fiber, after the fiber transitions
to `FAULT` and any associated async-action handle is rejected.

---

## Limits

The runtime exposes six capacity caps. Crossing any of them surfaces
as an `ErrorCode.StackOverflow` fault on the offending fiber (the host
fault callback receives a normal `ErrorValue`; the runtime never throws
out of `runFiber`). Four are per-fiber (`VmConfig`); two are global
(host-owned).

| Cap             | Owner                  | Default             | Triggered when                                                                                                                                       |
| --------------- | ---------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `maxStackSize`  | `VmConfig` (per fiber) | 4096                | The operand stack would grow past this many values.                                                                                                  |
| `maxLocalsSize` | `VmConfig` (per fiber) | 4096                | A frame push (`CALL` / `CALL_INDIRECT` / `CALL_INDIRECT_ARGS` / `CALL_MEMBER_ARGS` / `ACTION_CALL` / the entry frame) would carry the fiber's total live locals, summed across every frame, past this many values. |
| `maxFrameDepth` | `VmConfig` (per fiber) | 256                 | A `CALL` / `CALL_INDIRECT` / `CALL_INDIRECT_ARGS` / `CALL_MEMBER_ARGS` / `ACTION_CALL` would push a frame past this depth.                           |
| `maxHandlers`   | `VmConfig` (per fiber) | 64                  | A `TRY` would install a handler past this depth on the handler stack.                                                                                |
| `maxHandles`    | `HandleTable` ctor arg | 100000 (production) | A capped `HandleTable.createPending()` is invoked when the table already holds this many capped entries. Reached only by a host driving the table directly: a bytecode dispatch backpressures instead, and faults `StackOverflow` after `HANDLE_BACKPRESSURE_FAULT_ROUNDS` starved rounds. |
| `maxFibers`     | `SchedulerConfig`      | 10000               | `FiberScheduler.addFiber()` (and therefore `spawn()` and async-action fiber creation) is invoked when the scheduler already tracks this many fibers. A generous runaway guard; the microbit-v2 profile pins 100. |

Both kinds of violation surface to the offending fiber as
`ErrorCode.StackOverflow` (or `ErrorCode.StackUnderflow` for operand
underflow). Hosts that drive `HandleTable.createPending` or
`FiberScheduler.spawn` directly may see the limit violation propagate
as a thrown value out of those calls; the wire-level fault code is
still `StackOverflow`.

`maxFibers` lives on `SchedulerConfig` because the scheduler -- not the
VM -- owns the fiber pool.

Operand widths and other numeric ranges (slot ids, function ids,
constant indices) are part of the decoded bytecode contract. The MCU
binary container may encode them differently, but it must decode to the
operand widths documented in the opcode reference above.

### Recommended caps for memory-constrained hosts

The default caps in the table above are sized for a desktop host
running the simulator and authoring tools. An embed host targeting
a memory-constrained deployment (microcontroller, sandboxed plugin,
WASM module with a small heap) is expected to lower most of them.
This subsection describes the _shape_ of that choice. Concrete
numbers belong to the host's build configuration, not this spec.

On the TypeScript reference VM every cap is a **fault gate**: the
backing storage (operand stack, frame stack, handler stack, handle
table, fiber list) is a lazy `List` / `Dict` that grows as values
are pushed. Lowering a cap on the TS VM trades fault threshold for
fault threshold; it does not save heap. A fixed-array port (notably
the C++ MCU port) is expected to use the same cap as a build-time
sizing input, in which case lowering the cap _does_ shrink the
binary's resident memory footprint.

Per cap, an embed host should weigh:

- **`maxStackSize`** -- bounds the operand stack of a single fiber.
  Weigh: deepest expression nesting in user code (each arithmetic
  intermediate consumes one slot) and the widest action call (each
  argument is pushed before `ACTION_CALL`). Per-slot cost on a
  fixed-array port is one `Value` (tagged union). Overflow raises
  `ErrorCode.StackOverflow`. Fault gate on the TS VM; sizing input
  on a fixed-array port.
- **`maxLocalsSize`** -- bounds the combined locals of all live frames
  of a single fiber (each frame contributes its `numLocals`). Weigh:
  deepest call chain multiplied by the per-function local count. Per-slot
  cost on a fixed-array port is one `Value`. Overflow raises
  `ErrorCode.StackOverflow` at the frame push that would cross it. Fault
  gate on the TS VM; sizing input on a fixed-array port.
- **`maxFrameDepth`** -- bounds the call-frame stack of a single
  fiber. Weigh: deepest call chain (recursion, mutual recursion,
  action-call chains via `ACTION_CALL`). Per-frame cost on a
  fixed-array port is one frame record (program counter, frame
  pointer, function id, locals slice header). Overflow raises
  `ErrorCode.StackOverflow`. Fault gate on the TS VM; sizing
  input on a fixed-array port.
- **`maxHandlers`** -- bounds the handler stack of a single fiber
  (one entry per active `TRY`). Weigh: deepest dynamic nesting of
  `TRY` blocks. Per-entry cost on a fixed-array port is one
  handler record (catch program counter, frame depth snapshot,
  handler stack snapshot). Overflow raises `ErrorCode.StackOverflow`.
  Fault gate on the TS VM; sizing input on a fixed-array port.
- **`maxHandles`** -- bounds the capped handles of the global
  `HandleTable`. Weigh: expected count of in-flight async actions
  across all fibers. Each handle is one entry until it resolves and
  is collected. Handles from a binding declaring `uncappedHandles`
  (the rule-trigger sensor) are excluded from the count, so a `then`
  chain's length is bounded by fibers and memory, not by this cap.
  A `HOST_CALL_DETACHED` takes no entry.
  Pure fault gate on the TS VM (the `Dict` is lazy; lowering the
  cap saves zero bytes). On a fixed-array port that pre-allocates
  the handle slab, the cap also sizes the slab. Overflow raises
  `ErrorCode.StackOverflow` from `HandleTable.createPending`.
  A cap of `0` forbids every dispatch that takes a capped handle; a
  program for such a host starts an async host function only by
  `HOST_CALL_DETACHED`.
- **`maxFibers`** -- a generous runaway-spawn guard on the global fiber
  pool owned by the scheduler, not a memory-sizing knob. Fibers are
  allocated on demand, so a fixed-capacity port already faults
  `ErrorCode.StackOverflow` at spawn when fiber memory is exhausted;
  `maxFibers` is a deliberately large ceiling above that (default
  10000, microbit-v2 profile 100) catching a runaway spawn loop
  deterministically. Overflow raises `ErrorCode.StackOverflow` from
  `FiberScheduler.addFiber`. On a constrained device, memory binds
  first, so the guard matters once per-fiber stacks are small enough
  for the count to otherwise run away.

Treat the per-cap costs above as ordering, not absolutes; measured
byte costs for a specific MCU build vary by platform and compiler
settings.

---

## Binary format (appendix)

MCU-targeting binary layout produced by the offline transform.
The TS VM does not consume this format.

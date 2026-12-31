---
applyTo: "packages/core/src/runtime/**"
---

<!-- Last reviewed: 2026-05-04 -->

# VM Runtime

This VM is the reference implementation of the Wendoo VM; "The Reference VM" in `AGENTS.md` states what follows from that.

The brain VM (`packages/core/src/runtime/`) is a stack-based bytecode virtual machine with fiber-based concurrency. Brain orchestration files (`brain.ts`, `page.ts`, `rule.ts`) live in `packages/core/src/brain/`. See also `brain.instructions.md` for the broader brain architecture (tiles, parser, compiler, value model).

## Execution Model

- **Stack-based** bytecode VM with **fibers** (lightweight coroutines)
- **Budget-limited** execution: each fiber has `instrBudget` decremented per instruction
- Single-threaded -- one fiber runs at a time
- **One execution context per brain**: a root rule, a child rule, an asynchronous action's body and a System function all run on the brain's one `ExecutionContext`; a bytecode page hook runs on a copy made for the hook. The VM binds `currentRuleFuncId` and `currentCallSiteId` from the running fiber's frames at the start of each slice and after each host or action call, and binds `currentCallSiteId` to a call's own site before the call: the call's operand `c` under no action body, and inside one a site per placement of the innermost body, as "Callsite-id binding discipline" of `docs/specs/contracts/vm-contract.md` states.

## Key Files

All files below are under `packages/core/src/runtime/` unless noted otherwise.

- `vm.ts` - `VM` class and `FiberScheduler`
- `vm-types.ts` - `Fiber`, `Frame`, `FiberState`, `IFiberScheduler`, and related interfaces
- `bytecode.ts` - `Op` enum, `FunctionBytecode`, `ConstantPools`, instruction encoding
- `program.ts` - `Program` and `ProgramArtifact` interfaces
- `host-bindings.ts` - `UnlinkedBrainProgram`, `LinkedBrainProgram`, `PageMetadata`, `IBrain`, `BrainEvents`, `ActionCallSiteEntry`
- `packages/core/src/brain/compiler/linker.ts` - `linkBrainProgram` (splices action artifacts into a compiled program)
- `context.ts` - `ExecutionContext`, `HostActionBinding`, `BytecodeExecutableAction`, `ExecutableAction`
- `services.ts` - `PlatformServices` aggregate and sub-service interfaces (`IProgramServices`, `IBrainVariableServices`, `IRuleVariableServices`, etc.)
- `functions.ts` - `FunctionRegistry` for host functions
- `operators.ts` - `OperatorTable`, `OperatorOverloads`
- `conversions.ts` - Type conversion registry
- `type-system.ts` - `TypeRegistry`
- `value.ts` - `Value` tagged-union and singleton constants
- `context-types.ts` - Context, SelfContext, EngineContext struct type registration
- `variable-snapshot.ts` - What a runtime's variables carry into the runtime that replaces it
- `callsite-store.ts` - Per-call-site state store (`ICallsiteStore`); its host-state methods raise on an undefined call site
- `runtime-services.ts` / `rule-services.ts` - Factory helpers that build the `PlatformServices` adapters
- `packages/core/src/brain/compiler/tree-shaker.ts` - `treeshakeProgram` (dead-code elimination on linked programs)
- `packages/core/src/brain/compiler/reachable-functions.ts` - `reachableFunctions` (the functions that can run from given ones), which the tree shaker and the ts-compiler share
- `action-registry.ts` - Action registration helpers
- `sensors/` / `actuators/` / `shapers/` - Core sensor, actuator and shaper implementations
- `packages/core/src/brain/brain.ts` - `Brain` class: page/rule orchestration, variable storage, think() loop
- `packages/core/src/brain/page.ts` / `rule.ts` - Page and Rule runtime instances

## Opcodes

The full opcode reference -- numeric assignments, operand layout,
stack effects, fault conditions, and per-group prose -- lives in
[docs/specs/contracts/vm-contract.md](../../docs/specs/contracts/vm-contract.md)
under "Opcode reference". The TS expression of the same numeric
assignments is the `Op` enum in
`packages/core/src/runtime/bytecode.ts`. When changing an opcode in
either place, update both in the same unit.

### Async host functions

`HOST_CALL_ASYNC` and `HOST_CALL_DETACHED` share `execHostCallAsync` in
`vm.ts`; check a change to it against both. Only `HOST_CALL_ASYNC` checks that
the frame may suspend, backpressures on a full handle table, and allocates and
pushes a handle. `HOST_CALL_DETACHED` gives the host function an `AsyncHandle`
of id `NO_HANDLE_ID`, which settles nothing, and pushes nothing. See "Detached
host calls" in
[docs/specs/contracts/vm-contract.md](../../docs/specs/contracts/vm-contract.md).

### Frame and capture layout

`Frame` carries:

- `locals: List<Value>` -- indexed slots sized by `fn.numLocals ?? fn.numParams`. Args fill slots 0..numParams-1; rest are nil.
- `captures?: List<Value>` -- closure capture list set when entering a closure function via an indirect call.

A function with `takesReceiver` has a receiver, the object a call is written on, in slot 0; it counts in `numParams`, and the parameters after it are the function's argument parameters.
`CALL_MEMBER_ARGS` passes the value below the arguments as the receiver, and drops it for a function without `takesReceiver`. `CALL_INDIRECT` and `CALL_INDIRECT_ARGS` pass nil. The arity rule of all three applies to the argument parameters.
`CALL` and a spawned fiber pass the receiver as the first of `numParams` arguments.

## Key Data Structures

### Program vs UnlinkedBrainProgram / LinkedBrainProgram

`Program` (base, in `program.ts`): `{ version, functions, constantPools, variableNames, entryPoint?, actions?, ruleFuncIds?, ruleAncestors? }`

- `constantPools: ConstantPools` -- three typed sub-pools: `numbers`, `strings`, `values`
- `actions?: List<ExecutableAction>` -- bound action slots populated by the linker
- `ruleFuncIds?: UniqueSet<number>` -- identifies which function IDs are rule entry points
- `ruleAncestors?: Dict<number, number>` -- maps child rule funcId to parent rule funcId; backs the ancestor-walk in `IRuleVariableServices`

`UnlinkedBrainProgram` (in `host-bindings.ts`): extends `Program` with `ruleIndex: Dict<string, number>` and `pages: List<PageMetadata>`. Emitted by the brain compiler before action linking.

`LinkedBrainProgram` (in `host-bindings.ts`): the post-linker output; contains `program: Program` plus `ruleIndex` and `pages`. The `Brain` unpacks this and holds each field separately.

`PageMetadata` (in `host-bindings.ts`): `{ pageIndex, pageId, pageName, rootRuleFuncIds, actionCallSites, sensors, actuators }`

- `actionCallSites: List<ActionCallSiteEntry>` -- all `ACTION_CALL` / `ACTION_CALL_ASYNC` call sites in the page's rule tree (replaces the old `hostCallSites`)

### FunctionBytecode

```typescript
interface FunctionBytecode {
  code: List<Instr>;
  numParams: number;
  numLocals?: number;   // total local slots; defaults to numParams
  name?: string;
  maxStackDepth?: number;
  injectCtxTypeIdx?: number; // type-table index; if set, VM wraps ExecutionContext as arg[0] native struct
  takesReceiver?: boolean; // parameter 0 is a receiver; absent means false
}
```

### Fiber

```typescript
interface Fiber {
  id: number;
  state: FiberState;
  vstack: List<Value>;
  frames: List<Frame>;
  handlers: List<Handler>;
  await?: AwaitSite;
  lastError?: ErrorValue;
  pendingInjectedThrow?: boolean;
  instrBudget: number;
  createdAt: number;
  lastRunAt: number;
  executionContext: ExecutionContext;
  callsiteVars?: List<Value>;
  asyncResultHandleId?: HandleId; // set on ACTION_CALL_ASYNC child fibers; cleared on resolve/reject/cancel
}
```

### Value Types

Primitives: `Unknown`, `Void`, `Nil`, `Boolean`, `Number`, `String`, `Enum`
Collections: `List` (`{ t: NativeType.List; typeId; v: List<Value> }`), `Map`, `Struct`
Callable: `FunctionValue` (`{ t: NativeType.Function; funcId: number; captures?: List<Value> }`)
VM-internal (not user-visible): handle, err

Singletons: `UNKNOWN_VALUE`, `VOID_VALUE`, `NIL_VALUE`, `TRUE_VALUE`, `FALSE_VALUE`

### StructValue and Field Hooks

Three opcodes read and store struct fields. `GET_FIELD` reads a field and `SET_FIELD` stores one by name: they take the name from the stack and resolve it to the field's numeric id (its `StructFieldDef.fieldIndex`) in the value's own type, through the type's `StructTypeDef.fieldIndexByName`, or the program type table for a type the registry does not hold. `STRUCT_SET_FIELD` stores a field by id, carrying the id as its operand. From the id on, a read calls the `fieldGetter` hook and a store the `fieldSetter` hook registered on the value's `StructTypeDef` when there is one, which is how a native-backed struct projects its host object, and otherwise reads or writes `struct.v` (the indexed `List<Value>`). A `fieldGetter` can hand out a copy of what the host holds, so a front-end that stores through a chain of field reads also stores each value it read back into the field it came from, where the type of the object it was read from has a `fieldSetter`. The brain rule compiler emits `GET_FIELD` for every field a rule reads and `SET_FIELD` for the field an assignment names; for each link of the chain of declared field reads the assignment goes through, it emits an `INSTANCE_OF` test of the object the link was read from against each struct type that has a `fieldSetter` and declares the link's name, of those the registry holds, with the fields and the setter they have, when the rule is compiled, with a `SET_FIELD` where the object is an instance of one and no store where it is an instance of none. A read-only field of such a type is left as it is where the value is an instance of a type the field's declared type gives, a nullable wrapper aside: that type where it is a struct type with a `fieldGetter` or a `fieldSetter`, none where it is another struct type, and every struct type of the registry with either hook where it is no struct type. A host that compiles a rule on one machine and runs it on another registers each type where it compiles with the `fieldSetter` and the fields the type has where it runs. The store back of a link is 1 instruction where no type with a `fieldSetter` declares its name, 11 where one does, 8 more for each further type, and 3 more for each type the value of a read-only field is tested against, which for a field declared of no struct type is every struct type of the registry with a hook. A rule with many such links can use up the instruction budget of a fiber slice and finish a think later.
A name the value's own type lacks is an added field of the value, kept in `StructValue.added` in the order the names were first stored. A field of the value's type takes precedence over an added field of its name. `SET_FIELD` adds one or replaces its value, `GET_FIELD` reads one or nil, `STRUCT_DEEP_COPY` and `STORE_VAR_SLOT` copy them, and `STRUCT_COPY_EXCEPT` carries them and turns a field the result's type lacks into one. `STRUCT_SET_FIELD` does not write them, and no field hook is called for one, so a native-backed value keeps them on the struct value itself. Code that copies or rebuilds a run-time struct value carries them with `getAddedField` and `setAddedField` (`value.ts`).
`SET_FIELD` and `STRUCT_SET_FIELD` are pure stores: they store the value they pop and copy nothing. A front-end that wants struct value semantics on assignment emits `STRUCT_DEEP_COPY` before `SET_FIELD` or `STRUCT_SET_FIELD`, as the brain rule compiler does.
A deep copy (`deepCopyValue` in `vm.ts`) has the shape of its source: a struct reached more than once through slots or added fields, a struct that holds itself included, is copied once, and every reference to it in the copy is to that one copy. A list or a map is shared by the copy and its source and holds the source's structs in both, so a struct that holds itself only through a list copies to one whose list holds the source.
A run-time value can reach itself through a slot, an added field, a list element or a map value, so code that walks a run-time value's contents keeps track of the values it has met: `forEachValueTypeId` (`value.ts`) visits each container once, and the trace renderer (`packages/conformance/src/trace.ts`) prints each struct and list once and a reference after.
`isTruthy` consults the optional `exists` hook of a struct value's `StructTypeDef`: a value whose hook reports its host object gone is falsy, so conditional jumps and truthiness-gated WHENs read it as nothing. It is the hook's only consult point.

## Fiber Lifecycle

`FiberState`: `RUNNABLE -> WAITING -> RUNNABLE`, `RUNNABLE -> DONE`, `RUNNABLE -> FAULT`, or `-> CANCELLED`

`VmRunResult`:
- `DONE` (with optional result)
- `YIELDED` (budget exhausted; scheduler re-enqueues)
- `WAITING` (suspended on a handle; resumed via `onHandleCompleted`)
- `FAULT` (with `ErrorValue`)

## Variable Access

Variable access is **slot-keyed at dispatch time**. The `LOAD_VAR_SLOT` and `STORE_VAR_SLOT` opcodes carry a `slotId: u16` operand which is a program-scoped index into `Program.variableNames`. The dispatch loop calls `ExecutionContext.getVariableBySlot(slotId)` / `setVariableBySlot(slotId, value)` -- it performs no `Dict.get(name)` lookup for variable access.

`Brain` owns the value list:

- `Brain.variables: List<Value>` -- one entry per slot. A slot that holds no value holds the private `EMPTY_SLOT` element, told apart by identity: bytecode reads observe `NIL_VALUE`, and `getVariable` returns `undefined`. At program load each slot is seeded with its type's starting value from `Program.variableInitValues`, so only a slot whose type declares none starts empty.
- `Brain.varSlotByName: Dict<string, number>` -- name -> slot map, rebuilt at program load from `Program.variableNames` via the private `installVariableTable(program)` helper. A program that replaces a running one takes the values over by name, from the copies `snapshotVariables` makes (`variable-snapshot.ts`): `Brain.initialize` snapshots the runtime it replaces, keeps what fits the new program (`fitVariableSnapshot`) and builds the new runtime with it. The replaced runtime is halted with `stop()`, which keeps the variables, and never with `shutdown()`, which clears them. Variables present only in the replaced program are dropped. "Variable access" of the VM contract states what carries over.

Starting values are resolved entirely by the brain compiler: it reads the slot type's `TypeDef.zero`, interns the value into `constantPools.values`, and records the pool index per slot in `Program.variableInitValues`. `Number`, `Boolean`, and `String` declare a zero (`0`, `false`, `""`); a struct type may declare one at registration (`defineType`'s `zero`, a plain value of the type); every other type starts nil. No VM applies a zero policy of its own -- each only seeds from that list, so all VMs agree by construction. Every seed (load, `clearVariable(s)`, a slot new to a hot-reloaded program) stores a fresh deep copy of the pooled constant, never the constant itself, so no two slots share a struct cell.

Name-keyed access is available to host code via `Brain` / `IBrain`: `getVariable`, `setVariable`, `clearVariable`, `clearVariables`. Writing through `setVariable(name, value)` for a name not present in `variableNames` lazy-extends the value list with a fresh slot; that slot is **not addressable from bytecode** and is dropped on the next `installVariableTable` call.

Rule-level variables are separate from brain variables and are stored per-rule in `Brain.ruleVariableStores`. They are accessed through `PlatformServices.ruleVars` (`IRuleVariableServices`). Reads walk the ancestor chain declared in `Program.ruleAncestors` -- a read on a child rule resolves up through parent rules until a value is found or all ancestors are exhausted.

The reserved rule variable `__whenResult` is the rule's WHEN result: each WHEN gate writes it and `WHEN_START` deletes it (a delete, never a stored nil, which would end the walk), so a read in a WHEN section reaches the enclosing rule's ("The WHEN result" in the VM contract).

## FiberScheduler

- `tick()` -- dequeues up to `maxFibersPerTick` RUNNABLE fibers, sets `instrBudget = defaultBudget`, calls `vm.runFiber`; re-enqueues on YIELDED
- `onHandleCompleted` -- resumes all waiting fibers for a handle via `vm.resumeFiberFromHandle`
- `gc()` -- removes DONE/FAULT/CANCELLED fibers
- Defaults: `maxFibersPerTick: 64`, `defaultBudget: 1000`, `autoGcHandles: true`

## Startup and the Page

`BrainRuntime.startup()` activates the first page. Given a `BrainPlace` (a page id and the id of the page before it), it activates that page instead, where the program has it. `stop()` records the place before the deactivation hooks run, `getStoppedPlace()` returns it, and `shutdown()` forgets it. `Brain` hands it over with the variables, to the runtime that `initialize` builds and to the brain that `takeOverRun`s it, and the first `startup()` of the new runtime uses it up.

## Brain.think() Loop

1. Stamp the clock: `executionContext.time/dt/currentTick`, once per think, so a page hook, the rules and the action bodies of the same think read the same values. `startup()` sets `time`, `dt` and `currentTick` to 0.
2. Handle pending page restart (`restartPageRequested` flag). Fibers were already cancelled by `requestPageRestart()`; the flag is cleared here and `thinkPage()` detects and respawns them. Deactivate/activate is intentionally skipped so callsite state, action instances, and page events are preserved.
3. Handle page change (deactivate current page, emit `page_deactivated` event, activate new page, emit `page_activated` event). Every runtime a `Brain` builds emits into the brain's one emitter, so a listener on `Brain.events()` hears the brain through a rebuild; a `BrainRuntime` built without a `Brain` has an emitter of its own.
4. `thinkPage()`: respawn any completed/faulted/cancelled root-rule fibers, call `scheduler.tick()`, run the Systems' `think`, then `scheduler.gc()`.

Leaving a page (`requestPageChange`, `requestPageRestart`, the deactivation in step 3, `shutdown`) cancels its fibers through `cancelActiveFibers`: the root-rule fibers, every child-rule fiber (`cancelChildRuleFibers`), and every fiber running an asynchronous bytecode action's body with its pending handle (`cancelActionBodyFibers`).

Page activation calls `onPageEntered` for each `actionCallSites` entry (host-backed actions) and runs activation hooks for bytecode-backed actions, then spawns one fiber per `rootRuleFuncIds`.

## OperatorOverloads

`OperatorOverloads.binary`/`unary` auto-register the `HostFn` in the `FunctionRegistry` under a generated name (`$$op_{op}_{types}_to_{resultType}`) and add the overload to the `OperatorTable`. Before registering anything they refuse an operator id the table does not hold and an overload over operand types the operator already holds, by `OperatorOverloadErrorCode`; the earlier overload stands. Resolve with `OperatorOverloads.resolve(id, argTypes)`.

## TypeRegistry

Notable methods: `addEnumType` (auto-registers eq/neq), `addNullableType` (wraps base type as nullable), `getOrCreateUnionType` (normalizes, dedupes, sorts; 2-member unions with Nil become `NullableTypeDef`), `addStructMethods`, `removeUserTypes` (removes module-scoped user types with `::` in name), `isStructurallyCompatible`.

---
applyTo: "packages/core/src/brain/**"
---

<!-- Last reviewed: 2026-03-12 -->

# Brain Language -- Rules & Patterns

The brain module (`packages/core/src/brain/`) implements a tile-based visual programming
language with a Pratt parser, bytecode compiler, and stack-based VM. Read the source for
architecture details; this file captures rules and patterns for making changes.

## Pipeline

```
Tiles -> Parser (Pratt + grammar) -> AST (Expr) -> Type Inference -> Bytecode Compiler -> Program -> VM (fiber-based)
```

## Key Conventions

- Tile IDs follow the pattern `tile.<area>-><id>`, built via `mkTileId(area, id)`
- Call spec grammar helpers: `mod()`, `param()`, `bag()`, `choice()`, `seq()`, `optional()`, `repeated()`, `conditional()` from `interfaces/call-spec.ts`
- `mkCallDef(callSpec)` (`packages/core/src/runtime/function-defs.ts`) flattens specs into `BrainActionArgSlot[]` keyed by `slotId`: a declared slot per argument spec, in call-spec order, then a presence slot (`kind: "presence"`, `presenceOf` naming the value slot) per parameter declaring `optionalValue`, which holds `true` when the word is placed and nil when it is not; `findPresenceSlotId` looks it up
- **Sensors** take the full call-spec grammar, and every sensor call is an expression primary that operators and accessors extend; inside a value expression the innermost open call claims an argument word or a bare value (`docs/specs/inline-action-arguments.md`). A sensor is inline unless it declares `headOnly`: an inline sensor (`TilePlacement.EitherSide | TilePlacement.Inline`) stands wherever a value of its type is legal; a head-only sensor (`TilePlacement.WhenSide`, `isHeadOnlyTileDef`) stands only at the head of a WHEN side (`isSideHead`); the rule's position check (`validateHeadOnlySensors`) reports it anywhere else (`docs/specs/sensor-composition.md`). Only an actuator is a statement-level call
- **Shapers** (`BrainTileShaperDef`, tile ids of area `shaper`) transform the signal or value before them (`docs/specs/shapers.md`). The descriptor's `shaper` (`ShaperSignature`, built with `mkShaperActionDescriptor`) declares bit to bit, bit to value, or value to value, with `inputType` (one type) or `inputKinds` (native kinds of type, each type of such a kind read as it is, another type by a registered conversion to a listed number, boolean or string kind) for a value read and `outputType` for a value produced; a bit produced is Boolean. A bit-producing shaper stands on a WHEN side, a value-producing one on either side (`shaperPlacement`). `mkShaperCallDef` puts the signal slot (`kind: "signal"`, the value read, no tile) at slot 0 ahead of the declared and presence slots, so every slot id is its position. User code declares a shaper with `Shaper({...})` (`UserActionKind`), compiled by `packages/ts-compiler` into a bytecode action whose entry reads the context at local 0, the signal at local 1 and each declared slot at local `1 + its slot id`. The bit-to-bit shapers after a side's first expression are its trailing chain, one `ShaperExpr` per shaper wrapping its signal (`see once` is `once(see)`, `isChainShaper`, "The Trailing Chain" of `docs/devs/call-spec-matching.md`); it types as Boolean, and the rule gates on its last bit by truthiness. DO reads the signal's value when the signal's bit was true, else nothing. The value, or nil, waits on the operand stack below the chain's bit, and the head of DO sets it as the rule's WHEN result through the core host function `CoreFuncId.ContextSetWhenResult`, the mirror of `ContextGetWhenResult` that only compiled rules call. The WHEN result's type is the signal's, whatever shapers the chain holds (`whenExprResultType` over `chainSignalOf`); the editor's check, the build and the tile picker judge a tile needing the WHEN result against it. A value-producing shaper binds postfix to the operand directly before it in an ordinary expression, on either side, and types as its output type ("Value Shapers" of `docs/devs/call-spec-matching.md`). A value reader reads its operand as an argument slot of its input type takes a value, or, declaring `inputKinds`, as it is where the native kind of its type is listed, else by the cheapest registered conversion to a listed number, boolean or string kind, the kind listed first on a tie (`typeShaperOperand`), is not called when that operand is nothing, and passes a presence-gated sensor's presence on when its output is not Boolean (`bitIsPresence`); a bit reader takes any operand and is always called. The lowering is `ExprCompiler.visitShaper` and `BrainCompiler.compileRuleBody`
- All operators are implemented as HOST_CALLs, except `and` and `or` with an overload, which the compiler lowers as a branch over their operands, each converted as type inference says (`emitShortCircuit` in `compiler/rule-compiler.ts`), and an operator no overload takes, which lowers to NIL. An infix operator resolves to the overload of its operand types as they are, else through a registered conversion of one operand to the other's type; `and` and `or`, when no overload takes the operand types as they are, convert each operand that is not a boolean to a boolean on its own and take the boolean overload, and resolve to none when an operand has no conversion to a boolean (`resolveBinaryOperator` in `compiler/value-type.ts`)
- Runtime values are tagged unions with `.t: NativeType`; use singletons (`NIL_VALUE`, `TRUE_VALUE`, etc.) and builders (`mkNumberValue`, etc.)
- Runtime registration happens before tile registration: `registerCoreRuntimeComponents()` runs first; tile defs then look up `fnEntry` from the function registry
- VM runtime details are in `vm.instructions.md` (loaded only for `runtime/` files)

## One Problem, One Diagnostic

The parser and type checking never check what has been reported to decide
whether to report a problem; they agree by construction. An error node is its
parse diagnostic: build it with `mkErrorExpr` in `compiler/parser.ts` and report
nothing beside it, since `parseBrainTiles` derives one diagnostic for each error
node in the final tree, and keep every parsed expression in the tree (an
expression after the one a problem is about is the node's `trailing`). An
incomplete call is its diagnostic the same way: `parseActionCall` marks the
call node `incomplete` and reports nothing, and the parse result derives
`ActionCallParseFailure` over the call's own tiles (`callSpanOf`). A tile
that ends an expression is never its operand: an operand missing at the end of
the side or at the closing parenthesis of its group is a zero-width error node,
and the tile is left to what it ends. In an argument value, outside every group
that closes inside it, a parameter word or a modifier that a call tile before it
in the same group names ends the value the same way and is left to the calls
(`ParseOpts.leavesArgumentWords`). Any other tile that begins no operand where
one would stand is a stray tile, its own report; when an operand follows it,
its error node holds that operand and the expression goes on
(`parseStrayTile`). In a group whose opening parenthesis has
a matching closing parenthesis (`matchingCloseParen`), the tiles between its
expression and that parenthesis are its surplus, one error node and not parsed;
a group with none ends at the first tile it does not take. After the side's
expression and its trailing chain, the tiles to the end of the side are the
side's surplus: one error node holding nothing, not parsed, the second entry of
the parse (`parseTop`). An
assignment whose target is an error node is an assignment node over it, not
judged. Type checking gives the failed type (`kFailedType` in
`compiler/value-type.ts`) to an error node, and to an operator or an assignment
whose check fails in the step that reports so; an operator, parameter word or
assignment over a value of that type, or an assignment to a target of it, has it
and reports nothing, and no slot judges it.

## Provider Order

A tile is gated on a provider when it has `requirements()` bits (a tile whose
`capabilities()` cover them provides them) or is an output tile (a tile whose
`providedOutputs()` holds its `outputKey` provides it). It sees a provider that
stands:

1. in a rule around it (any ancestor rule), on either side;
2. on the WHEN side of its own rule, when the tile stands on the DO side;
3. earlier on its own side, with the provider's whole call finished and
   evaluated before the tile: a tile inside the provider's own arguments does
   not see it, and, at every level of calls around the tile, a tile in one
   value of a call does not see a provider in another value of that call that
   evaluates after the tile's value.

A call's placed values (its bare values and its parameters' values; a lone
parameter word and a modifier place none) evaluate in placement order, except
that every value of a repeated argument evaluates where the first of them
stands. One function states that order, `argumentEvaluationOrder` in
`compiler/evaluation-order.ts`; the compiler emits a call's values by it, and
clause 3 reads it.

A DO-side provider is not seen by a WHEN-side tile of the same rule, and a
provider later on the same side is not seen. A tile that sees no provider of
what it needs is reported (`OutputTileMissingProvider`,
`TileRequirementsNotProvided`), and the build stops.

The rule is stated once, in `compiler/provider-scope.ts`: `sideSurroundings`
(with `ancestorProviderScope` and `ruleSideSurroundings`) gives clauses 1 and 2,
every tile of those sides counting whatever its parse, and `providersSeenAt`
gives clause 3 over the parse of the side: a provider tile counts at the index
asked about unless the span of the call node it heads holds that index, or it
stands in a value of a call around that index that evaluates after the value
holding the index; a tile heading no call node (in the side's surplus, or a
stray tile an error node covers) ends right after itself, so every later tile
sees it. Everything that asks what a tile sees reads these functions: the
validators of `parser.ts`, and through them `parseRule` and
`BrainCompiler.compileRuleBody`, and the tile picker, which judges a candidate
placed at the position. Never re-implement the rule elsewhere; other code calls
these functions.

The rule guarantees order, not freshness. `and` and `or` skip their right side,
and a call whose argument is nothing is not dispatched, so a provider seen by a
tile may not have run in this evaluation: WHEN `a or p` DO `t`, where the call
`p` provides what `t` needs, builds, and when `a` is true, `t` reads what an
earlier evaluation of `p` left.

## Capability Bits

A tile's `capabilities()` are bits; 0 to 31 are core's (`CoreCapabilityBits`), and a
target's start at `APP_CAPABILITY_BIT_OFFSET`. A bit some tile has among its
`requirements()` gates that tile on a provider ("Provider Order"). A target's bit that no
tile requires only states a fact about the tile, such as the sensor of a device it reads.

- A host function may declare bits too (`capabilities` of `HostFunctionDefinition` and of
  `IFunctionRegistry.register`): what a call of it uses. A compiled user tile has, beside
  its own bits, those of every host function its code can reach. A bit some tile requires
  would make such a tile a provider, so a host function declares only a target's bits that
  no tile requires.
- `pageHasCapability` and `brainHasCapability` (`tile-capabilities.ts`) answer whether a
  page or a brain holds a tile with a bit, by the tiles as they are placed ("Placed
  Tiles"). A conversion a person writes has no tile, so what only its code uses is not seen.

## Placed Tiles

A brain holds the tile objects themselves, and a compile of user code registers a new object
for each tile it changes. Whoever keeps a brain across a compile calls
`IBrainDef.resolvePlacedTiles` with `WendooEnvironment.tileCatalogs()` before anything reads
the brain: it replaces, in place, each placed tile with the registered one, or with a
placeholder where there is none. The keepers are the project host's cached brains
(`bridge-app`), the editing states (`ui`) and the defs ecosim's creatures run. The
environment compiles a brain with the tiles it holds, and invalidates each brain that places
the tile of a changed action, also where a placeholder stands for it (`brainUsesAction`).

## Adding New Sensors / Actuators

Follow the existing pattern: one file made and three edited.

1. **Runtime function** (the file made, e.g., `runtime/sensors/my-sensor.ts`): Define `callSpec`, `callDef`, host function, the action descriptor and host binding, and export `{ key, tileId, isAsync, descriptor, binding, fn, callDef }`
2. **Add IDs** in `runtime/abi-ids.ts`: a `CoreFuncId` member and a `CoreHostActions` record, each the next free id; both are permanent
3. **Register runtime function** in `runtime/sensors/index.ts` (or `runtime/actuators/index.ts`): `actions.register(binding)` and `functions.register(fnId, key, isAsync, fn, callDef)`
4. **Register tile def** in `tiles/sensors.ts` (or `tiles/actuators.ts`): Create `BrainTileSensorDef` / `BrainTileActuatorDef` from the key and descriptor

A sensor tile takes its class, not a placement: it is inline unless it declares `headOnly: true` (`BrainTileSensorDef`, `createHostSensor`), and its placement follows from the class. The call spec may declare arguments either way. Declare a sensor head-only for a reason listed under "Choosing the class" in `docs/specs/sensor-composition.md`; no core sensor is head-only.

## Adding New Shapers

A core shaper is a host action like a core sensor, in `runtime/shapers/` and `tiles/shapers.ts`:

1. **Runtime function** (e.g., `runtime/shapers/my-shaper.ts`): build the call definition with `mkShaperCallDef(callSpec)`, whose slot 0 is the signal the shaper reads (a bit arrives as a Boolean, a value as a value of its input type or of a type of one of its input kinds, never nil); the descriptor with `mkShaperActionDescriptor(fnEntry, signature)`, a value-reading signature declaring `inputType` for one type it reads or `inputKinds` for the native kinds of the types it reads (`changed`); and the host binding. The shaper keeps per-call-site state with `getCallSiteState` / `setCallSiteState`, and the state lives until the body clears it. When it clears is part of that shaper's design and follows from the behavior the shaper is meant to have, never from what another shaper does. `onPageEntered` runs at startup and when the page becomes active from another page; a page restart runs no hook
2. **Add IDs**: a `CoreFuncId` member and a `CoreHostActions` record in `runtime/abi-ids.ts`, each the next free id
3. **Register runtime function** in `runtime/shapers/index.ts`: `actions.register(binding)` and `functions.register(fnId, key, isAsync, fn, callDef)`
4. **Register tile def** in `registerCoreShaperTileDefs` (`tiles/shapers.ts`): `new BrainTileShaperDef(key, descriptor, { metadata: { label } })`; its placement follows from what it produces. Pass `canRepeat: true` only for a shaper that is useful more than once in one run (the shapers each reading the one before it), which the tile picker then offers there again; absent or false, the picker does not offer it in a run that already holds it (invariant 26 of `tile-suggestions.instructions.md`). A parameter word its call spec names is a `CoreParameterId` member registered in `registerCoreParameterTileDefs` (`tiles/parameters.ts`); a word another core shaper already names with the same meaning is reused
5. **Docs and art**: a page under `docs/content/en/tiles/`, written to "Writing a Docs Page" of `language-docs.instructions.md`, with its entry in `docs/manifest.ts` (category "Shapers"), carrying an `assistant` block: a fence whose info string is `assistant`, which the assistant reads beside the tile's name, description and argument grammar, within the length `CATALOG_TEXT_LIMITS.assistant` (`packages/assistant-bridge`) allows, in plain sentences or `- ` lines naming tiles in plain words. It holds what those do not say: whether the shaper acts on a change or a level, what it does on its first think after a reset and when its state resets, a default its code derives, and how it reads a sensor that reads something only when it finds it. The assistant cannot run a brain, so the block says nothing about running or testing one. Add a page and entry for each new parameter word (category "Parameters & Modifiers", as `parameter-above.md`), and an icon in each app's tile visuals (ecosim: `src/brain/editor/tile-visuals.ts` and `public/assets/brain/icons/`)

A bit-producing shaper stands in the trailing chain of a WHEN side, where the tile picker offers it with no code of its own (invariant 26 of `tile-suggestions.instructions.md`). A value-producing shaper stands after the operand it reads, on either side ("Value Shapers" of `docs/devs/call-spec-matching.md`); the tile picker offers it with no code of its own where it reads that operand and its output is usable where the operand stood (invariant 27), and reads a side that holds one as any expression.

A host or a target registers a shaper of its own as it registers a sensor: `createHostShaper` (`wendoo.ts`) builds the definition from a key, an action id and a function id from the target's ranges (from `TARGET_ACTION_ID_BASE` and `TARGET_FUNC_ID_BASE` on, never changed or reused), a call definition from `mkShaperCallDef`, a `ShaperSignature`, `canRepeat` as step 4 says, `consumesWhenResult` as a host sensor declares it, and the body, and `WendooModuleApi.registerHostShaper` registers its host function, host action and tile, whose placement follows from what it produces. The body receives the context and the argument buffer, the signal at element 0 as step 1 says, and returns a Boolean when the shaper produces a bit, else a value of its output type or nil; an asynchronous body settles its handle with the same. Its call-site state is its own, as step 1 says: it lives until the body clears it. A shaper that takes a duration takes it as the timing built-ins do, `timingDurationArg` in its call spec and `timingDurationMs` reading the slot, so a duration reads the same on every shaper. Its docs page, with its `assistant` block, and its icon live in the host's own app.

## Adding New Operators

1. Add operator ID to the `CoreOpId` const object in `interfaces/operators.ts`
2. Register operator spec in `runtime/operators.ts` (precedence, fixity, associativity)
3. Register overloads for type combinations (each overload is a HOST_CALL)
4. Register operator tile def in `tiles/operators.ts`

## Serialization

Both binary and JSON formats use distributed ownership -- each entity owns its own
`serialize`/`deserialize` and `toJson`/`fromJson` methods. Key rules:

- Each entity declares a file-level `const kVersion` shared by both formats; bump the single constant to advance both
- JSON schema interfaces are co-located in the same file as the producing class (not separate type files)
- Serialization delegates downward: `BrainDef -> TileCatalog -> [tile defs]` and `BrainDef -> BrainPageDef -> BrainRuleDef -> BrainTileSet`

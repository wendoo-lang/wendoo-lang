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
- **Inline sensors** take the full call-spec grammar; inside a value expression the innermost open call claims an argument word or a bare value (`docs/specs/inline-action-arguments.md`)
- All operators are implemented as HOST_CALLs
- Runtime values are tagged unions with `.t: NativeType`; use singletons (`NIL_VALUE`, `TRUE_VALUE`, etc.) and builders (`mkNumberValue`, etc.)
- Runtime registration happens before tile registration: `registerCoreRuntimeComponents()` runs first; tile defs then look up `fnEntry` from the function registry
- VM runtime details are in `vm.instructions.md` (loaded only for `runtime/` files)

## One Problem, One Diagnostic

The parser and type checking never check what has been reported to decide
whether to report a problem; they agree by construction. An error node is its
parse diagnostic: build it with `mkErrorExpr` in `compiler/parser.ts` and report
nothing beside it, since `parseBrainTiles` derives one diagnostic for each error
node in the final tree, and keep every parsed expression in the tree (an
expression after the one a problem is about is the node's `trailing`). A tile
that ends an expression is never its operand: an operand missing at the end of
the side or at the closing parenthesis of its group is a zero-width error node,
and the tile is left to what it ends. In an argument value, outside every group
that closes inside it, a parameter word or a modifier that a call tile before it
in the same group names ends the value the same way and is left to the calls
(`ParseOpts.leavesArgumentWords`). Any other tile that begins no operand where
one would stand is a stray tile, its own report; when an operand other than a
statement-level sensor follows it, its error node holds that operand and the
expression goes on (`parseStrayTile`). In a group whose opening parenthesis has
a matching closing parenthesis (`matchingCloseParen`), the tiles between its
expression and that parenthesis are its surplus, one error node and not parsed;
a group with none ends at the first tile it does not take. After the side's
expression, the tiles to the end of the side are the side's surplus: one error
node holding nothing, not parsed, the second entry of the parse (`parseTop`). An
assignment whose target is an error node is an assignment node over it, not
judged. Type checking gives the failed type (`kFailedType` in
`compiler/value-type.ts`) to an error node, and to an operator or an assignment
whose check fails in the step that reports so; an operator, parameter word or
assignment over a value of that type, or an assignment to a target of it, has it
and reports nothing, and no slot judges it.

## Adding New Sensors / Actuators

Follow the existing pattern (3 files + 2 wiring changes):

1. **Runtime function** (e.g., `runtime/sensors/my-sensor.ts`): Define `callSpec`, `callDef`, host function, export descriptor `{ fnId, tileId, isAsync, fn, callDef }`
2. **Register runtime function** in `runtime/sensors/index.ts` (or `runtime/actuators/index.ts`): `fns.register(id, isAsync, fn, callDef)`
3. **Register tile def** in `tiles/sensors.ts` (or `tiles/actuators.ts`): Create `BrainTileSensorDef` / `BrainTileActuatorDef`, pass `fnEntry` from function registry
4. **Add ID** to `CoreSensorId` / `CoreActuatorId` enum in `interfaces/tiles.ts`

For **inline sensors** (participate in Pratt expressions): set `placement: TilePlacement.EitherSide | TilePlacement.Inline`; the call spec may declare arguments.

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

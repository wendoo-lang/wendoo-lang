---
applyTo: "packages/core/src/brain/language-service/**"
---

<!-- Last reviewed: 2026-03-12 -->

# Tile Suggestion Language Service

The tile suggestion subsystem (`tile-suggestions.ts`) determines which tiles are valid to
place at a given insertion point. It powers the tile picker UI. Read the source for
function-level details; this file captures rules and key behaviors.

## Quick Reference

- **Tests**: `cd packages/core && npm test` (tile suggestion tests in `tile-suggestions.spec.ts`)
- **Import path**: `@wendoo/core/brain/language-service`
- **Main entry point**: `suggestTiles(context, catalogs, services)`
- **Context builder**: `buildInsertionContext(inputs)` in `insertion-context.ts` -- assembles the
  `InsertionContext` for all three shapes (append, insert-at-index, replace-at-index)
- **Parser helper**: `parseTilesForSuggestions(tiles)` -- returns `EmptyExpr` for empty lists

## Core Types

- **`InsertionContext`**: `{ ruleSide, expectedType?, expr?, replaceTileIndex?, availableCapabilities?, availableOutputKeys?, unclosedParenDepth?, matchedParen?, ruleDef?, holdsSecondExpr? }`
- **`TileSuggestionResult`**: `{ exact, withConversion }` -- both `List<TileSuggestion>`
- **`TileSuggestion`**: `{ tileDef, compatibility, conversionCost }`
- **`TileCompatibility`**: `Exact (0)` / `Conversion (1)` / `Unchecked (2)`

## Two Modes

**Append** (default, also used for insert-before on the truncated side): walks the right
spine of the side's tree to the append position and collects the calls open there,
innermost last. Offers are the argument tiles of every open call, the operand start where
an open call has an anonymous slot that takes it, and the infix operators, accessors and
close-paren that the enclosing expression accepts. An empty or error side gets all
expression tiles.

**Replacement** (`replaceTileIndex` set): Walks AST via `findReplacementRole` to determine
structural role (expressionPosition, value, infixOperator, prefixOperator, actionCallArg,
accessorPosition) and suggests accordingly.

## Key Invariants

1. A modifier or parameter tile is offered only as an argument of a call open at the position, by that call's spec; never at an expression start, at an operator's open operand, or for a closed call.
2. Infix operators are always excluded from `suggestExpressionTiles` -- only via `suggestInfixOperators` after a complete value
3. Prefix operators are filtered by result type when an expected type constraint exists (no conversion-based matching)
4. An infix operator or accessor after a call is offered where an enclosing expression takes the call's result: an argument value, an operator operand, a group, or the side's expression when its root is not a statement-level call. A statement-level call at the root of the side takes none, and an actuator's result is never taken. Each call an operator closes on its way out must be complete.
5. Infix operators are filtered by their overloads against the operand they take: in append the expression `infixBinding` finds, in replacement the left operand.
6. A call's named words are suppressed while that call awaits a required parameter value, holds an unfinished value or an unclosed group, or holds a struct value pending its accessor; an enclosing call's words are suppressed while any call inside it is incomplete.
7. Unclosed parens also trigger value-pending suppression
8. An accessor is typed by the primary that ends at the position (a value, or the result of the innermost open call), and is restricted to field types accepted where that primary stands.
9. A statement-level sensor is offered at the start of the side and as the operand of a prefix operator outside every group and argument value. It is not offered at an infix operator's open operand, as an assigned value, inside a group, as a parameter's value, or at a bare-value start of any call, nested calls included, although the parser starts a bare value at one.
10. Incomplete binary ops infer RHS type from operator overloads via `incompleteExprExpectedType`
11. Accessor refinement is a type compatibility fallback -- struct-typed tiles go to `withConversion` when an accessor tile in the catalogs reads a field of that struct reaching the expected type
12. Replacement mode excludes the replaced slot from filled-slot computation
13. An appended infix operator is typed against the expression it binds to, found by its precedence and by the value mode (arithmetic inside a sensor's argument value) of each enclosing level.
14. Operator-derived type overrides slot type for incomplete anon values (exact match on operand type, not conversion via outer slot type)
15. Insert-before uses truncated tile context: `tiles.slice(0, N)` for inserting at position N
16. Every call open at the position offers its remaining argument tiles, wherever it stands: at the root, as an operand, under any number of prefix operators, inside a group, or in another call's argument value. A tile two open calls accept is offered once.
17. A parenthesis the side balances (`matchedParenAt`, carried on `InsertionContext.matchedParen`) is the only tile suggested at its own replacement position
18. An unclosed group bounds the open calls: only calls inside the innermost unclosed group take arguments, and close-paren is offered when every one of them is complete.

## Call Spec Grammar Enforcement

`collectAvailableArgSlots` recursively walks the call spec tree:

- `arg`: available if fill count < repeatMax
- `bag`: all items independently available
- `choice`: filled option excludes others (via `specHasAnyFill`)
- `seq`: all items suggested (ordering enforced by parser)
- `optional`: delegates to inner item
- `repeat`: overrides repeatMax for descendants
- `conditional`: evaluates condition via `findNamedSpec` -> then/else branch

`suggestActionCallTiles` collects filled slots, computes available arg slots, then:

- Anonymous slots -> collect expected types for expression suggestions
- Named parameters/modifiers -> suggest directly (suppressed when valuePending)
- Filled parameters with missing values -> collect expected types
- Incomplete anon slots -> collect expected types (operator-derived type overrides slot type)

**Open calls (append)**: each open call contributes its available named words; the
innermost call with an available anonymous slot takes an operand, typed by its own slots;
prefix operators are offered wherever an operand is, after any complete value; nil is
offered at an awaited word, a bare start, an empty group that is an argument's whole
value, and an eq/neq or assignment hole.

## Type Compatibility

1. No constraint -> `Unchecked`
2. Unknown output type -> `Unchecked`
3. Exact match -> `Exact`, cost 0
4. Conversion available -> `Conversion`, cost = sum of steps
5. Struct field match fallback -> `Conversion`, cost = 1 + conversion cost
6. No match -> excluded

## Tests

Uses `node:test` and `node:assert/strict`. Spec files use package imports
(`@wendoo/core/brain`, etc.). The `pretest` script runs `npm run build:node`
automatically.

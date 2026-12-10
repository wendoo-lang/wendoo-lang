---
applyTo: "packages/core/src/brain/language-service/**"
---

<!-- Last reviewed: 2026-12-10 -->

# Tile Suggestion Language Service

The tile suggestion subsystem (`tile-suggestions.ts`) determines which tiles are valid to
place at a given insertion point. It powers the tile picker UI. Read the source for
function-level details; this file captures rules and key behaviors.

## Quick Reference

- **Tests**: `cd packages/core && npm test` (tile suggestion tests in `tile-suggestions.spec.ts`)
- **Single spec**: `cd packages/core && npm run build:node && npx tsx --tsconfig tsconfig.node.json --test src/brain/language-service/<name>.spec.ts`.
  Specs import the built package (`dist/node`), so run `npm run build:node` first: a single
  spec run through tsx without it tests the stale build and says nothing about it.
- **Import path**: `@wendoo/core/brain/language-service`
- **Main entry point**: `suggestTiles(context, catalogs, services)`
- **Context builder**: `buildInsertionContext({ side, conversions, typeRegistry, existingTiles, positionIndex?, expectedType?, ruleDef? })`
  in `insertion-context.ts`. `conversions` and `typeRegistry` are required: the parser types
  the bare values of a choice with them. `existingTiles` is required: the whole side. `positionIndex`
  is the index of the tile a placed tile replaces or goes before, an integer from 0 to the
  tile count; omitted, or at or above the tile count, it means the end of the side, and
  below 0 it means 0. The builder keeps the tiles before the position (the whole side at
  its end) as `tilesBefore` and parses them for `expr`, `holdsSecondExpr` and
  `unclosedParenDepth`. `ruleDef` passes through unchanged.
- **Parser helpers**: `parseSideForSuggestions(tiles, conversions, typeRegistry)` returns
  `{ expr, holdsSecondExpr }`; `parseTilesForSuggestions(tiles, conversions, typeRegistry)`
  returns its `expr`, `EmptyExpr` for an empty list

## Core Types

- **`InsertionContext`**: `{ ruleSide, expectedType?, expr?, holdsSecondExpr?, tilesBefore?, unclosedParenDepth?, ruleDef? }` --
  describes a position by the tiles before it, their parse and the rule; it carries no index
- **`TileSuggestionResult`**: `{ exact, withConversion }` -- both `List<TileSuggestion>`
- **`TileSuggestion`**: `{ tileDef, compatibility, conversionCost }`
- **`TileCompatibility`**: `Exact (0)` / `Conversion (1)` / `Unchecked (2)`

## One Position Rule

A tile placed inside a side only has to fit the tiles before it. At a position inside a
side -- in place of the tile at an index, or before it -- the picker offers exactly what
it offers when the side ends just before that index: the append offer over
`tiles.slice(0, index)`. A user rewriting a condition or adjusting a calculation
mid-rule is not made to delete the tail of the side to reach a tile that fits. It
follows that:

- Replacing the tile at an index and inserting before it are one position, asked with
  that tile's index.
- Nothing at or behind the position is parsed or type-checked: a parenthesis the side
  balances, an operator, or a value standing there does not change the offer.
- The rest of the side may become invalid once the tile is placed; the compiler reports it.

The provider gates follow this rule as well: they read the tiles before the position and
the rule, never a tile at or behind the position (invariant 17).

**The offer** walks the right spine of the parse of the tiles before the position and
collects the calls open there, innermost last. Offers are the argument tiles of every
open call, the operand start where an open call has an anonymous slot that takes it, and
the infix operators, accessors and close-paren that the enclosing expression accepts.
When the tiles before the position are empty, or are opening parentheses alone, every
expression tile is offered.

## Key Invariants

1. A modifier or parameter tile is offered only as an argument of a call open at the position, by that call's spec; never at an expression start, at an operator's open operand, or for a closed call.
2. Infix operators are always excluded from `suggestExpressionTiles` -- only via `suggestInfixOperators` after a complete value
3. Where a value with expected types starts (a typed argument, an assignment's target, an infix operator's right operand), a prefix operator is offered by an overload whose result type is one of them exactly (no conversion-based matching); where nothing constrains the value -- the side's root, an open right operand, the value of a target that takes every value (see "Type Compatibility") -- every prefix operator is offered; as the operand of prefix operators, by an overload whose result type those operators resolve over, through a conversion too, with the outermost result fitting where it stands (invariant 19).
4. An infix operator or accessor after a call is offered where an enclosing expression takes the call's result: an argument value, an operator operand, a group, or the side's expression when its root is not a statement-level call. A statement-level call at the root of the side takes none, and an actuator's result is never taken. Each call an operator closes on its way out must be complete.
5. Infix operators are filtered by their overloads against the operand they take, the expression `infixBinding` finds.
6. A call's named words are suppressed while that call awaits a required parameter value, holds an unfinished value or an unclosed group, or its value on the append spine (its last value, `openArgumentValuesOf`) is a struct pending its accessor; an enclosing call's words are suppressed while any call inside it is incomplete. While a call inside it leaves a struct result waiting for an accessor where it stands (`awaitsAccessor`), an enclosing call's words and bare value start are suppressed too, and so is a closing parenthesis around more than that call, unless the call is the whole content of an unclosed group: each would end the result unread, as an infix operator would (invariant 20). A closed value its argument does not take falls under invariant 23.
7. Nothing is offered at a position whose tiles before it hold a problem their parse tree shows and no placed tile mends (`holdsUnmendableProblem`), a call no placed tile can complete (`holdsStrandedIncompleteCall`: a lone word of a parameter without `optionalValue` that is not their last tile, or a call ending before their end with a required argument unplaced) or the side's surplus, the tiles their first expression leaves (`holdsSecondExpr`: the parse's second entry). The tree shows two such problems. One is an error node anywhere in their parse but the missing operand at the position, the zero-width error node where the next tile goes after an infix, prefix or assignment operator or an opening parenthesis; it may stand inside a closed group, under an operator, an accessor, a call's argument or a parameter's value, as an assignment's target, as a stray tile, as an assignment to a target that takes none, or as the first expression itself. The other is an assignment node inside an argument value, at any depth below a call's bare value or a parameter's value, inside a group or under an operator: the parser keeps it in the tree and reports `AssignmentInArgumentValue`. No value, operator, accessor, argument word, nil literal or closing parenthesis is offered there, whatever another invariant offers at such a position. One problem no placed tile mends is not covered, because the tree does not show it: an unclosed group that a further argument of its call follows (a bare value, an opening parenthesis or a word), whose group marker keeps the innermost group's state and whose diagnostic has no node. Tiles are offered there, and the oracle lists them in `KNOWN_DISCREPANCIES`.
8. An accessor is typed by the primary that ends at the position (a value, or the result of the innermost open call), and is restricted to field types accepted where that primary stands. As an infix operator's right operand, a value is accepted by the right-operand type of the overloads taking the left operand's type; an overload taking nil on the right counts for the nil literal alone, so a struct that no other overload takes waits for an accessor (`acceptedTypesAt`, `rightOperandType`). Where only such an overload takes the left operand's type, the open right operand, and a group standing there, start with the nil literal or an opening parenthesis alone (`incompleteExprExpectedType`): after `$pair equal to` and `true and $pair equal to (`, only those two are offered. For `and` and `or`, whose operands that are not booleans each convert to a boolean on its own (`shortCircuitOperandType`), the right operand's type is boolean whenever the left operand's type resolves with a boolean on the right (`resolveBinaryOperator`): after a number, a value that is or converts to a boolean is accepted, and a struct with no conversion to a boolean is not. They are themselves offered only after a value an overload takes as its first operand, so not after a number (invariant 5).
9. A statement-level sensor is offered at the start of the side and as the operand of a prefix operator outside every group and argument value. It is not offered at an infix operator's open operand, as an assigned value, inside a group, as a parameter's value, or at a bare-value start of any call, nested calls included, although the parser starts a bare value at one.
10. Incomplete binary ops infer RHS type from operator overloads via `incompleteExprExpectedType`
11. Accessor refinement is a type compatibility fallback -- struct-typed tiles go to `withConversion` when an accessor tile in the catalogs reads a field of that struct reaching the expected type. Under prefix operators whose outermost result nothing constrains, such a tile is `Unchecked` (invariant 19). Where a value starts, a struct value tile or struct-valued call tile that no accessor refines is offered in the same class when an infix operator reads it there once placed (`placedValueReading`, which asks `infixOperatorsReading` on the spine with the tile placed: the test of invariants 19 and 22). After `true and` a struct equal-to compares is offered; after `7 equal to` and `not` it is not, since an equal-to appended after it takes a larger left operand.
12. An appended infix operator is typed against the expression it binds to, found by its precedence and by the value mode (arithmetic inside a sensor's argument value) of each enclosing level.
13. Operator-derived type overrides slot type for incomplete anon values (exact match on operand type, not conversion via outer slot type)
14. Every call open at the position offers its remaining argument tiles, wherever it stands: at the root, as an operand, under any number of prefix operators, inside a group, or in another call's argument value. A tile two open calls accept is offered once.
15. An unclosed group bounds the open calls: only calls inside the innermost unclosed group take arguments, and close-paren is offered when every one of them is complete and none but the group's whole content leaves a result waiting for an accessor (invariant 6).
16. The nil literal is offered where an argument value can start: after a parameter word that awaits its value, at an open bare value slot, and in an empty group that is an argument's whole value. It is also offered as the right operand of an infix operator when an overload of it takes the left operand's type with nil on the right, as equal-to does after a number, with or without groups around the position; as the value of an assignment; and where every expression tile is offered (no tiles before the position, or opening parentheses alone). It is not offered as the operand of a prefix operator or as the open right operand of an infix operator with no such overload.
17. A tile gated on a provider (with `requirements()` bits, or an output tile; argument words included) is offered only where it sees the providers it needs by the provider order of `brain.instructions.md` ("Provider Order"). The gates follow the position: the candidate is judged placed there, the tiles before the position (`tilesBefore`) and it parsed together, by `providersSeenAt` over the surroundings of the side (`ruleSideSurroundings` of `ruleDef` and `ruleSide`; none without a rule). The trial parse is skipped where the surroundings already give the candidate what it needs, or where even every tile before the position, counted together, does not give the rest.
18. The assignment operator is offered only after an l-value, and only where the expression it would extend stands outside every argument value: not in a bare value or a parameter's value, a group inside one, or a nested call's argument value, where the parser reports `AssignmentInArgumentValue`. At the side's root and in a group there it is offered.
19. An expression standing as the operand of prefix operators, with nothing but groups between them, is typed by those operators: a type is acceptable when each operator resolves over the type it gets (`resolveUnaryOperator`, through a conversion too) and the outermost result fits where the outermost prefix expression stands -- an argument's types, an assignment's target, an infix operator's right operand, or nothing at the side's root, in an open right operand and in a target that takes every value (`classifyUnderPrefix`). A value tile is offered there when its type is acceptable, or when it is a struct with an accessor whose field type is (`accessorRefinement`); where nothing constrains the outermost result it is `Unchecked`.

    A struct value or call result whose own type is not acceptable waits for an accessor (`awaitsAccessor`): only the accessors whose field type is acceptable, the infix operators that read it (`infixOperatorsReading`, see invariant 22), and what may stand before them are offered. An infix operator of the catalogs reads a complete value or call result when it takes it as its own left operand (`infixBinding`, the binding that does not close the value as another expression's operand), the picker offers it over the value's type (`operatorHasFirstOperandOverload`, the test invariant 5 filters by), and it resolves over that type to an overload whose result is accepted where the value stands (`resolvesToResultAccepted`): a value of the result's type is accepted there (`acceptedWhereStanding`, the test `awaitsAccessor` applies to a struct), so through the prefix operators it stands under it fits one of the types `acceptedTypesAt` gives as it is or by a registered conversion, or nothing constrains it there; a struct result that waits for an accessor there, and a result of another type that neither fits nor converts, are not accepted. After `true and mark`, where `mark` returns a struct that equal-to compares with itself, equal-to is offered, and after `true and $pair`, whose only equal-to overload takes nil on the right, equal-to is offered too. What may stand before them is the closing parenthesis of an unclosed group holding exactly the value, and the remaining argument tiles of a call whose result it is (`suggestArgumentsBeforeAccessor`), offered as soon as an accessor or an operator reads the value: after `true and mark`, a bare number for `mark` as well, since `true and mark 7 equal to mark` reads the result. Where nothing reads it, nothing is offered: after `7 equal to mark` an appended equal-to takes `7 equal to mark` as its left operand.
20. An infix operator that ends an open call other than its own left operand (`infixBinding(...).closes`) is not offered when that call's result waits for an accessor where it stands (`awaitsAccessor`, with what `acceptedTypesAt` accepts there): once the operator follows, no accessor can read the result.
21. The picker types an expression by the one typing rule of `compiler/value-type.ts`: `valueTypeOf` for a primary an accessor would read, the left operand of an infix operator and the left operand that types a right operand, and `resolveUnaryOperator` for a prefix operator's operand. The type it gives an expression is that of the value the expression evaluates to wherever that value is read: an operator returns its overload's result, an `and` or `or` the converted operand that decides it, which is its overload's boolean, each operand that is not a boolean converted to a boolean on its own, and an operator no overload takes evaluates to nothing and has no type; an assignment evaluates to the value it stores, converted to its target's type, and an assignment to a field of a falsy object to nothing. `whenExprResultType` is the `valueTypeOf` of the WHEN side's first expression, none for the void type (either spelling, `isVoidType`) or no type. One function, `ruleWhenResultType`, decides the WHEN result a rule's own WHEN side gives its DO side: a WHEN side with an expression gives `whenExprResultType`; an empty one gives `Boolean` under an `otherwise` or `then` trigger and the enclosing rule's result under `when`. `whenExprResultType`, `ruleWhenResultType`, `getRuleWhenResultType` and `availableWhenResultType` live in `compiler/when-result.ts`. `parseRule` reads `ruleWhenResultType`, and so does `getRuleWhenResultType`, which `BrainCompiler.compileRuleBody` and the picker read through `availableWhenResultType`, so the editor's check, the picker and the build agree by construction.
22. A call whose struct result waits for an accessor where it stands (`awaitsAccessor`, with what `acceptedTypesAt` accepts there) takes a tile into its arguments only while some later tile can make that result readable (`resultStaysReadable`): the call is the whole content of an unclosed group, which can close before the accessor; one of its available argument slots (`collectAvailableArgSlots`) is a word it can end with, a modifier or the word of a parameter that declares `optionalValue`; or an infix operator reads the call's result once its last argument value is complete (`infixOperatorsReading`, invariant 19). `infixReadsCallResult` asks `infixOperatorsReading`. An accessor directly after the call's tile or such a word reads the call's result; one after a bare value or a parameter's value reads that value. Where nothing can make the result readable, nothing is offered at the position; right after the call's own last tile, with the call complete, its accessors and the operators that read its result are offered (invariant 19). A call whose result is accepted where it stands is not judged. Like invariant 7 for problems the parse tree shows, this invariant and the next offer nothing where the typing rule shows a problem no placed tile mends; neither reads a diagnostics list.

    An operator reads the result in `true and mark 7 equal to mark`, where equal-to compares two values of the struct `mark` returns: equal-to leaves the sensor's bare value and takes `mark 7` as its left operand. None does after `7 equal to mark 7`: an equal-to appended there takes `7 equal to mark 7` as its left operand, and the operators that bind tighter than equal-to and do take the call do not resolve over its struct. Nor does one in `true and stamp 7`, where less-than takes the call but yields a struct `and` does not take, or in `true or dial 7`, where the operators resolve over the call's struct only through its conversion to a number and none is offered after it. Nothing can make the result readable in `7 equal to locate 7`, so nothing is offered there.
23. Nothing is offered at a position whose tiles before it hold a problem the typing rule shows and no placed tile mends (`holdsUnmendableTypingProblem`). A placed tile changes only the append spine (`buildAppendSpine`): it gives an operator on the spine its right operand or operand, an accessor or an argument, or makes the whole side a left operand. Every other operator expression and argument value of the parse is closed (`openOperationsOf`, `openArgumentValuesOf`): no placed tile changes it; the left operand of every infix operator is closed, and so is every argument value but the last value of each open call. Each operand and value is typed by `checkedTypeOf` in `compiler/value-type.ts`, and the typing rule shows three such problems. One is an infix operator anywhere in the parse whose left operand has a type over which no right operand makes it resolve by `resolveBinaryOperator` (`resolvesOverLeftOperand`), its right operand open or complete, as in `$vec and` for a struct with no conversion to a boolean. Another is a closed infix or prefix operator expression whose operands each have a type and over which its operator does not resolve (`resolveBinaryOperator`, `resolveUnaryOperator`), as in `( 7 plus $vec )`. The third is a closed argument value, a bare value or a parameter's value at any depth of calls, other than the nil literal, whose type its argument's declared type takes neither as it is nor by a registered conversion (`fitValueToTarget`), as the slot check `validateActionCallSlot` judges it in the slot the parser gave it, as in `tow reach $vec soft` with `reach` a Number parameter. A literal, variable, output tile or sensor call that declares the unknown type, in either spelling (`isUnknownType`), is judged by that type, as type checking judges it. No operator resolves over it except through a registered conversion, and no typed argument takes it: `$unknown plus` and `tow $unknown soft` are offered nothing. An operator that resolves with nil on the right, such as equal-to after a type it compares with nil, is not such a problem. A type that takes every value is judged like any other as an operand, so after an `any` value an operator's right operand is offered nothing; an argument that takes every value (`takesEveryValue`) takes every closed value. An operand or value with no type is not judged: the failed type of an operator expression is judged at that expression's own node, and an error node falls under invariant 7. This overrides every other invariant; as for invariant 22, no diagnostics list is read.

## Call Spec Grammar Enforcement

`collectAvailableArgSlots` recursively walks the call spec tree:

- `arg`: available if fill count < repeatMax
- `bag`: all items independently available
- `choice`: filled option excludes others (via `specHasAnyFill`)
- `seq`: all items suggested (ordering enforced by parser)
- `optional`: delegates to inner item
- `repeat`: overrides repeatMax for descendants
- `conditional`: evaluates condition via `findNamedSpec` -> then/else branch

**Open calls**: the open calls inside the innermost unclosed group are visited innermost
first, up to the first call that is not complete or leaves a result waiting for an
accessor (invariant 6). Each contributes the named parameter and modifier tiles of its
available slots through `suggestCallWords`, unless a value of that call is pending
(invariant 6). The innermost call with an available anonymous slot
takes an operand, typed by its own anonymous slots, and a parameter word lone at the end
takes its value; `suggestOperandStart` offers the start of either: the value tiles of
the expected types, the nil literal, the prefix operators yielding one of the types
(every one where the value takes every value, invariant 3), and the open paren. A lone
word of a parameter declaring `optionalValue` also takes what follows a complete call,
except a bare value. Prefix operators are offered wherever an operand is, after any
complete value.

## Type Compatibility

A value tile standing as the whole value of an argument or of an assignment, or of a group that
is, fills a target and is classified by how type checking decides that it fits
(`fitValueToTarget` in `compiler/value-type.ts`). One standing as an operator's operand is
matched exactly or by a conversion; a tile of the `any` type never matches exactly there, since
no operator overload takes it (`fitWhereStanding`).

1. A tile of the `any` type or the unknown type standing as an operand, with no constraint -> excluded
2. No constraint (none, or the unknown type in either spelling, `isUnknownType`) -> `Unchecked`
3. Fits as it is -> `Exact`, cost 0
4. Conversion available -> `Conversion`, cost = sum of steps
5. Struct field match fallback -> `Conversion`, cost = 1 + the field's cost; `Unchecked` under prefix operators that nothing constrains. A struct an infix operator reads where a value starts (invariant 11) -> `Conversion`, cost 1, or `Unchecked` under prefix operators that nothing constrains
6. No match -> excluded

A target of the `any` type or the unknown type takes every value as it is. The picker reads an
argument of the `any` type, anonymous or named, so for the argument's whole value, or the whole
value of a group that is the argument's value. Every value tile is `Exact`, cost 0, after the
word of a parameter of the `any` type, and at the start of a bare value when the first available
anonymous argument of the call, in declaration order, has the `any` type or lies in an
outermost choice (`outermostChoiceHolding`) one of whose available anonymous arguments has it:
outside a choice the parser fills anonymous arguments in declaration order, and inside one the
`any` argument lies in every value's exact tier ("Typed Bare Values" of
`docs/devs/call-spec-matching.md`). At the open value of an assignment to a target of the `any`
type every value tile is `Exact`, cost 0, as well. A value standing as such a whole value
neither waits for an accessor nor restricts the accessors after it.

Every prefix operator is offered where such a whole value starts. Inside such an argument or
assigned value, an operand under an operator is typed by the operator: a right operand by the
operator's overloads, as anywhere else. Under a prefix operator the target adds no constraint,
and the operand is typed by the operator alone, as at the side's root (invariant 19): the value
tiles whose type the operator resolves over, unchecked; a struct it does not take waits for an
accessor, and the accessors whose field type it resolves over are offered. Anywhere else `any`
is matched as any other type is, as at the start of a bare value that fills an anonymous argument
of another type first.

A value tile of the `any` type or the unknown type fits a typed target only by a registered
conversion: at a typed argument's or assigned value's start it is offered as a `Conversion`
when one reaches the type, and not at all otherwise. Neither is offered as an operator's
operand, and after a value of the `any` type no operator but assignment and no accessor is
offered, since none applies.

## Tests

Uses `node:test` and `node:assert/strict`. Spec files use package imports
(`@wendoo/core/brain`, etc.). The `pretest` script runs `npm run build:node`
automatically; a single spec needs the build run by hand (see Quick Reference).

## Suggestion-Compiler Consistency Oracle

`suggestion-compiler-consistency.spec.ts` checks the picker against the compiler for
every catalog tile at the audited positions of a corpus of small brains, in both
directions: a tile the compiler accepts must be offered, and an offered tile must be
accepted. Each corpus side is audited at its end (`append`), and positions inside a side
as `prefix@i` (at the tile with index `i`), each distinct question once: a `prefix@i`
position is skipped when an earlier position (append positions first, then corpus order)
has the same side kind, rule-hierarchy scope, and tiles before it; the scope is the side's
surroundings, read through `ruleSideSurroundings`, and its WHEN result. The prefix entries
of the open-call corpus are audited at their end only. A `prefix@i` position is judged as
an append after the side's first `i` tiles: the picker's context comes from
`buildInsertionContext` at index `i` with the rule, and the compiler judges
`tiles.slice(0, i)` followed by the placed tile. Every position is audited, the position
after opening parentheses alone and those whose tiles hold a problem no placed tile mends
included. A placed tile is judged by the side's parse and type check under the scope the
rest of the rule hierarchy gives the side, and by the build of the whole brain; a placed
tile the side does not accept as it stands is accepted when a completion witness the
search tries makes it so. The witnesses include an accessor reading a closed group or
call, and an infix operator that reads a struct a tile of the side produces, followed by
its right operand (`operatorReadings`), behind a side that fails type checking alone or
that parses unfinished, its unclosed groups then closed. In that build every other rule
side that does not parse complete is finished where a completion exists, keeping its own
tiles and what they provide, and replaced only where none exists; a finish or
replacement that changes the judged side's scope fails the audit, naming the position
and what changed.
Every disagreement no normalization rule covers must be listed, by class, in
`KNOWN_DISCREPANCIES`, under a group whose `why` names its cause; the list is exact, so
an unlisted, changed or stale class fails the audit.

---
applyTo: "packages/core/src/brain/language-service/**"
---

<!-- Last reviewed: 2026-12-13 -->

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
- **Main entry point**: `suggestTiles(context, catalogs, services, meter?)`
- **Context builder**: `buildInsertionContext({ side, existingTiles, positionIndex?, expectedType?, ruleDef? })`
  in `insertion-context.ts`. `existingTiles` is required: the whole side. `positionIndex`
  is the index of the tile a placed tile replaces or goes before, an integer from 0 to the
  tile count; omitted, or at or above the tile count, it means the end of the side, and
  below 0 it means 0. The builder keeps the tiles before the position (the whole side at
  its end) as `tilesBefore`. `ruleDef` passes through unchanged.
- **Parses**: `suggestTiles` parses `tilesBefore`, with the registries of its
  services, only in `liveReadings`: the open-end parse (`parseBrainTilesOpenEnd`)
  and the default parse (`parseBrainTiles`); its trials (`PlacementTrials` in
  `placement-trial.ts`) and the provider gates parse those tiles with a candidate placed.
  An optional `ParseMeter` counts every parse of one call.

## Core Types

- **`InsertionContext`**: `{ ruleSide, expectedType?, tilesBefore?, ruleDef? }` --
  describes a position by the tiles before it and the rule; it carries no index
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

**The offer** walks the right spine of each live reading of the tiles before the position
(the open-end parse, and the default parse where it shows no problem and is another tree)
and collects the calls open there, innermost last. Offers are the argument tiles of the
open calls that their own trials place in one of those calls, the operand start where a
value of some type is taken by one of them, and the infix operators, accessors and
close-paren that the enclosing expression accepts; the offers of the readings are joined.
When the tiles before the position are empty, or are opening parentheses alone, every
expression tile is offered.

## Key Invariants

1. A modifier or parameter tile is offered only as an argument of a call open at the position, by that call's spec; never at an expression start, at an operator's open operand, or for a closed call.
2. Infix operators are always excluded from `suggestExpressionTiles` -- only via `suggestInfixOperators` after a complete value
3. Where a value with expected types starts (a typed argument, an assignment's target, an infix operator's right operand), a prefix operator is offered by an overload whose result type is one of them exactly (no conversion-based matching); where nothing constrains the value -- the side's root, an open right operand, the value of a target that takes every value (see "Type Compatibility") -- every prefix operator is offered; as the operand of prefix operators, by an overload whose result type those operators resolve over, through a conversion too, with the outermost result fitting where it stands (invariant 19).
4. An infix operator or accessor after a call is offered where an enclosing expression takes the call's result: an argument value, an operator operand, a group, or the side's expression when its root is not a statement-level call. A statement-level call at the root of the side takes none, and an actuator's result is never taken. Each call an operator closes on its way out must be complete.
5. Infix operators are filtered by their overloads against the operand they take, the expression `infixBinding` finds.
6. A call's named words are offered where their own trials place them in the call with no problem (invariant 14), which turns a word away while the call awaits a required parameter value (unless an option of a choice takes the lone word without its value), holds an unfinished value or an unclosed group, and an enclosing call's word while a call inside it stays incomplete before it; a call's named words are suppressed while its value on the append spine (its last value, `openArgumentValuesOf`) waits for a reader (`hasValueWaitingForReader`, invariant 19), a typing rule no trial sees. While a call inside it leaves a result waiting for a reader where it stands (`waitsForReader`), an enclosing call's words and bare value start are suppressed too, and so is a closing parenthesis around more than that call, unless the call, under the prefix operators over it with no group between them, is the whole content of an unclosed group whose closed form a reader reads (`callReadAsClosedGroup`): each would end the result unread, as an infix operator would (invariant 20). A closed value its argument does not take falls under invariant 23.
7. Nothing is offered at a position whose tiles before it hold a problem their open-end parse shows and no placed tile mends (`showsUnmendableProblem` in `placement-trial.ts`): the side's surplus, the tiles their first expression leaves (the parse's second entry); an error node anywhere in their parse but the missing operand at the position, the zero-width error node where the next tile goes after an infix, prefix or assignment operator or an opening parenthesis, which may stand inside a closed group, under an operator, an accessor, a call's argument or a parameter's value, as an assignment's target, as a stray tile, as an assignment to a target that takes none, or as the first expression itself; an assignment node inside an argument value, at any depth below a call's bare value or a parameter's value, inside a group or under an operator, which the parser keeps in the tree and reports `AssignmentInArgumentValue`; a lone word of a parameter without `optionalValue` that is not their last tile; a call marked `incomplete` that ends before their end; and an unclosed group that a further argument of its call follows (a bare value, an opening parenthesis or a word), whose expression the parser marks `unclosedAtTile`. No value, operator, accessor, argument word, nil literal or closing parenthesis is offered there, whatever another invariant offers at such a position, except where the side's surplus holds a value its tier turned away: such a position is read as invariant 24 states, whatever else the first expression shows, and each reader there is offered by a trial, which shows a problem the first expression holds that a value there does not mend, so nothing is offered beside such a problem. A call is complete when the parse of the reading it belongs to does not mark it `incomplete` and no value of it is pending (`callIsComplete`).
8. An accessor is typed by the primary that ends at the position (a value, or the result of the innermost open call), and is restricted to field types accepted where that primary stands. As an infix operator's right operand, a value is accepted by the right-operand type of the overloads taking the left operand's type; an overload taking nil on the right counts for the nil literal alone, so a value that no other overload takes waits for a reader (`acceptedTypesAt`, `rightOperandType`). Where only such an overload takes the left operand's type, the open right operand, and a group standing there, start with the nil literal or an opening parenthesis alone (`incompleteExprExpectedType`): after `$pair equal to` and `true and $pair equal to (`, only those two are offered. Where the overloads share no right-operand type over the left operand's type, a value of each type is offered at the open right operand where the operator resolves over the two (`resolvingTarget`): after `nil equal to`, a struct equal-to does not compare with nil is not offered. For `and` and `or`, whose operands that are not booleans each convert to a boolean on its own (`shortCircuitOperandType`), the right operand's type is boolean whenever the left operand's type resolves with a boolean on the right (`resolveBinaryOperator`): after a number, a value that is or converts to a boolean is accepted, and a struct with no conversion to a boolean is not. They are themselves offered only after a value an overload takes as its first operand, so not after a number (invariant 5).
9. A statement-level sensor is offered at the start of the side and as the operand of a prefix operator outside every group and argument value. It is not offered at an infix operator's open operand, as an assigned value, inside a group, as a parameter's value, or at a bare-value start of any call, nested calls included, although the parser starts a bare value at one.
10. Incomplete binary ops infer RHS type from operator overloads via `incompleteExprExpectedType`
11. Accessor refinement is a type compatibility fallback -- struct-typed tiles go to `withConversion` when an accessor tile in the catalogs reads a field of that struct reaching the expected type. A struct-valued sensor tile is so refined only where its result stays readable once placed (`accessorCatalogsFor`): it is complete with no argument, one word placed right after its tile ends it (invariant 22), or it is the whole content of an unclosed group; after `7 equal to`, a sensor whose only argument is a parameter requiring a value is not offered, and a sensor whose ending word another tile, a value or another word, must precede is the limit of invariant 22. Under prefix operators whose outermost result nothing constrains, such a tile is `Unchecked` (invariant 19). Where a value starts, a struct value tile or struct-valued call tile that no accessor refines is offered in the same class when an infix operator reads it there once placed (`placedValueReading`, which asks `infixOperatorsReading` on the spine with the tile placed, of the tile itself and no prefix operator expression over it: the test of invariants 19 and 22). After `true and` a struct equal-to compares is offered; after `7 equal to` and `not` it is not, since an equal-to appended after it takes a larger left operand. A struct so offered that the parse then turns away by its tier is followed by the reader it was offered for (invariant 24).
12. An appended infix operator is typed against the expression it binds to, found by its precedence and by the value mode (arithmetic inside a sensor's argument value) of each enclosing level.
13. Operator-derived type overrides slot type for incomplete anon values (exact match on operand type, not conversion via outer slot type)
14. Every call open at the position offers the argument tiles its trials place in it, wherever it stands: at the root, as an operand, under any number of prefix operators, inside a group, or in another call's argument value. A word is offered when its own trial (`PlacementTrials.of`) names one of the open calls the walk reaches and shows no problem; a bare value of a type when the trial of a value of that type (`PlacementTrials.ofValue`) does, into an argument its type fits (`bareValueTarget`). A tile two open calls accept is offered once.
15. An unclosed group bounds the open calls: only calls inside the innermost unclosed group take arguments, and close-paren is offered when every one of them is complete and none leaves a result waiting for a reader, except the group's whole content where a reader reads the closed group (invariant 6).
16. The nil literal is offered where an argument value can start: after a parameter word that awaits its value, at an open bare value slot, and in an empty group that is an argument's whole value. It is also offered as the right operand of an infix operator when an overload of it takes the left operand's type with nil on the right, as equal-to does after a number, with or without groups around the position; as the value of an assignment; and where every expression tile is offered (no tiles before the position, or opening parentheses alone). It is not offered as the operand of a prefix operator or as the open right operand of an infix operator with no such overload.
17. A tile gated on a provider (with `requirements()` bits, or an output tile; argument words included) is offered only where it sees the providers it needs by the provider order of `brain.instructions.md` ("Provider Order"). The gates follow the position: the candidate is judged placed there, the tiles before the position (`tilesBefore`) and it parsed together, by `providersSeenAt` over the surroundings of the side (`ruleSideSurroundings` of `ruleDef` and `ruleSide`; none without a rule). The trial parse is skipped where the surroundings already give the candidate what it needs, or where even every tile before the position, counted together, does not give the rest.
18. The assignment operator is offered only after an l-value, and only where the expression it would extend stands outside every argument value: not in a bare value or a parameter's value, a group inside one, or a nested call's argument value, where the parser reports `AssignmentInArgumentValue`. At the side's root and in a group there it is offered.
19. An expression standing as the operand of prefix operators, with nothing but groups between them, is typed by those operators: a type is acceptable when each operator resolves over the type it gets (`resolveUnaryOperator`, through a conversion too) and the outermost result fits where the outermost prefix expression stands -- an argument's types, an assignment's target, an infix operator's right operand, or nothing at the side's root, in an open right operand and in a target that takes every value (`classifyUnderPrefix`). A value tile is offered there when its type is acceptable, or when it is a struct with an accessor whose field type is (`accessorRefinement`); where nothing constrains the outermost result it is `Unchecked`.

    A complete value or call result of a known type that is not acceptable where it stands waits for a reader (`waitsForReader`): a bare value, a parameter's value, an operand, an assigned value or a call's result. The nil literal filling a target does not wait, since type checking takes it in any slot; a value standing where nothing restricts it, in an argument of the `any` type, or fitting by a registered conversion is acceptable; the bare value of a call whose result waits for a reader is acceptable only by a type that keeps the call readable (invariant 22). A value its tier turned away waits too, whatever its type (invariant 24). Only its readers -- the accessors whose field type is acceptable, the infix operators that read it (`infixOperatorsReading`, see invariant 22), and the assignment operator where it reads the value (below) -- and what may stand before them are offered, and nothing where no reader exists. An infix operator of the catalogs reads a complete value or call result when it takes as its own left operand (`infixBinding`, the binding that does not close the value as another expression's operand) the value or the prefix operator expression over it with no group between them (`prefixedValues`, which types that expression by `resolveUnaryOperator`), the picker offers it over that expression's type (`operatorHasFirstOperandOverload`, the test invariant 5 filters by), and it resolves over that type to an overload whose result is accepted where that expression stands (`resolvesToResultAccepted`): a value of the result's type is accepted there (`acceptedWhereStanding`, the test `waitsForReader` applies), so through the prefix operators that expression stands under it fits one of the types `acceptedTypesAt` gives as it is or by a registered conversion, or nothing constrains it there; a result of a type that neither fits nor converts there is not accepted. After `true and mark`, where `mark` returns a struct that equal-to compares with itself, equal-to is offered, and after `true and $pair`, whose only equal-to overload takes nil on the right, equal-to is offered too. After `( neg 1` in an argument that takes a boolean and no number, the comparisons read `neg 1`. The assignment operator reads a waiting value that is an l-value (a variable or a field access) where it may stand, outside every argument value, when its target stores a value of a type accepted there: a target that takes every value always does (`assignmentReads`): after `$count = $anything`, with `$count` a number and `$anything` of the `any` type, `=` is offered, since `$count = $anything = 7` is accepted. What may stand before the readers is offered only where, with it placed, a reader reads the value: the closing parenthesis of an unclosed group holding exactly the value, or the prefix operator expression over it, where a reader reads the closed group (`readsGroupAround`, `readsClosedGroup`: an accessor of its type whose field is acceptable there, or an infix operator taking the closed group as its own left operand with an accepted result; inside a sensor's argument value, which only arithmetic extends, a comparison reads the value inside its group and not after the group closes), and the argument tiles of a call whose result it is (`suggestArgumentsBeforeReader`), offered as soon as a reader reads the value, where only an accessor does those that leave the call able to end (invariant 22): after `true and mark`, a bare number for `mark` as well, since `true and mark 7 equal to mark` reads the result. Where nothing reads it, nothing is offered: after `7 equal to mark` an appended equal-to takes `7 equal to mark` as its left operand; after `burst 1`, with `burst` taking a `Piece`, no reader makes a number a `Piece`.
20. An infix operator that ends an open call other than its own left operand (`infixBinding(...).closes`) is not offered when that call's result waits for a reader where it stands (`waitsForReader`, with what `acceptedTypesAt` accepts there): once the operator follows, no reader can read the result.
21. The picker types an expression by the one typing rule of `compiler/value-type.ts`: `valueTypeOf` for a primary an accessor would read, the left operand of an infix operator and the left operand that types a right operand, and `resolveUnaryOperator` for a prefix operator's operand. The type it gives an expression is that of the value the expression evaluates to wherever that value is read: an operator returns its overload's result, an `and` or `or` the converted operand that decides it, which is its overload's boolean, each operand that is not a boolean converted to a boolean on its own, and an operator no overload takes evaluates to nothing and has no type; an assignment evaluates to the value it stores, converted to its target's type, and an assignment to a field of a falsy object to nothing. `whenExprResultType` is the `valueTypeOf` of the WHEN side's first expression, none for the void type (either spelling, `isVoidType`) or no type. One function, `ruleWhenResultType`, decides the WHEN result a rule's own WHEN side gives its DO side: a WHEN side with an expression gives `whenExprResultType`; an empty one gives `Boolean` under an `otherwise` or `then` trigger and the enclosing rule's result under `when`. `whenExprResultType`, `ruleWhenResultType`, `getRuleWhenResultType` and `availableWhenResultType` live in `compiler/when-result.ts`. `parseRule` reads `ruleWhenResultType`, and so does `getRuleWhenResultType`, which `BrainCompiler.compileRuleBody` and the picker read through `availableWhenResultType`, so the editor's check, the picker and the build agree by construction.
22. A call whose result waits for a reader where it stands (`waitsForReader`, with what `acceptedTypesAt` accepts there) takes a tile into its arguments only where one of the following makes that result readable (`resultStaysReadable`), never where only further tiles placed before a word that ends the call can (the limit below): the call, under the prefix operators over it, is the whole content of an unclosed group whose closed form a reader reads (`callReadAsClosedGroup`); the call takes a word that ends it (`takesEndingWord`), once its open argument value is finished; or an infix operator reads the call's result once its last argument value is complete (`infixOperatorsReading`, invariant 19). Unless the closed group or an operator reads the result, each argument tile -- a word, a parameter's value, a bare value -- is offered only where it is itself a word that ends the call, or the call takes such a word right after the tile (`readableWith`), on every path that offers the call's arguments, an incomplete call included (`suggestArgumentsBeforeReader`, and the general path for the call the tile's trial names): after `7 equal to chs`, with `chs` taking a modifier or a bare number in one choice, the modifier is offered and the number is not. The same holds for the type a bare value takes: unless the closed group or an operator reads the result, the value of the call's bare argument takes a type only where the call takes a word that ends it (`takesEndingWord`, one word) after a finished value of that type standing for the whole value, from the tile where the value starts (`PlacementTrials.ofAfterValue`). One function answers for a type, `readableValueTypes`, each type by its own trial, so a value whose trial places it in an argument that takes every value is held to it as well, and every place that asks reads it: `openValueTargets` for the value open on the spine, and through it the operands inside a group opened there (`suggestMissingOperand`), the accessors and infix operators after a value there (`acceptedTypesAt`) and whether that value waits for a reader (`hasValueWaitingForReader`); `openValueTakesEveryValue`, whether that value takes every value; `readableWith`, for the value that starts at the position; and `resultStaysReadable`, the test above. That test decides by it where the bare value on the spine is not settled -- unfinished, a group or a call open inside it, or complete and itself waiting for a reader under the call's targets (`pendingValueOf`): the call stays readable where some type keeps it readable, a finished value of that type standing for the whole value and then one word that ends the call, the types asked being those the call's anonymous arguments declare and the type no argument declares (`bareValueTypes`). What the open value can still become is decided where its tiles are offered, by the same function. A complete bare value accepted where it stands, with nothing open inside it, is tried on the tiles as they stand, and a parameter's value has the parameter's one type. With `need` taking a number and `pick` returning a struct, taking `choice(seq(optional number, fast), string)`, after `need pick (` a number is offered and a string is not, and after `need pick $Pair`, where `$Pair` holds a number field and a string field, the accessor of the number field is offered and that of the string field is not; after `need ( pick (` the string is offered, since an accessor reads the closed group. With `mold` returning a struct, taking `choice(seq(optional Part, fast), Whole)`, where a `Whole` holds a field `part` of type `Part`, after `need mold $Whole` the value selects the option with no word as it stands, and `part` is offered, since `fast` ends `mold` after a `Part` standing for the value. A limit: a value is offered by its own type. A value whose own type does not keep the call readable is not offered in its argument, though an operator could make of it a type that does: with `tri` returning a struct, taking `choice(seq(optional number, fast), seq(string, slow), boolean)`, `true` is not offered after `need tri (`, though `need tri ( true + 1 ) fast . x` is a side the compiler accepts. `infixReadsCallResult` asks `infixOperatorsReading`. An accessor directly after the call's tile or such a word reads the call's result; one after a bare value or a parameter's value reads that value. Where nothing can make the result readable, nothing is offered at the position; right after the call's own last tile, with the call complete, its accessors and the operators that read its result are offered (invariant 19). A call whose result is accepted where it stands is not judged. Like invariant 7 for problems the parse tree shows, this invariant and the next offer nothing where the typing rule shows a problem no placed tile mends; neither reads a diagnostics list.

    A word ends a call when it is a modifier or the word of a parameter that declares `optionalValue`, and its trial names the call, shows no problem and reads the call complete with the word as its last tile (`endsCall`, `PlacementTrial.callComplete`, the parse's `incomplete` mark on the call node). A single word is tried, never a run of tiles ending in one: at the position, after the stand-in below, or right after the argument tile an offer would place (a parameter word with a value of its type after it). Where a tile placed at the position goes inside the value the call waits for -- the value of its parameter word lone at the position, or its last value on the spine while that value is unfinished (`isCompleteValueExpr`) or holds an unclosed group or an open call (`opensInsideValue`) -- the trial is made after a value standing for that whole value, from the tile where it starts (`pendingValueOf`): of the parameter's type for a parameter's value, and for a bare value of each type the paragraph above asks; a word placed at the position itself would go into the inner call or the group. A complete bare value that waits for a reader is tried the same way. Where the value is settled, the trial is made at the position. With `need` taking a number and `loc` returning a struct, taking an optional bare number and a modifier, after `need loc loc`, `need loc ( 1` and `need loc loc2`, with `loc2` a call awaiting its required value, the modifier tried after a number standing for the outer `loc`'s value names the outer `loc`, and the tiles the inner call or the group takes are offered; after `need locate ( 1`, with `locate` taking a bare number and no word, nothing is.

    A limit: a struct-valued sensor whose result waits for a reader where it stands is offered there outside a group only where it is complete with no argument, or one word placed right after its tile ends it (`accessorCatalogsFor`, invariant 11). Where another tile must come before the word that ends it -- a value (a required value beside an optional word, a word after a value in a `seq`, a choice of which only an option holding a value reaches a word) or another word (two required words in a bag, a `seq` of two words) -- it is offered only as the whole content of a group, where an accessor reads the closed group: with `need` taking a number and `mark` returning a struct, taking a bare number and an optional modifier `fast`, `mark` is not offered after `need`, and `need ( mark 1 fast ) . x` is offered tile by tile. An argument word is held to the same test (`readableWith`): it goes into a waiting call only where it ends the call, or one word right after it does. A word that starts a `seq` of a word and a parameter requiring a value is not offered there, though a longer run of tiles ends the call; in a group it is offered. On a side that holds such a sensor bare by editing, the first paragraph decides: after `need mark` nothing is offered, though `1 fast . x` completes the side, since no word placed there ends `mark`; after `need mark 1`, `fast` is.

    An operator reads the result in `true and mark 7 equal to mark`, where equal-to compares two values of the struct `mark` returns: equal-to leaves the sensor's bare value and takes `mark 7` as its left operand. None does after `7 equal to mark 7`: an equal-to appended there takes `7 equal to mark 7` as its left operand, and the operators that bind tighter than equal-to and do take the call do not resolve over its struct. Nor does one in `true and stamp 7`, where less-than takes the call but yields a struct `and` does not take, or in `true or dial 7`, where the operators resolve over the call's struct only through its conversion to a number and none is offered after it. Nothing can make the result readable in `7 equal to locate 7`, so nothing is offered there.
23. Nothing is offered at a position whose tiles before it hold a problem the typing rule shows and no placed tile mends (`holdsUnmendableTypingProblem`). A placed tile changes only the append spine (`buildAppendSpine`): it gives an operator on the spine its right operand or operand, an accessor or an argument, or makes the whole side a left operand. Every other operator expression and argument value of the parse is closed (`openOperationsOf`, `openArgumentValuesOf`): no placed tile changes it; the left operand of every infix operator is closed, and so is every argument value but the last value of each open call. Each operand and value is typed by `checkedTypeOf` in `compiler/value-type.ts`, and the typing rule shows four such problems. One is an infix operator anywhere in the parse whose left operand has a type over which no right operand makes it resolve by `resolveBinaryOperator` (`resolvesOverLeftOperand`), its right operand open or complete, as in `$vec and` for a struct with no conversion to a boolean. Another is a closed infix or prefix operator expression whose operands each have a type and over which its operator does not resolve (`resolveBinaryOperator`, `resolveUnaryOperator`), as in `( 7 plus $vec )`. The third is a closed argument value, a bare value or a parameter's value at any depth of calls, other than the nil literal, whose type its argument's declared type takes neither as it is nor by a registered conversion (`fitValueToTarget`), as the slot check `validateActionCallSlot` judges it in the slot the parser gave it, as in `tow reach $vec soft` with `reach` a Number parameter; the same value open at the end of the tiles waits for a reader (invariant 19). The fourth is an infix operator that resolves over its left operand's type with nil alone on the right (`resolvesOnlyWithNil`) whose right operand is a value other than the nil literal, outside a group (`startsNonNilValue`), as in `$pair equal to 7`. A literal, variable, output tile or sensor call that declares the unknown type, in either spelling (`isUnknownType`), is judged by that type, as type checking judges it. No operator resolves over it except through a registered conversion, and no typed argument takes it: `$unknown plus` and `tow $unknown soft` are offered nothing. An operator that resolves with nil on the right, such as equal-to after a type it compares with nil, is not such a problem. A type that takes every value is judged like any other as an operand, so after an `any` value an operator's right operand is offered nothing; an argument that takes every value (`takesEveryValue`) takes every closed value. An operand or value with no type is not judged: the failed type of an operator expression is judged at that expression's own node, and an error node falls under invariant 7. This overrides every other invariant; as for invariant 22, no diagnostics list is read.

24. Where the open-end parse of the tiles before the position ends in a surplus that holds a bare value its tier turned away (`ErrorExpr.turnedAway`, "Open-End Parsing" of `docs/devs/call-spec-matching.md`), the picker reads that value as an open value waiting for a reader, whatever its type. It reads the value off the node, never off the tiles: the append spine (`buildAppendSpine` with the surplus) holds it as an argument value of the innermost open call that no argument holds (`SpineLevel.turnedAwayAt`, the index where its tiles start, its groups' opening parentheses included; that call need not be one whose tier turned the value away), and where no open call stands on the spine the reading offers nothing. Where the position ends the whole held value (`standsTurnedAway`), the picker offers the accessors of its type and the infix operators it offers over its type (`operatorHasFirstOperandOverload`, as where a value is taken), each when a value of the type it gives (for an accessor, or of a type a further accessor gives) starting where the held value starts is taken by an open call into an argument that takes it (`bareValueTarget` with no call named); the closing parenthesis of a group that holds exactly the value, where a reader reads the closed group (`readsClosedGroup`, invariant 19); and the argument tiles of a call that is the value, as `suggestArgumentsBeforeReader` gives them. These are the question that offered a struct for its reader (invariant 11), asked at the same start. Nothing else is offered, and nothing at all where the position ends inside the held value (a prefix operator's operand, a call standing in the value's argument, a missing operand), where no reader exists, or where the typing rule shows a problem in the reading or in the value (invariant 23). After `place $Glyph $Piece`, with `place` taking a `Glyph`, `Piece` or `Plan` in one choice and a number, the accessors of `Piece` are offered; after a second number where the number argument is filled and no operator reads a number to another argument's type, nothing is.

25. `tile-suggestions-no-silence.spec.ts` asserts, at the positions the picker suites ask, that after every tile the picker offers the side with that tile placed is accepted with no problem or the picker offers a tile there; and, along the picker's own offers up to three tiles from each call of the nested-call probe (`__fixtures__/nested-call-probe.ts`: calls inside other calls' arguments, a conversion from a core type to a host type, and struct sensors that a word ends right after their tile, only after a value or another word, or not at all, among them sensors whose bare value of one type leaves that word reachable and of another does not; walked once per family of these sensors, each in an environment of the probe's other calls and that family alone), that every side reached is accepted or offered a tile.

## Call Spec Grammar Enforcement

The parser decides how a call's arguments match. The picker reads every fact of matching
-- which arguments a call takes at the position, and whether it is complete -- off a parse
of the tiles before the position, alone or with a candidate placed, and reads what a call
declares (its words, the types of its arguments, `optionalValue`) off the call's
definition. Picker code takes each fact of matching it needs from a parse or a trial.

- **Readings** (`liveReadings`): the open-end parse, which keeps a match waiting for a
  tile ("Open-End Parsing" of `docs/devs/call-spec-matching.md`), and the default parse
  where it shows no problem and is another tree (`sameTree`); where the open-end parse
  shows a problem and its surplus holds a value its tier turned away, that parse's
  expression with its surplus, and no other reading (invariant 24). What continues a waiting
  match comes from the open-end reading; what follows a complete call comes from the
  reading where it is complete. A tile that is not an argument is offered only in these
  two readings, a limit: where an inner call the open end keeps waiting completes by a
  shorter option while the outer call's match waits, a reading neither parse gives, an
  infix operator reading the inner call is withheld (`O 1 I A` with
  `O = bag(seq(any, A), optional(number))`, `I = choice(seq(A, B), A)`: `add` is withheld
  though `O 1 I A add 1 A` parses clean).
- **Trials** (`PlacementTrials`, one per `suggestTiles` call): the open-end parse of the
  tiles with a candidate placed; a word by its own tile, a bare value by a value tile of
  the type it will have (`trialValueTile`): its own, a field's where an accessor reads it,
  the outermost result of the prefix operators it stands under. Each type gets its own answer
  (`ValueTarget`): among the options of a choice a value is held to the tier of its type.

**Open calls**: the open calls inside the innermost unclosed group are visited innermost
first, up to the first call whose value or result waits for a reader (invariant
6), and each argument tile offered for the calls visited is judged by its own trial.
The words they declare are offered where their trials place them in one of those calls
(`suggestArgumentWords`), but those of a call whose value waits for a reader (invariant 6).
What follows a complete call (infix operators, accessors, the closing parenthesis) reads
completeness from the live readings (`callIsComplete`). A bare value starts for one of
them where one of them declares an anonymous argument (`suggestBareValueStart`): a value
of each type where its own trial places it, held to the type of the argument that trial
names. A parameter word lone at the end takes its value, and a value placed after it is
that value, never a bare value; the words after it are offered where their trials place
them, so a word that binds the lone word to an option declaring `optionalValue` is
offered. `suggestOperandStart` offers the start
of a value: the value tiles of the targets, the nil literal (for a bare value, by its own
trial), the prefix operators yielding a type their target holds exactly (every one where
the value takes every value, invariant 3), and the open paren (for a bare value, where a
value of a type an anonymous argument declares, or of none, starts).
Prefix operators are offered wherever an operand is, after any complete value.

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
word of a parameter of the `any` type, and at the start of a bare value when the argument a
value of a type no argument declares goes to, by its trial, takes every value
(`bareValueTakesEveryValue`): outside a choice the parser fills anonymous arguments in
declaration order, and inside one the `any` argument lies in every value's exact tier
("Typed Bare Values" of `docs/devs/call-spec-matching.md`). At the open value of an assignment to a target of the `any`
type every value tile is `Exact`, cost 0, as well. Outside the bare argument of a call whose
result waits for a reader, a value standing as such a whole value neither waits for a reader nor
restricts the accessors after it. In that bare argument each type is held to invariant 22 by its
own trial: a value of a type with which the call's ending word stays reachable is `Exact`, cost
0, where its trial places it in an argument that takes every value (`Unchecked` under a prefix
operator, as below), every prefix operator whose result type is so placed is offered, and a
value of another type waits for a reader.

Every prefix operator is offered where such a whole value starts, but in the bare argument of a
call whose result waits for a reader (above). Inside such an argument or
assigned value, an operand under an operator is typed by the operator: a right operand by the
operator's overloads, as anywhere else. Under a prefix operator the target adds no constraint,
and the operand is typed by the operator alone, as at the side's root (invariant 19): the value
tiles whose type the operator resolves over, unchecked; a value it does not take waits for a
reader, and its readers are offered: the accessors whose field type it resolves over and the
infix operators that read it (invariant 19). Anywhere else `any`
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
that parses unfinished (diagnostics of an unfinished expression alone, or an open-end parse
that shows no problem a later tile cannot mend), its unclosed groups then closed. In that build every other rule
side that does not parse complete is finished where a completion exists, keeping its own
tiles and what they provide, and replaced only where none exists; a finish or
replacement that changes the judged side's scope fails the audit, naming the position
and what changed.
Every disagreement no normalization rule covers must be listed, by class, in
`KNOWN_DISCREPANCIES`, under a group whose `why` names its cause; the list is exact, so
an unlisted, changed or stale class fails the audit.

---
applyTo: "packages/core/src/brain/language-service/**"
---

<!-- Last reviewed: 2026-12-17 -->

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
expression tile is offered. A head-only sensor is offered only where the position is the
head of a WHEN side, and nothing is offered after one off the head (invariant 9). A bit
shaper is offered where the side's trailing chain takes it ("The Trailing Chain" of
`docs/devs/call-spec-matching.md`, invariant 26), never where a value starts; a reading
whose root is a trailing chain offers that shaper's arguments and further bit shapers on a
WHEN side, and nothing on a DO side. A value shaper is offered where, placed, it reads the
operand before it and its output is usable where that operand stood (invariant 27); nothing
is offered because a shaper placed after it would make it fit. Neither is offered where the
run it would join holds it already, unless it can repeat (invariant 26).

## Terms

The invariants use these words in these senses. "The Tile Picker Against the Rules" of
`docs/devs/call-spec-matching.md` says how each is computed and why.

- **Append spine**: the levels of a reading's parse from the side's root down its right
  edge to the position (`buildAppendSpine`). A placed tile changes only the spine: it gives
  an operator on the spine its right operand or operand, an accessor or an argument, or
  makes the whole side a left operand. Every other operator expression and argument value
  of the parse is closed: no placed tile changes it.
- **Complete call**: a call the parse of its reading does not mark `incomplete`, no value
  of which is pending (`callIsComplete`).
- **Settles**: a complete expression settles where it stands when it is taken there
  (`settles`): as an argument's value, an assigned value or the side's expression, where a
  value of its type is taken as it is or by a registered conversion; as an infix
  operator's right operand, where the operator resolves over its left operand's type and
  the expression's type to a result that reaches where the operator's expression stands;
  as a prefix operator's operand, the same through that operator; inside an unclosed
  group, where the closed group reaches where the group stands. A closed group of a struct
  type settles also where an accessor reads it to a field that reaches.
- **Carries on**: an infix operator other than the assignment operator carries an
  expression on where the picker offers it there, it binds to that expression whole, it
  takes the expression's type exactly as its first operand, and over some right operand it
  gives a type that reaches in turn. No infix operator binds to an assignment whole, so an
  assignment's result is never carried on.
- **Reaches**: an expression reaches where it stands when it settles there or an infix
  operator carries it on (`reaches`, invariant 5).
- **Held level**: a call open at the end of an expression whose last argument is a value,
  or that is incomplete, holds that argument value's level (`heldAtEnd`; `heldValueLevel`
  for a value going into the call). An operator that level takes binds inside the call,
  never to the expression, until the reach carries the value on by an operator, which
  ends the call. A closed group holds none.
- **Waits for a reader**: a complete value or call result of a known type that is not
  acceptable where it stands waits for a reader (`waitsForReader`): a bare value, a
  parameter's value, an operand, an assigned value or a call's result.
  - Acceptable: a value its place takes. The argument it fills and an assignment's
    target take it as it is or by a registered conversion; the operator whose operand
    it is takes it as that operator's target holds it (invariant 8), never by a
    conversion the operator does not apply; the prefix operators over it take it as
    invariant 19 says. A value standing where nothing restricts it, and a value in an
    argument of the `any` type, are acceptable.
  - The nil literal filling a target waits for nothing, since type checking takes it in
    any slot, nor does it standing as the whole right operand of an infix operator whose
    target takes it (invariant 8).
  - The bare value of a call whose result waits for a reader is acceptable only by a type
    that keeps the call readable (invariant 22).
  - A value its tier turned away waits whatever its type (invariant 24).
- **Reader**: a tile that reads a waiting value to an acceptable type: an accessor, an
  infix operator or the assignment operator, as invariant 19 lists them. A value shaper
  placed after the value reads it too (invariant 27), but no tile is offered for a shaper
  to read: where the invariants offer a tile because a reader reads what it leaves, the
  reader is one of these three.
- **Run**: the shapers that each read the one before it, from the signal of a shaper placed
  at the position down to the first operand that is no shaper, read off the tree of that
  shaper's trial; bit shapers and value shapers belong to one run. A group is no node of
  the parse, so parentheses directly around a shaper do not end its run; any other
  expression does: an operator expression, an accessor or a call. A shaper in another
  shaper's argument value is not in that shaper's run. After `a smooth threshold once`, the
  run a shaper placed there joins holds all three; after `( a smooth )` it holds `smooth`;
  after `( a smooth + 1 )`, `a smooth + 1` and `a smooth < b` it holds none.
- **Stands as placed**: a type stands as placed where a bare value starts when the trial
  of a value of that type placed where the whole value starts -- the trial
  `bareValueTarget` makes, so no parse is added -- shows no problem no tile mends, or holds
  the value its tier turned away with no problem inside it (`standsFrom`,
  `PlacementTrial.holdsValue`).
- **Held value**: a bare value an anonymous argument's tier turned away that runs to the
  end of the tiles, which the open-end parse's surplus holds (`ErrorExpr.turnedAway`;
  "Typed Bare Values" and "Open-End Parsing" of `docs/devs/call-spec-matching.md`). The
  picker reads it as invariant 24 states.
- **Word that ends a call**: a modifier, or the word of a parameter that declares
  `optionalValue`, whose trial names the call, shows no problem and reads the call
  complete with the word as its last tile (`endsCall`, `PlacementTrial.callComplete`, the
  parse's `incomplete` mark on the call node). A single word is tried, never a run of
  tiles ending in one: at the position; right after the argument tile an offer would place
  (a parameter word with a value of its type after it); or after a stand-in. Where a tile
  placed at the position goes inside the value the call waits for -- the value of its
  parameter word lone at the position, or its last value on the spine while that value is
  unfinished (`isCompleteValueExpr`) or holds an unclosed group or an open call
  (`opensInsideValue`) -- the word is tried after a value standing for that whole value,
  from the tile where it starts (`pendingValueOf`): of the parameter's type for a
  parameter's value, and for a bare value of each type invariant 22 asks. A complete bare
  value that waits for a reader is tried the same way. Where the value is settled, the
  word is tried at the position.

## Key Invariants

Examples name the tiles of the nested-call probe (`__fixtures__/nested-call-probe.ts`,
whose header lists every call, struct and family) unless they say otherwise: `$Outer`
holds `n` a number, `flag` a boolean and `inner` an `Inner`, which holds `m` a number and
`s` a string; `$number` and `$any` are variables of a number and of the `any` type.

1. A modifier or parameter tile is offered only as an argument of a call open at the position, by that call's spec; never at an expression start, at an operator's open operand, or for a closed call.
2. Infix operators are always excluded from `suggestExpressionTiles` -- only via `suggestInfixOperators` after a complete value
3. A prefix operator where a value with expected types starts is offered by an overload
   whose result type one of them holds exactly, never by a conversion. One function
   decides it, `prefixOperatorOffered`, read by `suggestExpressionTiles` and
   `suggestPrefixOperatorsForValue`.
   - The expected types are those of a typed argument, an assignment's target, or an
     infix operator's right operand by its target (invariant 8).
   - Under no prefix operator, it is offered also where its result type reaches one of
     them exactly through infix operators that bind below the prefix operator's own
     precedence (`PlacedValue.prefixCarries`: the reach of invariant 5, a level taking
     only a type held exactly), and, where the value is an argument's whole bare value,
     only where that result type stands as placed (`standsFrom`, see Terms). After
     `takeNumber 1 add`, `not` is not offered: its boolean only converts to a number.
   - Where nothing constrains the value -- the side's root, or the value of an assignment
     whose target takes every value and whose result settles whatever type it stores, as
     at the side's root (invariant 10, "Type Compatibility") -- every prefix operator is
     offered.
   - As the operand of prefix operators, a prefix operator is offered by an overload
     whose result type those operators resolve over, through a conversion too, with the
     outermost result fitting where it stands (invariant 19). Its result type is judged
     under those operators alone, never by what an infix operator makes of it: after
     `checkInner ( neg`, a second `neg` is not offered.
4. An infix operator or accessor after a call is offered where an enclosing expression takes the call's result: an argument value, an operator operand, a group, or the side's expression when its root is neither an actuator's call nor a trailing chain (`statementRoot`). An actuator's result is never taken; the result of a sensor's call at the head of a WHEN side, a head-only sensor's included, is taken as any value is. Each call an operator closes on its way out must be complete. A value shaper after a call is offered by invariant 27.
5. An infix operator is offered by an overload that takes the type of the expression it
   binds to (`infixBinding`) exactly as its first operand
   (`operatorHasFirstOperandOverload`), never by a conversion, so `and` is not offered
   after a number; the assignment operator is offered by invariant 18. Where that
   expression has a type, the operator is offered only where, over some right operand,
   its result reaches at the level it binds to (`operatorReaches`). After an expression of
   no type, neither the overloads nor the reach hold the operator back.
   - One function computes the reach (`reaches`), and "The reach through operators" of
     `docs/devs/call-spec-matching.md` states it. It reads overloads and precedences off
     the operator table alone, so a host's operators and its overloads of core operators
     count as core's do. Every infix operator offer, the right
     operand's target (invariant 8), the closing parenthesis (invariant 15), a value start
     and the accessors after a value (invariant 11), the nil literal where a value starts
     (invariant 16), a prefix operator where a value starts (invariant 3) and a value
     shaper's output (invariant 27) read it; no other picker code judges where an infix
     operator's result reaches. The reach has no step through a value shaper: nothing is
     offered because a shaper placed after it would make it fit (invariant 27).
   - Prefix operators are judged by their own functions: the outermost result of prefix
     operators over a value where it stands by `classifyUnderPrefix`, and their expression
     over a waiting value by `prefixedValues` (invariant 19).
   - The reach respects a held level (see Terms): an operator the level takes binds
     inside the call, never to the expression. For a sensor tile where a value starts,
     the level is the one its argument value opens, and none where one word right after
     its tile ends the call (invariant 11).
6. A call's named words are offered where their own trials place them in the call with no
   problem (invariant 14). A trial turns a word away while the call awaits a required
   parameter value (unless an option of a choice takes the lone word without its value)
   and while it holds an unfinished value or an unclosed group, and it turns an enclosing
   call's word away while a call inside it stays incomplete before it. A value or result
   that waits for a reader, which no trial sees, suppresses more:
   - A call's named words are suppressed while its value on the append spine (its last
     value, `openArgumentValuesOf`) waits for a reader (`hasValueWaitingForReader`,
     invariant 19).
   - While a call inside it leaves a result waiting for a reader where it stands
     (`waitsForReader`), an enclosing call's words and bare value start are suppressed
     too, and so is a closing parenthesis around more than that call. The closing
     parenthesis passes the call only where the call, under the prefix operators over it
     with no group between them, is the whole content of an unclosed group whose closed
     form a reader reads (`callReadAsClosedGroup`, invariant 15).
   - Each of these tiles would end the result unread, as an infix operator would
     (invariant 20).
   - A closed value its argument does not take falls under invariant 23.
7. Nothing is offered where the tiles before the position hold a problem their open-end
   parse shows and no placed tile mends (`showsUnmendableProblem` in
   `placement-trial.ts`): no value, operator, accessor, argument word, nil literal,
   closing parenthesis or shaper, whatever another invariant offers there. The problems:
   - the side's surplus, the tiles the first expression leaves (the parse's second entry);
   - an error node anywhere in the parse but the missing operand at the position, which
     is the zero-width error node where the next tile goes after an infix, prefix or
     assignment operator or an opening parenthesis. The error node may stand inside a
     closed group, under an operator, an accessor, a call's argument or a parameter's
     value, as an assignment's target, as a stray tile, as an assignment to a target that
     takes none, or as the first expression itself;
   - an assignment node inside an argument value, at any depth below a call's bare value
     or a parameter's value, inside a group or under an operator, which the parser keeps
     in the tree and reports `AssignmentInArgumentValue`;
   - a lone word of a parameter without `optionalValue` that is not the last tile;
   - a call marked `incomplete` that ends before the end of the tiles;
   - an unclosed group that a further argument of its call follows (a bare value, an
     opening parenthesis or a word), whose expression the parser marks `unclosedAtTile`.

   The exception: where the side's surplus holds a value its tier turned away, the
   position is read as invariant 24 states, whatever else the first expression shows.
   A problem the first expression holds still withholds every offer there, through the
   reader's trial (invariant 24).
8. Accessors and an infix operator's right operand are held to what is accepted where
   they stand.
   - An accessor is typed by the primary that ends at the position (a value, or the result
     of the innermost open call), and is offered only where its field's type reaches a
     type accepted where that primary stands (invariant 11).
   - An infix operator's right operand is held to one target (`rightOperandTarget`), read
     off the operator's overloads over the left operand's type in the operator table, a
     host's operators and overloads included. A value of a type over which, with the left
     operand's type, the operator resolves (`resolveBinaryOperator`) to a result that
     reaches where the operator's expression stands (invariant 5) is held to the one right
     type the overloads share (`sharedRightOperandType`) where it fits that type, and else
     to its own type. Every other value is held to none, so a value that fits the shared
     right type only by a conversion the operator does not apply is not taken.
   - An overload taking nil on the right counts toward the shared right type only where
     no other overload takes the left operand's type.
   - The nil literal, by its own tile, is taken where an overload takes the left
     operand's type with nil on the right and its result reaches
     (`RightOperandTarget.takesNilLiteral`); there it is offered as the whole operand
     (invariant 16) and does not wait. Where only such an overload takes the left
     operand's type, the open right operand, and a group standing there, start with the
     nil literal, an opening parenthesis, or a value of the nil type, which the target
     holds like any other value.
   - An operator none of whose results reaches offers nothing for its right operand: no
     value, no nil literal, no opening parenthesis.
   - A left operand with no type (`valueTypeOf`) gives no target: where the operand
     starts the picker types it by the argument holding it (`openValueTargets`) or by
     `context.expectedType`, and after a value standing there nothing restricts that
     value.
   - The target is read where the operand starts -- right after the operator, under
     prefix operators there, whose outermost expression `classifyUnderPrefix` judges
     against it, and in an empty group that is the operand or the operand of those prefix
     operators, at any depth of groups (`suggestMissingOperand`, `rightOperandStandingAt`)
     -- and after a value standing there (`acceptedTypesAt`). Where the operand starts, a
     value tile is offered by what it reaches: its own type as it is, through accessors,
     or carried on by an operator (invariant 11). After a value standing there, a value
     the target does not take waits for a reader (invariant 19), a struct-valued call's
     result as well (invariant 22).
   - For `and` and `or`, whose operands that are not booleans each convert to a boolean on
     their own (`shortCircuitOperandType`), the right operand's type is boolean whenever
     the left operand's type resolves with a boolean on the right
     (`resolveBinaryOperator`): a value that is or converts to a boolean is accepted as it
     is, and another only where an operator carries it on to one.
9. A head-only sensor (one declaring `headOnly`, `isHeadOnlyTileDef`) is offered at the head of a WHEN side and nowhere else: where the tiles before the position are prefix operators and opening parentheses alone (`isSideHead`), so also after `(`, `not` and `not (`. One gate says so (`mayStandAtPosition`), read by both places that offer value tiles (`suggestExpressionTiles`, `suggestExpressionsForAnonymousSlots`). Where the tiles before the position hold a head-only sensor call off the head of a WHEN side, nothing is offered: no placed tile mends it, as invariant 7 states for the problems a parse tree shows. The picker reads the function the rule's position check reads (`headOnlySensorsOffHead` in `compiler/parser.ts`), over each live reading and the value it holds, never a diagnostics list.
10. The missing right operand of an infix operator is typed by that operator's target
    (`rightOperandTarget`, invariant 8) wherever the operator stands; an assigned value is
    held by its assignment; and a missing operand outside both is typed by the argument
    holding it or `context.expectedType`.
    - One function gives what an assignment holds its value to (`assignedValueTarget`),
      read off the spine by the level whose node is the assignment, in both places that
      hold an assigned value: after a value (`standingTargets`, and through it
      `acceptedTypesAt`, `waitsForReader`, the accessors, the reach of the operators
      inside the value and `assignmentReads`) and where the value starts
      (`suggestMissingOperand`: right after the assignment operator, in an empty group
      that is the value, under prefix operators there).
    - A value of a type is taken where the typing rule stores it in the target
      (`resolveAssignment`, no mismatch) and the assignment's result, of the stored type,
      settles where the assignment stands (`settles`: taken at the side's root; as an
      enclosing assignment's value, by this same function; as a group's content,
      `closedGroupSettles`). A value the target takes neither as it is nor by a conversion
      is held to the target's type, for its reach to judge.
    - A target that takes every value stores the value's own type: after
      `$number = $any =`, a value is held to what `$number` takes, so the nil literal,
      which stores the target's type, is not offered.
    - Where no value is taken -- the target's type does not settle and, for a target that
      takes every value, no value tile's type does (`AssignedValueTarget.takesSome`,
      `valueTileTypes`) -- nothing is offered where the value starts, no opening
      parenthesis either.
    - A field (`$Outer . n =`) is a target like a variable (`assignmentTargetType`). An
      assignment in a group is read as the closed group is: as an operand, or by an
      accessor.
    - A variable whose type takes every value (`takesEveryValue`) is offered where a value
      starts outside every argument value, beside what the start offers by fit, in the
      class a value an operator carries on has. It is offered only where the assignment
      operator, which the picker offers there by tile (`offeredInfixOperators`), placed
      after the variable binds to the variable itself (`infixBinding`), and that
      assignment takes some value, its result settling where the variable stands
      (`PlacedValue.readByAssignment`). It is not offered on a WHEN side, where the
      assignment operator is not placed, nor inside an argument value (invariant 18).
    - One function says whether the assignment operator reads an l-value of a target type
      where it stands, `assignmentReadsAt`, read there and by `assignmentReads` after a
      waiting value (invariant 19), so the reader offered after a waiting `$any` and the
      `$any` offered for that reader agree.
    - A limit: only a variable is so offered. A struct is not offered for an accessor to a
      field of the `any` type that an assignment then reads.

    "Held, assigned and placed values" in "The Tile Picker Against the Rules" of
    `docs/devs/call-spec-matching.md` works the examples.
11. A value of a type reaches a type accepted where it stands when its own type fits
    there, or an accessor the picker offers after it reads a field whose type reaches one,
    however many accessors the path takes. One reachability over the accessor graph
    decides it (`reachThroughAccessors`) wherever a value starts and for the accessors
    after a value (invariant 8).
    - A type fits as it is (`Fitting.asIs`) or where an operator carries a value of it on
      from the level the value stands at (`Fitting.fits`, the reach of invariant 5). So a
      struct is offered for a path of accessors that ends in a type an operator carries
      on, and each accessor on the path is offered after it.
    - Fitting is decided where the value stands (`fitWhere`): under prefix operators by
      `classifyUnderPrefix`, else against the type its target gives it
      (`fitWhereStanding`), a registered conversion included. A tile's own type first
      passes the short cuts of `classifyTypeCompatibility` (an operand of the `any` type
      or the unknown type that its target does not constrain is not offered, and a target
      that constrains nothing gives `Unchecked`); a field's type goes to `fitWhere` alone.
    - The accessors on a path are those `offeredAccessorsAt` gives at the position: not
      hidden or deprecated, allowed on the side, and passed by the provider gate there,
      each judged placed at the position.
    - Where a value starts, a struct-typed tile so reached goes to `withConversion`, at a
      cost of one per accessor plus the field's cost on the cheapest path, or `Unchecked`
      when a type so reached is unchecked; a value an operator carries on there is a
      `Conversion` at cost 1 (`carriedClass`, "Type Compatibility" item 5). Under prefix
      operators whose outermost result nothing constrains, such a tile is `Unchecked`
      (invariant 19).
    - A struct-valued sensor tile is so refined only where its result stays readable once
      placed (`accessorsMayRead`): it is complete with no argument, one word placed right
      after its tile ends it (invariant 22), or it is the whole content of an unclosed
      group. A sensor whose ending word another tile must precede is the limit of
      invariant 22.
    - A sensor tile the parse does not read complete alone (`CallReading.completeAlone`)
      fits only where its type reaches as its call ends (`CallReading.carried`). Where one
      word placed right after its tile ends the call (`endsRightAfterTile`, which reads
      the word's trial as the call standing as placed, `standsAsPlaced`), the call is read
      as ending in that word, with no level held; else it is read with the argument value
      level its call opens held. Either way it fits as it is, as an operand whose
      operator's result is carried on, or carried on itself, and its fields fit from where
      an accessor reads it: right after the word that ends it, or after its group closes.
      So a call its tier turns away with no problem inside it ends by its word as any call
      does.
    - A value offered for a reader stands as placed (`Fitting.stands`): where it is the
      whole bare value of an argument (through groups: a bare value start, an empty group
      that is the argument's value, the accessors after such a value,
      `AcceptedTypes.stands`), a type that does not fit as it is reaches only where it
      stands as placed, and the walk over an accessor path goes on only from such a type,
      so an accessor whose field would leave a problem is not offered and no struct is
      offered for a path through it. An operand under an operator is not asked. A struct
      so offered that the parse then turns away by its tier is followed by the reader it
      was offered for (invariant 24).
    - A limit: inside an unclosed group, a struct is not offered for its reader where a
      call outside the group takes the struct itself, since the group then stays unclosed
      at a tile (invariant 7). After `holdOuterNumber ( numberOfOuterNumber $Outer`,
      `$Outer` is not offered, though
      `holdOuterNumber ( numberOfOuterNumber $Outer $Outer . n )` is accepted.

    "Held, assigned and placed values" in "The Tile Picker Against the Rules" of
    `docs/devs/call-spec-matching.md` works the examples, and "The reach through
    operators" there says how the walk over the accessor graph is computed.
12. An appended infix operator is typed against the expression it binds to, found by its precedence and by the value mode (arithmetic inside a sensor's argument value) of each enclosing level (`infixBinding`, `levelTakesOperator`, which the reach reads too).
13. Inside an argument value, an operand under an operator is typed by the operator, as anywhere else: an infix operator's right operand by the operator's target (invariant 8), the operand of prefix operators by those operators, their outermost expression judged where it stands (invariant 19). After `checkInner ( nil equal to neg`, with `checkInner` a head-only sensor of the nested-call probe (`__fixtures__/nested-call-probe.ts`) taking a struct `Inner`, the values `neg` takes to a number are offered.
14. Every call open at the position offers the argument tiles its trials place in it, wherever it stands: at the root, as an operand, under any number of prefix operators, inside a group, or in another call's argument value. A word is offered when its own trial (`PlacementTrials.of`) names one of the open calls the walk reaches and shows no problem; a bare value of a type when the trial of a value of that type (`PlacementTrials.ofValue`) does, into an argument its type fits (`bareValueTarget`). A tile two open calls accept is offered once.
15. An unclosed group bounds the open calls: only calls inside the innermost unclosed
    group take arguments. Its closing parenthesis is offered where all of these hold:
    - every call inside the group is complete;
    - none leaves a result waiting for a reader, but a call that, under the prefix
      operators over it, is the group's whole content where a reader reads the closed
      group (invariant 6);
    - the group's content, closed, reaches where the group stands (`closedGroupReaches`):
      taken there, carried on by an operator from the closed group, or, a struct, read by
      an accessor; the nil literal filling a target closes its group;
    - in a reading that holds a value its tier turned away, the group opens inside that
      value (invariant 24).

    After `checkInner ( 1 add 1`, no closing parenthesis is offered: closed, the sum is a
    number no operator in the sensor's argument makes an `Inner`.
16. The nil literal is offered:
    - where an argument value can start: after a parameter word that awaits its value, at
      an open bare value slot, and in an empty group that is an argument's whole value;
    - as the whole right operand of an infix operator, with or without groups around the
      position, where that operator's target takes it (invariant 8): where an overload
      takes the left operand's type with nil on the right to a result that reaches, as
      equal-to does after a number;
    - as the whole value of an assignment whose target's type settles where the
      assignment stands (invariant 10), so not after `$number = $any =`;
    - where every expression tile is offered (no tiles before the position, or opening
      parentheses alone);
    - where a value starts under no prefix operator and an operator carries a value of
      the nil type on from there (`placedValueAt`, invariant 5): after `true and`,
      `nil equal to nil` makes a boolean.

    It is not offered as the operand of a prefix operator, nor as the open right operand
    of an infix operator with no such overload where no operator carries it on: after
    `7 plus`, an equal-to after the nil literal would take the sum as its left operand.
17. A tile gated on a provider (with `requirements()` bits, or an output tile; argument words included) is offered only where it sees the providers it needs by the provider order of `brain.instructions.md` ("Provider Order"). The gates follow the position: the candidate is judged placed there, the tiles before the position (`tilesBefore`) and it parsed together, by `providersSeenAt` over the surroundings of the side (`ruleSideSurroundings` of `ruleDef` and `ruleSide`; none without a rule). The trial parse is skipped where the surroundings already give the candidate what it needs, or where even every tile before the position, counted together, does not give the rest.
18. The assignment operator is offered only after an l-value, and only where the expression it would extend stands outside every argument value: not in a bare value or a parameter's value, a group inside one, or a nested call's argument value, where the parser reports `AssignmentInArgumentValue`. At the side's root and in a group there it is offered; after a value that waits for a reader, only where it reads that value (invariant 19), and a variable whose type takes every value is offered for it where a value starts (invariant 10).
19. An expression standing as the operand of prefix operators, with nothing but groups
    between them, is typed by those operators (`classifyUnderPrefix`): a type is
    acceptable when each operator resolves over the type it gets (`resolveUnaryOperator`,
    through a conversion too) and the outermost result fits where the outermost prefix
    expression stands -- an argument's types, what an assignment holds its value to
    (invariant 10), an infix operator's right operand (its target, invariant 8), or
    nothing at the side's root. A value tile is offered there when its type is acceptable,
    or when it is a struct from which accessors reach an acceptable type
    (`reachThroughAccessors`, invariant 11); where nothing constrains the outermost result
    it is `Unchecked`.

    After a value or call result that waits for a reader (see Terms), only its readers,
    what may stand before them and the value shapers invariant 27 offers are offered, and
    nothing but those shapers where no reader exists:
    - the accessors whose field type reaches an acceptable type (invariant 11);
    - the infix operators that read it (`infixOperatorsReading`). An infix operator of the
      catalogs reads a complete value or call result when it takes as its own left operand
      (`infixBinding`, the binding that does not close the value as another expression's
      operand) the value or the prefix operator expression over it with no group between
      them (`prefixedValues`, which types that expression by `resolveUnaryOperator`), the
      picker offers it over that expression's type (`operatorHasFirstOperandOverload`, the
      test invariant 5 filters by), and over some right operand its result reaches where
      it binds (`operatorReaches`, invariant 5);
    - the assignment operator, where the waiting value is an l-value (a variable or a
      field access), the operator binds to that value itself, outside every argument
      value, and the assignment takes some value there, its result of the type it stores
      accepted by the targets `acceptedTypesAt` gives (`assignmentReads`,
      `assignmentReadsAt`, invariant 10): a typed target where its own type is accepted, a
      target that takes every value where a value tile's type is;
    - the closing parenthesis of an unclosed group holding exactly the value, or the
      prefix operator expression over it, where a reader reads the closed group
      (`readsGroupAround`, `readsClosedGroup`: an accessor of its type whose field reaches
      an acceptable type there, or an infix operator taking the closed group as its own
      left operand whose result reaches). Inside a sensor's argument value, which only
      arithmetic extends, a comparison reads the value inside its group and not after the
      group closes;
    - the argument tiles of a call whose result it is (`suggestArgumentsBeforeReader`),
      offered as soon as a reader reads the value; where only an accessor does, those that
      leave the call able to end (invariant 22).
20. An infix operator that ends an open call (`infixBinding(...).closes`) is not offered when that call's result waits for a reader where it stands (`waitsForReader`, with what `acceptedTypesAt` accepts there): once the operator follows, no reader can read the result. The call it takes as its own left operand -- the call itself, or a prefix operator expression over it with no group between them (`prefixedValues`, `prefixedValueAt`) -- is exempt, and `operatorReaches` judges the operator's result as after any left operand. After `checkInner ( neg sizeOfInner $Inner` of the nested-call probe (family `hostOperators`), `less than` takes `neg sizeOfInner $Inner` as its left operand and is offered. A value shaper that ends calls reads the outermost of them ("Value Shapers", V2); in its trial the calls inside that one are closed argument values, judged by invariant 23.
21. The picker types an expression by the one typing rule of `compiler/value-type.ts`, and
    one function decides the WHEN result a DO side sees.
    - `valueTypeOf` types a primary an accessor would read, the left operand of an infix
      operator and the left operand that types a right operand; `resolveUnaryOperator`
      types a prefix operator's operand.
    - The type it gives an expression is that of the value the expression evaluates to
      wherever that value is read: an operator returns its overload's result; an `and` or
      `or` the converted operand that decides it, which is its overload's boolean, each
      operand that is not a boolean converted to a boolean on its own; an operator no
      overload takes evaluates to nothing and has no type; an assignment evaluates to the
      value it stores, converted to its target's type, and an assignment to a field of a
      falsy object to nothing.
    - `whenExprResultType` is the `valueTypeOf` of the WHEN side's first expression, read
      through a trailing chain to its signal (`chainSignalOf`), none for the void type
      (either spelling, `isVoidType`) or no type.
    - `ruleWhenResultType` decides the WHEN result a rule's own WHEN side gives its DO
      side: a WHEN side with an expression gives `whenExprResultType`; an empty one gives
      `Boolean` under an `otherwise` or `then` trigger and the enclosing rule's result
      under `when`. `parseRule` reads it, and so does `getRuleWhenResultType`, which
      `BrainCompiler.compileRuleBody` and the picker read through
      `availableWhenResultType`, so the editor's check, the picker and the build agree by
      construction. `whenExprResultType`, `ruleWhenResultType`, `getRuleWhenResultType`
      and `availableWhenResultType` live in `compiler/when-result.ts`.
22. A call whose result waits for a reader where it stands (`waitsForReader`, with what
    `acceptedTypesAt` accepts there) takes a tile into its arguments only where one of
    these makes the result readable (`resultStaysReadable`); where none does, nothing is
    offered at the position but the value shapers invariant 27 offers:
    - the call, under the prefix operators over it, is the whole content of an unclosed
      group whose closed form a reader reads (`callReadAsClosedGroup`);
    - the call takes a word that ends it (see Terms; `takesEndingWord`) once its open
      argument value is finished, and a reader reads the result once that word has ended
      the call (`resultReadOnceEnded`): the result reaches where the call stands with no
      level held, or, a struct, an accessor offered after it reaches a type the place
      holds it to (`Fitting.readThroughAccessors`, with the place's `carried` and
      `stands`);
    - the call's result reaches where the call stands once its last argument value is
      complete, that value's level held (`callResultReaches`).

    Further tiles placed before a word that ends the call never count (the limit below).
    A call whose result is accepted where it stands is not judged. How the call takes its
    tiles:
    - Where the call's end is an argument value it owns, or the call is incomplete, its
      result is judged waiting or not with that level held (`heldAtEnd`), and whether a
      tile goes into the call is asked with the level of the value it ends at held
      (`heldValueLevel`).
    - Unless the closed group or an operator reads the result, an argument tile -- a word,
      a parameter's value, a bare value -- is offered only where it is itself a word that
      ends the call, or the call takes such a word right after the tile (`readableWith`),
      on every path that offers the call's arguments, an incomplete call included
      (`suggestArgumentsBeforeReader`, and the general path for the call the tile's trial
      names).
    - The same holds for the type of the call's bare value: unless the closed group or an
      operator reads the result, it takes a type only where the call takes one word that
      ends it after a finished value of that type standing for the whole value, from the
      tile where the value starts (`PlacementTrials.ofAfterValue`). A value is offered by
      its own type or by a type an operator the picker offers makes of it there
      (invariant 5).
    - One function answers for a type, `readableValueTypes`, each type by its own trial,
      so a value whose trial places it in an argument that takes every value is held to
      it as well; it gives no type where no reader reads the result once a word has ended
      the call. Every place that asks reads it: `openValueTargets` for the value open on
      the spine, and through it the operands inside a group opened there
      (`suggestMissingOperand`), the accessors and infix operators after a value there
      (`acceptedTypesAt`) and whether that value waits for a reader
      (`hasValueWaitingForReader`); `openValueTakesEveryValue`, whether that value takes
      every value; `readableWith`, for the value that starts at the position; and
      `resultStaysReadable`.
    - Where the bare value on the spine is not settled -- unfinished, a group or a call
      open inside it, or complete and itself waiting for a reader under the call's targets
      (`pendingValueOf`) -- the call stays readable where some type keeps it readable, the
      types asked being those the call's anonymous arguments declare and the type no
      argument declares (`bareValueTypes`); what the open value can still become is
      decided where its tiles are offered, by the same function. A complete bare value
      accepted where it stands, with nothing open inside it, is tried on the tiles as they
      stand, and a parameter's value has the parameter's one type.
    - An accessor directly after the call's tile or a word that ends it reads the call's
      result; one after a bare value or a parameter's value reads that value. Right after
      the call's own last tile, with the call complete, its accessors and the operators
      that read its result are offered (invariant 19).
    - Like invariant 7 for the problems a parse tree shows, this invariant and the next
      offer nothing where the typing rule shows a problem no placed tile mends; neither
      reads a diagnostics list.

    The limit: a struct-valued sensor whose result waits for a reader where it stands is
    offered there outside a group only where it is complete with no argument, or one word
    placed right after its tile ends it (`accessorsMayRead`, invariant 11).
    - Where another tile must come before the word that ends it -- a value (a required
      value beside an optional word, a word after a value in a `seq`, a choice of which
      only an option holding a value reaches a word) or another word (two required words
      in a bag, a `seq` of two words) -- it is offered only as the whole content of a
      group, where an accessor reads the closed group.
    - An argument word is held to the same test (`readableWith`): it goes into a waiting
      call only where it ends the call, or one word right after it does. A word that
      starts a `seq` of a word and a parameter requiring a value is not offered there,
      though a longer run of tiles ends the call; in a group it is offered.
    - On a side that holds such a sensor bare by editing, the rules above decide: after
      `takeNumber outerNumberMaybeFast` nothing is offered, though `1 fast . n` completes
      the side, since no word placed there ends the call; after
      `takeNumber outerNumberMaybeFast 1`, `fast` is.
    - The same limit holds for a sensor of any type whose result only an operator carries
      on that its argument value would take (after a sensor's argument value, an
      arithmetic operator): where a value must come before the word that ends it, the
      sensor is judged where a value starts as ending in that value (invariant 11) and is
      offered there only in a group. After `takeNumber $Mood over`, `numberThenSlow` is not
      offered, though `takeNumber $Mood over numberThenSlow 1 slow sub 1` is accepted.

    "Calls whose result waits" in "The Tile Picker Against the Rules" of
    `docs/devs/call-spec-matching.md` works the examples.
23. Nothing is offered where the tiles before the position hold a problem the typing rule
    shows and no placed tile mends (`holdsUnmendableTypingProblem`). This overrides every
    other invariant; as for invariant 22, no diagnostics list is read. A placed tile
    changes only the append spine, so the left operand of every infix operator is closed,
    and so is every argument value but the last value of each open call
    (`openOperationsOf`, `openArgumentValuesOf`). Each operand and value is typed by
    `checkedTypeOf` in `compiler/value-type.ts`, and the typing rule shows six such
    problems:
    - an infix operator anywhere in the parse whose left operand has a type over which no
      right operand makes it resolve by `resolveBinaryOperator`
      (`resolvesOverLeftOperand`), its right operand open or complete, as in `$spot and`
      for a struct `$spot` with no conversion to a boolean. An operator that resolves with
      nil on the right, such as equal-to after a type it compares with nil, is not such a
      problem;
    - a closed infix or prefix operator expression whose operands each have a type and
      over which its operator does not resolve (`resolveBinaryOperator`,
      `resolveUnaryOperator`), as in `( 7 plus $spot )`;
    - a closed argument value -- a bare value or a parameter's value at any depth of calls
      -- other than the nil literal, whose type its argument's declared type takes
      neither as it is nor by a registered conversion (`fitValueToTarget`), as the slot
      check `validateActionCallSlot` judges it in the slot the parser gave it. The same
      value open at the end of the tiles waits for a reader instead (invariant 19);
    - an infix operator that resolves over its left operand's type with nil alone on the
      right (`resolvesOnlyWithNil`) whose right operand is a value other than the nil
      literal, outside a group (`startsNonNilValue`), as in `$pair equal to 7` for a
      struct `$pair` whose only equal-to overload takes nil on the right;
    - a shaper that cannot read its operand (`typeShaperOperand`): a value reader over an
      operand other than the nil literal whose type its input type takes neither as it is
      nor by a registered conversion, or, for one declaring a list of native kinds of type
      (`inputKinds`), whose type's native kind the list does not hold and that no
      registered conversion turns into a listed number, boolean or string kind, as in
      `$spot smoothed` for a struct `$spot` and a shaper reading a number, or
      `$spot changed`. The operand stands before the shaper's call, off the spine, so no
      placed tile changes it;
    - an accessor over a value of a known type other than its struct
      (`resolveFieldAccess`), as type checking reports `AccessorBaseTypeMismatch`, as
      in `!nudge $Piece .Chime.tone` of the picker scenarios, reached by replacing the
      value before the accessor. The value stands before the accessor, so no placed
      tile changes it.

    How the typing rule judges a value there:
    - A literal, variable, output tile, sensor call or shaper call that declares the
      unknown type, in either spelling (`isUnknownType`), is judged by that type, as type
      checking judges it: no operator resolves over it except through a registered
      conversion, and no typed argument takes it, so `$unknown plus`, with `$unknown` a
      variable of the unknown type, is offered nothing.
    - A type that takes every value is judged like any other as an operand, so after an
      `any` value an operator's right operand is offered nothing; an argument that takes
      every value (`takesEveryValue`) takes every closed value.
    - An operand or value with no type is not judged: the failed type of an operator
      expression is judged at that expression's own node, and an error node falls under
      invariant 7.
24. Where the open-end parse of the tiles before the position ends in a surplus that holds
    a held value (see Terms), the picker reads that value as an open value like any other.
    It reads the value off the node, never off the tiles.
    - The append spine (`buildAppendSpine` with the surplus) holds the value as an
      argument value of the innermost open call that no argument holds
      (`SpineLevel.turnedAwayAt`); that call need not be one whose tier turned the value
      away. Where no open call stands on the spine, the reading offers nothing.
    - What takes a value of a type standing for the whole of it is asked where a bare
      value starts there (`standingTargets`, `bareValueTarget(turnedAwayAt, ...)`): the
      reader's trial, a value of that type placed from the held value's first tile.
    - Its whole value waits for a reader whatever its type (`standsTurnedAway`), so where
      the position ends it the picker offers its readers: the accessors and infix
      operators that make of it a value the reader's trial takes, the closing parenthesis
      of a group holding exactly it where a reader reads the closed group, and the
      argument tiles of a call that is the value, as for any call whose result waits
      (invariant 22, its limit included); and the value shapers whose output the reader's
      trial takes (invariant 27).
    - Everything else is the general offer on that spine: a value or call result inside it
      waits by `waitsForReader`, a missing operand inside it is offered its start
      (`suggestMissingOperand`, which takes the targets of a region at the held value's
      own level from `standingTargets`), and the arguments, operators, accessors and
      closing parenthesis of what stands inside it are offered by the rules that offer
      them anywhere, each word and value type by its own trial.
    - A trial that places a tile into the held value (`PlacementTrials` with `heldFrom`)
      shows the problems the held value's own tree shows that no tile mends, by the
      predicates `showsUnmendableProblem` reads, so nothing is offered beside such a
      problem. What the first expression shows is the reader's trial's to ask: every offer
      inside the held value rests on a type that trial takes, and the trial is read whole
      like every other, so a problem the first expression holds that a value there does
      not mend, a value turned away again included, withholds the offer.
    - A closing parenthesis is offered only for a group that opens inside the held value
      (`groupOpensInsideHeldValue`).
    - The calls around the held value take nothing while it stands. Nothing but a value
      shaper (invariant 27) is offered at the held value's whole end where no reader makes
      of it a type the reader's trial takes, nor inside a held call whose result nothing
      reads once a word has ended it (invariant 22); nothing is offered where the typing
      rule shows a problem in the reading or in the value (invariant 23).
    - A limit: inside a held call under a prefix operator, where an infix operator a host
      registers reads the prefix expression, values are offered inside the call that lead
      to no accepted side.

    "Held, assigned and placed values" in "The Tile Picker Against the Rules" of
    `docs/devs/call-spec-matching.md` states how the spine and the trials hold the value,
    and works the examples.
25. Four suites hold the picker's offers: live-offers and sound-by-parse at the sides the
    walk of the picker's own offers walks, sound-by-parse and no-silence at the positions
    the picker suites ask, and written-out cases at fixed sides. "The Offer Walk" of
    `docs/devs/call-spec-matching.md` says what the walk walks, why, and how the suites
    judge there, and "The picker's own suites" there says how they judge at the suites'
    positions:
    - `tile-suggestions-live-offers.spec.ts`: after every offer of the population's
      alphabet, a side the compiler accepts is found along the picker's offers over that
      alphabet, but the tiles a search does not place, within a stated bound; every walked
      side the compiler does not accept is offered a tile. The population, the family
      `heldValue` of the nested-call probe, names in one sentence the defect class it
      guards and states the walk's justification (`__fixtures__/offer-walk.ts`).
    - `tile-suggestions-sound-by-parse.spec.ts`: the parse takes each argument tile,
      accessor, infix operator and shaper the picker offers where it is placed
      (`judgeArgumentOffers`). A limit: a tile after which a held value is open at its end
      (one placed into a held value, or a call a value must follow) is taken by type
      alone, by a reader over the held value's type placed after a value of that type
      standing for it. The count of that class is held to a ceiling, the count measured,
      at the suites' positions, where it is zero, and at the walked sides; the live-offers
      property asks whether such an offer leads to an accepted side.
    - `tile-suggestions-no-silence.spec.ts`, at the positions the picker suites ask: after
      every tile the picker offers, the side with that tile placed is accepted with no
      problem or the picker offers a tile there.
    - `tile-suggestions-withheld-offers.spec.ts`: at each written-out side, on the
      nested-call probe's other families and its assignments and on the picker scenarios'
      value shapers, the picker withholds the named tiles, each of which leads to no side
      the compiler accepts; each case cites the invariant that withholds it.

    The counts of sides and of offers live-offers and sound-by-parse judge are held to
    floors a tenth below the counts measured, and the parses and trials per question to
    ceilings, the values measured.
26. A bit shaper, one that reads and produces a bit, is offered on a WHEN side where the
    side's trailing chain takes it ("The Trailing Chain" of
    `docs/devs/call-spec-matching.md`), and nowhere else: after tiles that make a complete
    signal, or a signal and a chain whose last call is complete.
    - One trial answers for every bit shaper (`chainLinkPlaced`), since the parser takes a
      shaper into the chain by what it reads and produces: the open-end parse of the tiles
      before the position with a bit shaper after them shows no problem no tile mends
      (invariant 7), its root is that shaper, it holds no head-only sensor off the head
      (invariant 9), and the typing rule shows no problem in it (invariant 23). The signal
      stands off the append spine in that tree, so all of it is judged closed. The trial
      adds at most one parse to a question.
    - So no bit shaper is offered at the start of a side, after an operator or an opening
      parenthesis, inside a group, after a head-only sensor off the head, or where the
      tiles before the position, with the shaper placed, show a problem of invariant 7 (a
      call missing an argument, an unfinished value, a lone word) or of invariant 23 (an
      operator over operand types it does not resolve, an argument value its argument does
      not take). A problem neither invariant shows, which only editing reaches, withholds
      a shaper no more than it withholds any other tile.
    - Where the chain takes one, each bit shaper of the catalogs is offered that is allowed
      on the side, sees the providers it needs (invariant 17), and, where it reads the WHEN
      result or the rule above it, finds them in the rule (`whenResultConsumerEligible`,
      `precedingSiblingConsumerEligible`), the gates every shaper offer asks
      (`shaperGatesPass`), and that may join its run.
    - A shaper, bit or value, may join its run where the run does not hold it, or where it
      can repeat: a shaper tile declares `canRepeat`, false unless it says so, and one that
      can is offered in its run without limit (`joinsRun`). A shaper is matched by tile,
      whatever its arguments. On the shaper-chain fixture
      (`packages/core/src/brain/__fixtures__/shaper-chain.ts`), after `src once inv` neither
      `once` nor `inv` is offered and every other bit shaper is, and after `src gate 1`
      `gate` is not. The run is read off the trial's tree, so the rule adds no parse; in the
      chain the trial is that of any bit shaper, and the run below its call is the same for
      every bit shaper. It is the picker's rule alone: the parser, type checking and the
      build take any repeat and report nothing. Appending offered tiles never reaches a side
      that holds a repeat; inserting an offered shaper before one of the same tile does, and
      there every other offer, the repeated shaper's arguments included, is the one the
      other invariants give.
    - A shaper's call takes its arguments as a sensor's call does: its words, its bare
      values and the arithmetic operators that extend them, groups, nested sensors, and
      values told apart by type. A trailing chain's root stands at a `statementRoot`
      (invariant 4), so no operator or accessor reads the chain's result: after the chain's
      last call only a further bit shaper follows.
    - On a DO side that holds a trailing chain, which only editing reaches and the placement
      check reports, nothing is offered.

    `tile-suggestions-shaper-chain.spec.ts` holds this invariant against the editor's check
    and compares a shaper's arguments with a sensor's over the corpora's call specs; the
    consistency oracle audits a corpus of chains both ways.
27. A value shaper, one that produces a value, is offered where it reads the operand before
    it and its output is usable where that operand stood ("Value Shapers" of
    `docs/devs/call-spec-matching.md`). Each shaper is judged by its own trial
    (`placedShaperFit`), the open-end parse of the tiles before the position with it placed
    (`PlacementTrials.treeOf`): where a bare value is told apart by type, the parse depends
    on the shaper's output type. It is offered where all of these hold:
    - The side parses with it placed: the trial stands as placed (`standsAsPlaced`: no
      problem no tile mends, or a held value with none inside it, invariants 7 and 24), and
      no problem of the reading withholds it (`offeringSpine`: no head-only sensor off the
      head, no held value that no open call holds, and no problem of invariant 23 in the
      reading or in the held value).
    - It ends no incomplete call (`endsIncompleteCall`). A value shaper ends a sensor's or
      a shaper's argument value, a level of the `arithmetic` mode (V2); the spine holds its
      call in such a level only inside a value its tier turned away, held under the
      innermost open call, and there the call owning the level must be complete. After
      `!stow 1 @pick 1` of the picker scenarios no value shaper is offered: one placed there
      ends `pick`'s value, and `pick` stays waiting for `earliest`. After
      `!stow 1 @pick earliest nil`, `~seat-of` reads the nil literal `stow` turned away. In
      an actuator's argument, and in a group inside a sensor's argument, the level is an
      ordinary expression's.
    - It reads its operand by the one typing rule (`typeShaperOperand`): a value reader of
      an input type as it is, by a registered conversion, or the nil literal; one of a list
      of native kinds of type (`inputKinds`) as it is where the operand's type is of a
      listed kind, else by the cheapest registered conversion to a listed number, boolean
      or string kind, or the nil literal; a bit reader any operand. An operand it cannot read
      is a problem of invariant 23 in the trial.
    - Its output is usable where it stands. Its call ends the trial's append spine, and the
      level enclosing the call is where its output stands, judged as any value standing
      there is (`acceptedTypesAt`, `carriedAt`, `fittingAt`, `classifyTypeCompatibility`):
      taken there as it is or by a registered conversion, carried on by an infix operator
      the picker offers (invariant 5), or, a struct, read by accessors to a type that is
      (invariant 11); it is so judged under prefix operators, as a right operand, in a
      group, as an assigned value, and as a bare value told apart by type. A call not
      complete alone is read as a sensor's call where a value starts (`callReading`,
      invariant 11): ending in a word placed right after its tile, or else with the
      argument value level it opens held; accessors read a struct output only where the
      call stays readable (`accessorsMayRead`).
    - It is not hidden or deprecated and passes the gates every shaper offer asks
      (`shaperGatesPass`): it is allowed on the side, sees the providers it needs placed at
      the position (invariant 17), and, where it reads the WHEN result or the rule above
      it, finds them in the rule (`whenResultConsumerEligible`,
      `precedingSiblingConsumerEligible`), as every other tile's offer asks.
    - It may join its run (invariant 26): after `a smooth` no `smooth` is offered unless it
      can repeat.

    Nothing is offered because a shaper placed after it would make it fit: not a value where
    a value starts, an accessor, an operator, a closing parenthesis, an argument tile, nor
    another shaper. The reach (invariant 5) has no step through a shaper, and on a side that
    holds no value shaper every offer but the value shapers themselves is the one the other
    invariants give.
    - A value or call result that stands is offered the shapers that make it usable,
      whether or not it fits there itself. Where it waits for a reader (invariants 19, 20,
      22 and 24), a value shaper reads it as one more reader, also where it is the only one,
      which only editing reaches; the arguments of a call whose result waits are offered
      for the other readers alone.
    - A side that holds a value shaper goes on as any expression: the shaper's call stands
      on the append spine as a sensor's call does (`isChainShaper` tells it from a chain's
      link) and is a complete value (`isCompleteValueExpr`), and after it the picker offers
      its arguments, accessors, operators, the words of the calls around it, further value
      shapers and, on a WHEN side, the chain's bit shapers (invariant 26).
    - Nothing is offered after a shaper whose operand it cannot read (invariant 23).
    - A limit: a struct-valued shaper whose ending word another tile must precede (a value
      or another word) is offered for an accessor to read only as the whole content of a
      group, the limit of invariant 22. On the picker scenarios
      (`__fixtures__/picker-scenarios.ts`), after `!nudge 1`, `~piece-at` (a number to a
      `Piece`, `seq(anon(number), m(earliest))`) is not offered, though
      `!nudge 1 ~piece-at 1 earliest .Piece.size` is accepted.
    - The trials add to a question one parse per value shaper the side allows and whose
      providers it sees, and, where its call's reading asks, the trials of the words that
      may end it right after its tile.

    `tile-suggestions-shaper-chain.spec.ts` holds the offer against the editor's check and
    compares a value shaper's arguments with a sensor's over the corpora's call specs;
    `tile-suggestions-value-shaper.spec.ts` holds the sides only editing reaches and, on the
    picker scenarios, that no value shaper is offered where it ends an incomplete call, the
    gates of a shaper reading the WHEN result or the rule above it, and what follows a
    shaper producing the unknown type; the scenarios hold rules a person writes and state
    the steps the rule above withholds as limits; the consistency oracle audits every value
    shaper of its catalog both ways.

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
  A trial says whether its parse holds a value its tier turned away with no problem in that
  value's own tree (`PlacementTrial.holdsValue`, read by invariant 11's test that a value
  stands as placed). In a reading that holds a value its tier turned away, a trial whose
  tiles all go after where it starts and whose parse holds a value starting there reads that
  value's own tree alone (`PlacementTrials` with `heldFrom`, invariant 24); every other trial
  is read whole.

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
trial), the prefix operators yielding a type their target holds exactly, or one an infix
operator carries on to such a type (every one where the value takes every value, invariant
3), and the open paren (for a bare value, where a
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
5. Struct reaching the type through accessors (invariant 11) -> `Conversion`, cost = one per accessor + the field's cost; `Unchecked` under prefix operators that nothing constrains. A value an infix operator carries on where a value starts or a field stands (invariant 11) -> `Conversion`, cost 1, or `Unchecked` under prefix operators that nothing constrains
6. No match -> excluded

A target of the `any` type or the unknown type takes every value as it is. The picker reads an
argument of the `any` type, anonymous or named, so for the argument's whole value, or the whole
value of a group that is the argument's value. Every value tile is `Exact`, cost 0, after the
word of a parameter of the `any` type, and at the start of a bare value when the argument a
value of a type no argument declares goes to, by its trial, takes every value
(`bareValueTakesEveryValue`): outside a choice the parser fills anonymous arguments in
declaration order, and inside one the `any` argument lies in every value's exact tier
("Typed Bare Values" of `docs/devs/call-spec-matching.md`). At the open value of an assignment to a target of the `any`
type every value tile whose type settles where the assignment stands (invariant 10) is `Exact`,
cost 0, as well: at the side's root, every value tile. Outside the bare argument of a call whose
result waits for a reader, a value standing as such a whole value neither waits for a reader nor
restricts the accessors after it. In that bare argument each type is held to invariant 22 by its
own trial: a value of a type with which the call's ending word stays reachable is `Exact`, cost
0, where its trial places it in an argument that takes every value (`Unchecked` under a prefix
operator, as below), every prefix operator whose result type is so placed is offered, and a
value of another type waits for a reader.

Every prefix operator is offered where such a whole value starts, but in the bare argument of a
call whose result waits for a reader (above). Inside such an argument or assigned value, an
operand under an operator is typed by the operator: a right operand by the operator's target
(invariant 8), as anywhere else. Under a prefix operator the target adds no constraint, and the
operand is typed by the operator alone, as at the side's root (invariant 19): the value tiles
whose type the operator resolves over, unchecked; a value it does not take waits for a reader,
and its readers are offered: the accessors whose field type reaches a type it resolves over
(invariant 11) and the infix operators that read it (invariant 19). Anywhere else `any` is
matched as any other type is, as at the start of a bare value that fills an anonymous argument
of another type first.

A value tile of the `any` type or the unknown type fits a typed target only by a registered
conversion: at a typed argument's or assigned value's start it is offered as a `Conversion`
when one reaches the type, and not at all otherwise, but for a variable offered where a value
starts outside every argument value for the assignment that reads it (invariant 10). Neither is offered as an operator's
operand, and after a value of the `any` type no operator but assignment and no accessor is
offered, since none applies.

## Tests

Uses `node:test` and `node:assert/strict`. Spec files use package imports
(`@wendoo/core/brain`, etc.). The `pretest` script runs `npm run build:node`
automatically; a single spec needs the build run by hand (see Quick Reference).

## Picker Scenarios

`tile-suggestions-scenarios.spec.ts` holds what the picker must offer: short readable rules
known to compile, by language feature and from different directions, each tile of which the
picker offers where it stands. Its tileset is core's module, the usage corpus, and the
scenario module of `__fixtures__/picker-scenarios.ts`, whose header lists what it adds (a
struct three accessors from a text, a variable of the `any` type, inline sensors with
arguments, a head-only boolean and a head-only number sensor, holders that tell values
apart by type, a parameter declaring `optionalValue`, bit shapers taking a bare value, a
word, a parameter and values told apart by type, value shapers reading a number, a struct
and a string and taking a bare value, a required value, a parameter or a word a value must
precede, and one that can repeat, beside core's `count` and `ramp` reading a bit, `threshold`,
`mapped`, `changed` and `smoothed`, and a host's overloads over structs) and the rule notation: `WHEN <side> DO
<side>` a line, `OTHERWISE` or `THEN` for those triggers, a child indented under its
parent, sides in the usage corpus's side notation, which `__test__usageCorpus.sideTiles`
reads. Each hand rule and generated rule is judged the same way: the whole brain builds
with no diagnostic but `DataTypeConverted`, and at the index of each tile of each side the
picker, asked as the editor asks (`buildInsertionContext` with the side, the tile's index
and the rule), offers that tile, whichever list it lands in. The spec holds hand rules by
feature; generated rules, every form of a type (`kForms`) in every place that takes one
(`kPlaces`), the combinations the compiler refuses listed with their causes exactly; rules
with one problem, each with its one parse or type diagnostic by code and, where one tile
makes it, that tile, which the picker withholds there; and the stated limits, each
withheld step listed exactly, a limit that disappears failing. To add a rule, write it
under its feature, or add a form or a place, and list any combination the compiler refuses
with its cause.

## Suggestion-Compiler Consistency Oracle

`suggestion-compiler-consistency.spec.ts` checks the picker against the compiler for
every catalog tile at the audited positions of a corpus of small brains, in both
directions. Over-offer: an offered tile must be accepted, as the side stands or by a
completion witness the full search below finds, so a tile the picker offers leads to an
accepted side. Under-offer: a withheld tile the compiler accepts within a bound must be
offered -- the side with it placed as it stands, or with one more tile of the completion
kit or an argument word of the calls on the side, or with one operator or assignment
witness behind it, unclosed groups closed in each case (`withheldAcceptance`) -- so no
offer is missing that one witness shows. A missing offer only a longer completion shows is
the scenarios' to hold (`tile-suggestions-scenarios.spec.ts`).

Each corpus side is audited at its end (`append`), and positions inside a side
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
search tries makes it so: for an offered tile the full search, for a withheld tile the
bounded one above. The witnesses of the full search include an accessor reading a closed group or
call, and an infix operator that reads a value a tile of the side produces, followed by
its right operand (`operatorReadings`: for a struct, one per operator and right operand;
for any other type, the nil type's included, one per pair of that type and a result of
another type), and, after a tile that ends an l-value whose type takes every value (a
variable of it, or the closing parenthesis of groups holding only one), the assignment
operator followed by one right operand per value type (`assignmentReadings`; an assignment
to a typed target stores its own type, so it mends no type problem), behind a side that
fails type checking alone or that parses unfinished (diagnostics of an unfinished
expression alone, or an open-end parse that shows no problem a later tile cannot mend), its
unclosed groups then closed. Where none of these is accepted, the full search ends the
calls on the side one argument word each, innermost first, every word of each call tried,
and judges each list so ended as above and with each accessor reading a struct the side
produces behind it (`endCallsInnermostFirst`): `neg gauge soft tally`, an inline call
nested in another's argument, is accepted only once a word ends `tally`, a word then ends
`gauge`, and an accessor reads `gauge`'s struct. In that build every other rule
side that does not parse complete is finished where a completion exists, keeping its own
tiles and what they provide, and replaced only where none exists; a finish or
replacement that changes the judged side's scope fails the audit, naming the position
and what changed.
Where the picker withholds a shaper that cannot repeat because its run already holds it,
the audit records no finding; where it offers such a shaper, the audit reports an
over-offer. The normalization rule `shaperRepeatsInItsRun` (invariant 26) decides it from
the tile's declaration and the open-end parse of the side with the tile placed, the parse
the picker's trial reads, never from the picker.
Every disagreement no normalization rule covers must be listed, by class, in
`KNOWN_DISCREPANCIES`, under a group whose `why` names its cause; the list is exact, so
an unlisted, changed or stale class fails the audit. The list is empty.

The corpus holds both classes of sensor (`headOnlySensorCorpus`): an inline sensor with an
optional bare value, a parameter and a modifier, a head-only sensor of a struct, a
head-only Boolean sensor and a presence-gated head-only sensor, each at the head with an
operator and, for a struct, an accessor after it; and every place off the head where a
head-only sensor is refused, audited at the end of the tiles before it. It holds trailing
chains too (`shaperCorpus`): core's `once` and probe shapers with arguments, one needing a
provider, after each kind of signal and in chains, a probe shaper that can repeat, after
itself and after `once`, core's `invert`, `latch`, `toggle`, `nth`, `sustained`, `linger`
and `cooldown` in chains, a chain on a DO side, in a child rule and under `otherwise`, the
DO side and a child rule under a chain holding `invert`, whose WHEN result is its signal's, and
the places a shaper is refused. It holds value shapers too (`valueShaperCorpus`): one
reading a string a number converts to, one with a bare value, a parameter and a word, one
requiring a value, one producing a struct, core's `count`, which reads a bit, core's
`threshold` with its two words in either order, core's `mapped` with its output words
before and after `from`, core's `changed` with `by`, over a text, after `mapped` and over a
struct it does not read, core's `smoothed` with its number, compared and before `changed by`,
core's `ramp` with its number, compared and before `mapped`, and one needing a provider, on both sides
of a rule, after a sensor's argument value, reading the call, and in an actuator's
argument, in a group under `not`, stacked before `once`, in an assignment, over a value its
holder's tier turned away, and in a child rule; and one that can repeat, after itself and
after another shaper. Every value shaper is in the catalog, so every position audits it
both ways. The witnesses read a shaper's output as any tile's (`getTileOutputType`), and no
completion places a value shaper: a tile only a shaper after it makes fit is not one the
picker must offer (invariant 27).
